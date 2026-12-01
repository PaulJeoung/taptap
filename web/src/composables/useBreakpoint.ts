import { onBeforeUnmount, ref } from 'vue'

/** 데스크탑(≥1024px) 여부. 데스크탑 = 목업 A, 모바일·태블릿 = 목업 C */
export function useIsDesktop() {
  const mq = window.matchMedia('(min-width: 1024px)')
  const isDesktop = ref(mq.matches)
  const onChange = (e: MediaQueryListEvent) => (isDesktop.value = e.matches)
  mq.addEventListener('change', onChange)
  onBeforeUnmount(() => mq.removeEventListener('change', onChange))
  return isDesktop
}
