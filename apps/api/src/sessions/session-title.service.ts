import { Inject, Injectable, Optional } from '@nestjs/common';

import { AGENT_PROTOCOL_LIMITS } from '@harness/agent-protocol';
import { ModelAdapter } from '../model/model-adapter';
import { getDefaultModel } from '../model/model-catalog';
import { UsageService } from '../usage/usage.service';

@Injectable()
export class SessionTitleService {
  constructor(
    @Inject(ModelAdapter) private readonly model: ModelAdapter,
    @Optional() @Inject(UsageService) private readonly usage?: UsageService,
  ) {}

  // 使用主模型将首轮问答压缩为单行短标题。
  async generate(
    userContent: string,
    assistantContent: string,
    context?: { userId?: string; sessionId?: string; runId?: string },
  ): Promise<string> {
    const model = getDefaultModel();
    const messages = [
      {
        role: 'system' as const,
        content: `根据首轮对话生成简体中文会话标题。只输出标题，不加引号或标点，最多 ${AGENT_PROTOCOL_LIMITS.sessionTitleMaxLength} 个字符。`,
      },
      { role: 'user' as const, content: `用户：${userContent}\n助手：${assistantContent}` },
    ];
    let content: string;
    if (typeof this.model.generateTextWithUsage === 'function') {
      const result = await this.model.generateTextWithUsage(model.id, messages);
      content = result.text;
      if (context?.userId) {
        const hasUsage =
          result.usage.promptTokens !== null || result.usage.completionTokens !== null;
        if (hasUsage) {
          void this.usage?.record({
            userId: context.userId,
            sessionId: context.sessionId,
            runId: context.runId,
            source: 'session_title',
            provider: result.provider,
            model: result.model,
            promptTokens: result.usage.promptTokens ?? 0,
            completionTokens: result.usage.completionTokens ?? 0,
            cachedTokens: result.usage.cachedTokens ?? 0,
            isEstimated: false,
          });
        }
      }
    } else {
      content = await this.model.generateText(model.id, messages);
    }
    const title = content
      .replace(/[\r\n]+/g, ' ')
      .replace(/^[\s"“”'‘’]+|[\s"“”'‘’]+$/g, '')
      .replace(/\s+/g, ' ')
      .slice(0, AGENT_PROTOCOL_LIMITS.sessionTitleMaxLength);
    if (!title) throw new Error('EmptyGeneratedTitle');
    return title;
  }
}
