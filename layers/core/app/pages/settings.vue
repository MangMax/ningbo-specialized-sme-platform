<script setup lang="ts">
import AdminAccountSettings from '#core/app/components/settings/AdminAccountSettings.vue'
import AdminApiKeySettings from '#core/app/components/settings/AdminApiKeySettings.vue'
import CredentialSettings from '#core/app/components/settings/CredentialSettings.vue'
import WorkspacePage from '#core/app/components/WorkspacePage.vue'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '#core/app/components/ui/tabs'
import { useAdminSession } from '#core/app/composables/useAdminSession'

const { user, adminName, adminEmail } = useAdminSession()
const canManageAccounts = computed(() => user.value?.accountManager === true)
useHead({ title: '设置 · 专精特新企业称号台账' })
</script>

<template>
  <WorkspacePage title="设置" :description="canManageAccounts ? '管理管理员账号、本人 API 密钥与外部服务凭据。' : '管理本人的平台 API 密钥与平台调用外部服务所需的凭据。'">
    <div class="workspace-list-body overflow-y-auto overscroll-contain" role="region" aria-label="设置" tabindex="0">
      <Tabs default-value="api-keys" class="gap-4">
        <TabsList aria-label="设置类别" class="max-w-full self-start">
          <TabsTrigger value="api-keys">平台 API 密钥</TabsTrigger>
          <TabsTrigger value="external">外部服务凭据</TabsTrigger>
          <TabsTrigger v-if="canManageAccounts" value="accounts">账号管理</TabsTrigger>
        </TabsList>
        <TabsContent value="api-keys">
          <AdminApiKeySettings v-if="user" :key="user.id" :name="adminName" :email="adminEmail" />
        </TabsContent>
        <TabsContent value="external">
          <CredentialSettings />
        </TabsContent>
        <TabsContent v-if="canManageAccounts && user" value="accounts">
          <AdminAccountSettings :key="user.id" :user-id="user.id" />
        </TabsContent>
      </Tabs>
    </div>
  </WorkspacePage>
</template>
