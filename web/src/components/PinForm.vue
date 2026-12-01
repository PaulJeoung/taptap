<script setup lang="ts">
import { ref } from 'vue'
import Password from 'primevue/password'
import Button from 'primevue/button'
import Message from 'primevue/message'

const props = defineProps<{ label: string; submitLabel: string; busy?: boolean; error?: string | null; disabled?: boolean }>()
const emit = defineEmits<{ submit: [pass: string] }>()
const pass = ref('')
const localError = ref<string | null>(null)

function submit() {
  if (!pass.value.trim()) {
    localError.value = '번호를 입력해 주세요.'
    return
  }
  localError.value = null
  emit('submit', pass.value.trim())
  pass.value = ''
}
</script>

<template>
  <form class="pin" @submit.prevent="submit">
    <label class="small muted" for="pin-input">{{ props.label }}</label>
    <Password
      v-model="pass"
      input-id="pin-input"
      :feedback="false"
      toggle-mask
      fluid
      autocomplete="off"
      :input-props="{ inputmode: 'numeric', autofocus: true }"
      @input="localError = null"
    />
    <slot />
    <Message v-if="localError || error" severity="error" size="small" :closable="false">{{ localError ?? error }}</Message>
    <Button type="submit" :label="submitLabel" :loading="busy" :disabled="disabled" fluid />
  </form>
</template>

<style scoped>
.pin { display: grid; gap: 10px; }
</style>
