<script setup lang="ts">
import { computed, nextTick, onMounted, shallowRef } from 'vue'
import { AlertCircle, CheckCircle2, Eye, EyeOff, Loader2 } from '@lucide/vue'
import ThemeToggle from '#core/app/components/ThemeToggle.vue'
import { Alert, AlertDescription } from '#core/app/components/ui/alert'
import { Button } from '#core/app/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '#core/app/components/ui/card'
import { Field, FieldError, FieldGroup, FieldLabel } from '#core/app/components/ui/field'
import { Input } from '#core/app/components/ui/input'
import { mapLoginErrorMessage } from '#core/lib/admin-auth-client'
import { parseLoginNoticeReason, sanitizeLocalRedirect } from '#core/lib/auth-redirect'

definePageMeta({
  layout: false,
  auth: {
    only: 'guest',
    redirectTo: '/',
  },
})

useHead({ title: '管理员登录 · 专精特新' })

const route = useRoute()
const authClient = useAuthClient()
const { fetchSession, loggedIn } = useUserSession()

const email = shallowRef('')
const password = shallowRef('')
const showPassword = shallowRef(false)
const submitting = shallowRef(false)
const emailError = shallowRef('')
const passwordError = shallowRef('')
const loginError = shallowRef('')

const noticeReason = computed(() => parseLoginNoticeReason(route.query.reason))
const redirectTarget = computed(() => sanitizeLocalRedirect(route.query.redirect))
const expiredNoticeText = computed(() =>
  redirectTarget.value !== '/'
    ? '当前会话已失效，请重新登录。登录后将返回原页面。'
    : '当前会话已失效，请重新登录。',
)

function focusField(id: 'login-email' | 'login-password', select = false) {
  if (typeof document === 'undefined') return
  const el = document.getElementById(id) as HTMLInputElement | null
  if (!el || el.disabled) return
  el.focus()
  if (select) el.select()
}

onMounted(() => {
  if (typeof document === 'undefined') return
  if (!email.value && (!document.activeElement || document.activeElement === document.body)) {
    focusField('login-email')
  }
})

function onEmailInput(value: string | number) {
  email.value = String(value)
  if (emailError.value) emailError.value = ''
  if (loginError.value) loginError.value = ''
}

function onPasswordInput(value: string | number) {
  password.value = String(value)
  if (passwordError.value) passwordError.value = ''
  if (loginError.value) loginError.value = ''
}

function validate(): boolean {
  const trimmedEmail = email.value.trim()
  emailError.value = ''
  passwordError.value = ''

  if (!trimmedEmail) {
    emailError.value = '请输入管理员邮箱。'
  } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
    emailError.value = '请输入有效的邮箱地址。'
  }

  if (!password.value) {
    passwordError.value = '请输入密码。'
  }

  return !emailError.value && !passwordError.value
}

async function handleSubmit() {
  if (submitting.value) return
  loginError.value = ''
  if (!validate()) {
    await nextTick()
    focusField(emailError.value ? 'login-email' : 'login-password')
    return
  }
  if (!authClient) {
    loginError.value = '认证客户端尚未就绪，请刷新页面后重试。'
    return
  }

  submitting.value = true
  let shouldFocusPassword = false
  try {
    const result = await authClient.signIn.email({
      email: email.value.trim(),
      password: password.value,
    })
    if (result?.error) {
      loginError.value = mapLoginErrorMessage(result.error)
      shouldFocusPassword = true
      return
    }

    await fetchSession({ force: true })
    if (!loggedIn.value) {
      loginError.value = '登录会话未能建立，请检查浏览器 Cookie 设置后重试。'
      return
    }

    await navigateTo(redirectTarget.value, { replace: true })
  } catch (error) {
    loginError.value = mapLoginErrorMessage(error)
    shouldFocusPassword = true
  } finally {
    submitting.value = false
    if (shouldFocusPassword) {
      await nextTick()
      focusField('login-password', true)
    }
  }
}
</script>

<template>
  <div class="bg-page flex min-h-dvh flex-col">
    <header class="flex h-14 shrink-0 items-center justify-end px-4">
      <ThemeToggle />
    </header>

    <main class="flex flex-1 items-center justify-center px-4 pb-12">
      <Card class="w-full max-w-sm gap-5">
        <CardHeader class="border-border-secondary gap-1.5 border-b pb-4">
          <div class="flex items-center gap-2.5">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="24"
              height="24"
              viewBox="0 0 24 24"
              aria-hidden="true"
              class="text-primary size-6 shrink-0"
            >
              <path
                fill="currentColor"
                d="M3 3H11V8L8 11H3ZM3 13H8L11 17V21H3ZM13 21V17L17 13H21V21ZM18 1L23 6L18 11L13 6Z"
              />
            </svg>
            <CardTitle class="text-xl font-semibold tracking-tight">
              管理员登录
            </CardTitle>
          </div>
          <CardDescription>
            宁波市专精特新培育与台账管理平台
          </CardDescription>
        </CardHeader>

        <CardContent class="flex flex-col gap-4">
          <Alert
            v-if="noticeReason === 'expired' && !loginError"
            role="status"
            aria-live="polite"
            data-testid="login-session-expired"
            class="border-warning-border bg-warning-bg text-warning"
          >
            <AlertCircle class="size-4" aria-hidden="true" />
            <AlertDescription class="text-warning">
              {{ expiredNoticeText }}
            </AlertDescription>
          </Alert>

          <Alert
            v-else-if="noticeReason === 'signed_out' && !loginError"
            role="status"
            aria-live="polite"
            data-testid="login-signed-out"
            class="border-info-border bg-info-bg text-info"
          >
            <CheckCircle2 class="size-4" aria-hidden="true" />
            <AlertDescription class="text-info">
              已安全退出登录。
            </AlertDescription>
          </Alert>

          <Alert
            v-if="loginError"
            variant="destructive"
            role="alert"
            aria-live="assertive"
            data-testid="login-error"
            class="border-destructive-border bg-destructive-bg"
          >
            <AlertCircle class="size-4" aria-hidden="true" />
            <AlertDescription>{{ loginError }}</AlertDescription>
          </Alert>

          <form novalidate :aria-busy="submitting" class="flex flex-col gap-5" @submit.prevent="handleSubmit">
            <FieldGroup class="gap-4">
              <Field :data-invalid="Boolean(emailError)" class="gap-1.5">
                <FieldLabel for="login-email">管理员邮箱</FieldLabel>
                <Input
                  id="login-email"
                  :model-value="email"
                  type="email"
                  autocomplete="username"
                  inputmode="email"
                  placeholder="admin@example.com"
                  :disabled="submitting"
                  :aria-invalid="Boolean(emailError)"
                  :aria-describedby="emailError ? 'login-email-error' : undefined"
                  data-testid="login-email"
                  @update:model-value="onEmailInput"
                />
                <FieldError v-if="emailError" id="login-email-error" data-testid="login-email-error">
                  {{ emailError }}
                </FieldError>
              </Field>

              <Field :data-invalid="Boolean(passwordError)" class="gap-1.5">
                <FieldLabel for="login-password">密码</FieldLabel>
                <div class="relative flex items-center">
                  <Input
                    id="login-password"
                    :model-value="password"
                    :type="showPassword ? 'text' : 'password'"
                    autocomplete="current-password"
                    placeholder="请输入登录密码"
                    class="pr-10"
                    :disabled="submitting"
                    :aria-invalid="Boolean(passwordError)"
                    :aria-describedby="passwordError ? 'login-password-error' : undefined"
                    data-testid="login-password"
                    @update:model-value="onPasswordInput"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    class="text-muted-foreground hover:text-foreground absolute right-1"
                    :disabled="submitting"
                    :aria-pressed="showPassword"
                    :aria-label="showPassword ? '隐藏密码' : '显示密码'"
                    :title="showPassword ? '隐藏密码' : '显示密码'"
                    @click="showPassword = !showPassword"
                  >
                    <EyeOff v-if="showPassword" class="size-4" aria-hidden="true" />
                    <Eye v-else class="size-4" aria-hidden="true" />
                  </Button>
                </div>
                <FieldError v-if="passwordError" id="login-password-error" data-testid="login-password-error">
                  {{ passwordError }}
                </FieldError>
              </Field>
            </FieldGroup>

            <Button
              type="submit"
              class="w-full"
              :disabled="submitting"
              :aria-busy="submitting"
              data-testid="login-submit"
            >
              <Loader2
                v-if="submitting"
                class="size-4 animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
              {{ submitting ? '正在登录…' : '登录' }}
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  </div>
</template>
