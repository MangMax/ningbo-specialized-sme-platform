import { verifyRequiredFiles } from './verify-test-report.mjs'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { inventory, matrices, loggingBusiness, watcherGroup } from './business-test-groups.mjs'
import { ordinaryDocumentation, selectUpgrade } from './select-upgrade-tests.mjs'

// These are terminal HTTP surfaces. Shared implementation changes deliberately
// select all consumers; directory ownership is not a dependency graph.
const routes = [
  [/^(?:layers\/core\/)?server\/api\/logs\//, [loggingBusiness]],
]

export function selectBusinessTests(paths, event = 'pull_request') {
  const rows = inventory()
  verifyRequiredFiles(new Set(rows.map(row => row.file)))
  const businesses = new Set()
  const reasons = []
  let full = event !== 'pull_request'
  for (const path of paths) {
    const test = rows.find(row => row.file === path)
    if (test) {
      businesses.add(test.business)
      reasons.push(`${path}: 测试所属业务`)
    } else if (ordinaryDocumentation(path)) {
      reasons.push(`${path}: 文档，无业务测试`)
    } else {
      const route = existsSync(path) && routes.find(([pattern]) => pattern.test(path))
      if (route) {
        for (const row of rows) {
          if (route[1].some(prefix => row.business.startsWith(prefix))) businesses.add(row.business)
        }
        // HTTP contracts and cross-cutting instrumentation remain covered.
        businesses.add('运行环境 · 界面与基础设施')
        businesses.add(loggingBusiness)
        reasons.push(`${path}: HTTP 业务及接口、日志覆盖`)
      } else if (path.startsWith('layers/sme-roster/')) {
        full = true
        reasons.push(`${path}: 名录模块共享实现或非终端路由，全量`)
      } else if (path.startsWith('layers/core/')) {
        full = true
        reasons.push(`${path}: 平台底座共享实现，全量`)
      } else {
        full = true
        reasons.push(`${path}: 共享实现、资源或未知范围，全量`)
      }
    }
  }
  const upgrade = full || selectUpgrade(paths)
  const all = matrices(upgrade, rows, full)
  const selectedGroup = group => full || businesses.has(group.business)
  const selected = {
    native: all.native.filter(selectedGroup),
    app: all.app.filter(selectedGroup),
  }
  const watcher = full || rows.some(row => row.project === 'deep' && paths.includes(row.file))
  if (watcher) selected.app.push(watcherGroup)
  const deployment = event !== 'pull_request' || paths.some(path =>
    /^(?:Dockerfile|\.dockerignore|compose\.ya?ml|package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|nuxt\.config\.ts|\.env\.example)$/.test(path)
    || /^(?:\.github\/|db\/|upgrade\/|scripts\/|tests\/support\/compose-smoke|lib\/installed-manifests|layers\/[^/]+\/(?:.*\/)?(?:manifest|public|[^/]*table[s]?|auth-[^/]+)\.ts|layers\/core\/lib\/logging\/)/.test(path))
  return { ...selected, full, upgrade, watcher, deployment, reasons,
    skipped: [...all.native, ...all.app].filter(group => !selected[group.project].includes(group)).map(group => group.group) }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const result = selectBusinessTests(readFileSync(process.argv[2], 'utf8').split('\n').filter(Boolean), process.env.EVENT)
  console.log(JSON.stringify(result, null, 2))
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, 'deployment=' + result.deployment + '\n')
    for (const lane of ['native', 'app']) {
      appendFileSync(process.env.GITHUB_OUTPUT, `${lane}=${JSON.stringify({ include: result[lane].map(({ group }) => ({ group })) })}\n${lane}_count=${result[lane].length}\n`)
    }
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## 回归范围：${result.full ? '全量' : '按改动选择'}\n\n${result.reasons.map(reason => `- ${reason}`).join('\n')}\n\n### 选中\n\n${[...result.native, ...result.app].map(row => `- ${row.group}`).join('\n') || '- 无业务测试；构建和类型检查仍必跑'}\n\n### 未选择（不代表通过）\n\n${result.skipped.map(group => `- ${group}`).join('\n')}\n`)
  }
}
