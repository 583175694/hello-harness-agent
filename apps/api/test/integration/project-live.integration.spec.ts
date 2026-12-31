import { Test } from '@nestjs/testing';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { SessionTitleService } from '../../src/sessions/session-title.service';
import { AgentRuntimeService } from '../../src/agent-runtime/agent-runtime.service';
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
    let ordinaryId: string | undefined;
    let defaultId: string | undefined;
    let projectId: string | undefined;
    try {
      await app.init();
      vi.spyOn(app.get(SessionTitleService), 'generate').mockResolvedValue('__test__ 会话');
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
          '有问题时根据项目历史简短作答并引用来源。没有问题时只回复“收到”。不要追问或调用工具。',
      });
      projectId = project.id;
      const runtime = app.get(AgentRuntimeService);
      const execute = runtime.run.bind(runtime);
      type Sample = { firstTextMs?: number; prompt: number; cached: number; completion: number };
      const measurements = new Map<string, Sample>();
      let started = 0;
      vi.spyOn(runtime, 'run').mockImplementation(async function* (input) {
        const metrics: Sample = { prompt: 0, cached: 0, completion: 0 };
        measurements.set(input.runId!, metrics);
        for await (const event of execute(input)) {
          if (event.type === 'text.delta' && event.delta.trim())
            metrics.firstTextMs ??= Date.now() - started;
          if (event.type === 'model.round.completed') {
            metrics.prompt +=
              event.observation.promptTokens ?? event.observation.estimatedPromptTokens;
            metrics.cached += event.observation.cachedTokens ?? 0;
            metrics.completion += event.observation.completionTokens ?? 0;
          }
          yield event;
        }
      });
      const chat = async (content: string, target: string | null = project.id) => {
        const { session } = await post(
          target === null ? '/sessions' : '/projects/' + target + '/sessions',
          {
            title: '__test__ 会话',
          },
        );
        if (target === null) ordinaryId = session.id;
        started = Date.now();
        const run = await post('/sessions/' + session.id + '/runs', {
          content,
          model: 'deepseek-flash',
          reasoningEffort: 'off',
          idempotencyKey: crypto.randomUUID(),
        });
        const snapshot = await vi.waitFor(
          async () => {
            const { body } = await api.get(root + '/runs/' + run.runId).expect(200);
            if (body.control?.activeInterrupt)
              return { ...body, error: { code: JSON.stringify(body.control.activeInterrupt) } };
            expect(['queued', 'running']).not.toContain(body.status);
            return body;
          },
          { timeout: 45000, interval: 250 },
        );
        expect(snapshot.status, snapshot.error?.code).toBe('completed');
        if (target !== null)
          await vi.waitFor(
            async () => {
              expect(
                await db.projectMessageEmbedding.count({
                  where: { messageId: run.userMessageId, projectId: target },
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
      expect(result.answer).toMatch(/10\s*万|十万|100,?000/);
      expect(run.historySnapshot).toMatchObject({
        refs: expect.arrayContaining([
          expect.objectContaining({ messageId: source.userMessageId, cited: true }),
        ]),
      });
      expect(await db.projectMessageEmbedding.count({ where: { projectId: project.id } })).toBe(2);
      // Remove the first question so it cannot become evidence for the paired measurement.
      await db.session.delete({ where: { id: run.sessionId } });
      const pairedQuery = '项目成本上限是多少？请查阅聊天历史直接回答，没有依据时答未知。';
      const paired = await chat(pairedQuery);
      const pairedRun = await db.agentRun.findUniqueOrThrow({ where: { id: paired.runId } });
      expect(paired.answer).toMatch(/10\s*万|十万|100,?000/);
      expect(pairedRun.historySnapshot).toMatchObject({
        refs: expect.arrayContaining([
          expect.objectContaining({ messageId: source.userMessageId, cited: true }),
        ]),
      });
      const control = await chat(pairedQuery, null);
      const controlRun = await db.agentRun.findUniqueOrThrow({ where: { id: control.runId } });
      expect(JSON.stringify(controlRun.historySnapshot)).not.toContain(source.userMessageId);
      expect(control.answer).toContain('未知');
      expect(control.answer).not.toMatch(/10\s*万|十万|100,?000/);
      // Separate sessions, fully indexed before each query. No profile-specific instructions.
      const workspace = await post('/projects', {
        name: crypto.randomUUID(),
        memoryMode: 'default',
      });
      defaultId = workspace.id;
      const profile = await chat('我家在杭州西湖区，平时做工业设计，爱好攀岩、陶艺。', defaultId);
      for (const [question, expected] of [
        ['请你介绍下我', /工业设计/],
        ['我住在哪', /杭州|西湖区/],
        ['我住在哪里？', /杭州|西湖区/],
      ] as const) {
        const reply = await chat(question, defaultId);
        const record = await db.agentRun.findUniqueOrThrow({ where: { id: reply.runId } });
        console.info('Synthetic project check', question, reply.answer.slice(0, 180));
        expect.soft(reply.answer).toMatch(expected);
        expect.soft(record.historySnapshot).toMatchObject({
          refs: expect.arrayContaining([
            expect.objectContaining({ messageId: profile.userMessageId, cited: true }),
          ]),
        });
        expect.soft(JSON.stringify(record.historySnapshot)).not.toContain(source.userMessageId);
      }
      const ordinary = measurements.get(control.runId)!;
      const isolated = measurements.get(paired.runId)!;
      for (const sample of [ordinary, isolated]) {
        expect(sample.firstTextMs).toBeGreaterThan(0);
        expect(sample.prompt).toBeGreaterThan(0);
      }
      console.info(
        'Live project retrieval',
        JSON.stringify({
          automatic: { similarity: hit.similarity, ...measurements.get(result.runId) },
          ordinary,
          isolated,
          extraPrompt: isolated.prompt - ordinary.prompt,
        }),
      );
    } finally {
      vi.restoreAllMocks();
      if (ordinaryId) await db.session.delete({ where: { id: ordinaryId } });
      if (defaultId) await db.project.delete({ where: { id: defaultId } });
      if (projectId) await db.project.delete({ where: { id: projectId } });
      await app.close();
    }
  },
);
