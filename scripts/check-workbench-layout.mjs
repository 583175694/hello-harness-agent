// Run with the Web dev server and agent-browser installed. Only visits local fixture pages.
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import process from 'node:process';
import console from 'node:console';

function browser(...args) {
  return execFileSync('agent-browser', args, {
    encoding: 'utf8',
    timeout: 45000,
    env: { ...process.env, AGENT_BROWSER_SESSION: 'wb-layout-' + process.pid },
  }).trim();
}
function fixture(state) {
  browser('open', 'http://127.0.0.1:4317/agent/preview?state=' + state);
  browser('wait', '.preview-switcher');
  browser('eval', 'document.querySelector(".preview-switcher").style.display="none"');
}
function check(split) {
  browser('wait', '480');
  const [main, left, bar, right, delta] = JSON.parse(
    browser(
      'eval',
      `(()=>{
    const rect=s=>document.querySelector(s).getBoundingClientRect();
    const m=rect('main'),left=rect('#conversation'),top=rect('.topbar'),editor=rect('[contenteditable]');
    return [m.width,left.width,top.width,rect('#workbench').width,editor.x+editor.width/2-left.x-left.width/2];
  })()`,
    ),
  );
  assert.ok(Math.abs(bar - left) < 1, 'Header must fill the panel, got ' + bar + ' of ' + left);
  assert.ok(Math.abs(delta) < 1, 'Composer center offset ' + delta);
  if (split) assert.ok(left >= 419.9 && right >= 439.9, 'Columns too narrow');
  else assert.ok(Math.abs(main - left) < 1 && right === 0, 'Closed workbench left unused space');
  console.log({ main, left, bar, right, delta });
}
try {
  browser('set', 'viewport', '2554', '1316');
  fixture('empty');
  check(false);
  for (const w of [1024, 1280, 1440, 1920]) {
    browser('set', 'viewport', String(w), '900');
    check(false);
  }
  fixture('direct-answer');
  check(false);
  fixture('plan-running');
  check(true);
  assert.equal(
    browser('eval', 'document.querySelector("button[aria-label=\\"查看总览\\"]")?.getAttribute("aria-pressed")'),
    'true',
  );
  browser('click', 'button[aria-label="关注小麦"]');
  browser('wait', '.workbench-follow-resume-fab');
  assert.equal(
    browser('eval', 'document.querySelector("button[aria-label=\\"关注小麦\\"]")?.getAttribute("aria-pressed")'),
    'true',
  );
  browser('click', '.workbench-follow-resume-fab');
  assert.equal(
    browser('eval', 'document.querySelector("button[aria-label=\\"查看总览\\"]")?.getAttribute("aria-pressed")'),
    'true',
  );
  browser('click', '.workbench-chrome__close');
  check(false);
  browser('click', '.topbar .workbench-open-button');
  check(true);
  browser('set', 'viewport', '1280', '800');
  fixture('artifacts');
  check(true);
} finally {
  browser('close');
}
