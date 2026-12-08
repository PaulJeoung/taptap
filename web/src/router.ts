import { createRouter, createWebHistory } from 'vue-router'

export const MENU = [
  { path: '/', name: '대시보드', short: '홈', icon: 'pi pi-th-large', mobileTab: true, admin: false },
  { path: '/transactions', name: '거래내역', short: '거래', icon: 'pi pi-list', mobileTab: true, admin: false },
  { path: '/ledger', name: '개인 가계부', short: '가계부', icon: 'pi pi-user', mobileTab: true, admin: false },
  { path: '/settlement', name: '가족 정산', short: '정산', icon: 'pi pi-book', mobileTab: true, admin: false },
  { path: '/calendar', name: '달력 가계부', icon: 'pi pi-calendar', mobileTab: false, admin: false },
  { path: '/analysis', name: '분석', icon: 'pi pi-chart-bar', mobileTab: true, admin: false },
  { path: '/budget', name: '예산·업종', icon: 'pi pi-wallet', mobileTab: false, admin: true },
  { path: '/rules', name: '분류 규칙', icon: 'pi pi-tags', mobileTab: false, admin: true },
  { path: '/import', name: '가져오기', icon: 'pi pi-upload', mobileTab: false, admin: true },
  { path: '/members', name: '구성원 관리', icon: 'pi pi-users', mobileTab: false, admin: true },
  { path: '/sources', name: '결제수단', icon: 'pi pi-credit-card', mobileTab: false, admin: true },
]

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', component: () => import('./views/DashboardView.vue') },
    { path: '/transactions', component: () => import('./views/TransactionsView.vue') },
    { path: '/ledger', component: () => import('./views/LedgerView.vue') },
    { path: '/settlement', component: () => import('./views/SettlementView.vue') },
    { path: '/members', component: () => import('./views/MembersView.vue') },
    { path: '/sources', component: () => import('./views/SourcesView.vue') },
    { path: '/calendar', component: () => import('./views/CalendarView.vue') },
    { path: '/analysis', component: () => import('./views/AnalysisView.vue') },
    { path: '/budget', component: () => import('./views/BudgetView.vue') },
    { path: '/rules', component: () => import('./views/RulesView.vue') },
    { path: '/import', component: () => import('./views/ImportView.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})
