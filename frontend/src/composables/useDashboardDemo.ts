import { computed, reactive, ref, onMounted, onUnmounted } from 'vue'
import { demoRealtimeFrame, demoRegistry } from './demoDevices'
import type { RealtimeData } from './useWebSocket'
import { createMonitorHistory, recordMonitorFrame, MONITOR_FRESHNESS_MS } from '../utils/monitorHistory'

/** Development-only dashboard source. Never opens sockets or calls device APIs. */
export function useDashboardDemo() {
  const data = ref<RealtimeData | null>(null)
  const fresh = ref(false)
  const paused = ref(false)
  const monitorHistory = reactive(createMonitorHistory())
  const monitorState = computed(() => !data.value ? 'waiting' : fresh.value ? 'live' : 'stale')
  const devices = demoRegistry
  let timer: ReturnType<typeof setInterval> | undefined
  let tick = 0
  let missed = 0
  function emit() {
    if (paused.value) { if (++missed >= MONITOR_FRESHNESS_MS / 1000) fresh.value = false; return }
    missed = 0
    tick++
    data.value = demoRealtimeFrame(tick)
    fresh.value = true
    recordMonitorFrame(monitorHistory, data.value!, Date.now())
  }
  onMounted(() => {
    // Seed only this isolated demo history, keeping the real monitor untouched.
    const now = Date.now()
    for (let seconds = 120; seconds > 0; seconds--) {
      recordMonitorFrame(monitorHistory, demoRealtimeFrame(++tick), now - seconds * 1000)
    }
    emit()
    timer = setInterval(emit, 1000)
  })
  onUnmounted(() => { if (timer) clearInterval(timer) })
  return { data, fresh, paused, devices, monitorState, monitorHistory }
}
