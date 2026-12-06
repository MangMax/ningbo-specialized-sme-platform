# 管理员认证、同步执行身份与存量凭证切换 ADR

状态：修订待复审与存储审批（[#947](https://github.com/MangMax/ningbo-specialized-sme-platform/issues/947)，父票 [#942](https://github.com/MangMax/ningbo-specialized-sme-platform/issues/942)，基于独立评审意见修订）；2026-12-06。

> [!IMPORTANT]
> 本文仅冻结架构契约、主体验证边界、动作级权限模型、逐入口权限口径与拟建存储清单，**不授权**在复审与第 7 节存储清单获用户明确批准前实施 `#948`–`#954`、创建数据库表或执行迁移。

关联：
- [逐入口操作矩阵（#947 配套清单）](2026-12-06-admin-auth-operation-matrix.md)
- [平台底座与业务模块边界 ADR](2026-11-17-platform-core-and-business-modules.md)
- [迁移到 PostgreSQL 19 ADR](2026-11-20-postgresql-migration.md)
- [存储与表结构约束](../agents/storage-restraint.md)
- [后台任务接入与通知](../agents/background-jobs.md)
- 父票 [#942](https://github.com/MangMax/ningbo-specialized-sme-platform/issues/942)、子票 `#947`–`#954`、遗留身份与审计追踪 [#127](https://github.com/MangMax/ningbo-specialized-sme-platform/issues/127)（复核规则版本治理仍由 `#127` 独立跟踪）

---

## 1. 背景、盘点基线与阶段边界

基于 `origin/main`（`720832edd77d4d926200a1005ba4e2833efec617`）的只读源码核查：
- **服务端 HTTP 入口**：共 **171** 项，含 169 个路由方法/路径（`root` 2、`core` 52、`economic-indicators` 8、`lead-lists` 10、`sme-roster` 97）与 2 个全局中间件（`openapi-prod-guard`、`tus`）。
- **MCP 入口**：**78** 个已注册工具（`core` 18、`sme-roster` 60），当前 0 个已注册 Resource / Prompt；其中 `get_roster_evidence` 与 `get_official_event` 在默认视图与 `official=latest|history` 参数分支上现状权限不同（前者公开、后者需旧 MCP token）。
- **前端页面**：**24** 个现有 Vue 页面（根目录 2、`layers/` 下 22）；当前 `nuxt.config.ts` 配置 `ssr: false`（SPA 模式）。
- **后台与定时任务**：**7** 类后台任务（含 1 个定时任务 `roster_export_cleanup`，其余 6 类为手动/业务提交；其中仅 `platform-query-batch` 实现了 `taskCenter.retry`，`roster_export_cleanup` 未实现 `taskCenter.retry`）。
- **外部凭据与业务审计**：2 项外部服务凭据（`core.ocrToken`、`sme-roster.miitCookie`）；**13** 张承载业务操作人审计的表（12 张带独立 `actor`/`actor_type+actor_id`/`review_actor` 列 + 1 张 `business.title_cycle_disposition_revision` 将 `actor` 嵌入 `audit` JSON 列）。

### 核心缺口与既有 ADR 衔接

1. 静态共享口令（`NUXT_API_TOKEN`、`NUXT_MCP_TOKEN`）无个人归属、不可逐把轮换或细粒度限权；`sameOriginBrowserAccess` 等同源放行替代了真实认证。
2. `/api/settings/credentials/**`（含 `reveal`）、`/api/uploads`（tus）、`/api/task-center/events`（SSE）、`/api/files/**`、`/api/pdf-pages` 与绝大多数业务只读 REST/MCP 入口当前裸露或仅按同源放行。
3. 与 [平台底座 ADR](2026-11-17-platform-core-and-business-modules.md) 衔接：本批 `#942` 是该 ADR 预留的独立认证立项，继续坚持**单机、单库、单租户、仅管理员日常使用**；鉴权基础设施归属 `core` layer，不破坏 `core` 不依赖业务模块的单向规则；存量凭证替换严格遵循「**一次切换，不留兼容层**」（`2026-11-17-platform-core-and-business-modules.md:70-74`）。
4. **第三批边界**：本批次（`#947`–`#954`）不连接旧业务库，不执行真实旧库拉取；仅在隔离环境完成认证、权限、定时执行主体与存量凭证切换演练（`#954`）。

---

## 2. 四类主体边界与业务审计兼容契约

所有服务端入口必须通过 `core` 提供的统一主体解析器解析请求主体，拒绝信任客户端请求体中伪造的操作人字段。四类主体的定义与能力边界严格分离（**不引入第五类过渡主体**）：

| 主体类型 | 内部标识 (`principal`) | 凭据来源 | 允许范围 | 显式禁止 |
|---|---|---|---|---|
| **管理员 (`admin`)** | `{ type: 'admin', id: <auth_user.id>, name, via: 'session' \| 'api_key', keyId?, permissions }` | 浏览器：Better Auth 数据库会话 Cookie；非浏览器 REST/MCP：管理员绑定的 Better Auth API Key（`permissions` 按传输面 + 动作集授权） | **浏览器会话**：全部受保护页面、受保护业务/文件/任务/日志 REST、密钥管理与外部凭据明文展示/修改；**API Key**：仅限密钥 `permissions` 显式授予的传输面（`rest`/`mcp`）与最小动作集（见 §4.2） | 越面或越权调用（返回 `403`，不降级为 `401`）；未获授高敏动作（密钥管理、凭据明文展示/修改、默认未授的日志清理/策略修改）的 API Key 访问对应入口；`banned=true` 或 `role !== 'admin'` 账号访问任何管理面 |
| **匿名 (`anonymous`)** | `{ type: 'anonymous' }` | 无有效会话且无有效 API Key | 仅允许：① `GET /api/health`（最小存活响应）；② 白名单 Better Auth 端点（`/api/auth/sign-in/email`、`/api/auth/get-session`、`/api/auth/sign-out`、`/api/auth/ok`）；③ `/login` 与框架公开静态资产；④ `POST /api/logs/client` 同源限流且批次内**全部条目**均为 `page='login'` 的最小诊断信号 | **默认全拒（Fail-Closed）**：禁止任何业务 REST 读写、文件/PDF 页图/tus 上传与下载、任务/SSE/产物、凭据与设置、日志检索/策略/清理、任何 MCP 方法（含 `initialize`、`tools/list`、`tools/call`、`resources/*`、`prompts/*`）及任何业务页面 |
| **定时服务主体 (`scheduled_service`)** | `{ type: 'service', id: 'scheduler:<jobKind>', via: 'nitro_schedule' }` | 仅由进程内 Nitro Task（`server/scheduling/dispatch-task.ts` → `dispatchScheduledJob`）构造；**无登录账号、无密码、无 Session、无 API Key** | 仅限提交并执行在 `AppModule.jobKinds` 中显式声明 `schedule` 的任务种类（当前为 `roster_export_cleanup`，第三批新增旧库同步任务），使用服务端默认参数与专属 `schedule:<iso>` 去重命名空间 | **不可登录 UI**；**不可调用任何 HTTP REST 或 MCP 接口**；**不可代管理员办理业务**（审核、更正、决定、凭据修改、文件下载）；**不可提交未声明 `schedule` 的任务** |
| **历史经办人 (`historical_operator`)** | 既有业务数据中的原值或 `NULL` | 非认证主体，仅存在于历史业务表与导入源数据中 | 仅作为只读历史业务归属展示与检索字段保留；界面与本次认证操作人分列展示 | **禁止创建 `business.auth_user` 账号**；**禁止拥有密码、会话或 API Key**；**禁止将历史空值、文本姓名或同名管理员回填/关联到登录账号** |

### 2.1 既有 13 张业务审计表的操作人编码兼容契约

逐文件核查现有 PostgreSQL 读写契约发现，13 张业务审计/修订表存在**四类**既有存储与回读格式（多数表由读者直接执行 `JSON.parse(row.actor)` 或 `::json` 投影，**不可**统一改写为裸文本）。服务端必须在**构造预检（preflight）、计算 `planHash` / `requestHash` 与提交执行之前**，由入口适配层从 `authPrincipal` 派生同一标准操作人并覆写/注入命令对象，确保预检与提交哈希一致、同主体幂等重试成功、跨主体复用意图触发 `409 idempotency_conflict`：

- 结构化对象格式（`formatStructuredAuditActor(principal)`）：
  - 管理员浏览器会话 → `{ type: 'user', id: 'admin:<userId>' }`
  - 管理员 API Key → `{ type: 'agent', id: 'admin:<userId>:key:<keyId>' }`
- 文本格式（`formatTextAuditActor(principal)`）：
  - 管理员浏览器会话 → `'admin:<userId>'`
  - 管理员 API Key → `'admin:<userId>:key:<keyId>'`

| 编码组 | 表名与列 | 既有读写源码依据 | 写入编码 | 历史记录回读与展示 |
|---|---|---|---|---|
| **A. JSON 文本列（8 张）** | `business.official_evidence_row_revision.actor`<br>`business.enterprise_profile_audit.actor`<br>`business.enterprise_fact_revision.actor`<br>`business.difference_reason.actor`<br>`business.lead_list_row.review_actor`<br>`business.evidence_correction_audit.actor`<br>`business.file_parse_audit_105.actor`<br>`business.platform_observation_assignment.actor` | `db/postgresql/roster-schema.sql:102-105`（CHECK `actor::json->>'type' IN ('user','agent')`）；`enterprise-directory-postgres-write.ts:250` & `enterprise-profile-postgres.ts:23`（`JSON.parse(row.actor)`）；`enterprise-facts-postgres.ts:18,55`；`decision-lifecycle/postgres-writes.ts:142` & `postgres-reads.ts:14,38`（`::json`）；`postgres-supplement.ts:93`；`roster-evidence-correction-postgres.ts:26` & `official-evidence-read-postgres.ts:67`；`parse-maintenance-postgres.ts:174,207`；`platform/postgres-observation-write.ts:145`（迁移首版允许 `NULL`） | `JSON.stringify(formatStructuredAuditActor(principal))` | 保留原 JSON 或 `NULL`（`platform_observation_assignment` 迁移首版）；既有 `JSON.parse` / `::json` 读者零破坏；`planHash` / `requestHash` 在注入同一对象后计算 |
| **B. 嵌入 `audit` JSON 列（1 张）** | `business.title_cycle_disposition_revision.audit`（内含 `audit.actor`） | `title-cycle-disposition-model.ts:110`（`const audit = { actor: request.actor, ... }`） | 在 `request.actor` 注入 `formatStructuredAuditActor(principal)`，再按既有契约序列化 `audit` | 保留历史 `audit` JSON 原值；预检与提交使用同一注入后的 `request.actor` 计算哈希 |
| **C. 拆分双列（1 张）** | `business.event_correction_audit`（`actor_type`, `actor_id`） | `db/postgresql/roster-schema.sql:122-123` | `actor_type = 'user' \| 'agent'`，`actor_id = 'admin:<userId>' \| 'admin:<userId>:key:<keyId>'` | 保留历史行不变，不建立与 `auth_user` 的外键或姓名关联 |
| **D. 纯文本列（3 张）** | `business.enterprise_alias_audit.actor`<br>`business.file_maintenance_audit.actor`<br>`business.enterprise_indicator_adoption.actor` | `alias-maintenance-postgres.ts:66,128,155`；`file-maintenance-contract.ts:5` & `file-maintenance-postgres.ts:111` & `file-maintenance-shared.ts:39` & `file-physical-receipt.ts:7`；`indicator-input.ts:20` & `indicator-store.ts:36` | `formatTextAuditActor(principal)`（纯文本字符串） | 保留历史文本与 `NULL`（`file_maintenance_audit`）；前端将历史经办人姓名展示为历史文本，绝不与同名管理员账号自动绑定 |

> **实施验收（`#950` / `#951`）**：对 A/B/C/D 四组每组至少抽样 1 条完整链路，验证：① 历史旧记录回读不报 `JSON.parse` 错且原值未变；② 新写入经既有读者返回约定格式；③ 客户端提交体中伪造 `actor` 被覆写或拒绝；④ `preflight` → `commit` 的 `planHash` 一致；⑤ 同主体同 `idempotencyKey` 重试返回原回执、不同 `keyId` 复用同一 `idempotencyKey` 返回 `409`。

---

## 3. Better Auth 选型、连接隔离与 PostgreSQL 集成

### 3.1 锁定版本与发行核查

截至 2026-12-06 对 npm 官方精确版本元数据、tarball SHA-512（与 `dist.integrity` 一致）及本仓库锁文件（`pnpm 12.23.0` 离线 `--lockfile-only --ignore-scripts` 解析验证）核查结论如下（`nuxt: ^4.7.0`, `h3: 2.0.8`, `drizzle-orm: ^0.45.4`, `drizzle-kit: ^0.31.11`, `pg: ^8.23.1`, `zod: ^4.6.7`, `vitest: ^5.1.1`）：

| 依赖包 | 锁定版本 | 上游 peerDependencies 核查结论 | 用途 |
|---|---|---|---|
| `@nuxtjs/better-auth` | `0.3.19` | 必需 peer：`better-auth >=1.7.3 <2`；`@better-auth/cli`、`@nuxthub/core`、`@nuxt/test-utils` 均为可选 peer；无新增 peer 冲突（唯一既有提示为 `evlog 2.38.0` 要求 `h3 ^1.15.11`） | Nuxt 4 模块、服务端 helpers（`serverAuth` / `getUserSession`）、客户端 `useUserSession` 与页面中间件 |
| `better-auth` | `1.7.29` | 兼容 `pg ^8.0.0`、`drizzle-orm ^0.45.2`、`drizzle-kit >=0.31.4`、`vitest 2–5` | 核心邮箱密码登录（scrypt）、数据库会话、CSRF / `trustedOrigins`、`disabledPaths` |
| `@better-auth/api-key` | `1.7.29` | 兼容 `better-auth ^1.7.29`，独立包采用 `referenceId` / `configId` 模型 | 管理员绑定的非浏览器 REST/MCP API Key 哈希存储、动作权限对象、限流与即时撤销 |

> **验证边界**：当前已完成锁文件依赖解析验证；Nuxt 构建、真实 PostgreSQL 19 建表与集成测试在 `#948` 实施阶段执行。

### 3.2 只读业务部署与认证写入连接隔离

核查 `db/postgresql/client.ts:15-32` 发现两个直接约束：
1. 当 `NUXT_DB_READONLY=1` 时，`usePostgresDirectoryDb()` 将复用池设为 `default_transaction_read_only=on`。而管理员登录（写入 `auth_session`）、滑动续期（更新 `auth_session`）、登出/撤销（删除 `auth_session`）以及 API Key 校验时的计数/末次访问更新均需写入认证表。
2. `usePostgresDirectoryDb()` 返回 `drizzle<Record<string, never>>`（未注册 `fullSchema`）。而 `@better-auth/drizzle-adapter`（`adapter/package/dist/index.mjs:60-64, 264`）在 `config.schema || db._.fullSchema` 上按逻辑模型名查表并逐列核对字段。

因此确定以下连接与适配器架构：

- **业务连接不变**：`usePostgresDirectoryDb()` 继续承载全部业务与任务查询/写入；当 `NUXT_DB_READONLY=1` 时保持 `default_transaction_read_only=on`，并**保留** `layers/core/server/utils/task-center-postgres.ts` 的 `access.authorized` 与 `access.writable`（`jobsEnabled()`）双判据——只读部署下已认证管理员可查询与下载既有产物（`authorized=true, writable=false`），一切业务/文件/任务写操作均被拒绝。
- **独立认证连接池**：新增 `db/postgresql/auth-client.ts` 导出 `usePostgresAuthDb()`，默认读取 `NUXT_POSTGRES_AUTH_URL`（未配置时回退 `NUXT_POSTGRES_DIRECTORY_URL`），连接参数固定为 `-c search_path=business,public -c default_transaction_read_only=off`（同样执行 `requirePostgres19` 版本门禁）。若部署环境为业务连接配置了 PostgreSQL 只读角色，可通过 `NUXT_POSTGRES_AUTH_URL` 指向仅拥有 `business.auth_*` 读写权限的最小特权 PG 角色，彻底隔离业务只读与认证写入，且**不引入第二个数据库或 Redis**。
- **显式 Drizzle Schema 映射**：在 `server/auth.config.ts` 中通过 `drizzleAdapter(usePostgresAuthDb(), { provider: 'pg', schema: authDrizzleSchema })` 显式传入 5 个逻辑模型到 `business.auth_*` 表的 Drizzle 定义：
  - `user` → `business.auth_user`
  - `session` → `business.auth_session`
  - `account` → `business.auth_account`
  - `verification` → `business.auth_verification`
  - `apikey` → `business.auth_api_key`
  每个 Drizzle 表定义以 Better Auth 逻辑字段名（camelCase）作为属性键，映射到第 7 节规定的物理列名（snake_case），所有时间列使用 `timestamptz`（UTC 统一读写）。

> **只读部署验收（`#948` / `#950` / `#952`）**：在 `NUXT_DB_READONLY=1` 隔离实例下验证：① 管理员登录成功写入 `auth_session`、会话续期与退出正常；② 业务只读查询、任务中心列表/详情（`authorized=true, writable=false`）与既有文件/产物下载返回 `200`；③ 任意业务写入、任务提交/取消/重试、文件维护/上传均返回预期只读拒绝（`503` / 只读错误），无数据变更。

### 3.3 精简插件集合与核心配置决策

为贴合「**仅管理员日常使用、无多用户管理 UI、无模拟登录**」目标并收窄攻击面：

1. **不启用 Better Auth `admin()` 插件**（较初版精简）：
   - 上游 `admin()` 插件（`auth/package/dist/plugins/admin/routes.mjs`）默认暴露 15 个管理端点（含 `create-user`、`remove-user`、`impersonate-user`、`set-user-password`、`set-role`），并在 `session` 表额外增加 `impersonated_by` 列、`user` 表增加 `ban_reason`/`ban_expires` 列，超出单管理员需求。
   - **等价最小方案**：在 `betterAuth({ user: { additionalFields: { role: { type: 'string', required: true, defaultValue: 'user', input: false }, banned: { type: 'boolean', required: true, defaultValue: false, input: false } } } })` 中仅保留 `role` 与 `banned` 两个服务端受控字段（`input: false`，客户端不可写），并在 `business.auth_user` 增加约束 `role IN ('admin','user')` 与单管理员部分唯一索引 `auth_user_single_admin_uidx`（见 §7.1）。
   - **等价封禁、即时撤销与恢复路径**：
     - 登录签发前校验：在 `databaseHooks.session.create.before` 中查询目标 `auth_user`，若 `role !== 'admin' || banned === true`，**先于签发会话直接拒绝**（不写 `auth_session`，错误响应不泄露账号是否存在）。
     - 请求期实时复核：`resolveAuthPrincipal()` 每次均校验当前 `auth_user.role === 'admin' && !auth_user.banned`。
     - 离线/运维应急：通过 `scripts/admin-auth.mjs`（见 §4.1）支持 `disable-admin`（置 `banned=true` 并在同一事务删除全部 `auth_session`、禁用全部 `auth_api_key`）与 `enable-admin`（解除唯一管理员封禁，避免自我锁死）。
2. **仅启用 `@better-auth/api-key` 插件，并关闭其原始 HTTP 管理端点**：
   - `enableSessionForAPIKeys: false`、`enableMetadata: false`、`disableKeyHashing: false`（SHA-256 哈希落库，无明文）。
   - **显式调整默认限流**：核查 `key/package/dist/index.mjs:2375-2379` 发现插件默认限流为 **每把 Key 10 次 / 24 小时**（`timeWindow: 86400000, maxRequests: 10`），会导致单次 MCP 握手 + 分页 `tools/list` + `tools/call` 立即触发 `429`。本 ADR 显式决定配置为 `rateLimit: { enabled: true, timeWindow: 60_000, maxRequests: 600 }`（每把 Key 每分钟 600 次，支持通过服务端环境变量 `NUXT_AUTH_API_KEY_RPM` 调整；超限返回 HTTP `429` + `Retry-After`）。
   - 通过 Better Auth 原生 `disabledPaths`（`auth/package/dist/api/index.mjs:169-171` 返回 `404`）关闭全部原始 `/api/auth/api-key/*` 路由（`/api-key/create`、`/api-key/delete`、`/api-key/get`、`/api-key/list`、`/api-key/update`）与 `/sign-up/email`。
   - 仅保留白名单内的 Better Auth HTTP 端点：`POST /api/auth/sign-in/email`、`GET /api/auth/get-session`、`POST /api/auth/sign-out`、`POST /api/auth/change-password`、`POST /api/auth/revoke-session`、`POST /api/auth/revoke-sessions`、`GET /api/auth/ok`；同时配置 `emailAndPassword: { enabled: true, disableSignUp: true }` 与 `databaseHooks.user.create.before` 双重兜底拒绝一切外部注册。
3. **密钥、会话与 CSRF**：
   - 使用 `NUXT_BETTER_AUTH_SECRET`（≥32 字节高熵随机串），支持 `BETTER_AUTH_SECRETS` 版本化无损轮换，不硬编码 `secret`/`baseURL`。
   - 会话全量持久化在 `business.auth_session`，**不启用**可绕过数据库检查的长时无状态 `cookieCache`，确保封禁/撤销/改密后下一次请求立即 `401`。默认 7 天有效期、24 小时滑动续期，Cookie 为 `HttpOnly`、`SameSite=Lax`、`Path=/`、生产/HTTPS 强制 `Secure`。
   - `auth_session.ip_address` 与 `user_agent` 最小化采集：不记录不可信 `X-Forwarded-For` 原始头，仅记录经服务端脱敏/截断（UA ≤ 256 字符）或按配置留空，随会话过期/删除同步清除。
   - 浏览器会话发起的写请求（`POST`/`PUT`/`PATCH`/`DELETE`，含 `/api/uploads` tus）必须通过统一同源 CSRF 校验（`Sec-Fetch-Site` 若存在须为 `same-origin`，且 `Origin` 须精确匹配服务端预期 origin 或 `trustedOrigins` 白名单，缺失/不匹配返回 `403`）；Bearer / `X-API-Key` 非浏览器请求不依赖 Cookie，跳过浏览器 `Origin` 校验。

---

## 4. 受控初始化、动作级 API Key 权限与凭据冲突规则

### 4.1 首位管理员初始化与恢复 CLI（`scripts/admin-auth.mjs`）

在持有 PostgreSQL 连接的受控服务端终端执行（`#948` 实现）：

1. **`bootstrap --email <email> --name <name>`**：
   - 密码仅接受 TTY 隐藏输入或一次性文件描述符，使用 Better Auth 内置 scrypt 哈希写入 `business.auth_account`（`provider_id = 'credential'`, `account_id = user.id`），严禁进入 Git、日志或 stdout。
   - **并发防双建**：在事务内先获取 `pg_advisory_xact_lock`，并依靠 `business.auth_user` 上的部分唯一索引 `auth_user_single_admin_uidx`（`WHERE role = 'admin'`）在数据库层保证最多只存在一个 `admin`，并发执行第二个进程必幂等拒绝。
2. **`reset-password --email <email>`**：校验目标为 `admin`，更新密码哈希并在同一事务中清空其全部 `business.auth_session`。
3. **`disable-admin --email <email>` / `enable-admin --email <email>`**：
   - `disable-admin` 置 `banned = true` 并同步删除全部 `auth_session`、将名下 `auth_api_key.enabled` 置 `false`。
   - `enable-admin` 直接在库中解除唯一管理员封禁（`banned = false`），确保唯一管理员被封禁后仍可通过受控运维终端恢复。
4. **`revoke-sessions --email <email>` / `revoke-api-key --id <id>` / `create-api-key --email <email> --name <name> --preset <preset> [--expires-days <n>]`**：提供离线签发与即时吊销能力。
5. 上述 CLI 全部向 `runtime_logs.log_events` 写入 `source = 'auth'` 的脱敏审计日志（仅记操作类型、目标 `userId`/`keyId` 与结果）。

### 4.2 动作级 API Key 权限与高敏入口隔离

为避免单把 `rest` / `mcp` 密钥同时持有业务采集、清空日志与读取外部凭据原值的无界权限，将 `@better-auth/api-key` 的 `permissions` 字段严格定义为上游支持的 `Record<string, string[]>` 资源-动作对象（`key/package/dist/index.mjs:1707-1711`），区分**传输面**与**业务动作集**：

| 权限域（Resource） | 允许动作（Actions） | 覆盖范围 |
|---|---|---|
| `surface` | `'rest'`, `'mcp'` | 允许接入的传输协议面 |
| `business` | `'read'`, `'write'` | 业务查询（企业/名录/证据/平台档案/经济指标/线索名单/字典）与业务写入（预检/提交/更正/补充/别名与资料维护） |
| `files` | `'read'`, `'write'` | 文件列表/元数据/下载/导出/`GET /api/pdf-pages`（含 PNG 页图）与文件登记/维护/恢复/OCR 写回/tus 上传/`POST /api/pdf-pages` |
| `jobs` | `'read'`, `'write'` | 任务中心/任务状态/定时任务视图/SSE/产物下载与任务提交/取消/重试 |
| `logs` | `'read'`, `'admin'` | 日志列表/详情/策略查看（`read`）与日志策略修改/日志清理（`admin`） |

**高敏入口边界（默认仅浏览器管理员会话可访问，不向普通自动化 API Key 开放）**：
- **API Key 管理**（`GET /api/settings/api-keys`、`POST /api/settings/api-keys`、`DELETE /api/settings/api-keys/:id`）：仅允许**浏览器管理员会话 + 同源 CSRF**（或离线运维 CLI）。由服务端根据预设映射生成 `permissions` 对象并调用 `auth.api.createApiKey()`，**禁止浏览器直接提交任意 `permissions` JSON**；明文 Key 仅在创建响应中展示一次（强制 `Cache-Control: no-store`，不落日志），列表与详情仅返回 `id`、`name`、`start`、`prefix`、预设/权限摘要、`expiresAt`、`lastRequest`、`enabled`。
- **外部服务凭据管理与明文展示**（`GET/PATCH/DELETE /api/settings/credentials`、`POST /api/settings/credentials/:key/reveal`）：仅允许**浏览器管理员会话**（写与 `reveal` 须同源 CSRF）。自动化客户端与后台任务不需要通过 HTTP 拉取外部凭据原值（后台任务在执行期由服务端内部直接读库）。
- **日志清理与策略修改**（`POST /api/logs/clear`、`PATCH /api/logs/policy`、`clear_runtime_logs`、`set_runtime_log_policy`）：浏览器管理员会话默认允许；API Key 默认不授予 `logs:admin`，仅在显式签发专用运维 Key 时按需授予。

**服务端受控 API Key 预设集合**（日常采集仅需最小动作集）：

| 预设名 | 服务端签发的 `permissions` 对象 | 典型用途 |
|---|---|---|
| `mcp_readonly` | `{"surface":["mcp"],"business":["read"],"files":["read"],"jobs":["read"]}` | 只读 MCP 检索与核验代理 |
| `mcp_ingestion` | `{"surface":["mcp"],"business":["read","write"],"files":["read","write"],"jobs":["read","write"]}` | 日常名录清洗、OCR 写回、线索名单导入与平台查询代理（**不可**清日志、改日志策略、取外部凭据原值、管理 API Key） |
| `rest_readonly` | `{"surface":["rest"],"business":["read"],"files":["read"],"jobs":["read"]}` | 只读 REST 脚本与核对工具 |
| `rest_automation` | `{"surface":["rest"],"business":["read","write"],"files":["read","write"],"jobs":["read","write"]}` | REST 自动化写入/导出脚本（**不可**清日志、取外部凭据原值、管理 API Key） |
| `ops_logs_read` | `{"surface":["rest","mcp"],"logs":["read"]}` | 只读日志诊断工具 |

### 4.3 凭据解析优先级、冲突处理与 `401` / `403` / `429` 语义

`layers/core/server/utils/auth-principal.ts` 按以下确定性顺序解析主体与判定权限，避免合法但无权的请求错误触发全局 `401` 登出：

1. **双 API Key 头冲突**：同一请求同时携带 `Authorization: Bearer <k1>` 与 `X-API-Key: <k2>` 且值不同 → 直接返回 **`400` (`ambiguous_credentials`)**。
2. **显式 API Key 优先且不回退**：只要请求携带了 `Authorization: Bearer` 或 `X-API-Key`，严格按 API Key 校验（即使浏览器同时附带了 Session Cookie，也**不回退**到 Session）：
   - 调用 `auth.api.verifyApiKey({ body: { key } })`（不把细粒度 `permissions` 混入上游 `verifyApiKey`，避免上游将缺权限统一抛成 `UNAUTHORIZED` / `KEY_NOT_FOUND`，见 `key/package/dist/index.mjs:1707-1711`）。
   - 无效、已撤销（`enabled=false`）或已过期 → **`401`**；超限流 → **`429`** + `Retry-After`。
   - 立即按 `apiKey.referenceId` 回查 `business.auth_user`，若持有人不存在、`role !== 'admin'` 或 `banned === true` → **`401`**。
   - 解析 `apiKey.permissions` JSON 供后续动作鉴权使用。
3. **浏览器会话校验**：未携带 API Key 头时，调用 `serverAuth().api.getSession({ headers })` 直查 `business.auth_session` 与 `business.auth_user`：
   - 无会话、已过期、已撤销、非 `admin` 或 `banned === true` → **`401`**（对受保护入口）；对允许匿名的入口返回 `{ type: 'anonymous' }`。
4. **动作级鉴权（`authorizePrincipal(principal, { surface, permission, requireSession? })`）**：
   - 主体有效但仅具错误传输面（如 `rest` Key 调 `/mcp`）、缺少所需 `resource:action`（如 `mcp_readonly` 调写工具、`rest_automation` 调 `logs:clear`），或访问仅限浏览器会话的高敏入口（如 `credentials:reveal`、`api-keys` 管理）→ 返回 **`403 Forbidden`**（`{ error: { code: 'forbidden' } }`，绝不返回 `401`）。

---

## 5. 各入口统一授权、路由边界与链路契约

### 5.1 页面守卫与服务端 API 路由规则分离（`#949`）

核查 `@nuxtjs/better-auth@0.3.19` 源码发现：`app/middleware/auth.global.js` 负责页面跳转，而 `server/middleware/route-access.js:12-29` 会对所有匹配 `routeRules` 的 `/api/**` 路径调用 `requireUserSession()`（仅跳过 `auth-route-rules.js:17-30` 中的 `/api/auth/**`、`/api/_better-auth/**` 及静态资产路径）。若照抄 `'/**': { auth: { only: 'user' } }`，会先于业务路由拦截 `/api/health`、`POST /api/logs/client` 及全部 API Key REST 请求。

因此**明确分离页面守卫与服务端主体解析**：

- **`nuxt.config.ts` 的 `routeRules` 显式放行 API/MCP 交由统一守卫**：
  - `'/api/**': { auth: false }`、`'/mcp': { auth: false }`——彻底禁止 `route-access.js` 误拦 REST/MCP/健康检查，全部交由 `requireAdminPrincipal()` 与各接口守卫执行。
  - `'/login': { auth: { only: 'guest', redirectTo: '/' } }`。
  - 其余业务页面由页面级守卫保护（`'/**': { auth: { only: 'user', user: { role: 'admin', banned: false }, redirectTo: '/login' } }` 配合上述 `'/api/**': { auth: false }` 与 `'/mcp': { auth: false }` 覆盖）。
- **明确公开与框架辅助入口清单**：
  - 匿名公开业务外端点：`GET /api/health`（收窄响应为 `{ ok: true, status: 'ok' }`，不暴露业务行数）、白名单 Better Auth 端点（§3.3）、`POST /api/logs/client`（仅同源且整批全为 `page='login'`）。
  - 框架公开静态资源（`auth-route-rules.js:3-9`）：`/_nuxt/**`、`/_fonts/**`、`/_ipx/**`、`/_scripts/assets/**`、`/api/_nuxt_icon/**`、`/favicon.svg`。
  - 开发态专用路径：`/__nuxt_devtools__/**`、`/__better-auth-devtools`、`/__nuxt_vite_node__/**`、`/_openapi.json`、`/_scalar`（生产构建中 `openapi-prod-guard.ts` 对 `/_openapi.json` 与 `/_scalar` 强制返回 `404`）。
- **SPA 与未来 SSR 分别验收**：
  - **当前 `ssr: false` SPA 验收（`#949` 真实浏览器桌面 + 390px）**：直接打开业务深链 → 客户端路由中间件挂载页面前跳转 `/login?redirect=<encodedLocalPath>` 且不发出受保护业务 API 请求；登录后经 `sanitizeLocalRedirect`（仅单斜杠站内路径，非 `//`、无反斜杠、非 `/login`、非 `/api/*`，非法回退 `/`）回到原页；刷新保持登录；退出后点浏览器后退与刷新均无法再见业务数据；错误凭证提示并允许重试（遵循 `DESIGN.md`）。
  - **若后续对任意页面开启 SSR**：必须同时验收服务端直接返回 `302` 跳转 `/login`，且匿名响应 HTML 与 Nuxt Payload 中不含任何业务字段。
- **前端界面对只读 / `403` / `401` 的差异化响应**：
  - 只读部署（`200` + `writable=false`）：正常展示数据，禁用写按钮并提示只读模式。
  - 合法会话但无权（`403`）：保留当前已加载数据，行内提示无权限，**不清空缓存、不跳登录页**。
  - 会话过期或被撤销（`401`）：立即清空敏感 Pinia/Colada 缓存、提示会话失效，携带当前应用内路径跳转 `/login?redirect=<currentFullPath>`。

### 5.2 REST、文件、PDF 页图与 tus 上传链（`#950` / `#952`）

- 全部受保护 REST 路由收敛到 `requireAdminPrincipal(event, { surface: 'rest', permission })`（矩阵见配套文档），**彻底移除** `sameOriginBrowserAccess` / `x-*-browser` 匿名放行后门。
- **文件、PDF 页图与下载链补齐**：
  - `GET /api/pdf-pages`（`layers/core/server/api/pdf-pages.get.ts:99-129`）：同时覆盖不带 `page`（JSON 现状）与带 `page`（`image/png` 字节流，`Cache-Control: private, no-store`）两个分支，均需 `rest` + `files:read`，撤权后两种分支立即拒返 `401`。
  - 文件回吐 `GET`/`HEAD /api/files/:id`、`GET`/`HEAD /api/files/:path*`：覆盖条件请求（`If-None-Match`/`If-Modified-Since`）与范围下载（`Range`），强制先鉴权后读盘，响应 `Cache-Control: private, no-store`，防止通过条件/分段请求探测文件存在性或读取缓存字节。
  - `tus` 分片上传中间件（`/api/uploads`、`/api/uploads/:id`）：`POST`/`PATCH`/`HEAD`/`DELETE` 均需 `rest` + `files:write`（浏览器会话须过同源 CSRF）；`OPTIONS` 仅按同源/白名单处理，不泄露上传元数据。
  - 全部导出与产物下载（`GET /api/job-artifacts/:id`、`GET /api/lead-lists/exports/:jobId/download`、`GET /api/lead-lists/versions/:id/sources/:sourceId/download`、`GET /api/export`、`GET /api/roster/export`、`GET /api/economic-indicators/panorama-export`）均实时复核当前权限并带 `Cache-Control: private, no-store`。
- 保留各业务接口既有状态机、版本乐观锁、`preflight`/`planHash` 与幂等前置条件，不在鉴权改造中放宽任何业务约束。

### 5.3 MCP 协议、参数分支、分页与隔离资源验收（`#951`）

改造 `server/roster-mcp-http.ts` 与 `defineApplicationMcpTool`：

- **传输层与目录筛选**：`/mcp` 所有 HTTP 方法与 JSON-RPC 方法必须通过 `requireAdminPrincipal(event, { surface: 'mcp' })`；缺凭证/无效/撤销/封禁返回 HTTP `401`（`WWW-Authenticate: Bearer realm="mcp"`, `Cache-Control: no-store`）；仅具 `rest` 面的有效 Key 返回 HTTP `403`。
- **目录全部分页与 `x-mcp-tools` 过滤**：`tools/list`（首页及任意 `nextCursor`）按当前主体实际拥有的动作权限动态过滤可见工具（与客户端 `x-mcp-tools` 取交集）；每一页必须用同一凭证重新验证，验收时逐页沿 `nextCursor` 汇总全部工具名，并在降权或撤销 Key 后复验旧 `cursor` 立即被拒。
- **批量请求、执行期复核与参数级权限**：
  - JSON-RPC 批量请求（数组）对**每一条**子请求独立执行主体与工具动作权限校验，禁止通过合法只读调用混夹写工具绕过。
  - `tools/call` 在 `defineApplicationMcpTool` 执行期再次复核当前主体对该工具所需动作的许可（复用与 REST 相同的判定函数），并按 §2.1 在预检/哈希前注入可信 `actor`。
  - **参数级权限分支显式对齐**：`get_roster_evidence` 与 `get_official_event`（`layers/sme-roster/server/mcp/tools/get_roster_evidence.ts:10-15`、`get_official_event.ts:10-15`）现状中默认分支公开、`official=latest|history` 需旧 MCP token；改造后默认分支与 `official=*` 分支均统一要求有效 `mcp` + `business:read`（且保留既有脱敏、分页与 `maxBytes` 边界）。
  - **工具返回的文件/下载链接回读**：对返回下载或预览链接的 MCP 工具，验证客户端凭同一有效凭证回读成功，撤销凭证后凭原链接回读返回 `401`。
- **受保护资源与提示（含隔离 fixture 验收）**：当前生产目录虽为 0 个注册 Resource/Prompt，但守卫必须完整覆盖 `resources/list`、`resources/templates/list`、`resources/read`、`prompts/list`、`prompts/get`；`#951` 验收须使用**仅限测试环境的隔离 Resource/Template Fixture** 证明资源列表、模板分页与 `resources/read` 按 URI 权限复核生效（空目录只能证明零注册，不能证明授权有效）。

### 5.4 后台任务执行归属、重试、取消与定时调度隔离（`#952`）

核查 `server/scheduling/dispatch-task.ts`、`server/scheduling/scheduled-jobs.ts`、`layers/core/server/utils/job-runner-postgres.ts:28-90`、`task-center-postgres.ts:113-118` 与 `roster-export-cleanup.ts` 后，明确**提交归属**与**实际执行授权**的完整契约：

| 触发路径 | 发起人 (`initiated_by_*`) | 获准任务来源 | Runner 实际执行主体 (`ctx.executionPrincipal`) | 领取/执行期复核与撤权策略 |
|---|---|---|---|---|
| **管理员手动提交**（`POST /api/jobs`、导出/批次路由） | `initiated_by_type='admin'`, `initiated_by_id=<userId>`, `initiated_via='session' \| 'api_key'` | 仅已登记 `JobSpec`；**拒绝** `clientRequestId` 以 `schedule:` 开头（返回 `400`） | `{ type: 'job_worker', id: 'worker:' + kind, initiatedBy: { type: 'admin', id: initiatedById, via: initiatedVia } }`（通过 `PostgresJobContext` 传递给业务 handler、内部凭据读取与 `appLog`） | Runner 领取排队任务前复核 `business.auth_user`：若 `initiated_by_id` 对应账号已 `banned=true` 或非 `admin`，拒绝执行并置终态 `failed`（`errorCode='initiator_revoked'`，写 `source='auth'` 审计）。若账号仍有效仅单把 API Key 被撤销，已排队任务可由管理员显式取消（见 §9 开放决策项说明） |
| **定时调度触发**（`dispatchScheduledJob`） | `initiated_by_type='service'`, `initiated_by_id='scheduler:' + kind`, `initiated_via='nitro_schedule'` | 仅 `AppModule.jobKinds` 显式声明 `schedule` 的种类（当前 `roster_export_cleanup`），独占 `schedule:<iso>` 去重命名空间 | `{ type: 'service', id: 'scheduler:' + kind, via: 'nitro_schedule' }` | Runner 执行前二次校验 `kind` 确实在 `AppModule.jobKinds` 声明了 `schedule`；不依赖任何人类账号；只读部署（`NUXT_DB_READONLY=1`）停用触发 |
| **管理员人工重试**（`POST /api/task-center/:id/retry`、`/api/platform/batches/:batchId/retry`） | 新任务记 `initiated_by_type='admin'`, `initiated_by_id=<重试管理员 userId>`, `initiated_via='session' \| 'api_key'`, `retry_of_job_id=<直接原任务 id>` | 仅实现了 `postgres.taskCenter.retry` 的种类（当前为 **`platform-query-batch`**，`platform-batch-query-postgres.ts:153`） | 同管理员手动提交 | 同管理员手动提交；**明确决定 `roster_export_cleanup` 保持不支持 `taskCenter.retry`**（`task-center-postgres.ts:113-116` 继续返回 `409`）；`#952` 使用 `platform-query-batch` 验收 `retry_of_job_id` 关联 |
| **业务事务嵌套 `stageJob(tx, input)`** | 必传显式 `initiator`（源自外层请求 `authPrincipal` 或 `dispatchScheduledJob` 的服务主体），禁止缺省或匿名提交 | 仅外层已授权业务事务 | 按 `initiated_by_type` 分别派生 `job_worker` 或 `service` | 事务回滚时任务与业务写入一同回滚；提交后由 Runner 按上述规则复核 |

- **定时查询与去重命名空间隔离**：`server/scheduling/scheduled-jobs.ts:27-32` 的 `lastScheduledRun` 改为按 `kind` + `initiated_by_type = 'service'` + `initiated_via = 'nitro_schedule'` 筛选，不再依赖 `request_key LIKE 'schedule:%'`；通用 HTTP 提交禁止使用 `schedule:` 前缀 `clientRequestId`，彻底杜绝手动提交污染定时记录或抢占去重槽位。
- **任务取消审计**：`POST /api/task-center/:id/cancel` 与 `DELETE /api/jobs/:id` **保留原任务的 `initiated_by_*` 不变**，另向 `runtime_logs.log_events`（`source='task'`）记录本次取消操作者（`actor: { type: 'admin', id, via }`、`taskId`、`operation: 'job.cancel'`）。
- **SSE 重连与产物下载**：`GET /api/task-center/events` 建立与每次断线重连均须实时校验 `rest` + `jobs:read`（仅发刷新信号，无业务载荷）；撤权后重连与快照回读立即返回 `401`。

### 5.5 日志端到端审计链与登录前诊断边界（`#953`）

核查 `layers/core/lib/logging/contract.ts:2`、`privacy.ts:94-120` 与 `client-log-intake.ts:22-24` 后，将 `#953` 确定为一条完整贯通的链路：

1. **枚举与类型扩展**：在 `LOG_SOURCES`（`contract.ts:2`）中新增 `'auth'` 与 `'log'`（避免 `privacy.ts:98` 将认证/日志管理审计静默归入 `'system'`），同步更新 `policy.ts` 默认采集配置与 `service.ts` 筛选白名单。
2. **脱敏主体投影**：在 `LogEvent` 类型与 `safeLogEvent()`（`privacy.ts:94`）中新增受控白名单字段 `actor?: { type: 'admin' | 'service' | 'anonymous'; id?: string; via?: string }`（仅允许枚举 `type`/`via` 与符合内部标识符正则的 `id`，绝不接受自由文本或邮箱/姓名/密钥）；落库继续写入 `runtime_logs.log_events.detail` JSON，**不改表、不增列、不增索引**。
3. **统一动作分发**：HTTP（`GET /api/logs`、`GET /api/logs/:id`、`GET/PATCH /api/logs/policy`、`POST /api/logs/clear`）与 MCP（5 个 `runtime_log` 工具）共用 `dispatchLogAction(service, action, input, principal)`，以 `logs:read` / `logs:admin` 判定权限，返回结论完全一致，并在读回视图中透出 `actor` 字段（历史缺 `actor` 事件保持未知，不回填）。
4. **匿名登录前诊断入口（`POST /api/logs/client`）**：
   - 保留现有 `readClientBody`（4096 字节上限、`application/json`、`identity` 编码）与双层限流（进程级 120/min、连接级 30/min）及数组长度 `1..8` 限制（`client-log-intake.ts:22`）。
   - 已认证管理员：允许已登记业务页面的全部合法分类事件，写入 `actor: { type: 'admin', id, via }`。
   - 匿名请求：必须通过同源 `Origin` 校验，并**逐项检查数组中全部 `1..8` 条事件**——只有**每一条**都满足 `page === 'login'` 且 `kind IN ('vue_error', 'interaction_failure', 'unhandled_rejection')`（拒绝 `library_signal` 及任何非 `login` 页面）才予受理并记 `actor: { type: 'anonymous' }`；**若批次中混入任意非法条目，整批返回 `401`（零部分落库）**。
5. **严禁明文泄露**：认证、凭据管理、API Key 签发/撤销、日志策略变更与清理事件写入 `source='auth'` / `source='log'`，仅含内部主体、动作、结果与 `requestId`/`taskId`，严禁记录密码、Cookie、Session Token、API Key 明文、`Authorization` 头或个人敏感信息。

---

## 6. 存量凭证一次切换、即时撤销与安全回退（`#954` 隔离演练依据）

严格遵循 [平台底座 ADR](2026-11-17-platform-core-and-business-modules.md) §变更规则（`2026-11-17-platform-core-and-business-modules.md:70-74`「**一次切换，不留兼容层，不做旧 key 回退**」）与 [PostgreSQL 19 ADR](2026-11-20-postgresql-migration.md) §切换（`2026-11-20-postgresql-migration.md:17,32`）：**不引入** `NUXT_AUTH_LEGACY_TOKEN_FALLBACK` 或 `admin:legacy-env-token` 过渡分支。

### 6.1 一次切换步骤

1. **前置对齐**：盘点所有现有自动化调用方与 MCP 客户端（单管理员自用脚本/代理），确认各自所需的最小 API Key 预设（§4.2）。
2. **冻结与备份**：限制外部入口接入（仅维护通道可达），排空后台任务并暂停业务写入；使用 PostgreSQL 19 官方 `pg_dump -Fc` 备份完整目标库并记录 SHA-256（作为冻结点基准）。
3. **升级与实名换发**：
   - 应用获准的 5 张 `business.auth_*` 表与 `business.job` 4 列迁移；
   - 部署含 `NUXT_BETTER_AUTH_SECRET`（及可选 `NUXT_POSTGRES_AUTH_URL`）的新版本镜像，**同步移除** `NUXT_API_TOKEN` 与 `NUXT_MCP_TOKEN`；
   - 执行 `scripts/admin-auth.mjs bootstrap` 建立唯一管理员，按预设签发实名绑定的新 API Key 并更新全部调用方配置。
4. **准入验证与开流量**：验证旧 `NUXT_API_TOKEN`/`NUXT_MCP_TOKEN` 在全部 REST/MCP 路径均返回 `401`，新管理员会话与各预设 API Key 正常完成授权动作、越权返回 `403`、匿名访问受保护面全部拒绝，确认通过后再放开业务接入。

### 6.2 即时撤销

- 撤销单把 API Key（`DELETE /api/settings/api-keys/:id` 或 `scripts/admin-auth.mjs revoke-api-key`）或撤销指定/全部管理员会话（`/api/auth/revoke-session*` 或 `revoke-sessions`）或封禁账号（`disable-admin`），均直写 `business.auth_*`，下一次 REST / MCP / 下载 / SSE 请求立即返回 `401`。

### 6.3 两种回退场景边界（严禁混淆）

> [!WARNING]
> 代码回退到批次二之前版本（`720832ed`）会**重新恢复**当时的匿名只读接口与 `sameOriginBrowserAccess` 同源放行行为。任何回退操作都必须**先收紧网络/反向代理访问边界（仅受信任内网/本机可达）**，绝不允许将回退后的旧版本直接暴露给非受信任网络。

1. **场景 A — 放开新业务写入前的冻结点回退（零数据丢失）**：
   - 保持入口冻结；将镜像与配置退回 `720832ed` 并重新签发隔离环境旧口令；数据库可直接恢复冻结点 `pg_dump -Fc` 备份（或保留未使用的增量 `auth_*` 表与空列）。验证旧版健康检查与受限入口正常后再按受限范围恢复访问。
2. **场景 B — 放开业务写入后的运行期回退（必须明确 RPO/写入保留边界）**：
   - **禁止**将「恢复冻结点 `pg_dump -Fc` 备份」承诺为无损回退——恢复旧备份将**永久丢失**冻结点之后产生的所有业务写入。
   - 若需保留切换后新写入并仅回退应用镜像至 `720832ed`：① 先收紧入口、排空并冻结写入；② 确认 13 张审计表均沿用兼容格式且 `business.job` 4 个新增可空列不影响 `720832ed` 查询；③ 清空全部 `business.auth_session` 与禁用全部 `business.auth_api_key`；④ 重新生成新的旧版 `NUXT_API_TOKEN`/`NUXT_MCP_TOKEN`（不复用旧值），仅在受限网络下重启 `720832ed` 并复核数据完整性。
   - 若确需连同数据库退回冻结点：必须先导出/人工评估切换后的业务增量写入，明确接受回退到冻结点备份的写入损失或另行规划重放，方可 `pg_restore`。
3. **演练隔离约束**：`#954` 仅在隔离环境（独立库与独立容器）演练启用、换发、撤销与上述回退步骤，**不操作生产环境**。

---

## 7. 拟建表结构、列变更、索引与存储审批清单

严格依据 [存储与表结构约束](../agents/storage-restraint.md)：**以下 5 张新表（`business.auth_*`）均须获得用户明确批准后，方可在 `#948` 编写与执行迁移**；`business.job` 新增 4 列虽未超过「单表 5 列」阈值，一并提请随批确认。所有表名均采用业务术语，无 Issue 编号后缀，无 `legacy_*`/`witness_*` 过渡表。

> **通用映射约定**：
> - 所有 `id` 主键为 `text PRIMARY KEY`。
> - 所有日期时间列在 PostgreSQL 中统一采用 `timestamptz`（上游 Drizzle 生成器默认 `timestamp`；本项目选 `timestamptz` 以消除时区漂移，读写统一 UTC 并在 `#948` 覆盖会话与 API Key 到期边界测试）。
> - 列名后的 `?` 表示上游允许 `NULL`；**【项目约束】** 标注本项目在上游基础上的额外约束。

### 7.1 拟新增表（5 张，归属 `core` layer、`business` schema — **待用户逐表批准**）

| 序号 | 表名 / 逻辑模型 | 完整物理列、类型与上游/项目约束 | 索引 | 实际读写 UI / API / CLI 路径 |
|---|---|---|---|---|
| 1 | `business.auth_user`<br>（`user`） | `id text PK`<br>`name text NOT NULL`<br>`email text NOT NULL UNIQUE`<br>`email_verified boolean NOT NULL DEFAULT false`<br>`image text` (`?`)<br>`created_at timestamptz NOT NULL`<br>`updated_at timestamptz NOT NULL`<br>**【项目 `additionalFields` 与约束（替代 `admin()` 插件）】**：<br>`role text NOT NULL DEFAULT 'user' CHECK (role IN ('admin','user'))`<br>`banned boolean NOT NULL DEFAULT false` | 主键 `id`、`email` 唯一索引；<br>**【项目部分唯一索引】** `auth_user_single_admin_uidx`：`UNIQUE ON ((1)) WHERE role = 'admin'`（数据库层防并发双建管理员） | 写：运维 CLI `scripts/admin-auth.mjs`（`bootstrap` / `disable-admin` / `enable-admin`）；<br>读：`/api/auth/sign-in/email`、`/api/auth/get-session`、服务端 `resolveAuthPrincipal()`、`databaseHooks.session.create.before`、`/login` |
| 2 | `business.auth_session`<br>（`session`） | `id text PK`<br>`token text NOT NULL UNIQUE`<br>`user_id text NOT NULL REFERENCES business.auth_user(id) ON DELETE CASCADE`<br>`expires_at timestamptz NOT NULL`<br>`created_at timestamptz NOT NULL`<br>`updated_at timestamptz NOT NULL`<br>`ip_address text` (`?`，最小化采集/可留空)<br>`user_agent text` (`?`，截断 ≤256 字符/可留空)<br>*(未启用 `admin()` 插件，故**无** `impersonated_by` 列)* | 主键 `id`、`token` 唯一索引；<br>`auth_session_user_id_idx (user_id)` | 写：`/api/auth/sign-in/email`、`/api/auth/sign-out`、`/api/auth/revoke-session`、`/api/auth/revoke-sessions`、`/api/auth/change-password`、运维 CLI（`reset-password` / `disable-admin` / `revoke-sessions`）；<br>读：`/api/auth/get-session`、服务端 `resolveAuthPrincipal()` |
| 3 | `business.auth_account`<br>（`account`） | `id text PK`<br>`account_id text NOT NULL`<br>`provider_id text NOT NULL`<br>`user_id text NOT NULL REFERENCES business.auth_user(id) ON DELETE CASCADE`<br>`password text` (`?`，scrypt 哈希)<br>`access_token text` (`?`)<br>`refresh_token text` (`?`)<br>`id_token text` (`?`)<br>`access_token_expires_at timestamptz` (`?`)<br>`refresh_token_expires_at timestamptz` (`?`)<br>`scope text` (`?`)<br>`created_at timestamptz NOT NULL`<br>`updated_at timestamptz NOT NULL`<br>*(注：上游邮箱登录固定查 `provider_id='credential'` 且 `account_id=user.id`；6 个 OAuth 列按核心模型保留可空，不启用 OAuth)* | 主键 `id`；<br>`auth_account_user_id_idx (user_id)`；<br>**【项目唯一约束】** `UNIQUE (provider_id, account_id)` | 写：运维 CLI `scripts/admin-auth.mjs`（`bootstrap` / `reset-password`）、`/api/auth/change-password`；<br>读：`/api/auth/sign-in/email` |
| 4 | `business.auth_verification`<br>（`verification`） | `id text PK`<br>`identifier text NOT NULL`<br>`value text NOT NULL`<br>`expires_at timestamptz NOT NULL`<br>`created_at timestamptz NOT NULL`<br>`updated_at timestamptz NOT NULL`<br>*(全部 6 列上游均为必填，见 `core/package/dist/db/get-tables.mjs:58-94`。说明：未配置 `secondaryStorage` 时为 Better Auth 核心必备表，不为省一张表引入 Redis；本批不开放自助注册/邮箱验证/自助找回流程，该表平时为空，启动与定时清理删除 `expires_at < now()` 行)* | 主键 `id`；<br>`auth_verification_identifier_idx (identifier)` | Better Auth 核心内部校验流程（本批无公开写端点）；到期行清理 |
| 5 | `business.auth_api_key`<br>（`apikey`，`@better-auth/api-key@1.7.29`） | **全部 22 列（含插件创建对象必写的 8 个限流/配额列，见 `key/package/dist/index.mjs:862-884, 2160-2348`）**：<br>`id text PK`<br>`config_id text NOT NULL DEFAULT 'default'`<br>`name text` (`?`)<br>`start text` (`?`，前缀展示)<br>`reference_id text NOT NULL` **【项目 FK：`REFERENCES business.auth_user(id) ON DELETE CASCADE`】**<br>`prefix text` (`?`)<br>`key text NOT NULL`（SHA-256 哈希，无明文）<br>`refill_interval integer` (`?`)<br>`refill_amount integer` (`?`)<br>`last_refill_at timestamptz` (`?`)<br>`enabled boolean NOT NULL DEFAULT true` **【项目 NOT NULL】**<br>`rate_limit_enabled boolean DEFAULT true`<br>`rate_limit_time_window integer`<br>`rate_limit_max integer`<br>`request_count integer DEFAULT 0`<br>`remaining integer` (`?`)<br>`last_request timestamptz` (`?`)<br>`expires_at timestamptz` (`?`)<br>`created_at timestamptz NOT NULL`<br>`updated_at timestamptz NOT NULL`<br>`permissions text` (`?`，服务端生成的 `Record<string, string[]>` JSON)<br>`metadata text` (`?`，配置 `enableMetadata: false`) | 主键 `id`；<br>`auth_api_key_config_id_idx (config_id)`；<br>`auth_api_key_reference_id_idx (reference_id)`；<br>`auth_api_key_key_idx (key)` | 写：服务端受控端点 `POST /api/settings/api-keys`、`DELETE /api/settings/api-keys/:id`（均仅限浏览器管理员会话 + CSRF）、运维 CLI `scripts/admin-auth.mjs`（`create-api-key` / `revoke-api-key` / `disable-admin`）、API Key 验证更新计数；<br>读：`GET /api/settings/api-keys`、`/settings` 密钥管理区、服务端 `resolveAuthPrincipal()` |

### 7.2 拟修改现有表（1 张，新增 4 列 ≤ 5 列 — 随批确认）

| 表名 | 拟新增列（共 4 列） | 约束与历史兼容 | 实际读写 UI / API 路径 |
|---|---|---|---|
| `business.job` | `initiated_by_type text`<br>`initiated_by_id text`<br>`initiated_via text`<br>`retry_of_job_id text` | 组合一致性约束（消除全 `NULL` 与显式 `'unknown'` 并存，且无 `'legacy_token'`）：<br>`CHECK ((initiated_by_type IS NULL AND initiated_by_id IS NULL AND initiated_via IS NULL) OR (initiated_by_type = 'admin' AND length(initiated_by_id) > 0 AND initiated_via IN ('session','api_key')) OR (initiated_by_type = 'service' AND initiated_by_id LIKE 'scheduler:%' AND initiated_via = 'nitro_schedule'))`；<br>`retry_of_job_id REFERENCES business.job(id) ON DELETE SET NULL`。历史行三列全为 `NULL`（读为未知），**不回填** | 写：`POST /api/jobs`、`POST /api/task-center/:id/retry`、`POST /api/platform/batches/:batchId/retry`、`POST /api/lead-lists/exports`、`POST /api/roster/exports/current/*`、`POST /api/platform/batches`、`stageJob()`、`dispatchScheduledJob()`；<br>读：`GET /api/jobs`、`GET /api/jobs/:id`、`GET /api/task-center`、`GET /api/task-center/:id`、`GET /api/scheduled-tasks`、`/tasks`、`/scheduled-tasks` |

### 7.3 明确不改表 / 不增索引清单

- **`runtime_logs.log_events`**：**0 新表、0 新列、0 新索引**。该表已有 5 个显式辅助索引（`log_timestamp`、`log_level`、`log_source`、`log_operation`、`log_requestId`，见 `db/postgresql/runtime-log-indexes.sql:1-5`），另有主键及唯一约束底层索引；新事件操作人写入既有 `detail` JSON 的 `actor` 字段。
- **既有 13 张业务审计表**：**0 新表、0 新列**，按 §2.1 沿用既有序列化格式并保持历史记录不可变。
- **`scripts/shared-schema-table-owners.json`**：在 `#948` 落地迁移时将 5 张 `business.auth_*` 表登记到 `core` 名下，确保 `pnpm verify:module-boundaries` 通过。

### 7.4 迁移锁风险、备份与体积验收

- **锁与耗时边界**：当前设计阶段**未执行**建表或迁移耗时实测。新增 5 张表为纯增量 DDL；`ALTER TABLE business.job ADD COLUMN` 4 个无默认值可空列在 PostgreSQL 19 中通常无需重写历史行，但仍需获取表的 `ACCESS EXCLUSIVE` 锁。上线前必须在停写/排空窗口执行并实测锁等待与迁移耗时。
- **备份与体积报告**：`#948` / `#952` 执行数据库升级前须先执行 `pg_dump -Fc` 备份并记录 SHA-256；验收报告按 [存储约束](../agents/storage-restraint.md) 附 `pg_database_size` 实测值与按总占用排列的 10 张最大表。

---

## 8. 后续子票实施切分与验收入口（`#948`–`#954`）

待 `#947` 复审通过且用户明确批准第 7 节存储清单后，按以下切分实施：

- **`#948`**：安装锁定版本 `@nuxtjs/better-auth@0.3.19`、`better-auth@1.7.29`、`@better-auth/api-key@1.7.29`；落地 5 张 `business.auth_*` 迁移并登记表归属；实现 `usePostgresAuthDb()`、`server/auth.config.ts`（显式 5 表 Drizzle 映射、无 `admin()` 插件、`disabledPaths` 关闭原始 `/api-key/*` 与注册、API Key 600 req/min 限流）、`layers/core/server/utils/auth-principal.ts`、受控 `/api/settings/api-keys` 端点与 `scripts/admin-auth.mjs`（含并发防双建与封禁恢复）。隔离库验证会话/封禁/撤销/到期边界、`NUXT_DB_READONLY=1` 登录读写隔离、401/403/429 与完整 MCP 额度。
- **`#949`**：配置分离后的 `routeRules`（`'/api/**': { auth: false }`、`'/mcp': { auth: false }`）、`/login` 页面（遵循 `DESIGN.md`）、`sanitizeLocalRedirect`、会话失效清缓存与只读/`403`/`401` 差异响应。真实浏览器桌面 + 390px 验证深链、刷新、错密重试、登出后退、开放重定向拦截（及未来 SSR 验收契约）。
- **`#950`**：全部受保护 REST（含 `/api/settings/credentials/**` 仅会话、`/api/uploads` tus、`/api/pdf-pages` PNG 分支、文件 `GET`/`HEAD`/条件/范围下载）收敛至 `requireAdminPrincipal` + 会话写 CSRF；移除 `sameOriginBrowserAccess`；收窄 `GET /api/health`；按 §2.1 兼容全部 13 张审计表并验证 `planHash`/`requestHash` 与旧记录回读。
- **`#951`**：改造 `server/roster-mcp-http.ts` 与 `defineApplicationMcpTool`，接入动作级权限、目录分页每页同凭据复验、JSON-RPC 批量逐项校验、参数分支（`get_roster_evidence`/`get_official_event`）与返回下载链接回读；以隔离 Resource/Template Fixture 验收 `resources/*` 授权；验证 REST/MCP 同动作结论一致与撤销即拒。
- **`#952`**：执行 `business.job` 4 列迁移；落地 `ctx.executionPrincipal` 派生与排队领前复核、`stageJob` 必传发起人、`scheduled-jobs.ts` 按可信来源筛选并隔离 `schedule:` 命名空间；保持 `roster_export_cleanup` 不支持 `taskCenter.retry`（`409`），以 `platform-query-batch` 验收 `retry_of_job_id`；验证取消审计、SSE 重连与全量产物/文件下载撤权即拒及 `NUXT_DB_READONLY=1` 下的 `authorized`/`writable` 双判据。
- **`#953`**：扩展 `LOG_SOURCES`（`'auth'`、`'log'`）、`LogEvent.actor` 与 `safeLogEvent` 投影，改造 `dispatchLogAction` 与 HTTP/MCP 回读链路；收口 `POST /api/logs/client` 匿名批次逐条校验与混杂整批 `401` 拒绝；验证零明文凭据/PII 落库。
- **`#954`**：在隔离环境按 §6 完成一次切换（无旧 token 回退）、新预设 API Key 换发、旧共享口令全量 `401`、即时撤销与两种回退路径演练，核对全量矩阵覆盖范围，作为第三批接入旧库同步任务前的准入门禁。

---

## 9. 仍需用户确认的决策项

除**第 7 节 5 张新表 + `business.job` 4 列存储审批**外，以下 3 项已给出推荐默认方案，如业务有特殊需求请在批准前明确：

1. **是否确认放弃 `admin()` 插件改用最小 `role`/`banned` 字段**：推荐**采用**（默认方案，减少 15 个高危 HTTP 端点与 3 个无用列，单管理员场景零功能损失）。
2. **外部凭据管理与日志清理是否严格限于浏览器管理员会话**：推荐**外部凭据（`reveal`/修改）仅限浏览器会话；日志清理/策略默认仅限浏览器会话，仅在显式签发运维 Key 时可授 `logs:admin`**。若存在必须由无人值守脚本自动轮换 `sme-roster.miitCookie` 的运维场景，请明确是否单列受限运维预设。
3. **单把 API Key 被撤销后，其已提交且尚在排队的后台任务是否需要自动中止**：当前方案中 `business.job` 不额外新增 `initiated_by_key_id` 列（保持 4 列），账号被封禁时 Runner 自动中止排队任务，仅单把 Key 撤销时由管理员按需在任务中心取消。若 `#952` 要求撤销单把 Key 也自动中止其排队任务，需随批批准 `business.job` 第 5 列 `initiated_by_key_id text`。
