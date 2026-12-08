import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MODEL_ID,
  MODEL_CATALOG,
  getConfiguredModel,
  getDefaultModel,
} from '../../../src/model/model-catalog';
import { PublicModelConfigController } from '../../../src/model/public-model-config.controller';

describe('model catalog', () => {
  it('declares supported conversation models without storing credentials', () => {
    expect(MODEL_CATALOG.map((model) => model.id)).toEqual(['deepseek-flash', 'deepseek-v4-pro']);
    expect(MODEL_CATALOG.every((model) => model.baseUrl.includes('tokenhub.tencentmaas.com'))).toBe(
      true,
    );
    expect(JSON.stringify(MODEL_CATALOG)).not.toMatch(/api.?key|secret/i);
    expect(getConfiguredModel('deepseek-flash')).toMatchObject({
      api: 'responses',
      supportsNativeToolSearch: true,
      upstreamModel: 'deepseek/deepseek-flash',
      supportsVision: true,
    });
    expect(getConfiguredModel('deepseek-v4-pro')?.supportsVision).toBeUndefined();
  });

  it('resolves the selected default and model ids case-insensitively', () => {
    expect(getDefaultModel().id).toBe(DEFAULT_MODEL_ID);
    expect(getConfiguredModel('deepseek-flash')?.id).toBe('deepseek-flash');
    expect(getConfiguredModel('DeepSeek-V4-Pro')?.id).toBe('deepseek-v4-pro');
    expect(getConfiguredModel('unknown-model')).toBeUndefined();
  });

  it('publishes the code-defined provider context profile for baseline gating', () => {
    const controller = new PublicModelConfigController(
      {
        profile: () => ({
          provider: 'deepseek',
          reasoning: { supported: true, levels: ['off', 'high'], default: 'high' },
        }),
      } as never,
      { readEnabled: true, writeEnabled: true } as never,
    );
    expect(controller.getPublicConfig().models[0]?.context).toEqual({
      contextWindowTokens: 1_000_000,
      maxOutputTokens: 384_000,
      compactionTriggerTokens: 160_000,
      toolResultMaxTokens: 8_000,
      toolResultsRoundBudgetTokens: 16_000,
      tokenizer: 'deepseek-v3',
      source: 'https://api-docs.deepseek.com/quick_start/pricing/',
      verified: true,
    });
  });
});
