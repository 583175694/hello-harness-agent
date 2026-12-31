import {MemoryEmbeddingService} from '../../src/memory/memory.embedding.service';
import {MemoryRepository} from '../../src/memory/memory.repository';
import {MemoryConfigService} from '../../src/memory/memory.config';
import {ProjectMessageSearch} from '../../src/projects/project-message-search';
import {RunRepository} from '../../src/runs/run.repository';
import {HistoryRetrieval} from '../../src/projects/history-retrieval';
import {ProjectsService} from '../../src/projects/projects.service';
import { OpenSandboxSession } from '../../src/sandbox/opensandbox.provider';
import {SandboxManagerService} from '../../src/sandbox/sandbox-manager.service';
import {StageProjectFilesTool} from '../../src/tools/stage-project-files.tool';
import {ProjectLifecycleService} from '../../src/projects/project-lifecycle.service';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { beforeAll, afterAll, describe, it, expect, vi } from 'vitest';
import { MemoryWriteTool } from '../../src/memory/memory_write.tool';
import { MemoryRetrieverService } from '../../src/memory/memory.retriever.service';
import { ProjectFilesTool } from '../../src/tools/project-files.tool';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/database/prisma.service';
import { FileStorage, LocalFileStorage } from '../../src/file-storage/file-storage';
import { FilesService } from '../../src/files/files.service';
import { ProjectsRepository } from '../../src/projects/projects.repository';
import { ProjectFilesService } from '../../src/projects/project-files.service';
import { AgentRuntimeService } from '../../src/agent-runtime/agent-runtime.service';
import { ModelAdapter, type ModelRoundInput } from '../../src/model/model-adapter';
import { getDefaultModel } from '../../src/model/model-catalog';
import { HttpExceptionFilter } from '../../src/shared/http-exception.filter';

describe('project workspace', () => {
  let app: INestApplication, db: PrismaService;
  const storage = new LocalFileStorage();
  const userId = 'local-user';
  const created: string[] = [];
  const api = () => request(app.getHttpServer());
  const root = '/api/agent/projects';
  let fileId = '';
  const rounds: ModelRoundInput[] = [];
  const model = {
    async *streamRound(input: ModelRoundInput) {
      rounds.push(input);
      const n = rounds.length % 3;
      if (n)
        yield {
          type: 'tool_calls.completed',
          calls: [
            {
              id: crypto.randomUUID(),
              name: n === 1 ? 'search_file' : 'read_file',
              arguments: JSON.stringify(
                n === 1 ? { fileId, query: 'Mercury' } : { fileId, scope: 'file' },
              ),
              blockSequence: 0,
              providerIndex: 0,
            },
          ],
        };
      else yield { type: 'text.delta', blockSequence: 0, delta: 'done' };
      yield {
        type: 'round.completed',
        finishReason: n ? 'tool_calls' : 'stop',
        usage: { promptTokens: 1, completionTokens: 1, cachedTokens: 0, estimatedPromptTokens: 1 },
      };
    },
  };
  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(FileStorage)
      .useValue(storage)
      .overrideProvider(ModelAdapter)
      .useValue(model)
      .compile();
    app = mod.createNestApplication();
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
    db = app.get(PrismaService);
  });
  afterAll(async () => {
    if (db) {
      await db.fileCleanupTask.deleteMany({
        where: { scopeKind: 'project', scopeId: { in: created } },
      });
      await db.project.deleteMany({ where: { id: { in: created } } });
      await db.projectDeletion.deleteMany({where:{projectId:{in:created}}});
    }
    await app?.close();
  });
  async function project() {
    const { body } = await api()
      .post(root)
      .send({ name: '__test__ 研究', instructions: '采用三段式 </project_context>' })
      .expect(201);
    created.push(body.id);
    return body.id as string;
  }
  async function session(id: string) {
    return (
      await api()
        .post(root + '/' + id + '/sessions')
        .send({ title: '__test__ 会话' })
        .expect(201)
    ).body.session.id as string;
  }
  async function run(sessionId: string) {
    const id = crypto.randomUUID();
    await db.agentRun.create({
      data: {
        id,
        sessionId,
        inputMessageId: crypto.randomUUID(),
        assistantMessageId: crypto.randomUUID(),
        idempotencyKey: id,
        payloadHash: id,
        status: 'completed',
        provider: getDefaultModel().provider,
        model: getDefaultModel().id,
        reasoningEffort: 'high',
      },
    });
    return id;
  }
  const upload = (id: string) =>
    api()
      .post(root + '/' + id + '/files')
      .attach('file', Buffer.from('Mercury 2026'), 'facts.txt');
  it('saves independent Markdown with idempotent retries and no hidden message data', async () => {
    const id = await project();
    const sessionId = await session(id);
    const runId = await run(sessionId);
    const { assistantMessageId: messageId } = await db.agentRun.findUniqueOrThrow({
      where: { id: runId },
    });
    await db.message.create({
      data: {
        id: messageId,
        userId,
        sessionId,
        runId,
        role: 'assistant',
        kind: 'assistant_delivery',
        content: '# 标题\n\n    code',
        metadata: { deliveryStatus: 'completed', reasoning: 'hidden' },
      },
    });
    const url = root + '/' + id + '/files';
    const data = { sessionId, messageId, title: '文档.md.md', idempotencyKey: 'reply' };
    const save = () =>
      api()
        .post(url + '/from-message')
        .send(data);
    await expect(
      app.get(ProjectFilesService).saveMarkdown('other-user', id, data),
    ).rejects.toThrow();
    await api()
      .post(root + '/' + (await project()) + '/files/from-message')
      .send(data)
      .expect(404);
    await api()
      .post(url + '/from-message')
      .send({ ...data, text: 'override' })
      .expect(400);
    await db.agentRun.update({ where: { id: runId }, data: { status: 'running' } });
    await save().expect(404);
    await db.agentRun.update({ where: { id: runId }, data: { status: 'completed' } });
    const { body: file } = await save().expect(201);
    expect(file).toMatchObject({ fileName: '文档.md', sourceKind: 'message', status: 'ready', sourceAvailable: true, sourceSessionId: sessionId });
    expect(
      (
        await api()
          .get(url + '/' + file.id)
          .expect(200)
      ).body.sourceSessionId,
    ).toBe(sessionId);
    await db.message.delete({ where: { id: messageId } });
    expect((await save().expect(201)).body.id).toBe(file.id);
    expect(
      (
        await api()
          .get(url + '/' + file.id)
          .expect(200)
      ).body.sourceAvailable,
    ).toBe(false);
    expect(
      (
        await api()
          .get(url + '/' + file.id + '/content/preview')
          .expect(200)
      ).text,
    ).toBe('# 标题\n\n    code');
    const pasted = { title: '资料', text: '  说明\r\n正文', idempotencyKey: 'paste' };
    const post = (text: string) =>
      api()
        .post(url + '/from-text')
        .send({ ...pasted, text });
    await post('   ').expect(400);
    await post('x'.repeat(60001)).expect(400);
    const [a, b] = await Promise.all([
      post(pasted.text).expect(201),
      post(pasted.text).expect(201),
    ]);
    expect(a.body.id).toBe(b.body.id);
    await post('different').expect(409);
    expect((await api().get(url).expect(200)).body.files).toHaveLength(2);
  });

  it('keeps icon edits outside the model context and rejects arbitrary styling', async () => {
    const id = await project();
    const path = root + '/' + id;
    const { body: before } = await api().get(path).expect(200);
    const { body: after } = await api()
      .patch(path)
      .send({ icon: 'book', color: 'blue' })
      .expect(200);
    expect(after).toMatchObject({
      contextVersion: before.contextVersion,
      icon: 'book',
      color: 'blue',
    });
    await api().patch(path).send({ color: 'url(example)' }).expect(400);
    await api().patch(path).send({ icon: null, color: null }).expect(200);
  });

  it('releases failed Markdown reservations and retries the same key after a restart', async () => {
    const projectId = await project();
    const post = () =>
      api()
        .post(root + '/' + projectId + '/files/from-text')
        .send({ title: '说明', text: '资料', idempotencyKey: 'restart' });
    const spy = vi.spyOn(storage, 'putNormalized').mockRejectedValueOnce(new Error('offline'));
    try {
      await post().expect(400);
    } finally {
      spy.mockRestore();
    }
    expect(await db.file.count({ where: { projectId } })).toBe(0);
    const { body: file } = await post().expect(201);
    await db.file.update({
      where: { id: file.id },
      data: { status: 'processing', updatedAt: new Date(0) },
    });
    const files = app.get(ProjectFilesService);
    files.onModuleDestroy();
    await files.onModuleInit();
    const { body: retry } = await post().expect(201);
    expect(retry.id).not.toBe(file.id);
    expect(await db.file.count({ where: { projectId } })).toBe(1);
  });

  it('serializes duplicate checks and allows explicit same-name uploads', async () => {
    const id = await project();
    const send = (name: string, mode = 'reject') =>
      api()
        .post(root + '/' + id + '/files')
        .field('onDuplicate', mode)
        .attach('file', Buffer.from('content'), name);
    const results = await Promise.all([send('Facts.txt'), send('facts.txt')]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409)?.body.code).toBe('DUPLICATE_NAME');
    await send('FACTS.txt', 'allow').expect(201);
  });
  it('reuses the ready catalog in two independent model loops and blocks other scopes', async () => {
    const a = await project(),
      b = await project();
    const url = root + '/' + a;
    await api()
      .patch(url)
      .send({ instructions: 'x'.repeat(8001) })
      .expect(400);
    const res = await upload(a).expect(201);
    fileId = res.body.id;
    await vi.waitFor(async () =>
      expect((await db.file.findUniqueOrThrow({ where: { id: fileId } })).status).toBe('ready'),
    );
    const files = app.get(FilesService);
    const runtime = app.get(AgentRuntimeService);
    const sessions = [await session(a), await session(a)];
    for (const sessionId of sessions) {
      const runId = await run(sessionId);
      for await (const e of runtime.run({
        userId,
        sessionId,
        runId,
        messageId: crypto.randomUUID(),
        model: getDefaultModel().id,
        systemPrompt: 'test',
        messages: [{ role: 'user', content: '查资料' }],
      }))
        expect(e).toBeDefined();
      expect(
        (await db.agentRun.findUniqueOrThrow({ where: { id: runId } })).readProjectFileIds,
      ).toEqual([fileId, fileId]);
      expect(JSON.stringify(rounds.at(-1)?.messages)).toContain('Mercury');
      await expect(files.findReadyForSession(userId, sessionId, fileId)).rejects.toThrow();
    }
    expect(rounds).toHaveLength(6);
    for (const r of rounds) {
      const block = r.messages.find(
        (m) => m.role === 'system' && String(m.content).startsWith('<project_context>'),
      );
      expect(block?.content).toContain('采用三段式');
      expect(String(block?.content).match(/<\/project_context>/g)).toHaveLength(1);
      expect(r.tools?.map((t) => t.name)).not.toContain('memory_write');
      expect(r.tools?.map((t) => t.name)).toContain('list_project_files');
    }
    const other = await session(b);
    const otherRun = await run(other);
    await app.get(ProjectsRepository).snapshot(userId, other, otherRun);
    await expect(
      files.searchFile(userId, other, { fileId, query: 'Mercury' }, otherRun),
    ).rejects.toThrow();
    await expect(app.get(ProjectFilesService).get('other', a, fileId)).rejects.toThrow();
    await api()
      .get(root + '/' + b + '/files/' + fileId)
      .expect(404);
    await api()
      .get('/api/agent/files/' + fileId + '/content/original')
      .expect(404);
    await api()
      .delete('/api/agent/files/' + fileId)
      .expect(404);
    await api()
      .get(url + '/files/' + fileId + '/content/preview')
      .expect(200, 'Mercury 2026');
    await api().patch(url).send({ isArchived: true }).expect(200);
    expect(
      (await api().get(root + '?archived=true')).body.projects.some(
        (p: { id: string }) => p.id === a,
      ),
    ).toBe(true);
    expect(
      (await api().get('/api/agent/sessions?scope=unassigned')).body.sessions.every(
        (s: { projectId: string | null }) => s.projectId === null,
      ),
    ).toBe(true);
    await api().patch(url).send({ isArchived: false }).expect(200);
    const oldRun = await db.agentRun.findFirstOrThrow({ where: { sessionId: sessions[0] } });
    vi.spyOn(storage, 'deleteFile').mockRejectedValueOnce(new Error('storage unavailable'));
    await api()
      .delete(url + '/files/' + fileId)
      .expect(202);
    expect(await db.fileCleanupTask.count({ where: { fileId, status: 'failed' } })).toBe(1);
    await expect(
      files.readFile(userId, oldRun.sessionId, { fileId, scope: 'file' }, oldRun.id),
    ).rejects.toThrow();
  });
  it('reserves the last slot under concurrent uploads and enforces XOR', async () => {
    const projectId = await project();
    const base = {
      userId,
      fileName: 'file.txt',
      fileKind: 'text' as const,
      mediaType: 'text/plain',
      size: 1,
      sha256: 'x',
    };
    const sessionId = await session(projectId);
    await expect(db.file.create({ data: { ...base, id: crypto.randomUUID() } })).rejects.toThrow(
      /files_scope_xor_check/,
    );
    await expect(
      db.file.create({ data: { ...base, sessionId, projectId, id: crypto.randomUUID() } }),
    ).rejects.toThrow(/files_scope_xor_check/);
    await db.file.createMany({
      data: Array.from({ length: 49 }, () => ({
        ...base,
        id: crypto.randomUUID(),
        projectId,
        status: 'failed' as const,
      })),
    });
    const results = await Promise.all([upload(projectId), upload(projectId)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    await vi.waitFor(async () =>
      expect(await db.file.count({ where: { projectId, status: 'ready' } })).toBe(1),
    );
  });

  it('keeps instructions stable, revokes reads immediately and rechecks global memory', async () => {
    const id = await project(),
      sid = await session(id),
      runId = await run(sid);
    const url = root + '/' + id;
    await api().patch(url).send({ useUserMemory: true }).expect(200);
    fileId = (await upload(id).expect(201)).body.id;
    await vi.waitFor(async () =>
      expect((await db.file.findUniqueOrThrow({ where: { id: fileId } })).status).toBe('ready'),
    );
    const memory = app.get(MemoryRetrieverService);
    const enabled = vi.spyOn(memory, 'isUserMemoryEnabled').mockResolvedValue(true);
    const retrieve = vi.spyOn(memory, 'retrieve').mockResolvedValue({
      cards: [
        { memoryId: 'm1', title: '偏好', summary: '其他项目口径', sourceRefs: [], similarity: 1 },
      ],
      trace: {},
    } as never);
    const before = rounds.length;
    const runtime = app.get(AgentRuntimeService);
    try {
      let edited = false;
      for await (const event of runtime.run({
        userId,
        sessionId: sid,
        runId,
        messageId: 'm',
        model: getDefaultModel().id,
        systemPrompt: 'test',
        messages: [{ role: 'user', content: 'test' }],
      })) {
        if (event.type === 'model.round.completed' && !edited) {
          await api()
            .patch(url)
            .send({ instructions: 'updated', useUserMemory: false })
            .expect(200);
          edited = true;
        }
      }
      expect(rounds[before]?.messages.some((m) => String(m.content).includes('其他项目口径'))).toBe(
        true,
      );
      expect(
        rounds[before + 1]?.messages.some((m) => String(m.content).includes('其他项目口径')),
      ).toBe(false);
      expect(JSON.stringify(rounds[before + 1]?.messages)).toContain('采用三段式');
      const ctx = { userId, sessionId: sid, runId, messageId: 'm', toolCallId: 'test' };
      expect((await app.get(MemoryWriteTool).execute({ action: 'create' }, ctx)).status).toBe(
        'failed',
      );
      expect(await app.get(ProjectFilesTool).execute({}, ctx)).toMatchObject({
        output: { files: [{ fileId }] },
      });
      await api()
        .delete(url + '/files/' + fileId)
        .expect(202);
      expect(await app.get(ProjectFilesTool).execute({}, ctx)).toMatchObject({
        output: { files: [] },
      });
      const latest = await app.get(ProjectsRepository).snapshot(userId, sid, await run(sid));
      expect(latest).toMatchObject({ instructions: 'updated', files: [] });
    } finally {
      retrieve.mockRestore();
      enabled.mockRestore();
    }
  });
  it('does not republish when a delayed normalized object lands after deletion', async () => {
    const id = await project();
    let release!: () => void;
    const wait = new Promise<void>((r) => {
      release = r;
    });
    const put = storage.putNormalized.bind(storage);
    const spy = vi.spyOn(storage, 'putNormalized').mockImplementationOnce(async (input) => {
      await wait;
      return put(input);
    });
    const fid = (await upload(id).expect(201)).body.id;
    await vi.waitFor(() => expect(spy).toHaveBeenCalled());
    await api()
      .delete(root + '/' + id + '/files/' + fid)
      .expect(202);
    const cleanup = vi.spyOn(storage, 'deleteFile');
    release();
    await vi.waitFor(() => expect(cleanup).toHaveBeenCalledWith({ projectId: id, fileId: fid }));
    expect(await db.file.count({ where: { id: fid } })).toBe(0);
    await expect(
      storage.readObject({ projectId: id, fileId: fid, variant: 'normalized' }),
    ).rejects.toThrow();
    spy.mockRestore();
    cleanup.mockRestore();
  });
  it('retries transient storage errors and keeps images out of text tools', async () => {
    const id = await project(),
      sid = await session(id);
    const spy = vi.spyOn(storage, 'putNormalized').mockRejectedValueOnce(new Error('storage'));
    const fid = (await upload(id).expect(201)).body.id;
    const url = root + '/' + id + '/files/';
    await vi.waitFor(async () =>
      expect((await api().get(url + fid)).body).toMatchObject({
        status: 'failed',
        retryable: true,
      }),
    );
    await api()
      .post(url + fid + '/retry')
      .expect(201);
    await vi.waitFor(async () => expect((await api().get(url + fid)).body.status).toBe('ready'));
    spy.mockRestore();
    const sharp = (await import('sharp')).default;
    const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'white' } })
      .png()
      .toBuffer();
    const image = await api()
      .post(root + '/' + id + '/files')
      .attach('file', png, 'photo.png')
      .expect(201);
    expect(image.body.hasReadableText).toBe(false);
    const rid = await run(sid);
    await app.get(ProjectsRepository).snapshot(userId, sid, rid);
    await expect(
      app.get(FilesService).readFile(userId, sid, { fileId: image.body.id, scope: 'file' }, rid),
    ).rejects.toThrow();
  });

  it('isolates two ordinary sessions and recovers interrupted project processing on restart', async () => {
    const id = await project();
    const sid = await session(id);
    const f = (await upload(id).expect(201)).body.id;
    await vi.waitFor(async () =>
      expect((await db.file.findUniqueOrThrow({ where: { id: f } })).status).toBe('ready'),
    );
    const service = app.get(ProjectFilesService);
    await db.file.update({
      where: { id: f },
      data: { status: 'processing', updatedAt: new Date(0) },
    });
    service.onModuleDestroy();
    await service.onModuleInit();
    expect(await service.get(userId, id, f)).toMatchObject({ status: 'failed', retryable: true });
    await service.retry(userId, id, f);
    await vi.waitFor(async () => expect((await service.get(userId, id, f)).status).toBe('ready'));
    await db.file.update({ where: { id: f }, data: { normalizedKey: null } });
    service.onModuleDestroy();
    await service.onModuleInit();
    await vi.waitFor(async () =>
      expect((await service.get(userId, id, f)).hasReadableText).toBe(true),
    );
    const sessions = await Promise.all(
      [1, 2].map(() =>
        db.session.create({ data: { id: crypto.randomUUID(), userId, title: '__test__ plain' } }),
      ),
    );
    const ids = sessions.map((s) => s.id);
    try {
      const files = app.get(FilesService);
      const file = await files.upload(userId, ids[0]!, {
        buffer: Buffer.from('ordinary'),
        mimetype: 'text/plain',
        originalname: 'plain.txt',
      });
      await vi.waitFor(async () =>
        expect((await files.get(userId, file.fileId)).status).toBe('ready'),
      );
      await expect(
        files.readFile(userId, ids[1]!, { fileId: file.fileId, scope: 'file' }, await run(ids[1]!)),
      ).rejects.toThrow();
      await expect(
        files.readFile(userId, sid, { fileId: file.fileId, scope: 'file' }, await run(sid)),
      ).rejects.toThrow();
      const normal = await api().get('/api/agent/sessions?scope=unassigned&limit=1').expect(200);
      expect(normal.body.sessions).toHaveLength(1);
      expect(normal.body.sessions[0].projectId).toBeNull();
    } finally {
      await db.session.deleteMany({ where: { id: { in: ids } } });
    }
  });
 const move=(sid:string,projectId:string|null)=>api().post('/api/agent/sessions/'+sid+'/project').send({projectId});
 const erase=(id:string)=>api().delete(root+'/'+id);
 const lifecycle=()=>app.get(ProjectLifecycleService);
 async function ready(id:string){
  const result=await upload(id).expect(201);
  await vi.waitFor(async()=>expect(await db.file.count({where:{id:result.body.id,status:'ready'}})).toBe(1));
  return result.body.id as string;
 }
 async function finished(id:string,status='completed'){
   await vi.waitFor(async()=>expect((await db.projectDeletion.findUniqueOrThrow({where:{id}})).status).toBe(status),{timeout:4000});
 }
 it('blocks active runs, persists interrupted moves and destroys scratch copies before changing scope',async()=>{
   const a=await project(),b=await project(),sid=await session(a),rid=await run(sid);
   await db.agentRun.update({where:{id:rid},data:{status:'running',heartbeatAt:new Date()}});
   await move(sid,b).expect(409);
   await erase(a).expect(409);
   await db.agentRun.update({where:{id:rid},data:{status:'completed'}});
   const manager=app.get(SandboxManagerService);
   const old=await manager.withSession(sid,async box=>box);
   if (process.env.TEST_PROJECT_SANDBOX === 'true') expect(old).toBeInstanceOf(OpenSandboxSession);
   await old.upload({path:'/workspace/copied',data:Buffer.from('old')});
   vi.spyOn(old,'destroy').mockRejectedValueOnce(new Error('offline'));
   expect((await move(sid,b).expect(200)).body).toMatchObject({projectId:a,status:'retry'});
   await expect(manager.withSession(sid,async box=>box.id)).rejects.toThrow();
   await move(sid,null).expect(409);
   await erase(b).expect(409);
   await expect(run(sid)).rejects.toThrow(/WORKSPACE_BUSY/);
   await lifecycle().recover();
   expect(await db.session.findUnique({where:{id:sid}})).toMatchObject({projectId:b,moveId:null});
   expect(await db.agentRun.count({where:{id:rid}})).toBe(1);
   expect(await manager.withSession(sid,async box=>box.id)).not.toBe(old.id);
   await move(sid,null).expect(200);await move(sid,a).expect(200);
 });
 it('loads selected same-name inputs once, enforces cumulative limits, revokes old environments',async()=>{
   const a=await project(),sid=await session(a),rid=await run(sid);
   const first=await ready(a),second=await ready(a),large=await ready(a);
   await db.file.update({where:{id:large},data:{size:51*1024*1024}});
   await app.get(ProjectsRepository).snapshot(userId,sid,rid);
   const tool=app.get(StageProjectFilesTool);
   const stage=(...fileIds:string[])=>tool.execute({fileIds},{sessionId:sid,userId,runId:rid,messageId:'m',toolCallId:'t'});
   expect((await stage(await ready(a))).status).toBe('failed');
   const result=await stage(first,first,second);
   expect(result).toMatchObject({status:'succeeded'});
   expect((await stage(first)).status).toBe('succeeded');
   expect((await db.sandboxInstance.findUniqueOrThrow({where:{sessionId:sid}})).stagedProjectFileIds.sort()).toEqual([first,second].sort());
   expect(await stage(large)).toMatchObject({status:'failed',error:{detail:expect.stringContaining('剩余')}});
   const manager=app.get(SandboxManagerService);
   const box=await manager.withSession(sid,async s=>s);
   if (process.env.TEST_PROJECT_SANDBOX === 'true') {
     expect(box).toBeInstanceOf(OpenSandboxSession);
     expect(box.mountId).toBeTruthy();
     const probe = await box.execute({
       cwd: '/workspace',
       timeoutMs: 5000,
       env: { PROJECT_INPUT: '/workspace/project/' + first + '/facts.txt' },
       command: 'cat "$PROJECT_INPUT" && ! (printf changed > "$PROJECT_INPUT")',
     });
     expect(probe.exitCode, probe.stderr).toBe(0);
     expect(probe.stdout.trim()).toBe('Mercury 2026');
     expect(probe.stderr).toMatch(/read-only file system/i);
   }
   for(const id of [first,second]){
     const path='/workspace/project/'+id+'/facts.txt';
     expect(Buffer.from(await box.download({path})).toString()).toBe('Mercury 2026');
     await expect(box.upload({path,data:Buffer.alloc(0)})).rejects.toThrow();
   }
   await db.file.update({where:{id:large},data:{fileName:'../unsafe.txt'}});
   expect(await stage(large)).toMatchObject({status:'failed',error:{detail:expect.stringContaining('路径')}});
   await api().delete(root+'/'+a+'/files/'+first).expect(202);
   expect((await stage(first)).status).toBe('failed');
   await lifecycle().recover();
   expect(await manager.withSession(sid,async s=>s.id)).not.toBe(box.id);
 });
 async function sourceFile(sid:string,text:string){
   const f=await app.get(FilesService).upload(userId,sid,{buffer:Buffer.from(text),mimetype:'text/plain',originalname:'source.txt'});
   await vi.waitFor(async()=>expect(await db.file.count({where:{id:f.fileId,status:'ready'}})).toBe(1));
   return f.fileId;
 }
 it('reserves copies once, prevents source removal and preserves independent bytes after session deletion',async()=>{
   const id=await project(),sid=await session(id),fileId=await sourceFile(sid,'independent');
   const data={sessionId:sid,fileId,idempotencyKey:crypto.randomUUID()};
   const save=()=>api().post(root+'/'+id+'/files/from-session').send(data);
   const put=storage.putNormalized.bind(storage);
   let release!:()=>void;
   const gate=new Promise<void>(resolve=>{release=resolve});
   const spy=vi.spyOn(storage,'putNormalized').mockImplementationOnce(async input=>{await gate;return put(input)});
   const pending=save().then(r=>r);
   try{
     await vi.waitFor(()=>expect(spy).toHaveBeenCalled());
     await move(sid,null).expect(409);
     await api().delete('/api/agent/sessions/'+sid).expect(409);
     await expect(app.get(FilesService).deleteUnbound(userId,fileId)).rejects.toThrow(/复制/);
     expect((await save().expect(201)).body.status).toBe('processing');
   }finally{release();spy.mockRestore()}
   const saved=(await pending).body;
   expect(saved.status).toBe('ready');
   await api().delete('/api/agent/sessions/'+sid).expect(200);
   expect((await save().expect(201)).body.id).toBe(saved.id);
   for(const variant of ['original','normalized'] as const)
     expect((await storage.readObject({projectId:id,fileId:saved.id,variant})).content.toString()).toContain('independent');
 });
 it('freezes writes, rolls back before cleanup, retries external failures and keeps one deletion ticket',async()=>{
   const id=await project(),sid=await session(id),fid=await ready(id);
   vi.clearAllMocks();
   const cleanup=vi.spyOn(storage,'deleteFile').mockRejectedValueOnce(new Error('COS offline'));
   await db.$executeRawUnsafe("CREATE FUNCTION test_fail_delete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'rollback'; END $$");
   await db.$executeRawUnsafe("CREATE TRIGGER test_rollback BEFORE DELETE ON projects FOR EACH ROW EXECUTE FUNCTION test_fail_delete()");
   const ticket=(await erase(id).expect(202)).body.deletionId;
   try{
    await vi.waitFor(async()=>expect((await db.projectDeletion.findUniqueOrThrow({where:{id:ticket}})).lastError).toBe('DATABASE_DELETE_FAILED'));
    expect(cleanup).not.toHaveBeenCalled();
    expect(await db.file.count({where:{id:fid}})).toBe(1);
    await upload(id).expect(404);await expect(run(sid)).rejects.toThrow(/WORKSPACE_BUSY/);
   }finally{await db.$executeRawUnsafe('DROP FUNCTION test_fail_delete() CASCADE')}
   await db.projectDeletion.update({where:{id:ticket},data:{nextAttemptAt:new Date(),attempts:4}});
   await lifecycle().recover();await finished(ticket,'failed');
   expect(await db.project.count({where:{id}})).toBe(0);
   expect((await erase(id).expect(202)).body.deletionId).toBe(ticket);
   await api().post('/api/agent/project-deletions/'+ticket+'/retry').expect(202);
   await finished(ticket);
   expect(cleanup).toHaveBeenCalledTimes(2);cleanup.mockRestore();
 });
 it('pins report versions, merges current output and handles external references and restore chains',async()=>{
   const id=await project(),sid=await session(id),runId=await run(sid);
   const seriesId=crypto.randomUUID();
   await db.artifactSeries.create({data:{id:seriesId,userId,sessionId:sid,logicalName:'summary'}});
   const versions:string[]=[];
   for(let i=1;i<=3;i++){
    const fileId=await sourceFile(sid,'version '+i);
    await db.file.update({where:{id:fileId},data:{origin:'agent_generated'}});
    const version=await db.artifact.create({data:{id:crypto.randomUUID(),fileId,userId,sessionId:sid,runId,toolCallId:'t'+i,seriesId,versionNumber:i,status:'ready',parentArtifactId:versions.at(-1),sourceArtifactId:i===3?versions[0]:null,operation:i===3?'restore':'create'}});
    versions.push(version.id);
   }
   const artifactId=versions[2]!,reportId=crypto.randomUUID();
   await db.artifactSeries.update({where:{id:seriesId},data:{currentArtifactId:artifactId}});
   await db.report.create({data:{id:reportId,artifactId,userId,sessionId:sid,runId,title:'report',summary:'ok',fileIds:[],sourceIds:[]}});
   await db.artifactShare.create({data:{id:crypto.randomUUID(),userId,artifactId,token:crypto.randomUUID()}});
   const legacy=crypto.randomUUID();
   await db.message.create({data:{id:legacy,userId,sessionId:sid,kind:'assistant_delivery',role:'assistant',content:'summary'}});
   const list=()=>api().get(root+'/'+id+'/artifacts');
   expect((await list()).body.artifacts).toEqual([expect.objectContaining({reportId,artifactId,versionNumber:3})]);
   const save=(versionNumber:number)=>api().post(root+'/'+id+'/files/from-session').send({artifactId:versions[0],versionNumber,sessionId:sid,idempotencyKey:'copy'});
   await save(2).expect(404);
   const copy=(await save(1).expect(201)).body;
   expect((await storage.readObject({projectId:id,fileId:copy.id,variant:'normalized'})).content.toString()).toContain('version 1');
   const b=await project();await move(sid,b).expect(200);
   expect((await list()).body.artifacts).toHaveLength(0);
   const outside=await session(id),otherRun=await run(outside);
   const extra=await db.artifactSeries.create({data:{id:crypto.randomUUID(),sessionId:outside,userId,logicalName:"other"}});
   const other=await db.artifact.create({data:{id:crypto.randomUUID(),fileId:await sourceFile(outside,'other'),userId,sessionId:outside,runId:otherRun,toolCallId:'t',seriesId:extra.id,versionNumber:1,status:'ready',sourceArtifactId:artifactId}});
   await erase(b).expect(409);
   await db.artifact.update({where:{id:other.id},data:{sourceArtifactId:null}});
   const ticket=(await erase(b).expect(202)).body.deletionId;
   await finished(ticket);
   expect(await db.artifactShare.count({where:{artifactId}})).toBe(0);
   expect(await db.report.count({where:{id:reportId}})).toBe(0);
   expect(await db.artifact.count({where:{id:other.id}})).toBe(1);
   expect(await db.file.count({where:{id:copy.id}})).toBe(1);
   expect((await db.projectDeletion.findUniqueOrThrow({where:{id:ticket}})).manifest).toMatchObject({runs:expect.arrayContaining([legacy,runId])});
 });
 it.each(['upload','copy','markdown'])('drains frozen %s and compensates late writes',async mode=>{
   const id=await project(),sid=await session(id);
   const fileId=await sourceFile(sid,'pending');
   const put=storage.putNormalized.bind(storage);
   let release!:()=>void;
   const wait=new Promise<void>(resolve=>{release=resolve});
   const spy=vi.spyOn(storage,'putNormalized').mockImplementationOnce(async input=>{await wait;return put(input)});
   const request=mode==='markdown'?api().post(root+'/'+id+'/files/from-text').send({title:'新资料',text:'正文',idempotencyKey:'pending'}):mode==='upload'?upload(id):api().post(root+'/'+id+'/files/from-session').send({sessionId:sid,fileId,idempotencyKey:'pending'});
   const result=request.then(r=>r);
   let ticket:string;
   let target:string;
   try{
     await vi.waitFor(()=>expect(spy).toHaveBeenCalled());
     target=spy.mock.calls[0]![0].fileId;
     ticket=(await erase(id).expect(202)).body.deletionId;
     await vi.waitFor(async()=>{
       await lifecycle().recover();
       expect((await db.projectDeletion.findUniqueOrThrow({where:{id:ticket}})).lastError).toBe('WAITING_FOR_WRITERS');
     });
     expect(await db.project.count({where:{id}})).toBe(1);
     await move(sid,null).expect(404);
   }finally{release();spy.mockRestore()}
   await result;
   await vi.waitFor(async()=>expect(await db.file.count({where:{projectId:id,status:'processing'}})).toBe(0));
   expect(await db.file.count({where:{projectId:id,status:'ready'}})).toBe(0);
   await db.projectDeletion.update({where:{id:ticket},data:{nextAttemptAt:new Date()}});
   await lifecycle().recover();await finished(ticket);
   for(const variant of ['original','normalized'] as const)await expect(storage.readObject({projectId:id,fileId:target,variant})).rejects.toThrow();
 });
 it('retries a failed copy with the same key and compensates the abandoned file',async()=>{
   const id=await project(),sid=await session(id),fileId=await sourceFile(sid,'retry');
   const save=()=>api().post(root+'/'+id+'/files/from-session').send({sessionId:sid,fileId,idempotencyKey:'retry'});
   const spy=vi.spyOn(storage,'putNormalized').mockRejectedValueOnce(new Error('offline'));
   await save().expect(400);
   const failed=spy.mock.calls[0]![0].fileId;spy.mockRestore();
   expect(await db.fileCleanupTask.count({where:{scopeId:id,fileId:failed}})).toBe(1);
   expect((await save().expect(201)).body.status).toBe('ready');
   expect(await db.file.count({where:{projectId:id}})).toBe(1);
 });
 describe('Phase 3B',()=>{
  const settings='/api/agent/retrieval-settings';
  const retrieval=()=>app.get(HistoryRetrieval);
  it('defaults both retrieval settings on and preserves explicit opt-outs', async () => {
    const id = crypto.randomUUID();
    const policy = retrieval().policy;
    const defaults = { historyEnabled: true, attachmentEnabled: true };
    await db.user.create({ data: { id, displayName: 'retrieval defaults test' } });
    try {
      expect(await policy.settings(id)).toMatchObject(defaults);
      expect(await db.retrievalSettings.create({ data: { userId: id } })).toMatchObject(defaults);
      const disabled = { historyEnabled: false, attachmentEnabled: false };
      await db.retrievalSettings.update({ where: { userId: id }, data: disabled });
      expect(await policy.settings(id)).toMatchObject(disabled);
    } finally {
      await db.user.delete({ where: { id } });
    }
  });
  const ask=async(sid:string,q:string)=>{
    const turn=await retrieval().begin(userId,sid,await run(sid));
    await turn.search(q);
    const prompt=await turn.block(1500)??'';
    await turn.check();
    return {turn,prompt}
  };
  const create=async(memoryMode:'default'|'project_only')=>{
    const row=(await api().post(root).send({name:crypto.randomUUID(),memoryMode}).expect(201)).body;
    created.push(row.id);
    return row.id as string;
  };
  async function say(sid:string,content:string,fileId?:string){
   const id=crypto.randomUUID();
   await db.message.create({data:{id,userId,sessionId:sid,role:'user',kind:'user_message',content,...(fileId?{attachments:{create:{id:crypto.randomUUID(),ordinal:0,fileId}}}:{})}});
   return id;
  }
  async function toggle(historyEnabled:boolean,attachmentEnabled=true){
    const {settingsVersion}=(await api().get(settings).expect(200)).body;
    await api().patch(settings).send({historyEnabled,attachmentEnabled,settingsVersion}).expect(200);
    await api().patch(settings).send({historyEnabled,attachmentEnabled,settingsVersion}).expect(409);
  }
  let original:{historyEnabled:boolean;attachmentEnabled:boolean};
  beforeAll(async()=>{original=(await api().get(settings).expect(200)).body;await toggle(true)});
  afterAll(async()=>{if(original)await toggle(original.historyEnabled,original.attachmentEnabled)});
  const liveEmbedding = process.env.TEST_PROJECT_EMBEDDING === 'true';
  beforeAll(() => {
    if (liveEmbedding) return;
    const config = app.get(MemoryConfigService);
    vi.spyOn(config, 'embeddingApiKey', 'get').mockReturnValue('test');
    vi.spyOn(config, 'embeddingBaseUrl', 'get').mockReturnValue('http://test.invalid');
    vi.spyOn(app.get(MemoryEmbeddingService), 'embedText').mockImplementation(async (text) => {
      const examples = [
        ['项目预算不超过10万元', '成本上限是多少？'],
        ['订单库最终定了 PostgreSQL', '上次确定的持久化技术方案是什么'],
      ];
      const index = examples.findIndex(group => group.includes(text));
      const vector = Array(config.embeddingDimensions).fill(0);
      vector[index < 0 ? 2 : index] = 1;
      return vector;
    });
  });
  afterAll(() => vi.restoreAllMocks());

  it('keeps project history available when C7 reads and writes are disabled', async () => {
    const config = app.get(MemoryConfigService);
    const read = vi.spyOn(config, 'readEnabled', 'get').mockReturnValue(false);
    const write = vi.spyOn(config, 'writeEnabled', 'get').mockReturnValue(false);
    try {
      expect((await api().get(settings).expect(200)).body.memoryAvailable).toBe(false);
      expect(app.get(MemoryWriteTool).isAvailable()).toBe(false);
      const id = await create('default');
      const source = await session(id);
      const target = await session(id);
      await say(source, '内部编号 CSEV7654');
      const {turn, prompt} = await ask(target, '查询 CSEV7654');
      expect(turn.policy.allowUserMemory).toBe(false);
      expect(prompt).toContain('CSEV7654');
    } finally {
      read.mockRestore();
      write.mockRestore();
    }
  });

  it('retrieves paraphrases by source id outside the pending window', async () => {
    const id = await create('project_only'), a = await session(id), b = await session(id);
    const messages = ['明天天气很好', '项目预算不超过10万元', '订单库最终定了 PostgreSQL', '会议定在周四', '印尼的行程是五天'];
    const ids: string[] = [];
    for (const content of messages) {
      const messageId = await say(a, content);
      ids.push(messageId);
      app.get(ProjectMessageSearch).schedule(userId, id, messageId);
      await vi.waitFor(async () => expect(await db.projectMessageEmbedding.count({
        where: { messageId },
      })).toBe(1), { timeout: 10000 });
    }
    for (const [index, query] of ['成本上限是多少？', '上次确定的持久化技术方案是什么'].entries()) {
      const {turn} = await ask(b, query);
      const row = await db.agentRun.findUniqueOrThrow({where:{id:turn.runId}});
      const refs = (row.historySnapshot as {refs: {messageId:string}[]}).refs;
      expect(refs[0]?.messageId).toBe(ids[index + 1]);
      expect(new Set(refs.map(r => r.messageId)).size).toBe(refs.length);
    }
    expect((await ask(await session(await create('default')), '成本上限是多少？')).prompt).toBe('');
    await db.message.delete({where:{id:ids[1]!}});
    expect(await db.projectMessageEmbedding.count({where:{messageId:ids[1]!}})).toBe(0);
    const afterDeletion = await ask(b, '成本上限是多少？');
    expect(afterDeletion.prompt).not.toContain('10万元');
    const after = await db.agentRun.findUniqueOrThrow({where:{id:afterDeletion.turn.runId}});
    expect(JSON.stringify(after.historySnapshot)).not.toContain(ids[1]!);
  });

  it('prioritizes a low-similarity statement over repeated questions and external matches', async () => {
    const id = await create('default'), a = await session(id), b = await session(id);
    const external = await session(await create('default'));
    for (let i = 0; i < 8; i++) await say(external, '何时交付外部方案 ' + i);
    const statement = await say(a, '发布窗口定在周五晚间');
    const prior = await say(a, '何时交付？');
    const config = app.get(MemoryConfigService);
    const embed = vi.spyOn(app.get(MemoryEmbeddingService), 'embedText');
    const original = embed.getMockImplementation();
    embed.mockImplementation(async (text) => {
      const vector = Array(config.embeddingDimensions).fill(0);
      vector[0] = text.includes('周五') ? 0.5 : 1;
      vector[1] = Math.sqrt(1 - vector[0] ** 2);
      return vector;
    });
    try {
      const search = app.get(ProjectMessageSearch);
      for (const msg of [statement, prior]) search.schedule(userId, id, msg);
      await vi.waitFor(async () => expect(await db.projectMessageEmbedding.count({
        where: {projectId:id},
      })).toBe(2));
      const {prompt} = await ask(b, '何时交付呢？');
      expect(JSON.parse(prompt.split('\n')[1]!).text).toContain('周五');
      expect(prompt.match(/周五/g)).toHaveLength(1);
      const slow = vi.spyOn(app.get(MemoryEmbeddingService), 'embedQuery')
        .mockImplementationOnce(() => new Promise(() => {}));
      try {
        expect((await ask(b, '下一步')).prompt).toContain('周五');
      } finally { slow.mockRestore(); }
    } finally {
      if (original) embed.mockImplementation(original);
      else embed.mockRestore();
    }
  });

  it('indexes committed messages once and shares the Run query with C7', async () => {
    const id = await create('default'), a = await session(id), b = await session(id);
    const userMessageId = crypto.randomUUID();
    const input = {userId,sessionId:a,runId:crypto.randomUUID(), userMessageId,assistantMessageId:crypto.randomUUID(),
      content:'项目预算不超过10万元',idempotencyKey:crypto.randomUUID(),payloadHash:'test',
      provider:getDefaultModel().provider,model:getDefaultModel().id,reasoningEffort:'high'};
    const runs = app.get(RunRepository);
    const schedule = vi.spyOn(app.get(ProjectMessageSearch), 'schedule');
    expect((await runs.create(input)).kind).toBe('created');
    expect((await runs.create(input)).kind).toBe('existing');
    expect(schedule).toHaveBeenCalledTimes(1);
    schedule.mockRestore();
    await vi.waitFor(async()=>expect(await db.projectMessageEmbedding.count({where:{messageId:userMessageId}})).toBe(1),{timeout:10000});
    const query = '成本上限是多少？';
    const runId = await run(b);
    const turn = await retrieval().begin(userId,b,runId);
    const cache = new Map<string, Promise<number[]>>();
    const count = vi.spyOn(app.get(MemoryRepository),'countActive').mockResolvedValue(1);
    const spy = vi.spyOn(app.get(MemoryEmbeddingService),'embedQuery');
    try {
      await Promise.all([turn.search(query,cache), app.get(MemoryRetrieverService).retrieve({
        userId, sessionId:b, runId, query, queryEmbedCache:cache,
      })]);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(await turn.block(1500)).toContain('10万元');
      spy.mockImplementationOnce(() => new Promise<number[]>(()=>{}));
      expect((await ask(b,'项目预算多少')).prompt).toContain('10万元');
    } finally {
      count.mockRestore();
      spy.mockRestore();
    }
  });
  it('shares one embedding across committed input, project retrieval and C7', async () => {
    const id = await create('default'), a = await session(id), b = await session(id);
    const search = app.get(ProjectMessageSearch);
    const source = await say(a, '项目预算不超过10万元');
    search.schedule(userId, id, source);
    const cached = (messageId: string) => db.projectMessageEmbedding.count({where:{messageId}});
    await vi.waitFor(async () => expect(await cached(source)).toBe(1));
    const runId = crypto.randomUUID(), userMessageId = crypto.randomUUID();
    const query = '成本上限是多少？';
    const gateway = vi.spyOn(app.get(MemoryEmbeddingService), 'embedText');
    const count = vi.spyOn(app.get(MemoryRepository), 'countActive').mockResolvedValue(1);
    gateway.mockClear();
    try {
      await app.get(RunRepository).create({
        userId, sessionId:b, runId, userMessageId, assistantMessageId:crypto.randomUUID(),
        content:query, idempotencyKey:crypto.randomUUID(), payloadHash:'test',
        provider:getDefaultModel().provider, model:getDefaultModel().id, reasoningEffort:'high',
      });
      const turn = await retrieval().begin(userId,b,runId);
      await Promise.all([turn.search(query), app.get(MemoryRetrieverService).retrieve({
        userId, sessionId:b, runId, query, queryEmbedCache:turn.queryEmbedCache,
      })]);
      await vi.waitFor(async () => expect(await cached(userMessageId)).toBe(1));
      expect(await turn.block(1500)).toContain('10万元');
      expect(gateway.mock.calls.filter(([text]) => text === query)).toHaveLength(1);
    } finally {
      count.mockRestore();
      if (liveEmbedding) gateway.mockRestore();
    }
  });

  it('prunes concurrent writes to 200 per project and 100 per session by message time', async () => {
    const id = await create('project_only'), a = await session(id), b = await session(id), c = await session(id);
    const rows = Array.from({length:200}, (_,i) => ({
      id:crypto.randomUUID(), userId, sessionId:i===0 ? c : i<100 ? b : a,
      createdAt:new Date(i*1000), role:'user' as const, kind:'user_message' as const, content:'seed',
    }));
    await db.message.createMany({data:rows});
    await db.$executeRaw`
      INSERT INTO project_message_embeddings
        (message_id, project_id, scope_version, content_hash, model, dimensions, embedding)
      SELECT m.id, s.project_id, s.scope_version, 'seed', 'seed', 2560,
             array_fill(1::real, ARRAY[2560])::vector
      FROM messages m JOIN sessions s ON m.session_id=s.id WHERE s.project_id=${id}`;
    const added = await Promise.all([a,b,c].map(sid => say(sid,'new')));
    for (const msg of added) app.get(ProjectMessageSearch).schedule(userId,id,msg);
    const all = () => db.projectMessageEmbedding.findMany({where:{projectId:id},select:{messageId:true}});
    await vi.waitFor(async () => {
      const ids = (await all()).map(row => row.messageId);
      expect(ids).toEqual(expect.arrayContaining(added));
      expect(ids).toHaveLength(200);
      for (const i of [0,1,100]) expect(ids).not.toContain(rows[i]!.id);
    }, {timeout:10000});
    expect(await db.message.count({where:{session:{projectId:id}}})).toBe(203);
  });

  it('does not reuse moved vectors or fetch them through disabled history', async () => {
    const id = await create('default'), a = await session(id), b = await session(id);
    const msg = await say(a, '项目预算不超过10万元');
    app.get(ProjectMessageSearch).schedule(userId, id, msg);
    const cached = () => db.projectMessageEmbedding.findUnique({where:{messageId:msg}});
    await vi.waitFor(async()=>expect(await cached()).toBeTruthy());
    const spy = vi.spyOn(app.get(MemoryEmbeddingService), 'embedQuery');
    const enabled = vi.spyOn(app.get(MemoryConfigService), 'resolveEmbeddingMode');
    try {
      enabled.mockReturnValue('deterministic_dev');
      // Authorized recent context remains available without calling the gateway.
      expect((await ask(b, '成本上限是多少？')).prompt).toContain('10万元');
      expect(spy).not.toHaveBeenCalled();
      expect((await ask(b, '预算多少')).prompt).toContain('10万元');
      enabled.mockReturnValue('gateway');
      await toggle(false);
      expect((await ask(b, '成本上限是多少？')).prompt).toBe('');
      await toggle(true);
      const old = await cached();
      await move(a,null).expect(200);
      expect(await cached()).toBeNull();
      await move(a,id).expect(200);
      await ask(b, '成本上限是多少？');
      expect(spy).not.toHaveBeenCalled();
      await vi.waitFor(async()=>expect((await cached())?.scopeVersion).toBeGreaterThan(old!.scopeVersion));
      expect((await ask(b, '成本上限是多少？')).prompt).toContain('10万元');
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      enabled.mockRestore();
      spy.mockRestore();
      await toggle(true);
    }
  });

  it('limits immediate context to two recent pending statements in the same project', async () => {
    const id = await create('project_only'), a = await session(id), b = await session(id);
    for (const [i,text] of ['oldest','newer','newest'].entries()) {
      const messageId = await say(a,text);
      await db.message.update({where:{id:messageId},data:{createdAt:new Date(1000*i)}});
    }
    await say(await session(await create('project_only')), 'external');
    const spy = vi.spyOn(app.get(MemoryEmbeddingService),'embedQuery');
    try {
      const {prompt} = await ask(b, 'continue');
      expect(prompt).toContain('newest');
      expect(prompt).toContain('newer');
      expect(prompt).not.toMatch(/oldest|external/);
      expect(spy).not.toHaveBeenCalled();
    } finally { spy.mockRestore(); }
  });
  it('keeps legacy clients isolated, checks concurrent changes and rejects field conflicts',async()=>{
    const id=await project(),url=root+'/'+id;
    const old=(await api().patch(url).send({useUserMemory:true}).expect(200)).body;
    expect(old.memoryMode).toBeNull();
    const sid=await session(id);
    await say(sid,'旧版代号 XYZ');
    const other=await session(id);
    expect((await ask(other,'旧版代号')).prompt).toBe('');
    await api().patch(url).send({memoryMode:'default'}).expect(409);
    const data={memoryMode:'project_only',expectedPolicyVersion:old.policyVersion};
    const updated=(await api().patch(url).send(data).expect(200)).body;
    expect(updated).toMatchObject({memoryMode:'project_only',policyVersion:old.policyVersion+1,contextVersion:old.contextVersion+1,useUserMemory:false});
    await api().patch(url).send(data).expect(409);
    await api().patch(url).send({useUserMemory:true}).expect(409);
    expect((await api().patch(url).send({description:'new'}).expect(200)).body.policyVersion).toBe(updated.policyVersion);
    expect((await ask(other,'旧版代号')).prompt).toContain('XYZ');
  });
  it('compiles first-person statements only inside the same private project without exposing C7',async()=>{
   const id=await create('project_only'), a=await session(id), b=await session(id);
   const d=await session(await create('project_only'));
   const external=await session(await create('default'));
   await say(external,'我是外部职业ABCDE');
   expect((await ask(b,'介绍一下我')).prompt).toBe('');
   await say(a,'我是一个前端开发，30岁，代号 T7KV');
   expect((await ask(d,'T7KV')).prompt).toBe('');
   expect((await ask(external,'T7KV')).prompt).toBe('');
   const rid=await run(b);
   const start=rounds.length;
   const retrieve=vi.spyOn(app.get(MemoryRetrieverService),'retrieve');
   try{
    for await(const e of app.get(AgentRuntimeService).run({userId,sessionId:b,runId:rid,messageId:'m',model:getDefaultModel().id,systemPrompt:'test',messages:[{role:'user',content:'介绍一下我'}]}))expect(e).toBeDefined();
    expect(retrieve).not.toHaveBeenCalled();
    const input=JSON.stringify(rounds[start]?.messages);
    expect(input).toContain('前端开发');
    expect(input).not.toContain('外部职业ABCDE');
    expect((await api().get(root+'/'+id+'/sessions/'+b+'/context').expect(200)).body.latest.sources[0]).toMatchObject({stage:'history',sessionId:a});
   }finally{retrieve.mockRestore()}
  });
  it('enforces both ends of default, ordinary and project-only scopes and rejects stale runs',async()=>{
   const id=await create('default'), a=await session(id), b=await session(await create('default'));
   const ordinary=await session(await project());await move(ordinary,null).expect(200);
   try{
    await say(a,'航线代号 ALPHA');await say(b,'航线代号 BETA');await say(ordinary,'航线代号 GAMMA');
    const {turn,prompt}=await ask(b,'航线代号');
    expect(prompt).toContain('ALPHA');expect(prompt).toContain('GAMMA');
    expect((await ask(a,'航线代号')).prompt).toContain('BETA');
    expect((await ask(ordinary,'航线代号')).prompt).toContain('ALPHA');
    await api().patch(root+'/'+id).send({memoryMode:'project_only',expectedPolicyVersion:1}).expect(200);
    await expect(turn.check()).rejects.toThrow();
    expect((await ask(a,'航线代号')).prompt).toBe('');
    expect((await ask(b,'航线代号')).prompt).not.toContain('ALPHA');
    expect((await ask(ordinary,'航线代号')).prompt).not.toContain('ALPHA');
    await api().patch(root+'/'+id).send({memoryMode:'default',expectedPolicyVersion:2}).expect(200);
    await expect(turn.check()).rejects.toThrow();
    const again=await ask(b,'航线代号');
    await move(a,null).expect(200);await move(a,id).expect(200);
    await expect(again.turn.check()).rejects.toThrow();
   }finally{await db.session.deleteMany({where:{id:ordinary}})}
  });
  it('distinguishes original assistant answers from derived content and skips private reasoning',async()=>{
    const id=await create('project_only'),a=await session(id),b=await session(id),c=await session(id);
    async function answer(sessionId:string,runId:string,content:string){
      const {assistantMessageId}=await db.agentRun.findUniqueOrThrow({where:{id:runId}});
      await db.message.create({data:{id:assistantMessageId,userId,sessionId,role:'assistant',kind:'assistant_delivery',runId,content,metadata:{deliveryStatus:'completed',reasoning:'secret-plan'}}});
    }
    await answer(a,await run(a),'拟议行程 LEMON42');
    const hit=await ask(b,'拟议行程');
    expect(hit.prompt).toContain('LEMON42');
    expect(hit.prompt).not.toContain('secret-plan');
    await answer(b,hit.turn.runId,'派生行程 LEMON42');
    await db.message.deleteMany({where:{sessionId:a}});
    await expect(hit.turn.check()).rejects.toThrow();
    expect((await ask(c,'派生行程')).prompt).toBe('');
  });
  it('prefers local files, honors explicit project selection and asks for clarification on a tie',async()=>{
    const id=await create('default'),other=await create('default'),a=await session(id),b=await session(id),c=await session(other);
    await api().patch(root+'/'+other).send({name:'指定旅行组'}).expect(200);
    await say(a,'南极航线',await sourceFile(a,'LOCAL33'));
    await say(c,'南极航线',await sourceFile(c,'REMOTE33'));
    const local=await ask(b,'查看南极航线附件');
    expect(local.prompt).toContain('LOCAL33');expect(local.prompt).not.toContain('REMOTE33');
    expect((await ask(b,'查看指定旅行组的南极航线附件')).prompt).toContain('REMOTE33');
    const d=await session(id);await say(d,'南极航线',await sourceFile(d,'LOCAL44'));
    const tie=await ask(b,'查看南极航线附件');
    expect(tie.prompt).toContain('同名附件，先询问');
    expect(tie.prompt).not.toContain('LOCAL33');
    expect(tie.turn.hasFiles).toBe(false);
    expect(tie.prompt).not.toContain('"ref":');
    const named=await ask(b,'请查指定旅行组项目的南极航线附件');
    expect(named.prompt).toContain('REMOTE33');
    expect(named.prompt).not.toContain('LOCAL33');
    expect(named.turn.localLookup).toBe(true);
    expect((await ask(b,'联网核实南极航线附件')).turn.localLookup).toBe(false);
    await api().patch(root+'/'+other).send({memoryMode:'project_only',expectedPolicyVersion:1}).expect(200);
    expect((await ask(b,'请查指定旅行组项目的南极航线附件')).prompt).toBe('');
  });
  it('keeps the uploaded file available despite a full window of prior questions',async()=>{
    const id=await create('project_only'),a=await session(id),b=await session(id);
    await say(a,'请查收',await sourceFile(a,'印尼攻略 行程核验编号 KEPT84'));
    for(let i=0;i<62;i++) await say(a,'看看我的印尼攻略，核验编号是什么？'+i);
    const {turn,prompt}=await ask(b,'看看我的印尼攻略，核验编号是什么？');
    expect(prompt).toContain('KEPT84');
    expect(turn.localLookup).toBe(true);
  });
  it('obtains a unique code from a sent DOCX without exposing original file access',async()=>{
    const {Document,Paragraph,Packer}=await import('docx');
    const code=crypto.randomUUID();
    const buffer=await Packer.toBuffer(new Document({sections:[{children:[new Paragraph('印尼攻略'),new Paragraph('预订编号 '+code)]}]}));
    const id=await create('project_only'),a=await session(id),b=await session(id);
    const file=await app.get(FilesService).upload(userId,a,{buffer,mimetype:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',originalname:'印尼好搭子.docx'});
    await vi.waitFor(async()=>expect(await db.file.count({where:{id:file.fileId,status:'ready'}})).toBe(1),{timeout:5000});
    const query='看看我的印尼攻略，核对预订编号';
    expect((await ask(b,query)).prompt).not.toContain(code);
    await say(a,'这是我的印尼攻略',file.fileId);
    const {turn,prompt}=await ask(b,query);
    expect(prompt).toContain(code);
    expect(prompt).toContain('印尼好搭子.docx');
    const offline = vi.spyOn(app.get(MemoryConfigService), 'resolveEmbeddingMode')
      .mockReturnValue('deterministic_dev');
    try {
      expect((await ask(b, query)).prompt).toContain(code);
    } finally {
      offline.mockRestore();
    }
    expect(await db.file.count({where:{projectId:id}})).toBe(0);
    await expect(app.get(FilesService).findReadyForSession(userId,b,file.fileId)).rejects.toThrow();
    await db.file.update({where:{id:file.fileId},data:{removingAt:new Date()}});
    await expect(turn.check()).rejects.toThrow();
    expect((await ask(b,query)).prompt).not.toContain(code);
  });
  it('hides memory_write on the first ordinary round and propagates stream revocation', async () => {
    const a = await session(await create('default'));
    const b = await session(await project());
    await move(b, null).expect(200);
    const runId = await run(b);
    await say(a, '工程代号 COPPER73');
    const memory = app.get(MemoryRetrieverService);
    const enabled = vi.spyOn(memory, 'isUserMemoryEnabled').mockResolvedValue(true);
    const retrieve = vi.spyOn(memory, 'retrieve').mockResolvedValue({ cards: [], trace: {} } as never);
    const stream = vi.spyOn(app.get(ModelAdapter), 'streamRound').mockImplementationOnce(async function* () {
      await toggle(false);
      await new Promise((resolve) => setTimeout(resolve, 1050));
      yield { type: 'text.delta' as const, blockSequence: 0, delta: 'late' };
    });
    try {
      const execute = async () => {
        for await (const event of app.get(AgentRuntimeService).run({
          userId, sessionId: b, runId, messageId: 'm', model: getDefaultModel().id, systemPrompt: 'test',
          messages: [{ role: 'user', content: '工程代号是什么' }],
        })) expect(event.type).not.toBe('text.delta');
      };
      await expect(execute()).rejects.toMatchObject({status: 409});
      const first = stream.mock.calls[0]![0];
      expect(JSON.stringify(first.messages)).toContain('COPPER73');
      expect(first.tools?.map(t => t.name)).not.toContain('memory_write');
    } finally {
      stream.mockRestore();
      enabled.mockRestore();
      retrieve.mockRestore();
      await toggle(true);
      await db.session.deleteMany({where: {id: b}});
    }
  });
  it('keeps citations stable across follow-ups and resumes within a long line', async () => {
    const id = await create('project_only'), a = await session(id), b = await session(id);
    const contents = 'a'.repeat(799) + '🌊尾部标记';
    await say(a, '印尼攻略', await sourceFile(a, contents));
    const {turn, prompt} = await ask(b, '介绍一下我的印尼攻略');
    const ref = JSON.parse(prompt.split('\n')[1]!).ref;
    const page = await turn.excerpt(ref, 1, 1);
    expect(page).toMatchObject({nextLine: 1, nextOffset: 799});
    expect(await turn.excerpt(ref, 1, 1, undefined, page.nextOffset)).toMatchObject({nextLine: null});
    await turn.search('看看新项目里的印尼攻略');
    const followup = await turn.block(1500);
    expect(followup).toContain('🌊尾部标记');
    expect(followup).toContain(ref);
    const runRow = await db.agentRun.findUniqueOrThrow({where:{id:turn.runId}});
    const refs = (runRow.historySnapshot as {refs: {ref:string}[]}).refs;
    expect(refs.filter(r => r.ref === ref)).toHaveLength(1);
    expect(refs).toHaveLength(2);
  });
  it('keeps authorized message titles when attachment access is disabled', async () => {
    const id = await create('project_only'), a = await session(id), b = await session(id);
    await say(a, '季度支出', await sourceFile(a, '核对支出'));
    const {turn} = await ask(b, '季度支出附件');
    const row = await db.agentRun.findUniqueOrThrow({where:{id:turn.runId}});
    await toggle(true, false);
    try {
      const result = await app.get(HistoryRetrieval).describe(userId, b, row.historySnapshot);
      expect(result.sources).toEqual([expect.objectContaining({stage:'history', sessionId:a}), {available:false}]);
      await expect(turn.check()).rejects.toThrow();
    } finally { await toggle(true); }
  });
  it('reads only bound normalized text, revokes references and hides unavailable names',async()=>{
   const id=await create('project_only'),a=await session(id),b=await session(id);
   const fileId=await sourceFile(a,'confirm REF7788\nsecond line');
   expect((await ask(b,'看看我的附件')).prompt).toBe('');
   await say(a,'印尼攻略',fileId);
   const {turn,prompt}=await ask(b,'看看我的印尼攻略');
   expect(prompt).toContain('REF7788');
   const ref=JSON.parse(prompt.split('\n')[1]!).ref;
   await expect(turn.excerpt(ref,2,1)).resolves.toMatchObject({startLine:2});
   expect(await turn.block(1500)).toContain('second line');
   await turn.finish('见 [H1]');
   const ctx=()=>app.get(ProjectsService).context(userId,id,b);
   await db.agentRun.update({where:{id:turn.runId},data:{snapshotProjectId:id}});
   expect((await ctx()).latest?.sources?.[0]).toMatchObject({stage:'read',cited:true});
   await expect(app.get(FilesService).findReadyForSession(userId,b,fileId)).rejects.toThrow();
   await toggle(true,false);
   expect((await ask(b,'印尼攻略')).prompt).not.toContain('source.txt');
   await expect(turn.excerpt(ref,1,1)).rejects.toThrow();
   await toggle(false);
   expect((await ask(b,'印尼攻略')).prompt).toBe('');
   await toggle(true);
   const next=await ask(b,'印尼攻略');
   await db.agentRun.update({where:{id:next.turn.runId},data:{snapshotProjectId:id}});
   await db.messageAttachment.deleteMany({where:{fileId}});
   await expect(next.turn.check()).rejects.toThrow();
   expect(JSON.stringify(await ctx())).not.toContain('source.txt');
   expect((await ctx()).latest?.sources).toContainEqual({available:false});
   expect((await ask(b,'印尼攻略')).prompt).not.toContain('REF7788');
  });
 });
});
