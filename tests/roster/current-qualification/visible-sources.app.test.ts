import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { eq } from 'drizzle-orm'
import { afterAll, expect, it } from 'vitest'
import { listAllMcpTools } from '../../support/mcp-tools'
import { seedPostgresPlatformQuery } from '../../platform/fixtures/postgres-query'
import { enterprise } from '../fixtures/postgres-tables'
import { collectionCommand } from '../fixtures/qualification-collection'
import { qualificationExportFixture } from '../current-export/fixtures/qualification-export'
import { rows } from '../current-export/fixtures/specialized-export'
import type { CurrentQualifiedResult } from '../../../layers/sme-roster/lib/roster/current-qualified-page'

const f = qualificationExportFixture()
const client = new Client({ name: 'qualification-sources', version: '1' })
afterAll(async () => {
  try { await client.close() } finally { await f.close() }
})

async function call(name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args })
  expect(result.isError).not.toBe(true)
  if (!Array.isArray(result.content)) throw new Error('Invalid MCP content')
  const block = result.content[0]
  if (block?.type !== 'text' || typeof block.text !== 'string') throw new Error('Missing MCP text result')
  return JSON.parse(block.text)
}

it('agrees on membership and first year across both list and detail protocols and downloaded XLSX', async () => {
  await f.start()
  const session = await f.signInAdmin()
  await client.connect(new StreamableHTTPClientTransport(new URL(f.url('/mcp')), { requestInit: { headers: session.headers } }))
  const { tools } = await listAllMcpTools(params => client.listTools(params))
  expect(tools.map(tool => tool.name)).toEqual(expect.arrayContaining(['list_current_qualified_enterprises', 'get_enterprise_detail']))

  const year = new Date(Date.now() + 8 * 3600000).getUTCFullYear()
  const cases = [
    ['事项未知', '91310115MA1H7KUG93', 'unrecognized'],
    ['目录失效', '91310114MA1GYDE2XE', 'unrecognized'],
    ['仅未来公布', '91440300MA5G2DGE3R', 'unrecognized'],
    ['未来公布另有申请', '91330110MA2GMDFH58', 'effective'],
  ] as const
  for (const [name, code, status] of cases) {
    const future = name.includes('未来')
    const { enterprise: owner } = await f.candidate(name, future ? [{ eventType: 'award', year: year + 1, batchSeq: 1 }] : [])
    await f.db.update(enterprise).set({ usccNorm: code }).where(eq(enterprise.id, owner.id))
    const identity = { tyshxydm: code, qymc: name, rdjb: '2', szsmc: '宁波市' }
    if (name === '目录失效') await seedPostgresPlatformQuery(f.db, collectionCommand({
      ...identity, id: 'invalid', rdtime: `${year - 2}-01-01`, rddqrq: `${year + 1}-12-31`, sfyx: '1', sxsj: `${year - 1}-06-01`,
    }, '2026-09-01T00:00:00Z'))
    if (name !== '仅未来公布') await seedPostgresPlatformQuery(f.db, collectionCommand({
      ...identity, id: code, rdjb: name === '事项未知' ? '3' : '2', sblx: name === '事项未知' ? '' : '申请',
      cszt: '终审通过', year: String(year - 2),
    }, '2026-10-01T00:00:00Z', 'businessList'))
    const http = await f.getJson('/api/roster/enterprises/' + owner.id)
    const mcp = await call('get_enterprise_detail', { enterpriseId: owner.id })
    for (const detail of [http, mcp]) {
      expect.soft(detail.qualificationAssessment.titles[1].effectiveQualification.status, name).toBe(status)
      if (future) expect(detail.businessTimeline.sources[0].events).toMatchObject([{ businessYear: year + 1 }])
      if (name === '事项未知') expect(detail.businessTimeline.sources[2].events).toMatchObject([{ matter: 'unknown' }])
    }
  }
  const { wb } = await f.workbook('current-visible-sources')
  for (const [status, sheet] of [['effective', '有效企业'], ['unrecognized', '未认定'], ['expired', '已到期']] as const) {
    const expected = cases.filter(item => item[2] === status).map(([name]) => [name, null])
    const args = { titleCode: 'specialized_sme', status }
    const http = await f.getJson('/api/roster/current-enterprises?' + new URLSearchParams(args))
    const mcp = await call('list_current_qualified_enterprises', args)
    for (const result of [http, mcp] as CurrentQualifiedResult[]) {
      expect.soft(result.rows.map(row => [row.name, row.firstYear]), status).toEqual(expected)
    }
    expect.soft(rows(wb, sheet).map(row => [row[2], row[6] ?? null]), sheet).toEqual(expected)
  }
  expect(rows(wb, '有效企业')[0]![7]).toBe('关联办理记录，业务年度：' + (year - 2))
}, 60_000)
