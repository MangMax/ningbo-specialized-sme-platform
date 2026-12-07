import { afterEach, expect, it, vi } from 'vitest'
import { createPostgresLogService } from '../../../layers/core/lib/logging/postgres-service'
import { usePostgresLogCases } from '../fixtures/postgres-cases'

const openLogCase = usePostgresLogCases()
const runtimes: ReturnType<typeof openLogCase>[] = []
const services: ReturnType<typeof createPostgresLogService>[] = []
function open(postgresUrl: string, options: Partial<Parameters<typeof createPostgresLogService>[0]> = {}) {
  const service = createPostgresLogService({ postgresUrl, ...options })
  services.push(service)
  return service
}
function fixture(options: Partial<Parameters<typeof createPostgresLogService>[0]> = {}) {
  const runtime = openLogCase()
  runtimes.push(runtime)
  if (options.retentionDays) runtime.psql(['-c', 'UPDATE runtime_logs.log_policy SET "retentionDays" = ' + options.retentionDays])
  if (options.maxBytes) runtime.psql(['-c', 'UPDATE runtime_logs.log_policy SET "maxBytes" = ' + options.maxBytes])
  return { runtime, service: open(runtime.url, options) }
}
afterEach(async () => {
  vi.useRealTimers()
  for (const service of services.splice(0)) await service.close()
  for (const runtime of runtimes.splice(0)) runtime.close()
})

it('persists safe events and projects bounded summaries without raw error content', async () => {
  const { service, runtime } = fixture()
  service.emit({ source: 'worker', operation: 'fixture.run', outcome: 'failure', level: 'error', taskId: 'task-181', error: new Error('PRIVATE_RAW /Users/private/source Cookie=PRIVATE_TOKEN'), body: { token: 'PRIVATE_TOKEN' }, durationMs: 12 } as any)
  await service.flush()
  const list = await service.list({ taskId: 'task-181', limit: 1 })
  expect(list.rows).toHaveLength(1)
  expect(list.rows[0]).toMatchObject({ source: 'worker', operation: 'fixture.run', outcome: 'failure', durationMs: 12 })
  expect(list.rows[0]).not.toHaveProperty('error')
  const detail = await service.detail(list.rows[0]!.id)
  expect(detail).toMatchObject({ level: 'error', taskId: 'task-181' })
  expect(JSON.stringify({ list, detail })).not.toMatch(/PRIVATE_|\/Users\/|Cookie|body|stack/)
  expect(runtime.psql(['-At', '-c', 'SELECT detail FROM runtime_logs.log_events'])).not.toMatch(/PRIVATE_|\/Users\/|Cookie/)
})

it('denies every log action without explicit capability and rejects unbounded clearing', async () => {
  const { dispatchLogAction } = await import('../../../layers/core/lib/logging/application')
  const { service } = fixture()
  const adminSession = { type: 'admin', id: 'admin-u1', via: 'session' } as const
  const logsReadKey = { type: 'admin', id: 'admin-u1', via: 'api_key', permissions: { surface: ['rest', 'mcp'], logs: ['read'] } } as const
  const businessOnlyKey = { type: 'admin', id: 'admin-u1', via: 'api_key', permissions: { surface: ['rest'], business: ['read', 'write'] } } as const
  for (const action of ['list','detail','policy','setPolicy','clear'] as const) {
    const denied = await dispatchLogAction(service, action, {}, { type: 'anonymous' }, { surface: 'rest' })
    expect(denied.status).toBe(401)
    expect(denied.body).toEqual({ error: { code: 'log_access_denied' } })
    const forbiddenBusiness = await dispatchLogAction(service, action, {}, businessOnlyKey, { surface: 'rest' })
    expect(forbiddenBusiness.status).toBe(403)
    expect(forbiddenBusiness.body).toEqual({ error: { code: 'forbidden' } })
  }
  expect((await dispatchLogAction(service, 'list', {}, logsReadKey, { surface: 'rest' })).status).toBe(200)
  expect((await dispatchLogAction(service, 'list', {}, logsReadKey, { surface: 'mcp' })).status).toBe(200)
  expect((await dispatchLogAction(service, 'clear', { from: '2000-01-01', to: '2100-01-01', confirm: true }, logsReadKey, { surface: 'rest' })).status).toBe(403)
  expect((await dispatchLogAction(service, 'setPolicy', { retentionDays: 7, maxBytes: 1048576 }, logsReadKey, { surface: 'mcp' })).status).toBe(403)
  expect((await dispatchLogAction(service, 'clear', { confirm: true }, adminSession, { surface: 'rest' })).status).toBe(400)
  expect((await dispatchLogAction(service, 'list', { limit: 101 }, adminSession, { surface: 'rest' })).status).toBe(400)
  expect((await dispatchLogAction(service, 'setPolicy', { retentionDays: 5, maxBytes: 1048576 }, adminSession, { surface: 'rest', requestId: 'req-log-policy-1' })).status).toBe(200)
  await service.flush()
  const policyAudit = (await service.list({ source: 'log', operation: 'logging.policy' })).rows[0]
  expect(policyAudit).toMatchObject({
    source: 'log',
    operation: 'logging.policy',
    outcome: 'success',
    requestId: 'req-log-policy-1',
    actor: { type: 'admin', id: 'admin-u1', via: 'session' },
  })
})

it('keeps stable disjoint cursors across concurrent appends and survives close and restart', async () => {
  const { runtime, service } = fixture()
  for (let i=0;i<5;i++) service.emit({ source: 'worker', operation: 'paging.run', outcome: 'success', resourceId: i })
  await service.flush()
  const first = await service.list({ operation: 'paging.run', limit: 2 })
  service.emit({ source: 'worker', operation: 'paging.run', outcome: 'success', resourceId: 99 })
  await service.flush()
  const second = await service.list({ operation: 'paging.run', limit: 2, cursor: first.nextCursor! })
  const third = await service.list({ operation: 'paging.run', limit: 2, cursor: second.nextCursor! })
  expect(first.rows.map(r => r.resourceId)).toEqual([4,3])
  expect(second.rows.map(r => r.resourceId)).toEqual([2,1])
  expect(third.rows.map(r => r.resourceId)).toEqual([0])
  expect(third.nextCursor).toBeNull()
  service.emit({ source: 'worker', operation: 'close.flush', outcome: 'failure', level: 'error' })
  await service.close()
  const restarted = open(runtime.url)
  expect((await restarted.list({ operation: 'close.flush' })).rows).toHaveLength(1)
})

it('reports overflow and oversized drops while preserving failure events without sampling', async () => {
  const { service } = fixture({ maxQueueEntries: 2 })
  for (let i=0;i<3;i++) service.emit({ source: 'worker', operation: 'pressure.run', outcome: 'failure', level: 'error' })
  expect(service.status()).toMatchObject({ accepted: 2, dropped: 1, overflow: 1 })
  await service.flush()
  expect((await service.list()).rows).toHaveLength(2)
  const { service: tiny } = fixture({ maxEventBytes: 20 })
  expect(tiny.emit({ source: 'worker', operation: 'bounded.run', outcome: 'failure' })).toBeNull()
  expect(tiny.status()).toMatchObject({ oversized: 1, dropped: 1, accepted: 0 })
})

it('persists policy changes and confirms only an explicit filtered clear range', async () => {
  const { runtime, service } = fixture()
  service.emit({ source: 'worker', operation: 'clear.target', outcome: 'failure' })
  service.emit({ source: 'worker', operation: 'clear.keep', outcome: 'success' })
  await service.flush()
  await service.setPolicy({ retentionDays: 2, maxBytes: 1048576 })
  expect(await service.clear({ from: '2000-01-01', to: '2100-01-01', operation: 'clear.target', confirm: true })).toEqual({ deleted: 1, hasMore: false })
  await service.flush(); await service.close()
  const next = open(runtime.url)
  expect(await next.policy()).toMatchObject({ retentionDays: 2, maxBytes: 1048576, cleared: 1 })
  expect((await next.list({ operation: 'clear.keep' })).rows).toHaveLength(1)
  expect((await next.list({ operation: 'logging.clear' })).rows[0]).toMatchObject({ outcome: 'success' })
  expect((await next.list({ operation: 'clear.target' })).rows).toHaveLength(0)
})

it('rolls back management changes when the bounded audit cannot be stored', async () => {
  const { service, runtime } = fixture()
  const id = service.emit({ source: 'worker', operation: 'keep.event', outcome: 'success' })!
  await service.flush()
  const tiny = open(runtime.url, { maxEventBytes: 20 })
  const before = await service.policy()
  await expect(tiny.setPolicy({ retentionDays: 2, maxBytes: 1048576 })).rejects.toThrow()
  expect(await service.policy()).toMatchObject({ revision: before.revision, retentionDays: before.retentionDays })
  await expect(tiny.clear({ from: '2000-01-01', to: '2100-01-01', operation: 'keep.event', confirm: true })).rejects.toThrow()
  expect(await service.detail(id)).toMatchObject({ operation: 'keep.event' })
})

it('honors a policy changed by another process owner without reviving startup defaults', async () => {
  const { runtime, service } = fixture()
  service.emit({ source: 'worker', operation: 'shared.start', outcome: 'success' }); await service.flush()
  const peer = open(runtime.url)
  await peer.setPolicy({ retentionDays: 3, maxBytes: 2097152 })
  expect(await service.policy()).toMatchObject({ retentionDays: 3, maxBytes: 2097152 })
})

it('enforces retention at the time boundary and records age pruning independently of clearing', async () => {
  vi.useFakeTimers({ toFake:['Date'] }); vi.setSystemTime(new Date('2026-10-01T00:00:00Z'))
  const { service } = fixture({retentionDays:1})
  service.emit({source:'worker',operation:'age.run',outcome:'success'}); await service.flush()
  vi.setSystemTime(new Date('2026-10-02T00:00:00Z'))
  expect((await service.list()).rows).toHaveLength(1)
  vi.setSystemTime(new Date('2026-10-02T00:00:00.001Z'))
  expect((await service.list()).rows).toHaveLength(0)
  expect(await service.policy()).toMatchObject({pruned:1,cleared:0})
})

it('hides expired rows beyond one bounded maintenance batch', async () => {
  vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-10-01T00:00:00Z'))
  const {service}= fixture({retentionDays:1})
  for(let batch=0;batch<20;batch++) {
    for(let i=0;i<64;i++)service.emit({source:'worker',operation:'age.backlog',outcome:'success'})
    await service.flush()
  }
  vi.setSystemTime(new Date('2026-10-03T00:00:00Z'))
  expect((await service.list()).rows).toHaveLength(0)
})

it('prunes oldest events under the PostgreSQL detail byte budget and reports exact accounting', async () => {
  const maxBytes = 1_048_576
  const { runtime, service } = fixture({ maxBytes })
  let total = 0
  for (let batch = 0; batch < 40; batch++) {
    for (let row = 0; row < 64; row++) {
      service.emit({ source: 'worker', operation: 'capacity.run', outcome: 'failure',
        taskId: 't'.repeat(120), requestId: 'r'.repeat(120), traceId: 'x'.repeat(120),
        resourceId: total++, counts: { done: row } })
    }
    await service.flush()
  }
  const policy = await service.policy()
  const [bytes, rows] = runtime.psql(['-At', '-c',
    'SELECT sum(octet_length(detail)), count(*) FROM runtime_logs.log_events']).trim().split('|').map(Number)
  expect(policy.pruned).toBeGreaterThan(0)
  expect(policy.pruned + rows!).toBe(total)
  expect(policy.storageBytes).toBe(bytes)
  expect(policy.storageBytes).toBeLessThanOrEqual(maxBytes)
  expect((await service.list({ limit: 1 })).rows[0]!.resourceId).toBe(total - 1)
  expect(service.status()).toMatchObject({ dropped: 0, writeUnknown: 0 })
}, 20_000)

it('bounds byte-pressure drops and explicit bulk clear batches', async () => {
  const { service: tiny } = fixture({ maxQueueBytes: 100 })
  tiny.emit({source:'worker',operation:'bytes.run',outcome:'failure'})
  expect(tiny.status()).toMatchObject({dropped:1,overflow:1,queuedBytes:0,accepted:0})
  const {service}= fixture()
  for(let batch=0;batch<20;batch++) {
    for(let row=0;row<64;row++)service.emit({source:'worker',operation:'clear.bulk',outcome:'success'})
    await service.flush()
  }
  const range={from:'2000-01-01',to:'2100-01-01',operation:'clear.bulk',confirm:true}
  expect(await service.clear(range)).toEqual({deleted:1000,hasMore:true})
  expect(await service.clear(range)).toEqual({deleted:280,hasMore:false})
})

it('counts worker stdout rate skips while storing every accepted event', async () => {
  const { service } = fixture({ stdout: true })
  for (let i = 0; i < 20; i++) service.emit({ source: 'system', operation: 'fallback.stall', outcome: 'failure' })
  expect(service.status()).toMatchObject({ accepted: 20, fallbackSkipped: 0, stored: 0 })
  await service.flush()
  expect(service.status()).toMatchObject({ stored: 20, fallbackSkipped: 10, dropped: 0 })
  expect((await service.list({ operation: 'fallback.stall' })).rows).toHaveLength(20)
})

it('orders all matching events before taking cursor pages', async () => {
  const { service } = fixture()
  for (const source of ['http', 'worker', 'http', 'worker'] as const) {
    service.emit({ source, operation: 'sort.page', outcome: 'success' })
  }
  await service.flush()
  const query = { operation: 'sort.page', sort: 'source:asc,timestamp:desc', limit: 2 }
  const first = await service.list(query)
  const second = await service.list({ ...query, cursor: first.nextCursor! })
  expect(first.rows.map(row => row.source)).toEqual(['http', 'http'])
  expect(second.rows.map(row => row.source)).toEqual(['worker', 'worker'])
  expect(new Set([...first.rows, ...second.rows].map(row => row.id)).size).toBe(4)
  expect(second.nextCursor).toBeNull()
})

it('keeps severity order and unlabeled modules last across sorted cursors', async () => {
  const { service } = fixture()
  for (const level of ['error', 'warn', 'info', 'error'] as const) {
    service.emit({ module: level === 'warn' ? undefined : 'core', source: 'worker', operation: 'sort.severity', outcome: 'success', level })
  }
  await service.flush()
  for (const [direction, levels] of [['asc', ['info', 'error', 'error', 'warn']], ['desc', ['error', 'error', 'info', 'warn']]] as const) {
    const rows = []
    let cursor: string | undefined
    do {
      const page = await service.list({ operation: 'sort.severity', limit: 1, sort: 'module:desc,level:' + direction, cursor })
      rows.push(...page.rows)
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    expect(rows.map(row => row.level)).toEqual(levels)
    expect(new Set(rows.map(row => row.id)).size).toBe(4)
  }
})
