import { expect, it } from 'vitest'
import { allowedActions, flowCommand, nextStatus } from '../../../layers/enterprise-history/lib/visit-flow'

it('走访流转只允许本单的对应一方操作，办结与取消后不能再次提交', () => {
  expect(allowedActions('pending', 'sender')).toEqual(['cancel'])
  expect(allowedActions('pending', 'receiver')).toEqual(['return', 'approve'])
  expect(allowedActions('returned', 'receiver')).toEqual([])
  expect(allowedActions('returned', 'sender')).toEqual(['resubmit', 'cancel'])
  for (const status of ['approved', 'cancelled'] as const) {
    expect(allowedActions(status, 'sender')).toEqual([])
    expect(allowedActions(status, 'receiver')).toEqual([])
  }
  expect(nextStatus).toMatchObject({ return: 'returned', resubmit: 'pending', cancel: 'cancelled', approve: 'approved' })
})

it('退回必须注明理由；重提不能篡改参与人、区县或原单', () => {
  const back = { action: 'return', id: crypto.randomUUID(), version: 1, note: '  ' }
  expect(flowCommand.safeParse(back).success).toBe(false)
  expect(flowCommand.safeParse({ ...back, note: '缺少材料' }).success).toBe(true)
  const submit = { action: 'submit', batchId: crypto.randomUUID(), enterpriseId: 8, visitId: 9,
    receivers: ['u1', 'u2'], items: ['材料修改', '指标提升'], note: '申请协助' }
  expect(flowCommand.safeParse(submit).success).toBe(true)
  for (const invalid of [{ items: [] }, { items: ['审核'] }, { receivers: ['u1', 'u1'] }, { district: 'a' }, { sender: 'b' }])
    expect(flowCommand.safeParse({ ...submit, ...invalid }).success).toBe(false)
  const retry = { ...back, action: 'resubmit', note: '已补正' }
  expect(flowCommand.safeParse(retry).success).toBe(true)
  expect(flowCommand.safeParse({ ...retry, receiverId: 'a' }).success).toBe(false)
})
