import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deferred, view, vue } from './helpers/sfc'
import * as multi from '../src/experiment/multiFeed'
import * as timing from '../src/experiment/testAutomation'
import * as batch from '../src/experiment/batch'
import * as history from '../src/experiment/guidedHistory'
import * as progress from '../src/experiment/guidedProgress'

const guidedImports = {
  '../experiment/multiFeed': multi, '../experiment/testAutomation': timing,
  '../experiment/batch': batch, '../experiment/guidedHistory': history, '../experiment/guidedProgress': progress,
}
function runningPage() {
  const route = vue.reactive({ query: { batch_id: 'A' } })
  const prompt = deferred(), reads: ReturnType<typeof deferred>[] = [], posts: string[] = []
  const page = view('views/ExperimentWizardPage.vue', {
    ...guidedImports, 'vue-router': { useRoute: () => route, useRouter: () => ({}) },
    'element-plus': { ElMessageBox: { confirm: () => prompt.promise } },
    axios: { get: () => { const d = deferred(); reads.push(d); return d.promise },
      post: async (url: string) => { posts.push(url); return { data: { success: false } } } },
  }, { AbortController })
  page.state.batch.value = { batch_id: 'A', state: 'failed', recovery_required: true }
  return { ...page, route, prompt, reads, posts }
}

for (const action of ['switch', 'unmount', 'no-longer-locked', 'stop']) {
  test(`pending batch recovery confirmation is revoked on ${action}`, async () => {
    const p = runningPage(), s = p.state
    const task = s.control('acknowledge-interrupted')
    if (action === 'switch') p.route.query.batch_id = 'B'
    if (action === 'unmount') p.unmount()
    if (action === 'no-longer-locked') s.batch.value.recovery_required = false
    if (action === 'stop') void s.control('stop')
    p.prompt.resolve()
    await new Promise(resolve => setImmediate(resolve))
    for (const d of p.reads) d.resolve({ data: { batch_id: 'A', state: 'failed' } })
    await task
    assert.deepEqual(p.posts, action === 'stop' ? ['/api/guided/A/stop'] : [])
    p.dispose()
  })
}

test('older progress cannot replace a newer batch or clear a failed stop warning', async () => {
  const p = runningPage(), s = p.state
  try {
    const old = s.refresh()
    const stop = s.control('stop')
    await new Promise(resolve => setImmediate(resolve))
    p.reads[1]!.resolve({ data: { batch_id: 'A', state: 'failed', recovery_required: true } })
    await stop
    p.reads[0]!.resolve({ data: { batch_id: 'A', state: 'running' } })
    await old
    assert.equal(s.batch.value.state, 'failed')
    assert.match(s.stopError.value, /停止.*未确认/)
    p.route.query.batch_id = 'B'
    await vue.nextTick()
    assert.equal(s.batch.value, null)
    p.reads.at(-1)!.resolve({ data: { batch_id: 'B', state: 'running' } })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(s.batch.value.batch_id, 'B')
  } finally { p.unmount() }
})

for (const source of ['guided', 'test-automation']) {
  test(`unified entry ignores old ${source} responses and reports unavailable drafts`, async () => {
    const old = deferred()
    let first = true
    const route = vue.reactive({ query: {} as Record<string, string> })
    const p = view('views/GuidedEntryPage.vue', { ...guidedImports,
      'vue-router': { useRoute: () => route, useRouter: () => ({ push() {} }) },
      axios: { get: async (url: string) => {
        if (url.endsWith('/batches')) return { data: [] }
        if (url !== `/api/${source}/current`) return { data: { state: 'idle' } }
        if (first) { first = false; return old.promise }
        return { data: { state: 'running' } }
      } },
    }, { localStorage: { getItem() { throw Error('unavailable') } } })
    try {
      const task = p.state.load()
      await p.state.load()
      old.resolve({ data: { state: 'idle' } }); await task
      assert.equal(p.state.attention.value, true)
      assert.match(p.state.draftError.value, /草稿/)
      route.query.new = '1'
      assert.doesNotThrow(() => p.state.legacySetup.value)
    } finally { p.dispose() }
  })
}

function historyPage() {
  const reads = new Map<string, ReturnType<typeof deferred>>(), deleted: string[] = [], prompt = deferred()
  const p = view('views/HistoryPage.vue', {
    '../lib/echarts': {}, '../experiment/guidedProgress': progress,
    'element-plus': { ElMessageBox: { confirm: () => prompt.promise }, ElMessage: { error() {}, success() {} } },
    axios: { get: (url: string) => { const d = deferred(); reads.set(url.split('/').at(-1)!, d); return d.promise },
      delete: async (url: string) => { deleted.push(url) } },
  })
  return { ...p, reads, deleted, prompt }
}

test('history only shows the latest requested run and never opens a stale detail on unmount', async () => {
  const p = historyPage(), s = p.state
  const a = s.showDetail({ run_id: 'A' }), b = s.showDetail({ run_id: 'B' })
  p.reads.get('B')!.resolve({ data: { run_id: 'B' } }); await b
  p.reads.get('A')!.resolve({ data: { run_id: 'A' } }); await a
  assert.equal(s.detailData.value.run_id, 'B')
  const c = s.showDetail({ run_id: 'C' }); p.unmount()
  p.reads.get('C')!.resolve({ data: { run_id: 'C' } }); await c
  assert.equal(s.detailVisible.value, false)
})

test('changed detail invalidates a delete confirmation instead of deleting a different run', async () => {
  const p = historyPage(), s = p.state
  s.detailData.value = { run_id: 'A' }; s.detailVisible.value = true
  const task = s.deleteFromDetail()
  s.detailData.value = { run_id: 'B' }; p.prompt.resolve(); await task
  assert.deepEqual(p.deleted, [])
  p.dispose()
})

function campaignPage() {
  const sent: any[] = []
  const page = view('views/CampaignPage.vue', { '../api/campaigns': { campaignsApi: {
    createCharacterization: async (_id: string, payload: any) => sent.push(payload),
    listTrials: async () => ({ data: [] }), listCharacterizations: async () => ({ data: [] }),
  } } })
  return { ...page, sent }
}

test('Campaign change resets all trial and characterization inputs', async () => {
  const p = campaignPage(), s = p.state
  await s.selectCampaign({ campaign_id: 'A' })
  Object.assign(s.charForm, { trial_id: 't', sample_id: 'sample-A', raw_file_path: 'A.txt', characterization_type: 'XRD' })
  s.objectiveValue.value = 12; s.extraMetricsText.value = '{}'; s.manualParametersText.value = '[{}]'
  await s.selectCampaign({ campaign_id: 'B' })
  assert.equal(s.charForm.trial_id + s.charForm.sample_id + s.charForm.raw_file_path + s.extraMetricsText.value + s.manualParametersText.value, '')
  assert.equal(s.charForm.characterization_type, 'PL')
  assert.equal(s.objectiveValue.value, undefined)
  p.dispose()
})

test('characterizations reject extra arrays, null, primitives, objective overrides and blank types but accept zero', async () => {
  const p = campaignPage(), s = p.state
  await s.selectCampaign({ campaign_id: 'A', objective_metric: 'score' })
  s.charForm.trial_id = 't'; s.objectiveValue.value = 0
  for (const text of ['[]', 'null', '1', '"text"', '{"score":42}']) {
    s.extraMetricsText.value = text; await s.saveCharacterization()
  }
  s.extraMetricsText.value = '{"nested":[null,"ok"]}'
  s.charForm.characterization_type = ' '; await s.saveCharacterization()
  assert.equal(p.sent.length, 0)
  s.charForm.characterization_type = 'PL'; await s.saveCharacterization()
  assert.equal(p.sent.length, 1); assert.equal(p.sent[0].metrics.score, 0)
  p.dispose()
})
