COMMENT ON TABLE business.auth_user IS '管理员认证账号表（Better Auth user 模型）。';
COMMENT ON COLUMN business.auth_user.id IS '账号主键 ID。';
COMMENT ON COLUMN business.auth_user.name IS '账号实名展示名称。';
COMMENT ON COLUMN business.auth_user.email IS '唯一登录邮箱。';
COMMENT ON COLUMN business.auth_user.email_verified IS '邮箱是否已核验。';
COMMENT ON COLUMN business.auth_user.image IS '可选头像地址。';
COMMENT ON COLUMN business.auth_user.created_at IS '账号创建时间（UTC）。';
COMMENT ON COLUMN business.auth_user.updated_at IS '账号最近更新时间（UTC）。';
COMMENT ON COLUMN business.auth_user.role IS '服务端受控角色，仅允许 admin 或 user。';
COMMENT ON COLUMN business.auth_user.banned IS '账号是否已封禁。';
SELECT EXISTS (
  SELECT FROM information_schema.columns
  WHERE table_schema = 'business' AND table_name = 'auth_user' AND column_name = 'account_manager'
) AS has_account_manager \gset
\if :has_account_manager
COMMENT ON COLUMN business.auth_user.account_manager IS '运维按人授予的浏览器账号管理资格，默认未授予。';
\endif

COMMENT ON TABLE business.auth_session IS '浏览器管理员数据库会话表（Better Auth session 模型）。';
COMMENT ON COLUMN business.auth_session.id IS '会话主键 ID。';
COMMENT ON COLUMN business.auth_session.token IS '会话唯一令牌。';
COMMENT ON COLUMN business.auth_session.user_id IS '关联的认证账号 ID。';
COMMENT ON COLUMN business.auth_session.expires_at IS '会话过期时间（UTC）。';
COMMENT ON COLUMN business.auth_session.created_at IS '会话创建时间（UTC）。';
COMMENT ON COLUMN business.auth_session.updated_at IS '会话最近续期或更新时间（UTC）。';
COMMENT ON COLUMN business.auth_session.ip_address IS '最小化采集的来源 IP（默认留空）。';
COMMENT ON COLUMN business.auth_session.user_agent IS '截断至 256 字符的客户端标识。';

COMMENT ON TABLE business.auth_account IS '认证凭据关联表（Better Auth account 模型，存放邮箱密码 scrypt 哈希）。';
COMMENT ON COLUMN business.auth_account.id IS '凭据记录主键 ID。';
COMMENT ON COLUMN business.auth_account.account_id IS '提供方侧账号标识（本地密码固定为 user_id）。';
COMMENT ON COLUMN business.auth_account.provider_id IS '认证提供方标识（本地密码为 credential）。';
COMMENT ON COLUMN business.auth_account.user_id IS '关联的认证账号 ID。';
COMMENT ON COLUMN business.auth_account.password IS 'Better Auth scrypt 密码哈希。';
COMMENT ON COLUMN business.auth_account.access_token IS '上游核心模型预留的 OAuth 访问令牌列（本系统未启用）。';
COMMENT ON COLUMN business.auth_account.refresh_token IS '上游核心模型预留的 OAuth 刷新令牌列（本系统未启用）。';
COMMENT ON COLUMN business.auth_account.id_token IS '上游核心模型预留的 OAuth 身份令牌列（本系统未启用）。';
COMMENT ON COLUMN business.auth_account.access_token_expires_at IS '上游核心模型预留的访问令牌过期时间（UTC）。';
COMMENT ON COLUMN business.auth_account.refresh_token_expires_at IS '上游核心模型预留的刷新令牌过期时间（UTC）。';
COMMENT ON COLUMN business.auth_account.scope IS '上游核心模型预留的 OAuth 授权范围列。';
COMMENT ON COLUMN business.auth_account.created_at IS '记录创建时间（UTC）。';
COMMENT ON COLUMN business.auth_account.updated_at IS '记录最近更新时间（UTC）。';

COMMENT ON TABLE business.auth_verification IS 'Better Auth 核心内部校验令牌表（到期自动清理）。';
COMMENT ON COLUMN business.auth_verification.id IS '校验记录主键 ID。';
COMMENT ON COLUMN business.auth_verification.identifier IS '校验目标标识。';
COMMENT ON COLUMN business.auth_verification.value IS '校验值。';
COMMENT ON COLUMN business.auth_verification.expires_at IS '校验记录过期时间（UTC）。';
COMMENT ON COLUMN business.auth_verification.created_at IS '创建时间（UTC）。';
COMMENT ON COLUMN business.auth_verification.updated_at IS '最近更新时间（UTC）。';

COMMENT ON TABLE business.auth_api_key IS '管理员绑定的非浏览器 REST/MCP API Key 哈希与动作权限表。';
COMMENT ON COLUMN business.auth_api_key.id IS 'API Key 主键 ID。';
COMMENT ON COLUMN business.auth_api_key.config_id IS '插件配置分组标识（默认 default）。';
COMMENT ON COLUMN business.auth_api_key.name IS '密钥可读名称。';
COMMENT ON COLUMN business.auth_api_key.start IS '用于界面识别的前缀片段。';
COMMENT ON COLUMN business.auth_api_key.reference_id IS '归属管理员账号 ID。';
COMMENT ON COLUMN business.auth_api_key.prefix IS '按预设分配的密钥前缀。';
COMMENT ON COLUMN business.auth_api_key.key IS 'SHA-256 哈希后的密钥摘要（不存明文）。';
COMMENT ON COLUMN business.auth_api_key.refill_interval IS '插件预留的配额补充间隔（毫秒）。';
COMMENT ON COLUMN business.auth_api_key.refill_amount IS '插件预留的每次补充额度。';
COMMENT ON COLUMN business.auth_api_key.last_refill_at IS '插件预留的最近补充时间（UTC）。';
COMMENT ON COLUMN business.auth_api_key.enabled IS '密钥是否启用（false 表示已撤销）。';
COMMENT ON COLUMN business.auth_api_key.rate_limit_enabled IS '是否启用单把密钥限流。';
COMMENT ON COLUMN business.auth_api_key.rate_limit_time_window IS '限流时间窗口（毫秒，由插件按配置写入）。';
COMMENT ON COLUMN business.auth_api_key.rate_limit_max IS '时间窗口内最大请求次数（由插件按配置写入）。';
COMMENT ON COLUMN business.auth_api_key.request_count IS '当前限流窗口内的已请求次数。';
COMMENT ON COLUMN business.auth_api_key.remaining IS '插件预留的剩余总配额。';
COMMENT ON COLUMN business.auth_api_key.last_request IS '最近一次校验通过的请求时间（UTC）。';
COMMENT ON COLUMN business.auth_api_key.expires_at IS '密钥过期时间（UTC，可空表示永不过期）。';
COMMENT ON COLUMN business.auth_api_key.created_at IS '密钥创建时间（UTC）。';
COMMENT ON COLUMN business.auth_api_key.updated_at IS '密钥最近更新时间（UTC）。';
COMMENT ON COLUMN business.auth_api_key.permissions IS '服务端受控预设生成的传输面与动作权限 JSON。';
COMMENT ON COLUMN business.auth_api_key.metadata IS '插件预留元数据列（本系统关闭 metadata 写入）。';
