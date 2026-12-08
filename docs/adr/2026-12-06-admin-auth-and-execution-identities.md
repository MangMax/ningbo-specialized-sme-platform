# 管理员认证、同步执行身份与存量凭证切换 ADR

状态：存储范围已批准，进入实施（[#947](https://github.com/MangMax/ningbo-specialized-sme-platform/issues/947)，父票 [#942](https://github.com/MangMax/ningbo-specialized-sme-platform/issues/942)，基于独立评审意见修订）；2026-12-06。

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
- **后台与定时任务**：**7** 类后台任务（含 1 个定时任务 `roster_export_cleanup`，其余 6 类为手动/业务提交；其中 `platform-query-batch` 通过 `taskCenter.retry` / 批次重试路由 / MCP `retry_platform_batch` 调用 `reopenJob` 原地重开原任务行，`difference-snapshot` 通过 `action=create` 直接调用 `createPostgresJob` 且通过 `action=retry` 校验备份后调用 `reopenJob` 原地重开原任务行；`roster_export_cleanup` 未实现 `taskCenter.retry`；当前代码库**无**新建后继 `business.job` 行的重试路径）。
- **外部凭据与业务审计**：2 项外部服务凭据（`core.ocrToken`、`sme-roster.miitCookie`）；**13** 张承载业务操作人审计的表（12 张带独立 `actor`/`actor_type+actor_id`/`review_actor` 列 + 1 张 `business.title_cycle_disposition_revision` 将 `actor` 嵌入 `audit` JSON 列）。

### 核心缺口与既有 ADR 衔接

1. 静态共享口令（`NUXT_API_TOKEN`、`NUXT_MCP_TOKEN`）无个人归属、不可逐把轮换或细粒度限权；`sameOriginBrowserAccess` 等同源放行替代了真实认证。
2. `/api/settings/credentials/**`（含 `reveal`）、`/api/uploads`（tus）、`/api/task-center/events`（SSE）、`/api/files/**`、`/api/pdf-pages` 与绝大多数业务只读 REST/MCP 入口当前裸露或仅按同源放行。
3. 与 [平台底座 ADR](2026-11-17-platform-core-and-business-modules.md) 衔接：本批 `#942` 是该 ADR 预留的独立认证立项，继续坚持**单机、单库、单租户、仅管理员角色使用**（支持每名日常运维/开发人员各自持有独立实名管理员账号，无多角色/无用户管理 UI）；鉴权基础设施归属 `core` layer，不破坏 `core` 不依赖业务模块的单向规则；存量凭证替换严格遵循「**一次切换，不留兼容层**」（`2026-11-17-platform-core-and-business-modules.md:70-74`）。
4. **第三批边界**：本批次（`#947`–`#954`）不连接旧业务库，不执行真实旧库拉取；仅在隔离环境完成认证、权限、定时执行主体与存量凭证切换演练（`#954`）。

---

## 2. 四类主体边界与业务审计兼容契约

所有服务端入口必须通过 `core` 提供的统一主体解析器解析请求主体，拒绝信任客户端请求体中伪造的操作人字段。四类主体的定义与能力边界严格分离（**不引入第五类过渡主体**）：

| 主体类型 | 内部标识 (`principal`) | 凭据来源 | 允许范围 | 显式禁止 |
|---|---|---|---|---|
| **管理员 (`admin`)** | `{ type: 'admin', id: <auth_user.id>, name, via: 'session' \| 'api_key', keyId?, permissions }` | 浏览器：Better Auth 数据库会话 Cookie；非浏览器 REST/MCP：管理员绑定的 Better Auth API Key（`permissions` 按传输面 + 动作集授权） | **浏览器会话**：全部受保护页面、受保护业务/文件/任务/日志 REST、本人密钥管理、外部凭据明文展示/修改、日志清理与策略修改；**API Key**：仅限密钥 `permissions` 显式授予的传输面（`rest`/`mcp`）与最小动作集（见 §4.2） | 越面或越权调用（返回 `403`，不降级为 `401`）；API Key 访问仅限浏览器会话的高敏入口（密钥管理、外部凭据管理/明文展示、日志清理/策略修改，一律 `403`）；`banned=true` 或 `role !== 'admin'` 账号访问任何管理面 |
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

> **实施验收（`#950` / `#951`）**：对 A/B/C/D 四组每组至少抽样 1 条完整链路（其中 A 组须覆盖 `parse-maintenance-postgres.ts:237` 的旧 `save_parse_result` 适配路径，消除固定 `agent` 硬编码），验证：① 历史旧记录回读不报 `JSON.parse` 错且原值未变；② 新写入经既有读者返回约定格式；③ 客户端提交体中伪造 `actor` 被覆写或拒绝；④ `preflight` → `commit` 的 `planHash` 一致；⑤ 同主体同 `idempotencyKey` 重试返回原回执、不同 `keyId` 复用同一 `idempotencyKey` 返回 `409`。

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

为贴合「**仅管理员角色日常使用、支持每人独立实名账号、无多角色管理 UI、无模拟登录**」目标并收窄攻击面：

1. **不启用 Better Auth `admin()` 插件，且不设全库单管理员上限**：
   - 上游 `admin()` 插件（`auth/package/dist/plugins/admin/routes.mjs`）默认暴露 15 个管理端点（含 `create-user`、`remove-user`、`impersonate-user`、`set-user-password`、`set-role`），并在 `session` 表额外增加 `impersonated_by` 列、`user` 表增加 `ban_reason`/`ban_expires` 列，超出本系统需求。
   - **等价最小方案**：在 `betterAuth({ user: { additionalFields: { role: { type: 'string', required: true, defaultValue: 'user', input: false }, banned: { type: 'boolean', required: true, defaultValue: false, input: false } } } })` 中仅保留 `role` 与 `banned` 两个服务端受控字段（`input: false`，客户端不可写），并在 `business.auth_user` 增加约束 `role IN ('admin','user')` 与 `email UNIQUE`；**不建全库单管理员唯一索引**，允许为每名日常使用或开发人员各自建立独立的 `role = 'admin'` 实名账号（浏览器审计可精确归属到个人 `userId`，被封禁账号不阻塞新增或并行使用其他管理员账号）。
   - **等价封禁、即时撤销与恢复路径**：
     - 登录签发前校验：在 `databaseHooks.session.create.before` 中查询目标 `auth_user`，若 `role !== 'admin' || banned === true`，**先于签发会话直接拒绝**（不写 `auth_session`，错误响应不泄露账号是否存在）。
     - 请求期实时复核：`resolveAuthPrincipal()` 每次均校验当前 `auth_user.role === 'admin' && !auth_user.banned`。
     - 离线/运维受控开通与恢复：通过 `scripts/admin-auth.mjs`（见 §4.1）按目标账号（`--email`）执行首位初始化（`bootstrap`）、受控增设（`create-admin`）、封禁（`disable-admin`，置 `banned=true` 并在同一事务删除目标账号全部 `auth_session`、禁用其名下全部 `auth_api_key`）与解封恢复（`enable-admin`）。
2. **仅启用 `@better-auth/api-key` 插件，并关闭其原始 HTTP 管理端点**：
   - `enableSessionForAPIKeys: false`、`enableMetadata: false`、`disableKeyHashing: false`（SHA-256 哈希落库，无明文）。
   - **显式调整默认限流（且不启用核心数据库限流表）**：核查 `key/package/dist/index.mjs:2375-2379` 发现插件默认限流为 **每把 Key 10 次 / 24 小时**（`timeWindow: 86400000, maxRequests: 10`），会导致单次 MCP 握手 + 分页 `tools/list` + `tools/call` 立即触发 `429`。本 ADR 显式决定配置为 `rateLimit: { enabled: true, timeWindow: 60_000, maxRequests: 600 }`（每把 Key 每分钟 600 次，支持通过服务端环境变量 `NUXT_AUTH_API_KEY_RPM` 调整；超限返回 HTTP `429` + `Retry-After`）。该限流仅使用 `business.auth_api_key` 插件列，**不启用** Better Auth 核心的 `rateLimit.storage = 'database'`（见 `core/package/dist/db/get-tables.mjs:33,283`），故五表方案不含第 6 张核心限流表。
   - **HTTP 分派层方法/路径允许清单 + `disabledPaths` 双重收口**：核查 `auth/package/dist/api/index.mjs:130-140, 169-171` 发现 Better Auth 核心路由器仍会注册 `updateUser`、`deleteUser`、`changeEmail`、`requestPasswordReset`、`listSessions`、`listUserAccounts`、`unlinkAccount`、`setPassword` 等端点，且 `disabledPaths` 仅做精确路径匹配。因此除在 `disabledPaths` 关闭 `/sign-up/email` 与全部 `/api-key/*` 路由（`/api-key/create`、`/api-key/delete`、`/api-key/get`、`/api-key/list`、`/api-key/update`）外，必须在 `/api/auth/**` 的 HTTP 分派入口处显式执行**方法 + 路径允许清单**，仅放行以下 7 个端点，其余一律返回 `404`：
     - `POST /api/auth/sign-in/email`
     - `GET /api/auth/get-session`
     - `POST /api/auth/sign-out`
     - `POST /api/auth/change-password`（核查 `auth/package/dist/api/routes/update-user.mjs:161-176`：`changePassword` 仅当 `body.revokeOtherSessions` 为真时才删除其他会话，故必须由服务端钩子/分派层强制注入 `revokeOtherSessions: true`，禁止客户端省略或置 `false`）
     - `POST /api/auth/revoke-session`（仅接受公开 `session.id`，服务端按 `user_id = currentUser.id` 归属校验并保持 `session.token` 私密；非本人或不存在返回 `404`，撤销当前会话时同步清除浏览器 Cookie）
     - `POST /api/auth/revoke-sessions`
     - `GET /api/auth/ok`
   - 同时配置 `emailAndPassword: { enabled: true, disableSignUp: true }` 与 `databaseHooks.user.create.before` 双重兜底拒绝一切外部注册。
3. **密钥、会话与 CSRF**：
   - 使用 `NUXT_BETTER_AUTH_SECRET`（≥32 字节高熵随机串），支持 `BETTER_AUTH_SECRETS` 版本化无损轮换，不硬编码 `secret`/`baseURL`。
   - 会话全量持久化在 `business.auth_session`，**不启用**可绕过数据库检查的长时无状态 `cookieCache`，确保封禁/撤销/改密后下一次请求立即 `401`。默认 7 天有效期、24 小时滑动续期，Cookie 为 `HttpOnly`、`SameSite=Lax`、`Path=/`、生产/HTTPS 强制 `Secure`。
   - `auth_session.ip_address` 与 `user_agent` 最小化采集：不记录不可信 `X-Forwarded-For` 原始头，仅记录经服务端脱敏/截断（UA ≤ 256 字符）或按配置留空，随会话过期/删除同步清除。
   - 浏览器会话发起的写请求（`POST`/`PUT`/`PATCH`/`DELETE`，含 `/api/uploads` tus）必须通过统一同源 CSRF 校验（`Sec-Fetch-Site` 若存在须为 `same-origin`，且 `Origin` 须精确匹配服务端预期 origin 或 `trustedOrigins` 白名单，缺失/不匹配返回 `403`）；Bearer / `X-API-Key` 非浏览器请求不依赖 Cookie，跳过浏览器 `Origin` 校验。

---

## 4. 受控初始化、动作级 API Key 权限与凭据冲突规则

### 4.1 首位管理员初始化与后续受控开通/恢复 CLI（`scripts/admin-auth.mjs`）

以下是 `#948` 在持有 PostgreSQL 连接的受控服务端终端提供的命令，区分**首位初始化**与**后续按人开通/恢复**。[#958 的后续决定](2026-12-07-admin-account-management.md)授权由 `#959` 实施受控浏览器管理，首位初始化与应急恢复仍由运维执行：

1. **`bootstrap --email <email> --name <name>`（仅首位初始化）**：
   - 密码仅接受 TTY 隐藏输入或一次性文件描述符，使用 Better Auth 内置 scrypt 哈希写入 `business.auth_account`（`provider_id = 'credential'`, `account_id = user.id`），严禁进入 Git、日志或 stdout。
   - **并发防双建**：在事务内先获取 `pg_advisory_xact_lock`，锁内检查 `SELECT COUNT(*) FROM business.auth_user WHERE role = 'admin'`；若已存在任意管理员则幂等拒绝（返回非零码并提示后续增设请显式使用 `create-admin`），确保冷启动并发调用 `bootstrap` 不会重复建号。
2. **`create-admin --email <email> --name <name>`（后续受控开通独立管理员账号）**：
   - 面向第二位及后续日常使用/开发人员按人开通独立 `role = 'admin'` 实名账号；受 `business.auth_user.email UNIQUE` 约束防重邮箱；密码同样仅接受 TTY 隐藏输入或一次性文件描述符，写入 scrypt 哈希。
3. **`reset-password --email <email>`**：校验目标账号存在且为 `admin`，更新该目标账号密码哈希并在同一事务中清空其全部 `business.auth_session`（不影响其他管理员会话）。
4. **`disable-admin --email <email>` / `enable-admin --email <email>`**：
   - `disable-admin` 置目标账号 `banned = true` 并同步删除其全部 `auth_session`、将其名下（`reference_id = target.id`）的 `auth_api_key.enabled` 置 `false`（不影响其他管理员账号）。
   - `enable-admin` 直接在库中解除目标管理员账号封禁（`banned = false`），确保即使所有管理员均被封禁仍可通过受控运维终端按目标账号恢复。
5. **`revoke-sessions --email <email>` / `list-api-keys [--email <email>]` / `revoke-api-key --id <id>` / `create-api-key --email <email> --name <name> --preset <preset> [--expires-days <n>]`**：按目标账号或指定 `keyId` 提供离线签发、巡检与跨账号应急吊销能力。
6. 上述 CLI 全部向 `runtime_logs.log_events` 写入 `source = 'auth'` 的脱敏审计日志（仅记操作类型、目标 `userId`/`keyId` 与结果）。

### 4.2 动作级 API Key 权限与高敏入口隔离

为避免单把 `rest` / `mcp` 密钥同时持有业务采集、清空日志与读取外部凭据原值的无界权限，将 `@better-auth/api-key` 的 `permissions` 字段严格定义为上游支持的 `Record<string, string[]>` 资源-动作对象（`key/package/dist/index.mjs:1707-1711`），区分**传输面**与**业务动作集**：

| 权限域（Resource） | 允许动作（Actions） | 覆盖范围 |
|---|---|---|
| `surface` | `'rest'`, `'mcp'` | 允许接入的传输协议面 |
| `business` | `'read'`, `'write'` | 业务查询（企业/名录/证据/平台档案/经济指标/线索名单/字典/解析结果读）与业务写入（预检/提交/更正/补充/别名与资料维护/解析与事件同步写） |
| `files` | `'read'`, `'write'` | 文件列表/元数据/下载/同步导出/`GET /api/pdf-pages`（含 PNG 页图）与文件登记/维护/恢复/OCR 写回/分段写回/tus 上传/`POST /api/pdf-pages` |
| `jobs` | `'read'`, `'write'` | 任务中心/任务状态/定时任务视图/SSE/任务产物下载/批次与差异快照查询与任务提交/取消/重试（含原地重开） |
| `logs` | `'read'` | 日志列表/详情/策略查看（仅只读；清理与策略修改不向 API Key 开放） |

**高敏入口边界（严格仅管理员浏览器会话可访问，API Key 一律返回 `403`）**：
- **API Key 管理**（`GET /api/settings/api-keys`、`POST /api/settings/api-keys`、`DELETE /api/settings/api-keys/:id`）：仅允许**浏览器管理员会话 + 同源 CSRF**（或离线运维 CLI），且 UI 端点严格按**当前登录管理员归属**（`reference_id = session.user.id`）隔离——列表仅返本人名下密钥，撤销仅允许撤销本人名下密钥（越权或不存在返回 `404`/`403`），跨账号密钥吊销由受控 CLI `revoke-api-key --id <id>` 或 `disable-admin --email <email>` 处理。
  - **服务端签发契约（`key/package/dist/index.mjs:778-790`）**：上游 `createApiKey` 会将携带 `request` 或 `headers` 的调用视为客户端请求并拒绝 `permissions`/`rateLimit*` 等服务端字段（抛 `BAD_REQUEST` / `SERVER_ONLY_PROPERTY`）。因此 `POST /api/settings/api-keys` 必须先独立完成 Session 与同源 CSRF 校验，再以已验证的 `userId: session.user.id` 与服务端预设映射出的 `permissions` **服务端直调 `auth.api.createApiKey({ body: { userId, name, prefix, expiresIn, permissions } })`，严禁转发浏览器 `headers` 或 `request`**。**禁止浏览器直接提交任意 `permissions` JSON**；明文 Key 仅在创建响应中展示一次（强制 `Cache-Control: no-store`，不落日志），列表与详情仅返回 `id`、`name`、`start`、`prefix`、预设/权限摘要、`expiresAt`、`lastRequest`、`enabled`。
- **外部服务凭据管理与明文展示**（`GET/PATCH/DELETE /api/settings/credentials`、`POST /api/settings/credentials/:key/reveal`）：仅允许**浏览器管理员会话**（写与 `reveal` 须同源 CSRF）。自动化客户端与后台任务不需要通过 HTTP 拉取外部凭据原值（后台任务在执行期由服务端内部直接读库）。
- **日志清理与策略修改**（`POST /api/logs/clear`、`PATCH /api/logs/policy`、`clear_runtime_logs`、`set_runtime_log_policy`）：**仅允许管理员浏览器会话**（REST 写须同源 CSRF）；封闭的 API Key 预设集合不签发日志管理写权限，任何 API Key 调用均返回 `403`。

**服务端受控 API Key 预设集合**（日常采集仅需最小动作集）：

| 预设名 | 服务端签发的 `permissions` 对象 | 典型用途 |
|---|---|---|
| `mcp_readonly` | `{"surface":["mcp"],"business":["read"],"files":["read"],"jobs":["read"]}` | 只读 MCP 检索与核验代理（仅限 `/mcp`；请求 REST 链接返回 `403`） |
| `mcp_ingestion` | `{"surface":["mcp"],"business":["read","write"],"files":["read","write"],"jobs":["read","write"]}` | 日常名录清洗、OCR 写回、线索名单导入与平台查询代理（仅限 `/mcp`；**不可**清日志、改日志策略、取外部凭据原值、管理 API Key） |
| `rest_readonly` | `{"surface":["rest"],"business":["read"],"files":["read"],"jobs":["read"]}` | 只读 REST 脚本、文件/页图回读与核对工具 |
| `rest_automation` | `{"surface":["rest"],"business":["read","write"],"files":["read","write"],"jobs":["read","write"]}` | REST 自动化写入/导出脚本（**不可**清日志、取外部凭据原值、管理 API Key） |
| `ops_logs_read` | `{"surface":["rest","mcp"],"logs":["read"]}` | 只读日志诊断工具（跨 REST/MCP 仅可读日志） |

### 4.3 凭据解析优先级、冲突处理与 `401` / `403` / `429` 语义

`layers/core/server/utils/auth-principal.ts` 按以下确定性顺序解析主体与判定权限，避免合法但无权的请求错误触发全局 `401` 登出：

1. **双 API Key 头冲突**：同一请求同时携带 `Authorization: Bearer <k1>` 与 `X-API-Key: <k2>` 且值不同 → 直接返回 **`400` (`ambiguous_credentials`)**。
2. **显式 API Key 优先且不回退**：只要请求携带了 `Authorization: Bearer` 或 `X-API-Key`，严格按 API Key 校验（即使浏览器同时附带了 Session Cookie，也**不回退**到 Session）：
   - 调用 `auth.api.verifyApiKey({ body: { key } })`（不把细粒度 `permissions` 混入上游 `verifyApiKey`，避免上游将缺权限统一抛成 `UNAUTHORIZED` / `KEY_NOT_FOUND`，见 `key/package/dist/index.mjs:1707-1711`）。
   - 按上游实际返回契约 `{ valid, error, key }`（`key/package/dist/index.mjs:1994-2068`）处理：
     - `valid === false` 且 `error?.code === 'RATE_LIMITED'` → 返回 **`429`**；上游 `error.details.tryAgainIn` 单位为**毫秒**（`key/package/dist/index.mjs:1656, 1836, 1975`），服务端必须换算为整数秒写入响应头 `Retry-After: String(Math.max(1, Math.ceil(tryAgainIn / 1000)))`。
     - 其他 `valid === false`（无效、已撤销 `enabled=false`、已过期）或 `key === null` → 返回 **`401`**。
   - 立即按 `key.referenceId` 回查 `business.auth_user`，若持有人不存在、`role !== 'admin'` 或 `banned === true` → **`401`**。
   - **禁止二次 `JSON.parse`**：上游 `verifyApiKey` 在返回前已通过 `safeJSONParse` 将 `key.permissions` 解析为 `Record<string, string[]> | null` 对象（`key/package/dist/index.mjs:2058`）。服务端直接校验其是否为合法 `Record<string, string[]>` 对象；若为 `null`、空对象或非预期结构，一律按**无任何动作权限**处理（后续动作鉴权返回 `403`）。
3. **浏览器会话校验**：未携带 API Key 头时，调用 `serverAuth().api.getSession({ headers })` 直查 `business.auth_session` 与 `business.auth_user`：
   - 无会话、已过期、已撤销、非 `admin` 或 `banned === true` → **`401`**（对受保护入口）；对允许匿名的入口返回 `{ type: 'anonymous' }`。
4. **动作级鉴权（`authorizePrincipal(principal, { surface, permission, requireSession? })`）**：
   - 主体有效但仅具错误传输面（如 `rest` Key 调 `/mcp`、仅含 `surface:mcp` 的 Key 调 REST `/api/files/**`）、缺少所需 `resource:action`（如 `mcp_readonly` 调写工具或 `difference_snapshot(action='create'|'retry')`）、或访问仅限浏览器会话的高敏入口（如 `credentials:reveal`、`api-keys` 管理、`logs/clear`、`logs/policy` 修改）→ 返回 **`403 Forbidden`**（`{ error: { code: 'forbidden' } }`，绝不返回 `401`）。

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
  - 开发态专用路径：`/__nuxt_devtools__/**`、`/__better-auth-devtools`、`GET /api/_better-auth/config`、`/__nuxt_vite_node__/**`、`/_openapi.json`、`/_scalar`（核查 `nuxt/package/dist/module.mjs:485-520`：`/__better-auth-devtools` 与 `GET /api/_better-auth/config` 仅在 `process.env.NODE_ENV !== 'production' && nuxt.options.dev && !clientOnly` 时注册；`/api/_better-auth/sessions`、`/api/_better-auth/users`、`/api/_better-auth/accounts` 另需 `hasHubDb` 才注册，本项目采用直连 PostgreSQL/Drizzle 而非 NuxtHub DB，故上述三组辅助 API 在开发与生产均**不注册**；生产构建中 `openapi-prod-guard.ts` 对 `/_openapi.json` 与 `/_scalar` 强制返回 `404`）。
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
- **目录全部分页与 `x-mcp-tools` 过滤**：`tools/list`（首页及任意 `nextCursor`）按当前主体实际拥有的动作权限动态过滤可见工具（与客户端 `x-mcp-tools` 取交集；混合工具如 `difference_snapshot` 在主体具备任一合法分支权限时可见，执行期再按具体参数分支校验）。每一页必须用同一凭证重新验证，且分页 `cursor` 绑定当前主体已授权工具集的权限指纹：
  - 撤销 Key 或封禁账号后持旧 `cursor` 请求下一页 → 立即返回 HTTP **`401`**；
  - 主体降权后持旧 `cursor` 请求下一页 → 权限指纹不匹配，**立即拒绝旧游标**（返回无效游标错误要求从首页重查，绝不返回已失权工具或不一致切片）；
  - 验收时逐页沿 `nextCursor` 汇总全部工具名并与当前主体动作权限逐项核对。
- **批量请求、执行期复核与参数级权限**：
  - JSON-RPC 批量请求（数组）对**每一条**子请求独立执行主体与工具动作权限校验，禁止通过合法只读调用混夹写工具绕过。
  - `tools/call` 在 `defineApplicationMcpTool` 执行期再次复核当前主体对该工具（及参数分支）所需动作的许可（复用与 REST 相同的判定函数），并按 §2.1 在预检/哈希前注入可信 `actor`。
  - **参数级权限分支显式对齐**：
    - `get_roster_evidence` 与 `get_official_event`（`layers/sme-roster/server/mcp/tools/get_roster_evidence.ts:10-15`、`get_official_event.ts:10-15`）：默认视图与 `official=latest|history` 分支统一要求有效 `mcp` + `business:read`（保留既有脱敏、分页与 `maxBytes` 边界）。
    - `difference_snapshot`（`layers/sme-roster/server/mcp/tools/difference_snapshot.ts:7`）：按 `action` 参数分判——`action='read'` 需 `mcp` + `jobs:read`，`action='create'` 与 `action='retry'` 需 `mcp` + `jobs:write`（目录过滤与执行期共用同一规则；`mcp_readonly` 调 `read` 成功、调 `create`/`retry` 返回 `403`）。
  - **MCP 工具返回 REST 下载/页图链接的跨面边界**：`list_page_images` 与 `get_file` 等工具返回的下载/页图 URL 指向 REST 入口（`/api/files/**` 或 `/api/pdf-pages`，需 `rest` + `files:read`）。**严格保持传输面隔离**：仅持 `surface: ['mcp']` 的 Key（如 `mcp_readonly`、`mcp_ingestion`）在 MCP 成功列出页图或元数据后，用同一把 MCP-only Key 请求返回的 REST URL **必须返回 `403 Forbidden`**；跨面回读成功由**管理员浏览器 Session** 或显式同时授予 `rest` 与 `mcp` 及 `files:read` 的凭证（或另行使用 `rest_readonly` Key）验证，且对应凭证撤销后凭原 URL 回读立即返回 **`401`**。
- **受保护资源与提示（含隔离 fixture 验收）**：当前生产目录虽为 0 个注册 Resource/Prompt，但守卫必须完整覆盖 `resources/list`、`resources/templates/list`、`resources/read`、`prompts/list`、`prompts/get`；`#951` 验收须使用**仅限测试环境的隔离 Resource/Template Fixture** 证明资源列表、模板分页与 `resources/read` 按 URI 权限复核生效（空目录只能证明零注册，不能证明授权有效）。

### 5.4 后台任务执行归属、原地重试、取消与定时调度隔离（`#952`）

核查 `server/scheduling/dispatch-task.ts`、`server/scheduling/scheduled-jobs.ts`、`layers/core/server/utils/job-runner-postgres.ts:28-98`、`layers/core/server/utils/job-store-postgres.ts:145-202`、`task-center-postgres.ts:113-118`、`layers/sme-roster/server/utils/platform-batch-query-postgres.ts:153,221-241` 与 `layers/sme-roster/server/utils/difference-snapshot.ts:199-239` 后，确认当前代码库的真实写路径与重试语义：

1. **真实新建写路径有两条**：一是经 `stageJob(tx, input)` → `createPostgresJob(tx, ...)`；二是 `difference-snapshot.ts:234` 的 `action='create'` 直接调用 `createPostgresJob(tx, ...)`。因此**必须在 `createPostgresJob` 底层入口即强制要求显式 `initiator`**（`stageJob` 透传），防止任何绕过 `stageJob` 的新任务漏写归属。
2. **现有两条重试路径均为原地重开（`reopenJob`），不新建后继任务行**：
   - `platform-query-batch`（`POST /api/task-center/:id/retry`、`POST /api/platform/batches/:batchId/retry`、MCP `retry_platform_batch`）：在事务中以原 `id` 调用 `reopenJob`（`platform-batch-query-postgres.ts:234`），复用原 `batchId`、`itemIds`、`result` 检查点与 `platform_batch_segment` 分段数据，返回原 `batchId`。
   - `difference-snapshot`（`POST /api/roster/difference-snapshots` `action='retry'`、MCP `difference_snapshot(action='retry')`）：校验原 `params.backup` 备份文件 SHA-256 与终态后，以原 `id` 调用 `reopenJob`（`difference-snapshot.ts:216`），复用原任务成功页断点与备份回执，返回原 `jobId`（该种类不实现 `taskCenter.retry`，故 `POST /api/task-center/:id/retry` 继续返回 `409`）。
   - 因此，**本批不引入无消费者的 `retry_of_job_id` 列**，避免在同一行自指 `retry_of_job_id` 或覆盖首次发起人；改为在 `business.job` 上严格区分「首次发起人（不可变）」与「最近一次原地重试授权人（`last_reopened_by_id` / `last_reopened_via`）」，并在每次原地重试时同步向 `runtime_logs.log_events`（`source='task'`）写入关联原 `taskId`（及 `batchId`）的单次重试审计事件。任务表持久保存首次发起人与最近重试人。中间各次重试的可追溯范围取决于运行日志的过滤、写入和保留策略。
   - **与未来「新建后继任务行」路径的边界**：当前 7 类任务均无新建后继 `business.job` 行的重试实现；若后续批次（如第三批同步任务）确需采用「另建执行行」而非原地 `reopenJob`，须在对应立项中一并设计稳定业务批次号与执行号的映射、读回契约与并发重试去重，并另行提请新增 `retry_of_job_id` 列。

| 触发路径 | `business.job` 归属列写入 | 获准任务来源 | Runner 实际执行主体 (`ctx.executionPrincipal`) | 领取/执行期复核与撤权策略 |
|---|---|---|---|---|
| **管理员新建任务**（`POST /api/jobs`、导出/批次路由、`difference-snapshot` `action='create'`、业务事务 `stageJob`） | `createPostgresJob` 强制写入 `initiated_by_type='admin'`, `initiated_by_id=<userId>`, `initiated_via='session' \| 'api_key'`；`last_reopened_by_id=NULL`, `last_reopened_via=NULL`（`initiated_by_*` 写入后**不可变**） | 仅已登记 `JobSpec`；**拒绝** `clientRequestId` 以 `schedule:` 开头（返回 `400`） | `{ type: 'job_worker', id: 'worker:' + kind, via: 'job_runner', initiatedBy: { type: 'admin', id: initiatedById, via: initiatedVia } }` | 领取排队任务前复核有效授权账号（此处为 `initiated_by_id`）：若账号已 `banned=true` 或 `role !== 'admin'`，阻止执行并置终态 `failed`（`errorCode='initiator_revoked'`，写 `source='auth'` 审计）。**【用户已确认决策】**：仅单把 API Key 被撤销时，立即拒绝该 Key 的一切新请求（`401`），但已受理排队任务按原计划继续执行，管理员仍可按需在任务中心取消（故不新增 `initiated_by_key_id` 列） |
| **管理员原地重试（`reopenJob`）**（`platform-query-batch` 与 `difference-snapshot` `action='retry'`） | **保持原 `initiated_by_*` 原值不变**（含历史行三列全 `NULL`）；在同一事务更新 `last_reopened_by_id=<重试管理员 userId>`, `last_reopened_via='session' \| 'api_key'`；另写 `runtime_logs.log_events`（`source='task'`, `operation='platform.batch.retry' \| 'difference.snapshot.retry'`, `taskId`, `actor`）记录当次重试动作 | 仅允许已实现原地重试的 `platform-query-batch` 与 `difference-snapshot`（保留原批次/子项/检查点/备份校验语义）；`roster_export_cleanup` 保持不支持 `taskCenter.retry`（`409`） | `{ type: 'job_worker', id: 'worker:' + kind, via: 'job_runner', initiatedBy: (原 initiated_by_* 或 { type: 'unknown' }), reopenedBy: { type: 'admin', id: lastReopenedById, via: lastReopenedVia } }` | 领取排队任务前复核**当次重试授权账号**（`last_reopened_by_id`）：若该重试管理员账号已 `banned=true` 或非 `admin`，阻止执行并置 `failed`（`errorCode='initiator_revoked'`）；若原首次发起人为历史未知（`NULL`）或原发起人已离职封禁但当次由有效管理员重新触发 `reopenJob`，按当次有效授权人放行执行 |
| **定时调度触发**（`dispatchScheduledJob`） | `initiated_by_type='service'`, `initiated_by_id='scheduler:' + kind`, `initiated_via='nitro_schedule'`；`last_reopened_by_*` 为 `NULL` | 仅 `AppModule.jobKinds` 显式声明 `schedule` 的种类（当前 `roster_export_cleanup`），独占 `schedule:<iso>` 去重命名空间 | `{ type: 'service', id: 'scheduler:' + kind, via: 'nitro_schedule' }` | Runner 执行前二次校验 `initiated_by_id === 'scheduler:' + kind` 且 `kind` 在 `AppModule.jobKinds` 声明了 `schedule`；不依赖任何人类账号；只读部署（`NUXT_DB_READONLY=1`）停用触发 |
| **历史未知行（无新授权恢复）** | 迁移前存量行 `initiated_by_*` 三列全 `NULL` 且 `last_reopened_by_*` 两列全 `NULL`（**不回填**，不按旧请求键或姓名猜测） | 禁止无新授权直接执行 | 不执行 | 若此类未获新授权的历史行处于 `queued` 或异常恢复态，Runner 在领取阶段**显式拒绝执行**并置终态 `failed`（`errorCode='initiator_unknown'`，写 `source='auth'` 审计）；仅当管理员显式经上述 `reopenJob` 重新授权后方可执行 |

- **定时查询与去重命名空间隔离**：`server/scheduling/scheduled-jobs.ts:27-32` 的 `lastScheduledRun` 改为按 `kind` + `initiated_by_type = 'service'` + `initiated_via = 'nitro_schedule'` 筛选，不再依赖 `request_key LIKE 'schedule:%'`；通用 HTTP 提交禁止使用 `schedule:` 前缀 `clientRequestId`，彻底杜绝手动提交污染定时记录或抢占去重槽位。
- **任务取消审计**：`POST /api/task-center/:id/cancel` 与 `DELETE /api/jobs/:id` **保留原任务的 `initiated_by_*` 与 `last_reopened_by_*` 不变**，另向 `runtime_logs.log_events`（`source='task'`）记录本次取消操作者（`actor: { type: 'admin', id, via }`、`taskId`、`operation: 'job.cancel'`）。
- **SSE 重连与产物下载**：`GET /api/task-center/events` 建立与每次断线重连均须实时校验 `rest` + `jobs:read`（仅发刷新信号，无业务载荷）；撤权后重连与快照回读立即返回 `401`。

### 5.5 日志端到端审计链与登录前诊断边界（`#953`）

核查 `layers/core/lib/logging/contract.ts:2`、`privacy.ts:94-120` 与 `client-log-intake.ts:22-24` 后，将 `#953` 确定为一条完整贯通的链路：

1. **枚举与类型扩展**：在 `LOG_SOURCES`（`contract.ts:2`）中新增 `'auth'` 与 `'log'`（避免 `privacy.ts:98` 将认证/日志管理审计静默归入 `'system'`），同步更新 `policy.ts` 默认采集配置与 `service.ts` 筛选白名单。
2. **脱敏主体投影（覆盖 `admin` / `service` / `job_worker` / `anonymous`）**：在 `LogEvent` 类型与 `safeLogEvent()`（`privacy.ts:94`）中新增受控白名单字段：
   ```ts
   actor?: {
     type: 'admin' | 'service' | 'job_worker' | 'anonymous'
     id?: string
     via?: 'session' | 'api_key' | 'nitro_schedule' | 'job_runner'
     initiatedByType?: 'admin' | 'service'
     initiatedById?: string
     reopenedById?: string
   }
   ```
   仅允许枚举 `type`/`via`/`initiatedByType` 与符合内部标识符正则的 `id`/`initiatedById`/`reopenedById`，绝不接受自由文本、邮箱、姓名或密钥。后台 Worker 运行日志通过 `actor.type = 'job_worker'`、`actor.id = 'worker:' + kind`、`actor.via = 'job_runner'` 配合 `initiatedByType`/`initiatedById`/`reopenedById` 与顶层 `taskId`（及 `batchId`），同时完整保留 worker 身份、首次发起人、当次重试人与任务关联；定时任务运行日志记录 `actor: { type: 'service', id: 'scheduler:' + kind, via: 'nitro_schedule' }` + `taskId`。落库继续写入 `runtime_logs.log_events.detail` JSON，**不改表、不增列、不增索引**。
3. **统一动作分发**：HTTP（`GET /api/logs`、`GET /api/logs/:id`、`GET/PATCH /api/logs/policy`、`POST /api/logs/clear`）与 MCP（5 个 `runtime_log` 工具）共用 `dispatchLogAction(service, action, input, principal)`：
   - 读操作（列表/详情/策略查看）校验 `logs:read`（允许浏览器管理员 Session 或具备 `logs:read` + 对应传输面的 API Key）；
   - 写操作（清理/策略修改）严格要求**管理员浏览器会话**（REST 写另须同源 CSRF；API Key 一律 `403`）；
   - 返回结论在 HTTP 与 MCP 间完全一致，并在读回视图中透出 `actor` 字段（历史缺 `actor` 事件保持未知，不回填）。
4. **匿名登录前诊断入口（`POST /api/logs/client`）**：
   - 保留现有 `readClientBody`（4096 字节上限、`application/json`、`identity` 编码）与双层限流（进程级 120/min、连接级 30/min）及数组长度 `1..8` 限制（`client-log-intake.ts:22`）。
   - 已认证管理员：允许已登记业务页面的全部合法分类事件，写入 `actor: { type: 'admin', id, via }`。
   - 匿名请求：必须通过同源 `Origin` 校验，并**逐项检查数组中全部 `1..8` 条事件**——只有**每一条**都满足 `page === 'login'` 且 `kind IN ('vue_error', 'interaction_failure', 'unhandled_rejection')`（拒绝 `library_signal` 及任何非 `login` 页面）才予受理并记 `actor: { type: 'anonymous' }`；**若批次中混入任意非法条目，整批返回 `401`（零部分落库）**。
5. **严禁明文泄露**：认证、凭据管理、API Key 签发/撤销、日志策略变更与清理事件写入 `source='auth'` / `source='log'`，仅含内部主体、动作、结果与 `requestId`/`taskId`，严禁记录密码、Cookie、Session Token、API Key 明文、`Authorization` 头或个人敏感信息。

---

## 6. 存量凭证一次切换、即时撤销与安全回退（`#954` 隔离演练依据）

严格遵循 [平台底座 ADR](2026-11-17-platform-core-and-business-modules.md) §变更规则（`2026-11-17-platform-core-and-business-modules.md:70-74`「**一次切换，不留兼容层，不做旧 key 回退**」）与 [PostgreSQL 19 ADR](2026-11-20-postgresql-migration.md) §切换（`2026-11-20-postgresql-migration.md:17,32`）：**不引入** `NUXT_AUTH_LEGACY_TOKEN_FALLBACK` 或 `admin:legacy-env-token` 过渡分支。

### 6.1 一次切换步骤

1. **前置对齐**：盘点所有现有自动化调用方与 MCP 客户端（日常运维与开发代理），确认各自归属管理员账号与所需的最小 API Key 预设（§4.2）。
2. **冻结与备份**：限制外部入口接入（仅维护通道可达），排空在途后台任务并暂停定时调度生产者与业务写入；使用 PostgreSQL 19 官方 `pg_dump -Fc` 备份完整目标库并记录 SHA-256（作为冻结点基准）。
3. **升级与实名换发**：
   - 应用获准的 5 张 `business.auth_*` 表与 `business.job` 5 列迁移；
   - 部署含 `NUXT_BETTER_AUTH_SECRET`（及可选 `NUXT_POSTGRES_AUTH_URL`）的新版本镜像，**同步移除** `NUXT_API_TOKEN` 与 `NUXT_MCP_TOKEN`；
   - 执行 `scripts/admin-auth.mjs bootstrap` 建立首位管理员，按需通过 `scripts/admin-auth.mjs create-admin` 为其余日常使用/开发人员各自建立独立实名管理员账号，再按预设签发实名绑定的新 API Key 并更新全部调用方配置。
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
   - 若需保留切换后新写入并仅回退应用镜像至 `720832ed`：① 先收紧入口、排空在途任务并暂停定时调度与业务写入；② 确认 13 张审计表均沿用兼容格式且 `business.job` 5 个新增可空列不影响 `720832ed` 查询；③ 清空全部 `business.auth_session` 与禁用全部 `business.auth_api_key`；④ 重新生成新的旧版 `NUXT_API_TOKEN`/`NUXT_MCP_TOKEN`（不复用旧值），仅在受限网络下重启 `720832ed` 并复核数据完整性。
   - 若确需连同数据库退回冻结点：必须先导出/人工评估切换后的业务增量写入，明确接受回退到冻结点备份的写入损失或另行规划重放，方可 `pg_restore`。
3. **演练隔离约束**：`#954` 仅在隔离环境（独立库与独立容器）演练启用、换发、撤销与上述回退步骤，**不操作生产环境**。

---

## 7. 拟建表结构、列变更、索引与最终存储审批清单

严格依据 [存储与表结构约束](../agents/storage-restraint.md)：**以下 5 张新表（`business.auth_*`）已获用户明确批准，由 `#948` 实施迁移**；`business.job` 新增 5 列未超过「单表 5 列」阈值，已随本批清单批准，由 `#952` 实施。所有表名均采用业务术语，无 Issue 编号后缀，无 `legacy_*`/`witness_*` 过渡表，不启用 Better Auth 核心数据库限流表（无第 6 张表）。

> **通用映射约定**：
> - 所有 `id` 主键为 `text PRIMARY KEY`。
> - 所有日期时间列在 PostgreSQL 中统一采用 `timestamptz`（上游 Drizzle 生成器默认 `timestamp`；本项目选 `timestamptz` 以消除时区漂移，读写统一 UTC 并在 `#948` 覆盖会话与 API Key 到期边界测试）。
> - 列名后的 `?` 表示物理表允许 `NULL`；标 `NOT NULL` 表示物理表非空；**【项目约束】** 标注本项目在上游基础上的额外约束；物理 `DEFAULT` 与插件/适配器创建期赋值逐列显式区分。

### 7.1 拟新增表（5 张，归属 `core` layer、`business` schema — **已获用户批准**）

| 序号 | 表名 / 逻辑模型 | 完整物理列、类型与上游/项目约束 | 索引 | 实际读写 UI / API / CLI 路径 |
|---|---|---|---|---|
| 1 | `business.auth_user`<br>（`user`） | `id text PK`<br>`name text NOT NULL`<br>`email text NOT NULL UNIQUE`<br>`email_verified boolean NOT NULL DEFAULT false`<br>`image text` (`?`)<br>`created_at timestamptz NOT NULL`<br>`updated_at timestamptz NOT NULL`<br>**【项目 `additionalFields` 与约束（替代 `admin()` 插件）】**：<br>`role text NOT NULL DEFAULT 'user' CHECK (role IN ('admin','user'))`<br>`banned boolean NOT NULL DEFAULT false` | 主键 `id`、`email` 唯一索引（**无全库单管理员唯一索引**，支持每人独立实名管理员账号） | 写：运维 CLI `scripts/admin-auth.mjs`（`bootstrap` / `create-admin` / `disable-admin` / `enable-admin`）；<br>读：`/api/auth/sign-in/email`、`/api/auth/get-session`、服务端 `resolveAuthPrincipal()`、`databaseHooks.session.create.before`、`job-runner-postgres.ts` 领前账号复核、`/login` |
| 2 | `business.auth_session`<br>（`session`） | `id text PK`<br>`token text NOT NULL UNIQUE`<br>`user_id text NOT NULL REFERENCES business.auth_user(id) ON DELETE CASCADE`<br>`expires_at timestamptz NOT NULL`<br>`created_at timestamptz NOT NULL`<br>`updated_at timestamptz NOT NULL`<br>`ip_address text` (`?`，最小化采集/可留空)<br>`user_agent text` (`?`，截断 ≤256 字符/可留空)<br>*(未启用 `admin()` 插件，故**无** `impersonated_by` 列)* | 主键 `id`、`token` 唯一索引；<br>`auth_session_user_id_idx (user_id)` | 写：`/api/auth/sign-in/email`、`/api/auth/sign-out`、`/api/auth/revoke-session`、`/api/auth/revoke-sessions`、`/api/auth/change-password`、运维 CLI（`reset-password` / `disable-admin` / `revoke-sessions`）；<br>读：`/api/auth/get-session`、服务端 `resolveAuthPrincipal()` |
| 3 | `business.auth_account`<br>（`account`） | `id text PK`<br>`account_id text NOT NULL`<br>`provider_id text NOT NULL`<br>`user_id text NOT NULL REFERENCES business.auth_user(id) ON DELETE CASCADE`<br>`password text` (`?`，scrypt 哈希)<br>`access_token text` (`?`)<br>`refresh_token text` (`?`)<br>`id_token text` (`?`)<br>`access_token_expires_at timestamptz` (`?`)<br>`refresh_token_expires_at timestamptz` (`?`)<br>`scope text` (`?`)<br>`created_at timestamptz NOT NULL`<br>`updated_at timestamptz NOT NULL`<br>*(注：上游邮箱登录固定查 `provider_id='credential'` 且 `account_id=user.id`；6 个 OAuth 列按核心模型保留可空，不启用 OAuth)* | 主键 `id`；<br>`auth_account_user_id_idx (user_id)`；<br>**【项目唯一约束】** `UNIQUE (provider_id, account_id)` | 写：运维 CLI `scripts/admin-auth.mjs`（`bootstrap` / `create-admin` / `reset-password`）、`/api/auth/change-password`；<br>读：`/api/auth/sign-in/email` |
| 4 | `business.auth_verification`<br>（`verification`） | `id text PK`<br>`identifier text NOT NULL`<br>`value text NOT NULL`<br>`expires_at timestamptz NOT NULL`<br>`created_at timestamptz NOT NULL`<br>`updated_at timestamptz NOT NULL`<br>*(全部 6 列上游均为必填，见 `core/package/dist/db/get-tables.mjs:58-94`。说明：未配置 `secondaryStorage` 时为 Better Auth 核心必备表，不为省一张表引入 Redis；本批不开放自助注册/邮箱验证/自助找回流程，该表平时为空，启动与定时清理删除 `expires_at < now()` 行)* | 主键 `id`；<br>`auth_verification_identifier_idx (identifier)` | Better Auth 核心内部校验流程（本批无公开写端点）；到期行清理 |
| 5 | `business.auth_api_key`<br>（`apikey`，`@better-auth/api-key@1.7.29`） | **全部 22 列（含插件创建对象必写的 8 个限流/配额列，见 `key/package/dist/index.mjs:862-884, 2160-2348`）**：<br>`id text PK`<br>`config_id text NOT NULL DEFAULT 'default'`<br>`name text` (`?`)<br>`start text` (`?`，前缀展示)<br>`reference_id text NOT NULL` **【项目 FK：`REFERENCES business.auth_user(id) ON DELETE CASCADE`】**<br>`prefix text` (`?`)<br>`key text NOT NULL`（SHA-256 哈希，无明文）<br>`refill_interval integer` (`?`)<br>`refill_amount integer` (`?`)<br>`last_refill_at timestamptz` (`?`)<br>`enabled boolean NOT NULL DEFAULT true` **【项目加严 NOT NULL；物理 DEFAULT `true`】**<br>`rate_limit_enabled boolean DEFAULT true` (`?`，物理 DEFAULT `true` 且插件创建时显式写入)<br>`rate_limit_time_window integer` (`?`，**不设固定物理 DEFAULT**；由插件按 `rateLimit.timeWindow` 配置在创建时显式写入，默认 `60000` ms，避免与环境变量配置偏离)<br>`rate_limit_max integer` (`?`，**不设固定物理 DEFAULT**；由插件按 `rateLimit.maxRequests` / `NUXT_AUTH_API_KEY_RPM` 在创建时显式写入，默认 `600`)<br>`request_count integer DEFAULT 0` (`?`，物理 DEFAULT `0` 且插件创建时显式写入)<br>`remaining integer` (`?`)<br>`last_request timestamptz` (`?`)<br>`expires_at timestamptz` (`?`)<br>`created_at timestamptz NOT NULL`<br>`updated_at timestamptz NOT NULL`<br>`permissions text` (`?`，服务端生成的 `Record<string, string[]>` JSON；`verifyApiKey` 返回时已解析为对象)<br>`metadata text` (`?`，配置 `enableMetadata: false`) | 主键 `id`；<br>`auth_api_key_config_id_idx (config_id)`；<br>`auth_api_key_reference_id_idx (reference_id)`；<br>`auth_api_key_key_idx (key)` | 写：服务端受控端点 `POST /api/settings/api-keys`、`DELETE /api/settings/api-keys/:id`（均仅限浏览器管理员会话 + CSRF，按当前登录管理员 `reference_id` 归属隔离）、运维 CLI `scripts/admin-auth.mjs`（`create-api-key` / `revoke-api-key` / `disable-admin`）、API Key 验证更新计数；<br>读：`GET /api/settings/api-keys`、`/settings` 密钥管理区、运维 CLI `list-api-keys`、服务端 `resolveAuthPrincipal()` |

### 7.2 拟修改现有表（1 张，新增 5 列 ≤ 5 列 — 随批确认）

| 表名 | 拟新增列（共 5 列） | 约束（消除 PostgreSQL 三值逻辑歧义）与历史兼容 | 实际读写 UI / API 路径 |
|---|---|---|---|
| `business.job` | `initiated_by_type text` (`?`)<br>`initiated_by_id text` (`?`)<br>`initiated_via text` (`?`)<br>`last_reopened_by_id text` (`?`)<br>`last_reopened_via text` (`?`)<br>*(说明：不新增 `retry_of_job_id`——现有重试均为原地 `reopenJob` 无后继行消费者；不新增 `initiated_by_key_id`——用户已确认单把 Key 撤销保留已受理队列)* | 1. **首次发起人约束 `job_initiator_ck`**（以 `(...) IS TRUE` 强制拒绝一切部分 `NULL` 与 `UNKNOWN`，且服务主体严格等于 `'scheduler:' \|\| kind`）：<br>`CHECK (((initiated_by_type IS NULL AND initiated_by_id IS NULL AND initiated_via IS NULL) OR (initiated_by_type = 'admin' AND initiated_by_id IS NOT NULL AND length(btrim(initiated_by_id)) > 0 AND initiated_via IN ('session', 'api_key')) OR (initiated_by_type = 'service' AND initiated_by_id IS NOT NULL AND initiated_by_id = 'scheduler:' \|\| kind AND initiated_via = 'nitro_schedule')) IS TRUE)`<br>2. **原地重试授权人约束 `job_reopened_by_ck`**（同样以 `(...) IS TRUE` 拒绝部分 `NULL`）：<br>`CHECK (((last_reopened_by_id IS NULL AND last_reopened_via IS NULL) OR (last_reopened_by_id IS NOT NULL AND length(btrim(last_reopened_by_id)) > 0 AND last_reopened_via IN ('session', 'api_key'))) IS TRUE)`<br>3. 历史存量行 5 列全 `NULL`（读为未知，**不回填**，不按旧请求键或姓名猜测）；新建行必须在 `createPostgresJob` 传入有效发起人，原地重试由 `reopenJob` 仅更新 `last_reopened_by_*` 而不覆写 `initiated_by_*`。 | 写：`createPostgresJob()`（`stageJob()`、`POST /api/jobs`、`POST /api/lead-lists/exports`、`POST /api/roster/exports/current/*`、`POST /api/platform/batches`、`POST /api/roster/difference-snapshots` `action=create`、MCP `submit_platform_batch`/`difference_snapshot(create)`、`dispatchScheduledJob()`）；`reopenJob()`（`POST /api/task-center/:id/retry`、`POST /api/platform/batches/:batchId/retry`、`POST /api/roster/difference-snapshots` `action=retry`、MCP `retry_platform_batch`/`difference_snapshot(retry)`）；<br>读：`job-runner-postgres.ts`（领前复核有效授权账号与构造 `ctx.executionPrincipal`）、`scheduled-jobs.ts`、`GET /api/jobs*`、`GET /api/task-center*`、`GET /api/scheduled-tasks`、`/tasks`、`/scheduled-tasks` |

### 7.3 明确不改表 / 不增索引清单

- **`runtime_logs.log_events`**：**0 新表、0 新列、0 新索引**。该表已有 5 个显式辅助索引（`log_timestamp`、`log_level`、`log_source`、`log_operation`、`log_requestId`，见 `db/postgresql/runtime-log-indexes.sql:1-5`），另有主键及唯一约束底层索引；新事件操作人（含 `admin`/`service`/`job_worker`/`anonymous` 投影与原地重试/取消单次动作审计）写入既有 `detail` JSON 的 `actor` 字段。
- **既有 13 张业务审计表**：**0 新表、0 新列**，按 §2.1 沿用既有序列化格式并保持历史记录不可变。
- **核心数据库限流表**：**不新建**（不启用 Better Auth 核心 `rateLimit.storage = 'database'`）。
- **`scripts/shared-schema-table-owners.json`**：在 `#948` 落地迁移时将 5 张 `business.auth_*` 表登记到 `core` 名下，确保 `pnpm verify:module-boundaries` 通过。

### 7.4 简明最终存储审批清单（用户已统一批准）

| 对象 | 变更类型 | 列数 / 索引数 | 核心约束与用途 |
|---|---|---|---|
| `business.auth_user` | 新增表 | 9 列 / 2 索引（PK + `email` UNIQUE） | 独立实名管理员账号（`role`/`banned`，无单管理员索引） |
| `business.auth_session` | 新增表 | 8 列 / 3 索引（PK + `token` UNIQUE + `user_id`） | 数据库持久化浏览器会话（无 `impersonated_by`） |
| `business.auth_account` | 新增表 | 13 列 / 3 索引（PK + `user_id` + `(provider_id, account_id)` UNIQUE） | 邮箱密码 scrypt 凭据（保留核心 OAuth 可空列） |
| `business.auth_verification` | 新增表 | 6 列 / 2 索引（PK + `identifier`） | Better Auth 核心必备校验表（无公开写端点，定时清理过期行） |
| `business.auth_api_key` | 新增表 | 22 列 / 4 索引（PK + `config_id`/`reference_id`/`key`） | `@better-auth/api-key` 哈希密钥、动作 `permissions` 与每把 Key 限流 |
| `business.job` | 修改现有表 | +5 列 / 0 新索引 / +2 CHECK 约束 | `initiated_by_{type,id,via}`（不可变首次发起人）+ `last_reopened_by_{id,via}`（原地重试当次授权人）；均采用 `(...) IS TRUE` 严防部分 `NULL`；无 `retry_of_job_id`、无 `initiated_by_key_id` |

### 7.5 迁移锁风险、备份与体积验收

- **锁与耗时边界**：当前设计阶段**未执行**建表或迁移耗时实测。新增 5 张表为纯增量 DDL；`ALTER TABLE business.job ADD COLUMN` 5 个无默认值可空列在 PostgreSQL 19 中通常无需重写历史行，但仍需获取表的 `ACCESS EXCLUSIVE` 锁（新增两项 `CHECK` 约束对全 `NULL` 历史行校验合法）。上线前必须在停写/排空窗口执行并实测锁等待与迁移耗时。
- **备份与体积报告**：`#948` / `#952` 执行数据库升级前须先执行 `pg_dump -Fc` 备份并记录 SHA-256；验收报告按 [存储约束](../agents/storage-restraint.md) 附 `pg_database_size` 实测值与按总占用排列的 10 张最大表。

---

## 8. 后续子票实施切分与验收入口（`#948`–`#954`）

第 7 节存储清单经独立复核及用户批准，按以下切分实施：

- **`#948`**：安装锁定版本 `@nuxtjs/better-auth@0.3.19`、`better-auth@1.7.29`、`@better-auth/api-key@1.7.29`；落地 5 张 `business.auth_*` 迁移并登记表归属；实现 `usePostgresAuthDb()`、`server/auth.config.ts`（显式 5 表 Drizzle 映射、无 `admin()` 插件、无单管理员唯一索引、`/api/auth/**` 分派层方法/路径允许清单 + `disabledPaths`、`change-password` 服务端强制 `revokeOtherSessions: true`、API Key 600 req/min 限流）、`layers/core/server/utils/auth-principal.ts`（`verifyApiKey` 不二次 `JSON.parse`、`tryAgainIn` ms→s 换算 `Retry-After`）、受控 `/api/settings/api-keys` 端点（按当前登录管理员 `reference_id` 归属隔离、服务端直调 `createApiKey` 不转发浏览器头）与 `scripts/admin-auth.mjs`（区分首位 `bootstrap` 锁内计数检查与后续 `create-admin`，按目标 `--email` 封禁/解封/改密/撤会话）。隔离库验证多管理员独立账号、会话/封禁/撤销/到期边界、`NUXT_DB_READONLY=1` 登录读写隔离、401/403/429 与完整 MCP 额度。
- **`#949`**：配置分离后的 `routeRules`（`'/api/**': { auth: false }`、`'/mcp': { auth: false }`）、`/login` 页面（遵循 `DESIGN.md`）、`sanitizeLocalRedirect`、会话失效清缓存与只读/`403`/`401` 差异响应。真实浏览器桌面 + 390px 验证深链、刷新、错密重试、登出后退、开放重定向拦截（及未来 SSR 验收契约），核验生产态不含 `/api/_better-auth/*` 与 `/__better-auth-devtools`。
- **`#950`**：全部受保护 REST（含 `/api/settings/credentials/**` 仅会话、`/api/uploads` tus、`/api/pdf-pages` PNG 分支、文件 `GET`/`HEAD`/条件/范围下载、`POST /api/roster/difference-snapshots` 按分支校验）收敛至 `requireAdminPrincipal` + 会话写 CSRF；移除 `sameOriginBrowserAccess`；收窄 `GET /api/health`；按 §2.1 兼容全部 13 张审计表（含 `parse-maintenance-postgres.ts:237` 旧 `save_parse_result` 路径）并验证 `planHash`/`requestHash` 与旧记录回读。
- **`#951`**：改造 `server/roster-mcp-http.ts` 与 `defineApplicationMcpTool`，接入逐工具与参数分支动作权限（`get_roster_evidence`/`get_official_event`/`difference_snapshot`）、目录过滤与执行同判、`tools/list` 分页每页同凭据复验且降权后拒绝旧 `cursor`、JSON-RPC 批量逐项校验；验证 MCP-only Key 调 `list_page_images`/`get_file` 后请求返回 REST URL 返回 `403`、浏览器 Session 或双面凭证回读成功且撤权即 `401`；以隔离 Resource/Template Fixture 验收 `resources/*` 授权；验证 REST/MCP 同动作结论一致与撤销即拒。
- **`#952`**：执行 `business.job` 5 列与两项 `(...) IS TRUE` CHECK 约束迁移（含 `('admin', NULL, 'session')` 与空后缀 `'scheduler:'` 负例拦截测试）；落地 `createPostgresJob` 强制发起人（覆盖 `stageJob` 与 `difference-snapshot.ts:234`）、`reopenJob` 保留首次发起人并更新 `last_reopened_by_*` 且写单次重试审计（验收 `platform-query-batch` 与 `difference-snapshot` 两条真实原地重试路径，保持 `roster_export_cleanup` 返回 `409`）；验收 `ctx.executionPrincipal` 派生与领前复核：**撤销单把 API Key 后立即拒绝其新请求（`401`），已受理排队任务按原计划继续执行且管理员可按需取消；封禁授权账号后阻止排队任务执行（`failed`/`initiator_revoked`）；未获新授权的历史全 `NULL` 行被显式拒绝执行（`failed`/`initiator_unknown`）**；验证取消审计、定时查询隔离、SSE 重连与全量产物/文件下载撤权即拒及 `NUXT_DB_READONLY=1` 下的 `authorized`/`writable` 双判据。
- **`#953`**：扩展 `LOG_SOURCES`（`'auth'`、`'log'`）、`LogEvent.actor`（含 `job_worker` 与发起人/重试人受控投影）与 `safeLogEvent` 投影，改造 `dispatchLogAction`（读需 `logs:read`，清理/策略修改仅限浏览器管理员会话）与 HTTP/MCP 回读链路；收口 `POST /api/logs/client` 匿名批次逐条校验与混杂整批 `401` 拒绝；验证零明文凭据/PII 落库。
- **`#954`**：在隔离环境按 §6 完成一次切换（无旧 token 回退）、多实名管理员与新预设 API Key 换发、旧共享口令全量 `401`、即时撤销与两种回退路径演练（含排空定时生产者），核对全量矩阵覆盖范围，作为第三批接入旧库同步任务前的准入门禁。

---

## 9. 已确认决策与存储审批记录

### 9.1 已确认冻结的业务与工程决策

1. **单把 API Key 撤销与已受理排队任务（用户已确认）**：撤销单把 API Key 后立即拒绝其一切新请求（`401`）；已受理排队任务按原计划继续执行，管理员仍可按需在任务中心取消；Runner 领取执行前复核授权账号（`last_reopened_by_id ?? initiated_by_id`），账号已封禁则阻止执行（`initiator_revoked`）。无需在 `business.job` 新增 `initiated_by_key_id` 列。
2. **每人独立实名管理员账号**：删除全库单管理员唯一索引，保留 `email UNIQUE`；区分首位初始化 `bootstrap`（事务锁内判空）与后续受控 `create-admin`，无用户管理页面、无新角色、无新列。
3. **精简插件与高敏入口**：不启用 `admin()` 插件（改用服务端受控 `role`/`banned` 字段）；外部凭据管理/明文展示、API Key 管理、日志清理与策略修改严格仅限管理员浏览器会话（API Key 一律 `403`）。

### 9.2 用户审批记录（2026-12-06）

- **第 7 节最终存储审批清单**：批准新增 5 张 `business.auth_*` 表（`auth_user`、`auth_session`、`auth_account`、`auth_verification`、`auth_api_key`）及修改 `business.job` 新增 5 列（`initiated_by_type`、`initiated_by_id`、`initiated_via`、`last_reopened_by_id`、`last_reopened_via`）与 2 项 `CHECK` 约束。
