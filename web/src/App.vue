<script setup lang="ts">
import { onMounted, watch } from 'vue'
import Toast from 'primevue/toast'
import ConfirmDialog from 'primevue/confirmdialog'
import ProgressSpinner from 'primevue/progressspinner'
import AppLayout from './layouts/AppLayout.vue'
import LoginView from './views/LoginView.vue'
import { useData } from './stores/data'
import { useSession } from './stores/session'

const data = useData()
const session = useSession()

onMounted(() => session.refresh())
// 입장 확인이 끝나면 데이터 로드, 로그아웃하면 화면 데이터 비움
watch(
  () => session.viewer,
  (v) => (v ? data.load() : data.reset()),
)
</script>

<template>
  <Toast position="top-center" />
  <ConfirmDialog />
  <div v-if="!session.checked" class="boot"><ProgressSpinner style="width: 40px; height: 40px" /></div>
  <LoginView v-else-if="!session.viewer" />
  <AppLayout v-else>
    <RouterView />
  </AppLayout>
</template>

<style scoped>
.boot { min-height: 100vh; display: flex; align-items: center; justify-content: center; }
</style>
