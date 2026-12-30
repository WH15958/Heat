import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { compileScript, parse } from '@vue/compiler-sfc'
import ts from 'typescript'
import * as vue from 'vue'
import { renderToString } from 'vue/server-renderer'
import * as progress from '../src/experiment/guidedProgress'
import * as labels from '../src/experiment/guidedProgressLabels'
import * as multi from '../src/experiment/multiFeed'

const imports: Record<string, any> = { vue, '../experiment/guidedProgress': progress,
  '../experiment/guidedProgressLabels': labels, '../experiment/multiFeed': multi }
function component(file: string) {
  const source = readFileSync(new URL('../src/components/' + file, import.meta.url), 'utf8')
  const script = compileScript(parse(source).descriptor, { id: file, inlineTemplate: true }).content
  const code = ts.transpileModule(script, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  const exports: any = {}
  runInNewContext(code, { exports, require: (name: string) => imports[name] })
  return exports
}
imports['./BatchCompletionPanel.vue'] = component('BatchCompletionPanel.vue')
const panel = component('ExperimentProgressPanel.vue').default

async function render(batch = {}, props = {}) {
  const app = vue.createSSRApp(panel, { runId: 'demo', ...props, batch: {
    batch_id: 'demo', state: 'running', phase: 'preparing',
    progress: { step_id: 'turntable_settle', step_label: '首次回零前等待滴液',
      activity: { duration_seconds: 10, remaining_seconds: 4.2 } }, ...batch } })
  app.component('ElButton', { template: '<button><slot /></button>' })
  app.component('RouterLink', { render: () => null })
  return renderToString(app)
}

const finished = { state: 'completed', phase: 'finishing', finalization: { status: 'completed' },
  persistence_status: 'ok', total_groups: 1, groups: [{ index: 1, state: 'completed', collection_status: 'collected' }],
  progress: { step_id: 'turntable_home_finish', step_label: '收尾回零' } }

test('successful batch replaces the active card with results, leaving the last snapshot collapsed', async () => {
  const html = await render(finished)
  assert.match(html, /本批实验已完成[\s\S]*1 <span>\/ 1 组[\s\S]*已保存/)
  assert.match(html, /查看本批历史[\s\S]*导出本批记录[\s\S]*<details[^>]*><summary>最后动作快照<\/summary>[\s\S]*收尾回零/)
  assert.doesNotMatch(html, /<details[^>]* open|等待设备返回可展示的读数/)
  for (const [persistence_status, label] of [['error', '保存失败'], [undefined, '保存状态未确认']] as const) {
    const warning = await render({ ...finished, persistence_status })
    assert.ok(warning.includes(label))
    assert.doesNotMatch(warning, /已保存/)
  }
})

test('no success or export for stale, stopped, partial or unconfirmed batches', async () => {
  for (const change of [{ batch_id: 'different' }, { phase: 'priming' }, { state: 'running' }, { state: 'stopped' },
    { state: 'failed' }, { state: 'interrupted' }, { stop_requested: true }, { recovery_required: true },
    { cleanup_pending: true }, { cleanup_required: true }, { cleanup_in_progress: true },
    { finalization: { status: 'failed' } }, { finalization: { status: 'running' } }]) {
    assert.doesNotMatch(await render({ ...finished, ...change }), /本批实验已完成|导出本批记录/)
  }
  for (const props of [{ stale: true }, { readError: '断线' }, { stopError: '停止结果未确认' }, { stopping: true }]) {
    assert.doesNotMatch(await render(finished, props), /本批实验已完成|导出本批记录/)
  }
})

test('a microwave reading of 65.4 °C is still heating toward 70 °C, but meets a 70 °C cooling limit', async () => {
  const panel = (value: number, cooling = false) => render({ phase: 'experiments', progress: {
    step_id: cooling ? 'cool_before_collection' : 'microwave_start',
    activity: { wait_type: cooling ? 'microwave_temperature_below' : 'microwave_temperature_reached',
      readings: [{ device_id: 'microwave1', read_ok: true, target: 70, tolerance: null, value }] },
  } })
  const heating = await panel(65.4)
  assert.match(heating, /65\.4 ℃[\s\S]*目标 70 ℃[\s\S]*等待达到目标温度/)
  assert.doesNotMatch(heating, /已达标|class="reached"/)
  for (const html of [await panel(70), await panel(71), await panel(65.4, true)]) {
    assert.match(html, /<b class="reached">已达标<\/b>/)
  }
})

test('startup explains the first bottle and shows only the drip timer, never a device reading', async () => {
  const html = await render()
  assert.match(html, /首次回零前等待滴液/)
  assert.match(html, /1 号瓶/)
  assert.match(html, /滴液等待剩余[\s\S]*5 秒/)
  assert.doesNotMatch(html, /清洗排液后|等待设备返回|当前读数|有效计时剩余/)
  const legacy = await render({ progress: { step_id: 'turntable_settle', step_label: '清洗排液后等待滴液结束' } })
  assert.doesNotMatch(legacy, /清洗排液后|等待设备返回|0 秒/)
  assert.match(legacy, /首次回零前等待滴液/)
})

test('later drip waits describe the next bottle or final shutdown without reusing the startup prompt', async () => {
  for (const [phase, label, next] of [['indexing', '换瓶前等待滴液', '下一瓶'], ['finishing', '收尾回零前等待滴液', '确认设备停机']]) {
    const html = await render({ phase, progress: { step_id: 'turntable_settle', step_label: label,
      activity: { duration_seconds: 10, remaining_seconds: .2 } } })
    assert.ok(html.includes(label) && html.includes(next))
    assert.match(html, /<strong>1 秒<\/strong>/)
    assert.doesNotMatch(html, /首次回零前|等待设备返回/)
  }
})

test('drip countdown respects paused, stale, stopping and terminal snapshots', async () => {
  assert.match(await render({ state: 'paused' }), /5 秒[\s\S]*已暂停/)
  assert.doesNotMatch(await render({}, { stale: true }), /5 秒/)
  assert.doesNotMatch(await render({}, { readError: '读取失败' }), /5 秒/)
  for (const batch of [{ stop_requested: true }, { cleanup_in_progress: true }, { state: 'stopped' }]) {
    assert.doesNotMatch(await render(batch), /滴液等待剩余|5 秒|等待设备返回/)
  }
})
