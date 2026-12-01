import { createApp } from 'vue'
import { createPinia } from 'pinia'
import PrimeVue from 'primevue/config'
import ToastService from 'primevue/toastservice'
import ConfirmationService from 'primevue/confirmationservice'
import Aura from '@primeuix/themes/aura'
import 'primeicons/primeicons.css'
import './styles.css'
import App from './App.vue'
import { router } from './router'

createApp(App)
  .use(createPinia())
  .use(router)
  .use(PrimeVue, {
    theme: { preset: Aura, options: { darkModeSelector: '.app-dark' } },
    locale: {
      firstDayOfWeek: 0,
      dayNames: ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'],
      dayNamesShort: ['일', '월', '화', '수', '목', '금', '토'],
      dayNamesMin: ['일', '월', '화', '수', '목', '금', '토'],
      monthNames: ['1월', '2월', '3월', '4월', '5월', '6월', '7월', '8월', '9월', '10월', '11월', '12월'],
      monthNamesShort: ['1월', '2월', '3월', '4월', '5월', '6월', '7월', '8월', '9월', '10월', '11월', '12월'],
      today: '오늘',
      clear: '지우기',
      dateFormat: 'yy-mm-dd',
      weekHeader: '주',
      accept: '예',
      reject: '아니오',
      cancel: '취소',
      choose: '선택',
      upload: '업로드',
      emptyMessage: '결과 없음',
      emptyFilterMessage: '결과 없음',
      emptySelectionMessage: '선택 항목 없음',
      selectionMessage: '{0}개 선택',
    },
  })
  .use(ToastService)
  .use(ConfirmationService)
  .mount('#app')
