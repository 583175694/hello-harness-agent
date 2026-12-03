import { describe, expect, it } from 'vitest';
import { buildZipBuffer } from '../../../src/artifacts/zip-builder';

describe('buildZipBuffer', () => {
  it('builds a valid ZIP archive with deduplicated filenames', () => {
    const zip = buildZipBuffer([
      { name: '报告.md', content: Buffer.from('# 调研报告', 'utf8') },
      { name: '报告.md', content: Buffer.from('# 第二份报告', 'utf8') },
      { name: 'data.csv', content: Buffer.from('a,b\n1,2\n', 'utf8') },
    ]);

    expect(zip.readUInt32LE(0)).toBe(0x04034b50); // Local file header signature
    const text = zip.toString('utf8');
    expect(text).toContain('报告.md');
    expect(text).toContain('报告-2.md');
    expect(text).toContain('data.csv');
    // End of central directory signature near end
    expect(zip.readUInt32LE(zip.length - 22)).toBe(0x06054b50);
  });
});
