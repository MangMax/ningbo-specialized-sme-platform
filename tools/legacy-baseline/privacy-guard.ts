import { createHash } from 'node:crypto'
import { isAbsolute, relative, resolve } from 'node:path'

export function sha256Hex(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex')
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(item => stableStringify(item)).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b, 'en'))
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`
}

export function stableJsonHash(value: unknown): string {
  return sha256Hex(stableStringify(value))
}

/**
 * Ensures any output containing raw enterprise, contact, or row-level data
 * is written strictly outside the Git working tree.
 */
export function assertOffGitOutputPath(targetPath: string, repoRoot: string): string {
  const absTarget = resolve(targetPath)
  const absRepo = resolve(repoRoot)
  const rel = relative(absRepo, absTarget)
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
    throw new Error(`Refusing to write sensitive/raw output inside Git repository: ${absTarget}`)
  }
  return absTarget
}
