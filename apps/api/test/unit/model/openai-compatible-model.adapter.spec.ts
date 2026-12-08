import { describe, expect, it, vi } from 'vitest';
import { ConfigService } from '@nestjs/config';
import * as modelCatalog from '../../../src/model/model-catalog';
import type { ModelRoundEvent } from '../../../src/model/model-adapter';
import {
  fileRefMetadataText,
  normalizeProviderUsage,
  OpenAICompatibleModelAdapter,
} from '../../../src/model/openai-compatible-model.adapter';

async function withFlashResponsesCatalog<T>(run: () => T | Promise<T>): Promise<T> {
  const spy = vi.spyOn(modelCatalog, 'getConfiguredModel').mockImplementation((modelId) => {
    const model = modelCatalog.MODEL_CATALOG.find(
      (entry) => entry.id.toLowerCase() === modelId.toLowerCase(),
    );
    if (!model) return undefined;
    if (model.id === 'deepseek-flash') {
      return { ...model, api: 'responses' as const, traceResponsesEvents: true };
    }
    return model;
  });
  try {
    return await run();
  } finally {
    spy.mockRestore();
  }
}

describe('normalizeProviderUsage', () => {
  it('reads DeepSeek cache usage from the provider top-level fields', () => {
    expect(
      normalizeProviderUsage({
        prompt_tokens: 100,
        completion_tokens: 20,
        total_tokens: 120,
        prompt_cache_hit_tokens: 60,
        prompt_cache_miss_tokens: 40,
      }),
    ).toEqual({ promptTokens: 100, completionTokens: 20, cachedTokens: 60 });
  });

  it('keeps the OpenAI-compatible cache field as a fallback', () => {
    expect(
      normalizeProviderUsage({
        prompt_tokens: 100,
        completion_tokens: 20,
        total_tokens: 120,
        prompt_tokens_details: { cached_tokens: 30 },
      }),
    ).toEqual({ promptTokens: 100, completionTokens: 20, cachedTokens: 30 });
  });

  it('does not leak internal tool-control outcomes into provider messages', async () => {
    const adapter = new OpenAICompatibleModelAdapter(new ConfigService());
    await expect(
      (
        adapter as unknown as { toProviderMessages: (messages: unknown[]) => unknown[] }
      ).toProviderMessages([
        {
          role: 'tool',
          content: '{"ok":true}',
          toolCallId: 'call-1',
          controlOutcome: 'approved_by_user',
        },
      ]),
    ).resolves.toEqual([{ role: 'tool', content: '{"ok":true}', tool_call_id: 'call-1' }]);
  });

  it('sends empty-string assistant content instead of null', async () => {
    const adapter = new OpenAICompatibleModelAdapter(new ConfigService());
    await expect(
      (
        adapter as unknown as {
          toProviderMessages: (
            messages: unknown[],
            model: string,
            options?: { replayReasoningWithTools?: boolean },
          ) => Promise<unknown[]>;
        }
      ).toProviderMessages(
        [
          {
            role: 'assistant',
            content: null,
            reasoning: '仅回放带工具的推理',
            toolCalls: [
              {
                id: 'call-1',
                name: 'weather',
                arguments: '{}',
                blockSequence: 0,
                providerIndex: 0,
              },
            ],
          },
        ],
        'deepseek-v4-pro',
      ),
    ).resolves.toEqual([
      {
        role: 'assistant',
        content: '',
        reasoning_content: '仅回放带工具的推理',
        tool_calls: [
          { id: 'call-1', type: 'function', function: { name: 'weather', arguments: '{}' } },
        ],
      },
    ]);
  });

  it('replays final-answer reasoning when replayReasoningWithTools is enabled', async () => {
    const adapter = new OpenAICompatibleModelAdapter(new ConfigService());
    await expect(
      (
        adapter as unknown as {
          toProviderMessages: (
            messages: unknown[],
            model: string,
            options?: { replayReasoningWithTools?: boolean },
          ) => Promise<unknown[]>;
        }
      ).toProviderMessages(
        [
          {
            role: 'assistant',
            content: '交付正文',
            reasoning: '最终轮推理',
          },
        ],
        'deepseek-v4-pro',
        { replayReasoningWithTools: true },
      ),
    ).resolves.toEqual([
      {
        role: 'assistant',
        content: '交付正文',
        reasoning_content: '最终轮推理',
        tool_calls: undefined,
      },
    ]);
  });
});

describe('OpenAICompatibleModelAdapter Responses API', () => {
  function adapterWithEvents(events: unknown[]) {
    const adapter = new OpenAICompatibleModelAdapter(
      new ConfigService({ OPENAI_API_KEY: 'test-key' }),
    );
    const create = async () =>
      (async function* () {
        for (const event of events) yield event;
      })();
    (adapter as unknown as { client: unknown }).client = {
      responses: { create },
      chat: { completions: { create } },
    };
    return adapter;
  }

  async function collect(adapter: OpenAICompatibleModelAdapter) {
    const events: ModelRoundEvent[] = [];
    await withFlashResponsesCatalog(async () => {
      for await (const event of adapter.streamRound({
        model: 'deepseek-flash',
        messages: [{ role: 'user', content: '查询天气' }],
        tools: [{ name: 'weather', description: '查询天气', parameters: { type: 'object' } }],
        reasoningEffort: 'low',
      }))
        events.push(event);
    });
    return events;
  }

  it('explicitly disables DeepSeek thinking with reasoning effort none', async () => {
    const adapter = new OpenAICompatibleModelAdapter(
      new ConfigService({ OPENAI_API_KEY: 'test-key' }),
    );
    const create = vi.fn(async () =>
      (async function* () {
        yield {
          type: 'response.completed',
          response: { usage: { input_tokens: 1, output_tokens: 1 } },
        };
      })(),
    );
    (adapter as unknown as { client: unknown }).client = {
      responses: { create },
      chat: { completions: { create } },
    };

    await withFlashResponsesCatalog(async () => {
      for await (const event of adapter.streamRound({
        model: 'deepseek-flash',
        messages: [{ role: 'user', content: '直接回答' }],
        reasoningEffort: 'off',
      })) {
        void event;
      }
    });

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ reasoning: { effort: 'none' } }),
      undefined,
    );
    expect((create.mock.calls as unknown as unknown[][])[0]?.[0]).not.toHaveProperty('tool_choice');
  });

  it('passes DeepSeek Responses max effort through unchanged', async () => {
    const adapter = new OpenAICompatibleModelAdapter(
      new ConfigService({ OPENAI_API_KEY: 'test-key' }),
    );
    const create = vi.fn(async () =>
      (async function* () {
        yield {
          type: 'response.completed',
          response: { usage: { input_tokens: 1, output_tokens: 1 } },
        };
      })(),
    );
    (adapter as unknown as { client: unknown }).client = {
      responses: { create },
      chat: { completions: { create } },
    };

    await withFlashResponsesCatalog(async () => {
      for await (const event of adapter.streamRound({
        model: 'deepseek-flash',
        messages: [{ role: 'user', content: '深度分析' }],
        tools: [{ name: 'weather', description: '查询天气', parameters: { type: 'object' } }],
        reasoningEffort: 'max',
      })) {
        void event;
      }
    });

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        reasoning: { effort: 'max' },
        tools: [expect.objectContaining({ name: 'weather' })],
      }),
      undefined,
    );
    expect((create.mock.calls as unknown as unknown[][])[0]?.[0]).not.toHaveProperty('tool_choice');
  });

  it('disables thinking on DeepSeek generateText', async () => {
    const adapter = new OpenAICompatibleModelAdapter(
      new ConfigService({ OPENAI_API_KEY: 'test-key' }),
    );
    const responsesCreate = vi.fn(async () => ({ output_text: '标题' }));
    const chatCreate = vi.fn(async () => ({ choices: [{ message: { content: '标题' } }] }));
    (adapter as unknown as { client: unknown }).client = {
      responses: { create: responsesCreate },
      chat: { completions: { create: chatCreate } },
    };

    await expect(
      adapter.generateText('deepseek-flash', [{ role: 'user', content: '起个标题' }]),
    ).resolves.toBe('标题');
    expect(responsesCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'deepseek/deepseek-flash',
        reasoning: { effort: 'none' },
      }),
      undefined,
    );
    expect(chatCreate).not.toHaveBeenCalled();

    await expect(
      adapter.generateText('deepseek-v4-pro', [{ role: 'user', content: '起个标题' }]),
    ).resolves.toBe('标题');
    expect(chatCreate).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'deepseek-v4-pro', thinking: { type: 'disabled' } }),
      undefined,
    );
    expect((chatCreate.mock.calls as unknown as unknown[][])[0]?.[0]).not.toHaveProperty(
      'reasoning_effort',
    );
  });

  it('keeps a Responses assistant turn when content is null', async () => {
    const adapter = new OpenAICompatibleModelAdapter(new ConfigService());
    await expect(
      (
        adapter as unknown as {
          toResponseInput: (
            messages: unknown[],
            model: string,
            options?: { replayReasoningWithTools?: boolean },
          ) => Promise<unknown[]>;
        }
      ).toResponseInput(
        [
          {
            role: 'assistant',
            content: null,
            reasoning: '没有正文的推理',
          },
        ],
        'deepseek-flash',
      ),
    ).resolves.toEqual([{ type: 'message', role: 'assistant', content: '' }]);
  });

  it('replays full multi-turn reasoning and tool chain for Responses when tools are enabled', async () => {
    const adapter = new OpenAICompatibleModelAdapter(new ConfigService());
    const input = await (
      adapter as unknown as {
        toResponseInput: (
          messages: unknown[],
          model: string,
          options?: { replayReasoningWithTools?: boolean },
        ) => Promise<unknown[]>;
      }
    ).toResponseInput(
      [
        { role: 'user', content: '第一轮' },
        {
          role: 'assistant',
          content: '交付',
          reasoning: '最终轮推理',
        },
        { role: 'user', content: '第二轮' },
        {
          role: 'assistant',
          content: null,
          reasoning: '工具轮推理',
          toolCalls: [
            {
              id: 'call-1',
              name: 'web_search',
              arguments: '{"query":"test"}',
              blockSequence: 1,
              providerIndex: 0,
            },
          ],
        },
        { role: 'tool', toolCallId: 'call-1', content: '{"ok":true}' },
        { role: 'user', content: '第三轮' },
      ],
      'deepseek-flash',
      { replayReasoningWithTools: true },
    );
    expect(input).toEqual([
      { type: 'message', role: 'user', content: '第一轮' },
      { type: 'reasoning', content: [{ type: 'reasoning_text', text: '最终轮推理' }] },
      { type: 'message', role: 'assistant', content: '交付' },
      { type: 'message', role: 'user', content: '第二轮' },
      { type: 'reasoning', content: [{ type: 'reasoning_text', text: '工具轮推理' }] },
      { type: 'message', role: 'assistant', content: '' },
      {
        type: 'function_call',
        call_id: 'call-1',
        name: 'web_search',
        arguments: '{"query":"test"}',
      },
      { type: 'function_call_output', call_id: 'call-1', output: '{"ok":true}' },
      { type: 'message', role: 'user', content: '第三轮' },
    ]);
  });

  it('preserves commentary phase and aggregates a Responses function call', async () => {
    const events = await collect(
      adapterWithEvents([
        {
          type: 'response.output_item.added',
          output_index: 0,
          item: { id: 'msg-1', type: 'message', role: 'assistant', phase: 'commentary' },
        },
        {
          type: 'response.output_text.delta',
          output_index: 0,
          item_id: 'msg-1',
          delta: '我先查询。',
        },
        {
          type: 'response.output_item.done',
          output_index: 0,
          item: { id: 'msg-1', type: 'message', role: 'assistant', phase: 'commentary' },
        },
        {
          type: 'response.output_item.added',
          output_index: 1,
          item: {
            id: 'fc-item',
            type: 'function_call',
            call_id: 'call-1',
            name: 'weather',
            arguments: '',
          },
        },
        {
          type: 'response.function_call_arguments.delta',
          output_index: 1,
          delta: '{"city":"深圳"}',
        },
        {
          type: 'response.output_item.done',
          output_index: 1,
          item: {
            id: 'fc-item',
            type: 'function_call',
            call_id: 'call-1',
            name: 'weather',
            arguments: '{"city":"深圳"}',
          },
        },
        {
          type: 'response.completed',
          response: {
            usage: {
              input_tokens: 20,
              output_tokens: 8,
              input_tokens_details: { cached_tokens: 4 },
            },
          },
        },
      ]),
    );

    expect(events).toEqual([
      { type: 'text.delta', delta: '我先查询。', blockSequence: 0, phase: 'pending' },
      { type: 'text.phase.completed', blockSequence: 0, phase: 'commentary' },
      {
        type: 'tool_calls.completed',
        calls: [
          {
            id: 'call-1',
            name: 'weather',
            arguments: '{"city":"深圳"}',
            blockSequence: 1,
            providerIndex: 1,
          },
        ],
      },
      expect.objectContaining({
        type: 'round.completed',
        finishReason: 'stop',
        usage: expect.objectContaining({ promptTokens: 20, completionTokens: 8, cachedTokens: 4 }),
      }),
    ]);
  });

  it('preserves final_answer on the first text delta', async () => {
    const events = await collect(
      adapterWithEvents([
        {
          type: 'response.output_item.added',
          output_index: 0,
          item: { id: 'msg-final', type: 'message', role: 'assistant', phase: 'final_answer' },
        },
        {
          type: 'response.output_text.delta',
          output_index: 0,
          item_id: 'msg-final',
          delta: '最终回答。',
        },
        {
          type: 'response.output_item.done',
          output_index: 0,
          item: { id: 'msg-final', type: 'message', role: 'assistant', phase: 'final_answer' },
        },
        { type: 'response.completed', response: { usage: { input_tokens: 10, output_tokens: 4 } } },
      ]),
    );
    expect(events.slice(0, 2)).toEqual([
      {
        type: 'text.delta',
        delta: '最终回答。',
        blockSequence: 0,
        phase: 'pending',
      },
      {
        type: 'text.phase.completed',
        blockSequence: 0,
        phase: 'final_answer',
      },
    ]);
  });

  it('uses output_item.done as authoritative when DeepSeek corrects the phase', async () => {
    const events = await collect(
      adapterWithEvents([
        {
          type: 'response.output_item.added',
          output_index: 0,
          item: { id: 'msg-1', type: 'message', role: 'assistant', phase: 'final_answer' },
        },
        {
          type: 'response.output_text.delta',
          output_index: 0,
          item_id: 'msg-1',
          delta: '前置文本',
        },
        {
          type: 'response.output_item.done',
          output_index: 0,
          item: { id: 'msg-1', type: 'message', role: 'assistant', phase: 'commentary' },
        },
        {
          type: 'response.completed',
          response: { usage: { input_tokens: 1, output_tokens: 1 } },
        },
      ]),
    );
    expect(events.slice(0, 2)).toEqual([
      expect.objectContaining({ type: 'text.delta', phase: 'pending', delta: '前置文本' }),
      { type: 'text.phase.completed', blockSequence: 0, phase: 'commentary' },
    ]);
  });
});

describe('fileRefMetadataText', () => {
  const base = {
    type: 'file_ref' as const,
    fileId: 'file-1',
    fileName: '正文.docx',
    mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    size: 1024,
  };

  it('uses a short hint for small attachments', () => {
    expect(fileRefMetadataText({ ...base, lineCount: 10 })).toContain('read_file(scope=file)');
    expect(fileRefMetadataText({ ...base, lineCount: 10 })).not.toContain('scope=section');
  });

  it('uses a long-document playbook when line count or size is large', () => {
    const text = fileRefMetadataText({ ...base, lineCount: 236, size: 221_538 });
    expect(text).toContain('scope=section');
    expect(text).toContain('lines 1..236');
    expect(text).toContain('search_file');
  });
});

describe('OpenAICompatibleModelAdapter native tool_search (Responses API)', () => {
  it('serializes tool_search as native client tool, parses tool_search_call, and replays tool_search_output', async () => {
    const adapter = new OpenAICompatibleModelAdapter(
      new ConfigService({ OPENAI_API_KEY: 'test-key' }),
    );
    const create = vi.fn(async () => ({
      async *[Symbol.asyncIterator]() {
        yield {
          type: 'response.output_item.added',
          output_index: 0,
          item: {
            type: 'tool_search_call',
            id: 'item-1',
            status: 'in_progress',
            call_id: 'call_ts_2',
            arguments: {},
            execution: 'client',
          },
        };
        yield {
          type: 'response.output_item.done',
          output_index: 0,
          item: {
            type: 'tool_search_call',
            id: 'item-1',
            status: 'completed',
            call_id: 'call_ts_2',
            arguments: { query: 'daily quotes' },
            execution: 'client',
          },
        };
        yield {
          type: 'response.completed',
          response: { usage: { input_tokens: 100, output_tokens: 10 } },
        };
      },
    }));
    (adapter as unknown as { client: unknown }).client = {
      responses: { create },
    };

    const events = [];
    for await (const event of adapter.streamRound({
      model: 'deepseek-flash',
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: '查行情' },
        {
          role: 'assistant',
          content: null,
          toolCalls: [
            {
              id: 'call_ts_1',
              name: 'tool_search',
              arguments: '{"query":"weather"}',
              blockSequence: 0,
              providerIndex: 0,
            },
          ],
        },
        {
          role: 'tool',
          toolCallId: 'call_ts_1',
          content: JSON.stringify({
            ok: true,
            output: {
              tools: [
                {
                  name: 'mcp__tushare__daily',
                  description: '日线行情',
                  parameters: { type: 'object', properties: { code: { type: 'string' } } },
                },
              ],
            },
          }),
        },
      ],
      tools: [
        {
          name: 'tool_search',
          description: 'Search deferred tools',
          parameters: { type: 'object', properties: { query: { type: 'string' } } },
        },
      ],
      reasoningEffort: 'high',
    })) {
      events.push(event);
    }

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        tools: [
          expect.objectContaining({
            type: 'tool_search',
            execution: 'client',
            description: 'Search deferred tools',
          }),
        ],
        input: expect.arrayContaining([
          expect.objectContaining({
            type: 'tool_search_call',
            call_id: 'call_ts_1',
            execution: 'client',
            arguments: { query: 'weather' },
          }),
          expect.objectContaining({
            type: 'tool_search_output',
            call_id: 'call_ts_1',
            status: 'completed',
            tools: [
              expect.objectContaining({
                type: 'function',
                name: 'mcp__tushare__daily',
                description: '日线行情',
              }),
            ],
          }),
        ]),
      }),
      undefined,
    );
    expect(events).toContainEqual({
      type: 'tool_calls.completed',
      calls: [
        expect.objectContaining({
          id: 'call_ts_2',
          name: 'tool_search',
          arguments: '{"query":"daily quotes"}',
        }),
      ],
    });
  });

  it('deduplicates repeated tool names across top-level tools and multiple tool_search_output items', async () => {
    const adapter = new OpenAICompatibleModelAdapter(
      new ConfigService({ OPENAI_API_KEY: 'test-key' }),
    );
    const create = vi.fn(async () => ({
      async *[Symbol.asyncIterator]() {
        yield {
          type: 'response.completed',
          response: { usage: { input_tokens: 100, output_tokens: 10 } },
        };
      },
    }));
    (adapter as unknown as { client: unknown }).client = {
      responses: { create },
    };

    for await (const event of adapter.streamRound({
      model: 'deepseek-flash',
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: '查行情' },
        {
          role: 'assistant',
          content: null,
          toolCalls: [
            { id: 'ts_1', name: 'tool_search', arguments: '{"query":"a"}', blockSequence: 0, providerIndex: 0 },
          ],
        },
        {
          role: 'tool',
          toolCallId: 'ts_1',
          content: JSON.stringify({
            ok: true,
            output: {
              tools: [
                { name: 'direct_tool', description: 'dup top', parameters: { type: 'object' } },
                { name: 'mcp__a', description: 'tool a', parameters: { type: 'object' } },
              ],
            },
          }),
        },
        {
          role: 'assistant',
          content: null,
          toolCalls: [
            { id: 'ts_2', name: 'tool_search', arguments: '{"query":"b"}', blockSequence: 0, providerIndex: 0 },
          ],
        },
        {
          role: 'tool',
          toolCallId: 'ts_2',
          content: JSON.stringify({
            ok: true,
            output: {
              tools: [
                { name: 'mcp__a', description: 'tool a dup', parameters: { type: 'object' } },
                { name: 'mcp__b', description: 'tool b', parameters: { type: 'object' } },
              ],
            },
          }),
        },
      ],
      tools: [
        { name: 'direct_tool', description: 'Direct', parameters: { type: 'object' } },
        { name: 'tool_search', description: 'Search', parameters: { type: 'object' } },
      ],
      reasoningEffort: 'high',
    })) {
      void event;
    }

    const request = (create.mock.calls as unknown as Array<[Record<string, unknown>]>)[0]?.[0];
    const input = (request?.input ?? []) as Array<Record<string, unknown>>;
    const outputs = input.filter((item) => item.type === 'tool_search_output');
    expect(outputs).toHaveLength(2);
    expect((outputs[0]?.tools as Array<{ name: string }>).map((t) => t.name)).toEqual(['mcp__a']);
    expect((outputs[1]?.tools as Array<{ name: string }>).map((t) => t.name)).toEqual(['mcp__b']);
  });
});
