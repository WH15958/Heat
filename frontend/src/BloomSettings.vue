<script setup lang="ts">
import { ref, watchEffect, onUnmounted } from 'vue'

const visible = defineModel<boolean>({ required: true })
const bannerDock = defineModel<boolean>('bannerDock', { required: true })
const outfit = defineModel<number>('outfit', { required: true })
const panel = ref<HTMLDialogElement>()
const seasons = ['春樱', '夏空', '秋枫', '冬雪']
const outfits = ['实验服', '针织衫', '薄荷夏装', '小鲸鱼']
const lights = ['日间', '夜间', '跟随系统']
const key = 'heat.bloom.v1'
const season = ref(1), light = ref(0)
const saved = ref(true)
try {
  const prefs = JSON.parse(localStorage.getItem(key) || '{}')
  if (seasons[prefs.season] && Number.isInteger(prefs.season)) season.value = prefs.season
  if (outfits[prefs.outfit] && Number.isInteger(prefs.outfit)) outfit.value = prefs.outfit
  if (lights[prefs.light] && Number.isInteger(prefs.light)) light.value = prefs.light
  // The original default was saved even when the settings had never been opened.
  if (prefs.bannerDock === undefined && prefs.outfit === 0) outfit.value = 3
  bannerDock.value = prefs.bannerDock === true
  visible.value = prefs.visible !== false
} catch { saved.value = false }

const root = document.documentElement
watchEffect(() => {
  const prefs = { season: season.value, outfit: outfit.value, light: light.value, visible: visible.value, bannerDock: bannerDock.value }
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
  <button class="bloom-open" type="button" aria-label="外观设置" title="外观设置" aria-haspopup="dialog" @click="panel?.showModal()">
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M4 7h5m4 0h7M4 17h9m4 0h3"/><circle cx="11" cy="7" r="2.5"/><circle cx="15" cy="17" r="2.5"/></svg><span>外观设置</span>
  </button>
  <dialog ref="panel" class="bloom-panel" aria-labelledby="bloom-title">
    <form method="dialog">
      <h2 id="bloom-title">Bloom 外观</h2>
      <label>显示小温<input v-model="visible" type="checkbox" /></label>
      <label>小温造型<select v-model="outfit" :disabled="!visible"><option v-for="(name,i) in outfits" :key="name" :value="i">{{ name }}</option></select></label>
      <label class="dock-pref">停靠位置<select v-model="bannerDock" :disabled="!visible"><option :value="false">侧栏</option><option :value="true">页眉</option></select></label>
      <label>季节配色<select v-model="season"><option v-for="(name,i) in seasons" :key="name" :value="i">{{ name }}</option></select></label>
      <label>导航明暗<select v-model="light"><option v-for="(name,i) in lights" :key="name" :value="i">{{ name }}</option></select></label>
      <p>{{ saved ? '偏好仅保存在此浏览器。' : '浏览器未能保存偏好，本次仍可使用。' }}</p>
      <button class="bloom-open">完成</button>
    </form>
  </dialog>
</template>
