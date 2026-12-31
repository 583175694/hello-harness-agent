import { ConfigService } from '@nestjs/config';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryConfigService } from '../../../src/memory/memory.config';

afterEach(() => {
  vi.unstubAllEnvs();
});

it.each([
  [undefined, undefined, true, true],
  ['false', 'true', false, true],
  ['true', 'false', true, false],
  ['0', '0', false, false],
] as const)('keeps C7 read=%s and write=%s independent', (read, write, canRead, canWrite) => {
  vi.stubEnv('MEMORY_READ_ENABLED', read);
  vi.stubEnv('MEMORY_WRITE_ENABLED', write);
  const memory = new MemoryConfigService(new ConfigService());
  expect(memory.readEnabled).toBe(canRead);
  expect(memory.writeEnabled).toBe(canWrite);
});
