import { onBeforeUnmount, ref } from 'vue'

/** Chart.js 는 CSS 변수를 못 읽으므로 테마 색을 계산해서 전달 (다크모드 전환 시 갱신) */
export function useChartTheme() {
  const read = () => {
    const s = getComputedStyle(document.documentElement)
    const v = (name: string, fb: string) => s.getPropertyValue(name).trim() || fb
    return {
      text: v('--p-text-muted-color', '#64748b'),
      grid: v('--p-content-border-color', '#e2e8f0'),
      surface: v('--p-content-background', '#ffffff'),
      primary: '#2a78d6',
    }
  }
  const theme = ref(read())
  const obs = new MutationObserver(() => (theme.value = read()))
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  onBeforeUnmount(() => obs.disconnect())
  return theme
}
