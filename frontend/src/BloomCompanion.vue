<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'

const props = defineProps<{ outfit: number; page: string }>()
const bannerDock = defineModel<boolean>('bannerDock', { required: true })
const narrow = window.matchMedia('(max-width: 767px)')
const compact = ref(narrow.matches)
const inBanner = computed(() => compact.value || bannerDock.value)
const whale = computed(() => props.outfit === 3)
const pose = ref<'idle' | 'wave' | 'sleep'>('idle')
const tips = ['今天也一起记录吧！', '摸摸头，收到啦！', '伸个懒腰，休息一下吧。']
const greeting = computed(() => {
  if (props.page === '/control') return '我在这里陪你看设备。'
  if (props.page === '/history') return '来翻翻实验记录吧！'
  if (props.page.startsWith('/experiment')) return '今天的笔记准备好啦！'
  return whale.value ? '你好呀，我是小温！' : '小温来报到啦！'
})
const line = ref('')
let index = 0
let reaction: ReturnType<typeof setTimeout> | undefined
function greet(event: MouseEvent) {
  if (dragged && event.detail) return
  clearTimeout(reaction)
  pose.value = pose.value === 'sleep' ? 'wave' : index % 3 === 2 ? 'sleep' : 'wave'
  line.value = tips[index++ % tips.length]!
  reaction = setTimeout(reset, 3400)
}
function reset() {
  clearTimeout(reaction)
  line.value = ''
  pose.value = 'idle'
}
watch(() => props.page, reset)

// A drag can only move between the two reserved slots. Never float over instruments.
const pulling = ref(false)
let dragged = false
let start: { x: number; y: number; id: number } | undefined
function press(event: PointerEvent) {
  dragged = false
  if (compact.value || event.button !== 0 || !event.isPrimary) return
  start = { x: event.clientX, y: event.clientY, id: event.pointerId }
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
}
function move(event: PointerEvent) {
  if (!start || start.id !== event.pointerId) return
  if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) dragged = pulling.value = true
}
function release(event: PointerEvent) {
  if (event.pointerId !== start?.id) return
  if (pulling.value && (bannerDock.value ? event.clientX < start.x - 36 : event.clientX > start.x + 36)) {
    bannerDock.value = !bannerDock.value
  }
  cancel()
}
function cancel() {
  start = undefined
  pulling.value = false
}
function resize() { cancel(); compact.value = narrow.matches }
narrow.addEventListener('change', resize)
onUnmounted(() => { clearTimeout(reaction); narrow.removeEventListener('change', resize) })
</script>

<template>
  <Teleport defer to="#rail-dock" :disabled="inBanner">
    <div class="companion" :class="{ 'in-banner': inBanner, pulling }" :data-pose="pose">
      <span class="speech" aria-live="polite">{{ pulling ? (bannerDock ? '向左拖回侧栏' : '向右拖到页眉') : line || greeting }}</span>
      <button type="button" class="pet" aria-label="和小温打招呼" :title="compact ? '点击和小温打招呼' : '点一下打招呼，左右拖动换位置'"
        @pointerdown="press" @pointermove="move" @pointerup="release" @pointercancel="cancel" @lostpointercapture="cancel"
        @click="greet">
        <span class="sprite" :class="{ whale }" :style="{ '--outfit': `${outfit * 50}%` }"></span>
      </button>
    </div>
  </Teleport>
</template>

<style scoped>
.companion { display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 22px 0 12px; }
.companion:not(.in-banner) { height: 100%; justify-content: flex-end; }
.companion:not(.in-banner) .pet { min-height: 0; max-height: 100cqw; }
.speech { position: relative; max-width: 100%; border-radius: 14px; background: white; color: #385372; border: 1px solid var(--edge); font-size: 13px; line-height: 1.5; padding: 9px 13px; box-shadow: 0 4px 14px #24527b09; text-align: center; }
.speech::after { content: ''; position: absolute; left: calc(50% - 5px); bottom: -6px; width: 10px; height: 10px; background: white; border: solid var(--edge); border-width: 0 1px 1px 0; transform: rotate(45deg); }
.pet { position: relative; display: grid; place-items: center; padding: 0; border: none; background: none; border-radius: 30%; width: 100%; height: clamp(132px, 21vh, 192px); cursor: grab; touch-action: none; user-select: none; }
.pet::before { content: ''; position: absolute; bottom: 0; width: 68%; height: 9%; border-radius: 50%; background: radial-gradient(ellipse, #688ada59, transparent 70%); }
.sprite { height: 100%; max-width: 100%; aspect-ratio: 1; background: white url('./assets/theme/xiaowen-chibi.png') 0 var(--outfit) / 300% 300%; border-radius: 35%; mix-blend-mode: var(--pet-blend, multiply); pointer-events: none; }
.sprite.whale { background: url('./assets/theme/xiaowen-whale.png') 0 0 / 200% 200%; border-radius: 0; mix-blend-mode: normal; filter: drop-shadow(0 4px 4px #36569b18); }
[data-pose="wave"] .sprite { background-position-x: 50%; }
[data-pose="sleep"] .sprite { background-position-x: 100%; }
[data-pose="wave"] .whale { background-position: 0 100%; }
[data-pose="sleep"] .whale { background-position: 100% 100%; }
@container rail-dock (max-height: 245px) {
  .companion { padding: 6px 0 10px; gap: 8px; }
  .speech { padding: 6px 10px; font-size: 12px; }
}
@container rail-dock (max-height: 145px) or (max-width: 100px) {
  .companion { padding: 4px 0 8px; }
  .speech { display: none; }
}
.pulling .pet { cursor: grabbing; }
.in-banner { position: absolute; left: 42%; transform: translateX(-50%); flex-direction: row; gap: 0; padding: 0; bottom: 5%; height: 90%; }
.in-banner .pet { height: 100%; width: auto; aspect-ratio: 1; }
.in-banner .speech { width: 148px; font-size: 12px; padding: 6px 10px; }
.in-banner .speech::after { left: auto; right: -6px; bottom: calc(50% - 5px); transform: rotate(-45deg); }
@media (prefers-reduced-motion: no-preference) {
  [data-pose="idle"] .sprite { animation: breathe 4.6s ease-in-out infinite, blink 6.8s steps(1) infinite; --blink: 50%; }
  [data-pose="idle"] .whale { --blink: 100%; }
  [data-pose="wave"] .sprite { animation: hop .42s ease-out; }
  .pulling .sprite { animation: none; transform: rotate(8deg) translateY(-5px); }
  @keyframes breathe { 50% { transform: translateY(-3px); } }
  @keyframes blink { 0%, 76%, 82%, 100% { background-position-x: 0%; } 73%, 80% { background-position-x: var(--blink); } }
  @keyframes hop { 45% { transform: translateY(-6px) rotate(-5deg); } }
}
@media (max-width: 1199px), (max-height: 680px) {
  .in-banner { left: 48%; }
  .in-banner .speech { display: none; }
  .in-banner:not([data-pose="idle"]) .speech { display: block; position: absolute; left: 92%; max-width: none; }
  .in-banner .speech::after { display: none; }
}
@media (max-width: 767px) {
  .pet { touch-action: manipulation; cursor: pointer; }
  .in-banner { left: auto; right: 3%; transform: none; height: 83%; }
  .in-banner:not([data-pose="idle"]) .speech { left: 0; bottom: 0; width: 100%; padding: 3px; z-index: 1; pointer-events: none; }
}
@media (max-width: 370px) {
  .in-banner { right: 0; height: 70%; }
}
</style>
