<script setup lang="ts">
import type { PublicMember } from '@/api'

defineProps<{ members: PublicMember[]; selected: string | null }>()
const emit = defineEmits<{ select: [id: string] }>()
</script>

<template>
  <div class="chips">
    <button
      v-for="m in members"
      :key="m.id"
      type="button"
      class="chip"
      :class="{ on: selected === m.id }"
      :style="selected === m.id ? { background: m.color, borderColor: m.color } : { borderColor: m.color }"
      @click="emit('select', m.id)"
    >
      <span class="dot" :style="{ background: selected === m.id ? '#fff' : m.color }" />
      {{ m.name }}
      <i class="pi" :class="m.unlocked ? 'pi-lock-open' : 'pi-lock'" style="font-size: 11px; opacity: 0.7" />
    </button>
    <slot />
  </div>
</template>

<style scoped>
.chips { display: flex; gap: 8px; flex-wrap: wrap; }
.chip {
  display: inline-flex; align-items: center; gap: 6px; padding: 8px 14px; border-radius: 999px; border: 1.5px solid;
  background: var(--p-content-background); color: var(--p-text-color); font: inherit; font-weight: 600; cursor: pointer;
}
.chip.on { color: #fff; }
</style>
