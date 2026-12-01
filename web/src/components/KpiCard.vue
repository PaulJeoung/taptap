<script setup lang="ts">
defineProps<{ label: string; value: string; sub?: string; subClass?: string; icon?: string }>()
</script>

<template>
  <div class="card kpi">
    <div class="kpi-label"><i v-if="icon" :class="icon" />{{ label }}</div>
    <div class="kpi-value num">{{ value }}</div>
    <div v-if="sub" class="kpi-sub" :class="subClass">{{ sub }}</div>
  </div>
</template>

<style scoped>
.kpi { display: grid; gap: 4px; padding: 14px 16px; }
.kpi-label { font-size: 12px; color: var(--p-text-muted-color); display: flex; gap: 6px; align-items: center; }
.kpi-value { font-size: 22px; font-weight: 700; letter-spacing: -0.3px; }
.kpi-sub { font-size: 12px; color: var(--p-text-muted-color); }
</style>
