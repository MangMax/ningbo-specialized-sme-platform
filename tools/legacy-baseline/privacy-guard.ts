import { createHash } from 'node:crypto'
import { existsSync, realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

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
 * Resolves a path to its canonical realpath by resolving the longest existing
 * ancestor via `realpathSync` and appending any non-existent trailing segments.
 * This ensures symlinks pointing into a Git worktree are caught even when the
 * leaf file does not exist yet.
 */
export function canonicalizePath(targetPath: string): string {
  const abs = resolve(targetPath)
  const trailing: string[] = []
  let current = abs
  while (!existsSync(current)) {
    const parent = dirname(current)
    if (parent === current) {
      return abs
    }
    trailing.unshift(basename(current))
    current = parent
  }
  const realBase = realpathSync(current)
  return trailing.length > 0 ? resolve(realBase, ...trailing) : realBase
}

function isInsideDir(targetPath: string, dirPath: string): boolean {
  const rel = relative(dirPath, targetPath)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

/**
 * Walks up ancestor directories from a canonical path to detect whether it lies
 * inside ANY Git repository or linked Git worktree (`.git` directory or file).
 */
export function findEnclosingGitWorktree(canonicalPath: string): string | null {
  let current = canonicalPath
  for (;;) {
    if (existsSync(join(current, '.git'))) {
      return current
    }
    const parent = dirname(current)
    if (parent === current) return null
    current = parent
  }
}

export function assertOffGitPath(
  targetPath: string,
  repoRoot?: string,
  direction: 'input' | 'output' = 'output',
): string {
  const canonicalTarget = canonicalizePath(targetPath)
  if (repoRoot) {
    const canonicalRepo = canonicalizePath(repoRoot)
    if (isInsideDir(canonicalTarget, canonicalRepo)) {
      throw new Error(
        `Refusing sensitive ${direction} inside Git repository (${canonicalRepo}): ${canonicalTarget}`,
      )
    }
  }
  const enclosingWorktree = findEnclosingGitWorktree(canonicalTarget)
  if (enclosingWorktree) {
    throw new Error(
      `Refusing sensitive ${direction} inside Git worktree (${enclosingWorktree}): ${canonicalTarget}`,
    )
  }
  return canonicalTarget
}

/**
 * Ensures any output containing raw enterprise, contact, or row-level data
 * is written strictly outside all Git repositories and worktrees.
 */
export function assertOffGitOutputPath(targetPath: string, repoRoot?: string): string {
  return assertOffGitPath(targetPath, repoRoot, 'output')
}

/**
 * Ensures any sensitive/raw input file is read strictly outside all Git
 * repositories and worktrees.
 */
export function assertOffGitInputPath(targetPath: string, repoRoot?: string): string {
  return assertOffGitPath(targetPath, repoRoot, 'input')
}
