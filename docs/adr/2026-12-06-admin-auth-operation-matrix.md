# 逐入口操作矩阵（#947 配套清单）

关联：[管理员认证、同步执行身份与存量凭证切换 ADR](2026-12-06-admin-auth-and-execution-identities.md)、父票 [#942](https://github.com/MangMax/ningbo-specialized-sme-platform/issues/942)、子票 `#947`–`#954`。

基线盘点版本：`origin/main` `720832edd77d4d926200a1005ba4e2833efec617`（只读全量扫描，零遗漏）。

## 覆盖总览

- **新增认证与登录入口**：Better Auth `/api/auth/**`、前端 `/login`、运维 CLI `scripts/admin-auth.mjs`（`#948` / `#949`）
- **现有服务端路由与中间件**：共 **171** 项（`root` 2、`core` 54、`economic-indicators` 8、`lead-lists` 10、`sme-roster` 97）
- **MCP 协议面与工具目录**：传输协议全方法（握手 / `tools/list` 分页 / `tools/call` / `resources/*` / `prompts/*`）+ 全部 **78** 个已注册工具（`core` 18、`sme-roster` 60，当前 0 个 Resource/Prompt）
- **前端页面**：共 **24** 个现有业务/管理页面 + 新增 `/login`
- **后台与定时任务种类**：共 **7** 类（含 1 个现存定时任务 `roster_export_cleanup`，第三批旧库同步任务沿用同一服务主体契约）

## 1. 新增认证端点与前端页面入口（`#948` / `#949`）

| 入口 | 类型 | 身份来源 | 管理员允许动作 | 匿名预期 | 定时服务主体 | 落地票 |
|---|---|---|---|---|---|---|
| `POST /api/auth/sign-in/email` | Better Auth | 公开（邮箱+密码） | 登录签发 `business.auth_session` Cookie | 允许提交凭据；错误密码/非 admin/封禁账号拒绝，不泄露账号存在性 | 禁止 | `#948` |
| `POST /api/auth/sign-up/email` | Better Auth | 关闭 | 禁止（`disableSignUp: true`） | 拒绝 `403` / `404` | 禁止 | `#948` |
| `GET /api/auth/get-session` | Better Auth | Session Cookie | 返回当前管理员会话与基本资料（无密码/密钥） | 返回 `null`（`200`） | 禁止 | `#948` |
| `POST /api/auth/sign-out` | Better Auth | Session Cookie（需同源） | 删除数据库会话并清除 Cookie | 幂等清除/无副作用 | 禁止 | `#948` |
| `POST /api/auth/revoke-session` / `revoke-sessions` | Better Auth | 管理员 Session（需同源） | 立即删除指定或全部会话 | 拒绝 `401` | 禁止 | `#948` |
| `/api/auth/api-key/**` | `@better-auth/api-key` | 管理员 Session（需同源） | 创建（明文仅返回一次）、列表（仅前缀/元数据）、撤销管理员 API Key | 拒绝 `401` | 禁止 | `#948` |
| `/api/auth/admin/**` | Better Auth `admin()` | 管理员 Session（`role="admin"`） | 仅管理员可管理账号状态与会话撤销 | 拒绝 `401`/`403` | 禁止 | `#948` |
| `GET /login` | Vue 页面 | 访客专属（`only: "guest"`） | 已登录自动跳转校验后的本地 `?redirect=` 或 `/` | 允许展示登录页，不含任何业务数据 | 不适用 | `#949` |
| 全部 24 个现有 Vue 页面（见下表） | Vue 页面（SPA/可选 SSR） | 管理员 Session | 正常进入页面；401 自动清理缓存并带 `?redirect=` 跳 `/login` | 重定向 `/login?redirect=<localPath>`；匿名 HTML/SSR 不含敏感业务数据 | 不适用 | `#949` |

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

| MCP 方法 / 入口 | 身份来源 | 管理员允许动作 | 匿名 / 失效 / 撤销 / 错 Scope 预期 | 定时服务主体 |
|---|---|---|---|---|
| `initialize` / `notifications/initialized` | `mcp` scope 管理员 API Key（`Authorization: Bearer` / `X-API-Key`）或管理员 Session | 完成协议握手并绑定服务端 `authPrincipal` | HTTP `401`（`WWW-Authenticate: Bearer realm="mcp"`, `Cache-Control: no-store`） | 禁止 |
| `tools/list`（首页及任意 `cursor` 分页） | 同上（**每页重验**） | 返回已授权工具目录与稳定分页游标 | HTTP `401`；撤销后即使持有旧 `cursor` 亦立即拒绝 | 禁止 |
| `tools/call`（单条与 JSON-RPC 批量） | 同上（**执行期复核**） | 校验工具存在性与权限，注入服务端 `authPrincipal` 执行（与 REST 等价接口结论一致）；客户端 `actor` 不可冒充 | HTTP `401`（未认证/撤销）或 `403`（越权）；仅知工具名不可绕过 | 禁止 |
| `resources/list` / `resources/templates/list` | 同上（**每页重验**） | 返回已授权资源列表（当前注册数 0，规则对未来资源统一生效） | HTTP `401` | 禁止 |
| `resources/read` | 同上（**执行期按 URI 复核**） | 按目标资源对应业务权限读取 | HTTP `401` / `403`；仅知资源 URI 不能取得额外权限 | 禁止 |
| `prompts/list` / `prompts/get` | 同上 | 返回或读取已授权提示模板 | HTTP `401` | 禁止 |

### 2.2 已注册 78 个 MCP 工具逐项清单

> 全部 78 个工具在批次二统一收敛至**管理员主体（`mcp` scope API Key 或管理员 Session）**；此前 41 个匿名可读工具不再对匿名开放，37 个旧 `NUXT_MCP_TOKEN` 工具切换为新管理员主体（过渡期仅在显式 `NUXT_AUTH_LEGACY_TOKEN_FALLBACK=1` 时临时接受旧 token 并打 `warn`）。

| 所属模块 | 工具名 | 现状门禁 | 性质 (`readOnly` / `destructive`) | 目标授权主体与执行期规则 | 匿名 / 撤销预期 | 落地票 |
|---|---|---|---|---|---|---|
| `core` | `clear_runtime_logs` | 旧 `NUXT_MCP_TOKEN` | 写入 / 破坏性 | 管理员（`mcp` scope）；执行期复核权限，服务端覆盖 `actor` | HTTP `401` | #951 / #953 |
| `core` | `delete_ocr_result` | 旧 `NUXT_MCP_TOKEN` | 写入 / 破坏性 | 管理员（`mcp` scope）；执行期复核权限，服务端覆盖 `actor` | HTTP `401` | #951 |
| `core` | `get_file` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `core` | `get_file_maintenance` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `core` | `get_file_physical_intent` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `core` | `get_ocr_result` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `core` | `get_runtime_log` | 旧 `NUXT_MCP_TOKEN` | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 / #953 |
| `core` | `get_runtime_log_policy` | 旧 `NUXT_MCP_TOKEN` | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 / #953 |
| `core` | `list_files` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `core` | `list_page_images` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `core` | `list_runtime_logs` | 旧 `NUXT_MCP_TOKEN` | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 / #953 |
| `core` | `quarantine_file` | 旧 `NUXT_MCP_TOKEN` | 写入 / 破坏性 | 管理员（`mcp` scope）；执行期复核权限，服务端覆盖 `actor` | HTTP `401` | #951 |
| `core` | `recover_file` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` scope）；执行期复核权限，服务端覆盖 `actor` | HTTP `401` | #951 |
| `core` | `remove_file` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` scope）；执行期复核权限，服务端覆盖 `actor` | HTTP `401` | #951 |
| `core` | `restore_file` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` scope）；执行期复核权限，服务端覆盖 `actor` | HTTP `401` | #951 |
| `core` | `save_ocr_result` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` scope）；执行期复核权限，服务端覆盖 `actor` | HTTP `401` | #951 |
| `core` | `set_runtime_log_policy` | 旧 `NUXT_MCP_TOKEN` | 写入 / 破坏性 | 管理员（`mcp` scope）；执行期复核权限，服务端覆盖 `actor` | HTTP `401` | #951 / #953 |
| `core` | `update_file` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` scope）；执行期复核权限，服务端覆盖 `actor` | HTTP `401` | #951 |
| `sme-roster` | `commit_enterprise_fact` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` scope）；执行期复核权限，服务端覆盖 `actor` | HTTP `401` | #951 |
| `sme-roster` | `commit_event_corrections` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` scope）；执行期复核权限，服务端覆盖 `actor` | HTTP `401` | #951 |
| `sme-roster` | `commit_file_parse_result` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` scope）；执行期复核权限，服务端覆盖 `actor` | HTTP `401` | #951 |
| `sme-roster` | `commit_qualification_decision` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` scope）；执行期复核权限，服务端覆盖 `actor` | HTTP `401` | #951 |
| `sme-roster` | `commit_roster_evidence_corrections` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` scope）；执行期复核权限，服务端覆盖 `actor` | HTTP `401` | #951 |
| `sme-roster` | `commit_title_cycle_disposition` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` scope）；执行期复核权限，服务端覆盖 `actor` | HTTP `401` | #951 |
| `sme-roster` | `difference_snapshot` | 旧 `NUXT_MCP_TOKEN` | 混合/未标 | 管理员（`mcp` scope）；执行期复核权限，服务端覆盖 `actor` | HTTP `401` | #951 |
| `sme-roster` | `get_current_difference_decision` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `get_current_title_cycle_dispositions` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `get_difference_decision` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `get_enterprise_alias` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `get_enterprise_alias_history` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `get_enterprise_detail` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `get_enterprise_facts` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `get_enterprise_profile` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `get_enterprise_profile_history` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `get_event_correction_audit` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `get_file_parse_history` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `get_file_parse_result` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `get_official_event` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `get_platform_batch` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `get_platform_batch_item` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `get_platform_business_process` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `get_platform_capabilities` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `get_platform_declaration` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `get_platform_recognized_record` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `get_roster_evidence` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `get_roster_evidence_audit` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `get_roster_evidence_correction_batch` | 旧 `NUXT_MCP_TOKEN` | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `get_roster_import_receipt` | 旧 `NUXT_MCP_TOKEN` | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `list_current_qualified_enterprises` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `list_difference_decision_history` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `list_differences` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `list_enterprise_aliases` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `list_enterprises` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `list_file_parts` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `list_platform_business_processes` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `list_platform_declarations` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `list_platform_queries` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `list_platform_recognized_directory` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `list_roster_import_items` | 旧 `NUXT_MCP_TOKEN` | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `list_roster_import_receipts` | 旧 `NUXT_MCP_TOKEN` | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `list_title_cycle_disposition_history` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `maintain_enterprise_alias` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` scope）；执行期复核权限，服务端覆盖 `actor` | HTTP `401` | #951 |
| `sme-roster` | `patch_enterprise_profile` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` scope）；执行期复核权限，服务端覆盖 `actor` | HTTP `401` | #951 |
| `sme-roster` | `preflight_enterprise_fact` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` scope）；执行期复核权限，服务端覆盖 `actor` | HTTP `401` | #951 |
| `sme-roster` | `preflight_event_corrections` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` scope）；执行期复核权限，服务端覆盖 `actor` | HTTP `401` | #951 |
| `sme-roster` | `preflight_file_parse_result` | 旧 `NUXT_MCP_TOKEN` | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `preflight_qualification_decision` | 旧 `NUXT_MCP_TOKEN` | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `preflight_roster_batch` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `preflight_roster_evidence_corrections` | 旧 `NUXT_MCP_TOKEN` | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `preflight_title_cycle_disposition` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` scope）；执行期复核权限，服务端覆盖 `actor` | HTTP `401` | #951 |
| `sme-roster` | `query_platform` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `query_records` | 现状匿名公开 | 只读 | 管理员（`mcp` scope）；与等价 REST 查询同判 | HTTP `401` | #951 |
| `sme-roster` | `retry_platform_batch` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` scope）；执行期复核权限，服务端覆盖 `actor` | HTTP `401` | #951 |
| `sme-roster` | `save_difference_decision` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` scope）；执行期复核权限，服务端覆盖 `actor` | HTTP `401` | #951 |
| `sme-roster` | `save_parse_result` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` scope）；执行期复核权限，服务端覆盖 `actor` | HTTP `401` | #951 |
| `sme-roster` | `save_roster_batch` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` scope）；执行期复核权限，服务端覆盖 `actor` | HTTP `401` | #951 |
| `sme-roster` | `set_file_category` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` scope）；执行期复核权限，服务端覆盖 `actor` | HTTP `401` | #951 |
| `sme-roster` | `submit_platform_batch` | 旧 `NUXT_MCP_TOKEN` | 写入 | 管理员（`mcp` scope）；执行期复核权限，服务端覆盖 `actor` | HTTP `401` | #951 |

## 3. 后台任务与定时任务执行矩阵（`#952`）

| 任务种类 (`kind`) | 所属模块 | 计划声明 (`schedule`) | 手动提交归属 | 定时自动触发归属 | 取消/重试/产物下载权限 |
|---|---|---|---|---|---|
| `render-pages` | `core` | 无 | `admin:<userId>`（`session`/`api_key`） | **禁止**（未声明 `schedule`） | 仅管理员实时校验 |
| `ocr` | `core` | 无 | `admin:<userId>`（`session`/`api_key`） | **禁止** | 仅管理员实时校验；执行期服务端读取 `core.ocrToken` |
| `difference-snapshot` | `sme-roster` | 无 | `admin:<userId>`（`session`/`api_key`） | **禁止** | 仅管理员实时校验；执行期服务端读取 `sme-roster.miitCookie` |
| `platform-query-batch` | `sme-roster` | 无 | `admin:<userId>`（`session`/`api_key`） | **禁止** | 仅管理员实时校验 |
| `current-roster-export` | `sme-roster` | 无 | `admin:<userId>`（`session`/`api_key`） | **禁止** | 仅管理员实时校验；`GET /api/job-artifacts/:id` 撤权即拒 |
| `roster_export_cleanup` | `sme-roster` | `0 * * * *`（每小时整点） | 手动重试记 `admin:<userId>` + `retry_of_job_id` | `service` / `scheduler:roster_export_cleanup` / `nitro_schedule` | 仅管理员查看/重试；服务主体不可代管理员操作 |
| `lead-list-version-export` | `lead-lists` | 无 | `admin:<userId>`（`session`/`api_key`） | **禁止** | 仅管理员实时校验；`GET /api/lead-lists/exports/:jobId/download` 撤权即拒 |
| *第三批预留：旧库同步任务* | *第三批模块* | *待第三批声明* | 手动重跑记管理员 + `retry_of_job_id` | `service` / `scheduler:<syncKind>` / `nitro_schedule` | 本批不连接旧库；仅固化服务主体契约与隔离演练 |

## 4. 全部 171 个服务端 HTTP 路由与中间件矩阵（`#950` / `#952` / `#953`）

### 4.1 `root`（2 项）

| 方法 | 路径 / 中间件 | 现状守卫 | 目标身份来源 | 管理员允许动作 | 匿名 / 失效预期 | 定时服务主体 | CSRF 来源校验 | 落地票 |
|---|---|---|---|---|---|---|---|---|
| `ALL` | `/api/:unmatched*` | 无（现状公开/内联） | 兜底路由 | 返回 `404`（不回退 SPA HTML） | 返回 `404`（不泄露内部路由表） | 禁止调用 HTTP | 不适用 | #950 |
| `GET` | `/api/health` | 无（现状公开/内联） | 公开（无需凭据） | 允许 `200` 最小存活检查 | 允许 `200` `{ ok: true, status: "ok" }`（不暴露业务行数） | 不适用（进程内不走 HTTP） | 不需要（只读） | #950 |

### 4.2 `core`（54 项）

| 方法 | 路径 / 中间件 | 现状守卫 | 目标身份来源 | 管理员允许动作 | 匿名 / 失效预期 | 定时服务主体 | CSRF 来源校验 | 落地票 |
|---|---|---|---|---|---|---|---|---|
| `GET` | `/api/core/dictionaries/:kind` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/core/dictionaries/:kind` | `sameOriginBrowserAccess` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/core/enterprises/:id/details` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/core/enterprises/:id/details` | `requireApiToken`, `sameOriginBrowserAccess` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `PATCH` | `/api/core/enterprises/:id/membership` | `requireApiToken` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/core/enterprises/:id/sources` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/core/enterprises` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/core/enterprises` | `requireApiToken` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `POST` | `/api/core/enterprises/match-candidates` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/file-library` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 |
| `GET` | `/api/files/:path*` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `HEAD` | `/api/files/:path*` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `DELETE` | `/api/files/:id` | `requireApiToken` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `GET` | `/api/files/:id` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `HEAD` | `/api/files/:id` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `PATCH` | `/api/files/:id` | `requireApiToken` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `GET` | `/api/files/:id/maintenance` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `DELETE` | `/api/files/:id/ocr-pages/:page` | `ocr-page-http-106` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `GET` | `/api/files/:id/ocr-pages/:page` | `ocr-page-http-106` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `PUT` | `/api/files/:id/ocr-pages/:page` | `ocr-page-http-106` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `GET` | `/api/files/:id/physical-recovery` | `file-physical-route` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `POST` | `/api/files/:id/physical-recovery` | `file-physical-route` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `POST` | `/api/files/:id/restore` | `requireApiToken` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `GET` | `/api/files` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 |
| `POST` | `/api/files/register` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 |
| `DELETE` | `/api/jobs/:id` | `requireApiToken`, `requireJobsWritable` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许提交/取消/重试，服务端绑定 `initiated_by_type="admin"` | 拒绝 `401`；已撤权凭旧 `jobId`/下载链接仍返回 `401` | 禁止调用 HTTP（定时任务仅走进程内 `dispatchScheduledJob`） | Session 写必需 | #952 |
| `GET` | `/api/jobs/:id` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许查询任务列表/详情/计划状态 | 拒绝 `401`；已撤权凭旧 `jobId`/下载链接仍返回 `401` | 禁止调用 HTTP（定时任务仅走进程内 `dispatchScheduledJob`） | 不需要（只读） | #952 |
| `GET` | `/api/jobs` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许查询任务列表/详情/计划状态 | 拒绝 `401`；已撤权凭旧 `jobId`/下载链接仍返回 `401` | 禁止调用 HTTP（定时任务仅走进程内 `dispatchScheduledJob`） | 不需要（只读） | #952 |
| `POST` | `/api/jobs` | `requireApiToken`, `requireJobsWritable` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许提交/取消/重试，服务端绑定 `initiated_by_type="admin"` | 拒绝 `401`；已撤权凭旧 `jobId`/下载链接仍返回 `401` | 禁止调用 HTTP（定时任务仅走进程内 `dispatchScheduledJob`） | Session 写必需 | #952 |
| `GET` | `/api/jobs/kinds` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许查询任务列表/详情/计划状态 | 拒绝 `401`；已撤权凭旧 `jobId`/下载链接仍返回 `401` | 禁止调用 HTTP（定时任务仅走进程内 `dispatchScheduledJob`） | 不需要（只读） | #952 |
| `GET` | `/api/logs/:id` | `createLoggingRoute(logAccessAllowed)` | 管理员 Session（写需 CSRF）或 `rest` API Key（复用 `dispatchLogAction`） | 允许读取日志列表/详情/策略 | 拒绝 `401`（`log_access_denied`，`Cache-Control: no-store`） | 禁止调用 HTTP | 不需要（只读） | #953 |
| `POST` | `/api/logs/clear` | `createLoggingRoute(logAccessAllowed)` | 管理员 Session（写需 CSRF）或 `rest` API Key（复用 `dispatchLogAction`） | 允许修改策略/清理日志并写入审计主体 | 拒绝 `401`（`log_access_denied`，`Cache-Control: no-store`） | 禁止调用 HTTP | Session 写必需 | #953 |
| `POST` | `/api/logs/client` | `client-log-route(logAccessAllowed)` | 管理员 Session（全登记页）或匿名同源限流（仅 `page="login"`） | 允许上报全部已登记页面的受控分类错误，记 `actor.type="admin"` | 仅允许同源 `page="login"` 且固定安全错误枚举（限流 120/30 rpm），其余 `401` | 禁止调用 HTTP | 强制同源 Origin 校验 | #953 |
| `GET` | `/api/logs` | `createLoggingRoute(logAccessAllowed)` | 管理员 Session（写需 CSRF）或 `rest` API Key（复用 `dispatchLogAction`） | 允许读取日志列表/详情/策略 | 拒绝 `401`（`log_access_denied`，`Cache-Control: no-store`） | 禁止调用 HTTP | 不需要（只读） | #953 |
| `GET` | `/api/logs/policy` | `createLoggingRoute(logAccessAllowed)` | 管理员 Session（写需 CSRF）或 `rest` API Key（复用 `dispatchLogAction`） | 允许读取日志列表/详情/策略 | 拒绝 `401`（`log_access_denied`，`Cache-Control: no-store`） | 禁止调用 HTTP | 不需要（只读） | #953 |
| `PATCH` | `/api/logs/policy` | `createLoggingRoute(logAccessAllowed)` | 管理员 Session（写需 CSRF）或 `rest` API Key（复用 `dispatchLogAction`） | 允许修改策略/清理日志并写入审计主体 | 拒绝 `401`（`log_access_denied`，`Cache-Control: no-store`） | 禁止调用 HTTP | Session 写必需 | #953 |
| `DELETE` | `/api/ocr-results` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/ocr-results` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/ocr-results` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/ocr-results/markdown` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/pdf-pages` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/pdf-pages` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/scheduled-tasks` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许查询任务列表/详情/计划状态 | 拒绝 `401`；已撤权凭旧 `jobId`/下载链接仍返回 `401` | 禁止调用 HTTP（定时任务仅走进程内 `dispatchScheduledJob`） | 不需要（只读） | #952 |
| `POST` | `/api/settings/credentials/:key/reveal` | `credentialsHandler` | 管理员 Session（写/reveal 需 CSRF）或 `rest` API Key | 允许显式查看原值（`no-store`，不落日志正文） | 拒绝 `401`（消除现状 `security: []` 裸露） | 禁止调用 HTTP（任务执行期直接由服务端读库） | Session 写必需 | #950 |
| `DELETE` | `/api/settings/credentials` | `credentialsHandler` | 管理员 Session（写/reveal 需 CSRF）或 `rest` API Key | 允许更新/清除已登记外部凭据并记审计 | 拒绝 `401`（消除现状 `security: []` 裸露） | 禁止调用 HTTP（任务执行期直接由服务端读库） | Session 写必需 | #950 |
| `GET` | `/api/settings/credentials` | `credentialsHandler` | 管理员 Session（写/reveal 需 CSRF）或 `rest` API Key | 允许查看遮罩状态 | 拒绝 `401`（消除现状 `security: []` 裸露） | 禁止调用 HTTP（任务执行期直接由服务端读库） | 不需要（只读） | #950 |
| `PATCH` | `/api/settings/credentials` | `credentialsHandler` | 管理员 Session（写/reveal 需 CSRF）或 `rest` API Key | 允许更新/清除已登记外部凭据并记审计 | 拒绝 `401`（消除现状 `security: []` 裸露） | 禁止调用 HTTP（任务执行期直接由服务端读库） | Session 写必需 | #950 |
| `GET` | `/api/task-center/:id` | `taskCenter.createRoute` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许查询任务列表/详情/计划状态 | 拒绝 `401`；已撤权凭旧 `jobId`/下载链接仍返回 `401` | 禁止调用 HTTP（定时任务仅走进程内 `dispatchScheduledJob`） | 不需要（只读） | #952 |
| `POST` | `/api/task-center/:id/cancel` | `taskCenter.createRoute` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许提交/取消/重试，服务端绑定 `initiated_by_type="admin"` | 拒绝 `401`；已撤权凭旧 `jobId`/下载链接仍返回 `401` | 禁止调用 HTTP（定时任务仅走进程内 `dispatchScheduledJob`） | Session 写必需 | #952 |
| `POST` | `/api/task-center/:id/retry` | `taskCenter.createRoute` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许提交/取消/重试，服务端绑定 `initiated_by_type="admin"` | 拒绝 `401`；已撤权凭旧 `jobId`/下载链接仍返回 `401` | 禁止调用 HTTP（定时任务仅走进程内 `dispatchScheduledJob`） | Session 写必需 | #952 |
| `GET` | `/api/task-center/events` | 无（现状公开/内联） | 管理员 Session Cookie（浏览器 EventSource）或 `rest` API Key | 允许建立 SSE 仅刷新信号流（无业务载荷/凭据）；撤权后重连即拒 | 拒绝 `401` | 禁止调用 HTTP | 不需要（只读 GET） | #952 |
| `GET` | `/api/task-center` | `taskCenter.createRoute` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许查询任务列表/详情/计划状态 | 拒绝 `401`；已撤权凭旧 `jobId`/下载链接仍返回 `401` | 禁止调用 HTTP（定时任务仅走进程内 `dispatchScheduledJob`） | 不需要（只读） | #952 |
| `MIDDLEWARE` | `openapi-prod-guard` | 无（现状公开/内联） | 无（构建态环境隔离中间件） | 开发态可访问 `/_openapi.json` / `/_scalar`；生产态一律 404 | 生产态 404；开发态按本地开发规则 | 禁止调用 HTTP | 不适用 | #950 |
| `MIDDLEWARE` | `tus` | `requirePostgresFileWrite` | 管理员 Session Cookie（写方法需同源 CSRF）或 `rest` API Key | 允许 `/api/uploads` 及 `/api/uploads/:id` 分片上传生命周期 | 拒绝 `401`（含 `POST`/`PATCH`/`HEAD`/`DELETE`；`OPTIONS` 仅按白名单来源） | 禁止调用 HTTP | Session 写请求必需 | #950 / #952 |

### 4.3 `economic-indicators`（8 项）

| 方法 | 路径 / 中间件 | 现状守卫 | 目标身份来源 | 管理员允许动作 | 匿名 / 失效预期 | 定时服务主体 | CSRF 来源校验 | 落地票 |
|---|---|---|---|---|---|---|---|---|
| `POST` | `/api/economic-indicators/adoptions` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `POST` | `/api/economic-indicators/materials` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/economic-indicators/panorama-export` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `GET` | `/api/economic-indicators/panorama` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/economic-indicators/provenance` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/economic-indicators/values` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/economic-indicators/values` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `POST` | `/api/economic-indicators/workbook` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |

### 4.4 `lead-lists`（10 项）

| 方法 | 路径 / 中间件 | 现状守卫 | 目标身份来源 | 管理员允许动作 | 匿名 / 失效预期 | 定时服务主体 | CSRF 来源校验 | 落地票 |
|---|---|---|---|---|---|---|---|---|
| `GET` | `/api/lead-lists/exports/:jobId/download` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许按实时权限下载产物（`private, no-store`） | 拒绝 `401`；已撤权凭旧 `jobId`/下载链接仍返回 `401` | 禁止调用 HTTP（定时任务仅走进程内 `dispatchScheduledJob`） | 不需要（只读） | #952 |
| `POST` | `/api/lead-lists/exports` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许提交/取消/重试，服务端绑定 `initiated_by_type="admin"` | 拒绝 `401`；已撤权凭旧 `jobId`/下载链接仍返回 `401` | 禁止调用 HTTP（定时任务仅走进程内 `dispatchScheduledJob`） | Session 写必需 | #952 |
| `GET` | `/api/lead-lists/versions/:id/identities` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/lead-lists/versions/:id` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/lead-lists/versions/:id/sources` | `requireApiToken`, `sameOriginBrowserAccess` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/lead-lists/versions/:id/sources/:sourceId/download` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `POST` | `/api/lead-lists/versions/:id/supplement` | `requireApiToken`, `sameOriginBrowserAccess` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `POST` | `/api/lead-lists/versions/browser-create` | `sameOriginBrowserAccess` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/lead-lists/versions` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/lead-lists/versions` | `requireApiToken` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |

### 4.5 `sme-roster`（97 项）

| 方法 | 路径 / 中间件 | 现状守卫 | 目标身份来源 | 管理员允许动作 | 匿名 / 失效预期 | 定时服务主体 | CSRF 来源校验 | 落地票 |
|---|---|---|---|---|---|---|---|---|
| `GET` | `/api/enterprises/:id` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/export` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `POST` | `/api/files/:id/event-sync/browser-commit` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `POST` | `/api/files/:id/event-sync/browser-preflight` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `POST` | `/api/files/:id/event-sync/commit` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `POST` | `/api/files/:id/event-sync/preflight` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `GET` | `/api/files/:id/parse-result` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `PATCH` | `/api/files/:id/parse-result` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `PUT` | `/api/files/:id/parse-result` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `POST` | `/api/files/:id/parse-result/commit` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `GET` | `/api/files/:id/parse-result/history` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `POST` | `/api/files/:id/parse-result/preflight` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `GET` | `/api/files/:id/segments` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `POST` | `/api/files/:id/segments/commit` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `POST` | `/api/files/:id/segments/preflight` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件登记/维护/恢复/删除/OCR 页写回并由服务端归属操作人 | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | Session 写必需 | #950 / #952 |
| `GET` | `/api/job-artifacts/:id` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许按实时权限下载产物（`private, no-store`） | 拒绝 `401`；已撤权凭旧 `jobId`/下载链接仍返回 `401` | 禁止调用 HTTP（定时任务仅走进程内 `dispatchScheduledJob`） | 不需要（只读） | #952 |
| `GET` | `/api/platform/batches/:batchId` | `platform-batch-route` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/platform/batches/:batchId/items/:itemId` | `platform-batch-route` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/platform/batches/:batchId/retry` | `platform-batch-route` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `POST` | `/api/platform/batches` | `platform-batch-route` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/platform/business-processes` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/platform/business-processes/:recordId` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/platform/capabilities` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/platform/declarations` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/platform/declarations/:recordId` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/platform/filter-options` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/platform/queries` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/platform/query` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/platform/recognized-directory` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/platform/recognized-directory/:recordId` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `DELETE` | `/api/platform/records/:id/previous` | `requireApiToken` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/platform/snapshots` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/platform/snapshots/diff` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/records` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/browser-context` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/current-enterprises` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/decision-lifecycle/:id` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/roster/decision-lifecycle/commands` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/decision-lifecycle/current` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/decision-lifecycle/history` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/roster/decision-lifecycle/qualification-commit` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `POST` | `/api/roster/decision-lifecycle/qualification-preflight` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/dictionaries/titles` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/difference-snapshots/:id` | `requireApiToken` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/roster/difference-snapshots` | `requireApiToken` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/differences` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/enterprises` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/enterprises/:id` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `PATCH` | `/api/roster/enterprises/:id` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/enterprises/:id/aliases/:aliasId` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `PATCH` | `/api/roster/enterprises/:id/aliases/:aliasId` | `requireApiToken` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/enterprises/:id/aliases/:aliasId/history` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/enterprises/:id/aliases` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/enterprises/:id/facts` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/roster/enterprises/:id/facts/browser-commit` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `POST` | `/api/roster/enterprises/:id/facts/browser-preflight` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `POST` | `/api/roster/enterprises/:id/facts/commit` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `POST` | `/api/roster/enterprises/:id/facts/preflight` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/enterprises/:id/profile-history` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/enterprises/:id/profile` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/events/:id` | `roster-event-correction-route` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/events/:id/audit` | `roster-event-correction-route` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/roster/events/corrections/commit` | `roster-event-correction-route` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `POST` | `/api/roster/events/corrections/preflight` | `roster-event-correction-route` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/evidence/:id` | `roster-evidence-correction-route` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/evidence/:id/audit` | `roster-evidence-correction-route` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/evidence/corrections/batches/:key` | `roster-evidence-correction-route` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/roster/evidence/corrections/commit` | `roster-evidence-correction-route` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `POST` | `/api/roster/evidence/corrections/preflight` | `roster-evidence-correction-route` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `POST` | `/api/roster/evidence/pages` | `createCoreRouteHandler` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/export` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 / #952 |
| `GET` | `/api/roster/exports/current/capabilities` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许查询任务列表/详情/计划状态 | 拒绝 `401`；已撤权凭旧 `jobId`/下载链接仍返回 `401` | 禁止调用 HTTP（定时任务仅走进程内 `dispatchScheduledJob`） | 不需要（只读） | #952 |
| `POST` | `/api/roster/exports/current/innovative-sme` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许提交/取消/重试，服务端绑定 `initiated_by_type="admin"` | 拒绝 `401`；已撤权凭旧 `jobId`/下载链接仍返回 `401` | 禁止调用 HTTP（定时任务仅走进程内 `dispatchScheduledJob`） | Session 写必需 | #952 |
| `POST` | `/api/roster/exports/current/little-giant` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许提交/取消/重试，服务端绑定 `initiated_by_type="admin"` | 拒绝 `401`；已撤权凭旧 `jobId`/下载链接仍返回 `401` | 禁止调用 HTTP（定时任务仅走进程内 `dispatchScheduledJob`） | Session 写必需 | #952 |
| `POST` | `/api/roster/exports/current/specialized-sme` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许提交/取消/重试，服务端绑定 `initiated_by_type="admin"` | 拒绝 `401`；已撤权凭旧 `jobId`/下载链接仍返回 `401` | 禁止调用 HTTP（定时任务仅走进程内 `dispatchScheduledJob`） | Session 写必需 | #952 |
| `POST` | `/api/roster/import/commit` | `roster-import-route` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/import/duplicate-candidates` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/import/intake/:id` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/roster/import/intake/:id/browser-supplement` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/import/intake/:id/browser` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/roster/import/intake/:id/remove` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `POST` | `/api/roster/import/intake/:id/supplement` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/import/intake/browser` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/roster/import/preflight` | `roster-import-route` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/import/receipts/history` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/import/receipts` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/import/receipts/items` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/roster/import/replay` | `roster-import-route` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/ledger-years` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/recognitions` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/roster/title-cycle-dispositions/commit` | `title-cycle-disposition-route` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/title-cycle-dispositions/current` | `title-cycle-disposition-route` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `GET` | `/api/roster/title-cycle-dispositions/history` | `title-cycle-disposition-route` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/roster/title-cycle-dispositions/preflight` | `title-cycle-disposition-route` | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/roster/uscc-research` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务只读查询 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | 不需要（只读） | #950 |
| `POST` | `/api/roster/uscc-research` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许业务写入/预检/提交；服务端覆写操作人，拒绝客户端伪造 | 拒绝 `401`（移除原 `sameOriginBrowserAccess` 匿名放行） | 禁止调用 HTTP（后台身份不可代管理员办理） | Session 写必需 | #950 |
| `GET` | `/api/sme-roster/files` | 无（现状公开/内联） | 管理员 Session（写需 CSRF）或 `rest` API Key | 允许文件列表/元数据/字节下载/导出（`private, no-store`） | 拒绝 `401`（无匿名文件/导出泄露） | 禁止调用 HTTP | 不需要（只读） | #950 |
