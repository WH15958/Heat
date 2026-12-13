<template>
  <main class="timing">
    <header><div><h2>四路时序模拟</h2><p>使用虚拟泵核对每组进料时序。模拟参数仅在本页使用。</p></div>
      <router-link to="/experiment/batch">返回引导式入口</router-link></header>
    <form @submit.prevent="simulate">
      <h3>本批进料端</h3>
      <div class="lanes">
        <fieldset v-for="lane in lanes" :key="lane.name">
          <legend><label><input type="checkbox" v-model="lane.selected"> {{ lane.name }} 路参与</label></legend>
          <div v-if="lane.selected" class="fields">
            <label>进料阶段<select v-model="lane.phase"><option value="initial">升温前初始进料</option><option value="hold">保温内延迟进料</option></select></label>
            <label>模拟注射器容量（mL）<input v-model.number="lane.capacity" required type="number" min="0" step="any"></label>
            <label>模拟剂量（mL）<input v-model.number="lane.volume" required type="number" min="0" step="any"></label>
            <label>步频（Hz）<input v-model.number="lane.speed" required type="number" min="5" max="5000"></label>
            <label v-if="lane.phase === 'hold'">候选时刻（分钟或 分:秒）<input v-model="lane.times" required placeholder="如 5, 10, 15:30"></label>
          </div>
        </fieldset>
      </div>
      <div class="controls">
        <label>总保温时长（分钟）<input v-model.number="settings.hold" required type="number" min="0" max="1440" step="any"></label>
        <label>进料时间余量（秒）<input v-model.number="settings.margin" required type="number" min="0" max="3600"></label>
        <el-button native-type="submit" type="primary" :loading="busy">生成组合并模拟</el-button>
      </div>
    </form>
    <p v-if="error" role="alert" class="error">{{ error }}</p>
    <section v-if="result && selected">
      <h3>实验组预览 · {{ result.groups.length }} 组</h3>
      <p>各延迟端共用正式保温起点。表中时间为分:秒。</p>
      <div class="scroll"><table><thead><tr><th>实验组</th><th>升温前初始端</th><th v-for="lane in delayed" :key="lane">{{ lane }} 开始进料</th></tr></thead>
        <tbody><tr v-for="(group, i) in result.groups" :key="i" :class="{chosen: index === i}">
          <td><label><input v-model="index" type="radio" name="group" :value="i"> 第 {{ i + 1 }} 组</label></td>
          <td>{{ result.initial_events[0]?.started.join('、') }}</td><td v-for="lane in delayed" :key="lane">{{ clock(group.hold_starts[lane]!) }}</td>
        </tr></tbody></table></div>
      <h3>第 {{ index + 1 }} 组模拟记录</h3>
      <table><thead><tr><th>阶段 / 时刻</th><th>开始</th><th>完成</th><th>进料中的端</th></tr></thead>
        <tbody>
          <tr v-for="event in result.initial_events" :key="'i'+event.seconds"><td>初始 {{ clock(event.seconds) }}</td><td>{{ names(event.started) }}</td><td>{{ names(event.completed) }}</td><td>{{ names(event.active) }}</td></tr>
          <tr><td colspan="4">初始端全部完成后升温，到温稳定后开始正式保温。</td></tr>
          <tr v-for="event in selected.hold_events" :key="'h'+event.seconds"><td>保温 {{ clock(event.seconds) }}</td><td>{{ names(event.started) }}</td><td>{{ names(event.completed) }}</td><td>{{ names(event.active) }}</td></tr>
          <tr><td colspan="4">保温 {{ clock(result.hold_seconds) }} 结束</td></tr>
        </tbody></table>
    </section>
  </main>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import axios from 'axios'
import { useRoute } from 'vue-router'
import { feedOffsets } from '../experiment/multiFeed'
import { microwaveHoldSeconds } from '../experiment/batch'

interface TimingEvent { seconds: number; started: string[]; completed: string[]; active: string[] }
interface TimingResult {
  hold_seconds: number
  initial_events: TimingEvent[]
  groups: {hold_starts: Record<string, number>; hold_events: TimingEvent[]}[]
}
const lanes = reactive(Array.from('ABCD', (name, i) => ({
  name, selected: true, phase: i < 2 ? 'initial' : 'hold', times: i === 2 ? '5, 10' : '10, 15',
  capacity: 5, volume: 1, speed: 100,
})))
const settings = reactive({hold: 20, margin: 5})
const result = ref<TimingResult | null>(null)
const index = ref(0)
const selected = computed(() => result.value?.groups[index.value])
const delayed = computed(() => Object.keys(selected.value?.hold_starts ?? {}))
const busy = ref(false), error = ref('')
let revision = 0
watch([lanes, settings], () => {
  revision++
  result.value = null
  error.value = ''
}, {deep: true, flush: 'sync'})

const names = (items: string[]) => items.join('、') || '—'
const clock = (s: number) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
async function simulate() {
  if (busy.value) return
  const current = revision
  busy.value = true
  result.value = null
  error.value = ''
  try {
    const active = lanes.filter(lane => lane.selected)
    if (!active.some(lane => lane.phase === 'initial')) throw new Error('请至少选择一路初始进料端')
    const inputs = Object.fromEntries(active.map(lane => {
      if (!(lane.capacity > 0 && lane.volume > 0)) throw new Error(lane.name + ' 路容量和剂量须大于零')
      return [lane.name, {capacity_ml: lane.capacity, volume_ml: lane.volume, speed_hz: lane.speed,
        hold_offsets_seconds: lane.phase === 'initial' ? null : feedOffsets(lane.name, lane.times)}]
    }))
    const {data} = await axios.post<TimingResult>('/api/test-automation/timing-simulation', {
      lanes: inputs, hold_seconds: microwaveHoldSeconds(settings.hold), margin_seconds: settings.margin,
    })
    if (current === revision) {
      index.value = 0
      result.value = data
    }
  } catch (err) {
    if (current !== revision) return
    const detail = axios.isAxiosError(err) && err.response?.data?.detail
    error.value = typeof detail === 'string' ? detail : Array.isArray(detail)
      ? detail.map(item => item.loc.slice(1).join(' / ') + ' · ' + item.msg).join('；')
      : err instanceof Error ? err.message : '模拟失败'
  } finally {
    busy.value = false
  }
}
const route = useRoute()
onMounted(async () => {
  if (route.query.example === 'overlap') {
    await simulate()
    if (result.value && result.value.groups.length > 2) index.value = 2
  }
})
</script>

<style scoped>
.timing{max-width:1120px;margin:auto;padding:20px;color:#263e53}
header,.controls,.lanes{display:flex;align-items:center;gap:16px;flex-wrap:wrap}
header{justify-content:space-between}h2,h3{margin:0 0 12px}p{color:#536a7b}
form,section{padding:20px;margin-top:16px;background:white;border:1px solid #d6e2eb;border-radius:10px}
.lanes{align-items:flex-start}.lanes fieldset{flex:1 1 180px;min-width:0;border:1px solid #cbd9e4;border-radius:6px;padding:12px}
.fields,.controls label{display:grid;gap:8px}.fields label{display:grid;gap:4px}
input:not([type=checkbox],[type=radio]),select{box-sizing:border-box;width:100%;padding:7px;border:1px solid #bbcbd8;border-radius:4px;font:inherit}
.controls{margin-top:16px;align-items:end}.scroll{max-height:320px;overflow:auto;margin-bottom:20px}
table{width:100%;border-collapse:collapse;text-align:left}th,td{padding:8px;border-bottom:1px solid #dfE7ed}th{background:#edf3f7}
.scroll th{position:sticky;top:0}.chosen{background:#eef6fc}.error{color:#a22e29}
</style>
