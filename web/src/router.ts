import { createRouter, createWebHistory } from 'vue-router'

export const MENU = [
  { path: '/', name: '대시보드', icon: 'pi pi-th-large', mobileTab: true, admin: false },
  { path: '/transactions', name: '거래내역', icon: 'pi pi-list', mobileTab: true, admin: false },
  { path: '/calendar', name: '달력 가계부', icon: 'pi pi-calendar', mobileTab: true, admin: false },
  { path: '/analysis', name: '분석', icon: 'pi pi-chart-bar', mobileTab: true, admin: false },
  { path: '/budget', name: '예산·업종', icon: 'pi pi-wallet', mobileTab: false, admin: true },
  { path: '/rules', name: '분류 규칙', icon: 'pi pi-tags', mobileTab: false, admin: true },
  { path: '/import', name: '가져오기', icon: 'pi pi-upload', mobileTab: true, admin: true },
]

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', component: () => import('./views/DashboardView.vue') },
    { path: '/transactions', component: () => import('./views/TransactionsView.vue') },
    { path: '/calendar', component: () => import('./views/CalendarView.vue') },
    { path: '/analysis', component: () => import('./views/AnalysisView.vue') },
    { path: '/budget', component: () => import('./views/BudgetView.vue') },
    { path: '/rules', component: () => import('./views/RulesView.vue') },
    { path: '/import', component: () => import('./views/ImportView.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})
