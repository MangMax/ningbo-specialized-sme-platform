import { assertMethod } from 'h3'
import { record } from '../../db/postgresql/ledger-tables'
import { title } from '../../db/postgresql/title-table'
import { usePostgresDirectoryDb } from '../../db/postgresql/client'
import { applicationLogs } from '../../layers/core/lib/logging'
import { checkPostgresJobStorage } from '../../layers/core/server/utils/job-store-postgres'

defineRouteMeta({
  openAPI: {
    tags: ['系统'],
    summary: '健康检查',
    description: '只读检查 PostgreSQL 业务库、任务表和日志连接，返回最小存活响应。',
    responses: {
      200: { description: '`{ ok: true, status: "ok" }`。' },
      503: { description: 'PostgreSQL 19 或原生 schema 尚未就绪。' },
    },
  },
})

export default defineEventHandler(async event => {
  assertMethod(event, 'GET')
  try {
    const postgres = usePostgresDirectoryDb()
    await postgres.transaction(async tx => {
      await tx.select({ code: title.code }).from(title).limit(1)
      await tx.$count(record)
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' })
    await checkPostgresJobStorage(postgres)
    await applicationLogs().policy()
    return { ok: true, status: 'ok' as const }
  } catch {
    throw createError({
      statusCode: 503,
      statusMessage: 'PostgreSQL runtime unavailable',
      data: { code: 'postgresql_runtime_unavailable' },
    })
  }
})
