#!/usr/bin/env bash
set -euo pipefail
umask 077
: "${TEST_DISCOVERY_ARTIFACT:?Point to the development discovery capture from this commit}"
node --input-type=module -e "import {readDiscoveryArtifact} from './tests/support/development-discovery.mjs'; readDiscoveryArtifact(process.env.TEST_DISCOVERY_ARTIFACT)"

temp=$(mktemp -d)
export SOURCE_SHA=$(git rev-parse HEAD)
export CONFIG_SHA="smoke-$(openssl rand -hex 10)"
export ROSTER_ENV_FILE="$temp/app.env" ROSTER_POSTGRES_ENV_FILE="$temp/pg.env"
export ROSTER_STATE_DIR="$temp/state"
export ROSTER_PORT=$(node -e 'const s=require("node:net").createServer(); s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')
mkdir "$ROSTER_STATE_DIR"
# The bind mount must be writable by the non-root runtime. The enclosing
# temporary directory stays private to this runner.
chmod 777 "$ROSTER_STATE_DIR"
mkdir "$ROSTER_STATE_DIR"/{files,incoming,data}
chmod 777 "$ROSTER_STATE_DIR"/{files,incoming,data}
pg_password=$(openssl rand -hex 24)
password=$(openssl rand -hex 20)
origin="http://127.0.0.1:$ROSTER_PORT"
compose() {
  docker compose --env-file /dev/null -f compose.yaml -f "$temp/test.yaml" -p "$CONFIG_SHA" \
    --profile postgres-local --profile install "$@"
}
cleanup() {
  compose down --volumes --remove-orphans >/dev/null || echo 'Failed to remove smoke resources' >&2
  docker image rm "spztx-roster:$CONFIG_SHA" "spztx-roster-db:$CONFIG_SHA" >/dev/null 2>&1 || true
  rm -rf "$temp"
}
trap cleanup EXIT
trap 'exit 1' INT TERM
cat > "$temp/test.yaml" <<'YAML'
services:
  app:
    pull_policy: never
    healthcheck:
      interval: 3s
  setup:
    pull_policy: never
  preflight:
    pull_policy: never
YAML
printf 'POSTGRES_PASSWORD=%s\n' "$pg_password" > "$ROSTER_POSTGRES_ENV_FILE"
printf 'NUXT_POSTGRES_DIRECTORY_URL=postgresql://postgres:%s@postgres:5432/roster\nNUXT_PUBLIC_SITE_URL=%s\nNUXT_BETTER_AUTH_SECRET=%s\n' \
  "$pg_password" "$origin" "$(openssl rand -hex 32)" > "$ROSTER_ENV_FILE"
check_login() {
  printf '%s' "$password" | node -e '
    const origin = process.argv[1]
    const password = require("node:fs").readFileSync(0, "utf8")
    fetch(origin + "/api/auth/sign-in/email", {
      method: "POST", headers: {origin, "content-type": "application/json"},
      body: JSON.stringify({email: "admin@example.test", password}),
      signal: AbortSignal.timeout(15000),
    }).then(async response => {
      if (response.status !== 200 || !response.headers.get("set-cookie")) throw Error("Login failed " + response.status)
      const {user} = await response.json()
      if (!user?.id || user.email !== "admin@example.test") throw Error("Wrong admin")
      console.log(user.id)
    })' "$origin"
}
compose build setup
compose build app
compose up -d --wait postgres
PGPASSWORD="$pg_password" compose run --rm --no-deps -T -e PGPASSWORD setup scripts/initialize-postgresql.mjs
printf '%s\n' "$password" | compose run --rm --no-deps -T setup scripts/admin-auth.mjs bootstrap \
  --email admin@example.test --name 'Smoke Admin' --password-fd 0 > "$temp/bootstrap"
admin_id=$(node -e '
  const result = JSON.parse(require("node:fs").readFileSync(0, "utf8"))
  if (result.committed !== true || result.auditRecorded !== true || !result.userId) throw Error("Bootstrap failed")
  console.log(result.userId)
' < "$temp/bootstrap")
check_seed() {
  local titles
  titles=$(compose exec -T postgres psql -XAt -v ON_ERROR_STOP=1 -U postgres -d roster \
    -c 'SELECT code FROM business.title ORDER BY rank')
  test "$titles" = $'little_giant\nspecialized_sme\ninnovative_sme'
}
compose run --rm --no-deps -T preflight
compose up -d --no-build --wait --wait-timeout 75 app
check_seed
first=$(check_login)
test "$first" = "$admin_id"
compose down
compose up -d --wait postgres
compose up -d --no-build --wait --wait-timeout 75 app
check_seed
second=$(check_login)
test -n "$first" && test "$first" = "$second" || exit 1
compose stop app
compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U postgres -d roster \
  -c 'ALTER TABLE business.enterprise_indicator_value RENAME source_row_id TO old_row_id'
if compose run --rm --no-deps -T preflight > "$temp/preflight" 2>&1; then
  echo "Missing indicator column was accepted" >&2
  exit 1
fi
grep -q 'economic-indicators.*source_row_id' "$temp/preflight"
echo "Verified empty install, admin login, persistence across restart, and missing-column rejection"
