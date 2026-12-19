<script setup lang="ts">
import { ref, watchEffect, onUnmounted } from 'vue'
import { paces, petPreferences, petSizes, ranges, type PetPreferences } from './utils/xiaowen'

const visible = defineModel<boolean>({ required: true })
const preferences = defineModel<PetPreferences>('preferences', { required: true })
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ recall: [] }>()
const panel = ref<HTMLDialogElement>()
const seasons = ['春樱', '夏空', '秋枫', '冬雪']
const lights = ['日间', '夜间', '跟随系统']
const key = 'heat.bloom.v1'
const season = ref(1), light = ref(0)
const saved = ref(true)
try {
  const prefs = JSON.parse(localStorage.getItem(key) || '{}')
  if (seasons[prefs.season] && Number.isInteger(prefs.season)) season.value = prefs.season
  preferences.value = petPreferences(prefs)
  if (lights[prefs.light] && Number.isInteger(prefs.light)) light.value = prefs.light
  visible.value = prefs.visible !== false
} catch { saved.value = false }

const root = document.documentElement
watchEffect(() => {
  const prefs = { season: season.value, ...preferences.value, light: light.value, visible: visible.value }
  root.dataset.season = String(prefs.season)
  root.dataset.light = String(prefs.light)
  try { localStorage.setItem(key, JSON.stringify(prefs)); saved.value = true }
  catch { saved.value = false }
})
onUnmounted(() => {
  delete root.dataset.season
  delete root.dataset.light
})
</script>
<template>
  <button class="bloom-open" type="button" aria-label="外观设置" title="外观设置" aria-haspopup="dialog" @click="panel?.showModal(); open = true">
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M4 7h5m4 0h7M4 17h9m4 0h3"/><circle cx="11" cy="7" r="2.5"/><circle cx="15" cy="17" r="2.5"/></svg><span>外观设置</span>
  </button>
  <dialog ref="panel" class="bloom-panel" aria-labelledby="bloom-title" @close="open = false">
    <form method="dialog">
      <h2 id="bloom-title">Bloom 外观</h2>
      <label>显示小温<input v-model="visible" type="checkbox" /></label>
      <template v-if="visible">
        <label>小温大小<select v-model="preferences.petSize"><option v-for="(name,i) in petSizes" :key="name" :value="i">{{ name }}</option></select></label>
        <label>活跃程度<select v-model="preferences.pace"><option v-for="(name,i) in paces" :key="name" :value="i">{{ name }}</option></select></label>
        <label>自主漫游<select v-model="preferences.range" :disabled="!preferences.pace"><option v-for="(name,i) in ranges" :key="name" :value="i">{{ name }}</option></select></label>
        <label>对话气泡<input v-model="preferences.talk" type="checkbox" /></label>
        <label>快速甩动后滑行<input v-model="preferences.inertia" type="checkbox" /></label>
        <button class="recall" @click="emit('recall')">让小温回到初始位置</button>
      </template>
      <label>季节配色<select v-model="season"><option v-for="(name,i) in seasons" :key="name" :value="i">{{ name }}</option></select></label>
      <label>导航明暗<select v-model="light"><option v-for="(name,i) in lights" :key="name" :value="i">{{ name }}</option></select></label>
      <p>{{ saved ? '偏好仅保存在此浏览器。' : '浏览器未能保存偏好，本次仍可使用。' }}</p>
      <button class="bloom-open">完成</button>
    </form>
  </dialog>
</template>

<style scoped>
.bloom-panel { max-height:90dvh; overflow-y:auto; }
.bloom-panel .recall { margin-top:10px; padding:8px; font:inherit; border:1px solid var(--edge); background:var(--mist); color:var(--bloom); border-radius:10px; cursor:pointer; }
</style>
