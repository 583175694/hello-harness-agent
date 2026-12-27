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

function harness() {
  const modules = new Map();
  const calls = [];
  const replies = [];
  const http = {
    RequestMethod: { POST: 'POST', GET: 'GET' },
    HttpDataType: { STRING: 1 },
    createHttp: () => ({
      destroy() {},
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
    if (name === '@kit.ArkTS') return { util: { TextEncoder, TextDecoder } };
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
    calls, replies,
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
  replies.push(login('a'), ok({}), ok({ models: [] }), ok({ sessions: [{ id: 's', title: 'A', updatedAt: '2026-01-01' }] }));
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
  replies.push(session('b'), session('a'));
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
