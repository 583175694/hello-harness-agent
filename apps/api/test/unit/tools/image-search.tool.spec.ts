import { describe, expect, it, vi } from 'vitest';

import { AGENT_ERROR_CODES, AGENT_TOOL_NAMES } from '@harness/agent-protocol';
import type { ImageSearchService } from '../../../src/image-search/image-search.service';
import { ImageSearchTool } from '../../../src/tools/image-search.tool';

const context = {
  userId: 'local-user',
  sessionId: 'session-1',
  runId: 'run-1',
  messageId: 'message-1',
  toolCallId: 'call-1',
};

describe('ImageSearchTool', () => {
  it('exposes availability and returns image results on success', async () => {
    const imageSearch = {
      isEnabled: vi.fn().mockReturnValue(true),
      search: vi.fn().mockResolvedValue({
        query: 'modern office',
        providers: ['pexels'],
        results: [
          {
            id: 'pexels-100',
            provider: 'pexels',
            url: '/api/media/images/pexels-100.jpg',
            width: 1600,
            height: 900,
          },
        ],
      }),
    } as unknown as ImageSearchService;

    const tool = new ImageSearchTool(imageSearch);
    expect(tool.name).toBe(AGENT_TOOL_NAMES.imageSearch);
    expect(tool.isAvailable()).toBe(true);

    const res = await tool.execute(
      { query: 'modern office', orientation: 'landscape', count: 1 },
      context,
    );

    expect(res.status).toBe('succeeded');
    if (res.status === 'succeeded') {
      expect(res.output.results).toHaveLength(1);
      expect(res.logFields).toEqual({ 结果: 1, 源: 'pexels' });
    }
  });

  it('maps timeout, cancel, and provider failures to stable error codes', async () => {
    const timeoutErr = new Error('timed out');
    timeoutErr.name = 'TimeoutError';

    const imageSearch = {
      isEnabled: vi.fn().mockReturnValue(true),
      search: vi
        .fn()
        .mockRejectedValueOnce(timeoutErr)
        .mockRejectedValueOnce(new Error('aborted'))
        .mockRejectedValueOnce(new Error('network error')),
    } as unknown as ImageSearchService;

    const tool = new ImageSearchTool(imageSearch);

    const timeoutRes = await tool.execute({ query: 'forest' }, context);
    expect(timeoutRes.status).toBe('timeout');
    if (timeoutRes.status !== 'succeeded') {
      expect(timeoutRes.error.code).toBe(AGENT_ERROR_CODES.imageSearchTimeout);
    }

    const controller = new AbortController();
    controller.abort();
    const cancelledRes = await tool.execute(
      { query: 'forest' },
      { ...context, signal: controller.signal },
    );
    expect(cancelledRes.status).toBe('cancelled');
    if (cancelledRes.status !== 'succeeded') {
      expect(cancelledRes.error.code).toBe(AGENT_ERROR_CODES.imageSearchCancelled);
    }

    const failedRes = await tool.execute({ query: 'forest' }, context);
    expect(failedRes.status).toBe('failed');
    if (failedRes.status !== 'succeeded') {
      expect(failedRes.error.code).toBe(AGENT_ERROR_CODES.imageSearchProviderFailed);
    }
  });
});
