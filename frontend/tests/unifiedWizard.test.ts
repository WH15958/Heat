import assert from 'node:assert/strict'
import { test } from 'node:test'
import { view, plain } from './helpers/sfc'
import * as multiFeed from '../src/experiment/multiFeed'
import * as batch from '../src/experiment/batch'
import * as timing from '../src/experiment/testAutomation'
import * as progress from '../src/experiment/guidedProgress'
import * as confirmations from '../src/composables/pendingConfirmation'
import { deferred } from './helpers/sfc'

function legacyDraft() {
  const axis = (start: number) => ({ mode: 'fixed', start, end: '', interval: '', list: '' })
  const field = (key: string, value: number) => ({ key, label: key, unit: '', value })
  return {
    version: 3, feedOrder: 'BA', feedAnchor: 'hold', feedMargin: 8,
    delayAxis: { mode: 'list', start: '', end: '', interval: '', list: '0, 2, 5:30' },
    microwaveMode: 'auto_power', experimentName: '旧时序', stage: 1,
    axes: [axis(30), axis(31), axis(2), axis(3), axis(80), axis(10), axis(0), axis(0)],
    fixed: [field('drainFlow', 15), field('productTime', 60), field('flow', 15), field('volume', 1), field('wait', 0), field('cycles', 1), field('cleanTime', 60)],
    priming: [field('prime_volume_a', 2), field('prime_volume_b', 2), field('prime_cycles', 2), field('prime_drain_flow', 15), field('prime_drain_seconds', 200), field('reactor_available_ml', 100), field('source_available_a_ml', 100), field('source_available_b_ml', 100), field('waste_available_ml', 1000)],
    repeats: 1, speedA: 100, speedB: 100, primeHeatMinutes: 0, turntableDripSeconds: 5,
    initialization: [{ direction: 'Z', initialization_code: 0 }, { direction: 'Y', initialization_code: 1 }],
    drainDirection: 'CCW', cleanDirection: 'CW',
  }
}

test('unified wizard keeps old sequential feed semantics during migration', () => {
  const store = new Map([[timing.testDraftKey, JSON.stringify(legacyDraft())]])
  const page = view('views/ExperimentWizardPage.vue', {
    '../experiment/multiFeed': multiFeed, '../experiment/batch': batch,
    '../experiment/testAutomation': timing, '../experiment/guidedProgress': progress,
    'vue-router': { useRoute: () => ({ query: { new: '1', mode: 'flex', timing: '1', draft: 'test' } }), useRouter: () => ({}) },
    axios: { get: async () => ({ data: { latest_seconds: 600 } }) },
  }, { localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  }, AbortController })
  try {
    const request = page.state.request()
    assert.equal(request.feed_order, 'BA')
    assert.equal(request.feed_anchor, 'hold')
    assert.deepEqual(request.delays_minutes, [0, 2, 5.5])
    assert.equal(request.feed_margin_seconds, 8)
    assert.deepEqual(plain(request.initialization_b), { direction: 'Y', initialization_code: 1 })
    assert.equal(store.has(timing.testDraftKey), false)
    assert.equal(store.has(multiFeed.multiDraftKey), true)
  } finally { page.dispose() }
})

function wizard(options: { mode?: 'guided' | 'flex'; query?: Record<string, string>; store?: Map<string, string>; axios?: any; messageBox?: any } = {}) {
  const route = { query: options.query || {} }
  const store = options.store || new Map<string, string>()
  const posts: any[][] = []
  const gets: any[][] = []
  const downloads: any[] = []
  const page = view('views/ExperimentWizardPage.vue', {
    '../experiment/multiFeed': multiFeed,
    '../experiment/batch': batch,
    '../experiment/testAutomation': timing,
    '../experiment/guidedProgress': { ...progress, downloadBatch: (content: any) => downloads.push(content) },
    '../composables/pendingConfirmation': confirmations,
    'vue-router': {
      useRoute: () => route,
      useRouter: () => ({
        push() {},
        replace: async (value: any) => { route.query = value.query },
      }),
    },
    'element-plus': { ElMessageBox: options.messageBox || { confirm: async () => {} } },
    axios: options.axios || {
      post: async (...args: any[]) => { posts.push(args); return { data: { batch_id: 'B', state: 'running', phase: 'priming' } } },
      get: async (...args: any[]) => { gets.push(args); return { data: { latest_seconds: 600 } } },
    },
  }, {
    AbortController,
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
    },
  }, { mode: options.mode || 'guided' })
  return { ...page, route, store, posts, gets, downloads }
}

function fillWizard(state: any) {
  state.name.value = '统一实验'
  state.lanes.filter((lane: any) => lane.selected).forEach((lane: any) => {
    lane.temps.start = 80
    lane.volumes.start = 1
    lane.speed = 100
    lane.prime = 2
    lane.available = 100
    lane.direction = 'Z'
    lane.code = 0
  })
  state.target.start = 80
  state.hold.start = 10
  state.modeValues.constant_rate.start = 5
  Object.assign(state.values, {
    repeats: 1,
    prime_cycles: 2,
    prime_heat_minutes: 0,
    prime_drain_flow: 15,
    prime_drain_seconds: 200,
    reactor_available_ml: 100,
    waste_available_ml: 1000,
    drain_flow: 15,
    product_drain_seconds: 60,
    clean_volume: 1,
    clean_flow: 15,
    clean_dwell: 1,
    clean_cycles: 1,
    clean_drain_seconds: 60,
    turntable_drip_seconds: 5,
  })
}

test('standard guided mode produces one canonical four-lane request', () => {
  const page = wizard({ mode: 'guided' })
  try {
    fillWizard(page.state)
    const request = page.state.request()
    assert.equal('feed_order' in request, false)
    assert.deepEqual(Object.keys(request.lanes), ['A', 'B'])
    assert.deepEqual(plain(request.lanes.A.initialization), { direction: 'Z', initialization_code: 0 })
    assert.deepEqual(plain(request.reaction_axes), [[80], [10], [5]])
  } finally { page.dispose() }
})

test('multi mode keeps delayed lane offsets in the unified request', () => {
  const page = wizard({ mode: 'flex' })
  try {
    fillWizard(page.state)
    page.state.lanes[1].phase = 'hold'
    page.state.lanes[1].times.start = 2
    const request = page.state.request()
    assert.equal(request.feed_order, 'multi')
    assert.deepEqual(request.lanes.B.hold_offsets_seconds, [120])
    assert.equal(request.lanes.A.hold_offsets_seconds, null)
  } finally { page.dispose() }
})

for (const feedAnchor of ['hold', 'before_heat']) {
  test(`reopening a migrated BA draft keeps the ${feedAnchor} delay and margin`, () => {
    const store = new Map([[timing.testDraftKey, JSON.stringify({ ...legacyDraft(), feedAnchor })]])
    const first = wizard({ mode: 'flex', query: { draft: 'test' }, store })
    const request = plain(first.state.request())
    first.dispose()
    const second = wizard({ mode: 'flex', query: { draft: 'multi' }, store })
    try {
      assert.equal(second.state.error.value, '')
      assert.equal(second.state.request().feed_order, 'BA')
      assert.deepEqual(plain(second.state.request()), request)
      second.state.feedMargin.value = 11
      assert.equal(second.state.request().feed_margin_seconds, 11)
    } finally { second.dispose() }
  })
}

for (const order of ['BA','AB_parallel','A','B'] as const) {
  test(`legacy ${order} history keeps both priming temperatures and correct preview timings`, async () => {
    const axes = [[30],[31],[order==='B'?0:2],[order==='A'?0:3],[80],[10]]
    const request = { axes, feed_order: order, feed_anchor: 'before_heat', delays_minutes: order==='BA'?[2]:[0],
      feed_margin_seconds: 7, microwave_mode: 'auto_power', drain_direction:'CW', hot_feed_confirmed:true }
    const draft = timing.testHistoryDraft(request, '旧实验')
    const store = new Map([[timing.testDraftKey, JSON.stringify(draft)]])
    const metadata = { guided_parameters: axes.flat(), feed_order: order, feed_anchor: request.feed_anchor,
      delay_seconds: request.delays_minutes[0]! * 60, sample_index: 1 }
    const p = wizard({ mode: 'flex', query: { draft: 'test' }, store, axios: {
      post: async () => ({ data: { total_groups:1, recipes:[{metadata}] } }),
    } })
    try {
      const s = p.state
      assert.equal(s.error.value, '')
      const data = plain(s.request())
      assert.deepEqual(data.axes, axes)
      assert.equal(data.feed_order, order)
      assert.equal(data.drain_direction, 'CW')
      assert.equal(data.hot_feed_confirmed, undefined)
      assert.deepEqual(data.delays_minutes, request.delays_minutes)
      await s.preview()
      assert.equal(s.error.value, '')
      assert.equal(s.reactionIndex.value, 4)
      assert.equal(s.prepared.value.length, 2)
      if (order==='BA') {
        assert.match(s.legacyFeedLabel(metadata,'A'), /B.*2 分/)
        assert.match(s.legacyFeedLabel({...metadata,feed_anchor:'hold'},'A'), /保温.*2 分/)
      } else if (order==='AB_parallel') assert.match(s.legacyFeedLabel(metadata,'A'), /同时/)
      else assert.match(s.legacyFeedLabel(metadata,order==='A'?'B':'A'), /不进料/)
    } finally { p.dispose() }
  })
}

test('legacy preview missing its timing information cannot be confirmed', async () => {
  const store = new Map([[timing.testDraftKey, JSON.stringify({ ...legacyDraft(), feedAnchor: 'before_heat' })]])
  const page = wizard({ mode:'flex', query:{draft:'test'}, store, axios:{
    post:async()=>({ data:{total_groups:1, recipes:[{metadata:{guided_parameters:[30,31,2,3,80,10]}}]} }),
  } })
  try {
    await page.state.preview()
    assert.equal(page.state.plan.value, null)
    assert.match(page.state.error.value, /时序/)
  } finally { page.dispose() }
})

test('an existing canonical draft is never overwritten by legacy conversion', () => {
  const old = { version: 3, feedOrder: 'BA', feedAnchor: 'hold', feedMargin: 8, delayAxis: { mode: 'list', start: '', end: '', interval: '', list: '0, 2' }, microwaveMode: 'auto_power', experimentName: '旧', stage: 1,
    axes: [{ mode: 'fixed', start: 30, end: '', interval: '', list: '' }, { mode: 'fixed', start: 31, end: '', interval: '', list: '' }, { mode: 'fixed', start: 2, end: '', interval: '', list: '' }, { mode: 'fixed', start: 3, end: '', interval: '', list: '' }, { mode: 'fixed', start: 80, end: '', interval: '', list: '' }, { mode: 'fixed', start: 10, end: '', interval: '', list: '' }], fixed: [], priming: [], repeats: 1, speedA: 100, speedB: 100, initialization: [{ direction: 'Z', initialization_code: 0 }, { direction: 'Y', initialization_code: 1 }] }
  const canonical = JSON.stringify({ name: '已有四路草稿', stage: 0, mode: 'constant_rate', lanes: Array.from({ length: 4 }, (_, i) => ({ key: String.fromCharCode(65 + i), selected: i < 2 })) })
  const store = new Map([[timing.testDraftKey, JSON.stringify(old)], [multiFeed.multiDraftKey, canonical]])
  const page = wizard({ mode: 'flex', query: { draft: 'test', timing: '1' }, store })
  try {
    assert.equal(store.get(multiFeed.multiDraftKey), canonical)
    assert.equal(store.has(timing.testDraftKey), true)
  } finally { page.dispose() }
})

test('version one and two timing drafts are padded before migration', () => {
  const source = legacyDraft()
  for (const version of [1, 2] as const) {
    const draft = { ...source, version, axes: source.axes.slice(0, version === 1 ? 6 : 7) }
    const migrated = multiFeed.legacyTestAutomationDraft(draft)
    assert.equal(migrated.mode, 'auto_power')
    assert.equal(migrated.lanes.length, 4)
    assert.equal(migrated.target.start, '80')
  }
})

test('unmount cancels a pending start confirmation without posting hardware work', async () => {
  const prompt = deferred()
  const page = wizard({ messageBox: { confirm: () => prompt.promise } })
  try {
    fillWizard(page.state)
    page.state.plan.value = { total_groups: 1, recipes: [], priming: {} }
    page.state.confirmed.value = true
    page.state.plumbingConfirmed.value = page.state.primingConfirmed.value = page.state.initializationConfirmed.value = page.state.bottlesConfirmed.value = true
    const start = page.state.start()
    page.unmount()
    prompt.resolve()
    await start
    assert.deepEqual(page.posts, [])
  } finally { page.dispose() }
})

test('flex start posts to the unified automation endpoint and preserves mode', async () => {
  const page = wizard({ mode: 'flex' })
  try {
    fillWizard(page.state)
    page.state.plan.value = { total_groups: 1, recipes: [], priming: {} }
    page.state.confirmed.value = true
    page.state.plumbingConfirmed.value = page.state.primingConfirmed.value = page.state.initializationConfirmed.value = page.state.bottlesConfirmed.value = true
    await page.state.start()
    const post = page.posts.find(([url]) => url === '/api/test-automation/start')
    assert.ok(post)
    assert.equal(post[1].feed_order, 'multi')
    assert.deepEqual(plain(page.route.query), { resume: '1', mode: 'flex', batch_id: 'B' })
  } finally { page.dispose() }
})

for (const action of ['pause', 'resume']) {
  test(`stop preempts a pending ${action} and cannot be submitted twice`, async () => {
    const slow = deferred(), stop = deferred(), posts: string[] = []
    const page = wizard({ query: { batch_id: 'B' }, axios: {
      post: (url: string) => { posts.push(url); return url.endsWith('/stop') ? stop.promise : slow.promise },
      get: async () => ({ data: { batch_id: 'B', state: 'stopped' } }),
    } })
    try {
      const s = page.state
      s.batch.value = { batch_id: 'B', state: action==='pause'?'running':'paused' }
      const first = s.control(action)
      assert.equal(s.busy.value, true)
      assert.equal(s.stopping.value, false)
      const pending = s.control('stop')
      assert.equal(s.stopping.value, true)
      void s.control('stop')
      stop.resolve({ data: { success: true } })
      await pending
      slow.resolve({ data: { success: true } })
      await first
      assert.deepEqual(posts, [`/api/guided/B/${action}`, '/api/guided/B/stop'])
      assert.equal(s.batch.value.state, 'stopped')
      assert.equal(s.stopping.value, false)
    } finally { page.dispose() }
  })
}

test('running batch controls retain the shared guided endpoint', async () => {
  const page = wizard({ mode: 'flex', query: { mode: 'flex', batch_id: 'B' }, axios: {
    post: async (...args: any[]) => { page.posts.push(args); return { data: { success: true } } },
    get: async (...args: any[]) => { page.gets.push(args); return { data: { batch_id: 'B', state: 'stopped' } } },
  } })
  try {
    page.state.batch.value = { batch_id: 'B', state: 'running' }
    await page.state.control('stop')
    assert.ok(page.posts.some(([url]) => url === '/api/guided/B/stop'))
  } finally { page.dispose() }
})

test('completed wizard exports the exact batch once, refuses missing logs and ignores late downloads', async () => {
  const batch = { batch_id: 'B', state: 'completed', phase: 'finishing', finalization: { status: 'completed' },
    priming: { status: 'completed', run_id: 'P' }, groups: [{ state: 'completed', run_id: 'G' }] }
  const runs = [{ run_id: 'P' }, { run_id: 'G', metadata: { batch_id: 'B' } }]
  const plan = { batch_id: 'B', request: {}, priming: {}, recipes: [{}] }
  const page = wizard({ query: { batch_id: 'B' }, axios: {
    get: async (url: string, options?: any) => {
      if (url === '/api/guided/B') return { data: batch }
      if (url === '/api/guided/B/plan') return { data: plan }
      if (url === '/api/experiments/history/runs') {
        assert.equal(options.params.batch_id, 'B')
        return { data: runs }
      }
      const run = runs.find(r => url === '/api/experiments/history/runs/' + r.run_id)
      if (!run) throw Error('缺少本组日志')
      return { data: run }
    },
  } })
  try {
    const s = page.state
    await s.refresh()
    await Promise.all([s.exportRecords(), s.exportRecords()])
    assert.equal(page.downloads.length, 1)
    assert.equal(page.downloads[0].batch_id, 'B')
    assert.deepEqual(page.downloads[0].runs, runs)
    const group = runs.pop()!
    await s.exportRecords()
    assert.match(s.exportError.value, /缺少本组日志/)
    runs.push(group)
    s.artNow.value = s.artReceived.value + 6001
    await s.exportRecords()
    s.artNow.value = s.artReceived.value
    const pending = s.exportRecords()
    page.unmount()
    await pending
    assert.equal(page.downloads.length, 1)
  } finally { page.dispose() }
})
