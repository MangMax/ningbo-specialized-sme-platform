import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import ExcelJS from 'exceljs'
import { expect, it, vi } from 'vitest'
import { nativeAppAdapter } from '../../support/native-app'

it('keeps a single snapshot and removes temporary reports on success, late validation failure and disconnect', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'daily-download-'))
  const app = nativeAppAdapter({ dir, token: crypto.randomUUID(), launch: ({ cwd, port }) => ({
    args: [join(cwd, '.output/server/index.mjs')],
    env: { NODE_ENV: 'production', HOST: '127.0.0.1', PORT: String(port), TMPDIR: dir, TEMP: dir, TMP: dir },
  }) })
  const files = () => readdirSync(dir).filter(name => name.startsWith('daily-statistics-'))
  const path = '/api/economic-indicators/panorama-export?year=2025&basis=年度实绩&report=daily'
  try {
    await app.start()
    await app.db.execute(sql`insert into business.enterprise(id, name, name_norm)
      select n, '统计' || n, '统计' || n from generate_series(1,501) n`)
    const pause = async (cancel?: AbortController) => {
      let download!: Promise<Response>
      await app.db.transaction(async tx => {
        await tx.execute(sql`lock table business.enterprise_address in access exclusive mode`)
        download = app.request(path, { signal: cancel?.signal })
        await vi.waitFor(async () => {
          const result = await tx.execute(sql`select pid from pg_stat_activity where pg_backend_pid() = any(pg_blocking_pids(pid))`)
          expect(result.rows).toHaveLength(1)
        }, { timeout: 5000 })
        expect(files()).toHaveLength(1)
        if (cancel) {
          cancel.abort()
          await expect(download).rejects.toMatchObject({ name: 'AbortError' })
        } else {
          await tx.execute(sql`update business.enterprise set name = '禁止字符' || chr(11) where id = 501`)
        }
      })
      if (!cancel) return download
    }
    const response = (await pause())!
    expect(response.status).toBe(200)
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(await response.arrayBuffer())
    expect(book.getWorksheet('日常统计')!.getCell('A502').value).toBe('统计501')
    await vi.waitFor(() => expect(files()).toEqual([]))
    const invalid = await app.request(path)
    expect(invalid.status).toBe(422)
    expect(invalid.headers.has('content-disposition')).toBe(false)
    expect(invalid.headers.get('content-type')).toContain('application/json')
    expect(await invalid.text()).not.toContain('禁止字符')
    expect(files()).toEqual([])
    await pause(new AbortController())
    await vi.waitFor(() => expect(files()).toEqual([]), { timeout: 5000 })
    expect((await app.request('/api/health')).status).toBe(200)
  } finally {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 60_000)
