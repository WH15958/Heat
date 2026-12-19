import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { effectScope, nextTick, ref } from 'vue'
import { defaults, clips, petPreferences, type Action } from '../src/utils/xiaowen'
import { useXiaowen } from '../src/composables/useXiaowen'
import { clearPath, playground, restingPlace, stroll } from '../src/utils/xiaowenMotion'

function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const scope = effectScope(), paused = ref(false), reduced = ref(false)
  const preferences = ref({ ...defaults, pace: 3, range: 2 })
  const context = ref<any>('idle')
  const position = ref({ x: 200, y: 200 })
  const pet = scope.run(() => useXiaowen(preferences, reduced, paused, position, () => [], context))!
  t.after(() => scope.stop())
  function finish(action: Action) {
    for (const [cel, ms] of clips[action]) {
      assert.equal(pet.frame.value, cel)
      if (ms) t.mock.timers.tick(ms)
    }
  }
  return { ...pet, paused, reduced, preferences, position, context, finish }
}

test('a nap ends automatically but sleep survives pausing until explicitly woken', t => {
  const pet = setup(t)
  pet.play('nap'); pet.finish('nap'); assert.equal(pet.action.value, 'idle')
  pet.play('sleep'); pet.finish('sleep')
  pet.paused.value = true; pet.paused.value = false; t.mock.timers.tick(60000)
  assert.equal(pet.frame.value, 'sleep')
  pet.react(); pet.finish('wake'); assert.equal(pet.action.value, 'idle')
})

test('reduced motion cancels playback and holds one requested pose', t => {
  const pet = setup(t)
  pet.reduced.value = true; pet.play('jump')
  assert.equal(pet.frame.value, 'jump')
  t.mock.timers.tick(2000)
  pet.play('walk'); t.mock.timers.tick(2000)
  assert.equal(pet.frame.value, 'stride')
  assert.deepEqual(pet.position.value, { x: 200, y: 200 })
})

test('the movement planner keeps routes outside protected controls', () => {
  const area = playground(1200, 800, 168, 168, [{ left: 440, top: 300, right: 760, bottom: 430 }])
  const start = { x: 200, y: 200 }, end = { x: 1000, y: 600 }
  assert.equal(clearPath(start, end, area.obstacles), false)
  const path = stroll(start, start, area, false)
  assert.ok(path.length >= 1)
  assert.ok(path.every(p => clearPath(start, p, area.obstacles) || clearPath(start, path[0]!, area.obstacles)))
  assert.ok(path.every(p => p.x >= area.limits.left && p.x <= area.limits.right && p.y >= area.limits.top && p.y <= area.limits.bottom))
})

test('legacy appearance choices are discarded in favour of safe pet preferences', () => {
  assert.deepEqual(petPreferences({ outfit: 0, bannerDock: true, petSize: 2, pace: 3, range: 2 }), { ...defaults, petSize: 2, pace: 3, range: 2 })
  const area = playground(600, 500, 168, 168, [{ left: 0, top: 0, right: 600, bottom: 160 }])
  assert.ok(restingPlace({ x: 300, y: 80 }, area)!.y > 160)
})



test('work-state changes stay visual and announce completion without touching device APIs', async t => {
  const pet = setup(t)
  pet.context.value = 'running'
  await nextTick()
  assert.equal(pet.speech.value, '我陪你看着实验进度。')
  pet.context.value = 'complete'
  await nextTick()
  assert.equal(pet.action.value, 'celebrate')
  assert.equal(pet.frame.value, 'celebrate')
  pet.context.value = 'attention'
  await nextTick()
  assert.equal(pet.action.value, 'caution')
  assert.equal(pet.frame.value, 'caution')
})
