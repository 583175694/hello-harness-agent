// Run on the deployment host with Node --env-file=.env deploy/smoke-sandbox.cjs.
const { createRequire } = require('node:module');
const path = require('node:path');
const apiRequire = createRequire(path.resolve(__dirname, '../apps/api/package.json'));
const { Sandbox } = apiRequire('@alibaba-group/opensandbox');

async function main() {
  // Match the provider's loopback-only local build ID handling.
  const configured = process.env.SANDBOX_IMAGE;
  const local = /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(process.env.SANDBOX_DOMAIN ?? '');
  const pinned = /^harness-sandbox-browser:local@(sha256:[a-f0-9]{64})$/.exec(configured);
  const sandbox = await Sandbox.create({
    connectionConfig: {
      domain: process.env.SANDBOX_DOMAIN,
      apiKey: process.env.SANDBOX_API_KEY,
      protocol: 'http',
      useServerProxy: true,
    },
    image: local && pinned ? pinned[1] : configured,
    timeoutSeconds: 120,
    networkPolicy: { defaultAction: 'deny', egress: [] },
    metadata: { purpose: 'hello-harness-deployment-smoke' },
  });
  try {
    const result = await sandbox.commands.run(
      'echo hello-harness-agent && python3 --version && agent-browser --version && agent-browser open about:blank && agent-browser close',
      { workingDirectory: '/workspace', timeoutSeconds: 60 },
    );
    console.log(JSON.stringify({
      exitCode: result.exitCode,
      stdout: result.logs.stdout.map((entry) => entry.text).join(''),
      stderr: result.logs.stderr.map((entry) => entry.text).join(''),
    }));
    if (result.exitCode !== 0) process.exitCode = 1;
  } finally {
    await sandbox.kill();
    await sandbox.close();
  }
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
