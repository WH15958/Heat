import { microwaveHoldSeconds, valuesFor, type Axis } from './batch'

import { delayValues } from './testAutomation'

export function feedOffsets(lane: string, list: string) {
  return list.trim().split(/\s*[,，]\s*|\s+/).map(token => {
    const match = /^(\d+):([0-5]\d)$/.exec(token)
    if (match) return Number(match[1]) * 60 + Number(match[2])
    if (!/^\d+(\.\d+)?$/.test(token)) throw new Error(lane + ' 路候选时刻请填写分钟或分:秒')
    return microwaveHoldSeconds(Number(token))
  })
}

interface GroupLane {
  temperature: number
  volume_ml: number
  hold_offset_seconds: number | null
}
export function conditionLabel(lanes: Record<string, GroupLane>) {
  return Object.entries(lanes).map(([name, lane]) => {
    const start = lane.hold_offset_seconds === null ? '升温前' : '保温第 ' + lane.hold_offset_seconds + ' 秒'
    return name + ' ' + lane.temperature + ' ℃ / ' + lane.volume_ml + ' mL / ' + start
  }).join('，')
}

export const multiDraftKey = 'heat.multi-feed-draft.v1'
export const legacyGuidedDraftKey = 'heat.guided-draft.v1'
export const guidedMultiDraftKey = 'heat.guided-multi-draft.v1'
export function makeAxis(label: string, unit: string) {
  return {label, unit, mode:'fixed' as Axis['mode'], start:'', end:'', interval:'', list:''}
}
export type FeedAxis = ReturnType<typeof makeAxis>

export function hasMultiFeedConditions(request: any) {
  const axis = (values: any) => Array.isArray(values) && values.length > 0 && values.every((v: any) => typeof v === 'number' && Number.isFinite(v))
  return request && [undefined,'multi'].includes(request.feed_order) && ['auto_power','constant_rate','manual_power'].includes(request.microwave_mode)
    && request.lanes && Object.keys(request.lanes).length > 0 && Object.entries(request.lanes).every(([key,lane]:[string,any]) =>
      'ABCD'.includes(key) && key.length === 1 && axis(lane?.temperatures) && axis(lane?.volumes_ml)
      && (lane.hold_offsets_seconds == null || axis(lane.hold_offsets_seconds)))
    && Array.isArray(request.reaction_axes) && request.reaction_axes.length === (request.microwave_mode === 'auto_power' ? 2 : 3)
    && request.reaction_axes.every(axis)
}

// Only editable conditions enter a new draft; no run identity or confirmations are copied.
export function multiHistoryDraft(request: any, sourceName: string) {
  if (!hasMultiFeedConditions(request)) throw new Error('四路历史条件缺失或格式无效，请手动新建实验')
  const axis = (label: string, unit: string, values: number[] = [], seconds = false): FeedAxis => ({
    ...makeAxis(label, unit), mode: values.length > 1 ? 'list' : 'fixed',
    start: values.length ? String(seconds ? values[0]! / 60 : values[0]) : '',
    list: values.map(v => seconds ? `${Math.floor(v/60)}:${String(v%60).padStart(2,'0')}` : v).join(', '),
  })
  const values: Record<string, number | string> = {}
  for (const key of ['repeats','feed_margin_seconds','prime_cycles','prime_heat_minutes','prime_drain_flow','prime_drain_seconds',
    'reactor_available_ml','waste_available_ml','drain_flow','product_drain_seconds','clean_volume','clean_flow','clean_dwell',
    'clean_cycles','clean_drain_seconds','turntable_drip_seconds','syringe_timeout','precursor_timeout','heating_timeout','cooling_timeout']) {
    if (typeof request[key] === 'number' && Number.isFinite(request[key])) values[key] = request[key]
  }
  return {name:sourceName,stage:0,mode:request.microwave_mode,values,
    lanes:Array.from('ABCD',key=>{
      const lane=request.lanes[key]
      return {key,selected:!!lane,phase:lane?.hold_offsets_seconds == null?'initial':'hold',
        temps:axis(key+' 路目标温度','℃',lane?.temperatures),volumes:axis(key+' 路剂量','mL',lane?.volumes_ml),
        times:axis(key+' 路延迟进料时刻','分钟',lane?.hold_offsets_seconds ?? [],true),
        speed:lane?.speed_hz ?? 100,prime:lane?.prime_volume_ml ?? '',available:lane?.available_ml ?? '',
        direction:lane?.initialization?.direction ?? '',code:lane?.initialization?.initialization_code ?? ''}
    }),
    target:axis('微波反应温度','℃',request.reaction_axes[0]),hold:axis('保温时长','分钟',request.reaction_axes[1]),
    modeValues:{constant_rate:axis('升温时长','分钟',request.microwave_mode==='constant_rate'?request.reaction_axes[2]:[]),
      manual_power:axis('微波功率','%',request.microwave_mode==='manual_power'?request.reaction_axes[2]:[])},
    direction:{drain_direction:'CCW',clean_direction:request.clean_direction ?? 'CW'},
  }
}

export function legacyGuidedMultiDraft(draft: any) {
  if (draft?.kind === 'guided-history') {
    const r=draft.request
    if (!Array.isArray(r?.axes) || ![6,7].includes(r.axes.length)) throw Error('旧引导条件格式无效')
    return multiHistoryDraft({microwave_mode:r.microwave_mode ?? 'auto_power',...r,reaction_axes:r.axes.slice(4),
      lanes:Object.fromEntries(['A','B'].map((key,i)=>[key,{temperatures:r.axes[i],volumes_ml:r.axes[i+2],
        speed_hz:r['speed_'+key.toLowerCase()],prime_volume_ml:r['prime_volume_'+key.toLowerCase()],
        available_ml:r['source_available_'+key.toLowerCase()+'_ml'],initialization:r['initialization_'+key.toLowerCase()]}]))},'')
  }
  if (![1,2,3].includes(draft?.version) || !Array.isArray(draft.axes) || draft.axes.length!==draft.version+5
      || !Array.isArray(draft.fixed) || !Array.isArray(draft.priming) || !Array.isArray(draft.initialization)
      || !Number.isInteger(draft.stage) || draft.stage<0 || draft.stage>6) throw Error('旧引导草稿格式无效')
  const mode=draft.version===1?'auto_power':draft.microwaveMode
  const result=multiHistoryDraft({microwave_mode:mode,reaction_axes:mode==='auto_power'?[[0],[0]]:[[0],[0],[1]],
    lanes:{A:{temperatures:[0],volumes_ml:[1]},B:{temperatures:[0],volumes_ml:[1]}}},draft.experimentName)
  const copy=(target:FeedAxis,source:any)=>{
    if (!source || !['fixed','range','list'].includes(source.mode)) throw Error('旧引导条件格式无效')
    Object.assign(target,{mode:source.mode,start:String(source.start??''),end:String(source.end??''),interval:String(source.interval??''),list:source.list??''})
  }
  result.stage=draft.stage
  result.lanes.slice(0,2).forEach((lane,i)=>{
    copy(lane.temps,draft.axes[i]);copy(lane.volumes,draft.axes[i+2])
    const suffix=lane.key.toLowerCase(),fields=Object.fromEntries(draft.priming.map((f:any)=>[f.key,f.value]))
    Object.assign(lane,{speed:draft[i?'speedB':'speedA']??'',prime:fields['prime_volume_'+suffix]??'',
      available:fields['source_available_'+suffix+'_ml']??'',direction:draft.initialization[i]?.direction??'',code:draft.initialization[i]?.initialization_code??''})
  })
  copy(result.target,draft.axes[4]);copy(result.hold,draft.axes[5])
  if (draft.axes[6])copy(result.modeValues.constant_rate,draft.axes[6])
  if (draft.axes[7])copy(result.modeValues.manual_power,draft.axes[7])
  const mapping:Record<string,string>={drainFlow:'drain_flow',productTime:'product_drain_seconds',flow:'clean_flow',
    volume:'clean_volume',wait:'clean_dwell',cycles:'clean_cycles',cleanTime:'clean_drain_seconds'}
  for (const field of draft.fixed)if (mapping[field.key])result.values[mapping[field.key]!]=field.value??''
  for (const field of draft.priming)if (!['prime_volume_a','prime_volume_b','source_available_a_ml','source_available_b_ml'].includes(field.key))result.values[field.key]=field.value??''
  Object.assign(result.values,{repeats:draft.repeats??'',prime_heat_minutes:draft.primeHeatMinutes??'',turntable_drip_seconds:draft.turntableDripSeconds??''})
  result.direction.clean_direction=draft.cleanDirection ?? 'CW'
  return result
}

// Convert the former two-lane timing wizard into the unified lane model.
// The old draft is kept intact in localStorage until the new wizard saves its
// normalized form, so a failed conversion never destroys user input.
export function legacyTestAutomationDraft(draft: any) {
  if (draft?.kind === 'guided-history') {
    const r = draft.request
    if (!['A','B','AB','BA','AB_parallel'].includes(r?.feed_order) || !['hold','before_heat'].includes(r.feed_anchor)
        || !Array.isArray(r.delays_minutes) || !r.delays_minutes.length) throw Error('旧时序历史条件缺失')
    r.delays_minutes.forEach(microwaveHoldSeconds)
    const result = legacyGuidedMultiDraft({...draft, request: {...r, feed_order: undefined}})
    result.direction.drain_direction = r.drain_direction ?? 'CCW'
    for (const lane of result.lanes) lane.selected = r.feed_order.includes(lane.key)
    return {...result, legacyTiming: true, feedOrder: r.feed_order, feedAnchor: r.feed_anchor,
      feedMargin: r.feed_margin_seconds ?? 5,
      delayAxis: {...makeAxis('第二路进液等待时间', '分钟'), mode: 'list', list: r.delays_minutes.join(', ')}}
  }
  if (!draft || ![1, 2, 3].includes(draft.version) || !Array.isArray(draft.axes)
      || !Array.isArray(draft.fixed) || !Array.isArray(draft.priming)
      || !Array.isArray(draft.initialization) || draft.initialization.length !== 2
      || !Number.isInteger(draft.stage) || draft.stage < 0 || draft.stage > 6) {
    throw Error('旧时序草稿格式无效')
  }
  const axes = draft.axes.slice()
  const blankAxis = () => ({mode: 'fixed', start: null, end: null, interval: null, list: ''})
  if (draft.version === 1 && axes.length === 6) axes.push(blankAxis())
  if (draft.version <= 2 && axes.length === 7) axes.push(blankAxis())
  if (axes.length !== 8) throw Error('旧时序草稿格式无效')
  const mode = ['auto_power', 'constant_rate', 'manual_power'].includes(draft.microwaveMode)
    ? draft.microwaveMode : 'auto_power'
  const feedOrder = ['A', 'B', 'AB', 'BA', 'AB_parallel'].includes(draft.feedOrder)
    ? draft.feedOrder : 'AB_parallel'
  const feedAnchor = draft.feedAnchor === 'hold' ? 'hold' : 'before_heat'
  const order = feedOrder === 'A' || feedOrder === 'B' ? [feedOrder] : feedOrder === 'AB_parallel' ? ['A', 'B'] : feedOrder.split('')
  const delayedKey = feedAnchor === 'hold' && order.length === 2 ? order[1] : null
  const axis = (source: any, label: string, unit: string, _seconds = false): FeedAxis => {
    if (!source || !['fixed', 'range', 'list'].includes(source.mode)) throw Error('旧时序草稿格式无效')
    const list = typeof source.list === 'string' ? source.list : ''
    return {
      ...makeAxis(label, unit),
      mode: source.mode,
      start: source.start == null ? '' : String(source.start),
      end: source.end == null ? '' : String(source.end),
      interval: source.interval == null ? '' : String(source.interval),
      list,
    }
  }
  const fields = Object.fromEntries(draft.fixed.map((field: any) => [field.key, field.value ?? '']))
  const priming = Object.fromEntries(draft.priming.map((field: any) => [field.key, field.value ?? '']))
  const lane = (key: string, index: number) => ({
    key,
    selected: order.includes(key),
    phase: delayedKey === key ? 'hold' : 'initial',
    temps: axis(axes[index], key + ' 路目标温度', '℃'),
    volumes: axis(axes[index + 2], key + ' 路剂量', 'mL'),
    times: delayedKey === key
      ? axis(draft.delayAxis, key + ' 路延迟进料时刻', '分钟', true)
      : makeAxis(key + ' 路延迟进料时刻', '分钟'),
    speed: draft[index === 0 ? 'speedA' : 'speedB'] ?? 100,
    prime: priming['prime_volume_' + key.toLowerCase()] ?? 2,
    available: priming['source_available_' + key.toLowerCase() + '_ml'] ?? '',
    direction: draft.initialization[index]?.direction ?? 'Z',
    code: draft.initialization[index]?.initialization_code ?? 0,
  })
  const values: Record<string, number | string> = {
    repeats: draft.repeats ?? 1,
    feed_margin_seconds: draft.feedMargin ?? 5,
    prime_cycles: priming.prime_cycles ?? 2,
    prime_heat_minutes: draft.primeHeatMinutes ?? 0,
    prime_drain_flow: priming.prime_drain_flow ?? 15,
    prime_drain_seconds: priming.prime_drain_seconds ?? 200,
  }
  const mapping: Record<string, string> = {
    drainFlow: 'drain_flow', productTime: 'product_drain_seconds', flow: 'clean_flow',
    volume: 'clean_volume', wait: 'clean_dwell', cycles: 'clean_cycles', cleanTime: 'clean_drain_seconds',
  }
  for (const [oldKey, key] of Object.entries(mapping)) values[key] = fields[oldKey] ?? ''
  for (const key of ['reactor_available_ml', 'waste_available_ml']) if (priming[key] != null) values[key] = priming[key]
  values.turntable_drip_seconds = draft.turntableDripSeconds ?? ''
  const result: any = {
    name: draft.experimentName ?? '', stage: Number.isInteger(draft.stage) ? draft.stage : 0, mode,
    legacyTiming: true, feedOrder, feedAnchor, delayAxis: draft.delayAxis, feedMargin: draft.feedMargin ?? 5,
    lanes: [lane('A', 0), lane('B', 1),
      {key: 'C', selected: false, phase: 'initial', times: makeAxis('C 路延迟进料时刻', '分钟'), temps: makeAxis('C 路目标温度', '℃'), volumes: makeAxis('C 路剂量', 'mL'), speed: 100, prime: 2, available: '', direction: 'Z', code: 0},
      {key: 'D', selected: false, phase: 'initial', times: makeAxis('D 路延迟进料时刻', '分钟'), temps: makeAxis('D 路目标温度', '℃'), volumes: makeAxis('D 路剂量', 'mL'), speed: 100, prime: 2, available: '', direction: 'Z', code: 0}],
    target: axis(axes[4], '微波反应温度', '℃'),
    hold: axis(axes[5], '保温时长', '分钟'),
    modeValues: {
      constant_rate: axis(axes[6], '升温时长', '分钟'),
      manual_power: axis(axes[7], '微波功率', '%'),
    },
    values,
    direction: {drain_direction: draft.drainDirection ?? 'CCW', clean_direction: draft.cleanDirection ?? 'CW'},
  }
  return result
}

export function axisValues(axis: FeedAxis, delay = false) {
  if (axis.mode === 'list' && delay) return feedOffsets(axis.label, axis.list)
  const number = (value: string | number) => String(value).trim() ? Number(value) : NaN
  const input = {...axis, key:axis.label, paths:[], value:0,
    start:number(axis.start), end:number(axis.end), interval:number(axis.interval)}
  return delay ? delayValues(input).map(microwaveHoldSeconds) : valuesFor(input)
}

// Commit edits on blur/change, preserving the range grid and invalid text for validation.
export function limitFeedAxis(axis: FeedAxis, latestSeconds: number) {
  if (!Number.isInteger(latestSeconds) || latestSeconds < 0) return false
  let changed = false
  const maximum = latestSeconds / 60
  if (axis.mode === 'list') {
    const seen = new Set<number>()
    const tokens = axis.list.trim().split(/\s*[,，]\s*|\s+/).flatMap(token => {
      try {
        const original = feedOffsets(axis.label, token)[0]!
        const seconds = Math.min(original, latestSeconds)
        if (seen.has(seconds)) { changed = true; return [] }
        seen.add(seconds)
        if (seconds !== original) {
          changed = true
          return [`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`]
        }
      } catch { /* Keep malformed values visible for the user to correct. */ }
      return [token]
    })
    if (changed) axis.list = tokens.join(', ')
  } else {
    if (Number(axis.start) > maximum) { axis.start = String(maximum); changed = true }
    if (axis.mode === 'range' && Number(axis.end) > maximum) {
      let end = latestSeconds
      try {
        const start = microwaveHoldSeconds(axis.start.trim() ? Number(axis.start) : NaN)
        const interval = microwaveHoldSeconds(axis.interval.trim() ? Number(axis.interval) : NaN)
        if (interval > 0 && start <= latestSeconds) end = start + Math.floor((latestSeconds - start) / interval) * interval
      } catch { /* Normal validation still rejects an invalid start or interval. */ }
      axis.end = String(end / 60)
      changed = true
    }
  }
  return changed
}
