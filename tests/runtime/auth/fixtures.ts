import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { join, resolve } from 'node:path'
import type { Writable } from 'node:stream'
import { reserveLoopbackPort, spawnCompiledApp, stopOwnedChild, waitForHttp } from '../../support/owned-process.mjs'

const root = resolve(import.meta.dirname, '../../..')
export const TEST_AUTH_SECRET = 'synthetic-app-auth-test-secret-must-be-at-least-32-chars'

export async function runAdminCli(args: string[], env: NodeJS.ProcessEnv, password?: string) {
  const command = [join(root, 'scripts/admin-auth.mjs'), ...args]
  if (password !== undefined) command.push('--password-fd', '3')
  const child = spawn(process.execPath, command, {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe', password === undefined ? 'ignore' : 'pipe'],
  })
  const closed = once(child, 'close')
  let stdout = ''
  let stderr = ''
  child.stdout!.setEncoding('utf8').on('data', chunk => { stdout += chunk })
  child.stderr!.setEncoding('utf8').on('data', chunk => { stderr += chunk })
  if (password !== undefined) {
    const passwordPipe = child.stdio[3] as Writable
    passwordPipe.end(password + '\n')
  }
  const [status] = await closed
  return { status, stdout, stderr }
}

export function cookieHeader(setCookies: string[]) {
  return setCookies.map(cookie => cookie.split(';', 1)[0]).join('; ')
}

export async function startAuthServer(options: {
  dir: string
  directoryUrl: string
  authUrl: string
  readOnly?: boolean
  legacyApiToken?: string
}) {
  const port = await reserveLoopbackPort()
  const baseUrl = `http://127.0.0.1:${port}`
  let output = ''
  const child = spawnCompiledApp(port, {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      NUXT_PUBLIC_SITE_URL: baseUrl,
      NUXT_BETTER_AUTH_SECRET: TEST_AUTH_SECRET,
      NUXT_POSTGRES_DIRECTORY_URL: options.directoryUrl,
      NUXT_POSTGRES_AUTH_URL: options.authUrl,
      NUXT_POSTGRES_LOG_URL: options.directoryUrl,
      NUXT_POSTGRES_LOG_SCHEMA: 'runtime_logs',
      NUXT_DB_READONLY: options.readOnly ? '1' : '0',
      NUXT_FILES_DIR: join(options.dir, 'files'),
      NUXT_INCOMING_DIR: join(options.dir, 'incoming'),
      NUXT_ROSTER_EXPORT_DIR: join(options.dir, 'exports'),
      ...(options.legacyApiToken ? { NUXT_API_TOKEN: options.legacyApiToken } : {}),
    },
  })
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', chunk => { output = (output + chunk.toString('utf8')).slice(-12000) })
  }
  try {
    await waitForHttp(`${baseUrl}/api/auth/ok`, { timeoutMs: 30_000, child })
  } catch (error) {
    await stopOwnedChild(child)
    throw new Error(`Built server failed to start: ${String(error)}\n${output}`, { cause: error })
  }
  return {
    baseUrl,
    stop: () => stopOwnedChild(child),
  }
}
