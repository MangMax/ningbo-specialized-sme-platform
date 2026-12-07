// @vitest-environment jsdom
import { mount, flushPromises } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import FilePreview from '../../../layers/core/app/components/preview/FilePreview.vue'
afterEach(() => vi.unstubAllGlobals())
it('opens Markdown and code from the shared entry including named blobs', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response('# 文件正文')).mockResolvedValueOnce(new Response('<script>惰性源码</script>')))
  const wrapper = mount(FilePreview, { props: { src: '/api/files/notice.md' } })
  await flushPromises()
  expect(wrapper.find('h1').text()).toBe('文件正文')
  await wrapper.setProps({ src: `blob:${location.origin}/fixture`, name: '源代码.html' })
  await flushPromises()
  expect(wrapper.find('pre').element.textContent).toBe('<script>惰性源码</script>')
  expect(wrapper.find('script, iframe, canvas').exists()).toBe(false)
  wrapper.unmount()
})

it('hides same-resource download on 403, restores content on retry 200, and keeps download on other errors', async () => {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ message: 'Forbidden' }), { status: 403, headers: { 'content-type': 'application/json' } }))
    .mockResolvedValueOnce(new Response('合成公告原文'))
    .mockResolvedValueOnce(new Response('server error', { status: 500 }))
  vi.stubGlobal('fetch', fetchMock)

  const wrapper = mount(FilePreview, { props: { src: '/api/files/notice.txt', name: 'notice.txt' } })
  await flushPromises()
  expect(wrapper.text()).toContain('无权预览此文件')
  expect(wrapper.text()).not.toContain('下载原文')
  expect(wrapper.find('a[download]').exists()).toBe(false)

  const retryButton = wrapper.findAll('button').find(b => b.text().includes('重试'))
  expect(retryButton).toBeDefined()
  await retryButton!.trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('合成公告原文')

  await wrapper.setProps({ src: '/api/files/broken.txt', name: 'broken.txt' })
  await flushPromises()
  expect(wrapper.text()).toContain('文件打不开')
  expect(wrapper.text()).toContain('下载原文')
  wrapper.unmount()
})

it('defaults to soft wrap for plain text on narrow viewports only, keeping code unwrapped', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('max-width: 639.98px'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(new Response('1. 宁波海曙合成精密制造有限公司（91330203MA00000101）'))
    .mockResolvedValueOnce(new Response('{"code":"91330203MA00000101"}')))

  const wrapper = mount(FilePreview, { props: { src: '/api/files/notice.txt', name: 'notice.txt' } })
  await flushPromises()
  expect(wrapper.find('.code-preview.wrap-code').exists()).toBe(true)

  await wrapper.setProps({ src: '/api/files/data.json', name: 'data.json' })
  await flushPromises()
  expect(wrapper.find('.code-preview.wrap-code').exists()).toBe(false)
  wrapper.unmount()
})
