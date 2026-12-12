import { expect, it } from 'vitest'
import { verifyReport } from '../../../scripts/verify-test-report.mjs'

const pg = 'tests/roster/comparison/enterprise-title-antijoin.test.ts'
const receipts = 'tests/roster/official-evidence/reads.mcp.app.test.ts'
const real = 'tests/roster/little-giant/source-file.test.ts'
function sample(name = pg, count = 9) {
  const assertionResults = Array.from({ length: count }, (_, i) => ({
    fullName: 'PostgreSQL case ' + i, status: 'passed', ancestorTitles: [] as string[],
  }))
  return {
    success: true, numFailedTests: 0, numTodoTests: 0, numTotalTests: count, numPassedTests: count,
    numPendingTests: 0, testResults: [{ name, status: 'passed', assertionResults }],
  }
}

it('checks the planned files and minimum database coverage independently of JSON totals', () => {
  expect(verifyReport([pg], sample()).passed).toBe(9)
  expect(() => verifyReport([pg], sample(pg, 1))).toThrow(/Incomplete/)
  expect(() => verifyReport([pg, receipts], sample())).toThrow(/Missing files/)
  expect(() => verifyReport([receipts], sample(receipts))).toThrow(/restore/)
  expect(() => verifyReport([pg], { ...sample(), numTotalTests: 10 })).toThrow(/totals/)
  expect(() => verifyReport([pg], { ...sample(), testResults: [...sample().testResults, ...sample().testResults] })).toThrow(/repeated/)
  const replaced = sample()
  replaced.testResults[0]!.assertionResults[0]!.fullName = 'unrelated case'
  expect(() => verifyReport([pg], replaced)).toThrow(/Incomplete/)
  const duplicate = sample()
  duplicate.testResults[0]!.assertionResults[1]!.fullName = 'PostgreSQL case 0'
  expect(() => verifyReport([pg], duplicate)).toThrow(/duplicate/)
})

it('distinguishes private inputs from any other skipped test, including tests without PostgreSQL in the title', () => {
  const report = sample(real)
  const test = report.testResults[0]!.assertionResults[0]!
  test.fullName = 'unmarked case'
  test.status = 'skipped'
  report.numPendingTests++
  report.numPassedTests--
  expect(() => verifyReport([real], report)).toThrow(/did not pass/)
  test.ancestorTitles.push('RL-02 真件的具体数字(仅真件在时断言)')
  expect(verifyReport([real], report).skipped).toHaveLength(1)
  test.status = 'failed'
  expect(() => verifyReport([real], report)).toThrow(/did not pass/)
})

it('only allows legacy SQL signatures to shrink relative to the PR base', async () => {
  const { readBaseline, checkLegacy } = await import('../../../scripts/sql-guard.mjs')
  const row = 'db/a.ts\tL' + 'a'.repeat(43)
  const previous = readBaseline(row + ':2')
  expect(() => checkLegacy(previous, readBaseline(row))).not.toThrow()
  expect(() => checkLegacy(previous, readBaseline(row + ':3'))).toThrow(/increased/)
  expect(() => checkLegacy(previous, readBaseline(row.replace('a.ts', 'b.ts')))).toThrow(/increased/)
  expect(() => checkLegacy([], readBaseline(row + '\t  '))).toThrow(/Invalid/)
  expect(() => checkLegacy([], readBaseline(row + '\tConstructor cannot express this feature'))).not.toThrow()
})
