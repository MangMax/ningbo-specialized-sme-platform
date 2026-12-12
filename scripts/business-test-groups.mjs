// One explicit business owner per directory. Unknown owners fail selection.
import { readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
export const loggingBusiness = '日志 · 审计'
const owners = {
  "经济指标 · 年度营收": ["economic-indicators/revenue", "economic-indicators/panorama", "economic-indicators/workbook"],
  "基线对账 · 离线只读工具": [
    "legacy-baseline/baseline",
    "legacy-baseline/identity",
    "legacy-baseline/field-catalog",
    "legacy-baseline/reconciliation"
  ],
  "线索 · 版本名单": ["lead-lists/versions"],
  "名录 · 导入与证据": [
    "roster/imports",
    "roster/official-evidence",
    "roster/event-correction",
    "roster/source-completeness"
  ],
  "任务 · 后台任务": [
    "tasks/center",
    "tasks/context",
    "tasks/details",
    "tasks/jobs"
  ],
  [loggingBusiness]: [
    "logging/client",
    "logging/context",
    "logging/core",
    "logging/database",
    "logging/enterprise",
    "logging/exports",
    "logging/files",
    "logging/imports",
    "logging/integration",
    "logging/jobs",
    "logging/platform",
    "logging/policy",
    "logging/reliability",
    "logging/viewer"
  ],
  "运行环境 · 界面与基础设施": [
    "runtime/auth",
    "runtime/credentials",
    "runtime/database",
    "cultivation/history",
    "runtime/development",
    "runtime/discovery",
    "runtime/http-contract",
    "runtime/mcp",
    "runtime/native-boundary",
    "runtime/read-scheduling",
    "runtime/test-services",
    "ui/accessibility",
    "ui/disclosure",
    "ui/feedback",
    "ui/navigation",
    "ui/scroll",
    "ui/settings",
    "ui/tables",
    "ui/theming"
  ],
  "平台 · 申报与办理": [
    "platform/declarations",
    "platform/business-processes",
    "platform/filters",
    "platform/identity",
    "platform/record-list",
    "platform/summary",
    "platform/export"
  ],
  "平台 · 认定目录": [
    "platform/recognized-directory"
  ],
  "平台 · 采集与查询回放": [
    "platform/collections",
    "platform/queries",
    "platform/transport",
    "platform/retained-query",
  ],
  "平台 · 归档与引用迁移": [
    "platform/evidence",
    "platform/correspondence",
    "platform/differences",
    "platform/provenance",
    "platform/projections",
    "platform/runtime-boundary",
    "platform/snapshots"
  ],
  "平台 · 观察、指纹与补录": [
    "platform/fingerprints",
    "platform/observations"
  ],
  "名录 · 资格与认定读取": [
    "roster/current-qualification",
    "roster/platform-qualification",
    "roster/current-candidates",
    "roster/little-giant",
    "roster/qualification-readback",
    "roster/recognition-read"
  ],
  "名录 · 工作簿导出": [
    "roster/current-export",
    "roster/legacy-export",
    "roster/status-workbook"
  ],
  "名录 · 导出任务执行": ["roster/export-execution"],
  "名录 · 企业台账与年度流程": [
    "roster/aliases",
    "roster/enterprise-detail",
    "roster/enterprise-facts",
    "roster/enterprise-read",
    "roster/evidence-navigation",
    "roster/identity",
    "roster/labels",
    "roster/ledger",
    "roster/lifecycle",
  ],
  "名录 · 对应与差异决定": [
    "roster/comparison",
    "roster/event-correspondence",
    "roster/decisions"
  ],
  "文件 · 存储、OCR识别、解析与预览": [
    "files/ocr",
    "files/parsing",
    "files/pdf-reader",
    "files/excel",
    "files/content",
    "files/metadata",
    "files/preview",
    "files/segments",
    "files/storage",
    "files/upload"
  ]
}
const watcher = 'tests/runtime/development/nuxt-runtime-watch.http.app.test.ts'
export const watcherGroup = { group: '深度测试 · 运行环境 · 开发服务热更新', project: 'watcher' }

/** @returns {string[]} */
function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = dir + '/' + entry.name
    return entry.isDirectory() ? walk(path) : [path]
  })
}

// Keep scope selection independent of the CI runner layout.
function suiteFor(business, project, directory, file) {
  if (project === 'app') {
    if (business === '名录 · 资格与认定读取') {
      if (directory === 'roster/recognition-read') return '名录 · 认定读取'
      if (directory === 'roster/little-giant') return '名录 · 小巨人'
      return '名录 · 当前资格'
    }
    if (business === '名录 · 工作簿导出') {
      if (directory === 'roster/status-workbook' || /\/(?:innovative|specialized)-sme\.http\.app\.test\.ts$/.test(file)) {
        return '名录 · 称号工作簿下载'
      }
      return '名录 · 工作簿资格规则'
    }
    if (business === '文件 · 存储、OCR识别、解析与预览') {
      return directory === 'files/ocr' ? '文件 · OCR识别' : '文件 · 存储、解析与预览'
    }
  } else if (business === '运行环境 · 界面与基础设施') {
    if (['runtime/auth', 'runtime/credentials', 'runtime/database', 'cultivation/history'].includes(directory)) {
      return '运行环境 · 数据库与认证'
    }
  } else if (business === '名录 · 导入与证据') {
    return directory === 'roster/official-evidence' ? '名录 · 正式证据' : '名录 · 导入与事件更正'
  }
  return business
}

// Only combine suites when all owners are already required.
const combined = {
  app: {
    '名录 · 认定读取与小巨人': ['名录 · 认定读取', '名录 · 小巨人'],
    '平台 · 申报办理与采集回放': ['平台 · 申报与办理', '平台 · 采集与查询回放'],
  },
  native: {
    '名录 · 资格读取与差异决定': ['名录 · 资格与认定读取', '名录 · 对应与差异决定'],
    '平台 · 申报办理与认定目录': ['平台 · 申报与办理', '平台 · 认定目录'],
    '平台 · 采集回放与归档': ['平台 · 采集与查询回放', '平台 · 归档与引用迁移'],
    '名录 · 工作簿与导出任务': ['名录 · 工作簿导出', '名录 · 导出任务执行'],
  },
}

export function inventory() {
  const byDirectory = new Map()
  for (const [owner, dirs] of Object.entries(owners)) {
    for (const dir of dirs) {
      if (byDirectory.has(dir)) throw new Error('Duplicate business owner: ' + dir)
      byDirectory.set(dir, owner)
    }
  }
  return walk('tests').filter(file => file.endsWith('.test.ts')).sort().map(file => {
    const directory = file.split('/').slice(1, 3).join('/')
    const business = byDirectory.get(directory)
    if (!business) throw new Error('Missing business owner: ' + file)
    const project = file === watcher ? 'deep'
      : file.endsWith('.app.test.ts') ? 'app'
      : file.endsWith('.upgrade.test.ts') ? 'upgrade' : 'runtime'
    const suite = suiteFor(business, project, directory, file)
    return { file, project, business, suite, group: project + ' · ' + suite }
  })
}

export function matrices(includeUpgrade = true, rows = inventory(), full = true) {
  const groups = { native: new Map(), app: new Map() }
  for (const { business, project, suite } of rows) {
    if (project === 'deep' || (!includeUpgrade && project === 'upgrade')) continue
    const lane = project === 'app' ? 'app' : 'native'
    const batch = full && Object.entries(combined[lane]).find(([, members]) => members.includes(suite))
    const name = batch ? batch[0] : suite
    const upgrade = project === 'upgrade' || groups[lane].get(name)?.upgrade === true
    const label = lane === 'app' ? '应用进程' : upgrade ? '逻辑及升级' : '逻辑'
    groups[lane].set(name, { group: label + ' · ' + name, suite: name, business: batch ? name : business, project: lane, upgrade })
  }
  return { native: [...groups.native.values()], app: [...groups.app.values()] }
}

export function filesForGroup(name, rows = inventory()) {
  if (name === watcherGroup.group) return rows.filter(row => row.project === 'deep')
  for (const full of [true, false]) {
    const { native, app } = matrices(true, rows, full)
    const group = [...native, ...app, ...matrices(false, rows, full).native].find(row => row.group === name)
    if (!group) continue
    const suites = combined[group.project][group.suite] ?? [group.suite]
    const projects = group.project === 'app' ? ['app'] : group.upgrade ? ['runtime', 'upgrade'] : ['runtime']
    return rows.filter(row => suites.includes(row.suite) && projects.includes(row.project))
  }
  throw new Error('Unknown test group: ' + name)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, arg, ...extra] = process.argv.slice(2)
  if (command === 'matrix') console.log(JSON.stringify(matrices(arg !== 'false')))
  else if (command === 'inventory') console.log(JSON.stringify(inventory(), null, 2))
  else if (command === 'run' || command === 'list') {
    const rows = filesForGroup(arg)
    if (!rows.length) throw new Error('Empty test group: ' + arg)
    const projects = [...new Set(rows.map(row => row.project))]
    const args = command === 'list' ? ['exec', 'vitest', 'list', '--filesOnly', '--json'] : ['test']
    const result = spawnSync('pnpm', [
      ...args, ...projects.map(project => '--project=' + project), ...rows.map(row => row.file),
      '--maxWorkers=1', '--no-file-parallelism', ...extra,
    ], { stdio: 'inherit' })
    if (result.error) throw result.error
    process.exitCode = result.status ?? 1
  } else throw new Error('Use inventory, matrix [false], run GROUP or list GROUP')
}
