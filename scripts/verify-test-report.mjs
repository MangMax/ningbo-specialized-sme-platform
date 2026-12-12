import { readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { filesForGroup } from './business-test-groups.mjs'

// Independent minimum coverage for the former PostgreSQL lane. A truncated
// report can still have internally consistent totals and one case per file.
const postgresMinimum = new Map([
  ['tests/cultivation/history/enterprise-history.test.ts', 1],
  ['tests/cultivation/history/latest.test.ts', 1],
  ['tests/runtime/database/enterprise-match-candidates.http.test.ts', 9],
  ['tests/files/segments/postgres-source-boundaries.http.test.ts', 3],
  ['tests/roster/comparison/enterprise-title-antijoin.test.ts', 9],
  ['tests/roster/enterprise-read/research-postgres.http.test.ts', 4],
])
const receipt = 'restores import receipts and exact immutable projections with HTTP and MCP parity'
const receiptFile = 'tests/roster/official-evidence/reads.mcp.app.test.ts'
const privateInputs = new Map([
  ['tests/platform/export/workbook-ingestion-and-snapshot.test.ts', ['真实导出表:列号、行数、版本哈希都对得上']],
  ['tests/roster/little-giant/source-file.test.ts', ['RL-02 真件的具体数字(仅真件在时断言)']],
  ['tests/roster/little-giant/import.http.app.test.ts', ['出处解析得到文件(仅真件 + 真实文件库都在时断言)', '真件的具体数字(仅真件在时断言)']],
])

export function verifyReport(files, report) {
  const missing = new Set(files)
  if (!missing.size || missing.size !== files.length) throw new Error('Empty or duplicate test plan')
  let passed = 0
  const skipped = []
  for (const result of report.testResults) {
    const file = relative(process.cwd(), resolve(result.name)).replaceAll('\\', '/')
    if (!missing.delete(file)) throw new Error('Unexpected or repeated file: ' + file)
    const names = new Set()
    for (const test of result.assertionResults) {
      const name = test.fullName
      if (!name?.trim() || names.has(name)) throw new Error('Invalid or duplicate case: ' + file + ' ' + name)
      names.add(name)
      if (test.status === 'passed') passed++
      else if (test.status === 'skipped' && privateInputs.get(file)?.includes(test.ancestorTitles?.at(-1))) {
        skipped.push(file + ' ' + name)
      } else throw new Error('Required case did not pass: ' + file + ' ' + name)
    }
    const minimum = postgresMinimum.get(file)
    if (result.status !== 'passed' || !names.size
      || (minimum && [...names].filter(name => name.includes('PostgreSQL')).length < minimum)) {
      throw new Error('Incomplete suite: ' + file)
    }
    if (file === receiptFile && !names.has(receipt)) throw new Error('Missing receipt restore case')
  }
  if (missing.size) throw new Error('Missing files: ' + [...missing].join(', '))
  if (report.success !== true || report.numFailedTests !== 0 || report.numTodoTests !== 0
    || report.numTotalTests !== passed + skipped.length || report.numPassedTests !== passed
    || report.numPendingTests !== skipped.length) throw new Error('Invalid Vitest totals or failed run')
  return { passed, skipped }
}

export function verifyRequiredFiles(files) {
  for (const file of [...postgresMinimum.keys(), receiptFile, ...privateInputs.keys()]) {
    if (!files.has(file)) throw new Error('Missing required test file: ' + file)
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [group, path] = process.argv.slice(2)
  const { passed, skipped } = verifyReport(filesForGroup(group).map(row => row.file), JSON.parse(readFileSync(path, 'utf8')))
  console.log('Verified ' + passed + ' tests. Private inputs missing: ' + skipped.length)
  for (const name of skipped) console.log('Skipped private sample: ' + name)
}
