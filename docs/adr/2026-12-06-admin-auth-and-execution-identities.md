# 管理员认证、同步执行身份与存量凭证切换 ADR

状态：提议（待独立评审，[#947](https://github.com/MangMax/ningbo-specialized-sme-platform/issues/947)，父票 [#942](https://github.com/MangMax/ningbo-specialized-sme-platform/issues/942)）；2026-12-06。

> [!IMPORTANT]
> 本文仅冻结架构契约、主体验证边界、逐入口权限口径与拟建存储清单，**不授权**在独立评审与存储审批通过前实施 `#948`–`#954`、创建数据库表或执行迁移。

关联：
- [逐入口操作矩阵（#947 配套清单）](2026-12-06-admin-auth-operation-matrix.md)
- [平台底座与业务模块边界 ADR](2026-11-17-platform-core-and-business-modules.md)
- [迁移到 PostgreSQL 19 ADR](2026-11-20-postgresql-migration.md)
- [存储与表结构约束](../agents/storage-restraint.md)
- [后台任务接入与通知](../agents/background-jobs.md)
- 父票 [#942](https://github.com/MangMax/ningbo-specialized-sme-platform/issues/942)、子票 `#947`–`#954`、遗留身份与审计追踪 [#127](https://github.com/MangMax/ningbo-specialized-sme-platform/issues/127)（复核规则版本治理仍由 `#127` 独立跟踪）

---

## 1. 背景与现状盘点

基于 `origin/main`（提交 `720832edd77d4d926200a1005ba4e2833efec617`）的只读仓库盘点，当前应用存在 171 个服务端路由/中间件文件（`root` 2、`core` 54、`economic-indicators` 8、`lead-lists` 10、`sme-roster` 97）、78 个 MCP 工具（`core` 18、`sme-roster` 60，0 个 MCP Resource/Prompt）、24 个前端页面、7 类后台任务（含 1 个定时任务 `roster_export_cleanup`）、2 项外部服务凭据（`core.ocrToken`、`sme-roster.miitCookie`）以及 12 张带 `actor`/`review_actor` 列的业务审计表。

当前访问控制存在以下结构性缺口：

1. **无真实登录身份**：现有 `NUXT_API_TOKEN` 与 `NUXT_MCP_TOKEN` 仅是静态环境变量共享口令（能力凭据而非用户身份），无法区分操作人，也不支持逐密钥轮换或会话撤销。
2. **同源放行替代鉴权**：日志（`logAccessAllowed`）、任务中心（`taskCenterBrowserAccess`）、字典/企业详情/线索名单/经济指标/名录 `browser-*` 写入路径通过 `sameOriginBrowserAccess`（校验 `x-*-browser`、`Sec-Fetch-Site`、`Origin`/`Referer`）直接放行，无用户身份验证。
3. **敏感入口裸露**：
   - `/api/settings/credentials`（`GET`/`PATCH`/`DELETE`）及 `POST /api/settings/credentials/:key/reveal` 当前 `security: []`，无需任何鉴权即可读写或明文读取 `core.ocrToken` 与 `sme-roster.miitCookie`。
   - `/api/uploads`（tus 分片上传中间件）仅留有鉴权注释预留位，未校验身份。
   - `/api/task-center/events`（SSE 通知流）、绝大多数业务 `GET` 查询、文件下载（`/api/files/**`）以及 41 个只读 MCP 工具当前完全公开。
4. **任务与定时执行无主体归属**：`business.job` 表没有发起人/执行主体字段，无法区分管理员手动触发与 Nitro 定时任务自动触发；重跑定时任务时也无法区分重试发起人。
5. **与既有 ADR 的显式衔接**：
   - [平台底座与业务模块边界 ADR](2026-11-17-platform-core-and-business-modules.md) §未选择的方案曾写明「提前做多租户、多用户身份与权限：当前 token 是单机防护，另行立项，不在本次调整里预埋」。本批次 `#942` 即该独立立项；同时继续坚持**单机、单库、单租户**，鉴权设施归属 `core` layer，不破坏 `core` 不依赖业务模块的单向依赖规则。

### 适用范围与阶段约束

- **当前仅管理员实际使用**：本批次仅交付管理员认证、管理员非浏览器 API Key、定时任务服务主体与统一授权守卫；**不开放**微信登录、自助注册、多岗位/多级审批流或多租户隔离。
- **第三批才拉取旧数据**：本批次（`#947`–`#954`）不连接旧业务库，不执行真实旧库拉取作业；仅在隔离环境验证同步任务服务主体契约与存量凭证切换演练（`#954`），为第三批拉取旧库数据作业提供现成的可信执行身份。

---

## 2. 四类主体边界

所有服务端入口必须通过 `core` 提供的统一主体解析器解析请求主体，拒绝信任客户端请求体中伪造的操作人字段。四类主体的定义与能力边界严格分离：

| 主体类型 | 内部标识 (`principal`) | 凭据来源 | 允许范围 | 显式禁止 |
|---|---|---|---|---|
| **管理员 (`admin`)** | `{ type: 'admin', id: <auth_user.id>, name, via: 'session' \| 'api_key', keyId? }` | 浏览器：Better Auth 数据库会话 Cookie；非浏览器 REST/MCP：管理员绑定的 Better Auth API Key（按 `rest`/`mcp` scope 授权） | 全部受保护页面、受保护 REST 读写、MCP 握手/目录分页/工具调用/资源读取、文件上传与下载、后台任务提交/取消/重试与产物下载、日志查询/策略/清理、凭据管理 | 未授权 scope 的 API Key 跨面调用（如仅 `rest` scope 调 `/mcp`）；被禁用（`banned=true`）或非 `admin` 角色用户访问管理面 |
| **匿名 (`anonymous`)** | `{ type: 'anonymous' }` | 无有效会话且无有效 API Key（含过期、已撤销、签名无效、已禁用账号） | 仅允许：① `GET /api/health`（最小存活检查）；② Better Auth 公开登录/会话探活端点（`/api/auth/sign-in/email`、`/api/auth/get-session`、`/api/auth/sign-out`、`/api/auth/ok`，且 `disableSignUp: true`）；③ `/login` 页面与静态资源（`/_nuxt/**`、`/favicon.svg`）；④ 登录页受限前端诊断上报（`POST /api/logs/client` 仅 `page='login'` 且同源限流） | **默认全部拒绝（Fail-Closed）**：禁止访问任何业务 REST 读写、文件/tus 上传/下载、任务/SSE/产物、设置/凭据、日志查询/策略/清理、任何 MCP 方法（含 `initialize`、`tools/list` 分页、`tools/call`、`resources/*`）、任何业务页面 |
| **定时服务主体 (`scheduled_service`)** | `{ type: 'service', id: 'scheduler:<jobKind>', via: 'nitro_schedule' }` | 仅由服务端内部 Nitro Task（`server/scheduling/dispatch-task.ts` → `dispatchScheduledJob`）在进程内构造；**无登录账号、无密码、无 Session、无 HTTP/MCP API Key** | 仅限触发在 `AppModule.jobKinds` 中显式声明 `schedule` 的任务种类（当前为 `roster_export_cleanup`，第三批将加入旧库同步任务），且仅使用服务端默认参数与 `clientRequestId = schedule:<iso>` 幂等提交 | **不可登录 UI**；**不可调用任何 REST 或 MCP 接口**；**不可代管理员办理业务**（审核、更正、决定、凭据修改、文件下载）；**不可提交未声明 `schedule` 的临时任务** |
| **历史经办人 (`historical_operator`)** | 业务数据文本（如既有 `actor` / `review_actor` / `NULL`） | 非认证主体，仅存在于历史业务表与导入源数据中 | 仅作为只读历史业务归属展示与检索字段保留 | **禁止创建 Better Auth `auth_user` 记录**；**禁止拥有密码、会话或 API Key**；**禁止将历史空值或文本姓名回填/改写为虚构管理员 ID** |

### 现有业务审计表的操作人格式映射

盘点 `db/postgresql/` 发现现有 12 张审计/修订表的 `actor` 列存在三种形态，为避免破坏既有约束（特别是 `official_evidence_row_actor_ck` 检查约束 `actor::json->>'type' IN ('user', 'agent')`）且不新增多余列，统一由 `core` 的 `formatAuditActor(principal)` 生成：

1. **JSON 约束列**（`business.official_evidence_row_revision.actor`）：
   - 管理员浏览器会话 → `{"type":"user","id":"admin:<userId>"}`
   - 管理员 API Key（REST/MCP） → `{"type":"agent","id":"admin:<userId>:key:<keyId>"}`
2. **拆分的 `actor_type` / `actor_id` 列**（`business.event_correction_audit`）：
   - 管理员浏览器会话 → `actor_type = 'user'`, `actor_id = 'admin:<userId>'`
   - 管理员 API Key → `actor_type = 'agent'`, `actor_id = 'admin:<userId>:key:<keyId>'`
3. **文本 `actor` / `review_actor` 列**（其余 10 张表：`enterprise_alias_audit`、`enterprise_profile_audit`、`file_maintenance_audit`、`lead_list_row.review_actor`、`evidence_correction_audit`、`enterprise_fact_revision`、`file_parse_audit_105`、`difference_reason`、`platform_observation_assignment`、`enterprise_indicator_adoption`）：
   - 管理员浏览器会话 → `admin:<userId>`
   - 管理员 API Key → `admin:<userId>:key:<keyId>`
   - 历史既有记录保持原值或 `NULL`（界面展示为「未记录/未知」），严禁迁移改写。

---

## 3. Better Auth 版本选型与 PostgreSQL 集成

### 3.1 锁定版本与上游兼容性核查

截至 2026-12-06 核查 npm 官方注册表与本仓库 `package.json`（`nuxt: ^4.7.0`, `nitro: 3.0.261103-rc`, `h3: 2.0.8`, `drizzle-orm: ^0.45.4`, `drizzle-kit: ^0.31.11`, `pg: ^8.23.1`, `zod: ^4.6.7`, `@types/node: ^26.6.10`, `vitest: ^5.1.1`）：

| 依赖包 | 目标锁定版本 | 上游 peerDependencies 核查结论 | 用途 |
|---|---|---|---|
| `@nuxtjs/better-auth` | `0.3.19`（`latest`） | 依赖 `h3 ^2.0.8`, `zod ^4.6.7`, `@nuxt/kit ^4.6.2`, `@types/node ^26.0.0`；peer 要求 `better-auth >=1.7.3 <2` | Nuxt 4 模块、服务端 helpers（`serverAuth` / `getUserSession` / `requireUserSession` / `setRequestSession`）、客户端 `useUserSession` 与路由守卫 |
| `better-auth` | `1.7.29`（`latest`） | peer 要求 `pg ^8.0.0`, `drizzle-orm ^0.45.2`, `drizzle-kit >=0.31.4`, `vitest ^5.0.0`，与现锁文件完全兼容 | 核心会话、email+password（scrypt）、`admin()` 插件、CSRF / `trustedOrigins` 校验 |
| `@better-auth/api-key` | `1.7.29` | peer 要求 `better-auth ^1.7.29`（Better Auth 1.5+ 已将 API Key 插件独立为该包，使用 `referenceId`/`configId` 模型） | 管理员绑定的非浏览器 REST/MCP API Key 签发、哈希存储、作用域校验与即时撤销 |

> [!NOTE]
> 本项目**不使用** `@nuxthub/core`，按 `nuxt-better-auth` 官方非 NuxtHub 路径，在 `server/auth.config.ts` 中直接接入现有的 `drizzle-orm` + `pg` PostgreSQL 19 连接池（`usePostgresDirectoryDb()`），并由项目自有的 PostgreSQL DDL（`db/postgresql/`）管理表结构与升级脚本，避免引入平行 ORM 或 SQLite/NuxtHub 依赖。

### 3.2 关键配置决策

- **密钥配置**：使用 `NUXT_BETTER_AUTH_SECRET`（至少 32 字节高熵随机串，优先于 `NUXT_APP_SECRET`）；支持 `BETTER_AUTH_SECRETS` 版本化无损轮换。`secret` 与 `baseURL` 由 `@nuxtjs/better-auth` 按官方约定注入，不在 `defineServerAuth()` 中硬编码。
- **关闭公开注册**：`emailAndPassword: { enabled: true, disableSignUp: true }`，并通过 `databaseHooks.user.create.before` 双重兜底拒绝未授权注册请求。
- **插件集合（最小化）**：仅启用 `admin()`（角色与封禁/会话批量撤销）和 `@better-auth/api-key` 的 `apiKey()`（非浏览器凭证，哈希存储，`enableSessionForAPIKeys: false`，由我们统一的 `resolveAuthPrincipal()` 显式校验 scope 与 `role === 'admin' && !banned`）。**不启用** social/WeChat/organization/passkey/magicLink。
- **会话存储与即时撤销**：
  - 所有会话持久化在 `business.auth_session`，**不开启长时无状态 `cookieCache` 绕过数据库校验**（或仅允许请求级 `getRequestSession(event)` 复用），确保封禁账号、撤销会话、修改密码后**下一次请求立即返回 `401`**。
  - 默认会话有效期 7 天、滑动续期 24 小时，Cookie 属性 `HttpOnly`、`SameSite=Lax`、`Path=/`，HTTPS/生产环境强制 `Secure`。
- **来源与 CSRF 防护**：
  - Better Auth 自身 `/api/auth/**` 启用内置 `trustedOrigins`（来自 `NUXT_PUBLIC_SITE_URL` + 可选 `NUXT_AUTH_TRUSTED_ORIGINS` 白名单）与 `Origin`/`Referer` 检查。
  - 所有业务/平台状态变更请求（`POST`/`PUT`/`PATCH`/`DELETE`，含 `/api/uploads` tus）：
    - 当凭证来源为**浏览器会话 Cookie** 时，必须通过统一同源 CSRF 校验（`Sec-Fetch-Site` 若存在必须为 `same-origin`，且 `Origin` 必须精确匹配服务端预期 origin 或 `trustedOrigins` 白名单；缺失或不匹配返回 `403`）。
    - 当凭证来源为 **Bearer API Key**（不依赖 Cookie）时，允许非浏览器调用跳过浏览器 `Origin` 校验。

---

## 4. 受控初始化、凭据管理与恢复路径

1. **首位管理员初始化（无公开注册页）**：
   - 通过独立服务端运维命令 `scripts/admin-auth.mjs bootstrap`（在持有 PostgreSQL 连接的受控终端执行，由 `#948` 实现）创建首位 `role='admin'` 账号。
   - 密码仅接受交互式隐藏输入（TTY）或一次性文件描述符/环境变量读取后立即清除，使用 Better Auth 内置 scrypt 哈希写入 `business.auth_account`；**严禁**写入 Git、`.env.example`、日志或 stdout。
   - 若 `business.auth_user` 中已存在 `role='admin'` 记录，`bootstrap` 幂等拒绝重复初始化，防止误覆盖。
2. **密码重置与紧急恢复**：
   - `scripts/admin-auth.mjs reset-password --email <email>`：校验目标用户存在且为 `admin`，更新 `business.auth_account.password` 哈希，并**在同一事务中删除该用户在 `business.auth_session` 的全部会话**（强制踢下线）。
   - `scripts/admin-auth.mjs revoke-sessions --email <email>` / `revoke-api-key --id <id>`：提供离线/运维侧即时吊销开关，用于凭据泄露应急响应。
   - 上述 CLI 动作均向 `runtime_logs.log_events` 写入 `source='auth'` 的脱敏审计日志（只记操作类型、目标 `userId`/`keyId` 与结果，绝不记明文密码或密钥）。
3. **非浏览器 API Key 生命周期**：
   - 仅已登录管理员可通过受保护管理入口或运维 CLI 创建、查看列表（仅展示前缀 `start`、名称、scope、过期时间与最后使用时间，明文仅创建时展示一次）及撤销 API Key。
   - API Key 显式声明 `scopes`：`['rest']`、`['mcp']` 或 `['rest', 'mcp']`，避免单把密钥权限无界扩散；支持设置过期时间并支持逐把撤销/轮换。

---

## 5. 各入口统一授权与交互契约

### 5.1 SSR / SPA 页面与登录流（`#949`）

- **现状核查**：当前 `nuxt.config.ts` 第 32 行配置 `ssr: false`（纯 SPA 模式）。
- **匿名保护（兼顾当前 SPA 与未来按需 SSR）**：
  - 在当前 `ssr: false` 下，首屏 HTML 不含任何业务数据；全局客户端路由中间件在挂载业务页面前通过 `useUserSession()` 校验管理员会话，未登录或非 `admin` 立即跳转 `/login?redirect=<encoded-local-path>`，不发起任何受保护业务 API 请求。
  - 若后续对任意页面开启 SSR，配合 `@nuxtjs/better-auth` 的 `routeRules`（`'/**': { auth: { only: 'user', user: { role: 'admin' }, redirectTo: '/login' } }`，`/login` 设为 `only: 'guest'`）与 `useAuthAsyncData()`，未登录直接服务端 `302` 跳转 `/login`，确保敏感数据绝不随匿名 SSR HTML/Payload 输出。
- **返回地址安全**：`redirect` 查询参数必须经 `sanitizeLocalRedirect(raw)` 严格校验——仅允许单斜杠站内路径（以 `/` 开头、非 `//`、不含反斜杠、非 `/login`、非 `/api/*`），非法值一律回退 `/`。
- **登录页与会话失效体验**：
  - `/login` 复现仓库 `DESIGN.md` 视觉规范，独立于主业务侧栏壳层，桌面端与 390px 移动端均可正常完成登录、错误凭证提示与重试。
  - 任意业务请求返回 `401` 时，全局拦截器清理敏感 Pinia/Colada 缓存、提示会话已失效，并保留当前应用内路径跳转 `/login?redirect=<currentFullPath>`；退出登录调用 Better Auth `signOut()` 后返回 `/login`，刷新或后退无法再看到敏感数据。

### 5.2 REST 接口统一授权（`#950`）

- **单一守卫**：在 `layers/core/server/utils/auth-principal.ts` 提供 `requireAdminPrincipal(event, { surface: 'rest' })`，接受：
  1. 有效管理员 Better Auth 会话 Cookie（写方法强制通过同源 CSRF 校验）；
  2. 有效且包含 `rest` scope 的管理员 API Key（`Authorization: Bearer <key>` 或 `X-API-Key: <key>`）。
- **全面收敛**：
  - **移除**所有 `sameOriginBrowserAccess` / `x-*-browser` 匿名放行后门（日志、任务中心、字典、企业详情、线索名单、经济指标、`sme-roster` 的 `browser-*` 路径统一走管理员会话或 API Key）。
  - **收口裸露接口**：`/api/settings/credentials/**`（含 `reveal`）、`/api/uploads`（tus 中间件）、`/api/files/**`、`/api/task-center/events`（SSE）以及全部业务 `GET`/写接口均接入 `requireAdminPrincipal`。
  - **操作人不可伪造**：所有写入路由从 `event.context.authPrincipal` 派生操作人；请求体中的 `actor` 字段不再作为可信身份来源（忽略或校验必须缺失/由服务端覆写）。
  - **唯一公开业务外接口**：`GET /api/health` 保持匿名可访问以支持容器/探针存活检查，但 `#950` 收窄其匿名响应为 `{ ok: true, status: 'ok' }`（不再向匿名方暴露 `recordCount` 等业务规模统计）。
  - **OpenAPI 生产隐藏**：保持 `openapi-prod-guard.ts` 在生产构建返回 `404`，且 `specLeaksToken` 断言扩展覆盖新认证头与密钥占位。

### 5.3 MCP 协议与目录/工具/资源授权（`#951`）

- **统一入口**：改造 `server/roster-mcp-http.ts` 与 `server/mcp/index.ts`，对 `/mcp` 全部 HTTP 方法与 JSON-RPC 方法执行 `requireAdminPrincipal(event, { surface: 'mcp' })`（仅接受包含 `mcp` scope 的有效管理员 API Key 或已登录管理员会话；非浏览器代理默认使用 `mcp` scope API Key）。
- **全方法覆盖（Fail-Closed）**：
  - **握手（`initialize`、`notifications/initialized`）**：未认证/已撤销直接返回 HTTP `401`（`WWW-Authenticate: Bearer realm="mcp"`, `Cache-Control: no-store`）。
  - **工具目录与全部分页（`tools/list` 含任意 `cursor`）**：每一页请求均重新验证当前主体与权限；凭据撤销后即使持有此前获取的 `cursor`，下一页立即返回 `401`。
  - **工具调用（`tools/call`，含单条与 JSON-RPC 批量请求）**：除传输层鉴权外，在 `defineApplicationMcpTool` 执行前**再次复核**当前主体权限与工具动作许可（复查 REST 等价动作策略），防止仅知工具名绕过目录过滤；执行上下文注入可信 `authPrincipal`，客户端参数中的 `actor` 无法冒充他人。
  - **受保护资源与提示（`resources/list`、`resources/templates/list`、`resources/read`、`prompts/list`、`prompts/get`）**：当前仓库虽为 0 个注册资源，但守卫必须覆盖全部资源与提示方法；`resources/read` 在实际读取时按 URI 对应的业务权限再次复核，仅知资源 URI 不能取得额外权限。
- **REST/MCP 权限一致**：同一管理员对同一业务资源通过 REST 与 MCP 调用（例如 `GET /api/logs` vs `list_runtime_logs`、`PUT /api/files/:id/ocr-pages/:page` vs `save_ocr_result`）复用同一份服务端授权判定函数，结论完全一致。

### 5.4 后台任务、定时任务与产物下载（`#952`）

- **手动提交与重试**：
  - 经 `POST /api/jobs`、业务导出提交路由（`POST /api/lead-lists/exports`、`POST /api/roster/exports/current/*`、`POST /api/platform/batches`）或 `POST /api/task-center/:id/retry` 提交任务时，写入 `initiated_by_type = 'admin'`、`initiated_by_id = principal.id`、`initiated_via = principal.via`；重试任务同时记录 `retry_of_job_id`。
- **定时调度**：
  - `server/scheduling/dispatch-task.ts` → `dispatchScheduledJob()` 仅允许对 `AppModule.jobKinds` 中显式声明 `schedule` 的任务种类提交，写入 `initiated_by_type = 'service'`、`initiated_by_id = 'scheduler:' + kind`、`initiated_via = 'nitro_schedule'`。
  - 定时服务主体**不可**经由任何 HTTP/MCP 路径构造，也**不可**触发非计划任务或代管理员执行审批/业务修改。
- **进度查询、SSE 与产物下载**：
  - `GET /api/jobs`、`GET /api/jobs/:id`、`GET /api/task-center`、`GET /api/task-center/:id`、`GET /api/task-center/events`（SSE）、`GET /api/scheduled-tasks` 全部要求有效管理员主体；SSE 连接建立时校验，撤销后重连或补读快照立即被拒。
  - `GET /api/job-artifacts/:id`、`GET /api/lead-lists/exports/:jobId/download`、`GET /api/lead-lists/versions/:id/sources/:sourceId/download`、`GET /api/files/:id`、`GET /api/files/:path*`、`GET /api/export`、`GET /api/roster/export`、`GET /api/economic-indicators/panorama-export` 全部按当前请求的实时管理员权限校验，**已撤权用户不能凭旧任务号或旧下载链接获取产物**，且响应强制 `Cache-Control: private, no-store`。

### 5.5 日志权限与审计主体归属（`#953`）

- **统一入口**：HTTP（`GET /api/logs`、`GET /api/logs/:id`、`GET /api/logs/policy`、`PATCH /api/logs/policy`、`POST /api/logs/clear`）与 MCP（`list_runtime_logs`、`get_runtime_log`、`get_runtime_log_policy`、`set_runtime_log_policy`、`clear_runtime_logs`）共同复用 `dispatchLogAction(service, action, input, principal)`，以服务端可信 `principal` 替代当前的布尔值 `authorized`。
- **登录前诊断入口边界（`POST /api/logs/client`）**：
  - 已登录管理员：允许上报已登记业务页面的受控分类错误（同既有白名单枚举与 4096 字节上限），记录 `actor: { type: 'admin', id }`。
  - 匿名登录前访客：**仅允许** `page === 'login'` 且 `kind IN ('vue_error', 'interaction_failure', 'unhandled_rejection')`、同源 `Origin` 校验通过、受进程级/连接级限流约束（原 120/min 与 30/min 预算）的最小诊断信号，记录 `actor: { type: 'anonymous' }`；其他任何 `page` 或非同源匿名请求一律返回 `401`。
- **审计归属与脱敏**：
  - `runtime_logs.log_events` 的 `detail` JSON 中为新事件记录 `actor: { type, id?, via? }`，并关联 `requestId` / `taskId`；历史缺操作人日志保持未知，不回填。
  - 认证、凭据、日志清理、策略变更、API Key 签发/撤销、登录成功/失败等敏感动作写入 `source = 'auth'` / `source = 'log'` 审计事件；严禁将口令、Cookie、Session Token、API Key 明文、`Authorization` 头或个人敏感信息写入日志。

---

## 6. 存量凭证切换、撤销与回退方案（`#954` 演练依据）

为平稳替换现有静态 `NUXT_API_TOKEN` 与 `NUXT_MCP_TOKEN`，同时遵守 [平台底座 ADR](2026-11-17-platform-core-and-business-modules.md) 与 [存储约束](../agents/storage-restraint.md)（不保留永久双轨）：

1. **阶段 1 — 受控过渡窗口（默认关闭，仅切换演练/割接期显式开启）**：
   - 引入显式环境变量开关 `NUXT_AUTH_LEGACY_TOKEN_FALLBACK=1`（**默认 `0` / 关闭**）。
   - 开启时，仅当请求未携带 Better Auth Session / API Key 且携带匹配的旧 `NUXT_API_TOKEN`（REST）或 `NUXT_MCP_TOKEN`（MCP）时临时放行，主体标记为 `{ type: 'admin', id: 'legacy-env-token', via: 'legacy_token' }`，同时强制写入 `warn` 级别日志 `auth.legacy_token.used` 供追踪存量调用方。
   - 即使开启该过渡开关，也**不恢复**已移除的 `sameOriginBrowserAccess` 匿名放行或匿名读接口。
2. **阶段 2 — 新密钥换发与调用方迁移**：
   - 在隔离/目标库完成首位管理员 `bootstrap`；为各自动化脚本与 MCP 客户端签发带最小 `scope`（`rest` 或 `mcp`）的 Better Auth API Key，逐一替换旧 token 并验证 `auth.legacy_token.used` 归零。
3. **阶段 3 — 严格切换与清理**：
   - 关闭 `NUXT_AUTH_LEGACY_TOKEN_FALLBACK`（置 `0` 或移除），从部署 `.env` 中清空 `NUXT_API_TOKEN` 与 `NUXT_MCP_TOKEN` 并重启服务；旧共享凭证立即返回 `401`。
   - `#954` 隔离演练通过且正式割接完成后，在收尾提交中删除 `NUXT_AUTH_LEGACY_TOKEN_FALLBACK` 过渡分支。
4. **即时撤销**：
   - 撤销单个 API Key（删除或设 `enabled=false`）或撤销指定/全部管理员会话（删除 `business.auth_session` 行）后，因服务端直查数据库，下一次 REST/MCP/下载/SSE 请求立即返回 `401`。
5. **可复现回退**：
   - **配置级回退（割接窗口内）**：若某非浏览器自动化调用方尚未完成新 API Key 替换，临时恢复 `NUXT_AUTH_LEGACY_TOKEN_FALLBACK=1` 与原 `NUXT_API_TOKEN`/`NUXT_MCP_TOKEN` 并重启，即可恢复该调用方且不丢失任何新产生的数据。
   - **版本级回退（整批回退）**：由于新增的 5 张 `business.auth_*` 表为纯增量且 `business.job` 新增 4 列均可为空，将应用镜像/代码回退到批次二之前版本（`720832ed`）并恢复旧环境变量即可直接运行；如需连同数据库回到迁移前精确状态，按 [PostgreSQL 19 ADR](2026-11-20-postgresql-migration.md) 使用迁移前 `pg_dump -Fc` 备份恢复。

---

## 7. 拟建表结构、列变更、约束与迁移成本（存储审批清单）

严格依据 [存储与表结构约束](../agents/storage-restraint.md)：**以下 5 张新表必须获得用户明确同意后，方可在 `#948` 编写与执行迁移**；所有表名均使用业务术语，无 Issue 编号后缀，无 `legacy_*`/`witness_*` 过渡表。

### 7.1 拟新增表（5 张，归属 `core`、`business` schema — **需用户明确批准**）

| 序号 | 表名 | 业务用途 | 核心列与约束 | 实际读写 UI / API 路径 |
|---|---|---|---|---|
| 1 | `business.auth_user` | 管理员账号主体（Better Auth `user` + `admin` 插件） | `id text PK`, `name text NOT NULL`, `email text NOT NULL UNIQUE`, `email_verified boolean NOT NULL DEFAULT false`, `image text`, `role text NOT NULL DEFAULT 'user' CHECK (role IN ('admin','user'))`, `banned boolean NOT NULL DEFAULT false`, `ban_reason text`, `ban_expires timestamptz`, `created_at timestamptz NOT NULL`, `updated_at timestamptz NOT NULL` | `/api/auth/sign-in/email`, `/api/auth/get-session`, `/api/auth/admin/**`, `/login`, 运维 CLI `scripts/admin-auth.mjs`, 服务端 `requireAdminPrincipal()` |
| 2 | `business.auth_session` | 管理员浏览器会话与即时撤销（Better Auth `session`） | `id text PK`, `token text NOT NULL UNIQUE`, `user_id text NOT NULL REFERENCES business.auth_user(id) ON DELETE CASCADE`, `expires_at timestamptz NOT NULL`, `ip_address text`, `user_agent text`, `impersonated_by text`, `created_at timestamptz NOT NULL`, `updated_at timestamptz NOT NULL`；索引：`auth_session_user_id_idx (user_id)` | `/api/auth/sign-in/email`, `/api/auth/sign-out`, `/api/auth/get-session`, `/api/auth/revoke-session`, `/api/auth/revoke-sessions`, 运维 CLI, 服务端 `requireAdminPrincipal()` |
| 3 | `business.auth_account` | 认证凭据记录，保存 scrypt 密码哈希（Better Auth `account`） | `id text PK`, `account_id text NOT NULL`, `provider_id text NOT NULL`, `user_id text NOT NULL REFERENCES business.auth_user(id) ON DELETE CASCADE`, `password text`, `access_token text`, `refresh_token text`, `id_token text`, `access_token_expires_at timestamptz`, `refresh_token_expires_at timestamptz`, `scope text`, `created_at timestamptz NOT NULL`, `updated_at timestamptz NOT NULL`；索引：`auth_account_user_id_idx (user_id)`，唯一约束 `(provider_id, account_id)` | `/api/auth/sign-in/email`, `/api/auth/change-password`, 运维 CLI `scripts/admin-auth.mjs`（`bootstrap` / `reset-password`） |
| 4 | `business.auth_verification` | Better Auth 核心校验令牌表（有界过期） | `id text PK`, `identifier text NOT NULL`, `value text NOT NULL`, `expires_at timestamptz NOT NULL`, `created_at timestamptz`, `updated_at timestamptz`；索引：`auth_verification_identifier_idx (identifier)` | `/api/auth/**`（Better Auth 内部校验流程） |
| 5 | `business.auth_api_key` | 管理员绑定的非浏览器 REST/MCP API Key（`@better-auth/api-key` `1.7.29`） | `id text PK`, `name text`, `start text`, `prefix text`, `key text NOT NULL`（哈希存储，无明文）, `reference_id text NOT NULL REFERENCES business.auth_user(id) ON DELETE CASCADE`, `config_id text NOT NULL DEFAULT 'default'`, `enabled boolean NOT NULL DEFAULT true`, `expires_at timestamptz`, `permissions text`（JSON scope：`rest`/`mcp`）, `metadata text`, `last_request timestamptz`, `created_at timestamptz NOT NULL`, `updated_at timestamptz NOT NULL`（含插件标准限流列）；索引：`auth_api_key_ref_idx (reference_id)`, `auth_api_key_key_idx (key)` | `/api/auth/api-key/**`、`/settings`（管理员密钥管理区域）、运维 CLI `scripts/admin-auth.mjs`、REST/MCP 统一守卫 `requireAdminPrincipal()` |

### 7.2 拟修改现有表（1 张，新增 4 列 ≤ 5 列 — 随批一并提请确认）

| 表名 | 拟新增列（共 4 列，未超 5 列阈值） | 约束与历史兼容 | 实际读写 UI / API 路径 |
|---|---|---|---|
| `business.job` | `initiated_by_type text`<br>`initiated_by_id text`<br>`initiated_via text`<br>`retry_of_job_id text` | `CHECK (initiated_by_type IS NULL OR initiated_by_type IN ('admin','service','unknown'))`；`CHECK (initiated_via IS NULL OR initiated_via IN ('session','api_key','nitro_schedule','legacy_token','unknown'))`；`retry_of_job_id REFERENCES business.job(id) ON DELETE SET NULL`。历史行全为 `NULL`（读为未知），**不回填** | 写：`POST /api/jobs`、`POST /api/task-center/:id/retry`、`POST /api/lead-lists/exports`、`POST /api/roster/exports/current/*`、`POST /api/platform/batches`、`dispatchScheduledJob()`；读：`GET /api/jobs`、`GET /api/jobs/:id`、`GET /api/task-center`、`GET /api/task-center/:id`、`GET /api/scheduled-tasks`、`/tasks`、`/scheduled-tasks` |

### 7.3 明确不改表 / 不增索引清单

- **`runtime_logs.log_events`**：**0 新表、0 新列、0 新索引**。该表已有 5 个索引（达到 [存储约束](../agents/storage-restraint.md) 上限），新事件主体直接写入既有 `detail` JSON 的 `actor` 字段。
- **既有 12 张业务审计表**：**0 新表、0 新列**，直接复用已有 `actor` / `actor_type` + `actor_id` / `review_actor` 列并保持历史记录不可变。
- **`scripts/shared-schema-table-owners.json`**：在 `#948` 落地迁移时将 5 张 `auth_*` 表登记到 `core` 名下，确保 `pnpm verify:module-boundaries` 通过。

### 7.4 迁移成本、风险与验收要求

- **迁移成本**：极低（纯增量建表 + `ALTER TABLE business.job ADD COLUMN` 4 个可空列，PostgreSQL 19 元数据级即时完成，不锁表重写历史数据，预计毫秒级）。
- **备份与体积验收**：`#948` / `#952` 执行数据库升级前须先执行 `pg_dump -Fc` 备份并记录 SHA-256；验收报告按 [存储约束](../agents/storage-restraint.md) 附 `pg_database_size` 实测值与按总占用排列的 10 张最大表。

---

## 8. 后续子票实施切分（`#948`–`#954`）

在 `#947` 完成独立评审且用户批准第 7 节存储清单后，后续子票严格按本 ADR 与[逐入口操作矩阵](2026-12-06-admin-auth-operation-matrix.md)分步实施：

- **`#948`**：安装 `@nuxtjs/better-auth@0.3.19`、`better-auth@1.7.29`、`@better-auth/api-key@1.7.29`；应用获准的 5 张 `business.auth_*` 表迁移；实现 `server/auth.config.ts`、`layers/core/server/utils/auth-principal.ts` 与 `scripts/admin-auth.mjs` 初始化/重置/撤销 CLI；隔离库验证会话/封禁/撤销/历史经办人隔离。
- **`#949`**：接入 `app/auth.config.ts`、`/login` 页面、全局路由守卫与 `sanitizeLocalRedirect`、会话失效提示与登出流程；桌面与 390px 验证深链接、刷新、错误凭证与返回原页。
- **`#950`**：将矩阵中全部受保护 REST 路由（含 `/api/settings/credentials/**`、`/api/uploads` 及业务读写）收敛到 `requireAdminPrincipal` + 会话写 CSRF 来源校验；移除 `sameOriginBrowserAccess` 匿名放行；收窄 `GET /api/health`；验证提交体伪造 `actor` 无效。
- **`#951`**：改造 `server/roster-mcp-http.ts` 与 `defineApplicationMcpTool`，对 MCP 握手、`tools/list` 全部分页、`tools/call`、`resources/*`、`prompts/*` 执行统一主体鉴权与执行期复核；验证 REST/MCP 同动作结论一致与撤销即拒。
- **`#952`**：执行 `business.job` 4 列迁移，绑定手动管理员与定时服务主体 `scheduler:<jobKind>` 及 `retry_of_job_id`；保护任务查询、SSE 与全部产物/文件下载；验证已撤权不能凭旧任务号/链接下载且服务主体不能代管理员办理。
- **`#953`**：改造 `dispatchLogAction` 接入可信主体，收口 `POST /api/logs/client` 登录前白名单范围，完善 `source='auth'` 审计与脱敏检查；验证 HTTP/MCP 日志权限一致且无口令/Cookie/令牌明文落库。
- **`#954`**：在隔离环境完成启用、API Key 换发、旧 `NUXT_API_TOKEN`/`NUXT_MCP_TOKEN` 切换失效、撤销与回退全链路演练，逐一核对本 ADR 配套矩阵覆盖范围，作为第三批拉取旧库数据前的准入门禁。
