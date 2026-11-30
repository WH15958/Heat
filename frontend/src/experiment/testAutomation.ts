import { MAX_RUNS, microwaveHoldSeconds, valuesFor, type Axis } from './batch'
import { guidedHistoryDraft, guidedHistoryGroups } from './guidedHistory'

export type FeedOrder = 'A' | 'B' | 'AB' | 'BA' | 'AB_parallel'
export type FeedAnchor = 'before_heat' | 'hold'
export const testDraftKey = 'heat.test-automation-draft.v1'
export const feedOrderLabel = (order: FeedOrder) => ({A:'只进 A',B:'只进 B',AB:'A 后进 B',BA:'B 后进 A',AB_parallel:'A、B 同时进液'})[order]
export const feedClock = (seconds: number) => `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`

// Lists may use mm:ss. Numeric fixed/range fields retain the guided page's minute unit.
export function delayValues(axis: Axis): number[] {
  if (axis.mode === 'range') {
    // Generate on an integer-second grid; decimal minute rounding can otherwise
    // reject valid whole-second values after restoring or clamping a range.
    const start = microwaveHoldSeconds(axis.start), end = microwaveHoldSeconds(axis.end)
    const interval = microwaveHoldSeconds(axis.interval)
    if (interval <= 0 || end < start) throw new Error('进液等待范围必须递增，间隔必须大于 0')
    const count = Math.floor((end - start) / interval) + 1
    if (count > MAX_RUNS) throw new Error(`每个变量最多 ${MAX_RUNS} 个取值`)
    return Array.from({length:count}, (_,i) => (start + i * interval) / 60)
  }
  const normalized = axis.mode === 'list' ? {...axis, list: axis.list.trim().split(/[,，\s]+/).map(value => {
    if (!value) throw new Error('请填写完整的进液等待时间列表，逗号前后不能留空')
    if (!value.includes(':')) return value
    const match = /^(\d+):([0-5]\d)$/.exec(value)
    if (!match) throw new Error('进液时刻请使用分钟或分:秒，如 2、5:30')
    return String(Number(match[1]) + Number(match[2]) / 60)
  }).join(',')} : axis
  const values = valuesFor(normalized)
  values.forEach(microwaveHoldSeconds)
  return values
}

// Keep the same order as FlexibleRequest.rows(): conditions, repeats, then delays.
export function testRows(axes: number[][], repeats: number, delays: number[]): number[][] {
  if (!Number.isInteger(repeats) || repeats < 1 || !delays.length) throw new Error('请填写重复次数和进液等待时间')
  let count = repeats * delays.length
  for (const values of axes) {
    if (!values.length || values.some(v => !Number.isFinite(v))) throw new Error('请填写有效实验条件')
    count *= values.length
  }
  if (count > 200) throw new Error('整批最多 200 组，请缩小条件范围')
  if (delays.some(v => !Number.isFinite(v))) throw new Error('进液时间无效')
  let rows: number[][] = [[]]
  for (const values of axes) rows = rows.flatMap(row => values.map(v => [...row, v]))
  return rows.flatMap(row => Array.from({length: repeats}, () => delays.map(delay => [...row, delay])).flat())
}

export function testHistoryDraft(request: any, sourceName: string) {
  if (!['A','B','AB','BA','AB_parallel'].includes(request?.feed_order) || !['hold','before_heat'].includes(request?.feed_anchor)
      || !Array.isArray(request.delays_minutes) || !request.delays_minutes.length) {
    throw new Error('历史进液顺序或时间缺失，请手动新建实验')
  }
  request.delays_minutes.forEach(microwaveHoldSeconds)
  const draft = guidedHistoryDraft(request, sourceName)
  Object.assign(draft.request, {feed_order: request.feed_order, feed_anchor: request.feed_anchor,
    delays_minutes: [...request.delays_minutes], feed_margin_seconds: request.feed_margin_seconds ?? 5})
  return draft
}

export function testHistoryGroups(batch: any, plan: any) {
  const request = batch?.request ?? plan?.request
  let rows: number[][] = []
  try { rows = testRows(request.axes, request.repeats, request.delays_minutes) } catch { /* Historical data may be incomplete. */ }
  // Feed-aware fallback prevents mixing conditions when each base condition has multiple delays.
  const saved = plan?.batch_id === batch?.batch_id ? plan : null
  const recipes = rows.map((row, i) => {
    const existing = saved?.recipes?.find((r:any,index:number)=>(r.metadata?.sample_index??index+1)===i+1)
    return {...existing,metadata:{sample_index:i+1,guided_parameters:row.slice(0,-1),...existing?.metadata}}
  })
  const groups = guidedHistoryGroups(batch, {batch_id:batch?.batch_id,request,recipes:rows.length?recipes:saved?.recipes})
  return groups.map((group, i) => ({...group,
    delay_minutes: rows[i]?.at(-1), feed_order: request?.feed_order, feed_anchor: request?.feed_anchor}))
}

export function testProgressBatch(batch: any) {
  const progress = batch?.progress
  const id = progress?.step_id || ''
  let extra: Record<string,string> | null = null
  if (id.startsWith('dispense_')) extra={stage:'feeding',title:`${id.slice(-1)} 路进液`,description:'按本组剂量进液，等待泵确认完成。'}
  if (id === 'feed_interval') extra={stage:'feeding',title:'等待第二路进液',description:'从第一路进完开始计时，等待结束后进第二路，再启动微波。'}
  if (id === 'hold' && batch.request?.feed_anchor === 'hold') {
    const delays=batch.request?.delays_minutes || []
    const delay=delays[((batch.current_group||1)-1)%delays.length]
    extra={stage:'reaction',title:'微波保温与定时进液',description:`${typeof delay==='number'?'计划在保温第 '+feedClock(Math.round(delay*60))+'进第二路。':''}进液期间微波持续运行，保温计时继续，不延长总保温。`}
  }
  return extra?{...batch,progress:{...progress,activity:{...progress?.activity,...extra}}}:batch
}
