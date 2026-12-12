import { createHash } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, linkSync, unlinkSync, fstatSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { compareFileContentIdentity, type StoredFileContentIdentity } from './file-identity'
import { FileMaintenanceError, resolveInsideRoot } from './file-store-contract'

type Intent = StoredFileContentIdentity & { id: string }
const fail = (message: string): never => { throw new FileMaintenanceError(409, message) }

function paths(root: string, intent: Intent, createQuarantine = true) {
  if (!/^[0-9a-f-]{36}$/.test(intent.id)) fail('隔离意图 ID 非法')
  const base = realpathSync(root)
  const original = resolveInsideRoot(base, intent.relPath)
  if (!original) return fail('文件路径越界')
  if (original === base || intent.relPath.split(/[\\/]/).some(p => p.startsWith('.'))) fail('文件路径越界或属于保留目录')
  if (!realpathSync(dirname(original)).startsWith(base + sep) && realpathSync(dirname(original)) !== base) fail('文件父目录越界')
  const quarantineDir = join(base, '.physical-quarantine')
  if (createQuarantine) mkdirSync(quarantineDir, { recursive: true, mode: 0o700 })
  const quarantineEntry = lstatSync(quarantineDir, { throwIfNoEntry: false })
  if (quarantineEntry && (!quarantineEntry.isDirectory() || realpathSync(quarantineDir) !== resolve(quarantineDir))) fail('隔离目录必须是库内真实目录')
  return { original: original!, quarantine: join(quarantineDir, intent.id), base }
}
function verify(path: string, intent: Intent) {
  if (!existsSync(path)) fail('原字节不可用；不能恢复或隔离')
  if (!lstatSync(path).isFile() || lstatSync(path).isSymbolicLink()) fail('恢复或隔离对象必须是原始普通文件')
  const fd = openSync(path, 'r')
  try {
    const before = fstatSync(fd), hash = createHash('sha256'), buffer = Buffer.alloc(64 * 1024)
    let count: number
    while ((count = readSync(fd, buffer, 0, buffer.length, null))) hash.update(buffer.subarray(0, count))
    const after = fstatSync(fd)
    if (compareFileContentIdentity({ fileId: intent.fileId, relPath: intent.relPath, sha256: intent.sha256, bytes: intent.bytes }, { sha256: hash.digest('hex'), bytes: after.size }) || before.ino !== after.ino || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) fail('登记 SHA 或字节数不匹配；保留现状等待人工处理')
    fsyncSync(fd)
  } finally { closeSync(fd) }
}
function syncDirs(...paths: string[]) {
  for (const path of new Set(paths.map(dirname))) {
    const fd = openSync(path, 'r')
    try { fsyncSync(fd) } finally { closeSync(fd) }
  }
}
export function verifyPhysicalOriginal(root: string, intent: Intent) {
  verify(paths(root, intent, false).original, intent)
}

export function movePhysicalFile(root: string, intent: Intent, action: 'quarantine' | 'recover') {
  const p = paths(root, intent)
  const [from, to] = action === 'quarantine' ? [p.original, p.quarantine] : [p.quarantine, p.original]
  const source = lstatSync(from, { throwIfNoEntry: false, bigint: true })
  if (!source) {
    verify(to, intent)
  } else {
    verify(from, intent)
    try {
      linkSync(from, to)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      // 只续办已建立硬链接、尚未移除旧目录项的同一次移动。
      const target = lstatSync(to, { bigint: true })
      if (!target.isFile() || target.dev !== source.dev || target.ino !== source.ino) fail('目标路径已存在，禁止覆盖')
    }
    syncDirs(to, join(p.base, 'directory-entry'))
    unlinkSync(from)
  }
  syncDirs(from, to, join(p.base, 'directory-entry'))
}
