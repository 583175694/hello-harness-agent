import { Test } from '@nestjs/testing';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/database/prisma.service';
import { MemoryEmbeddingService } from '../../src/memory/memory.embedding.service';
import { MemoryConfigService } from '../../src/memory/memory.config';
import { ProjectMessageSearch } from '../../src/projects/project-message-search';

// Opt in only on a migrated, isolated local-auth test DB. Uses both paid gateways.
it.runIf(process.env.TEST_PROJECT_E2E === 'true')(
  'answers a paraphrase through real HTTP runs and pgvector',
  async () => {
    const url = new URL(process.env.DATABASE_URL!);
    expect(url.pathname).toMatch(/_test$/);
    expect(process.env.AUTH_MODE).toBe('local');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const app = mod.createNestApplication();
    const db = app.get(PrismaService);
    let projectId: string | undefined;
    try {
      await app.init();
      expect(app.get(MemoryConfigService).resolveEmbeddingMode()).toBe('gateway');
      const api = request(app.getHttpServer());
      const root = '/api/agent';
      const post = async (path: string, input: object) =>
        (
          await api
            .post(root + path)
            .send(input)
            .expect(201)
        ).body;
      const project = await post('/projects', {
        name: crypto.randomUUID(),
        memoryMode: 'project_only',
        instructions:
          '用户陈述事实时只回复“收到”。提问时根据项目历史直接简短作答并引用来源。不要追问或调用工具。',
      });
      projectId = project.id;
      const chat = async (content: string) => {
        const { session } = await post('/projects/' + project.id + '/sessions', {
          title: '__test__ 会话',
        });
        const run = await post('/sessions/' + session.id + '/runs', {
          content,
          model: 'deepseek-flash',
          reasoningEffort: 'off',
          idempotencyKey: crypto.randomUUID(),
        });
        const snapshot = await vi.waitFor(
          async () => {
            const { body } = await api.get(root + '/runs/' + run.runId).expect(200);
            if (body.control?.activeInterrupt) return body;
            expect(['queued', 'running']).not.toContain(body.status);
            return body;
          },
          { timeout: 45000, interval: 250 },
        );
        expect(snapshot.status, snapshot.error?.code).toBe('completed');
        await vi.waitFor(
          async () => {
            expect(
              await db.projectMessageEmbedding.count({
                where: { messageId: run.userMessageId, projectId: project.id },
              }),
            ).toBe(1);
          },
          { timeout: 10000 },
        );
        return { ...run, answer: snapshot.assistantContent as string };
      };
      const source = await chat('项目预算不超过10万元');
      const search = vi.spyOn(app.get(ProjectMessageSearch), 'find');
      const embed = vi.spyOn(app.get(MemoryEmbeddingService), 'embedText');
      const query = '成本上限是多少？';
      const result = await chat(query);
      const hits = await search.mock.results[0]?.value;
      const hit = hits?.find(
        (item: { message: { id: string } }) => item.message.id === source.userMessageId,
      );
      expect(hit?.similarity).toBeGreaterThanOrEqual(0.55);
      expect(embed.mock.calls.filter(([text]) => text === query)).toHaveLength(1);
      const run = await db.agentRun.findUniqueOrThrow({ where: { id: result.runId } });
      expect(run.historySnapshot).toMatchObject({
        refs: expect.arrayContaining([
          expect.objectContaining({ messageId: source.userMessageId }),
        ]),
      });
      expect(result.answer).toMatch(/10\s*万|十万|100,?000/);
      expect(await db.projectMessageEmbedding.count({ where: { projectId: project.id } })).toBe(2);
      console.info('Live project retrieval', {
        similarity: hit.similarity,
        answer: result.answer.slice(0, 180),
      });
    } finally {
      vi.restoreAllMocks();
      if (projectId) await db.project.delete({ where: { id: projectId } });
      await app.close();
    }
  },
);
