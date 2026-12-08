<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import Button from 'primevue/button'
import Drawer from 'primevue/drawer'
import Message from 'primevue/message'
import { MENU } from '@/router'
import { APP_NAME } from '@/brand'
import SourceFilter from '@/components/SourceFilter.vue'
import { useIsDesktop } from '@/composables/useBreakpoint'
import { useData } from '@/stores/data'
import { useSession } from '@/stores/session'

const route = useRoute()
const data = useData()
const session = useSession()
const isDesktop = useIsDesktop()
const drawer = ref(false)
const dark = ref(localStorage.getItem('theme') === 'dark')
document.documentElement.classList.toggle('app-dark', dark.value)

function toggleDark() {
  dark.value = !dark.value
  document.documentElement.classList.toggle('app-dark', dark.value)
  localStorage.setItem('theme', dark.value ? 'dark' : 'light')
}

/** 공통 필터를 보여줄 화면 */
const showFilter = computed(() => ['/', '/transactions', '/calendar', '/analysis'].includes(route.path))
const title = computed(() => MENU.find((m) => m.path === route.path)?.name ?? '')
const lastImport = computed(() => data.imports[0]?.imported_at?.slice(0, 10))
</script>

<template>
  <div v-if="isDesktop" class="desk">
    <aside class="side">
      <div class="brand"><img src="/favicon.svg" alt="" width="22" height="22" /> {{ APP_NAME }}</div>
      <nav>
        <RouterLink v-for="m in MENU" :key="m.path" :to="m.path" class="nav" :class="{ on: route.path === m.path }">
          <i :class="m.icon" /> {{ m.name }}<i v-if="m.admin" class="pi lock" :class="session.admin ? 'pi-lock-open' : 'pi-lock'" />
        </RouterLink>
      </nav>
      <div class="spacer" />
      <div v-if="session.admin" class="admin-on">
        <span><i class="pi pi-shield" /> 관리 모드 · {{ session.adminLeftMin }}분 남음</span>
        <Button label="종료" text size="small" @click="session.logout('admin')" />
      </div>
      <Button label="로그아웃" icon="pi pi-sign-out" text severity="secondary" size="small" @click="session.logout('all')" />
      <div class="side-foot">
        <span class="muted small">{{ lastImport ? `최근 가져오기 ${lastImport}` : '가져온 파일 없음' }}</span>
        <Button :icon="dark ? 'pi pi-sun' : 'pi pi-moon'" text rounded size="small" aria-label="다크모드 전환" @click="toggleDark" />
      </div>
    </aside>
    <main class="desk-main">
      <Message v-if="data.error" severity="error" :closable="false">서버에 연결하지 못했습니다: {{ data.error }}</Message>
      <SourceFilter v-if="showFilter" />
      <slot />
    </main>
  </div>

  <div v-else class="mob">
    <header class="mob-head">
      <Button icon="pi pi-bars" text rounded aria-label="메뉴" @click="drawer = true" />
      <span class="mob-title">{{ title }}</span>
      <Button :icon="dark ? 'pi pi-sun' : 'pi pi-moon'" text rounded aria-label="다크모드 전환" @click="toggleDark" />
    </header>
    <main class="mob-main">
      <Message v-if="data.error" severity="error" :closable="false">서버에 연결하지 못했습니다: {{ data.error }}</Message>
      <SourceFilter v-if="showFilter" />
      <slot />
    </main>
    <nav class="tabbar">
      <RouterLink v-for="m in MENU.filter((x) => x.mobileTab)" :key="m.path" :to="m.path" class="tab" :class="{ on: route.path === m.path }">
        <i :class="m.icon" />
        <span>{{ ('short' in m && m.short) || m.name }}</span>
      </RouterLink>
    </nav>
    <Drawer v-model:visible="drawer" :header="APP_NAME">
      <RouterLink v-for="m in MENU" :key="m.path" :to="m.path" class="nav" :class="{ on: route.path === m.path }" @click="drawer = false">
        <i :class="m.icon" /> {{ m.name }}<i v-if="m.admin" class="pi lock" :class="session.admin ? 'pi-lock-open' : 'pi-lock'" />
      </RouterLink>
      <div v-if="session.admin" class="admin-on" style="margin-top: 12px">
        <span><i class="pi pi-shield" /> 관리 모드 · {{ session.adminLeftMin }}분 남음</span>
        <Button label="종료" text size="small" @click="session.logout('admin')" />
      </div>
      <Button label="로그아웃" icon="pi pi-sign-out" text severity="secondary" size="small" style="margin-top: 8px" @click="session.logout('all')" />
    </Drawer>
  </div>
</template>

<style scoped>
.desk { display: grid; grid-template-columns: 220px minmax(0, 1fr); min-height: 100vh; }
.side {
  position: sticky; top: 0; height: 100vh; display: flex; flex-direction: column; gap: 4px;
  padding: 16px 12px; background: var(--p-content-background); border-right: 1px solid var(--p-content-border-color);
}
.brand { font-weight: 700; font-size: 16px; padding: 4px 10px 16px; display: flex; gap: 8px; align-items: center; }
.nav {
  display: flex; align-items: center; gap: 10px; padding: 9px 12px; border-radius: 8px;
  color: var(--p-text-muted-color); text-decoration: none; font-size: 14px;
}
.nav:hover { background: var(--p-content-hover-background); }
.nav.on { background: var(--p-highlight-background); color: var(--p-highlight-color); font-weight: 600; }
.lock { margin-left: auto; font-size: 11px; opacity: 0.6; }
.admin-on { display: flex; align-items: center; justify-content: space-between; font-size: 12px; color: var(--p-primary-color); padding: 0 6px; }
.side-foot { display: flex; align-items: center; justify-content: space-between; padding: 0 4px; }
.desk-main { padding: 24px 28px; max-width: 1400px; width: 100%; display: grid; gap: 16px; align-content: start; }

.mob { min-height: 100vh; padding-bottom: 72px; }
.mob-head {
  position: sticky; top: 0; z-index: 5; display: flex; align-items: center; justify-content: space-between;
  padding: 6px 8px; background: var(--p-content-background); border-bottom: 1px solid var(--p-content-border-color);
}
.mob-title { font-weight: 600; font-size: 16px; }
.mob-main { padding: 12px; display: grid; gap: 12px; max-width: 760px; margin: 0 auto; }
.tabbar {
  position: fixed; bottom: 0; left: 0; right: 0; z-index: 5; display: flex; justify-content: space-around;
  background: var(--p-content-background); border-top: 1px solid var(--p-content-border-color); padding: 6px 0 calc(6px + env(safe-area-inset-bottom));
}
.tab { display: flex; flex-direction: column; align-items: center; gap: 2px; font-size: 11px; color: var(--p-text-muted-color); text-decoration: none; min-width: 56px; }
.tab i { font-size: 18px; }
.tab.on { color: var(--p-primary-color); font-weight: 600; }
</style>
