# 逐入口操作矩阵（#947 配套清单）

关联：[管理员认证、同步执行身份与存量凭证切换 ADR](2026-12-06-admin-auth-and-execution-identities.md)、父票 [#942](https://github.com/MangMax/ningbo-specialized-sme-platform/issues/942)、子票 `#947`–`#954`。

基线盘点版本：`origin/main` `720832edd77d4d926200a1005ba4e2833efec617`（只读全量扫描，零遗漏）。

## 覆盖总览

- **新增认证与登录入口**：Better Auth `/api/auth/**`、前端 `/login`、运维 CLI `scripts/admin-auth.mjs`（`#948` / `#949`）
- **现有服务端路由与中间件**：共 **171** 项（`root` 2、`core` 54、`economic-indicators` 8、`lead-lists` 10、`sme-roster` 97）
- **MCP 协议面与工具目录**：传输协议全方法（握手 / `tools/list` 分页 / `tools/call` / `resources/*` / `prompts/*`）+ 全部 **78** 个已注册工具（`core` 18、`sme-roster` 60，当前 0 个 Resource/Prompt）
- **前端页面**：共 **24** 个现有业务/管理页面 + 新增 `/login`
- **后台与定时任务种类**：共 **7** 类（含 1 个现存定时任务 `roster_export_cleanup`，第三批旧库同步任务沿用同一服务主体契约）

## 1. 新增认证端点、受控密钥管理与前端页面入口（`#948` / `#949`）

> **路由守卫分工**：`nuxt.config.ts` 的 `routeRules` 显式配置 `'/api/**': { auth: false }` 与 `'/mcp': { auth: false }`，避免 `@nuxtjs/better-auth` 的 `server/middleware/route-access.js` 先于业务守卫误拦 `/api/health`、`POST /api/logs/client` 及 API Key 请求；页面路由由 `app/middleware/auth.global.js` 保护，`/login` 设为 `only: 'guest'`。框架公开静态资产（`/_nuxt/**`、`/_fonts/**`、`/_ipx/**`、`/_scripts/assets/**`、`/api/_nuxt_icon/**`、`/favicon.svg`）保持匿名可读；开发态辅助路径（`/__nuxt_devtools__/**`、`/__better-auth-devtools`、`GET /api/_better-auth/config`、`/__nuxt_vite_node__/**`、`/_openapi.json`、`/_scalar`）仅开发态可用（核查 `nuxt/package/dist/module.mjs:485-520`：`/__better-auth-devtools` 与 `GET /api/_better-auth/config` 仅在 `NODE_ENV !== 'production' && nuxt.options.dev && !clientOnly` 时注册；`/api/_better-auth/{sessions,users,accounts}` 另需 `hasHubDb`，本项目未启用 NuxtHub DB 故均不注册；生产构建中 `/_openapi.json` 与 `/_scalar` 由 `openapi-prod-guard` 返回 `404`）。

浏览器认证响应在服务端按端点投影。登录、改密及会话查询的 JSON 仅返回界面所需的公开字段，排除会话 token，保留上游各条 Set-Cookie 响应头及其属性。#948 直接核验原始 HTTP 响应，并以 Cookie 完成登录后读取、会话续期和改密后的读取，验证旧会话撤销。

| 入口 | 类型 | 身份来源 | 管理员允许动作 | 匿名 / 越权预期 | 定时服务主体 | 落地票 |
|---|---|---|---|---|---|---|
| `POST /api/auth/sign-in/email` | Better Auth | 公开（邮箱+密码） | 登录前经 `databaseHooks.session.create.before` 校验 `role='admin' && !banned`，通过后写入 `business.auth_session`（走独立 `usePostgresAuthDb()`，只读部署可登录） | 允许提交凭据；错密/非 admin/封禁拒绝，不签发会话且不泄露账号存在性 | 禁止 | `#948` |
| `POST /api/auth/sign-up/email` | Better Auth | **已关闭** | 禁止（`disableSignUp: true` + `disabledPaths` + HTTP 分派允许清单 + `databaseHooks.user.create.before`） | 返回 `404` | 禁止 | `#948` |
| `GET /api/auth/get-session` | Better Auth | Session Cookie | 返回当前管理员会话与基本资料（无密码/密钥） | 返回 `null`（`200`） | 禁止 | `#948` |
| `POST /api/auth/sign-out` | Better Auth | Session Cookie（需同源） | 删除 `business.auth_session` 行并清除 Cookie（只读部署可用） | 幂等清除/无副作用 | 禁止 | `#948` |
| `POST /api/auth/change-password` | Better Auth | 管理员 Session（需同源） | 修改本人密码；服务端强制注入 `revokeOtherSessions: true`（`update-user.mjs:161-176`），同步撤销本人其余会话 | 匿名 `401` | 禁止 | `#948` |
| `POST /api/auth/revoke-session` / `revoke-sessions` | Better Auth | 管理员 Session（需同源） | `revoke-session` 接受公开 `{ id: "<session.id>" }`（拒绝客户端传 `token`），服务端按本人 `user_id` 归属定向删除并保持 `session.token` 私密（非本人或不存在返回 `404`，撤销当前会话时同步清除 Cookie）；`revoke-sessions` 立即删除本人全部会话 | 匿名 `401` / 非本人或不存在 `404` | 禁止 | `#948` |
| `GET /api/auth/ok` | Better Auth | 公开 | 认证模块健康探活 | 允许 `200`（无业务/账号信息） | 不适用 | `#948` |
| `/api/auth/**`（未列于上述 7 项白名单的其他核心端点与 `/api/auth/api-key/**`） | Better Auth / `@better-auth/api-key` | **已关闭**（HTTP 分派层方法/路径允许清单 + `disabledPaths`） | 禁止 `updateUser`/`deleteUser`/`changeEmail`/`requestPasswordReset`/`listSessions` 与全部原始 `/api-key/*` 路由 | 返回 `404` | 禁止 | `#948` |
| `/api/auth/admin/**` | *(未启用 `admin()` 插件)* | **不存在** | 仅管理员角色（支持每人独立实名账号），不启用 `admin()` 插件；账号开通/禁用/恢复走运维 CLI `scripts/admin-auth.mjs` | 返回 `404` | 禁止 | `#948` |
| `GET /api/_better-auth/config`、`/__better-auth-devtools` | `@nuxtjs/better-auth` 开发态辅助 | 仅开发态（`NODE_ENV !== 'production' && dev && !clientOnly`） | 本地开发调试读取配置与面板；生产环境不注册 | 生产态 `404`（不注册）；`/api/_better-auth/{sessions,users,accounts}` 因 `hasHubDb=false` 全环境不注册 | 不适用 | `#948` / `#949` |
| `GET /api/settings/api-keys` | 受控业务管理端点 | **仅管理员浏览器 Session** | 查看**当前登录管理员本人名下**（`reference_id = session.user.id`）已签发 API Key 列表（仅 `id`/`name`/`start`/`prefix`/权限预设/`expiresAt`/`lastRequest`/`enabled`，无明文） | 匿名 `401`；API Key 拒绝 `403` | 禁止 | `#948` |
| `POST /api/settings/api-keys` | 受控业务管理端点 | **仅管理员浏览器 Session（需同源 CSRF）** | 独立验证 Session/CSRF 后，按服务端预设（`mcp_readonly`/`mcp_ingestion`/`rest_readonly`/`rest_automation`/`ops_logs_read`）以已验证 `userId = session.user.id` **服务端直调 `auth.api.createApiKey()`（不转发浏览器 headers/request）**；明文仅返回一次（`Cache-Control: no-store`） | 匿名 `401`；API Key 拒绝 `403` | 禁止 | `#948` |
| `DELETE /api/settings/api-keys/:id` | 受控业务管理端点 | **仅管理员浏览器 Session（需同源 CSRF）** | 即时撤销**当前登录管理员本人名下**指定 API Key，下一次请求立即 `401`（跨账号吊销走受控 CLI `revoke-api-key`） | 匿名 `401`；API Key 拒绝 `403`；非本人 Key `404`/`403` | 禁止 | `#948` |
| `GET /login` | Vue 页面 | 访客专属（`only: "guest"`） | 已登录自动跳转经 `sanitizeLocalRedirect` 校验的本地 `?redirect=` 或 `/` | 允许展示登录页，不含任何业务数据 | 不适用 | `#949` |
| 全部 24 个现有 Vue 页面（见下表） | Vue 页面（当前 `ssr: false` SPA；兼顾按需 SSR） | 管理员 Session（`role='admin', banned=false`） | 正常进入页面；只读部署（`writable=false`）保留读并禁用写；`403` 保留已有数据行内报错；`401` 清敏感缓存并带 `?redirect=` 跳 `/login` | 重定向 `/login?redirect=<localPath>`，不发业务 API；若开启 SSR 须服务端 `302` 且匿名 HTML/Payload 零业务字段 | 不适用 | `#949` |

### 现有 24 个 Vue 页面清单（全部纳入管理员会话保护）

| 页面文件 | 路由归属 | 匿名访问预期 | 登录后返回 |
|---|---|---|---|
| `pages/dictionaries.vue` | `root` | 重定向 `/login?redirect=<localPath>`，不加载业务 API | 校验本地路径后跳回原页 |
| `pages/index.vue` | `root` | 重定向 `/login?redirect=<localPath>`，不加载业务 API | 校验本地路径后跳回原页 |
| `layers/core/app/pages/design-tokens.vue` | `core` | 重定向 `/login?redirect=<localPath>`，不加载业务 API | 校验本地路径后跳回原页 |
| `layers/core/app/pages/enterprise-library.vue` | `core` | 重定向 `/login?redirect=<localPath>`，不加载业务 API | 校验本地路径后跳回原页 |
| `layers/core/app/pages/files.vue` | `core` | 重定向 `/login?redirect=<localPath>`，不加载业务 API | 校验本地路径后跳回原页 |
| `layers/core/app/pages/logs.vue` | `core` | 重定向 `/login?redirect=<localPath>`，不加载业务 API | 校验本地路径后跳回原页 |
| `layers/core/app/pages/ocr.vue` | `core` | 重定向 `/login?redirect=<localPath>`，不加载业务 API | 校验本地路径后跳回原页 |
| `layers/core/app/pages/scheduled-tasks.vue` | `core` | 重定向 `/login?redirect=<localPath>`，不加载业务 API | 校验本地路径后跳回原页 |
| `layers/core/app/pages/settings.vue` | `core` | 重定向 `/login?redirect=<localPath>`，不加载业务 API | 校验本地路径后跳回原页 |
| `layers/economic-indicators/app/pages/economic-indicators.vue` | `economic-indicators` | 重定向 `/login?redirect=<localPath>`，不加载业务 API | 校验本地路径后跳回原页 |
| `layers/economic-indicators/app/pages/enterprise-panorama.vue` | `economic-indicators` | 重定向 `/login?redirect=<localPath>`，不加载业务 API | 校验本地路径后跳回原页 |
| `layers/economic-indicators/app/pages/indicator-workbook.vue` | `economic-indicators` | 重定向 `/login?redirect=<localPath>`，不加载业务 API | 校验本地路径后跳回原页 |
| `layers/lead-lists/app/pages/lead-lists/index.vue` | `lead-lists` | 重定向 `/login?redirect=<localPath>`，不加载业务 API | 校验本地路径后跳回原页 |
| `layers/sme-roster/app/pages/current-enterprises.vue` | `sme-roster` | 重定向 `/login?redirect=<localPath>`，不加载业务 API | 校验本地路径后跳回原页 |
| `layers/sme-roster/app/pages/enterprises/[id].vue` | `sme-roster` | 重定向 `/login?redirect=<localPath>`，不加载业务 API | 校验本地路径后跳回原页 |
| `layers/sme-roster/app/pages/platform-business-processes.vue` | `sme-roster` | 重定向 `/login?redirect=<localPath>`，不加载业务 API | 校验本地路径后跳回原页 |
| `layers/sme-roster/app/pages/platform-declarations.vue` | `sme-roster` | 重定向 `/login?redirect=<localPath>`，不加载业务 API | 校验本地路径后跳回原页 |
| `layers/sme-roster/app/pages/platform-queries.vue` | `sme-roster` | 重定向 `/login?redirect=<localPath>`，不加载业务 API | 校验本地路径后跳回原页 |
| `layers/sme-roster/app/pages/platform-recognized-directory.vue` | `sme-roster` | 重定向 `/login?redirect=<localPath>`，不加载业务 API | 校验本地路径后跳回原页 |
| `layers/sme-roster/app/pages/preview.vue` | `sme-roster` | 重定向 `/login?redirect=<localPath>`，不加载业务 API | 校验本地路径后跳回原页 |
| `layers/sme-roster/app/pages/roster.vue` | `sme-roster` | 重定向 `/login?redirect=<localPath>`，不加载业务 API | 校验本地路径后跳回原页 |
| `layers/sme-roster/app/pages/sme-roster/announcement-intakes.vue` | `sme-roster` | 重定向 `/login?redirect=<localPath>`，不加载业务 API | 校验本地路径后跳回原页 |
| `layers/sme-roster/app/pages/sme-roster/files.vue` | `sme-roster` | 重定向 `/login?redirect=<localPath>`，不加载业务 API | 校验本地路径后跳回原页 |
| `layers/sme-roster/app/pages/tasks.vue` | `sme-roster` | 重定向 `/login?redirect=<localPath>`，不加载业务 API | 校验本地路径后跳回原页 |

## 2. MCP 协议方法与全部 78 个工具矩阵（`#951`）

### 2.1 MCP 传输与协议方法（`/mcp`）

| MCP 方法 / 入口 | 身份来源 | 管理员允许动作 | 匿名 / 失效 / 撤销 / 错面或越权 / 限流预期 | 定时服务主体 |
|---|---|---|---|---|
| `initialize` / `notifications/initialized` | 含 `surface:mcp` 的管理员 API Key（`Authorization: Bearer` / `X-API-Key`）或管理员 Session | 完成协议握手并绑定服务端 `authPrincipal` | 无效/撤销/封禁 → HTTP `401`（`WWW-Authenticate: Bearer realm="mcp"`, `Cache-Control: no-store`）；双 Key 头冲突 → `400`；仅 `rest` 面有效 Key → HTTP `403`；超 600 req/min → HTTP `429` | 禁止 |
| `tools/list`（首页及任意 `nextCursor` 分页） | 同上（**每页使用同一凭证重验**） | 按当前主体实际动作权限过滤目录（与 `x-mcp-tools` 取交集，混合工具如 `difference_snapshot` 在具备任一分支权限时可见）并返回绑定权限指纹的分页游标；验收逐页汇总全部工具名 | 撤销/封禁后持旧 `cursor` 立即 `401`；**降权后持旧 `cursor` 立即拒绝旧游标**（要求从首页重查，绝不返回已失权工具） | 禁止 |
| `tools/call`（单条与 JSON-RPC 批量数组） | 同上（**逐条执行期复核**） | 批量数组中每条子请求独立校验工具及参数分支动作权限（与 REST 等价接口同判）；在预检/`planHash` 前按 ADR §2.1 注入可信 `actor`；工具返回的 REST 下载/页图链接严格执行传输面隔离 | 未认证/撤销 → `401`；有效主体缺动作权限（如只读 Key 调写工具、`difference_snapshot(create/retry)`、API Key 调 `clear_runtime_logs`）→ `403`；仅持 `surface:mcp` 的 Key 请求返回 REST URL 返回 `403`（跨面回读由管理员 Session 或双面/`rest`+`files:read` 凭证验证，撤权即 `401`） | 禁止 |
| `resources/list` / `resources/templates/list` | 同上（**每页重验**） | 返回已授权资源/模板列表（生产当前 0 注册；`#951` 须以测试隔离 Resource/Template Fixture 验收列表与分页授权） | `401` / `403` | 禁止 |
| `resources/read` | 同上（**执行期按 URI 复核**） | 按目标资源 URI 对应业务权限读取（`#951` 以隔离 Fixture 验收未授权 URI 拒绝） | `401` / `403`；仅知资源 URI 不能取得额外权限 | 禁止 |
| `prompts/list` / `prompts/get` | 同上 | 返回或读取已授权提示模板 | `401` / `403` | 禁止 |

### 2.2 已注册 78 个 MCP 工具逐项清单

> 全部 78 个工具在批次二**一次切换**（无旧 token 过渡回退）收敛至**管理员主体（含 `surface:mcp` 及对应动作权限的 API Key，或管理员 Session）**。未认证/已撤销/封禁返回 HTTP `401`，有效但缺动作或错面凭证返回 HTTP `403`，超限流返回 `429`（`Retry-After` 由 `tryAgainIn` 毫秒换算为整数秒）。写入工具按 ADR §2.1 在预检/`planHash` 前由服务端注入兼容格式的 `actor`；高敏日志管理工具（`clear_runtime_logs`、`set_runtime_log_policy`）**仅允许管理员浏览器 Session**（任何 API Key 一律 `403`）。目录过滤与执行期共用同一逐工具/逐参数分支动作规则。

| 所属模块 | 工具名 | 现状门禁 | 性质 (`readOnly` / `destructive`) | 目标授权主体与所需动作权限 | 匿名 / 越权预期 | 落地票 |
|---|---|---|---|---|---|---|
| `core` | `clear_runtime_logs` | 旧 `NUXT_MCP_TOKEN` | 写入 / 破坏性 | **仅管理员浏览器 Session**（API Key 不授予日志管理写权限）；服务端记 `source='log'` 审计 `actor` | 匿名/撤销 `401` / API Key 拒绝 `403` | #951 / #953 |
| `core` | `delete_ocr_result` | 旧 `NUXT_MCP_TOKEN` | 写入 / 破坏性 | 管理员（`mcp` + `files:write`）；执行期复核权限，服务端覆盖 `actor` | 匿名 `401` / 缺权 `403` | #951 |
| `core` | `get_file` | 现状匿名公开 | 只读 | 管理员（`mcp` + `files:read`）；与等价 REST 查询同判；返回 REST 下载链接对仅含 `surface:mcp` 的 Key 返回 `403`，跨面回读由管理员 Session 或双面/`rest`+`files:read` 凭证验证（撤权即 `401`） | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `core` | `get_file_maintenance` | 现状匿名公开 | 只读 | 管理员（`mcp` + `files:read`）；与等价 REST 查询同判 | 匿名 `401` / 缺权 `403` | #951 |
| `core` | `get_file_physical_intent` | 现状匿名公开 | 只读 | 管理员（`mcp` + `files:read`）；与等价 REST 查询同判 | 匿名 `401` / 缺权 `403` | #951 |
| `core` | `get_ocr_result` | 现状匿名公开 | 只读 | 管理员（`mcp` + `files:read`）；与等价 REST 查询同判 | 匿名 `401` / 缺权 `403` | #951 |
| `core` | `get_runtime_log` | 旧 `NUXT_MCP_TOKEN` | 只读 | 管理员（`mcp` + `logs:read`）；与等价 REST 查询同判 | 匿名 `401` / 缺权 `403` | #951 / #953 |
| `core` | `get_runtime_log_policy` | 旧 `NUXT_MCP_TOKEN` | 只读 | 管理员（`mcp` + `logs:read`）；与等价 REST 查询同判 | 匿名 `401` / 缺权 `403` | #951 / #953 |
| `core` | `list_files` | 现状匿名公开 | 只读 | 管理员（`mcp` + `files:read`）；与等价 REST 查询同判 | 匿名 `401` / 缺权 `403` | #951 |
| `core` | `list_page_images` | 现状匿名公开 | 只读 | 管理员（`mcp` + `files:read`）；返回 `/api/files/**` 页图 URL 对仅含 `surface:mcp` 的 Key 返回 `403`，跨面回读由管理员 Session 或双面/`rest`+`files:read` 凭证验证（撤权即 `401`） | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `core` | `list_runtime_logs` | 旧 `NUXT_MCP_TOKEN` | 只读 | 管理员（`mcp` + `logs:read`）；与等价 REST 查询同判 | 匿名 `401` / 缺权 `403` | #951 / #953 |
| `core` | `quarantine_file` | 旧 `NUXT_MCP_TOKEN` | 写入 / 破坏性 | 管理员（`mcp` + `files:write`）；执行期复核权限，服务端覆盖 `actor` | 匿名 `401` / 缺权 `403` | #951 |
| `core` | `recover_file` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` + `files:write`）；执行期复核权限，服务端覆盖 `actor` | 匿名 `401` / 缺权 `403` | #951 |
| `core` | `remove_file` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` + `files:write`）；执行期复核权限，服务端覆盖 `actor` | 匿名 `401` / 缺权 `403` | #951 |
| `core` | `restore_file` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` + `files:write`）；执行期复核权限，服务端覆盖 `actor` | 匿名 `401` / 缺权 `403` | #951 |
| `core` | `save_ocr_result` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` + `files:write`）；执行期复核权限，服务端覆盖 `actor` | 匿名 `401` / 缺权 `403` | #951 |
| `core` | `set_runtime_log_policy` | 旧 `NUXT_MCP_TOKEN` | 写入 / 破坏性 | **仅管理员浏览器 Session**（API Key 不授予日志管理写权限）；服务端记 `source='log'` 审计 `actor` | 匿名/撤销 `401` / API Key 拒绝 `403` | #951 / #953 |
| `core` | `update_file` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` + `files:write`）；执行期复核权限，服务端覆盖 `actor` | 匿名 `401` / 缺权 `403` | #951 |
| `sme-roster` | `commit_enterprise_fact` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` + `business:write`）；执行期复核权限，预检/哈希前服务端按 ADR §2.1 注入 `actor` | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `commit_event_corrections` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` + `business:write`）；执行期复核权限，预检/哈希前服务端按 ADR §2.1 注入 `actor` | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `commit_file_parse_result` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` + `business:write`）；执行期复核权限，预检/哈希前服务端按 ADR §2.1 注入 `actor` | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `commit_qualification_decision` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` + `business:write`）；执行期复核权限，预检/哈希前服务端按 ADR §2.1 注入 `actor` | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `commit_roster_evidence_corrections` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` + `business:write`）；执行期复核权限，预检/哈希前服务端按 ADR §2.1 注入 `actor` | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `commit_title_cycle_disposition` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` + `business:write`）；执行期复核权限，预检/哈希前服务端按 ADR §2.1 注入 `actor` | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `difference_snapshot` | 旧 `NUXT_MCP_TOKEN` | 混合/未标 | 按 `action` 分判：`action="read"` 需 `mcp` + `jobs:read`；`action="create"` 需 `mcp` + `jobs:write`（`createPostgresJob` 写 `initiated_by_*`）；`action="retry"` 需 `mcp` + `jobs:write`（校验备份后原地 `reopenJob`，保留 `initiated_by_*`、更新 `last_reopened_by_*` + 写单次重试审计）；目录过滤与执行同判 | 匿名/撤销 `401` / 缺分支权限或错面 `403` | #951 / #952 |
| `sme-roster` | `get_current_difference_decision` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `get_current_title_cycle_dispositions` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `get_difference_decision` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `get_enterprise_alias` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `get_enterprise_alias_history` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `get_enterprise_detail` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `get_enterprise_facts` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `get_enterprise_profile` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `get_enterprise_profile_history` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `get_event_correction_audit` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `get_file_parse_history` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `get_file_parse_result` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `get_official_event` | 参数分支不同：默认视图现状公开；`official=latest` 需旧 `NUXT_MCP_TOKEN`（`get_official_event.ts:10-15`） | 只读 | 管理员（`mcp` + `business:read`）；默认视图与 `official=latest` 均须认证，保留既有脱敏/分页与 `maxBytes` 边界 | 匿名 `401` / 缺权 `403` | #951 |
| `sme-roster` | `get_platform_batch` | 现状匿名公开 | 只读 | 管理员（`mcp` + `jobs:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `get_platform_batch_item` | 现状匿名公开 | 只读 | 管理员（`mcp` + `jobs:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `get_platform_business_process` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `get_platform_capabilities` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `get_platform_declaration` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `get_platform_recognized_record` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `get_roster_evidence` | 参数分支不同：默认视图现状公开；`official=latest\|history` 需旧 `NUXT_MCP_TOKEN`（`get_roster_evidence.ts:10-15`） | 只读 | 管理员（`mcp` + `business:read`）；默认视图与 `official=*` 均须认证，保留既有脱敏/分页与 `maxBytes` 边界 | 匿名 `401` / 缺权 `403` | #951 |
| `sme-roster` | `get_roster_evidence_audit` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `get_roster_evidence_correction_batch` | 旧 `NUXT_MCP_TOKEN` | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `get_roster_import_receipt` | 旧 `NUXT_MCP_TOKEN` | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `list_current_qualified_enterprises` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `list_difference_decision_history` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `list_differences` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `list_enterprise_aliases` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `list_enterprises` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `list_file_parts` | 现状匿名公开 | 只读 | 管理员（`mcp` + `files:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `list_platform_business_processes` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `list_platform_declarations` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `list_platform_queries` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `list_platform_recognized_directory` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `list_roster_import_items` | 旧 `NUXT_MCP_TOKEN` | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `list_roster_import_receipts` | 旧 `NUXT_MCP_TOKEN` | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `list_title_cycle_disposition_history` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `maintain_enterprise_alias` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` + `business:write`）；执行期复核权限，预检/哈希前服务端按 ADR §2.1 注入 `actor` | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `patch_enterprise_profile` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` + `business:write`）；执行期复核权限，预检/哈希前服务端按 ADR §2.1 注入 `actor` | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `preflight_enterprise_fact` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` + `business:write`）；执行期复核权限，预检/哈希前服务端按 ADR §2.1 注入 `actor` | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `preflight_event_corrections` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` + `business:write`）；执行期复核权限，预检/哈希前服务端按 ADR §2.1 注入 `actor` | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `preflight_file_parse_result` | 旧 `NUXT_MCP_TOKEN` | 只读 | 管理员（`mcp` + `business:write`）；执行期复核权限，预检/哈希前服务端按 ADR §2.1 注入 `actor` | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `preflight_qualification_decision` | 旧 `NUXT_MCP_TOKEN` | 只读 | 管理员（`mcp` + `business:write`）；执行期复核权限，预检/哈希前服务端按 ADR §2.1 注入 `actor` | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `preflight_roster_batch` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:write`）；执行期复核权限，预检/哈希前服务端按 ADR §2.1 注入 `actor` | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `preflight_roster_evidence_corrections` | 旧 `NUXT_MCP_TOKEN` | 只读 | 管理员（`mcp` + `business:write`）；执行期复核权限，预检/哈希前服务端按 ADR §2.1 注入 `actor` | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `preflight_title_cycle_disposition` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` + `business:write`）；执行期复核权限，预检/哈希前服务端按 ADR §2.1 注入 `actor` | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `query_platform` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `query_records` | 现状匿名公开 | 只读 | 管理员（`mcp` + `business:read`）；与等价 REST 查询同判 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `retry_platform_batch` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` + `jobs:write`）；原地 `reopenJob` 复用原批次/检查点，保留 `initiated_by_*`、更新 `last_reopened_by_*` 并写 `source='task'` 单次重试审计 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 / #952 |
| `sme-roster` | `save_difference_decision` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` + `business:write`）；执行期复核权限，预检/哈希前服务端按 ADR §2.1 注入 `actor` | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `save_parse_result` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` + `business:write`）；执行期复核权限，预检/哈希前服务端按 ADR §2.1 注入 `actor`（含 `parse-maintenance-postgres.ts:237` 旧适配路径去固定 `agent` 验收） | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `save_roster_batch` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` + `business:write`）；执行期复核权限，预检/哈希前服务端按 ADR §2.1 注入 `actor` | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `set_file_category` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` + `files:write`）；执行期复核权限，服务端覆盖 `actor` | 匿名/撤销 `401` / 缺权或错面 `403` | #951 |
| `sme-roster` | `submit_platform_batch` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` + `jobs:write`）；`stageJob` 绑定 `initiated_by_type="admin"`，执行期复核账号 | 匿名/撤销 `401` / 缺权或错面 `403` | #951 / #952 |

## 3. 后台任务与定时任务执行矩阵（`#952`）

> 通用 HTTP 提交（`POST /api/jobs` 等）禁止 `clientRequestId` 以 `schedule:` 开头（返回 `400`），保留 `schedule:` 命名空间专供 `dispatchScheduledJob()`；`createPostgresJob` 底层入口强制写入不可变的 `initiated_by_*`（同时覆盖 `stageJob` 与 `difference-snapshot.ts:234` 直接调用）；`server/scheduling/scheduled-jobs.ts` 的 `lastScheduledRun` 改为按 `initiated_by_type='service' AND initiated_via='nitro_schedule'` 筛选。现有两条重试路径（`platform-query-batch` 与 `difference-snapshot`）均通过 `reopenJob` **原地重开原任务行**，保持 `initiated_by_*` 不变、更新 `last_reopened_by_{id,via}` 并在 `runtime_logs.log_events`（`source='task'`）记录单次重试动作审计（故本批不增 `retry_of_job_id` 列）。**【用户已确认决策】**：撤销单把 API Key 后立即拒绝其新请求（`401`），已受理排队任务按原计划执行且管理员仍可按需取消；Runner 领前复核有效授权账号（`last_reopened_by_id ?? initiated_by_id`），账号已封禁则阻止执行（`initiator_revoked`）；未获新授权的历史全 `NULL` 行显式拒绝执行（`initiator_unknown`）。Worker 运行日志在 `LogEvent.actor` 中以受控投影 `{ type: 'job_worker', id: 'worker:<kind>', via: 'job_runner', initiatedByType, initiatedById, reopenedById? }` + 顶层 `taskId` 落库。任务取消保留 `initiated_by_*`/`last_reopened_by_*` 不变并另记取消审计。只读部署（`NUXT_DB_READONLY=1`）保留 `access.authorized`/`access.writable` 双判据。

#952 在进程重启时覆盖旧任务先进入 `recoverPostgresJobs` 的路径，检查身份缺失的任务在恢复与后续领取阶段均未执行受保护的业务操作。只读部署以授权身份实际发送差异快照 POST，分别验证 read 可读取既有结果，create 和 retry 被拒绝且任务记录保持原状。

| 任务种类 (`kind`) | 所属模块 | 计划声明 (`schedule`) | 新建 / 原地重试归属 | 定时自动触发归属 | Runner 实际执行主体 (`ctx.executionPrincipal` / 日志投影) | 取消 / 重试 / 产物下载权限 |
|---|---|---|---|---|---|---|
| `render-pages` | `core` | 无 | `admin` / `<userId>` / `session\|api_key`（无重试） | **禁止**（未声明 `schedule`） | `job_worker` (`worker:render-pages`, 携带 `initiatedBy`；领前复核账号未封禁) | 仅管理员实时校验（`jobs:read`/`jobs:write`）；不支持 `taskCenter.retry`（`409`） |
| `ocr` | `core` | 无 | `admin` / `<userId>` / `session\|api_key`（无重试） | **禁止** | `job_worker` (`worker:ocr`, 携带 `initiatedBy`；执行期服务端内部读 `core.ocrToken`) | 仅管理员实时校验；不支持 `taskCenter.retry`（`409`） |
| `difference-snapshot` | `sme-roster` | 无 | `action=create` 经 `createPostgresJob` 写 `initiated_by_*`；**`action=retry` 校验备份后原地 `reopenJob`**（保留原 `initiated_by_*`、更新 `last_reopened_by_*` + 写单次重试审计） | **禁止** | `job_worker` (`worker:difference-snapshot`, 携带 `initiatedBy` + 可选 `reopenedBy`；执行期内部读 `sme-roster.miitCookie`) | 仅管理员实时校验（`read`→`jobs:read`，`create`/`retry`→`jobs:write`）；不走 `taskCenter.retry`（`409`）；`#952` 验收其新建与原地重试路径 |
| `platform-query-batch` | `sme-roster` | 无 | 新建写 `initiated_by_*`；**支持 `taskCenter.retry` / 批次重试 / MCP `retry_platform_batch` 原地 `reopenJob`**（复用原 `batchId`/`itemIds`/检查点，保留 `initiated_by_*`、更新 `last_reopened_by_*` + 写单次重试审计） | **禁止** | `job_worker` (`worker:platform-query-batch`, 携带 `initiatedBy` + 可选 `reopenedBy`；领前复核 `last_reopened_by_id ?? initiated_by_id` 未封禁) | 仅管理员实时校验（`jobs:read`/`jobs:write`）；**`#952` 验收其原地 `reopenJob`、原发起人保留与单次重试审计** |
| `current-roster-export` | `sme-roster` | 无 | `admin` / `<userId>` / `session\|api_key`（无重试） | **禁止** | `job_worker` (`worker:current-roster-export`, 携带 `initiatedBy`) | 仅管理员实时校验；`GET /api/job-artifacts/:id` 撤权即拒且 `private, no-store` |
| `roster_export_cleanup` | `sme-roster` | `0 * * * *`（每小时整点） | 如手动经 `POST /api/jobs` 提交（须非 `schedule:` 键）记 `admin`；**保持不支持 `taskCenter.retry`（`task-center-postgres.ts:113-116` 返回 `409`）** | `service` / `scheduler:roster_export_cleanup` / `nitro_schedule` | 定时触发为 `service` (`scheduler:roster_export_cleanup`, 领前校验 `initiated_by_id === 'scheduler:' + kind` 且声明 `schedule`)；手动触发为 `job_worker` (`worker:roster_export_cleanup`) | 仅管理员查看/取消；服务主体不可代管理员办理 |
| `lead-list-version-export` | `lead-lists` | 无 | `admin` / `<userId>` / `session\|api_key`（无重试） | **禁止** | `job_worker` (`worker:lead-list-version-export`, 携带 `initiatedBy`) | 仅管理员实时校验；`GET /api/lead-lists/exports/:jobId/download` 撤权即拒且 `private, no-store` |
| *第三批预留：旧库同步任务* | *第三批模块* | *待第三批声明* | 若采用原地 `reopenJob` 复用本批 5 列；若另建后继 `business.job` 执行行，须在第三批另行设计批次/执行映射、并发去重并提请新增 `retry_of_job_id` | `service` / `scheduler:<syncKind>` / `nitro_schedule` | `service` (`scheduler:<syncKind>`) | 本批不连接旧库；仅固化服务主体契约与隔离演练 |

## 4. 全部 171 个服务端 HTTP 路由与中间件矩阵（`#950` / `#952` / `#953`）

> **统一动作级授权与状态码口径**：除明确标注公开或仅限浏览器会话的高敏路由外，全部业务只读/写入接口分别映射 `rest` + `business:read`/`business:write`、文件/PDF/tus/同步导出映射 `rest` + `files:read`/`files:write`、任务/SSE/产物/批次/差异快照映射 `rest` + `jobs:read`/`jobs:write`、日志只读映射 `rest` + `logs:read`（日志清理与策略修改仅限浏览器管理员会话）。未认证/已撤销/封禁统一返回 `401`；有效凭证但缺动作权限或错面统一返回 `403`（不触发登出）；双 API Key 头冲突返回 `400`；API Key 超限流返回 `429` + `Retry-After`（由 `tryAgainIn` 毫秒换算为整数秒）；`NUXT_DB_READONLY=1` 只读部署下已授权只读查询与既有文件/产物下载正常返回 `200`，一切写入返回只读拒绝。业务写入接口在预检/`planHash`/`requestHash` 计算前由服务端按 ADR §2.1 注入兼容格式的 `actor`，保留既有业务状态/版本/预检前置条件。

### 4.1 `root`（2 项）

| 方法 | 路径 / 中间件 | 现状守卫 | 目标身份来源 | 管理员允许动作 | 匿名 / 失效预期 | 定时服务主体 | CSRF 来源校验 | 落地票 |
|---|---|---|---|---|---|---|---|---|
| `ALL` | `/api/:unmatched*` | 无（现状公开/内联） | 兜底路由 | 返回 `404`（不回退 SPA HTML） | 返回 `404`（不泄露内部路由表） | 禁止调用 HTTP | 不适用 | #950 |
| `GET` | `/api/health` | 无（现状公开/内联） | 公开（无需凭据） | 允许 `200` 最小存活检查 | 允许 `200` `{ ok: true, status: "ok" }`（不暴露业务行数） | 不适用（进程内不走 HTTP） | 不需要（只读） | #950 |

### 4.2 `core`（54 项）

| 方法 | 路径 / 中间件 | 现状守卫 | 目标身份来源 | 管理员允许动作 | 匿名 / 失效预期 | 定时服务主体 | CSRF 来源校验 | 落地票 |
|---|---|---|---|---|---|---|---|---|
| `GET` | `/api/core/dictionaries/:kind` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/core/dictionaries/:kind` | `sameOriginBrowserAccess` | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/core/enterprises/:id/details` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/core/enterprises/:id/details` | `requireApiToken`, `sameOriginBrowserAccess` | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `PATCH` | `/api/core/enterprises/:id/membership` | `requireApiToken` | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/core/enterprises/:id/sources` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/core/enterprises` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/core/enterprises` | `requireApiToken` | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `POST` | `/api/core/enterprises/match-candidates` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `business:read` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/file-library` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `files:read` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 |
| `GET` | `/api/files/:path*` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `files:read` API Key | 先鉴权后读盘，覆盖条件请求（`If-None-Match`/`If-Modified-Since`）与 `Range` 分段下载（`private, no-store`）；只读部署可读 | 匿名/撤销 `401`，缺权 `403`（不泄露存在性） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `HEAD` | `/api/files/:path*` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `files:read` API Key | 先鉴权后探测元数据，覆盖条件头（`private, no-store`）；只读部署可读 | 匿名/撤销 `401`，缺权 `403`（不泄露存在性） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `DELETE` | `/api/files/:id` | `requireApiToken` | 管理员 Session（写需 CSRF）或 `rest` + `files:write` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人；只读部署拒绝 | 匿名 `401`，缺权 `403` | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `GET` | `/api/files/:id` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `files:read` API Key | 先鉴权后读盘，覆盖条件请求与 `Range` 分段下载（`private, no-store`）；只读部署可读 | 匿名/撤销 `401`，缺权 `403`（不泄露存在性） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `HEAD` | `/api/files/:id` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `files:read` API Key | 先鉴权后探测元数据，覆盖条件头（`private, no-store`）；只读部署可读 | 匿名/撤销 `401`，缺权 `403`（不泄露存在性） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `PATCH` | `/api/files/:id` | `requireApiToken` | 管理员 Session（写需 CSRF）或 `rest` + `files:write` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `GET` | `/api/files/:id/maintenance` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `files:read` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `DELETE` | `/api/files/:id/ocr-pages/:page` | `ocr-page-http-106` | 管理员 Session（写需 CSRF）或 `rest` + `files:write` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `GET` | `/api/files/:id/ocr-pages/:page` | `ocr-page-http-106` | 管理员 Session 或 `rest` + `files:read` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `PUT` | `/api/files/:id/ocr-pages/:page` | `ocr-page-http-106` | 管理员 Session（写需 CSRF）或 `rest` + `files:write` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `GET` | `/api/files/:id/physical-recovery` | `file-physical-route` | 管理员 Session 或 `rest` + `files:read` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `POST` | `/api/files/:id/physical-recovery` | `file-physical-route` | 管理员 Session（写需 CSRF）或 `rest` + `files:write` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `POST` | `/api/files/:id/restore` | `requireApiToken` | 管理员 Session（写需 CSRF）或 `rest` + `files:write` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `GET` | `/api/files` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `files:read` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 |
| `POST` | `/api/files/register` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `files:write` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 |
| `DELETE` | `/api/jobs/:id` | `requireApiToken`, `requireJobsWritable` | 管理员 Session（写需 CSRF）或 `rest` + `jobs:write` API Key | 取消任务，保留原 `initiated_by_*` 不变并在日志另记取消操作者；只读部署拒绝 | 匿名 `401` / 缺权 `403` | 禁止调用 HTTP | Session 写必需 | #952 |
| `GET` | `/api/jobs/:id` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `jobs:read` API Key | 查询任务详情（含 `initiated_by_*`/`last_reopened_by_*`）；只读部署可读 | 匿名/撤销 `401` / 缺权 `403` | 禁止调用 HTTP | 不需要（只读） | #952 |
| `GET` | `/api/jobs` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `jobs:read` API Key | 查询任务列表；只读部署可读 | 匿名/撤销 `401` / 缺权 `403` | 禁止调用 HTTP | 不需要（只读） | #952 |
| `POST` | `/api/jobs` | `requireApiToken`, `requireJobsWritable` | 管理员 Session（写需 CSRF）或 `rest` + `jobs:write` API Key | 提交任务，绑定 `initiated_by_type="admin"`；**拒绝 `schedule:` 前缀 `clientRequestId`（`400`）**；只读部署拒绝 | 匿名 `401` / 缺权 `403` | 禁止调用 HTTP（定时仅走进程内 `dispatchScheduledJob`） | Session 写必需 | #952 |
| `GET` | `/api/jobs/kinds` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `jobs:read` API Key | 查询已登记任务种类与能力；只读部署可读 | 匿名 `401` / 缺权 `403` | 禁止调用 HTTP | 不需要（只读） | #952 |
| `GET` | `/api/logs/:id` | `createLoggingRoute(logAccessAllowed)` | 管理员 Session 或 `rest` + `logs:read` API Key（复用 `dispatchLogAction`） | 允许读取日志详情（含 `actor` 投影） | 匿名 `401` / 缺权 `403`（`Cache-Control: no-store`） | 禁止调用 HTTP | 不需要（只读） | #953 |
| `POST` | `/api/logs/clear` | `createLoggingRoute(logAccessAllowed)` | **仅管理员浏览器 Session（需同源 CSRF）** | 允许清理日志并写入 `source='log'` 审计主体 | 匿名/撤销 `401` / API Key 拒绝 `403`（`Cache-Control: no-store`） | 禁止调用 HTTP | Session 写必需 | #953 |
| `POST` | `/api/logs/client` | `client-log-route(logAccessAllowed)` | 管理员 Session（全登记页）或匿名同源限流（**逐条检查数组中全部 1..8 项**均须 `page="login"`） | 已登录允许全部已登记页面分类错误，记 `actor.type="admin"`；保留 4096B 与 120/30 rpm | 匿名仅允许同源且整批全为 `page="login"` + 合法枚举（不含 `library_signal`），混入任意非法项整批返回 `401`（零部分落库） | 禁止调用 HTTP | 强制同源 Origin 校验 | #953 |
| `GET` | `/api/logs` | `createLoggingRoute(logAccessAllowed)` | 管理员 Session 或 `rest` + `logs:read` API Key（复用 `dispatchLogAction`） | 允许读取日志列表（支持 `source='auth'\|'log'`） | 匿名 `401` / 缺权 `403`（`Cache-Control: no-store`） | 禁止调用 HTTP | 不需要（只读） | #953 |
| `GET` | `/api/logs/policy` | `createLoggingRoute(logAccessAllowed)` | 管理员 Session 或 `rest` + `logs:read` API Key（复用 `dispatchLogAction`） | 允许读取日志采集与保留策略 | 匿名 `401` / 缺权 `403`（`Cache-Control: no-store`） | 禁止调用 HTTP | 不需要（只读） | #953 |
| `PATCH` | `/api/logs/policy` | `createLoggingRoute(logAccessAllowed)` | **仅管理员浏览器 Session（需同源 CSRF）** | 允许修改日志策略并写入 `source='log'` 审计主体 | 匿名/撤销 `401` / API Key 拒绝 `403`（`Cache-Control: no-store`） | 禁止调用 HTTP | Session 写必需 | #953 |
| `DELETE` | `/api/ocr-results` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `files:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/ocr-results` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `files:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/ocr-results` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `files:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/ocr-results/markdown` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `files:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/pdf-pages` | 无（现状公开/内联，`pdf-pages.get.ts:99-129` 已设 `private, no-store`） | 管理员 Session 或 `rest` + `files:read` API Key | 不带 `page` 返回 JSON 现状；带 `page` 返回 `image/png` 字节流（`Cache-Control: private, no-store`）；补入两分支撤权与缓存头验收 | 匿名/撤销 `401` / 缺权 `403`（PNG 与 JSON 分支均拒） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `POST` | `/api/pdf-pages` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `files:write` API Key | 允许触发单份 PDF 渲染；只读部署拒绝 | 匿名 `401` / 缺权 `403` | 禁止调用 HTTP | Session 写必需 | #950 |
| `GET` | `/api/scheduled-tasks` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `jobs:read` API Key | 允许查询定时任务清单与上次受信任定时运行记录（`initiated_by_type='service'`）；只读部署可读 | 匿名 `401` / 缺权 `403` | 禁止调用 HTTP | 不需要（只读） | #952 |
| `POST` | `/api/settings/credentials/:key/reveal` | `credentialsHandler` | **仅管理员浏览器 Session（需同源 CSRF）** | 允许管理员显式查看外部凭据原值（`Cache-Control: no-store`，不落日志正文，写 `source='auth'` 审计） | 匿名 `401`；**API Key 拒绝 `403`**（消除现状 `security: []` 裸露） | 禁止调用 HTTP（任务执行期服务端内部直读） | Session 写必需 | #950 |
| `DELETE` | `/api/settings/credentials` | `credentialsHandler` | **仅管理员浏览器 Session（需同源 CSRF）** | 允许清除已登记外部凭据并记 `source='auth'` 审计 | 匿名 `401`；**API Key 拒绝 `403`** | 禁止调用 HTTP | Session 写必需 | #950 |
| `GET` | `/api/settings/credentials` | `credentialsHandler` | **仅管理员浏览器 Session** | 允许查看外部凭据遮罩状态 | 匿名 `401`；**API Key 拒绝 `403`** | 禁止调用 HTTP | 不需要（只读） | #950 |
| `PATCH` | `/api/settings/credentials` | `credentialsHandler` | **仅管理员浏览器 Session（需同源 CSRF）** | 允许更新已登记外部凭据并记 `source='auth'` 审计 | 匿名 `401`；**API Key 拒绝 `403`** | 禁止调用 HTTP | Session 写必需 | #950 |
| `GET` | `/api/task-center/:id` | `taskCenter.createRoute` | 管理员 Session 或 `rest` + `jobs:read` API Key | 查询任务详情，保留 `access.authorized`/`access.writable` 双判据；只读部署可读与下载已有产物 | 匿名/撤销 `401` / 缺权 `403` | 禁止调用 HTTP | 不需要（只读） | #952 |
| `POST` | `/api/task-center/:id/cancel` | `taskCenter.createRoute` | 管理员 Session（写需 CSRF）或 `rest` + `jobs:write` API Key | 取消任务，保留原 `initiated_by_*` 并在日志另记取消操作者；只读部署拒绝 | 匿名 `401` / 缺权 `403` | 禁止调用 HTTP | Session 写必需 | #952 |
| `POST` | `/api/task-center/:id/retry` | `taskCenter.createRoute` | 管理员 Session（写需 CSRF）或 `rest` + `jobs:write` API Key | 仅对实现 `taskCenter.retry` 的种类（当前 `platform-query-batch`）原地 `reopenJob`（保留原 `initiated_by_*`、更新 `last_reopened_by_*` + 写单次重试审计）；`roster_export_cleanup` 等继续返回 `409`；只读部署拒绝 | 匿名 `401` / 缺权 `403` / 不支持种类 `409` | 禁止调用 HTTP | Session 写必需 | #952 |
| `GET` | `/api/task-center/events` | 无（现状公开/内联） | 管理员 Session Cookie 或 `rest` + `jobs:read` API Key | 建立 SSE 刷新信号流（无业务载荷/凭据）；**建连与断线重连均实时校验**，撤权后重连与补读快照立即 `401` | 匿名/撤销 `401` / 缺权 `403` | 禁止调用 HTTP | 不需要（只读 GET） | #952 |
| `GET` | `/api/task-center` | `taskCenter.createRoute` | 管理员 Session 或 `rest` + `jobs:read` API Key | 查询任务列表，保留 `access.authorized`/`access.writable` 双判据；只读部署可读 | 匿名/撤销 `401` / 缺权 `403` | 禁止调用 HTTP | 不需要（只读） | #952 |
| `MIDDLEWARE` | `openapi-prod-guard` | 无（现状公开/内联） | 无（构建态环境隔离中间件） | 开发态可访问 `/_openapi.json` / `/_scalar`；生产态一律 `404` | 生产态 `404`；开发态按本地开发规则 | 禁止调用 HTTP | 不适用 | #950 |
| `MIDDLEWARE` | `tus` | `requirePostgresFileWrite` | 管理员 Session Cookie（写需同源 CSRF）或 `rest` + `files:write` API Key | 覆盖 `/api/uploads` 及 `/api/uploads/:id` 完整分片生命周期（`POST`/`PATCH`/`HEAD`/`DELETE`）；只读部署拒绝 | 匿名/撤销 `401` / 缺权 `403`；`OPTIONS` 仅按白名单来源且不泄露上传元数据 | 禁止调用 HTTP | Session 写请求必需 | #950 / #952 |

### 4.3 `economic-indicators`（8 项）

| 方法 | 路径 / 中间件 | 现状守卫 | 目标身份来源 | 管理员允许动作 | 匿名 / 失效预期 | 定时服务主体 | CSRF 来源校验 | 落地票 |
|---|---|---|---|---|---|---|---|---|
| `POST` | `/api/economic-indicators/adoptions` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `POST` | `/api/economic-indicators/materials` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/economic-indicators/panorama-export` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `files:read` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `GET` | `/api/economic-indicators/panorama` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/economic-indicators/provenance` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/economic-indicators/values` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/economic-indicators/values` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `POST` | `/api/economic-indicators/workbook` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |

### 4.4 `lead-lists`（10 项）

| 方法 | 路径 / 中间件 | 现状守卫 | 目标身份来源 | 管理员允许动作 | 匿名 / 失效预期 | 定时服务主体 | CSRF 来源校验 | 落地票 |
|---|---|---|---|---|---|---|---|---|
| `GET` | `/api/lead-lists/exports/:jobId/download` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `jobs:read` API Key | 允许按实时权限下载产物（`private, no-store`） | 匿名/撤销 `401` / 缺权或错面 `403`；已撤权凭旧 `jobId`/下载链接仍返回 `401` | 禁止调用 HTTP（定时任务仅走进程内 `dispatchScheduledJob`） | 不需要（只读） | #952 |
| `POST` | `/api/lead-lists/exports` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `jobs:write` API Key | 允许提交/取消/重试，服务端绑定 `initiated_by_type="admin"` | 匿名/撤销 `401` / 缺权或错面 `403`；已撤权凭旧 `jobId`/下载链接仍返回 `401` | 禁止调用 HTTP（定时任务仅走进程内 `dispatchScheduledJob`） | Session 写必需 | #952 |
| `GET` | `/api/lead-lists/versions/:id/identities` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/lead-lists/versions/:id` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/lead-lists/versions/:id/sources` | `requireApiToken`, `sameOriginBrowserAccess` | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/lead-lists/versions/:id/sources/:sourceId/download` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `files:read` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `POST` | `/api/lead-lists/versions/:id/supplement` | `requireApiToken`, `sameOriginBrowserAccess` | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `POST` | `/api/lead-lists/versions/browser-create` | `sameOriginBrowserAccess` | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/lead-lists/versions` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/lead-lists/versions` | `requireApiToken` | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |

### 4.5 `sme-roster`（97 项）

| 方法 | 路径 / 中间件 | 现状守卫 | 目标身份来源 | 管理员允许动作 | 匿名 / 失效预期 | 定时服务主体 | CSRF 来源校验 | 落地票 |
|---|---|---|---|---|---|---|---|---|
| `GET` | `/api/enterprises/:id` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/export` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `files:read` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `POST` | `/api/files/:id/event-sync/browser-commit` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `POST` | `/api/files/:id/event-sync/browser-preflight` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `POST` | `/api/files/:id/event-sync/commit` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `POST` | `/api/files/:id/event-sync/preflight` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `GET` | `/api/files/:id/parse-result` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `PATCH` | `/api/files/:id/parse-result` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `PUT` | `/api/files/:id/parse-result` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `POST` | `/api/files/:id/parse-result/commit` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `GET` | `/api/files/:id/parse-result/history` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `POST` | `/api/files/:id/parse-result/preflight` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `GET` | `/api/files/:id/segments` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `files:read` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `POST` | `/api/files/:id/segments/commit` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `files:write` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `POST` | `/api/files/:id/segments/preflight` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `files:write` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `GET` | `/api/job-artifacts/:id` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `jobs:read` API Key | 允许按实时权限下载产物（`private, no-store`） | 匿名/撤销 `401` / 缺权或错面 `403`；已撤权凭旧 `jobId`/下载链接仍返回 `401` | 禁止调用 HTTP（定时任务仅走进程内 `dispatchScheduledJob`） | 不需要（只读） | #952 |
| `GET` | `/api/platform/batches/:batchId` | `platform-batch-route` | 管理员 Session 或 `rest` + `jobs:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/platform/batches/:batchId/items/:itemId` | `platform-batch-route` | 管理员 Session 或 `rest` + `jobs:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/platform/batches/:batchId/retry` | `platform-batch-route` | 管理员 Session（写需 CSRF）或 `rest` + `jobs:write` API Key | 原地 `reopenJob` 复用原批次/子项/检查点，保留 `initiated_by_*`、更新 `last_reopened_by_*` 并写 `source='task'` 单次重试审计；只读部署拒绝 | 匿名/撤销 `401` / 缺权或错面 `403` | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 / #952 |
| `POST` | `/api/platform/batches` | `platform-batch-route` | 管理员 Session（写需 CSRF）或 `rest` + `jobs:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/platform/business-processes` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/platform/business-processes/:recordId` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/platform/capabilities` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/platform/declarations` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/platform/declarations/:recordId` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/platform/filter-options` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/platform/queries` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/platform/query` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/platform/recognized-directory` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/platform/recognized-directory/:recordId` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `DELETE` | `/api/platform/records/:id/previous` | `requireApiToken` | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/platform/snapshots` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/platform/snapshots/diff` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/records` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/browser-context` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/current-enterprises` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/decision-lifecycle/:id` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/roster/decision-lifecycle/commands` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/decision-lifecycle/current` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/decision-lifecycle/history` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/roster/decision-lifecycle/qualification-commit` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `POST` | `/api/roster/decision-lifecycle/qualification-preflight` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/dictionaries/titles` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/difference-snapshots/:id` | `requireApiToken` | 管理员 Session 或 `rest` + `jobs:read` API Key | 读取差异快照任务进度与归档摘要；只读部署可读 | 匿名/撤销 `401` / 缺权或错面 `403` | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 / #952 |
| `POST` | `/api/roster/difference-snapshots` | `requireApiToken` | 管理员 Session（写需 CSRF）或 `rest` + `jobs:write` API Key（若 `action="read"` 需 `jobs:read`） | `action="create"` 经 `createPostgresJob` 写 `initiated_by_*`；`action="retry"` 校验备份后原地 `reopenJob`（保留 `initiated_by_*`、更新 `last_reopened_by_*` + 写单次重试审计）；只读部署拒绝 | 匿名/撤销 `401` / 缺分支权限或错面 `403` | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 / #952 |
| `GET` | `/api/roster/differences` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/enterprises` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/enterprises/:id` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `PATCH` | `/api/roster/enterprises/:id` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/enterprises/:id/aliases/:aliasId` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `PATCH` | `/api/roster/enterprises/:id/aliases/:aliasId` | `requireApiToken` | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/enterprises/:id/aliases/:aliasId/history` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/enterprises/:id/aliases` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/enterprises/:id/facts` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/roster/enterprises/:id/facts/browser-commit` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `POST` | `/api/roster/enterprises/:id/facts/browser-preflight` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `POST` | `/api/roster/enterprises/:id/facts/commit` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `POST` | `/api/roster/enterprises/:id/facts/preflight` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/enterprises/:id/profile-history` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/enterprises/:id/profile` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/events/:id` | `roster-event-correction-route` | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/events/:id/audit` | `roster-event-correction-route` | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/roster/events/corrections/commit` | `roster-event-correction-route` | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `POST` | `/api/roster/events/corrections/preflight` | `roster-event-correction-route` | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/evidence/:id` | `roster-evidence-correction-route` | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/evidence/:id/audit` | `roster-evidence-correction-route` | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/evidence/corrections/batches/:key` | `roster-evidence-correction-route` | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/roster/evidence/corrections/commit` | `roster-evidence-correction-route` | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `POST` | `/api/roster/evidence/corrections/preflight` | `roster-evidence-correction-route` | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `POST` | `/api/roster/evidence/pages` | `createCoreRouteHandler` | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/export` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `files:read` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `GET` | `/api/roster/exports/current/capabilities` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `jobs:read` API Key | 允许查询任务列表/详情/计划状态 | 匿名/撤销 `401` / 缺权或错面 `403`；已撤权凭旧 `jobId`/下载链接仍返回 `401` | 禁止调用 HTTP（定时任务仅走进程内 `dispatchScheduledJob`） | 不需要（只读） | #952 |
| `POST` | `/api/roster/exports/current/innovative-sme` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `jobs:write` API Key | 允许提交/取消/重试，服务端绑定 `initiated_by_type="admin"` | 匿名/撤销 `401` / 缺权或错面 `403`；已撤权凭旧 `jobId`/下载链接仍返回 `401` | 禁止调用 HTTP（定时任务仅走进程内 `dispatchScheduledJob`） | Session 写必需 | #952 |
| `POST` | `/api/roster/exports/current/little-giant` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `jobs:write` API Key | 允许提交/取消/重试，服务端绑定 `initiated_by_type="admin"` | 匿名/撤销 `401` / 缺权或错面 `403`；已撤权凭旧 `jobId`/下载链接仍返回 `401` | 禁止调用 HTTP（定时任务仅走进程内 `dispatchScheduledJob`） | Session 写必需 | #952 |
| `POST` | `/api/roster/exports/current/specialized-sme` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `jobs:write` API Key | 允许提交/取消/重试，服务端绑定 `initiated_by_type="admin"` | 匿名/撤销 `401` / 缺权或错面 `403`；已撤权凭旧 `jobId`/下载链接仍返回 `401` | 禁止调用 HTTP（定时任务仅走进程内 `dispatchScheduledJob`） | Session 写必需 | #952 |
| `POST` | `/api/roster/import/commit` | `roster-import-route` | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/import/duplicate-candidates` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/import/intake/:id` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/roster/import/intake/:id/browser-supplement` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/import/intake/:id/browser` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/roster/import/intake/:id/remove` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `POST` | `/api/roster/import/intake/:id/supplement` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/import/intake/browser` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/roster/import/preflight` | `roster-import-route` | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/import/receipts/history` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/import/receipts` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/import/receipts/items` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/roster/import/replay` | `roster-import-route` | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/ledger-years` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/recognitions` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/roster/title-cycle-dispositions/commit` | `title-cycle-disposition-route` | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/title-cycle-dispositions/current` | `title-cycle-disposition-route` | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/title-cycle-dispositions/history` | `title-cycle-disposition-route` | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/roster/title-cycle-dispositions/preflight` | `title-cycle-disposition-route` | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/uscc-research` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `business:read` API Key | 允许业务只读查询 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/roster/uscc-research` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` + `business:write` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 匿名/撤销 `401` / 缺权或错面 `403`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/sme-roster/files` | 无（现状公开/内联） | 管理员 Session 或 `rest` + `files:read` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 匿名/撤销 `401` / 缺权或错面 `403`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 |
