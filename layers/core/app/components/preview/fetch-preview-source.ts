import { fetchProtectedAppResource } from '#core/lib/admin-auth-client'

export async function fetchPreviewSource(src: string, options: RequestInit): Promise<Response> {
  const response = await fetchProtectedAppResource(src, options)
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw Object.assign(
      new Error(body?.data?.code ?? body?.message ?? String(response.status)),
      { status: response.status, statusCode: response.status },
    )
  }
  return response
}
