import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runPptVisualCritic } from '../../../src/artifacts/ppt-visual-critic';

describe('runPptVisualCritic', () => {
  const originalKey = process.env.OPENAI_API_KEY;
  const originalEnabled = process.env.PPT_VISUAL_CRITIC_ENABLED;

  afterEach(() => {
    process.env.OPENAI_API_KEY = originalKey;
    process.env.PPT_VISUAL_CRITIC_ENABLED = originalEnabled;
  });

  it('fails open when API key is missing', async () => {
    delete process.env.OPENAI_API_KEY;
    const res = await runPptVisualCritic({
      contactSheetPath: '/tmp/non-existent.png',
      slideCount: 4,
      apiKey: '',
    });
    expect(res.skipped).toBe(true);
    expect(res.reason).toBe('missing_api_key');
  });

  it('parses pass and revise JSON verdicts from vision response', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ppt-critic-'));
    const sheetPath = join(dir, 'sheet.png');
    await writeFile(sheetPath, Buffer.from('fake-png'));

    try {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          choices: [
            {
              message: {
                content: '{"verdict":"revise","issues":["Slide 3: chart title overlaps top border"]}',
              },
            },
          ],
        }),
      });

      const res = await runPptVisualCritic({
        contactSheetPath: sheetPath,
        slideCount: 6,
        apiKey: 'test-key',
        fetchImpl: fetchMock as unknown as typeof fetch,
      });

      expect(res.skipped).toBe(false);
      expect(res.verdict).toBe('revise');
      expect(res.issues).toEqual(['Slide 3: chart title overlaps top border']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('fails open when fetch throws', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ppt-critic-'));
    const sheetPath = join(dir, 'sheet.png');
    await writeFile(sheetPath, Buffer.from('fake-png'));

    try {
      const fetchMock = vi.fn().mockRejectedValue(new Error('network down'));
      const res = await runPptVisualCritic({
        contactSheetPath: sheetPath,
        slideCount: 3,
        apiKey: 'test-key',
        fetchImpl: fetchMock as unknown as typeof fetch,
      });
      expect(res.skipped).toBe(true);
      expect(res.reason).toBe('request_failed');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
