import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { compileScript, parse } from '@vue/compiler-sfc'
import ts from 'typescript'
import * as vue from 'vue'
import * as batch from '../src/experiment/batch'
import * as drain from '../src/experiment/drainEstimate'
import * as priming from '../src/experiment/priming'
import * as progress from '../src/experiment/guidedProgress'
import * as collection from '../src/experiment/guidedCollection'
import * as confirmations from '../src/composables/pendingConfirmation'
import * as testAutomation from '../src/experiment/testAutomation'
import * as history from '../src/experiment/guidedHistory'

// Exercise the real page handlers and reactivity without hardware or a server.
const source = readFileSync(new URL('../src/views/TestAutomationPage.vue', import.meta.url), 'utf8')
const script = compileScript(parse(source).descriptor, { id: 'guided-start-test' }).content
const compiled = ts.transpileModule(script, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText

function page(fill = true, fresh = false, storage = new Map<string,string>()) {
  const route = { query: fresh ? {new: '1'} : {} as any }
  let getOverride: (() => Promise<any>) | undefined
  const calls: any[][] = [], dialogs: string[] = []
  let confirm = async () => {}
  let postOverride:((url:string)=>Promise<any>)|undefined
  let snapshot: any = { state: 'idle' }, readFailure = false
  let postResponse: any = { batch_id: 'new', state: 'running', phase: 'priming' }
  const imports: Record<string, any> = {
    vue: { ...vue, onMounted: () => {}, onUnmounted: () => {} },
    'vue-router': { useRoute: () => route, useRouter: () => ({ push: () => {}, replace: async (value:any) => { route.query=value.query } }) },
    'element-plus': { ElMessageBox: { confirm: async (text: string) => { dialogs.push(text); await confirm() } } },
    axios: {
      post: async (url: string, body: any) => { calls.push([url, body]); if(postOverride)return postOverride(url); return { data: postResponse } },
      get: async (url: string) => { calls.push([url]); if(readFailure)throw new Error('offline'); if(getOverride)return getOverride(); if(url.endsWith('/feed-window'))return {data:{motion_seconds:60,margin_seconds:5,latest_seconds:535}}; return { data: snapshot } },
    },
    '../experiment/batch': batch,
    '../experiment/drainEstimate': drain,
    '../experiment/priming': priming,
    '../experiment/guidedProgress': progress,
    '../experiment/guidedCollection': collection,
    '../composables/pendingConfirmation': confirmations,
    '../experiment/guidedHistory': history,
    '../experiment/testAutomation': testAutomation,
  }
  const exports = {} as any
  runInNewContext(compiled, { exports, AbortController, setTimeout, clearTimeout, window:{localStorage:{getItem:(key:string)=>storage.get(key)??null,setItem:(key:string,value:string)=>storage.set(key,value),removeItem:(key:string)=>storage.delete(key)}}, document:{querySelector:()=>null}, require: (name: string) => {
    if (name.endsWith('.vue')) return {}
    assert.ok(name in imports, name)
    return imports[name]
  } })
  const scope = vue.effectScope()
  const state = scope.run(() => exports.default.setup({}, { expose: () => {} }))
  state.registry.value = { heaters: { heater1: {}, heater2: {} }, syringe_pumps: { syringe_pump1: {}, syringe_pump2: {} }, microwaves: { microwave1: {} }, pumps: { pump1: {} }, valves: { valve1: {} }, turntables: { turntable1: {configured:true,enabled:true,bottle_count:12,pulses_per_bottle:12000,home_enabled:true,position_encoding_verified:true} } }
  if(fill) {
    state.feedOrder.value='AB';state.feedAnchor.value='hold';state.delayAxis.value.start=0
    state.microwaveMode.value='auto_power'
    state.experimentName.value='测试实验'
    state.primeHeatMinutes.value=0
    state.turntableDripSeconds.value=5
    state.axes.value.forEach((a:any,i:number)=>{a.start=[30,30,0.1,0.1,30,10][i]??null})
    state.speedA.value=state.speedB.value=100
    state.repeats.value=1
    state.fixed.value.forEach((s:any)=>{s.value=['productTime','cleanTime'].includes(s.key)?60:1})
    state.priming.value.forEach((p:any)=>{p.value=p.key==='prime_cycles'?2:p.key==='prime_drain_seconds'?480:10})
  }
  function ready() {
    state.stage.value = 6
    state.validatedKey.value = state.requestKey.value
    state.plumbingConfirmed.value = state.primingConfirmed.value = state.initializationConfirmed.value = state.bottlesConfirmed.value = state.hotFeedConfirmed.value = true
  }
  return { storage, state, calls, dialogs, ready, route, postWith:(fn:(url:string)=>Promise<any>)=>{postOverride=fn}, readWith: (fn:()=>Promise<any>)=>{getOverride=fn}, confirmation: (fn: () => Promise<void>) => { confirm = fn },
    response: (value: any) => { postResponse = value },
    snapshot: (value: any) => { snapshot = value }, failRead: (value: boolean) => { readFailure = value }, dispose: () => scope.stop() }
}


test('test workflow keeps the seven guided steps and includes delays in combination order', async () => {
 const p=page()
 try {
  const s=p.state
  assert.equal(s.stages.length,7)
  s.axes.value[2].mode='list';s.axes.value[2].list='0.1,0.2'
  s.delayAxis.value.mode='list';s.delayAxis.value.list='0,2,5'
  s.repeats.value=2
  await vue.nextTick()
  await new Promise(resolve=>setTimeout(resolve,240))
  assert.equal(s.plan.value.error,'')
  assert.equal(s.plan.value.rows.length,12)
  assert.deepEqual(Array.from(s.plan.value.rows,(r:any)=>[r[2],r.at(-1)]),[[0.1,0],[0.1,2],[0.1,5],[0.1,0],[0.1,2],[0.1,5],[0.2,0],[0.2,2],[0.2,5],[0.2,0],[0.2,2],[0.2,5]])
  assert.equal(s.estimate.value.total,12)
  assert.equal(s.requestBody.value.axes.length,6)
  assert.deepEqual(Array.from(s.requestBody.value.delays_minutes),[0,2,5])
  s.batch.value={request:s.requestBody.value,total_groups:12,groups:[]}
  assert.equal(s.progressGroups.value[6].parameters[2],0.2)
  assert.equal(s.progressGroups.value[8].delay_minutes,5)
 }finally{p.dispose()}
})

test('single lane keeps precharge inputs and removes inactive dose and delay from counts', async()=>{
 const p=page()
 try {
  const s=p.state
  s.axes.value[3].mode='list';s.axes.value[3].list='0.1,0.2'
  s.delayAxis.value.mode='list';s.delayAxis.value.list='0,2,5'
  s.feedOrder.value='A'
  await vue.nextTick()
  assert.equal(s.plan.value.error,'')
  assert.equal(s.plan.value.rows.length,1)
  assert.equal(s.requestBody.value.axes[3][0],0)
  assert.equal(s.requestBody.value.feed_anchor,'before_heat')
  assert.deepEqual(Array.from(s.requestBody.value.delays_minutes),[0])
  assert.equal(s.requestBody.value.prime_volume_b,10)
  s.feedOrder.value='AB'
  await new Promise(resolve=>setTimeout(resolve,240))
  assert.equal(s.plan.value.rows.length,6)
 }finally{p.dispose()}
})

test('hot feed deadline blocks invalid time and edits invalidate startup confirmations', async()=>{
 const p=page()
 try {
  const s=p.state
  s.axes.value[5].start=10;s.feedAnchor.value='hold';s.delayAxis.value.mode='list';s.delayAxis.value.list='0,8:55'
  await new Promise(resolve=>setTimeout(resolve,240))
  assert.equal(s.feedTimingIssue(),'')
  assert.equal(s.plan.value.rows.length,2)
  s.delayAxis.value.list='8:56'
  assert.match(s.feedTimingIssue(),/8 分 55 秒/)
  assert.equal(s.fieldIssues(2).some((issue:any)=>issue.key==='delay'),true)
  assert.equal(s.plan.value.rows.length,0)
  s.delayAxis.value.list='8:55';await vue.nextTick()
  s.hotFeedConfirmed.value=true;p.ready();s.feedMargin.value=6
  await vue.nextTick()
  assert.equal(s.hotFeedConfirmed.value,false)
  assert.equal(s.validatedKey.value,'')
  assert.equal(s.windowPreview.value,null)
 }finally{p.dispose()}
})

test('test draft persists scheduling independently and restores initialization codes',async()=>{
 const storage=new Map<string,string>([['heat.guided-draft.v1','original']])
 const p=page(true,true,storage)
 try {
  const s=p.state
  s.feedOrder.value='BA';s.delayAxis.value.mode='list';s.delayAxis.value.list='0,2,5:30';s.feedMargin.value=8
  s.initialization.value[0].initialization_code=15
  await vue.nextTick();s.saveDraft()
  assert.equal(storage.get('heat.guided-draft.v1'),'original')
  const q=page(false,true,storage)
  try{
   q.state.restoreDraft()
   assert.equal(q.state.feedOrder.value,'BA')
   assert.equal(q.state.delayAxis.value.list,'0,2,5:30')
   assert.equal(q.state.feedMargin.value,8)
   assert.equal(q.state.initialization.value[0].initialization_code,15)
   assert.equal(q.state.hotFeedConfirmed.value,false)
  }finally{q.dispose()}
 }finally{p.dispose()}
})

test('history reuse and fallback preserve per-group waiting times',()=>{
 const r={axes:[[30],[30],[0.1,0.2],[0.1],[30],[10]],microwave_mode:'auto_power',repeats:2,feed_order:'BA',feed_anchor:'hold',delays_minutes:[0,2,5],feed_margin_seconds:7,hot_feed_confirmed:true,priming_batch_id:'old'}
 const draft=testAutomation.testHistoryDraft(r,'old')
 assert.equal(draft.request.feed_order,'BA')
 assert.deepEqual(draft.request.delays_minutes,[0,2,5])
 assert.equal(draft.request.hot_feed_confirmed,undefined)
 assert.equal(draft.request.priming_batch_id,undefined)
 const groups=testAutomation.testHistoryGroups({batch_id:'x',total_groups:12,request:r,groups:[]},{batch_id:'x',recipes:[]})
 assert.equal(groups[6].parameters[2],0.2)
 assert.equal(groups[8].delay_minutes,5)
 assert.equal(groups[8].parameters.length,6)
})

test('explicit start sends test schedule and never reuses a priming identity',async()=>{
 const p=page()
 try{
  await new Promise(resolve=>setTimeout(resolve,240))
  p.state.lastRefresh.value=Date.now();p.ready()
  await p.state.startBatch()
  const request=p.calls.find(([url])=>url==='/api/test-automation/start')
  assert.ok(request)
  assert.equal(request[1].feed_order,'AB')
  assert.equal(request[1].feed_anchor,'hold')
  assert.equal(request[1].hot_feed_confirmed,true)
  assert.equal(request[1].priming_batch_id,undefined)
  assert.equal(p.calls.some(([url])=>url==='/api/guided/start'),false)
 }finally{p.dispose()}
})

test('progress labels distinguish sequential feeding from heating and scheduled hold',()=>{
 const source={state:'running',progress:{step_id:'dispense_B',activity:{stage:'other'}}}
 assert.equal(testAutomation.testProgressBatch(source).progress.activity.stage,'feeding')
 assert.equal(source.progress.activity.stage,'other')
 const hold=testAutomation.testProgressBatch({current_group:3,request:{feed_anchor:'hold',delays_minutes:[0,2,5]},progress:{step_id:'hold',activity:{elapsed_seconds:25}}})
 assert.match(hold.progress.activity.description,/5 分 0 秒/)
 assert.equal(hold.progress.activity.elapsed_seconds,25)
})


test('feed step contains waiting time and can advance before hold is filled',async()=>{
 const p=page()
 try{
  const s=p.state
  s.axes.value[5].start=null;s.stage.value=1;s.delayAxis.value.start=9
  await vue.nextTick()
  assert.ok(s.stageAxes.value.some((a:any)=>a.key==='delay'))
  assert.equal(s.fieldIssues(1).length,0)
  assert.ok(s.fieldIssues(2).some((issue:any)=>issue.key==='time'))
  s.stage.value=2
  assert.equal(s.stageAxes.value.some((a:any)=>a.key==='delay'),false)
  s.axes.value[5].start=10
  await new Promise(resolve=>setTimeout(resolve,240))
  assert.equal(s.delayAxis.value.start,535/60)
  assert.equal(s.fieldIssues(2).some((issue:any)=>issue.key==='delay'),false)
  assert.match(s.delayLimitNotice.value,/8 分 55 秒/)
  assert.equal(source.includes('v-model="feedAnchor"'),false)
 }finally{p.dispose()}
})

test('simultaneous feeds keep both doses and precharges with no delayed feed or hot confirmation',async()=>{
 const p=page()
 try{
  const s=p.state
  s.feedOrder.value='AB_parallel';s.delayAxis.value.mode='list';s.delayAxis.value.list='0,2,5'
  s.axes.value[2].mode='list';s.axes.value[2].list='0.1,0.2'
  s.stage.value=1
  await vue.nextTick()
  assert.equal(s.hotFeed.value,false)
  assert.equal(s.stageAxes.value.some((a:any)=>a.key==='delay'),false)
  assert.equal(s.windowInput.value,null)
  assert.equal(s.plan.value.error,'')
  assert.equal(s.plan.value.rows.length,2)
  assert.equal(s.plan.value.rows[0].length,6)
  assert.equal(s.estimate.value.total,2)
  assert.equal(s.requestBody.value.axes[3][0],0.1)
  assert.deepEqual(Array.from(s.requestBody.value.delays_minutes),[0])
  assert.equal(s.requestBody.value.feed_anchor,'before_heat')
  assert.equal(s.requestBody.value.prime_volume_a,10)
  assert.equal(s.requestBody.value.prime_volume_b,10)
  s.lastRefresh.value=Date.now();p.ready();s.hotFeedConfirmed.value=false
  await s.startBatch()
  const request=p.calls.find(([url])=>url==='/api/test-automation/start')
  assert.ok(request)
  assert.equal(request[1].feed_order,'AB_parallel')
  assert.equal(request[1].hot_feed_confirmed,false)
  const draft=testAutomation.testHistoryDraft(request[1],'simultaneous')
  assert.equal(draft.request.feed_order,'AB_parallel')
 }finally{p.dispose()}
})

test('legacy draft and history reuse require a new hold-based delay without relabeling old history',async()=>{
 const p=page(true,true)
 try{
  const s=p.state
  s.feedAnchor.value='before_heat';s.delayAxis.value.start=2
  await vue.nextTick();s.saveDraft()
  const q=page(false,true,p.storage)
  try{
   q.state.restoreDraft()
   assert.equal(q.state.feedAnchor.value,'hold')
   assert.equal(q.state.delayAxis.value.start,null)
   assert.equal(q.state.stage.value,1)
   assert.match(q.state.draftNotice.value,/重新填写/)
  }finally{q.dispose()}
  const old={...s.requestBody.value,feed_anchor:'before_heat',delays_minutes:[2]}
  s.restoreParameters(old,false)
  assert.equal(s.feedAnchor.value,'before_heat')
  assert.match(s.feedSummary.value,/第一路进完/)
  s.restoreParameters(old,true)
  assert.equal(s.feedAnchor.value,'hold')
  assert.equal(s.delayAxis.value.start,null)
 }finally{p.dispose()}
})


test('committing excessive fixed and range times clamps to the latest second and preserves range spacing',async()=>{
 const p=page()
 try{
  const s=p.state
  p.readWith(async()=>({data:{motion_seconds:12,margin_seconds:5,latest_seconds:583}}))
  await new Promise(resolve=>setTimeout(resolve,240))
  s.delayAxis.value.start=10
  assert.match(s.feedTimingIssue(),/9 分 43 秒/)
  s.limitDelayInput()
  assert.equal(s.delayAxis.value.start,583/60)
  assert.equal(s.feedTimingIssue(),'')
  assert.match(s.delayLimitNotice.value,/等待时间已调整为 9 分 43 秒/)
  Object.assign(s.delayAxis.value,{mode:'range',start:1,end:10,interval:0.5})
  s.limitDelayInput()
  await vue.nextTick()
  assert.equal(s.delayAxis.value.end,9.5)
  assert.equal(s.delayRequest.value.at(-1),9.5)
  assert.equal(s.delayRequest.value.length,18)
  assert.match(s.delayLimitNotice.value,/范围终点已调整为 9 分 30 秒/)
  assert.ok(s.delayRequest.value.every((v:number)=>v*60<=583))
  assert.ok(source.includes('@change="a.key==='))
 }finally{p.dispose()}
})

test('lists clamp excessive times without accepting invalid tokens or changing other axes',async()=>{
 const p=page()
 try{
  const s=p.state
  await new Promise(resolve=>setTimeout(resolve,240))
  Object.assign(s.delayAxis.value,{mode:'list',list:'0, 8:55, 10, 9:30'})
  s.limitDelayInput()
  assert.equal(s.delayAxis.value.list,'0, 8:55')
  assert.deepEqual(Array.from(s.delayRequest.value),[0,535/60])
  assert.equal(s.axes.value[5].start,10)
  s.delayAxis.value.list='bad, 10';s.limitDelayInput()
  assert.equal(s.delayAxis.value.list,'bad, 8:55')
  assert.notEqual(s.feedTimingIssue(),'')
 }finally{p.dispose()}
})

test('a new calculated ceiling reclamps a draft and clears old startup eligibility but preserves saved runs',async()=>{
 const p=page()
 try{
  const s=p.state
  await new Promise(resolve=>setTimeout(resolve,240))
  s.delayAxis.value.start=8;await vue.nextTick();p.ready()
  p.readWith(async()=>({data:{motion_seconds:120,margin_seconds:5,latest_seconds:475}}))
  s.speedB.value=50
  await vue.nextTick()
  s.limitDelayInput()
  assert.equal(s.delayAxis.value.start,8)
  await new Promise(resolve=>setTimeout(resolve,240))
  assert.equal(s.delayAxis.value.start,475/60)
  assert.equal(s.validatedKey.value,'')
  assert.equal(s.hotFeedConfirmed.value,false)
  assert.match(s.delayLimitNotice.value,/7 分 55 秒/)
  s.batch.value={batch_id:'saved',state:'completed'};s.delayAxis.value.start=10
  s.limitDelayInput()
  assert.equal(s.delayAxis.value.start,10)
 }finally{p.dispose()}
})


test('delay list whitespace never inserts a zero-time condition and incomplete lists are rejected',()=>{
 const axis={key:'delay',label:'delay',paths:[],value:0,mode:'list' as const,start:0,end:0,interval:1,list:'  2, 5:30  '}
 assert.deepEqual(testAutomation.delayValues(axis),[2,5.5])
 for(const list of ['', ' ', ',2', '2,'])assert.throws(()=>testAutomation.delayValues({...axis,list}))
})

test('delay ranges preserve whole-second precision even near the maximum hold time',()=>{
 const axis={key:'delay',label:'delay',paths:[],value:0,mode:'range' as const,start:86397/60,end:86399/60,interval:1/60,list:''}
 assert.deepEqual(testAutomation.delayValues(axis).map(v=>Math.round(v*60)),[86397,86398,86399])
})
