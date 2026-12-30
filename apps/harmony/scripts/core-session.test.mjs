// Execute the non-UI ArkTS sources with a deterministic NetworkKit adapter.
// Run with node --test apps/harmony/scripts/core-session.test.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import ts from 'typescript';

const root = fileURLToPath(new URL('../entry/src/main/ets/', import.meta.url));
const read = path => readFileSync(resolve(root, path), 'utf8');

class StreamDecoder extends TextDecoder {
  decodeWithStream(bytes, options) { return this.decode(bytes, options); }
}

function harness() {
  const streams = [];
  const modules = new Map();
  const calls = [];
  const replies = [];
  const http = {
    RequestMethod: { POST: 'POST', GET: 'GET', DELETE: 'DELETE' },
    HttpDataType: { STRING: 1 },
    createHttp: () => ({
      handlers: {},
      on(event, handler) { this.handlers[event] = handler; },
      destroy() { this.destroyed = true; },
      requestInStream(url, options, callback) {
        streams.push({ client: this, options, url, callback });
        callback(null, 200);
      },
      request(url, options, callback) {
        calls.push({ path: new URL(url).pathname, ...options });
        const reply = replies.shift();
        assert.ok(reply, 'unexpected request: ' + url);
        if (typeof reply === 'function') reply(callback);
        else callback(null, reply);
      },
    }),
  };
  function load(name, parent = root) {
    if (name === '@kit.NetworkKit') return { http };
    if (name === '@kit.ArkTS') return { util: { TextEncoder, TextDecoder: StreamDecoder } };
    const file = resolve(parent, name + '.ets');
    if (!modules.has(file)) {
      const exports = {};
      modules.set(file, exports);
      const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      });
      new Function('require', 'exports', outputText)(id => load(id, dirname(file)), exports);
    }
    return modules.get(file);
  }
  return {
    calls, replies, streams,
    rich: load('./core/RichMessage'),
    reader: load('./core/ReaderPreview'),
    auth: load('./core/HarmonyCoreAuth').HarmonyCoreAuth,
    prefs: load('./preview/PreviewLocalPreferences').PreviewLocalPreferences,
    port: load('./core/CoreAgentSessionPort'),
    api: load('./core/HarnessAgentHttp').HarnessAgentHttp,
  };
}

const ok = body => ({ responseCode: 200, result: JSON.stringify(body) });
const login = id => ({
  ...ok({ user: { id, displayName: id, status: 'active' } }),
  header: { 'set-cookie': 'harness_session=' + id + '; Path=/; HttpOnly' },
});
const noContent = { responseCode: 204, result: '' };

test('cold start selects Core and declares network access, fixture selection remains explicit', () => {
  assert.match(read('../module.json5'), /name: 'ohos.permission.INTERNET'/);
  assert.match(read('entryability/EntryAbility.ets'), /loadContent\('pages\/PreviewChatPage'/);
  const chat = read('pages/PreviewChatPage.ets');
  assert.match(chat, /if \(params\?\.\['fileName'\]\)\s*\{\s*this.applyFixture[^}]+return;\s*\}\s*this.applyCorePort\(\)/);
  assert.doesNotMatch(read('pages/PreviewLoginPage.ets'), /updateAuth|useCorePort/);
  assert.match(read('pages/PreviewSettingsPage.ets'), /HarmonyCoreAuth.logout\(\)/);
});

test('anonymous bootstrap only calls public endpoints, login requires server validation', async () => {
  const { prefs, auth, port, calls, replies } = harness();
  replies.push(ok({}), ok({ models: [] }));
  const core = port.getSharedHarmonyMobileEngine();
  await core.bootstrapIfConfigured();
  await core.onAppForeground();
  assert.deepEqual(calls.map(r => r.path), ['/readyz', '/api/agent/config/public']);
  replies.push(noContent);
  await auth.sendPhoneCode('13800000000');
  assert.equal(calls.at(-1).path, '/api/auth/phone/send-code');
  for (const response of [
    { responseCode: 401 }, { ...login('a'), header: {} },
    { ...login('a'), result: '{' }, { ...login('a'), result: '{}' },
  ]) {
    replies.push(response);
    await assert.rejects(auth.verifyPhone('13800000000', '000000'));
    assert.equal(prefs.isLoggedIn, false);
    assert.equal(prefs.sessionToken, '');
  }
  replies.push(login('a'), ok({}), ok({ models: [] }), login('a'), ok({ sessions: [{ id: 's', title: 'A', updatedAt: '2026-01-01' }] }));
  await auth.verifyPhone('13800000000', '123456');
  assert.equal(calls.at(-1).path, '/api/auth/phone/verify');
  const current = port.getSharedHarmonyMobileEngine();
  assert.notEqual(core, current);
  await current.bootstrapIfConfigured();
  assert.equal(calls.at(-1).header.Cookie, 'harness_session=a');
  assert.equal(current.snapshot.sessionDrawer.sessions[0].id, 's');
});

test('logout revokes the previous session and discards cached content and late replies', async () => {
  const { prefs, auth, port, api, calls, replies } = harness();
  let late;
  replies.push(login('a'), cb => { late = cb; }, noContent);
  await auth.verifyPhone('13800000000', '123456');
  const old = port.getSharedHarmonyMobileEngine();
  port.openSharedArtifactContent({ fileName: 'private' });
  const pending = old.refreshSessionList();
  const logout = auth.logout();
  assert.equal(calls.at(-1).path, '/api/auth/logout');
  assert.equal(calls.at(-1).header.Cookie, 'harness_session=a');
  assert.equal(api.cookieHeader(), undefined);
  assert.equal(prefs.authProfile, null);
  assert.equal(port.getSharedArtifactContent(), undefined);
  assert.equal(await logout, true);
  replies.push(login('b'));
  await auth.verifyPhone('13900000000', '123456');
  late(null, ok({ sessions: [{ id: 'old' }] }));
  await assert.rejects(pending);
  assert.equal(api.cookieHeader(), 'harness_session=b');
  assert.deepEqual(port.getSharedHarmonyMobileEngine().snapshot.sessionDrawer.sessions, []);
});

test('offline logout still signs out locally and invalidates an in-flight verification', async () => {
  const { auth, prefs, replies } = harness();
  let late;
  replies.push(login('a'), cb => { late = cb; }, cb => cb(new Error('offline')));
  await auth.verifyPhone('13800000000', '123456');
  const pending = auth.verifyPhone('13900000000', '123456');
  assert.equal(await auth.logout(), false);
  late(null, login('b'));
  await assert.rejects(pending);
  assert.equal(prefs.sessionToken, '');
  assert.equal(prefs.isLoggedIn, false);
});

test('switching conversations clears attachments and rejects late uploads', async () => {
  const { auth, port, replies, api, calls } = harness();
  replies.push(login('a'));
  await auth.verifyPhone('13800000000', '123456');
  const core = port.getSharedHarmonyMobileEngine();
  const session = id => ok({ session: { id, title: id, messages: [] } });
  api.uploadSessionFile = async () => ({ fileId: 'f' });
  const file = ok({ fileId: 'f', status: 'ready', mediaType: 'text/plain', fileName: 'f.txt' });
  replies.push(session('a'), file);
  await core.selectSession('a');
  const upload = () => core.uploadComposerAttachment('f.txt', new ArrayBuffer(1), 'text/plain');
  await upload();
  assert.equal(core.snapshot.composer.attachmentItems.length, 1);
  let late;
  const started = new Promise(resolve => replies.push(cb => { late = cb; resolve(); }));
  const pending = upload();
  await started;
  replies.push(noContent, noContent, session('b'), session('a'));
  await core.selectSession('b');
  await core.selectSession('a');
  late(null, file);
  await assert.rejects(pending);
  assert.deepEqual(core.snapshot.composer.attachmentItems, []);
  replies.push(ok({ defaultModel: 'm', models: [] }), { responseCode: 400, result: 'stop after capture' });
  await core.refreshPublicConfig();
  await assert.rejects(core.submitComposer('text only'));
  assert.equal(calls.at(-1).path, '/api/agent/sessions/a/runs');
  assert.equal(JSON.parse(calls.at(-1).extraData).attachmentIds, undefined);
});

async function runningSession() {
  const ctx = harness();
  ctx.replies.push(login('a'));
  await ctx.auth.verifyPhone('13800000000', '123456');
  const core = ctx.port.getSharedHarmonyMobileEngine();
  const activeRun = { runId: 'r', status: 'running', assistantMessageId: 'answer', lastEventSequence: 4 };
  ctx.replies.push(ok({ defaultModel: 'm', models: [] }), ok({ session: { id: 's', title: 's', messages: [], activeRun } }));
  await core.refreshPublicConfig();
  await core.selectSession('s');
  return { ...ctx, core };
}

test('queue and fall back to exactly one create when the server run has ended', async () => {
  const { core, calls, replies, streams } = await runningSession();
  try {
    replies.push(ok({ kind: 'pending' }), ok({ session: { pendingUserInputs: [
      { id: 'q', status: 'pending', content: '追加', sequence: 1 },
    ] } }));
    const sending = core.submitComposer('追加');
    assert.equal(await core.submitComposer('追加'), false);
    assert.equal(await sending, true);
    assert.equal(core.snapshot.composer.followUps[0].id, 'q');
    assert.equal(calls.filter(c => c.path.endsWith('/runs')).length, 0);
    replies.push(ok({ kind: 'run' }), ok({ runId: 'next', assistantMessageId: 'answer2', userMessageId: 'u' }));
    assert.equal(await core.submitComposer('new'), true);
    assert.equal(calls.filter(c => c.path.endsWith('/runs')).length, 1);
    assert.equal(streams[0].client.destroyed, true);
  } finally { core.dispose(); }
});

test('UTF-8 split across chunks, CRLF, stream EOF and background terminal snapshot', async () => {
  const { core, replies, streams } = await runningSession();
  const first = streams[0];
  try {
    assert.equal(first.options.header['Last-Event-ID'], '4');
    const frame = new TextEncoder().encode('data: {"seq":5,"type":"message.delta","payload":{"delta":"中文"}}\r\n\r\n');
    for (const byte of frame) first.client.handlers.dataReceive(Uint8Array.of(byte).buffer);
    first.client.handlers.dataReceive(frame.buffer);
    assert.equal(core.liveRun.assistantText, '中文');
    first.client.handlers.dataEnd();
    assert.equal(core.snapshot.chrome.connectionState, 'reconnecting');
    replies.push(ok({ status: 'running', lastEventSequence: 4 }));
    await new Promise(resolve => setTimeout(resolve, 1150));
    assert.equal(streams[1].options.header['Last-Event-ID'], '5');
    core.onAppBackground();
    assert.equal(streams[1].client.destroyed, true);
    streams[1].client.handlers.dataEnd();
    replies.push(ok({ status: 'completed', assistantContent: '完成', lastEventSequence: 6 }),
      ok({ sessions: [] }), ok({ sessions: [] }));
    await core.onAppForeground();
    assert.equal(streams.length, 2);
    assert.equal(core.snapshot.composer.submitting, false);
    assert.equal(core.snapshot.composer.composerTextMode, 'new-run');
  } finally { core.dispose(); }
});

test('upload retry switches from local bytes to remote parsing once a file ID exists', async () => {
  const { auth, port, api, calls, replies } = harness();
  replies.push(login('a'), ok({ session: { id: 'a', title: 'a', messages: [] } }));
  await auth.verifyPhone('13800000000', '123456');
  const core = port.getSharedHarmonyMobileEngine();
  await core.selectSession('a');
  let count = 0;
  api.uploadSessionFile = async () => {
    if (++count === 1) throw new Error('offline');
    return { fileId: 'f' };
  };
  await assert.rejects(core.uploadComposerAttachment('x', new ArrayBuffer(2), 'text/plain'));
  const key = core.snapshot.composer.failedUploads[0].fileId;
  replies.push(ok({ status: 'failed' }), ok({ status: 'failed' }), ok({ status: 'processing' }),
    ok({ fileId: 'f', status: 'ready', fileName: 'x', mediaType: 'text/plain' }));
  await assert.rejects(core.retryAttachment(key));
  await assert.rejects(core.submitComposer('blocked'));
  await core.retryAttachment(key);
  assert.equal(count, 2);
  assert.equal(calls.filter(c => c.path.endsWith('/files/f/retry')).length, 1);
  assert.equal(core.snapshot.composer.attachmentItems[0].fileId, 'f');
  assert.deepEqual(core.snapshot.composer.failedUploads, []);
});

test('sequence gap closes the observer and switching back reloads an unobserved run', async () => {
  const { core, replies, streams } = await runningSession();
  const detail = id => ok({ session: { id, title: id, messages: [], activeRun: {
    runId: id, assistantMessageId: 'answer', status: 'running', lastEventSequence: 8,
  } } });
  try {
    const old = streams[0].client;
    old.handlers.dataReceive(new TextEncoder().encode('data: {"seq":7,"type":"run.completed"}\n\n').buffer);
    assert.equal(core.snapshot.chrome.connectionState, 'reconnecting');
    assert.equal(old.destroyed, true);
    replies.push(detail('b'), detail('s'));
    await core.selectSession('b');
    old.handlers.dataEnd();
    assert.equal(core.liveRun.runId, 'b');
    await core.selectSession('s');
    assert.equal(streams.length, 3);
    assert.equal(streams[2].options.header['Last-Event-ID'], '8');
    assert.equal(streams[1].client.destroyed, true);
  } finally { core.dispose(); }
});

test('revalidate a 401, preserve credentials offline and expire only on confirmed 401', async () => {
  const { auth, port, prefs, replies, calls } = harness();
  replies.push(login('a'));
  await auth.verifyPhone('13800000000', '123456');
  const core = port.getSharedHarmonyMobileEngine();
  replies.push(cb => cb(new Error('offline')));
  assert.equal(await core.validateIdentity(), false);
  assert.equal(prefs.sessionToken, 'a');
  replies.push({ responseCode: 401 }, login('a'));
  await assert.rejects(core.refreshSessionList());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.at(-1).path, '/api/auth/me');
  assert.equal(prefs.isLoggedIn, true);
  replies.push({ responseCode: 401 }, { responseCode: 401 });
  await assert.rejects(core.refreshSessionList());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(prefs.sessionToken, '');
  assert.equal(prefs.isLoggedIn, false);
  assert.deepEqual(core.snapshot.lines, []);
});

test('feedback uses persisted IDs and regenerating a failed answer replaces only the last pair', async () => {
  const { auth, port, replies, calls } = harness();
  const messages = ['u1', 'a1', 'u2', 'a2'].map((id, index) => ({
    id, role: index % 2 ? 'assistant' : 'user', content: index === 3 ? '' : id,
    deliveryStatus: index === 3 ? 'failed' : 'completed',
  }));
  replies.push(login('a'), ok({ session: { id: 's', title: 's', messages } }));
  await auth.verifyPhone('13800000000', '123456');
  const core = port.getSharedHarmonyMobileEngine();
  try {
    await core.selectSession('s');
    const act = (id, action) => core.replyAction('message:' + id, action, 'm', 'off');
    await assert.rejects(act('u1', 'up'));
    await assert.rejects(act('a1', 'regenerate'));
    replies.push(ok({}), ok({}), noContent, ok({ userMessageId: 'u3', assistantMessageId: 'a3', runId: 'r' }));
    for (const action of ['up', 'down', 'clear']) await act('a1', action);
    assert.equal(calls.at(-1).method, 'DELETE');
    assert.equal(calls.at(-1).path, '/api/agent/sessions/s/messages/a1/feedback');
    assert.equal(JSON.parse(calls.at(-2).extraData).rating, 'down');
    await act('a2', 'regenerate');
    assert.equal(calls.at(-1).path, '/api/agent/sessions/s/messages/a2/regenerate');
    assert.ok(JSON.parse(calls.at(-1).extraData).idempotencyKey);
    assert.deepEqual(core.snapshot.lines.map(line => line.id), ['message:u1','message:a1','message:u3','message:a3']);
    await assert.rejects(act('a3', 'regenerate'));
  } finally { core.dispose(); }
});

test('attachment cleanup deletes only draft files and never deletes a submitted file', async () => {
  const { auth, port, replies, calls, api } = harness();
  replies.push(login('a'), ok({ defaultModel: 'm', models: [] }), ok({ session: { id: 's', title: 's', messages: [] } }));
  await auth.verifyPhone('13800000000', '123456');
  const core = port.getSharedHarmonyMobileEngine();
  try {
    await core.refreshPublicConfig();
    await core.selectSession('s');
    for (const fileId of ['draft', 'sent']) {
      api.uploadSessionFile = async () => ({ fileId });
      replies.push(ok({ fileId, status: 'ready', fileName: 'x', mediaType: 'text/plain' }));
      await core.uploadComposerAttachment('x', new ArrayBuffer(1), 'text/plain');
      if (fileId === 'draft') {
        replies.push(noContent);
        core.removeComposerAttachment(fileId);
        core.removeComposerAttachment(fileId);
      }
    }
    replies.push(ok({ userMessageId: 'u', assistantMessageId: 'a', runId: 'r' }));
    await core.submitComposer('go');
    core.removeComposerAttachment('sent');
    await core.beginNewConversation();
    assert.deepEqual(calls.filter(c => c.method === 'DELETE').map(c => c.path), ['/api/agent/files/draft']);
  } finally { core.dispose(); }
});

test('unsent text survives expiry only for the same verified account', async () => {
  const { auth, prefs, replies } = harness();
  for (const id of ['a', 'b']) {
    replies.push(login('a'), login(id));
    await auth.verifyPhone('13800000000', '123456');
    prefs.expire();
    prefs.saveExpiredDraft('私密草稿');
    assert.equal(prefs.takeRestoredDraft(), '');
    await auth.verifyPhone('13800000000', '123456');
    assert.equal(prefs.takeRestoredDraft(), id === 'a' ? '私密草稿' : '');
    assert.equal(prefs.takeRestoredDraft(), '');
  }
});

const quotes = { stock: { code: '600000.SH', points: [
  { date: '20260101', open: 9, high: 11, low: 8, close: 10 },
  { date: '20260102', close: 9 },
] } };
const widgetTool = {
  type: 'tool_activity', status: 'completed', toolCallId: 't', id: 'b',
  widgets: [{ id: 'quote', version: 1, type: 'market.stock', title: '走势', data: quotes }],
};

test('ordered rich parts, legacy quotes, source, unknown version and fenced examples', () => {
  const { rich } = harness();
  const parts = rich.richParts('前文\n[[slot:quote]]\n后文\n[[chart:quote]]', [widgetTool], false);
  assert.deepEqual(parts.map(p => p.text), ['前文', '', '后文']);
  assert.equal(parts[1].tool, 't');
  assert.equal(parts[1].points[0].high, 11);
  const legacy = { ...widgetTool, widgets: [], market: quotes };
  assert.equal(rich.richParts('[[chart:stock]]', [legacy], false)[0].points.length, 2);
  assert.equal(rich.richParts('~~~\n[[chart:stock]]\n~~~\n[[sl', [legacy], true)[0].text, '~~~\n[[chart:stock]]\n~~~');
  const unknown = { ...widgetTool, widgets: [{ ...widgetTool.widgets[0], version: 9, fallback: { text: '摘要' } }] };
  assert.equal(rich.richParts('', [unknown], false)[0].text, '摘要');
  assert.equal(rich.chartFraction(2, 2, 2), 0.5);
  assert.equal(rich.chartFraction(-2, -4, 4), 0.25);
});

test('rich results survive SSE, reconnect and persisted conversation playback', async () => {
  const { core, streams, replies } = await runningSession();
  try {
    const send = event => streams[0].client.handlers.dataReceive(new TextEncoder().encode('data: ' + JSON.stringify(event) + '\n\n').buffer);
    send({ seq: 5, type: 'tool.completed', payload: { toolCallId: 't', result: widgetTool } });
    send({ seq: 6, type: 'message.delta', payload: { delta: '[[slot:quote]]\n说明' } });
    core.onAppBackground();
    const points = () => core.snapshot.lines.at(-1).richParts[0].points;
    assert.equal(points().length, 2);
    replies.push(ok({ status: 'running', blocks: [widgetTool], lastEventSequence: 6 }), ok({ sessions: [] }));
    await core.onAppForeground();
    assert.equal(points()[1].value, 9);
    replies.push(ok({ session: { id: 'history', title: '旧会话', messages: [{
      id: 'answer', role: 'assistant', content: '[[slot:quote]]', metadata: { blocks: [widgetTool] },
    }] } }));
    await core.selectSession('history');
    assert.equal(points()[0].low, 8);
  } finally { core.dispose(); }
});

test('HTML preview routes artifact and file IDs, limits navigation to slides', () => {
  const { reader } = harness();
  assert.ok(reader.isHtmlPreview('report.HTM', '', ''));
  const url = reader.readerUrl('https://example.test/', 'a', 'f');
  assert.equal(url, 'https://example.test/api/agent/artifacts/a/preview');
  assert.equal(reader.readerUrl('https://example.test', '', 'f'), 'https://example.test/api/agent/files/f/preview');
  assert.equal(reader.readerUrl('https://example.test', '', '../bad'), '');
  assert.ok(reader.allowPreviewNavigation(url, url + '#slide-2'));
  assert.equal(reader.allowPreviewNavigation(url, 'https://other.test/'), false);
  assert.match(read('pages/PreviewReaderPage.ets'), /webController\.loadUrl\(this.htmlUrl/);
});

test('ranking compares the signed change or turnover, not ordinal position', () => {
  const { rich } = harness();
  const board = { rows: [[1, '600000.SH', 12, -4.3, 17, 3]] };
  const market = { rankings: { losers: board, turnover: board } };
  const tool = { ...widgetTool, widgets: [], market };
  const cards = rich.richParts('', [tool], false);
  assert.deepEqual(cards.map(c => c.points[0].value), [17, -4.3]);
  assert.ok(cards.every(c => c.bars));
  const unknown = { ...widgetTool, widgets: [{ ...widgetTool.widgets[0], type: 'market.future' }] };
  assert.equal(rich.richParts('', [unknown], false)[0].points.length, 0);
});

test('placement, partial slots and malformed values preserve surrounding text', () => {
  const { rich } = harness();
  const first = widgetTool.widgets[0];
  const tool = { ...widgetTool, widgets: [
    { ...first, id: 'hidden', fallback: { placement: 'none' } },
    { ...first, id: 'other', fallback: { placement: 'append-if-empty' } },
    { ...first, id: 'bad', data: { stock: { points: [{ date: 'd', close: 'not-a-number' }] } },
      fallback: { text: '数据不可用', placement: 'append' } },
  ] };
  assert.deepEqual(rich.richParts('正文', [tool], false).map(p => p.text), ['正文', '数据不可用']);
  assert.equal(rich.richParts('正文\n[[chart:othe', [tool], true)[0].text, '正文');
  assert.equal(rich.richParts('[[slot:hidden]]', [tool], false)[0].points.length, 2);
});

test('business chart categories and signed values are paired without inventing missing data', () => {
  const { rich } = harness();
  const render = values => rich.richParts('[[slot:sales]]', [{ ...widgetTool, widgets: [{
    id: 'sales', type: 'bi.bar', version: 1, title: '销售', fallback: {text: '缺失'},
    data: { categories: ['甲','乙'], values, unit: '元' },
  }] }], false)[0];
  const result = render([2,-3]);
  assert.equal(result.title, '销售（元）');
  assert.equal(result.points[1].label, '乙');
  assert.equal(result.points[1].value, -3);
  assert.equal(render([2]).text, '缺失');
});
