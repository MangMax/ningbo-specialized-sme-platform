import {
  isPageCapable,
  planEvidencePages,
  type EvidencePageCandidate,
  type EvidencePageEntry,
  type EvidencePagePlan,
} from '../../lib/roster/evidence-page'
import type { CoreRequest, CoreResponse } from '../../../core/server/utils/core-route'
import { readPdfPageCount } from '../../../core/server/utils/pdf-pages'
import { EvidenceCorrectionError, type LegacyEvidencePageInput } from './roster-evidence-correction-model'

export type EvidencePageContext = { authorized: boolean; filesDir?: string }
export type EvidencePageStore = {
  candidates(paths: string[]): EvidencePageCandidate[] | Promise<EvidencePageCandidate[]>
  applyPage(input: LegacyEvidencePageInput & { candidate: EvidencePageCandidate }): Promise<boolean>
}

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }

function sourceFilesOf(entries: readonly EvidencePageEntry[]): string[] {
  const out = new Set<string>()
  for (const e of entries) {
    if (typeof e?.sourceFile === 'string' && e.sourceFile.trim() !== '') out.add(e.sourceFile.trim())
  }
  return [...out]
}

function entriesOf(body: unknown): { entries: EvidencePageEntry[]; dryRun: boolean } | { error: string } {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { error: '请求体必须是一个 JSON 对象:{ entries: [...], dryRun?: boolean }' }
  }
  const record = body as Record<string, unknown>
  if (!Array.isArray(record.entries)) {
    return { error: '缺少 entries(页码条目数组)' }
  }
  if (record.entries.length === 0) {
    return { error: 'entries 是空的 —— 没有要补的页码。' }
  }
  return { entries: record.entries as EvidencePageEntry[], dryRun: record.dryRun === true }
}

function summarize(plan: EvidencePagePlan, written: number, requested: number) {
  const seenEvidence = new Set<number>()
  let unchanged = 0
  for (const assignment of plan.assignments) {
    if (assignment.previous === assignment.page || seenEvidence.has(assignment.evidenceId)) unchanged += 1
    seenEvidence.add(assignment.evidenceId)
  }
  return { requested, assigned: plan.assignments.length, written, unchanged, pending: plan.pending.length }
}

export async function handleEvidencePagesRequest(
  request: CoreRequest,
  ctx: EvidencePageContext,
  prepare: (write: boolean) => EvidencePageStore,
): Promise<CoreResponse> {
  if (request.method !== 'POST') {
    return { status: 405, headers: { ...JSON_HEADERS, allow: 'POST' }, body: { message: '只接受 POST。' } }
  }

  if (!ctx.authorized) {
    return { status: 401, headers: JSON_HEADERS, body: { error: { code: 'unauthorized', message: '需管理员授权。' } } }
  }

  const parsed = entriesOf(request.body)
  if ('error' in parsed) {
    return { status: 400, headers: JSON_HEADERS, body: { message: parsed.error } }
  }

  const store = prepare(!parsed.dryRun)
  const paths = sourceFilesOf(parsed.entries)
  const candidates = await store.candidates(paths)
  const sourceFiles = paths.filter(isPageCapable)
  const pageCounts = new Map<string, number | null>(
    await Promise.all(
      sourceFiles.map(async (sourceFile) => [
        sourceFile,
        ctx.filesDir ? await readPdfPageCount(ctx.filesDir, sourceFile) : null,
      ] as const),
    ),
  )
  const plan = planEvidencePages(parsed.entries, candidates, pageCounts)

  let written = 0
  const failed = new Set<number>()
  const candidatesById = new Map(candidates.map(candidate => [candidate.evidenceId, candidate]))
  const writtenEvidence = new Set<number>()
  for (const a of plan.assignments) {
    if (a.previous === a.page || writtenEvidence.has(a.evidenceId)) continue
    try {
      const changed = await store.applyPage({
        evidenceId: a.evidenceId, previous: a.previous, page: a.page, basis: a.entry.basis, dryRun: parsed.dryRun,
        candidate: candidatesById.get(a.evidenceId)!,
      })
      writtenEvidence.add(a.evidenceId)
      if (changed) written += 1
    } catch (error) {
      const detail = error instanceof EvidenceCorrectionError ? error.message : '出处写入失败，本条未应用'
      plan.pending.push({ index: a.index, entry: a.entry, reason: 'ambiguous', detail, candidateIds: [a.evidenceId], sameListNo: candidates.filter(c => c.sourceFile === a.entry.sourceFile && c.listNo === a.entry.listNo).length })
      failed.add(a.evidenceId)
    }
  }

  plan.assignments = plan.assignments.filter(a => !failed.has(a.evidenceId))
  const summary = summarize(plan, written, parsed.entries.length)
  return {
    status: 200,
    headers: JSON_HEADERS,
    body: {
      /** `dry_run` = 只报结论没写库;`applied` = 已按结论写入(可能仍有待核项)。 */
      status: parsed.dryRun ? 'dry_run' : 'applied',
      summary,
      assignments: plan.assignments.map((a) => ({
        index: a.index,
        evidenceId: a.evidenceId,
        sourceFile: a.entry.sourceFile,
        listNo: a.entry.listNo,
        page: a.page,
        previous: a.previous,
        // 留档:`basis` 说明这个页码**怎么来的**,不参与判定。
        basis: a.entry.basis ?? null,
      })),
      pending: plan.pending.map((p) => ({
        index: p.index,
        sourceFile: p.entry?.sourceFile ?? null,
        listNo: p.entry?.listNo ?? null,
        page: p.entry?.page ?? null,
        reason: p.reason,
        detail: p.detail,
        candidateIds: p.candidateIds,
        sameListNo: p.sameListNo,
      })),
    },
  }
}
