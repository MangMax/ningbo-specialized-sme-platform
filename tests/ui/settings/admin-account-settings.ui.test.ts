// @vitest-environment jsdom
import { defineComponent, h } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import AdminAccountSettings from '../../../layers/core/app/components/settings/AdminAccountSettings.vue'

const NuxtLinkStub = defineComponent({
  name: 'NuxtLink',
  props: { to: { type: [String, Object], required: true } },
  setup(props, { slots, attrs }) {
    return () => h('a', { ...attrs, href: typeof props.to === 'string' ? props.to : JSON.stringify(props.to) }, slots.default?.())
  },
})

const accounts = [
  { id: 'u-alice', name: '陈雪莉', email: 'alice.chen@example.com', banned: false, accountManager: true },
  { id: 'u-bob', name: '何明远', email: 'bob.he@example.com', banned: false, accountManager: false },
  { id: 'u-zhou', name: '周思远', email: 'zhou.siyuan@example.com', banned: true, accountManager: true },
]

let view: ReturnType<typeof mount> | undefined
afterEach(() => {
  view?.unmount()
  view = undefined
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function mountAccounts(fetchMock = vi.fn().mockResolvedValue({ items: accounts })) {
  vi.stubGlobal('$fetch', fetchMock)
  view = mount(AdminAccountSettings, {
    attachTo: document.body,
    props: { userId: 'u-alice' },
    global: { stubs: { NuxtLink: NuxtLinkStub } },
  })
  await flushPromises()
  return fetchMock
}

it('shows summary counts, status/manager context, and inline duplicate-email error with password toggle', async () => {
  const fetchMock = await mountAccounts()
  expect(view!.text()).toContain('共 3 位管理员 · 可用 2 · 已停用 1 · 指定管理 2')
  expect(view!.text()).toContain('运维已指定')
  expect(view!.text()).toContain('普通管理员')

  const createBtn = view!.findAll('button').find(b => b.text().includes('开通账号'))!
  await createBtn.trigger('click')
  await flushPromises()

  const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement
  expect(dialog).toBeTruthy()
  const [nameInput, emailInput, passwordInput] = [...dialog.querySelectorAll('input')] as HTMLInputElement[]
  expect(passwordInput!.type).toBe('password')

  const toggleBtn = dialog.querySelector('[aria-label="显示密码"]') as HTMLButtonElement
  toggleBtn.click()
  await flushPromises()
  expect(passwordInput!.type).toBe('text')

  nameInput!.value = '林青禾'
  nameInput!.dispatchEvent(new Event('input'))
  emailInput!.value = 'BOB.HE@EXAMPLE.COM'
  emailInput!.dispatchEvent(new Event('input'))
  passwordInput!.value = 'LinSynthetic#2026'
  passwordInput!.dispatchEvent(new Event('input'))

  fetchMock.mockRejectedValueOnce({ data: { error: { code: 'admin_email_exists' } } })
  const form = dialog.querySelector('form')!
  form.dispatchEvent(new Event('submit', { cancelable: true }))
  await flushPromises()

  expect(emailInput!.getAttribute('aria-invalid')).toBe('true')
  expect(dialog.textContent).toContain('该邮箱已被使用')
  expect(nameInput!.value).toBe('林青禾')
  expect(emailInput!.value).toBe('BOB.HE@EXAMPLE.COM')
})

it('distinguishes audit-unconfirmed warning from confirmed success and surfaces manager qualification in confirm modal', async () => {
  const fetchMock = await mountAccounts()

  // Open restore modal for disabled designated manager Zhou
  const restoreBtn = view!.findAll('button').find(b => b.attributes('aria-label') === '恢复 周思远')!
  await restoreBtn.trigger('click')
  await flushPromises()

  const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement
  expect(dialog.textContent).toContain('周思远')
  expect(dialog.textContent).toContain('zhou.siyuan@example.com')
  expect(dialog.textContent).toContain('运维已指定')

  // Simulate effective write with unconfirmed audit log
  fetchMock
    .mockResolvedValueOnce({ id: 'u-zhou', auditRecorded: false })
    .mockResolvedValueOnce({
      items: accounts.map(a => a.id === 'u-zhou' ? { ...a, banned: false } : a),
    })

  const form = dialog.querySelector('form')!
  form.dispatchEvent(new Event('submit', { cancelable: true }))
  await flushPromises()

  const alertBanner = view!.find('[role="alert"]')
  expect(alertBanner.exists()).toBe(true)
  expect(alertBanner.text()).toContain('已生效，但日志写入未获确认')
})
