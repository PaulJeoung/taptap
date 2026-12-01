<script setup lang="ts">
import { computed } from 'vue'
import { useData } from '@/stores/data'

const props = defineProps<{ id: string; small?: boolean }>()
const data = useData()
const c = computed(() => data.cat(props.id))
</script>

<template>
  <span class="ctag" :class="{ small }" :style="{ color: c.color, background: c.color + '1f' }">
    <i :class="c.icon" />{{ c.name }}
  </span>
</template>

<style scoped>
.ctag { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 6px; font-size: 12px; font-weight: 600; white-space: nowrap; }
.ctag i { font-size: 11px; }
.ctag.small { font-size: 11px; padding: 1px 6px; }
</style>
