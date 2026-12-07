<script setup lang="ts">
import { ChevronDown, Loader2, LogOut, User } from '@lucide/vue'
import { Button } from '#core/app/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '#core/app/components/ui/dropdown-menu'
import { useAdminSession } from '#core/app/composables/useAdminSession'

const { loggedIn, adminName, adminEmail, signingOut, signOutAdmin } = useAdminSession()
</script>

<template>
  <DropdownMenu v-if="loggedIn">
    <DropdownMenuTrigger as-child>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        class="data-[state=open]:bg-accent min-w-8 gap-1.5 px-2"
        :aria-label="`管理员账号：${adminName}，打开账号菜单`"
        :aria-busy="signingOut"
        :title="adminEmail ? `${adminName} (${adminEmail})` : adminName"
        data-testid="admin-session-menu"
      >
        <Loader2
          v-if="signingOut"
          class="size-4 shrink-0 animate-spin motion-reduce:animate-none"
          aria-hidden="true"
        />
        <User v-else class="size-4 shrink-0" aria-hidden="true" />
        <span class="hidden max-w-32 truncate text-table font-medium sm:inline">
          {{ adminName }}
        </span>
        <ChevronDown class="text-muted-foreground hidden size-3.5 shrink-0 sm:inline" aria-hidden="true" />
      </Button>
    </DropdownMenuTrigger>

    <DropdownMenuContent align="end" class="w-56">
      <DropdownMenuLabel class="flex flex-col gap-0.5 font-normal">
        <div class="flex items-center justify-between gap-2">
          <span class="text-foreground truncate text-sm font-medium">{{ adminName }}</span>
          <span class="text-muted-foreground shrink-0 text-xs">管理员</span>
        </div>
        <span v-if="adminEmail" class="text-muted-foreground truncate text-xs">{{ adminEmail }}</span>
      </DropdownMenuLabel>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        :disabled="signingOut"
        class="text-destructive focus:bg-destructive-bg focus:text-destructive cursor-pointer"
        data-testid="admin-sign-out"
        @select="signOutAdmin"
      >
        <Loader2
          v-if="signingOut"
          class="text-destructive size-4 animate-spin motion-reduce:animate-none"
          aria-hidden="true"
        />
        <LogOut v-else class="text-destructive size-4" aria-hidden="true" />
        {{ signingOut ? '正在退出…' : '退出登录' }}
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
