import { watch } from 'vue'
import { useMutationCache, useQueryCache } from '@pinia/colada'
import { useAdminSession } from '#core/app/composables/useAdminSession'
import { registerProtectedApiUnauthorizedHandler } from '#core/lib/admin-auth-client'

export default defineNuxtPlugin({
  name: 'admin-auth',
  dependsOn: ['Pinia Colada'],
  setup(nuxtApp) {
    const adminSession = useAdminSession()
    const queryCache = useQueryCache()
    const mutationCache = useMutationCache()

    // 1. Intercept global $fetch 401 responses on protected app APIs.
    //    403 (forbidden) and 200 (read-only) are intentionally untouched.
    const originalFetch = globalThis.$fetch
    if (typeof originalFetch?.create === 'function') {
      globalThis.$fetch = originalFetch.create({
        onResponseError({ request, response }) {
          if (response.status === 401) {
            void adminSession.handleApiResponseError(request, response.status, window.location.origin)
          }
        },
      })
    }

    // 1b. Route 401 responses from application-owned protected fetch calls
    //     (file byte/Range previews, artifact downloads) into the same coordinator.
    const offProtectedFetch = registerProtectedApiUnauthorizedHandler((request, status, baseOrigin) =>
      adminSession.handleApiResponseError(request, status, baseOrigin),
    )

    // 2. Also observe Pinia Colada query/mutation errors in case a custom fetcher threw 401.
    const offQuery = queryCache.$onAction(({ name, onError }) => {
      if (name !== 'fetch') return
      onError((error) => {
        void adminSession.handleQueryOrMutationError(error)
      })
    }, true)

    const offMutation = mutationCache.$onAction(({ name, onError }) => {
      if (name !== 'mutate') return
      onError((error) => {
        void adminSession.handleQueryOrMutationError(error)
      })
    }, true)

    // 3. Catch reactive session loss detected by Better Auth's session watcher (e.g. tab refocus).
    const stopWatchSession = watch(
      adminSession.loggedIn,
      (isLoggedIn, wasLoggedIn) => {
        if (wasLoggedIn && !isLoggedIn && !adminSession.signingOut.value) {
          void adminSession.handleSessionExpired()
        }
      },
    )

    // 4. Revalidate session if browser restores a protected page from bfcache (Back/Forward).
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      const currentPath = nuxtApp.$router.currentRoute.value.path
      if (currentPath === '/login' || currentPath.startsWith('/login/')) return
      void adminSession.fetchSession({ force: true }).then(() => {
        if (!adminSession.loggedIn.value) {
          void adminSession.handleSessionExpired()
        }
      })
    }
    window.addEventListener('pageshow', onPageShow)

    const dispose = () => {
      if (originalFetch) globalThis.$fetch = originalFetch
      offProtectedFetch()
      offQuery()
      offMutation()
      stopWatchSession()
      window.removeEventListener('pageshow', onPageShow)
    }
    nuxtApp.vueApp.onUnmount(dispose)
    if (import.meta.hot) import.meta.hot.dispose(dispose)
  },
})
