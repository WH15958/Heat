import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'
import { clips, lines, nextRoutine, reactions, steps, type Action, type Beat, type Cel, type PetPreferences } from '../utils/xiaowen'
import { distance, type Point } from '../utils/xiaowenMotion'

export type WorkState = 'idle' | 'warming' | 'running' | 'paused' | 'complete' | 'offline' | 'attention'

export function useXiaowen(preferences: Ref<PetPreferences>, reduced: Ref<boolean>, paused: Ref<boolean>,
  position: Ref<Point>, route: (manual: boolean) => Point[], context: Ref<WorkState>) {
  const action = ref<Action | 'idle'>('idle')
  const frame = ref<Cel>('sit')
  const sleeping = computed(() => action.value === 'sleep')
  const speech = ref('')
  const left = ref(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  let bubble: ReturnType<typeof setTimeout> | undefined
  let previous: Action | undefined
  let blinks = 1, taps = 0, stationary = 0
  let lastContext: WorkState = context.value

  function say(text = '') {
    clearTimeout(bubble)
    speech.value = preferences.value.talk ? text : ''
    if (speech.value) bubble = setTimeout(() => { speech.value = '' }, 2350)
  }
  const contextLines: Partial<Record<WorkState, string>> = {
    warming: '前面在升温，我先陪你等等。', running: '我陪你看着实验进度。',
    paused: '实验暂停了，先休息一下。', complete: '完成得很漂亮！',
    offline: '页面还没有稳定数据，我先不打扰。', attention: '我看到页面有提醒，请以页面告警为准。',
  }
  function announceContext(next: WorkState) {
    if (!preferences.value.talk || next === 'idle' || next === lastContext) return
    lastContext = next
    if (next === 'complete') return perform('celebrate', false)
    if (next === 'attention') return perform('caution', false)
    say(contextLines[next] || '')
  }
  function idle() {
    clearTimeout(timer)
    action.value = 'idle'
    frame.value = 'sit'
    const { pace, range } = preferences.value
    if (paused.value || reduced.value || !pace) return
    const interval = pace === 1 ? 6200 : pace === 2 ? 3100 : 1800
    timer = setTimeout(() => {
      if (blinks-- > 0) return perform('blink', false)
      blinks = pace === 3 ? 1 : 1 + Math.floor(Math.random() * 2)
      const routine = nextRoutine(previous)
      previous = routine[0]
      // A walk has its own cadence: don't let a long run of random choices
      // strand her in one spot. The destination is followed by a short activity.
      if (range && (stationary >= 2 || Math.random() < (pace === 3 ? .65 : .42))) {
        stationary = 0
        perform('walk', false, routine)
      } else {
        stationary++
        perform(routine[0]!, false, pace === 1 ? [] : routine.slice(1))
      }
    }, interval * (.8 + Math.random() * .5))
  }

  function perform(next: Action, manual: boolean, remaining: readonly Action[] = []) {
    clearTimeout(timer)
    if (paused.value) return
    action.value = next
    if (manual || (next !== 'blink' && Math.random() < .32)) say(lines[next])
    if (reduced.value) {
      const stills: Partial<Record<Action, Cel>> = { jump: 'jump', wave: 'wave', walk: 'stride', pat: 'pat', shy: 'shy', hug: 'hug', sleep: 'sleep', nap: 'sleep', wake: 'smile', land: 'sit' }
      frame.value = stills[next] ?? clips[next][0][0]
      if (next !== 'sleep') timer = setTimeout(idle, 2300)
      return
    }
    const beats: Beat[] = [...clips[next]]
    const footprints: Point[] = []
    if (next === 'walk') {
      let from = position.value
      for (const to of route(manual)) {
        const count = Math.max(2, 2 * Math.round(distance(from, to) / 39))
        for (let i = 1; i <= count; i++) {
          footprints.push({ x: from.x + (to.x - from.x) * i / count, y: from.y + (to.y - from.y) * i / count })
        }
        from = to
      }
      if (!footprints.length) {
        if (manual) say('这里有点挤，换个地方吧。')
        else say()
      }
      beats.splice(1, 0, ...footprints.map((_, i) => steps[i % steps.length]!))
    }
    function show(index: number) {
      const beat = beats[index]
      if (!beat) {
        const after = remaining[0]
        if (!after) return idle()
        frame.value = 'sit'
        timer = setTimeout(() => perform(after, false, remaining.slice(1)), 540 + Math.random() * 520)
        return
      }
      const [cel, duration] = beat
      frame.value = cel
      const step = footprints[index - 1]
      if (step) {
        if (step.x !== position.value.x) left.value = step.x < position.value.x
        position.value = step
      }
      if (duration) timer = setTimeout(() => show(index + 1), duration)
    }
    show(0)
  }
  function play(next: Action) { perform(next, true) }
  function react() {
    if (sleeping.value || action.value === 'nap') return play('wake')
    play(reactions[taps++ % reactions.length]!)
  }
  function reset() {
    say()
    if (sleeping.value) {
      clearTimeout(timer)
      frame.value = 'sleep'
    } else idle()
  }
  watch([paused, reduced, () => preferences.value.pace, () => preferences.value.range], reset, { immediate: true, flush: 'sync' })
  watch(() => preferences.value.talk, () => say())
  watch(context, next => announceContext(next))
  onScopeDispose(() => { clearTimeout(timer); clearTimeout(bubble) })
  return { action, frame, speech, sleeping, left, play, react, say, reset, announceContext }
}
