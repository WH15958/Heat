<template>
  <section aria-label="注射泵设备">
    <SyringePumpControl v-for="(state, id) in states" :key="id" :state="state" :demo="demo" @update="update" />
  </section>
</template>
<script setup lang="ts">
import { ref, watch, onMounted } from 'vue'
import { ElMessage } from 'element-plus'
import { syringeApi, type SyringeState } from '../api/syringePumps'
import { useWebSocket } from '../composables/useWebSocket'
import SyringePumpControl from './SyringePumpControl.vue'
const props = defineProps<{ demo?: boolean }>()
const states = ref<Record<string, SyringeState>>({})
const emit = defineEmits<{ devices: [states: Record<string, SyringeState>] }>()
watch(states, value => emit('devices', value), { deep: true })
const { data, fresh: connected } = useWebSocket({ enabled: !props.demo })
function update(state: SyringeState) { states.value[state.device_id] = state }
defineExpose({ update })
// Keep per-page updates and expiry local; the dashboard shares the original frame.
watch(data, value => {
  if (!props.demo && value?.syringe_pumps) states.value = { ...value.syringe_pumps }
}, { immediate: true })
watch(connected, value => {
  if (!value) for (const [id, state] of Object.entries(states.value)) {
    states.value[id] = { ...state, read_ok: false, read_error: null }
  }
})
onMounted(async () => {
  if (props.demo) return
  try {
    const registered: Record<string, SyringeState> = (await syringeApi.list()).data.syringe_pumps ?? {}
    // The registry contains cached readings, not a new measurement.
    for (const [id, state] of Object.entries(registered)) {
      if (!states.value[id]) states.value[id] = { ...state, read_ok: false, read_error: null }
    }
  } catch { ElMessage.error('注射泵列表读取失败') }
})
</script>
