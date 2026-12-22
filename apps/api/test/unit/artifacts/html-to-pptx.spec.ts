import { describe, expect, it } from 'vitest';
import { runWithPptExportSlot } from '../../../src/artifacts/html-to-pptx';

describe('runWithPptExportSlot', () => {
  it('limits concurrent PPT exports and releases slots on completion or failure', async () => {
    let active = 0;
    let peak = 0;
    const tasks = [1, 2, 3, 4].map((index) =>
      runWithPptExportSlot(async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 15));
        active -= 1;
        if (index === 2) throw new Error('export failed');
        return index;
      }, 2),
    );

    const results = await Promise.allSettled(tasks);
    expect(peak).toBeLessThanOrEqual(2);
    expect(results[0]).toEqual({ status: 'fulfilled', value: 1 });
    expect(results[1]?.status).toBe('rejected');
    expect(results[2]).toEqual({ status: 'fulfilled', value: 3 });
    expect(results[3]).toEqual({ status: 'fulfilled', value: 4 });
  });

  it('allows nested re-entrant calls without deadlocking even when maxConcurrency is 1', async () => {
    const result = await runWithPptExportSlot(async () => {
      return await runWithPptExportSlot(async () => 'nested-ok', 1);
    }, 1);
    expect(result).toBe('nested-ok');
  });
});
