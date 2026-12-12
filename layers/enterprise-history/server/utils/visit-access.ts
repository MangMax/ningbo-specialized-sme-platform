import { readFile } from 'node:fs/promises'
import { and, eq, inArray } from 'drizzle-orm'
import { createError } from 'h3'
import { z } from 'zod'
import { usePostgresAuthDb } from '../../../../db/postgresql/auth-client'
import { authUser } from '../../../../db/postgresql/auth-tables'

const policy = z.strictObject({
  writable: z.boolean(),
  handedOver: z.array(z.uuid().toLowerCase()).optional(),
  grants: z.array(z.strictObject({
    adminId: z.string().min(1), districtCode: z.string().min(1), role: z.enum(['sender', 'receiver']),
  })).max(5000),
})

export async function visitAccess(id: string) {
  const path = process.env.VISIT_TRANSFER_GRANTS_FILE
  let config: z.infer<typeof policy> = { writable: false, grants: [] }
  if (path) {
    try {
      config = policy.parse(JSON.parse(await readFile(path, 'utf8')))
    } catch {
      throw createError({ statusCode: 503, message: '流转授权配置暂不可用。' })
    }
  }
  const own = config.grants.filter(grant => grant.adminId === id)
  const sending = own.filter(g => g.role === 'sender').map(g => g.districtCode)
  const receiving = own.filter(g => g.role === 'receiver').map(g => g.districtCode)
  const writable = config.writable && process.env.NUXT_DB_READONLY !== '1'
  return {
    id, sending, receiving, writable, handedOver: new Set(config.handedOver),
    async receivers(district: string) {
      if (!sending.includes(district)) return []
      const ids = config.grants.filter(g => g.role === 'receiver' && g.districtCode === district && g.adminId !== id)
        .map(g => g.adminId)
      if (!ids.length) return []
      const users = await usePostgresAuthDb().select({ id: authUser.id, name: authUser.name }).from(authUser)
        .where(and(inArray(authUser.id, ids), eq(authUser.banned, false), eq(authUser.role, 'admin')))
        .orderBy(authUser.name, authUser.id)
      const counts = new Map<string, number>()
      for (const user of users) counts.set(user.name, (counts.get(user.name) ?? 0) + 1)
      return users.map(user => counts.get(user.name) === 1 ? user : { ...user, name: user.name + ' · ' + user.id })
    },
  }
}
export type VisitAccess = Awaited<ReturnType<typeof visitAccess>>

export async function participantNames(ids: string[]) {
  const names = new Map<string, string>()
  const db = usePostgresAuthDb()
  for (let i = 0; i < ids.length; i += 500) {
    const rows = await db.select({ id: authUser.id, name: authUser.name }).from(authUser)
      .where(inArray(authUser.id, ids.slice(i, i + 500)))
    for (const row of rows) names.set(row.id, row.name)
  }
  return names
}
