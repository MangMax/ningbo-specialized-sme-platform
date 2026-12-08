# 浏览器管理员账号管理与命令行恢复

负责人已批准此决定。[#958](https://github.com/MangMax/ningbo-specialized-sme-platform/issues/958) 属于 [#956](https://github.com/MangMax/ningbo-specialized-sme-platform/issues/956)，修订 [#947 认证 ADR §4.1](2026-12-06-admin-auth-and-execution-identities.md) 的仅 CLI 管理边界。浏览器能力由 [#959](https://github.com/MangMax/ningbo-specialized-sme-platform/issues/959) 实施和验收。

## 决定

- 运维负责按人明确授予和撤销账号管理资格。服务器仅接受仍获运维指定、账号可用、使用本人有效浏览器会话且通过同源 CSRF 校验的操作者。普通管理员、REST/MCP 密钥（含指定操作者本人名下的密钥）和任务服务主体均无此权限。
- 开通为他人建立独立实名管理员账号。停用和恢复针对其他现有管理员，包括已经获运维指定的管理员。开通本身只产生普通管理员账号。停用、恢复、CLI 初始化和改密均不授予或撤销指定资格。恢复后仍获运维指定的人经新登录可再次办理账号管理。若运维已撤销指定，恢复后只有普通管理员权限。
- 后端禁止停用本人，也禁止停用后没有任何仍可登录的指定账号管理员。可登录指账号可用且能够重新登录，无需此刻在线。提交停用时按当前状态校验，确保并发操作也遵守上述约束。被拒操作不得改变账号、会话或密钥。
- 停用时同步撤销目标的全部会话、禁用其全部密钥。恢复只解除停用，访问须重新登录，旧会话和密钥继续失效。排队任务在领取前按 [#952](https://github.com/MangMax/ningbo-specialized-sme-platform/issues/952) 复核当次授权账号（有重试时取最后重试人，否则取原发起人），该账号已停用则以 `initiator_revoked` 阻止执行。任务和产物访问仍按当前权限校验。账号操作结果须能按服务端确认的操作者和目标从日志回读。

## 命令行与基线

首位管理员由运维在受控终端运行 [`scripts/admin-auth.mjs`](../../scripts/admin-auth.mjs) 的 `bootstrap --email <email> --name <name>`。首位账号也须经运维明确指定才具备浏览器账号管理资格。没有可登录的指定账号时，由运维用 `enable-admin --email <email>` 解封仍获指定的账号，忘记密码时用 `reset-password --email <email>` 重置并清除目标旧会话，再由本人重新登录。若已无人获指定，由运维另行指定。运维 CLI 保留 `create-admin` 和 `disable-admin`。

决策基线 `e117d8b7bac0ee005022aa1b2beaa1be77881eea` 的 CLI 在事务锁内检查是否已存在任何管理员，含停用账号。已有管理员时拒绝再次 `bootstrap`。`enable-admin` 仅解除停用，`reset-password` 仅更新凭据并撤销会话。[现有认证表](../../db/postgresql/auth-schema.sql) 用 `role` 和 `banned` 表达管理员身份和停用状态；运维指定资格的记录与服务端校验方式由实施阶段明确，涉及持久化按[存储约束](../agents/storage-restraint.md)处理。

## 后续验收样例

| 操作 | 预期 |
|---|---|
| 指定管理员甲用本人有效会话开通乙，再停用并恢复乙 | 允许。日志可按甲和乙回读。乙停用后用旧会话或密钥请求均被拒，持旧产物链接也无法下载；停用期间领取由乙授权的任务按 #952 拒绝。乙恢复后可新登录，仍是普通管理员，旧密钥仍无效。 |
| 甲恢复另一位停用管理员乙，乙的指定资格仍有效 | 允许。乙重新登录后可管理其他管理员。若乙的指定已被运维撤销，重新登录后仍不得办理账号管理。 |
| 普通管理员、甲自己的 REST/MCP 密钥、无有效会话或未通过同源校验的请求提交同一操作 | 拒绝，目标状态维持原样。 |
| 甲提交停用本人，或提交会使可登录指定管理员归零的操作（含并发互停） | 拒绝相应操作。仍可登录的普通管理员不计入保护人数。 |
| 空库初始化，或已有管理员但指定账号均无法登录 | 空库由运维 `bootstrap`。已有管理员时再次 `bootstrap` 被拒，按需由运维 `enable-admin` 或 `reset-password`，再以新登录回读。 |

## 运维步骤

先备份存量数据库。在受控环境用目标 PostgreSQL 19 的 `psql` 执行 [账号管理迁移](../../upgrade/pg/2026-12-admin-account-management/apply.sql)，再启动新版本。新库随标准建库脚本初始化。资格由 `business.auth_user.account_manager` 按账号 ID 持久化，现存账号和新账号均默认为未指定。

```sh
psql -X -f upgrade/pg/2026-12-admin-account-management/apply.sql
node scripts/admin-auth.mjs grant-account-management --email <email>
node scripts/admin-auth.mjs revoke-account-management --email <email>
```

运行前在该受控终端配置目标数据库连接及现有认证、日志环境变量。先通过 CLI 开通账号，再按实名邮箱明确授予。获指定者可在登录后的「设置 → 账号管理」核对名单，按每位管理员打开操作日志和目标日志。运维撤销资格立即生效；持有旧会话的请求也会按数据库当前状态校验。账号停用仍保留指定资格，运维可用 `enable-admin` 或 `reset-password` 恢复已指定者的登录条件。

浏览器提交后会等待日志存储确认。若账号变更已经提交而日志写入未获确认，界面会明确显示该状态，运维可按请求标识检查日志存储。日志记录账号标识、操作及结果，人员姓名、邮箱和密码仅用于账号本身。
