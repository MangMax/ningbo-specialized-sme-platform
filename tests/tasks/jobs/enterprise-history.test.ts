import { expect, it } from 'vitest'
import { planHistory } from '../../../layers/enterprise-history/server/utils/plan-history'

const first = '91330200000000000E'
const second = '91330200000000003P'
const owners = new Map([[first, new Set([1])], [second, new Set([2])]])

it('转办按自身统代登记，保留缺走访、跨企业及同一次走访的多张独立原单', () => {
  const visits = [{ sourceId: '1', creditCode: second }, { sourceId: '4', creditCode: first }]
  const transfers = [1, 2, 3, 4, 4, 4].map((id, index) => ({
    sourceId: String(9007199254740993n + BigInt(index)), sourceVisitId: String(id),
    creditCode: index < 3 ? first : second, reviewStatus: '待审核',
  }))
  const plan = planHistory(owners, visits, transfers)
  expect(plan.counts).toEqual({ visits: 2, transfers: 6, pending: 0, conflicts: 4, missing: 2 })
  expect(plan.transfers.map(t => [t.enterpriseId, t.visitLinkStatus])).toEqual([
    [1, 'conflict'], [1, 'missing'], [1, 'missing'], [2, 'conflict'], [2, 'conflict'], [2, 'conflict'],
  ])
  expect(plan.transfers.map(t => t.row)).toEqual(transfers)
})

it('仅同企且统代一致可关联，身份不明不从走访推测转办归属', () => {
  const ambiguous = new Map(owners).set(second, new Set([2, 3]))
  const plan = planHistory(ambiguous, [{ sourceId: '1', creditCode: first }],
    [null, second, '９' + first.slice(1)].map((creditCode, i) => ({ sourceId: String(i), sourceVisitId: '1', creditCode })))
  expect(plan.counts.pending).toBe(2)
  expect(plan.transfers).toMatchObject([{ enterpriseId: 1, visitLinkStatus: 'linked', row: { sourceId: '2' } }])
})
