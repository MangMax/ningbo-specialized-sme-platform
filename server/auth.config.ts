import { defineServerAuth } from '@nuxtjs/better-auth/config'
import { createBetterAuthOptions } from '../layers/core/server/utils/auth-options'

export default defineServerAuth(() => createBetterAuthOptions())
