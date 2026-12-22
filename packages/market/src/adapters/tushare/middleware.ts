import type { McpToolMiddleware } from '@harness/agent-extension';
import { supportsTushare, tushareArguments } from './endpoints.js';

export function createTushareMcpMiddleware(): McpToolMiddleware {
  return {
    id: 'market.tushare',
    match(tool) {
      return supportsTushare(tool);
    },
    beforeCall(tool, args) {
      return tushareArguments(tool, args);
    },
    afterCall(tool, rawResult, mapped) {
      if (
        mapped.status === 'succeeded' &&
        supportsTushare(tool) &&
        rawResult.structuredContent &&
        mapped.output === '(empty)'
      ) {
        return {
          status: 'succeeded',
          output: JSON.stringify(rawResult.structuredContent),
        };
      }
      return mapped;
    },
  };
}
