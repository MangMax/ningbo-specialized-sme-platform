# PostgreSQL 发布前检查与 Compose 新装

## 发布已有库

先在仓外设置 `SOURCE_SHA`、`CONFIG_SHA`、`ROSTER_STATE_DIR`（已创建且容器用户可写）、`ROSTER_ENV_FILE` 和 `ROSTER_PORT`。为每个候选使用独立镜像标签。在私有环境文件中配置业务连接、可选的同库认证和日志角色、日志 schema、站点 Origin 与会话密钥，见 [.env.example](../../.env.example)。使用项目内 PostgreSQL 时启用 `postgres-local`，先等数据库健康。

在替换现有应用前单独运行候选镜像的检查。任一步失败即停止。

```sh
docker compose build app &&
docker compose run --rm --no-deps -T preflight &&
docker compose up -d --no-build --wait app
```

`app` 还依赖 `preflight` 成功退出。禁止用 `up --no-deps app` 跳过它。源码环境装好依赖后，也可在已注入相同环境变量的终端运行 `node scripts/postgresql-preflight.mjs`。

检查按已安装模块和表归属，使用实际业务、认证和日志连接，在只读事务内对每张表最多取一行，只投影各列是否为空。空表也须通过列解析和读取权限检查。它不写数据，不测试写权限、索引、约束或业务数据完整性。缺表、缺列、角色不能读取或连接异常时查看报错的模块和表，离线完成对应迁移或修正授权后重跑。名单原件升级只刷新名单注释，仍须分别完成任务发起身份和指标来源等适用升级。`/api/health` 只用于运行时存活检查。

## 独立空卷一次性安装

只在新项目使用以下步骤。指定全新的 `COMPOSE_PROJECT_NAME`、独立的状态目录和空闲端口。私有 `ROSTER_POSTGRES_ENV_FILE` 为默认用户 `postgres` 配置 `POSTGRES_PASSWORD`。应用连接使用服务名 `postgres` 和数据库 `roster`。从受控凭据源向终端注入相同密码为 `PGPASSWORD`，设置首位管理员的 `ADMIN_EMAIL` 和 `ADMIN_NAME`。

```sh
set -e
export COMPOSE_PROFILES=postgres-local
docker compose build app
docker compose --profile install build setup
docker compose up -d --wait postgres
docker compose run --rm --no-deps -T -e PGPASSWORD setup scripts/initialize-postgresql.mjs
unset PGPASSWORD
docker compose run --rm --no-deps setup scripts/admin-auth.mjs bootstrap \
  --email "$ADMIN_EMAIL" --name "$ADMIN_NAME"
docker compose run --rm --no-deps -T preflight
docker compose up -d --no-build --wait app
```

通过隐藏提示输入管理员密码。自动化可加 `-T` 并将一次性文件接到标准输入，给 bootstrap 传 `--password-fd 0`。确认 `committed` 和 `auditRecorded` 均为真。若已提交但审计失败，先检查账号和日志授权。首位管理员的账号管理资格需另行指定。建库脚本在同名 schema 存在时回滚，建库成功后只重跑失败的后续步骤。日常启动和重启都不会执行建库或创建管理员。

## 临时项目重启验收

仅在上述独立项目运行。首次使用首位账号登录。记录管理员 ID 和目录种子，停止容器并保留卷，再启动同一项目。核对回读相同、存活响应成功且同一账号还能登录。

```sh
snapshot() {
  docker compose exec -T postgres psql -XAt -v ON_ERROR_STOP=1 -U postgres -d roster \
    -c "SELECT id FROM business.auth_user WHERE role='admin' ORDER BY id" \
    -c "SELECT code FROM business.title ORDER BY code"
}
before=$(snapshot)
docker compose down
docker compose up -d --wait postgres
docker compose up -d --no-build --wait app
test "$before" = "$(snapshot)"
curl -fsS "http://127.0.0.1:${ROSTER_PORT}/api/health"
```

## 隔离镜像验收

在干净的候选工作区使用 Docker Compose 和同一提交的开发契约。以下命令为每次运行生成新项目名和临时凭据，完成后清理本次容器、卷和镜像标签。

```sh
set -e
evidence=$(mktemp -d)
export TEST_DISCOVERY_ARTIFACT="$evidence/discovery.json"
node tests/support/development-discovery.mjs "$TEST_DISCOVERY_ARTIFACT"
bash tests/support/compose-smoke.sh
```

先设置 `ROSTER_TEST_POSTGRES_BIN` 指向本机 PostgreSQL 19 的 bin 目录。验证包含空库安装、首位管理员登录、保留卷重建后同一账号登录，以及缺少指标来源列时拒绝放行。只在本轮临时库制造缺列场景。
