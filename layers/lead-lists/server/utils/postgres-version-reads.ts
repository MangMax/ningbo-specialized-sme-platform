import { and, asc, count, desc, eq, isNotNull, isNull, ne, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { createError } from 'h3'
import { enterpriseSourceChannel, enterpriseSourceListType } from '../../../../db/postgresql/enterprise-source-tables'
import { storedFile } from '../../../../db/postgresql/file-tables'
import { postgresLeadListRow as row, postgresLeadListVersion as version, postgresLeadListVersionSource as source } from '../../../../db/postgresql/lead-tables'
import type { DetailQuery, LeadCatalog, LeadSourceSummary, LeadVersionSummary } from '../../lib/contracts'

// Drizzle 0.45 has no collation operator. Keep the catalog and dictionary bytewise ordering.
export async function dictionaries(db: NodePgDatabase) {
  const channels = await db.select().from(enterpriseSourceChannel).where(ne(enterpriseSourceChannel.code, 'direct'))
    .orderBy(asc(sql`${enterpriseSourceChannel.code} COLLATE "C"`))
  const listTypes = await db.select().from(enterpriseSourceListType).where(ne(enterpriseSourceListType.code, 'direct'))
    .orderBy(asc(sql`${enterpriseSourceListType.code} COLLATE "C"`))
  return { channels, listTypes }
}

async function summaries(db: NodePgDatabase, id?: number): Promise<LeadVersionSummary[]> {
  const versions = await db.select({ id: version.id, series: version.series, channel: version.channel,
    listType: version.listType, acquiredOn: version.acquiredOn }).from(version)
    .where(id === undefined ? undefined : eq(version.id, id))
    .orderBy(asc(sql`${version.series} COLLATE "C"`), desc(sql`${version.acquiredOn} COLLATE "C"`), desc(version.id))
  const counts = db.select({ sourceId: row.sourceId, total: count().as('total'), linked: count(row.enterpriseId).as('linked') })
    .from(row).where(id === undefined ? undefined : eq(row.versionId, id)).groupBy(row.sourceId).as('counts')
  const items = await db.select({ id: source.id, versionId: source.versionId, fileId: source.fileId,
    sourceLabel: source.sourceLabel, acquiredOn: source.acquiredOn, filePath: storedFile.relPath, filename: storedFile.filename,
    displayName: storedFile.displayName, removedAt: storedFile.removedAt, total: counts.total, linked: counts.linked })
    .from(source).innerJoin(storedFile, eq(source.fileId, storedFile.id)).leftJoin(counts, eq(counts.sourceId, source.id))
    .where(id === undefined ? undefined : eq(source.versionId, id)).orderBy(asc(source.id))
  const groups = new Map<number, LeadSourceSummary[]>()
  for (const { versionId, total, linked, filename, displayName, removedAt, ...item } of items) {
    const group = groups.get(versionId) ?? []
    group.push({ ...item, fileName: displayName ?? filename, fileAvailable: removedAt === null, rowCount: total ?? 0, linkedRowCount: linked ?? 0 })
    groups.set(versionId, group)
  }
  return versions.map(item => {
    const sources = groups.get(item.id) ?? []
    return { ...item, sources, sourceCount: sources.length, rowCount: sources.reduce((n, s) => n + s.rowCount, 0),
      linkedRowCount: sources.reduce((n, s) => n + s.linkedRowCount, 0) }
  })
}

const snapshot = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const
export function listPostgresLeadVersions(db: NodePgDatabase): Promise<LeadCatalog> {
  return db.transaction(async tx => ({ ...await dictionaries(tx), versions: await summaries(tx) }), snapshot)
}

export function readPostgresLeadVersion(db: NodePgDatabase, id: number, query: DetailQuery) {
  return db.transaction(tx => readPostgresLeadVersionInSnapshot(tx, id, query), snapshot)
}

export async function readPostgresLeadVersionInSnapshot(db: NodePgDatabase, id: number, query?: DetailQuery) {
  const [summary] = await summaries(db, id)
  if (!summary) throw createError({ statusCode: 404, message: '名单版本不存在' })
  const sources = summary.sources.filter(item => !query?.sourceId || item.id === query.sourceId)
  const total = sources.reduce((n, s) => n + (query?.linked === 'linked' ? s.linkedRowCount
    : query?.linked === 'unlinked' ? s.rowCount - s.linkedRowCount : s.rowCount), 0)
  const pageSize = query?.pageSize ?? Math.max(1, total)
  const page = Math.min(query?.page ?? 1, Math.max(1, Math.ceil(total / pageSize)))
  const sortExpressions = query?.sort?.flatMap(({ field, direction }) => {
    const column = field === 'linked' ? isNotNull(row.enterpriseId) : row[field]
    return [asc(isNull(column)), direction === 'desc' ? desc(column) : asc(column)]
  }) ?? []
  const rows = await db.select({ id: row.id, sourceId: row.sourceId, rowNumber: row.rowNumber, name: row.name, uscc: row.uscc,
    district: row.district, note: row.note, enterpriseId: row.enterpriseId }).from(row)
    .where(and(eq(row.versionId, id), query?.sourceId ? eq(row.sourceId, query.sourceId) : undefined,
      query?.linked === 'linked' ? isNotNull(row.enterpriseId) : query?.linked === 'unlinked' ? isNull(row.enterpriseId) : undefined))
    .orderBy(...sortExpressions, asc(row.sourceId), asc(row.rowNumber)).limit(pageSize).offset((page - 1) * pageSize)
  return { ...summary, rows, total, page, pageSize }
}
