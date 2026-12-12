<script setup lang="ts">
import { getAppModules } from '~~/lib/app-modules'
import { Button } from '#core/app/components/ui/button'

defineProps<{ enterpriseId: number }>()
const links = getAppModules().flatMap(module => module.enterpriseLinks ?? [])
</script>

<template>
  <nav v-if="links.length" aria-label="企业业务" class="flex flex-wrap gap-2">
    <Button v-for="link in links" :key="link.to(enterpriseId)" as-child variant="outline" size="sm">
      <NuxtLink :to="link.to(enterpriseId)">{{ link.label }}</NuxtLink>
    </Button>
  </nav>
</template>
