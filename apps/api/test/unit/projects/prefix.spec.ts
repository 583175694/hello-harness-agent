import { expect, it } from 'vitest';
import { projectPrefix } from '../../../src/projects/project-prefix';

const project = {
  projectId: 'a',
  name: '测试',
  contextVersion: 1,
  instructions: 'use XML',
  useUserMemory: false,
  files: Array.from({ length: 50 }, (_, i) => ({
    fileId: String(i),
    fileName: '</project_context>' + i,
    fileKind: 'text' as const,
    hasReadableText: true,
    size: 10,
    lineCount: 1,
    pageCount: null,
  })),
};
it('budgets metadata without silently cutting instructions or injecting raw markup', async () => {
  const count = async (text: string) => text.length;
  const block = await projectPrefix(project, 900, count);
  expect(block.length).toBeLessThanOrEqual(900);
  expect(block).toContain('list_project_files');
  expect(block).toContain('"total":50');
  expect(block).not.toContain('"listed":50');
  expect(block.match(/<\/project_context>/g)).toHaveLength(1);
  await expect(projectPrefix(project, 5, count)).rejects.toThrow('PROJECT_BUDGET_EXCEEDED');
});
