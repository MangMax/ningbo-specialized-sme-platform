import { computed, readonly } from 'vue'
import { useQueryCache } from '@pinia/colada'
import { toast } from 'vue-sonner'
import {
  clearSensitiveQueryCache,
  createSessionExpiryCoordinator,
} from '#core/lib/admin-auth-client'
import { buildLoginRouteLocation, extractFetchErrorStatus } from '#core/lib/auth-redirect'

type AdminSessionCoordinator = ReturnType<typeof createSessionExpiryCoordinator>
const coordinators = new WeakMap<object, AdminSessionCoordinator>()

export function useAdminSession() {
  const nuxtApp = useNuxtApp()
  const { user, session, loggedIn, ready, fetchSession, signOut } = useUserSession()
  const router = useRouter()
  const signingOut = useState<boolean>('core:admin-signing-out', () => false)

  function clearLocalSession() {
    session.value = null
    user.value = null
  }

  function clearSensitiveCaches() {
    try {
      clearSensitiveQueryCache(useQueryCache())
    } catch {
      // Pinia Colada may not be active in isolated unit contexts.
    }
    clearNuxtData()
  }

  let coordinator = coordinators.get(nuxtApp)
  if (!coordinator) {
    coordinator = createSessionExpiryCoordinator({
      isSigningOut: () => signingOut.value,
      getCurrentPath: () => router.currentRoute.value.path,
      getCurrentFullPath: () => router.currentRoute.value.fullPath,
      clearLocalSession,
      clearSensitiveCaches,
      notifyExpired: () => {
        toast.warning('当前会话已失效，请重新登录。')
      },
      navigateToLogin: location => navigateTo(location, { replace: true }),
    })
    coordinators.set(nuxtApp, coordinator)
  }

  async function signOutAdmin() {
    if (signingOut.value) return
    signingOut.value = true
    try {
      await signOut({
        onSuccess: async () => {
          clearLocalSession()
          clearSensitiveCaches()
          await navigateTo(buildLoginRouteLocation({ reason: 'signed_out' }), { replace: true })
        },
      })
    } catch (error) {
      if (extractFetchErrorStatus(error) === 401) {
        clearLocalSession()
        clearSensitiveCaches()
        await navigateTo(buildLoginRouteLocation({ reason: 'signed_out' }), { replace: true })
        return
      }
      toast.error('退出登录失败', {
        description: '请检查网络后重试。',
        action: {
          label: '重试',
          onClick: () => { void signOutAdmin() },
        },
      })
    } finally {
      signingOut.value = false
    }
  }

  const adminName = computed(() => {
    const name = user.value?.name?.trim()
    if (name) return name
    return user.value?.email ?? '管理员'
  })

  const adminEmail = computed(() => user.value?.email ?? '')

  return {
    user,
    session,
    loggedIn,
    ready,
    adminName,
    adminEmail,
    signingOut: readonly(signingOut),
    fetchSession,
    signOutAdmin,
    clearSensitiveCaches,
    handleSessionExpired: coordinator.handleSessionExpired,
    handleApiResponseError: coordinator.handleApiResponseError,
    handleQueryOrMutationError: coordinator.handleQueryOrMutationError,
  }
}
