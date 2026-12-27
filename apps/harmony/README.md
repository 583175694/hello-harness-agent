# Harness HarmonyOS

ArkTS + ArkUI 原生壳；Phase A 经 **`port/AgentSessionPort`** + **`preview/PreviewAgentSessionPort`** 加载 fixture（内部 `PreviewFixtureLoader`），页面 **不直接读** rawfile JSON；UI 用 **`coreui/HarnessColors`** 对齐 `design-tokens.json`。

## 打开 Preview / Dev Menu

1. 安装 [DevEco Studio](https://developer.huawei.com/consumer/cn/deveco-studio/)（HarmonyOS NEXT API 17+）。
2. **同步 fixture**（与 Android assets 同步等价）：

```bash
cd apps/harmony
./scripts/sync-mobile-contract.sh
```

3. DevEco：**Open** → 选择 **`apps/harmony`** 根目录 → Run **entry**。
4. 冷启动默认连接真实服务。未登录可加载公共配置，手机号验证码由服务端验证。会话凭据仅在当前进程内保留。演示数据通过「设置 → 演示场景」显式打开。

在仓库根目录运行 `node --test apps/harmony/scripts/core-session.test.mjs`。测试以 NetworkKit 替身执行 ArkTS 核心逻辑，不会发送短信。真机验收还需检查实际 HAP 联网权限、验证码响应 Cookie、跨账号退出和页面返回栈。

Gate A 验收：[`docs/gate-a-runbook.md`](docs/gate-a-runbook.md)、[`docs/gate-a-manual-checklist.md`](docs/gate-a-manual-checklist.md)、[`docs/gate-a-scenario-signoff.md`](docs/gate-a-scenario-signoff.md)；仓库级 [`docs/native-mobile-gate-a-ui-regression.md`](../../docs/native-mobile-gate-a-ui-regression.md)。

```bash
pnpm --filter @harness/mobile-contract validate:gate-a
bash apps/harmony/scripts/sync-mobile-contract.sh
node apps/harmony/scripts/assert-preview-fixtures.mjs
```

## 目录

```text
AppScope/          # 应用级配置
entry/             # EntryAbility + Preview 页面
entry/.../coreui/  # Gate A tokens + §16.2 primitives（AppScaffold、AppSheet、ListRow…）
entry/.../port/    # AgentSessionPort
entry/.../core/    # 默认 Core 会话、登录及网络请求
entry/.../preview/ # PreviewAgentSessionPort、FixtureLoader、Patterns、Workbench
scripts/           # contract → rawfile 同步
```
