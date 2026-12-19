import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { readDevelopmentDiscovery } from '../../support/development-discovery.mjs'
import { nativeAppAdapter } from '../../support/native-app'

it('经本人会话流转新单，逐人授权、重提、撤权和冲突均可从原单及审计回读', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'visit-transfers-'))
  const policy = join(dir, 'grants.json')
  const admin = 'fixture-admin-u1'
  const grants = [
    { adminId: admin, districtCode: '330203', role: 'sender' },
    { adminId: 'first', districtCode: '330203', role: 'receiver' },
    { adminId: 'second', districtCode: '330203', role: 'receiver' },
  ]
  const configure = (writable = true, allowed = grants) => writeFileSync(policy, JSON.stringify({ writable, grants: allowed }))
  const app = nativeAppAdapter({
    dir, token: 'synthetic-visits',
    launch: ({ port, cwd }) => ({ args: [join(cwd, '.output/server/index.mjs')],
      env: { NODE_ENV: 'production', HOST: '127.0.0.1', PORT: String(port), VISIT_TRANSFER_GRANTS_FILE: policy } }),
  })
  try {
    const path = '/api/visit-transfers'
    const spec = await readDevelopmentDiscovery()
    expect(spec.paths[path]).toMatchObject({ get: {}, post: {} })
    configure()
    await app.prepare()
    app.psql(['-c', `
      INSERT INTO business.enterprise(name,name_norm) VALUES ('甲','甲'), ('乙','乙');
      INSERT INTO business.enterprise_region(code,name,level) VALUES ('330203','海曙',2), ('330206','北仑',2);
      INSERT INTO business.enterprise_directory(enterprise_id,district_code) VALUES (1,'330203'),(2,'330206');
      INSERT INTO business.enterprise_visit(source_id,enterprise_id,save_status,visit_date) VALUES
        (4,1,0,'2026-01-01'),(5,2,0,'2026-01-02'),(6,1,1,'2026-01-02');
      INSERT INTO business.auth_user(id,name,email,email_verified,created_at,updated_at,role,banned)
        SELECT u,u,u||'@example.com',true,now(),now(),'admin',false FROM unnest(ARRAY['first','second','other']) u;
      INSERT INTO business.auth_account(id,account_id,provider_id,user_id,password,created_at,updated_at)
        SELECT u,u,'credential',u,a.password,now(),now() FROM unnest(ARRAY['first','second','other']) u
          CROSS JOIN business.auth_account a WHERE a.user_id='fixture-admin-u1';`])
    await app.start()
    const sender = (await app.signInAdmin()).headers
    async function login(name: string) {
      const { SYNTHETIC_ADMIN_PASSWORD } = await import('../../support/admin-auth')
      const response = await app.request('/api/auth/sign-in/email', {
        method: 'POST', headers: { origin: app.url(''), 'content-type': 'application/json' },
        body: JSON.stringify({ email: name + '@example.com', password: SYNTHETIC_ADMIN_PASSWORD }),
      })
      expect(response.status).toBe(200)
      return { ...sender, cookie: response.headers.getSetCookie().map(row => row.split(';')[0]).join('; ') }
    }
    const first = await login('first'), second = await login('second'), other = await login('other')
    const post = (headers: Record<string,string>, body: object) =>
      app.request(path, { headers, body: JSON.stringify(body), method: 'POST' })
    const list = async (headers: Record<string,string>) => {
      const response = await app.request(path, { headers })
      expect(response.status).toBe(200)
      return (await response.json()).items
    }
    const input = { action: 'submit', enterpriseId: 1, visitId: 4, receivers: ['first','second'],
      items: ['智库落实'], note: '协助核对', batchId: randomUUID() }
    expect((await app.request(path, { headers: {} })).status).toBe(401)
    for (const h of [app.headers, other]) {
      expect((await app.request(path, { headers: h })).status).toBe(403)
      expect((await post(h, input)).status).toBe(403)
    }
    expect((await post({ ...sender, origin: 'https://example.invalid' }, input)).status).toBe(403)
    expect((await post(sender, { ...input, receivers: ['first','other'] })).status).toBe(403)
    expect((await post(sender, { ...input, visitId: 5, enterpriseId: 2 })).status).toBe(403)
    expect((await post(sender, { ...input, visitId: 5 })).status).toBe(409)
    expect((await post(sender, { ...input, visitId: 6 })).status).toBe(409)
    expect(await list(sender)).toEqual([])
    const sent = await Promise.all([post(sender, input), post(sender, input)])
    expect(sent.map(r => r.status)).toEqual([200,200])
    expect((await post(sender, { ...input, note: '不同内容' })).status).toBe(409)
    expect(await list(sender)).toHaveLength(2)
    const [a] = await list(first), [b] = await list(second)
    expect(a.id).not.toBe(b.id)
    const change = { action: 'return', id: a.id, version: 1, note: '请补材料' }
    expect((await post(second, change)).status).toBe(403)
    expect((await post(first, { ...change, note: ' ' })).status).toBe(400)
    expect((await post(first, change)).status).toBe(200)
    expect((await post(first, change)).status).toBe(409)
    expect((await post(sender, { ...change, version: 2, action: 'resubmit', note: '已补正' })).status).toBe(200)
    const accept = { ...change, action: 'approve', note: '已受理', version: 3 }
    configure(false)
    expect((await post(first, accept)).status).toBe(403)
    expect(await list(first)).toMatchObject([{ actions: [] }])
    configure(true, grants.filter(g => g.adminId !== 'first'))
    expect((await app.request(path, { headers: first })).status).toBe(403)
    expect((await post(first, accept)).status).toBe(403)
    writeFileSync(policy, JSON.stringify({ writable: true, grants, handedOver: [a.id] }))
    expect(await list(first)).toMatchObject([{ actions: [], handedOver: true }])
    expect((await post(first, accept)).status).toBe(403)
    writeFileSync(policy, '{')
    expect((await post(first, accept)).status).toBe(503)
    const historical = await app.request('/api/enterprise-history?enterpriseId=1', { headers: sender })
    expect(historical.status).toBe(200)
    expect(await historical.json()).toMatchObject({ visits: [{ sourceId: 6 }, { sourceId: 4 }], options: null, canViewOrders: false })
    configure()
    const result = await Promise.all([post(first, accept), post(first, accept)])
    expect(result.map(r => r.status).sort()).toEqual([200,409])
    expect((await post(sender, { ...change, id: b.id, action: 'cancel', note: '无需重复' })).status).toBe(200)
    expect(await list(first)).toMatchObject([{ status: 'approved', history: [
      { actorId: admin, action: 'submit' }, { actorId: 'first', action: 'return', note: '请补材料' },
      { actorId: admin, action: 'resubmit' }, { actorId: 'first', action: 'approve' },
    ] }])
    expect(await list(second)).toMatchObject([{ status: 'cancelled', actions: [] }])
    expect(app.psql(['-Atc', 'SELECT count(*) FROM business.visit_transfer_event']).trim()).toBe('6')
    const direct = await post(sender, { ...input, batchId: randomUUID(), receivers: ['first'] })
    const [id] = (await direct.json()).ids
    expect((await post(first, { ...accept, id, version: 1 })).status).toBe(200)
    expect((await list(sender)).find((r: { id: string }) => r.id === id)).toMatchObject({ status: 'approved', version: 2 })
    await expect.poll(async () => {
      const query = new URLSearchParams({ actorId: 'first', operation: 'visit_transfer.write', outcome: 'denied' })
      const response = await app.request('/api/logs?' + query, { headers: sender })
      const rows = (await response.json()).rows
      expect(JSON.stringify(rows)).not.toContain('已受理')
      return rows.some((row: { errorCode: string }) => row.errorCode === 'visit_transfer_handed_over')
    }, { timeout: 10000 }).toBe(true)
    app.psql(['-c', 'UPDATE business.enterprise_visit SET enterprise_id=2 WHERE source_id=4'])
    expect(await list(sender)).toEqual([])
  } finally {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 90000)
