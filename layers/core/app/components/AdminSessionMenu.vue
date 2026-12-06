<script setup lang="ts">
import { ChevronDown, LogOut, User } from '@lucide/vue'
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
        class="gap-1.5 px-2"
        aria-label="管理员账号与退出"
        :title="adminEmail ? `${adminName} (${adminEmail})` : adminName"
        data-testid="admin-session-menu"
      >
        <User class="size-4 shrink-0" aria-hidden="true" />
        <span class="hidden max-w-32 truncate text-table font-medium sm:inline">
          {{ adminName }}
        </span>
        <ChevronDown class="text-muted-foreground hidden size-3.5 shrink-0 sm:inline" aria-hidden="true" />
      </Button>
    </DropdownMenuTrigger>

    <DropdownMenuContent align="end" class="w-56">
      <DropdownMenuLabel class="flex flex-col gap-0.5 font-normal">
        <span class="text-foreground truncate text-sm font-medium">{{ adminName }}</span>
        <span v-if="adminEmail" class="text-muted-foreground truncate text-xs">{{ adminEmail }}</span>
      </DropdownMenuLabel>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        :disabled="signingOut"
        class="text-destructive focus:text-destructive cursor-pointer"
        data-testid="admin-sign-out"
        @select="signOutAdmin"
      >
        <LogOut class="size-4" aria-hidden="true" />
        {{ signingOut ? '正在退出…' : '退出登录' }}
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
