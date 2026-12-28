import { BadRequestException, HttpException, Inject, Injectable, Optional } from '@nestjs/common';
import { mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  AGENT_ERROR_CODES,
  AGENT_PROTOCOL_LIMITS,
  AGENT_TOOL_NAMES,
  pptExportInputSchema,
  pptExportResultSchema,
  type PptExportInput,
  type PptExportResult,
} from '@harness/agent-protocol';
import type { BuildDeckResult, DeckPlan } from '@harness/ai-ppt';
import { ArtifactsService } from '../artifacts/artifacts.service';
import {
  loadDefaultHtmlFileExporter,
  loadDefaultPptxExporter,
  pptMediaCacheDir,
  resolveUnpackScriptPath,
  runWithPptExportSlot,
  type HtmlToPptxRunner,
} from '../artifacts/html-to-pptx';
import { loadPptPackage } from '../artifacts/load-ppt-package';
import { FilesService } from '../files/files.service';
import type { AgentTool, ToolExecutionContext, ToolExecutionResult } from './agent-tool.types';
import { PPT_BUILD_DECK, PPT_EXPORT_OPTIONS } from './ppt-export.tokens';

/** 与 @harness/ai-ppt 的 BuildDeckOptions 保持结构兼容，避免 API 静态引入 ESM 包。 */
export type PptBuildDeck = (input: {
  plan: DeckPlan;
  mediaCacheDir?: string;
  outDir: string;
  unpackScriptPath: string;
}) => Promise<BuildDeckResult>;

export type PptExportToolOptions = {
  buildDeck?: PptBuildDeck;
  exportHtmlFile?: PptBuildHtmlFile;
  unpackScriptPath?: string;
  htmlExporter?: (htmlPath: string) => Promise<Buffer>;
};

export type PptBuildHtmlFile = HtmlToPptxRunner;

const PPT_EXPORT_TIMEOUT_MS = 180_000;

@Injectable()
export class PptExportTool implements AgentTool<PptExportInput, PptExportResult> {
  readonly name = AGENT_TOOL_NAMES.pptExport;
  readonly inputSchema = pptExportInputSchema;
  readonly inputErrorCode = AGENT_ERROR_CODES.invalidToolArguments;
  readonly executionPolicy = {
    timeoutMs: PPT_EXPORT_TIMEOUT_MS,
    approval: 'auto_execute',
  } as const;

  private readonly buildDeckRunner?: PptBuildDeck;
  private readonly unpackScriptPath: string;
  private readonly htmlExporter?: (htmlPath: string) => Promise<Buffer>;
  private readonly htmlFileExporter?: PptBuildHtmlFile;

  constructor(
    private readonly artifacts: ArtifactsService,
    private readonly files: FilesService,
    @Optional() @Inject(PPT_BUILD_DECK) private readonly injectedBuildDeck?: PptBuildDeck,
    @Optional() @Inject(PPT_EXPORT_OPTIONS) maybeOptions?: PptExportToolOptions,
  ) {
    const options = maybeOptions ?? {};
    this.buildDeckRunner = options.buildDeck ?? this.injectedBuildDeck;
    this.unpackScriptPath = options.unpackScriptPath ?? resolveUnpackScriptPath();
    this.htmlExporter = options.htmlExporter;
    this.htmlFileExporter = options.exportHtmlFile;
  }

  definition() {
    return {
      name: this.name,
      description:
        '生成可编辑 16:9 演示稿（PPTX 主产物 + HTML preview 预览）。支持两种路径（二选一）：' +
        '1）传 deckPlan：确定性渲染 6 种标准版式并一次交付；' +
        '2）传 htmlFileId：先用 create_file(contentMode="html") 交付自定义 16:9 演示 HTML，再转换为 PPTX（适合超越 6 种版式的复杂/自由排版，勿用 bash 跑 python-pptx）。' +
        ` 最多 ${AGENT_PROTOCOL_LIMITS.pptExportMaxSlides} 页；硬门禁未过返回 status=degraded，不要声称已有 PPTX。` +
        ` 完整版式与手写 HTML 契约见 Skill ai-ppt-html（${AGENT_TOOL_NAMES.skillsRead} 或 /ai-ppt-html）。` +
        ' 成功后只概括验收结果，勿在聊天重复整份 deck plan。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          fileName: {
            type: 'string',
            description: '目标 .pptx 文件名（不含路径，必须以 .pptx 结尾）。',
          },
          htmlFileId: {
            type: 'string',
            description:
              '可选的 16:9 演示 HTML 文件 fileId。提供后直接转换为 PPTX，不再需要 deckPlan；适合自定义 HTML 排版或复用会话内已有的演示 HTML。',
          },
          deckPlan: {
            type: 'object',
            description:
              'deck-plan v1（与 htmlFileId 二选一）。包含 version(固定 1)、meta 和 slides。',
            additionalProperties: false,
            required: ['version', 'meta', 'slides'],
            properties: {
              version: {
                type: 'integer',
                enum: [1],
                description: '固定为 1。',
              },
              meta: {
                type: 'object',
                additionalProperties: false,
                required: ['title', 'audience', 'language', 'aspectRatio', 'styleId'],
                properties: {
                  title: { type: 'string', description: '演示稿总标题（1–200 字）。' },
                  audience: { type: 'string', description: '目标受众，例如“管理层”。' },
                  language: { type: 'string', description: '语言代码，例如“zh-CN”。' },
                  aspectRatio: { type: 'string', enum: ['16:9'], description: '固定为 "16:9"。' },
                  styleId: {
                    type: 'string',
                    description:
                      '使用 ai-ppt-html 选定的 styleId 原值，包含专题模板。未指定时使用 default。',
                  },
                },
              },
              slides: {
                type: 'array',
                minItems: 1,
                maxItems: AGENT_PROTOCOL_LIMITS.pptExportMaxSlides,
                description:
                  '幻灯片列表，每页必须选择 cover/agenda/section/three-col/table/conclusion 之一。',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['id', 'kind', 'claim', 'layoutId', 'content'],
                  properties: {
                    id: { type: 'string', description: '页内唯一标识，如 "s1"。' },
                    kind: {
                      type: 'string',
                      enum: ['cover', 'toc', 'section', 'content', 'closing'],
                    },
                    claim: { type: 'string', description: '本页核心结论标题。' },
                    layoutId: {
                      type: 'string',
                      enum: ['cover', 'agenda', 'section', 'three-col', 'table', 'conclusion'],
                    },
                    content: {
                      type: 'object',
                      additionalProperties: true,
                      properties: {
                        title: { type: 'string' },
                        variant: {
                          type: 'string',
                          description: '模板专属变体，不要写入 layoutId。',
                        },
                        image: {
                          type: 'string',
                          description: '仅填写素材的 /api/media/images/ 路径字符串，alt 另填。',
                        },
                        alt: { type: 'string' },
                        columns: { type: 'array', items: { type: 'string' } },
                        columnTitles: { type: 'array', items: { type: 'string' } },
                        table: {
                          type: 'object',
                          required: ['headers', 'rows'],
                          properties: {
                            headers: { type: 'array', items: { type: 'string' } },
                            rows: {
                              type: 'array',
                              items: { type: 'array', items: { type: 'string' } },
                            },
                          },
                        },
                      },
                      description:
                        '按 layoutId 提供必填字段：cover 需 title（可选 subtitle）；section 需 number、title；' +
                        'agenda 需非空字符串数组 items；three-col 需非空字符串数组 columns；' +
                        'table 需 table: { headers: string[], rows: string[][] }；conclusion 需非空字符串数组 points。',
                    },
                    evidence: {
                      type: 'array',
                      items: {
                        type: 'object',
                        additionalProperties: false,
                        required: ['text'],
                        properties: {
                          text: { type: 'string' },
                          sourceUrl: { type: 'string' },
                        },
                      },
                    },
                    visualIntent: {
                      type: 'string',
                      enum: ['none', 'image', 'chart', 'diagram', 'quote'],
                    },
                  },
                },
              },
            },
          },
        },
        required: ['fileName'],
      },
    };
  }

  isAvailable(): boolean {
    return true;
  }

  async execute(
    input: PptExportInput,
    context: ToolExecutionContext,
  ): Promise<ToolExecutionResult<PptExportResult>> {
    if (!context.runId) {
      return {
        status: 'failed',
        error: {
          code: AGENT_ERROR_CODES.toolUnavailable,
          detail: 'PPT 导出缺少运行上下文。',
          retryable: false,
        },
      };
    }
    const startedAt = Date.now();
    try {
      const outDir = await mkdtemp(join(tmpdir(), 'harness-ai-ppt-'));
      const built = input.htmlFileId
        ? await this.buildFromHtmlFile(input.htmlFileId, outDir, context)
        : await this.buildFromPlan(input.deckPlan!, outDir);
      const report = {
        ...built.report,
        metrics: {
          ...built.report.metrics,
          pipelineMs: Date.now() - startedAt,
        },
      };

      const sourceHtml =
        input.htmlFileId && typeof this.artifacts.findReadyByFileId === 'function'
          ? await this.artifacts.findReadyByFileId(context.sessionId, input.htmlFileId)
          : null;

      const pptxReady =
        built.ok && built.report.degrade === 'none' && built.pptxBuffer
          ? built.pptxBuffer
          : undefined;
      if (pptxReady) {
        // htmlFileId 路径下源 HTML 已是会话内 Artifact，直接复用为 preview，避免重复落盘两份近似 HTML。
        if (sourceHtml) {
          const imported = await this.artifacts.importFromSandbox({
            sessionId: context.sessionId,
            runId: context.runId,
            toolCallId: context.toolCallId,
            fileName: input.fileName,
            data: pptxReady,
          });
          return {
            status: 'succeeded',
            output: pptExportResultSchema.parse({
              status: 'ok',
              artifact: imported.artifact,
              file: imported.file,
              preview: { artifact: sourceHtml.artifact, file: sourceHtml.file },
              report,
            }),
            logFields: {
              'PPT 页数': input.deckPlan?.slides.length ?? built.report.metrics?.slides ?? 0,
              导出降级: report.degrade ?? 'none',
            },
          };
        }
        // deckPlan 或上传 HTML 路径：HTML 与 PPTX 来自同一份渲染结果，预览与主产物一起落盘。
        const [imported, preview] = await Promise.all([
          this.artifacts.importFromSandbox({
            sessionId: context.sessionId,
            runId: context.runId,
            toolCallId: context.toolCallId,
            fileName: input.fileName,
            data: pptxReady,
          }),
          this.artifacts.importFromSandbox({
            sessionId: context.sessionId,
            runId: context.runId,
            // Artifact 以 runId + toolCallId 幂等，预览必须使用独立标识，
            // 否则第二次导入会直接复用 PPTX 记录，HTML 预览静默丢失。
            toolCallId: `${context.toolCallId}:html-preview`,
            fileName: this.toHtmlFileName(input.fileName),
            data: Buffer.from(built.html, 'utf8'),
          }),
        ]);
        return {
          status: 'succeeded',
          output: pptExportResultSchema.parse({
            status: 'ok',
            artifact: imported.artifact,
            file: imported.file,
            preview: { artifact: preview.artifact, file: preview.file },
            report,
          }),
          logFields: {
            'PPT 页数': input.deckPlan?.slides.length ?? built.report.metrics?.slides ?? 0,
            导出降级: report.degrade ?? 'none',
          },
        };
      }

      // 降级不是“工具失败”：模型和用户仍拿到可打开的 HTML 与具体失败原因。
      // 若源 htmlFileId 本身已是 Artifact，直接复用而不重复落盘新 HTML。
      const degradedTarget =
        sourceHtml ??
        (await this.artifacts.importFromSandbox({
          sessionId: context.sessionId,
          runId: context.runId,
          toolCallId: context.toolCallId,
          fileName: this.toHtmlFileName(input.fileName),
          data: Buffer.from(built.html, 'utf8'),
        }));
      return {
        status: 'succeeded',
        output: pptExportResultSchema.parse({
          status: 'degraded',
          artifact: degradedTarget.artifact,
          file: degradedTarget.file,
          report,
        }),
        logFields: {
          'PPT 页数': input.deckPlan?.slides.length ?? built.report.metrics?.slides ?? 0,
          导出降级: report.degrade ?? 'html_only',
          失败码: report.failureCode ?? 'unknown',
        },
      };
    } catch (error) {
      if (context.signal?.aborted || (error instanceof Error && error.name === 'AbortError')) {
        return {
          status: 'cancelled',
          error: {
            code: AGENT_ERROR_CODES.toolCancelled,
            detail: 'PPT 导出已取消。',
            retryable: true,
            cause: error,
          },
        };
      }
      const response = error instanceof HttpException ? error.getResponse() : undefined;
      const code = this.responseField(response, 'code') ?? AGENT_ERROR_CODES.artifactStorageFailed;
      const detail =
        this.responseField(response, 'detail') ??
        `PPT 导出失败：${error instanceof Error ? error.message : String(error)}`;
      return {
        status: 'failed',
        error: { code, detail, retryable: false, cause: error },
      };
    }
  }

  private async buildFromPlan(plan: DeckPlan, outDir: string): Promise<BuildDeckResult> {
    const buildDeck = this.buildDeckRunner ?? (await loadDefaultBuildDeck());
    return buildDeck({
      plan,
      outDir,
      mediaCacheDir: pptMediaCacheDir(),
      unpackScriptPath: this.unpackScriptPath,
    });
  }

  private toHtmlFileName(fileName: string): string {
    return fileName.replace(/\.pptx$/iu, '.html');
  }

  private async buildFromHtmlFile(
    htmlFileId: string,
    outDir: string,
    context: ToolExecutionContext,
  ): Promise<BuildDeckResult> {
    const file = await this.files.findReadyForSession(
      context.userId,
      context.sessionId,
      htmlFileId,
    );
    if (file.fileKind !== 'html')
      throw new BadRequestException({
        code: AGENT_ERROR_CODES.invalidToolArguments,
        detail: 'htmlFileId 必须指向当前会话中的 HTML 文件。',
      });
    const original = await this.files.readOriginalBytes(file.id);
    const exportHtmlFile = this.htmlFileExporter ?? (await loadDefaultHtmlFileExporter());
    return exportHtmlFile({
      html: original,
      fileName: file.fileName,
      outDir,
      unpackScriptPath: this.unpackScriptPath,
      exportPptx: this.htmlExporter ?? (await loadDefaultPptxExporter()),
    });
  }

  private responseField(response: unknown, field: 'code' | 'detail'): string | undefined {
    if (typeof response !== 'object' || response === null) return undefined;
    const value = (response as Record<string, unknown>)[field];
    return typeof value === 'string' ? value : undefined;
  }
}

async function loadDefaultBuildDeck(): Promise<PptBuildDeck> {
  const pkg = await loadPptPackage();
  return (input) => runWithPptExportSlot(() => pkg.buildDeck(input));
}
