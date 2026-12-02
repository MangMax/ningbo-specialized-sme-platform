import { createHash } from 'node:crypto'
import { and, asc, eq, inArray } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { createError } from 'h3'
import { usePostgresDirectoryDb } from '../../../../db/postgresql/client'
import { filePhysicalIntent, storedFile } from '../../../../db/postgresql/file-tables'
import { postgresLeadListRow as leadRow, postgresLeadListVersion as leadVersion, postgresLeadListVersionSource as source } from '../../../../db/postgresql/lead-tables'
import { verifyRegisteredFileRead } from '../../../core/server/public'
import type { SourceInput, VersionInput } from '../../lib/contracts'
import { dictionaries } from './postgres-version-reads'

export function usePostgresLeadWriteDb() {
  if (process.env.NUXT_DB_READONLY === '1') {
    throw createError({ statusCode: 503, message: '线索名单处于只读验收模式。' })
  }
  return usePostgresDirectoryDb()
}

const fileColumns = {
  fileId: storedFile.id,
  relPath: storedFile.relPath,
  filename: storedFile.filename,
  removedAt: storedFile.removedAt,
  sha256: storedFile.sha256,
  bytes: storedFile.bytes,
}

export async function readPostgresLeadVersionSource(db: NodePgDatabase, versionId: number, sourceId: number) {
  const [row] = await db.select({ ...fileColumns, versionSha: source.fileSha256 })
    .from(source).innerJoin(storedFile, eq(source.fileId, storedFile.id))
    .where(and(eq(source.id, sourceId), eq(source.versionId, versionId)))
  if (!row || row.removedAt) throw createError({ statusCode: 404, message: '原文件不存在或已移出' })
  return { ...row, bytes: Number(row.bytes) }
}

function hash(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

async function verifySources(db: NodePgDatabase, root: string, inputs: SourceInput[]) {
  const files = await db.select(fileColumns).from(storedFile).where(inArray(storedFile.id, inputs.map(input => input.fileId)))
  const byId = new Map(files.map(file => [file.fileId, file]))
  const verified = []
  for (const input of inputs.toSorted((a, b) => a.fileId - b.fileId)) {
    const file = byId.get(input.fileId)
    if (!file || file.removedAt) throw createError({ statusCode: 404, message: '原文件不存在或已移出' })
    const result = await verifyRegisteredFileRead(root, { ...file, bytes: Number(file.bytes) })
    if (result.status !== 'verified') throw createError({ statusCode: 409, message: '无法确认原文件内容' })
    const rows = input.rows.toSorted((a, b) => a.rowNumber - b.rowNumber)
    // Compact JSON arrays of strings/null have the same UTF-8 representation in the PostgreSQL upgrade.
    const header = JSON.stringify([String(input.fileId), file.sha256, input.sourceLabel ?? null, input.acquiredOn])
    const content = rows.map(row => JSON.stringify([String(row.rowNumber), row.name, row.uscc ?? null, row.district ?? null, row.note ?? null]))
    verified.push({ ...input, rows, file, requestHash: hash(header + content.join('')) })
  }
  return verified
}

type VerifiedSources = Awaited<ReturnType<typeof verifySources>>

async function lockFiles(tx: NodePgDatabase, batch: VerifiedSources) {
  const ids = batch.map(item => item.fileId)
  const live = await tx.select(fileColumns).from(storedFile).where(inArray(storedFile.id, ids))
    .orderBy(asc(storedFile.id)).for('update')
  for (const [i, { file }] of batch.entries()) {
    const row = live[i]
    if (!row || row.fileId !== file.fileId || row.removedAt || row.sha256 !== file.sha256 || row.relPath !== file.relPath || row.bytes !== file.bytes)
      throw createError({ statusCode: 409, message: '原文件登记已变化，请重新选择' })
  }
  const [physical] = await tx.select({ id: filePhysicalIntent.id }).from(filePhysicalIntent)
    .where(and(inArray(filePhysicalIntent.fileId, ids), inArray(filePhysicalIntent.state, ['pending', 'quarantined', 'recovering']))).limit(1)
  if (physical) throw createError({ statusCode: 409, message: '原文件正在隔离或恢复，请稍后重试' })
}

async function insertSources(tx: NodePgDatabase, versionId: number, batch: VerifiedSources) {
  const existing = await tx.select({ id: source.id, fileId: source.fileId, requestHash: source.requestHash }).from(source)
    .where(and(eq(source.versionId, versionId), inArray(source.fileId, batch.map(item => item.fileId))))
  const byFile = new Map(existing.map(row => [row.fileId, row]))
  const sources = []
  for (const { fileId, file, sourceLabel, acquiredOn, rows, requestHash } of batch) {
    const prior = byFile.get(fileId)
    if (prior && prior.requestHash !== requestHash)
      throw createError({ statusCode: 409, message: `原件「${file.filename}」已有不同的登记内容` })
    if (prior) {
      sources.push({ fileId, id: prior.id })
      continue
    }
    const [inserted] = await tx.insert(source).values({
      versionId, fileId, fileSha256: file.sha256, sourceLabel, acquiredOn, requestHash, createdAt: new Date().toISOString(),
    }).returning({ id: source.id })
    await tx.insert(leadRow).values(rows.map(row => ({ ...row, versionId, sourceId: inserted!.id })))
    sources.push({ fileId, id: inserted!.id })
  }
  return { id: versionId, sources }
}

export async function registerPostgresLeadVersion(db: NodePgDatabase, root: string, input: VersionInput) {
  const { sources, ...fields } = input
  const batch = await verifySources(db, root, sources.map(item => ({ ...item, acquiredOn: item.acquiredOn ?? fields.acquiredOn })))
  const requestHash = hash(batch.map(item => item.requestHash).join(''))
  return db.transaction(async tx => {
    const dict = await dictionaries(tx)
    if (!dict.channels.some(row => row.code === fields.channel) || !dict.listTypes.some(row => row.code === fields.listType))
      throw createError({ statusCode: 400, message: '请选择已登记的来源和名单类型' })
    const [created] = await tx.insert(leadVersion).values({ ...fields, requestHash, createdAt: new Date().toISOString() })
      .onConflictDoNothing({ target: [leadVersion.series, leadVersion.channel, leadVersion.listType, leadVersion.acquiredOn] })
      .returning({ id: leadVersion.id })
    if (!created) {
      const [prior] = await tx.select().from(leadVersion).where(and(eq(leadVersion.series, fields.series),
        eq(leadVersion.channel, fields.channel), eq(leadVersion.listType, fields.listType), eq(leadVersion.acquiredOn, fields.acquiredOn))).for('update')
      if (!prior || prior.requestHash !== requestHash)
        throw createError({ statusCode: 409, message: '同一期名单已登记，请前往已有版本追加原件', data: { versionId: prior?.id } })
      await lockFiles(tx, batch)
      return { id: prior.id, created: false }
    }
    await lockFiles(tx, batch)
    await insertSources(tx, created.id, batch)
    return { id: created.id, created: true }
  })
}

export async function appendPostgresLeadSources(db: NodePgDatabase, root: string, versionId: number, sources: SourceInput[]) {
  const batch = await verifySources(db, root, sources)
  return db.transaction(async tx => {
    const [version] = await tx.select({ id: leadVersion.id }).from(leadVersion).where(eq(leadVersion.id, versionId)).for('update')
    if (!version) throw createError({ statusCode: 404, message: '名单版本不存在' })
    await lockFiles(tx, batch)
    return insertSources(tx, versionId, batch)
  })
}
