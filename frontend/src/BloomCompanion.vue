<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useXiaowen, type WorkState } from './composables/useXiaowen'
import { cels, choices, petSizes, ranges, stepMs, type Action, type Cel, type PetPreferences } from './utils/xiaowen'
import { clearPath, glide, inside, playground, restingPlace, stroll, type Bounds, type Point } from './utils/xiaowenMotion'
import rest from './assets/theme/xiaowen-rest.webp'
import poses from './assets/theme/xiaowen-poses.webp'
import gestures from './assets/theme/xiaowen-gestures.webp'
import playSheet from './assets/theme/xiaowen-play.webp'
import steps from './assets/theme/xiaowen-steps.webp'
import lab from './assets/theme/xiaowen-lab.png'

const props = defineProps<{ page: string; paused: boolean; recall: number }>()
const preferences = defineModel<PetPreferences>('preferences', { required: true })
const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
const reduced = ref(motion.matches)
const workState = ref<WorkState>('idle')
const hidden = ref(document.hidden)
const stage = ref<HTMLElement>()
const pet = ref<HTMLButtonElement>()
const panel = ref<HTMLElement>()
const menu = ref(false)
const drag = ref<Point>()
const viewport = ref({ w: innerWidth, h: innerHeight })
const unit = computed(() => Math.min([128, 168, 195][preferences.value.petSize] ?? 168, viewport.value.w, viewport.value.h))
const initial = () => ({ x: 104, y: innerHeight - 180 })
const position = ref(initial())
let home = initial()
const critical = ref<Bounds[]>([])
const controls = ref<Bounds[]>([])
const area = computed(() => playground(viewport.value.w, viewport.value.h, unit.value, unit.value, critical.value, unit.value * .39))
const walkingArea = computed(() => playground(viewport.value.w, viewport.value.h, unit.value, unit.value, [...critical.value, ...controls.value], unit.value * .39))
const crowded = ref(false)
const paused = computed(() => props.paused || menu.value || !!drag.value || hidden.value || crowded.value)
const { action, frame, speech, sleeping, left, play, react, say, reset } = useXiaowen(preferences, reduced, paused, position,
  manual => stroll(position.value, home, walkingArea.value, !manual && preferences.value.range === 1), workState)
const asleep = computed(() => sleeping.value || action.value === 'nap')
const cel = computed(() => drag.value && !sleeping.value ? 'lift' : frame.value)
const center = computed(() => inside(drag.value ?? position.value, area.value.limits))
const placement = computed(() => {
  const { w, h } = viewport.value
  const size = unit.value
  const width = menu.value ? Math.min(238, w) : size
  const height = menu.value ? Math.min(sleeping.value ? 156 : 322, h) : size
  let point = center.value
  if (menu.value) {
    const tray = playground(w, h, width, height, critical.value)
    point = restingPlace(point, tray) ?? inside(point, tray.limits)
  }
  return {
    transform: `translate3d(${point.x - width / 2}px, ${point.y - height / 2}px, 0)`,
    width: width + 'px', height: height + 'px', '--unit': size + 'px', '--step': stepMs + 'ms',
  }
})
const bubbleSide = computed(() => {
  if (!speech.value || drag.value) return ''
  const { x, y } = center.value
  const offset = unit.value / 2 + 28
  for (const sign of [-1, 1]) {
    const cy = y + sign * offset
    if (cy < 25 || cy > viewport.value.h - 25) continue
    if (!critical.value.some(r => r.left < x + 90 && r.right > x - 90 && r.top < cy + 25 && r.bottom > cy - 25)) return sign < 0 ? 'above' : 'below'
  }
  return ''
})
const sheets = { rest, poses, gestures, play: playSheet, steps, lab }
function artwork(name: Cel) {
  const [sheet, cell, pivot] = cels[name]
  return {
    backgroundImage: `url(${sheets[sheet]})`,
    backgroundPosition: `${cell % 3 * 50}% ${cell >= 3 ? 100 : 0}%`,
    transform: `translateX(${(256 - pivot) / 512 * 100}%)`,
  }
}

// Read only screen geometry. No device state, polling or transport subscriptions.
const protectedSelector = '.connection-actions, .el-alert, [role="alert"], .alarms, .read-alert, .warning, .el-button--danger, .bloom-tools, .mobile-menu, .preview-note'
function readWorkState(): WorkState {
  const guided = document.querySelector<HTMLElement>('.guided')?.dataset.bloom
  if (guided === 'warming') return 'warming'
  if (guided === 'running') return 'running'
  if (guided === 'complete') return 'complete'
  const monitor = document.querySelector<HTMLElement>('.dashboard')?.dataset.monitor
  if (monitor === 'disconnected' || monitor === 'stale') return 'offline'
  if (document.querySelector('.experiment-page .el-alert--error, .guided .el-alert--error, .alarms')) return 'attention'
  if (document.querySelector('.guided [data-state="paused"], .experiment-page [data-state="paused"]')) return 'paused'
  return 'idle'
}
function updateWorkState() {
  const next = readWorkState()
  if (next !== workState.value) workState.value = next
}
const controlSelector = 'button, input, textarea, select, [role="button"], a[href], .el-input, .el-select'
function boxes(selector: string) {
  const result: Bounds[] = []
  for (const item of document.querySelectorAll('.heat-shell :is(' + selector + ')')) {
    const r = item.getBoundingClientRect()
    if (r.width && r.height && r.left < innerWidth && r.right > 0 && r.top < innerHeight && r.bottom > 0) result.push(r)
  }
  return result
}
function settle(preferred: Point) {
  const safe = restingPlace(preferred, area.value)
  crowded.value = !safe
  if (safe) position.value = safe
}
let layoutFrame = 0
function layout() {
  layoutFrame = 0
  updateWorkState()
  critical.value = boxes(protectedSelector)
  controls.value = boxes(controlSelector)
  if (drag.value) return
  settle(position.value)
}
function scheduleLayout() {
  if (!layoutFrame && !hidden.value) layoutFrame = requestAnimationFrame(layout)
}
const observer = new MutationObserver(records => {
  updateWorkState()
  if (records.some(r => r.type === 'attributes' ? (r.target as Element).matches(protectedSelector) :
    [...r.addedNodes, ...r.removedNodes].some(n => n instanceof Element))) scheduleLayout()
})
// Re-check each stride against the current layout if a panel opened or scrolled.
watch(position, (to, from) => {
  if (action.value === 'walk' && !clearPath(from, to, walkingArea.value.obstacles)) {
    reset()
    position.value = restingPlace(from, walkingArea.value) ?? restingPlace(from, area.value) ?? from
  }
}, { flush: 'sync' })

let hold: ReturnType<typeof setTimeout> | undefined
let start: { x: number; y: number; id: number; cx: number; cy: number } | undefined
let last: { x: number; y: number; time: number } | undefined
let velocity = { x: 0, y: 0 }
let flight = 0
let suppressClick = false
function cancel() {
  cancelAnimationFrame(flight)
  clearTimeout(hold)
  start = last = undefined
  drag.value = undefined
}
function openMenu() {
  cancel()
  menu.value = true
  nextTick(() => panel.value?.focus({ preventScroll: true }))
}
function closeMenu() {
  menu.value = false
  nextTick(() => pet.value?.focus({ preventScroll: true }))
}
function choose(next: Action) {
  closeMenu()
  play(next)
}
function outside(event: Event) {
  if (menu.value && !stage.value?.contains(event.target as Node)) menu.value = false
}
function tap(event: MouseEvent) {
  if (suppressClick && event.detail) return
  react()
}
function press(event: PointerEvent) {
  if (event.button !== 0 || !event.isPrimary) return
  const box = stage.value!.getBoundingClientRect()
  if (drag.value) { settle(center.value); cancel() }
  suppressClick = false
  velocity = { x: 0, y: 0 }
  start = { x: event.clientX, y: event.clientY, id: event.pointerId, cx: box.x + box.width / 2, cy: box.y + box.height / 2 }
  last = { x: event.clientX, y: event.clientY, time: event.timeStamp }
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  if (event.pointerType !== 'mouse') hold = setTimeout(() => { suppressClick = true; openMenu() }, 520)
}
function move(event: PointerEvent) {
  if (!start || !last || start.id !== event.pointerId) return
  const x = event.clientX - start.x, y = event.clientY - start.y
  if (!drag.value && Math.hypot(x, y) < 8) return
  clearTimeout(hold)
  suppressClick = true
  const elapsed = Math.max(12, event.timeStamp - last.time)
  velocity = { x: (event.clientX - last.x) / elapsed, y: (event.clientY - last.y) / elapsed }
  last = { x: event.clientX, y: event.clientY, time: event.timeStamp }
  drag.value = { x: start.cx + x, y: start.cy + y }
}
function land() {
  settle(center.value)
  home = position.value
  cancel()
  if (!sleeping.value) play('land')
}
function release(event: PointerEvent) {
  if (!start || start.id !== event.pointerId) return
  start = undefined
  clearTimeout(hold)
  if (!drag.value) return
  const speed = Math.hypot(velocity.x, velocity.y)
  if (!preferences.value.inertia || reduced.value || sleeping.value || !last || event.timeStamp - last.time > 70 || speed < 1.1) return land()
  const scale = Math.min(1, 2.2 / speed)
  velocity = { x: velocity.x * scale, y: velocity.y * scale }
  let previous = performance.now()
  function advance(time: number) {
    const next = glide(center.value, velocity, Math.max(1, Math.min(32, time - previous)), walkingArea.value)
    previous = time
    drag.value = next.point
    velocity = next.velocity
    if (Math.hypot(velocity.x, velocity.y) < .075) return land()
    flight = requestAnimationFrame(advance)
  }
  flight = requestAnimationFrame(advance)
}
function resize() {
  cancel()
  viewport.value = { w: innerWidth, h: innerHeight }
  menu.value = false
  reset()
  layout()
  home = position.value
}
function visibility() {
  hidden.value = document.hidden
  if (hidden.value) { cancel(); menu.value = false }
  else scheduleLayout()
}
function motionChange() { reduced.value = motion.matches; cancel() }
function recall() {
  cancel()
  menu.value = false
  reset()
  settle(initial())
  home = position.value
}
watch(() => props.recall, recall)
watch(() => preferences.value.petSize, resize)
watch(() => preferences.value.range, () => { home = position.value })
watch(() => props.paused, value => { if (value) { cancel(); menu.value = false } })
watch(() => props.page, () => {
  cancel()
  menu.value = false
  reset()
  scheduleLayout()
  if (!sleeping.value && !reduced.value && !hidden.value && preferences.value.pace) {
    say(props.page === '/control' ? '我陪你看设备。' : props.page === '/history' ? '来翻翻实验记录吧！' :
      props.page.startsWith('/experiment') ? '笔记准备好啦！' : '你好呀，我是小温！')
  }
}, { immediate: true })
onMounted(() => {
  const shell = document.querySelector('.heat-shell')
  if (shell) observer.observe(shell, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'data-bloom', 'data-monitor', 'data-state'] })
  layout()
  updateWorkState()
})
window.addEventListener('resize', resize)
motion.addEventListener('change', motionChange)
document.addEventListener('visibilitychange', visibility)
document.addEventListener('scroll', scheduleLayout, true)
document.addEventListener('pointerdown', outside, true)
document.addEventListener('focusin', outside)
onUnmounted(() => {
  observer.disconnect()
  cancelAnimationFrame(layoutFrame)
  cancelAnimationFrame(flight)
  clearTimeout(hold)
  window.removeEventListener('resize', resize)
  motion.removeEventListener('change', motionChange)
  document.removeEventListener('visibilitychange', visibility)
  document.removeEventListener('scroll', scheduleLayout, true)
  document.removeEventListener('pointerdown', outside, true)
  document.removeEventListener('focusin', outside)
})
</script>

<template>
  <Teleport to="body">
    <div v-show="!crowded" ref="stage" class="companion" :style="placement"
      :data-pose="action" :data-cel="cel" :data-size="preferences.petSize" @keydown.esc.stop="closeMenu">
      <img v-for="sheet in sheets" :key="sheet" :src="sheet" alt="" hidden />
      <div v-show="!menu" class="playground" :class="{ pulling: drag }">
        <span v-if="bubbleSide" class="speech" :class="bubbleSide">{{ speech }}</span>
        <button ref="pet" type="button" class="pet" :aria-label="asleep ? '叫醒小温' : '和小温打招呼'" aria-haspopup="dialog" :aria-expanded="menu"
          title="点击互动，拖动换位置，右键或长按打开菜单" aria-keyshortcuts="Shift+F10"
          @pointerdown="press" @pointermove="move" @pointerup="release" @pointercancel="cancel" @lostpointercapture="start && cancel()"
          @click="tap" @contextmenu.prevent="openMenu" @keydown.shift.f10.prevent="openMenu" @keydown.context-menu.prevent="openMenu">
          <span class="motion" :class="{ backwards: left && ['step', 'pass', 'heel'].includes(cel) }" aria-hidden="true">
            <span class="cel" :style="artwork(cel)"></span>
          </span>
        </button>
      </div>
      <section v-if="menu" ref="panel" tabindex="-1" class="pet-panel" role="dialog" aria-label="小温互动" @contextmenu.prevent>
        <div class="panel-title"><strong>小温</strong><span>{{ sleeping ? '睡梦中' : '想做点什么？' }}</span><button type="button" aria-label="收起小温菜单" @click="closeMenu">×</button></div>
        <div class="actions">
          <button v-if="sleeping" class="wake" type="button" @click="choose('wake')"><span class="cel" :style="artwork('rub')"></span>叫醒小温</button>
          <template v-else>
            <button v-for="([label, icon], name) in choices" :key="name" type="button" @click="choose(name)">
              <span class="cel" :style="artwork(icon)" aria-hidden="true"></span>{{ label }}
            </button>
          </template>
        </div>
        <div class="pet-options">
          <select v-model="preferences.petSize" aria-label="调整小温大小"><option v-for="(name,i) in petSizes" :key="name" :value="i">{{ name }}</option></select>
          <select v-model="preferences.range" aria-label="自主漫游" :disabled="!preferences.pace"><option v-for="(name,i) in ranges" :key="name" :value="i">{{ name }}{{ i ? '漫游' : '活动' }}</option></select>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.companion { position:fixed; left:0; top:0; z-index:95; pointer-events:none; }
.playground { position:absolute; inset:0; }
.pet, .pet-panel { pointer-events:auto; }
.speech {
  position:absolute; left:50%; transform:translateX(-50%); bottom:calc(100% + 6px);
  width:max-content; max-width:100%; padding:7px 10px; border:1px solid var(--edge); border-radius:14px;
  background:white; color:#385372; font-size:13px; line-height:1.45; text-align:center;
  box-shadow:0 3px 10px #24527b12; pointer-events:none;
}
.speech::after { content:''; position:absolute; left:calc(50% - 5px); bottom:-5px; width:8px; height:8px; background:white; border:solid var(--edge); border-width:0 1px 1px 0; transform:rotate(45deg); }
.below { top:calc(100% + 6px); bottom:auto; }
.below::after { top:-5px; transform:rotate(225deg); }
.pet {
  position:absolute; left:14%; bottom:0; width:72%; height:var(--unit); padding:0; border:none;
  background:none; border-radius:35%; cursor:grab; touch-action:none; user-select:none; -webkit-touch-callout:none;
}
.pet::before { content:''; position:absolute; bottom:-1%; left:8%; width:84%; height:8%; border-radius:50%; background:radial-gradient(ellipse,#4778b44a,transparent 70%); }
.motion { position:absolute; inset:0 auto 0 50%; margin-left:calc(var(--unit) / -2); width:var(--unit); pointer-events:none; transform-origin:50% 94%; }
.cel { display:block; width:100%; height:100%; background-size:300% 200%; background-repeat:no-repeat; }
.backwards { scale:-1 1; }
.pulling .pet { cursor:grabbing; }
.pet-panel {
  position:absolute; inset:0; padding:10px; overflow:auto; scrollbar-width:thin;
  border:1px solid var(--edge); border-radius:18px; color:#274664; background:linear-gradient(160deg,white,var(--mist));
  font-size:13px; overscroll-behavior:contain; outline:none; box-shadow:0 8px 32px #23497525, 0 2px 5px #2349750a;
}
.pet-panel button { border:none; padding:0; background:none; font:inherit; color:inherit; cursor:pointer; border-radius:11px; }
.pet-panel button:is(:hover,:focus-visible) { background:var(--wash); color:var(--bloom); }
.panel-title { display:flex; align-items:center; gap:8px; padding:0 0 6px 6px; color:var(--bloom); }
.panel-title strong { font-size:16px; }
.panel-title span { font-size:12px; color:#56738f; }
.panel-title button { margin-left:auto; width:28px; height:28px; font-size:20px; }
.actions { display:grid; grid-template-columns:repeat(4,1fr); gap:4px; }
.actions button { display:flex; flex-direction:column; justify-content:center; align-items:center; height:71px; gap:3px; }
.actions .cel { width:44px; height:44px; }
.actions .wake { grid-column:1/-1; height:50px; flex-direction:row; }
.pet-options { display:grid; grid-template-columns:1fr 1.25fr; margin-top:8px; padding-top:8px; border-top:1px solid var(--edge); gap:8px; }
.pet-options select { min-width:0; font:inherit; color:var(--bloom); border-radius:9px; border:1px solid var(--edge); background:white; padding:6px; cursor:pointer; }
.pet-options select:disabled { opacity:.6; cursor:default; }
@media (prefers-reduced-motion:no-preference) {
  [data-pose="walk"] { transition:transform var(--step) linear; }
  .speech { animation:appear .2s ease-out; transform-origin:bottom center; }
  @keyframes appear { from { opacity:0; transform:translateX(-50%) scale(.88); } }
  .motion { animation:breathe 4.2s ease-in-out infinite; }
  [data-pose="walk"] .motion { animation:trot calc(2 * var(--step)) ease-in-out infinite; }
  [data-pose="wave"] .motion { animation:hello .42s ease-in-out 3; }
  [data-pose="kick"] .motion { animation:rock 1.1s ease-in-out 2; }
  [data-pose="pat"] .motion, [data-pose="shy"] .motion { animation:nuzzle 1.8s ease-in-out; }
  [data-cel="hug"] .motion { animation:nuzzle 1.6s ease-in-out; }
  [data-cel="turn"] .motion, [data-cel="stroke"] .motion, [data-cel="sip"] .motion { animation:nod .6s ease-in-out; }
  [data-cel="sleep"] .motion { animation:slumber 3.4s ease-in-out infinite; }
  [data-pose="jump"] .motion { animation:hop .94s ease-in-out; }
  [data-pose="land"] .motion { animation:land .65s ease-out; }
  .pulling .motion { animation:dangle 1.25s ease-in-out infinite; transform-origin:50% 12%; }
  .pulling .pet::before { opacity:0; }
  @keyframes breathe { 50% { transform:scale(1.008,.983) translateY(-.8%); } }
  @keyframes slumber { 50% { transform:scale(1.012,.97) rotate(-1.3deg); } }
  @keyframes hello { 50% { transform:translateY(-3.5%) rotate(-4deg); } }
  @keyframes rock { 25% { transform:rotate(3deg); } 75% { transform:rotate(-3deg); } }
  @keyframes trot { 50% { transform:translateY(-3%) rotate(2deg); } }
  @keyframes nuzzle { 25%,65% { transform:scale(1.025,.96) rotate(-4deg); } 45% { transform:rotate(-1deg); } }
  @keyframes nod { 50% { transform:rotate(-2deg) scaleY(.98); } }
  @keyframes hop { 20%,72% { transform:scale(1.07,.88); } 44% { transform:translateY(-6%) scale(.97,1.025); } 87% { transform:scale(.98,1.02); } }
  @keyframes land { 0% { transform:translateY(-6%); } 34% { transform:scale(1.1,.85); } 63% { transform:scale(.96,1.035); } 82% { transform:scale(1.02,.98); } }
  @keyframes dangle { 0%,100% { transform:rotate(-5deg); } 50% { transform:rotate(5deg); } }
}
</style>
