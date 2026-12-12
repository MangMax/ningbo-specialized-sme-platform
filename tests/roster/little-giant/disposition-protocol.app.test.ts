import { listAllMcpTools } from '../../support/mcp-tools'
import pg from 'pg'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { nativeAppAdapter } from '../../support/native-app'
import { fixtureSessionActor } from '../../support/admin-auth'
import { readDevelopmentDiscovery } from '../current-export/fixtures/specialized-export'
import { drizzle } from 'drizzle-orm/node-postgres'
import { enterprise as enterpriseTable } from '../../../db/postgresql/enterprise-tables'
import { record as recordTable, recordEvent } from '../../../db/postgresql/ledger-tables'
import { storedFile } from '../../../db/postgresql/file-tables'
import { dispositionRequestSchema } from '../../../layers/sme-roster/server/utils/title-cycle-disposition-model'
import { preflightPostgresDisposition, readPostgresDispositions } from '../../../layers/sme-roster/server/utils/title-cycle-disposition-postgres'
import { singlePostgresFixtureRow } from '../../support/isolated-postgres-cases'

let dir: string, app: ReturnType<typeof nativeAppAdapter>
const token = 'synthetic-disposition-token'
const client = new Client({name:'synthetic-disposition',version:'1'})
let tools: Awaited<ReturnType<Client['listTools']>>, discovery:any
let pool: pg.Pool
let enterprise: typeof enterpriseTable.$inferSelect
let fact: {
 kind: 'not_applied'; source: { fileId: number; sha256: string; reference: string; statement: string }
 cycle: { eventId: number; revision: number }; observed: { precision: 'day'; value: string }
 effective: { precision: 'unknown'; value: null }; effectiveBasis: null
}
let currentVersion: string
let expectedPlan: (request: unknown) => Promise<string>
let session: Awaited<ReturnType<typeof app.signInAdmin>>
beforeAll(async () => {
 dir = mkdtempSync('/tmp/cycle-pg-')
 app = nativeAppAdapter({dir, token})
 await app.prepare()
 pool = new pg.Pool({ connectionString: app.postgresUrl, options: '-c search_path=business,public' })
 const db = drizzle(pool)
 enterprise = singlePostgresFixtureRow(await db.insert(enterpriseTable).values({ name:'合成进程处置', nameNorm:'合成进程处置' }).returning())
 const record = singlePostgresFixtureRow(await db.insert(recordTable).values({ enterpriseId:enterprise.id, titleCode:'little_giant', source:'jxj' }).returning())
 const event = singlePostgresFixtureRow(await db.insert(recordEvent).values({ recordId:record.id, eventType:'award', year:2021 }).returning())
 const file = singlePostgresFixtureRow(await db.insert(storedFile).values({ relPath:'synthetic.pdf', filename:'synthetic.pdf', ext:'pdf', bytes: 1n,
  sha256:'a'.repeat(64), createdAt:'2026-01-01' }).returning())
 fact = { kind:'not_applied', source:{ fileId:file.id, sha256:file.sha256, reference:'page 1', statement:'未申请' },
  cycle:{ eventId:event.id, revision:1 }, observed:{ precision:'day', value:'2024-01-01' },
  effective:{ precision:'unknown', value:null }, effectiveBasis:null }
 const current = await readPostgresDispositions(db, [enterprise.id], true)
 if (!('version' in current)) throw new Error('Expected current disposition version')
 currentVersion = current.version
 expectedPlan = async request => (await preflightPostgresDisposition(db, dispositionRequestSchema.parse(request))).planHash
 discovery = await readDevelopmentDiscovery()
 await app.start()
 session = await app.signInAdmin()
 await client.connect(new StreamableHTTPClientTransport(new URL(app.url('/mcp')), { requestInit:{headers:session.headers} }))
 tools = await listAllMcpTools(params => client.listTools(params))
}, 90000)
afterAll(async () => {
 try {
  if (app) await client.close()
  await pool?.end()
  await app?.close()
 } finally {
  vi.unstubAllEnvs()
  if (dir) rmSync(dir, {recursive:true,force:true})
 }
})
const decode=(r:any)=>r.structuredContent??JSON.parse(r.content.find((c:any)=>c.text).text)
const http=async(action:string,body?:unknown,auth?:string)=>{
 const headers = auth !== undefined
  ? {'content-type':'application/json',authorization:`Bearer ${auth}`}
  : session.headers
 const response=await fetch(app.url('/api/roster/title-cycle-dispositions/'+action),{method:body?'POST':'GET',headers,...(body?{body:JSON.stringify(body)}:{})})
 return {status:response.status,body:await response.json()}
}
it('discovers strict actual toolkit schemas and runs assert confirm replace withdraw and immutable replay across transports',async()=>{
 for(const name of ['preflight_title_cycle_disposition','commit_title_cycle_disposition','get_current_title_cycle_dispositions','list_title_cycle_disposition_history'])expect(tools.tools.find(t=>t.name===name)?.inputSchema.additionalProperties).toBe(false)
 for(const action of ['preflight','commit','current','history'])expect(JSON.stringify(discovery)).toContain('/api/roster/title-cycle-dispositions/'+action)
 expect((await http('preflight',{},'wrong')).status).toBe(401)
 const unauth=await fetch(app.url('/mcp'),{method:'POST',headers:{'content-type':'application/json',accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'commit_title_cycle_disposition',arguments:{}}})});expect(unauth.status).toBe(401)
 const read=async()=>decode(await client.callTool({name:'get_current_title_cycle_dispositions',arguments:{enterpriseIds:[enterprise.id]}}))
 const request=async(operations:unknown[],key:string)=>({operations,idempotencyKey:key,expectedVersion:(await read()).version,actor:{type:'agent',id:'synthetic'},basis:'合成原文'})
 const r=await request([{action:'assert',enterpriseId:enterprise.id,fact}],'assert')
 for(const invalid of [{...r,extra:true},{...r,operations:[{action:'assert',enterpriseId:enterprise.id,fact:{...fact,source:{...fact.source,extra:true}}}]}]){
  expect((await client.callTool({name:'preflight_title_cycle_disposition',arguments:invalid})).isError).toBe(true)
  expect((await http('preflight',invalid)).status).toBe(400)
 }
 const run=async(r:any)=>{
  const before=await read(),plan=await http('preflight',r);expect(plan.status).toBe(200);expect(await read()).toEqual(before)
  const envelope={request:r,planHash:plan.body.planHash},result=await client.callTool({name:'commit_title_cycle_disposition',arguments:envelope});expect(result.isError).not.toBe(true)
  return {receipt:decode(result),envelope}
 }
 expect(r.expectedVersion).toBe(currentVersion)
 expect((await http('preflight', r)).body.planHash).toBe(await expectedPlan({ ...r, actor: fixtureSessionActor }))
 const a=await run(r)
 await run(await request([{action:'confirm',id:a.receipt.ids[0],revision:1}],'confirm'))
 expect((await read()).rows).toMatchObject([{revision:2,status:'confirmed',fact,effectReady:false}])
 const b=await run(await request([{action:'replace',id:a.receipt.ids[0],revision:2,fact:{...fact,kind:'not_recommended',source:{...fact.source,statement:'未推荐'}}}],'replace'))
 await run(await request([{action:'withdraw',id:b.receipt.ids[0],revision:1}],'withdraw'))
 const history=decode(await client.callTool({name:'list_title_cycle_disposition_history',arguments:{enterpriseIds:[enterprise.id]}}))
 expect(history.rows.map((r:any)=>[r.revision,r.status])).toEqual([[1,'pending'],[2,'confirmed'],[3,'replaced'],[1,'pending'],[2,'withdrawn']])
 const file = await app.request('/api/files/' + fact.source.fileId + '/maintenance')
 expect((await file.json()).file.referenceCount).toBe(2)
 expect((await http('commit',a.envelope)).body).toEqual(a.receipt)
 expect((await http('commit',a.envelope,token)).status).toBe(409)
 expect((await http('preflight',{...r,basis:'changed'})).status).toBe(409)
 const stale=await request([{action:'assert',enterpriseId:enterprise.id,fact}],'stale'),plan=await http('preflight',stale)
 await run(await request([{action:'assert',enterpriseId:enterprise.id,fact:{...fact,cycle:null}}],'advance'))
 const before=await read();expect((await http('commit',{request:stale,planHash:plan.body.planHash})).status).toBe(409);expect(await read()).toEqual(before)
 const pin=await request([{action:'assert',enterpriseId:enterprise.id,fact}],'pin'),p=await http('preflight',pin)
 await pool.query('UPDATE business.stored_file SET sha256=$1', ['b'.repeat(64)])
 const frozen=await read();expect((await http('commit',{request:pin,planHash:p.body.planHash})).status).toBe(409);expect(await read()).toEqual(frozen)
  expect((await pool.query('SELECT id FROM business.record_event')).rowCount).toBe(1)
})
