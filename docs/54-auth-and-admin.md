# 54. 多用户认证与管理面（Auth & Admin）

> **定位**：提供基于手机短信/邮箱验证码的无密码登录、HttpOnly Session Cookie（`harness_session`）鉴权、多端统一登录态与管理员封禁/解封能力；支持 `AUTH_MODE=local` 本地免登开发降级。

## 1. 架构与核心链路

```text
Client (Web / Android / iOS / Harmony)
  ├── POST /api/auth/{phone|email}/send-code  (@Public, 60s 冷却, 600s 有效)
  ├── POST /api/auth/{phone|email}/verify     (@Public, 签发 harness_session HttpOnly Cookie)
  └── 业务请求 (携带 Cookie)
        └─> AuthGuard (全局守卫)
              ├─> @Public() → 直接放行
              ├─> AUTH_MODE=local → 注入 LOCAL_USER_ID
              └─> 校验 UserLoginSession & user.status !== 'suspended' → 注入 @CurrentUser()
```

- **核心模块**：`apps/api/src/auth/{auth.controller,admin.controller,auth.service,aliyun-sms-auth.service,verification-sender.service,auth.guard,admin.guard,auth.constants,current-user.decorator,public.decorator}.ts`、`apps/web/src/features/auth/*`、`packages/mobile-core/core-auth`。

## 2. 关键契约与硬参数

### 2.1 数据模型与策略常量（`AUTH_POLICY`）

- **`User`**：`email`、`phone`、`role`（`user` \| `admin`）、`status`（`active` \| `suspended`）、`lastSeenAt`。
- **`UserLoginSession`**：持久化会话 Token 摘要与过期时间，`sessionTtlDays = 30`，Cookie 名 `harness_session`。
- **`VerificationCode`**：`codeTtlSeconds = 600`，`sendCodeMinIntervalSec = 60`。

### 2.2 接口清单

| 路由 | 守卫 / 权限 | 说明 |
| --- | --- | --- |
| `POST /api/auth/{email\|phone}/send-code` | `@Public()` | 发送验证码（204） |
| `POST /api/auth/{email\|phone}/verify` | `@Public()` | 校验并写 `harness_session` Cookie，返回 `{ user }` |
| `GET /api/auth/me` / `POST /api/auth/logout` | `AuthGuard` | 获取当前用户 / 注销当前登录会话 |
| `POST /api/auth/bind/{email\|phone}` | `AuthGuard` | 绑定邮箱或手机号 |
| `POST /api/admin/users/:userId/{suspend\|unsuspend}` | `AdminGuard` | 停用/恢复用户（被停用返回 `AUTH_SUSPENDED` 403） |

## 3. 关键工程取舍与边界坑点

1. **全局守卫默认关闭（Fail-closed）**：`AuthGuard` 默认拦截所有接口，只有显式标注 `@Public()` 的接口（健康检查、登录发码、公开分享 `/api/public/shares/*`、媒体缓存 `/api/media/images/*`）放行，防止新增接口漏加鉴权。
2. **Cookie 鉴权与公开分享隔离**：Web/Native 均使用 `harness_session` Cookie；因此公开 HTML 分享页（`PublicArtifactSharesController`）必须通过 CSP `sandbox` 剥离 `allow-same-origin`，阻断匿名脚本读取同域 Cookie。
3. **开发降级**：`AUTH_MODE=local` 时自动注入 `LOCAL_USER_ID`，无需短信网关即可本地联调。

## 4. 演进链路（来时路）

| 阶段 / 时间 | 之前怎么做 | 遇到什么问题 | 后来改成什么 | 解决了什么 |
| --- | --- | --- | --- | --- |
| **R1 单用户**<br>2026-08 | 固定 `local-user`，无登录态与表隔离 | 无法公网部署或多用户隔离 Session/Memory/用量 | 上线 `UserLoginSession`、`VerificationCode`、阿里云短信与 `AuthGuard`/`AdminGuard` | 支持公网多用户安全隔离与管理员管控 |

## 5. 配置与测试入口

- **环境变量**：`AUTH_MODE`（`local` \| `session`）、阿里云短信相关配置（见 `.env.example`）。
- **单测**：`apps/api/test/unit/auth/`、`apps/web/src/features/auth/auth-messages.test.ts`。
