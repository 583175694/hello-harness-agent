import { HttpException, Injectable } from '@nestjs/common';
import type { ZodType } from 'zod';
import {
  AGENT_ERROR_CODES,
  AGENT_TOOL_NAMES,
  EXECUTE_COMMAND_COMMAND_MAX,
  bashBackgroundResultSchema,
  bashInputSchema,
  bashRunResultSchema,
  spillReferenceLine,
  type BashInput,
  type BashRunResult,
  type BashToolSuccess,
} from '@harness/agent-protocol';
import { ArtifactsService } from '../artifacts/artifacts.service';
import {
  extractHostsFromCommand,
  isHostAllowed,
  mergedEgressAllowlist,
  readSandboxRuntimeConfig,
  SANDBOX_EGRESS_HOST_ALLOWLIST_ENFORCED,
  sandboxLimits,
} from '../sandbox/sandbox-config';
import { SandboxError } from '../sandbox/sandbox-error';
import { SandboxEgressAuditService } from '../sandbox/sandbox-egress-audit.service';
import { SandboxJobService } from '../sandbox/sandbox-job.service';
import { SandboxManagerService } from '../sandbox/sandbox-manager.service';
import { resolveWorkspacePath } from '../sandbox/sandbox-path';
import { SandboxWorkspaceService } from '../sandbox/sandbox-workspace.service';
import { BashCommandPolicyService } from '../sandbox/bash-command-policy.service';
import { mergeSandboxExecuteEnv, sandboxTerminalEnv } from '../sandbox/sandbox-shell-env';
import type { AgentTool, ToolExecutionContext, ToolExecutionResult } from './agent-tool.types';

const TOOL_DESCRIPTION =
  '仅在当前会话的隔离临时云端容器（/workspace）中执行一条 bash 命令（每次调用是新的 shell；容器内文件与已装依赖会保留，但无法访问或修改宿主机及用户的真实服务器）。' +
  '禁止 ssh/scp/rsync/nc 及探测回环或内网地址；若用户要求操作真实服务器，必须先说明只能操作临时沙箱并拒绝假装已修改服务器。' +
  '必须提供 description。路径相对工作区；Host 文件用 inputFiles Stage、output Collect。' +
  '非零退出是命令结果。访问公网（curl、wget、agent-browser 等）在沙箱策略内自动执行；pip/npm install 等安装依赖需用户批准。' +
  'Browser 镜像下预装 agent-browser：JS 渲染页、截图与下载用 agent-browser CLI（路径在 workspace，截图/下载用 output Collect）；可直连 HTML/JSON 先用 web_fetch，失败或需渲染再用浏览器或其它抓取工具。' +
  '禁止用 bash 生成或收集 PPT/PPTX 演示稿；制作演示稿请先调用 skills.read(name="ai-ppt-html")，再使用 ppt_export。';

const BASH_PPTX_FORBIDDEN_MESSAGE =
  '禁止通过 bash（如 python-pptx / pptxgenjs）生成或收集 PPT/PPTX。请先调用 skills.read(name="ai-ppt-html") 加载规范，再使用 ppt_export（传 deckPlan，或先用 create_file 生成 16:9 HTML 再传 htmlFileId）导出。';

const PPTX_FILE_EXTENSION_PATTERN = /\.pptx?$/iu;

const BASH_PPTX_COMMAND_PATTERNS: readonly RegExp[] = [
  /\bpython[-_]pptx\b/iu,
  /\bpptxgenjs\b/iu,
  /\b(?:from\s+pptx\s+import|import\s+pptx\b|pptx\.Presentation\b)/u,
  /\bnew\s+PptxGenJS\b/u,
  /--convert-to\s+pptx?\b/iu,
];

const BASH_TOOL_INPUT_SCHEMA = bashInputSchema.superRefine((input, ctx) => {
  const outputPath = input.output?.path?.trim();
  const outputFileName = input.output?.fileName?.trim();
  if (
    (outputPath && PPTX_FILE_EXTENSION_PATTERN.test(outputPath)) ||
    (outputFileName && PPTX_FILE_EXTENSION_PATTERN.test(outputFileName))
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['output'],
      message: BASH_PPTX_FORBIDDEN_MESSAGE,
    });
    return;
  }
  if (BASH_PPTX_COMMAND_PATTERNS.some((pattern) => pattern.test(input.command))) {
    ctx.addIssue({
      code: 'custom',
      path: ['command'],
      message: BASH_PPTX_FORBIDDEN_MESSAGE,
    });
  }
});

@Injectable()
export class BashTool implements AgentTool<BashInput, BashToolSuccess> {
  readonly name = AGENT_TOOL_NAMES.bash;
  readonly inputSchema = BASH_TOOL_INPUT_SCHEMA as ZodType<BashInput>;
  readonly inputErrorCode = AGENT_ERROR_CODES.invalidToolArguments;
  readonly executionPolicy = {
    timeoutMs: sandboxLimits.toolOuterTimeoutMs,
    approval: 'auto_execute',
  } as const;

  constructor(
    private readonly manager: SandboxManagerService,
    private readonly workspace: SandboxWorkspaceService,
    private readonly artifacts: ArtifactsService,
    private readonly jobs: SandboxJobService,
    private readonly bashPolicy: BashCommandPolicyService,
    private readonly egressAudit: SandboxEgressAuditService,
  ) {}

  definition() {
    return {
      name: this.name,
      description: TOOL_DESCRIPTION,
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          command: { type: 'string', minLength: 1, maxLength: EXECUTE_COMMAND_COMMAND_MAX },
          description: { type: 'string', minLength: 1 },
          workdir: { type: 'string' },
          timeoutMs: { type: 'number', minimum: 1000, maximum: 600000 },
          inputFiles: {
            type: 'array',
            maxItems: 10,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                fileId: { type: 'string' },
                path: { type: 'string' },
              },
              required: ['fileId', 'path'],
            },
          },
          output: {
            type: 'object',
            additionalProperties: false,
            properties: {
              path: { type: 'string' },
              fileName: { type: 'string' },
            },
            required: ['path'],
          },
          sandbox_permissions: {
            type: 'array',
            items: { type: 'string', enum: ['network', 'install'] },
            minItems: 1,
            maxItems: 2,
          },
          justification: { type: 'string', minLength: 1 },
          run_in_background: { type: 'boolean' },
        },
        required: ['command', 'description'],
      },
    };
  }

  isAvailable(): boolean {
    return this.manager.isAvailable();
  }

  async execute(
    input: BashInput,
    context: ToolExecutionContext,
  ): Promise<ToolExecutionResult<BashToolSuccess>> {
    if (!context.runId) {
      return this.failed(AGENT_ERROR_CODES.sandboxUnavailable, '命令执行缺少运行上下文。', false);
    }
    const spec = this.resolve(input);
    if (input.run_in_background && input.output) {
      return this.failed(
        AGENT_ERROR_CODES.invalidToolArguments,
        '后台命令不支持 output Collect；请在前台 bash 或 job 结束后再 Collect。',
        false,
      );
    }
    try {
      if (context.runId) {
        this.manager.acquireRunLease(context.sessionId, context.runId);
      }
      if (input.run_in_background) {
        await this.manager.withSession(
          context.sessionId,
          async (session) => {
            if (input.inputFiles?.length) {
              await this.workspace.stage(context.userId, context.sessionId, session, input.inputFiles);
            }
          },
          { signal: context.signal },
        );
        this.assertEgressAllowed(input, context);
        const { jobId } = await this.jobs.startBackground({
          sessionId: context.sessionId,
          runId: context.runId,
          bash: input,
          cwd: spec.cwd,
          env: spec.env,
          egressBoost: context.bashEgressBoost,
          egressBoostHosts: context.bashEgressBoost
            ? extractHostsFromCommand(input.command)
            : undefined,
        });
        const output = bashBackgroundResultSchema.parse({ kind: 'background', jobId });
        return { status: 'succeeded', output, logFields: { jobId } };
      }
      this.assertEgressAllowed(input, context);
      const commandResult = await this.manager.withSession(
        context.sessionId,
        async (session) => {
          if (input.inputFiles?.length) {
            await this.workspace.stage(context.userId, context.sessionId, session, input.inputFiles);
          }
          return session.execute({
            command: spec.command,
            cwd: spec.cwd,
            timeoutMs: spec.timeoutMs,
            signal: context.signal,
            env: mergeSandboxExecuteEnv(context.sessionId, spec.env),
            egressBoost: context.bashEgressBoost,
            egressBoostHosts: context.bashEgressBoost
              ? extractHostsFromCommand(input.command)
              : undefined,
          });
        },
        { signal: context.signal },
      );

      const spilled = await this.applySpill(commandResult, context);
      let collection: BashRunResult['collection'];
      const finished = !commandResult.timedOut && !commandResult.aborted;
      if (finished && input.output) {
        try {
          const imported = await this.manager.withSession(context.sessionId, (session) =>
            this.workspace.collect({
              sessionId: context.sessionId,
              runId: context.runId!,
              toolCallId: context.toolCallId,
              session,
              output: input.output!,
            }),
          );
          collection = { status: 'collected', artifact: imported.artifact, file: imported.file };
        } catch (error) {
          const mapped = this.mapError(error);
          collection = {
            status: 'failed',
            error: {
              code: AGENT_ERROR_CODES.sandboxCollectFailed,
              detail: mapped.detail,
              retryable: mapped.retryable,
            },
          };
        }
      }

      const output = bashRunResultSchema.parse({
        exitCode: commandResult.exitCode,
        signal: commandResult.signal,
        timedOut: commandResult.timedOut,
        aborted: commandResult.aborted,
        timeoutMs: commandResult.timeoutMs,
        stdout: spilled.stdout,
        stderr: spilled.stderr,
        durationMs: commandResult.durationMs,
        truncated: {
          stdout: spilled.truncated.stdout,
          stderr: spilled.truncated.stderr,
        },
        ...(spilled.spill ? { spill: spilled.spill } : {}),
        ...(collection ? { collection } : {}),
      });

      if (commandResult.timedOut) {
        if (this.shouldInvalidate(context.sessionId, context.signal, commandResult)) {
          await this.manager.invalidate(context.sessionId);
        }
        return {
          status: 'timeout',
          error: {
            code: AGENT_ERROR_CODES.toolTimeout,
            detail: '命令执行超时。',
            retryable: true,
          },
          logFields: this.logFields(output),
        };
      }
      if (commandResult.aborted) {
        if (this.shouldInvalidate(context.sessionId, context.signal, commandResult)) {
          await this.manager.invalidate(context.sessionId);
        }
        return {
          status: 'cancelled',
          error: {
            code: AGENT_ERROR_CODES.toolCancelled,
            detail: '命令执行已取消。',
            retryable: true,
          },
          logFields: this.logFields(output),
        };
      }
      return { status: 'succeeded', output, logFields: this.logFields(output) };
    } catch (error) {
      if (context.signal?.aborted || (error instanceof Error && error.name === 'AbortError')) {
        if (this.shouldInvalidate(context.sessionId, context.signal, { timedOut: false, aborted: true })) {
          await this.manager.invalidate(context.sessionId).catch(() => undefined);
        }
        return {
          status: 'cancelled',
          error: {
            code: AGENT_ERROR_CODES.toolCancelled,
            detail: '命令执行已取消。',
            retryable: true,
            cause: error,
          },
        };
      }
      const mapped = this.mapError(error);
      return {
        status: 'failed',
        error: mapped,
      };
    }
  }

  resolve(input: BashInput): {
    command: string;
    cwd: string;
    timeoutMs: number;
    env: Record<string, string>;
  } {
    const timeoutMs = Math.min(
      sandboxLimits.commandMaxMs,
      Math.max(sandboxLimits.commandMinMs, input.timeoutMs ?? sandboxLimits.commandDefaultMs),
    );
    return {
      command: input.command,
      cwd: resolveWorkspacePath(input.workdir ?? '.'),
      timeoutMs,
      env: sandboxTerminalEnv(),
    };
  }

  private async applySpill(
    commandResult: {
      stdout: string;
      stderr: string;
      truncatedStdout?: boolean;
      truncatedStderr?: boolean;
      fullStdout?: string;
      fullStderr?: string;
    },
    context: ToolExecutionContext,
  ): Promise<{
    stdout: string;
    stderr: string;
    truncated: { stdout: boolean; stderr: boolean };
    spill?: BashRunResult['spill'];
  }> {
    let stdout = commandResult.stdout;
    let stderr = commandResult.stderr;
    const spill: NonNullable<BashRunResult['spill']> = {};
    if (commandResult.truncatedStdout && commandResult.fullStdout && context.runId) {
      const imported = await this.artifacts.importFromSandbox({
        sessionId: context.sessionId,
        runId: context.runId,
        toolCallId: `${context.toolCallId}:stdout-spill`,
        fileName: 'bash-stdout.txt',
        data: Buffer.from(commandResult.fullStdout, 'utf8'),
      });
      spill.stdout = { artifactId: imported.artifact.artifactId };
      stdout = `${spillReferenceLine(imported.artifact.artifactId)}\n${stdout.replace(/^\[output truncated\]\n?/u, '')}`;
    }
    if (commandResult.truncatedStderr && commandResult.fullStderr && context.runId) {
      const imported = await this.artifacts.importFromSandbox({
        sessionId: context.sessionId,
        runId: context.runId,
        toolCallId: `${context.toolCallId}:stderr-spill`,
        fileName: 'bash-stderr.txt',
        data: Buffer.from(commandResult.fullStderr, 'utf8'),
      });
      spill.stderr = { artifactId: imported.artifact.artifactId };
      stderr = `${spillReferenceLine(imported.artifact.artifactId)}\n${stderr.replace(/^\[output truncated\]\n?/u, '')}`;
    }
    return {
      stdout,
      stderr,
      truncated: {
        stdout: Boolean(commandResult.truncatedStdout),
        stderr: Boolean(commandResult.truncatedStderr),
      },
      ...(Object.keys(spill).length ? { spill } : {}),
    };
  }

  private shouldInvalidate(
    sessionId: string,
    signal: AbortSignal | undefined,
    result: { timedOut: boolean; aborted: boolean },
  ): boolean {
    if (this.manager.getRunningJobCount(sessionId) > 0) return false;
    return result.timedOut || result.aborted || Boolean(signal?.aborted);
  }

  private mapError(error: unknown): {
    code: string;
    detail: string;
    retryable: boolean;
    cause?: unknown;
  } {
    if (error instanceof SandboxError) {
      return {
        code: error.code,
        detail: error.detail,
        retryable: error.retryable,
        cause: error,
      };
    }
    const response = error instanceof HttpException ? error.getResponse() : undefined;
    if (typeof response === 'object' && response !== null) {
      const record = response as Record<string, unknown>;
      if (typeof record.code === 'string' && typeof record.detail === 'string') {
        return {
          code: record.code,
          detail: record.detail,
          retryable: record.code === AGENT_ERROR_CODES.sandboxCollectFailed,
          cause: error,
        };
      }
    }
    return {
      code: AGENT_ERROR_CODES.sandboxExecutionUnknown,
      detail: '命令执行结果未知。',
      retryable: false,
      cause: error,
    };
  }

  private assertEgressAllowed(input: BashInput, context: ToolExecutionContext): void {
    if (!context.bashEgressBoost) return;
    const policy = this.bashPolicy.classify(input);
    if (policy !== 'network' && policy !== 'install') return;
    const config = readSandboxRuntimeConfig();
    const hosts = extractHostsFromCommand(input.command);
    if (!hosts.length) return;
    if (!SANDBOX_EGRESS_HOST_ALLOWLIST_ENFORCED) {
      this.egressAudit.record({
        sessionId: context.sessionId,
        runId: context.runId,
        toolCallId: context.toolCallId,
        hosts,
        decision: 'allow',
      });
      return;
    }
    const allowlist = mergedEgressAllowlist(config);
    const denied = hosts.filter((host) => !isHostAllowed(host, allowlist));
    this.egressAudit.record({
      sessionId: context.sessionId,
      runId: context.runId,
      toolCallId: context.toolCallId,
      hosts,
      decision: denied.length ? 'deny' : 'allow',
    });
    if (denied.length) {
      throw new SandboxError(
        AGENT_ERROR_CODES.sandboxUnavailable,
        `[sandbox: network denied; hosts not in allowlist: ${denied.join(', ')}. ` +
          '在 sandbox-config 中扩展 SANDBOX_EGRESS_ALLOWLIST_EXTRA 或调整 SANDBOX_EGRESS_HOST_ALLOWLIST_ENFORCED。',
        false,
      );
    }
  }

  private failed(
    code: string,
    detail: string,
    retryable: boolean,
  ): ToolExecutionResult<BashToolSuccess> {
    return { status: 'failed', error: { code, detail, retryable } };
  }

  private logFields(output: BashRunResult) {
    return {
      exitCode: output.exitCode ?? -1,
      timedOut: output.timedOut,
      aborted: output.aborted,
      durationMs: output.durationMs,
    };
  }
}
