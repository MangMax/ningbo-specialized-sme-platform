import { z } from 'zod'

export const serviceItems = ['材料修改', '智库落实', '指标提升', '其他'] as const
export const statusLabels = { pending: '待审核', returned: '已退回', approved: '审核通过', cancelled: '已取消' } as const
export const actionLabels = { submit: '提交流转', return: '退回', approve: '审核通过', resubmit: '补正重提', cancel: '取消流转' } as const
export const nextStatus = { submit: 'pending', return: 'returned', approve: 'approved', resubmit: 'pending', cancel: 'cancelled' } as const
export type FlowStatus = keyof typeof statusLabels
export type FlowAction = keyof typeof actionLabels
export type UpdateAction = Exclude<FlowAction, 'submit'>

export function allowedActions(status: FlowStatus, party: 'sender' | 'receiver'): UpdateAction[] {
  if (status === 'pending') return party === 'sender' ? ['cancel'] : ['return', 'approve']
  if (status === 'returned' && party === 'sender') return ['resubmit', 'cancel']
  return []
}

const note = z.string().trim().min(1).max(2000)
const distinct = (values: string[]) => new Set(values).size === values.length
const revision = { id: z.uuid(), version: z.int().positive(), note }
export const flowCommand = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('submit'), batchId: z.uuid(), enterpriseId: z.int().positive(), visitId: z.int().positive(),
    receivers: z.array(z.string().trim().min(1).max(200)).min(1).max(30).refine(distinct),
    items: z.array(z.enum(serviceItems)).min(1).max(serviceItems.length).refine(distinct), note,
  }),
  z.strictObject({ action: z.literal('return'), ...revision }),
  z.strictObject({ action: z.literal('approve'), ...revision }),
  z.strictObject({ action: z.literal('resubmit'), ...revision }),
  z.strictObject({ action: z.literal('cancel'), ...revision }),
])
export type FlowCommand = z.infer<typeof flowCommand>

export interface OrderList {
  writable: boolean
  items: {
    id: string
    name: string
    enterpriseId: number
    visitId: number
    visitDate: string | null
    sender: string
    receiver: string
    items: string[]
    handedOver: boolean
    party: 'sender' | 'receiver'
    status: FlowStatus
    version: number
    actions: UpdateAction[]
    history: { version: number; action: FlowAction; actorId: string; actedAt: string; note: string }[]
  }[]
}
