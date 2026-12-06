import { fetchProtectedAppResource } from '#core/lib/admin-auth-client'

export async function fetchPreviewSource(src: string, options: RequestInit): Promise<Response> {
  const response = await fetchProtectedAppResource(src, options)
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(body?.data?.code ?? body?.message ?? String(response.status))
  }
  return response
}
