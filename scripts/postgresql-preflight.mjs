import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { createJiti } = createRequire(require.resolve('nuxt/package.json'))('jiti')
await createJiti(import.meta.url, { fsCache: false }).import('./check-postgresql.mjs')
