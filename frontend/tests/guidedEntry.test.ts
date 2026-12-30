import * as timing from '../src/experiment/testAutomation'
import * as multiFeed from '../src/experiment/multiFeed'
import * as collection from '../src/experiment/guidedCollection'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { compileScript, parse } from '@vue/compiler-sfc'
import ts from 'typescript'
import * as vue from 'vue'
import * as progress from '../src/experiment/guidedProgress'
import * as history from '../src/experiment/guidedHistory'
const source=readFileSync(new URL('../src/views/GuidedEntryPage.vue',import.meta.url),'utf8')
const compiled=ts.transpileModule(compileScript(parse(source).descriptor,{id:'entry-test'}).content,{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText
function page(){
 const route=vue.reactive({path:'/experiment/batch',query:{} as any}),calls:string[]=[],stored=new Map<string,string>()
 let records:any[]=[],current:any={state:'idle'},confirm=false
 const flexible={records:[] as any[],current:{state:'idle'} as any},failed=new Set<string>()
 const details:Record<string,any>={},plans:Record<string,any>={}
 let runs:any[]=[],failPlan=false
 const imports:Record<string,any>={
  vue:{...vue,onMounted:()=>{},onUnmounted:()=>{}},
  'vue-router':{useRoute:()=>route,useRouter:()=>({push:async(v:any)=>{route.path=typeof v==='string'?v:v.path;route.query=typeof v==='string'?{}:v.query},replace:async(v:any)=>{route.query=v.query}})},
  axios:{get:async(url:string,options?:any)=>{calls.push(url);if(failed.has(url))throw Error('unavailable');if(url==='/api/test-automation/current')return{data:await flexible.current};if(url==='/api/test-automation/batches')return{data:flexible.records};if(url.endsWith('/current'))return{data:current};if(url.endsWith('/batches'))return{data:records};if(url.endsWith('/runs')){const batchId=options?.params?.batch_id;assert.ok(batchId,'history summaries must be batch-filtered');const batch=details[batchId];const ids=[batch?.priming?.run_id,...(batch?.groups||[]).map((g:any)=>g.run_id)];return{data:runs.filter(r=>r.metadata?.batch_id===batchId||ids.includes(r.run_id))}};if(url.includes('/history/runs/')){const run=runs.find(r=>r.run_id===decodeURIComponent(url.split('/').pop()!));if(!run)throw Error('missing run');return{data:run}};if(url.endsWith('/plan')){if(failPlan)throw Error('missing');return{data:plans[url.split('/')[3]!]}};return{data:details[url.split('/')[3]!]}}},
  'element-plus':{ElMessageBox:{confirm:async()=>{if(!confirm)throw 'cancel'}}},
  './ExperimentWizardPage.vue':{},'../experiment/testAutomation':timing,'../experiment/multiFeed':multiFeed,'../components/BatchHistoryCharts.vue':{},'../experiment/guidedProgress':progress,'../experiment/guidedCollection':collection,'../experiment/guidedHistory':history,
 }
 const exports:any={},scope=vue.effectScope()
 runInNewContext(compiled,{exports,localStorage:{getItem:(k:string)=>stored.get(k)||null,setItem:(k:string,v:string)=>stored.set(k,v),removeItem:(k:string)=>stored.delete(k)},require:(name:string)=>{assert.ok(name in imports,name);return imports[name]}})
 const state=scope.run(()=>exports.default.setup({}, {expose:()=>{}}))
 return{state,route,calls,stored,details,plans,failed,flexible,setRecords:(v:any[])=>{records=v},setCurrent:(v:any)=>{current=v},setRuns:(v:any[])=>{runs=v},failPlan:()=>{failPlan=true},confirm:()=>{confirm=true},dispose:()=>scope.stop()}
}
test('entry honors active, recovery, cleanup and persistence barriers without sending control',async()=>{
 const p=page()
 try{for(const current of [{state:'running'},{state:'paused',phase:'ready'},{state:'failed',recovery_required:true},{state:'completed',cleanup_pending:true},{state:'failed',persistence_status:'error'}]){
  p.setCurrent(current);await p.state.load();assert.equal(p.state.attention.value,true);await p.state.create();assert.equal(p.route.query.new,undefined)
 }assert.ok(p.calls.every(url=>url.endsWith('/current')||url.endsWith('/batches')))}finally{p.dispose()}
})

test('history shows recorded conditions before plans and keeps unexecuted groups explicitly planned',async()=>{
 const p=page();try{
  p.details.B={batch_id:'B',total_groups:4,request:{axes:[[30],[31],[2],[3],[70,80,90,100],[10]],repeats:1},groups:[
   {index:1,state:'completed',parameters:[35,36,1,2,72,11]},
   {index:2,state:'failed',parameters:[30,31,2,3,80,10]},
  ]}
  p.plans.B={batch_id:'B',recipes:[{metadata:{sample_index:3,guided_parameters:[30,31,2,3,95,12]}}]}
  await p.state.readDetail('B')
  const groups=p.state.groups.value
  assert.equal(groups[0].parameters[4],72);assert.match(groups[0].conditionSource,/执行记录/)
  assert.equal(groups[1].parameters[4],80);assert.equal(groups[1].state,'failed')
  assert.equal(groups[2].parameters[4],95);assert.match(groups[2].conditionSource,/计划.*未执行/)
  assert.equal(groups[3].parameters[4],100);assert.equal(groups[3].run_id,undefined)
  p.plans.B={batch_id:'wrong',recipes:[{metadata:{sample_index:3,guided_parameters:[1,1,1,1,1,1]}}]}
  await p.state.readDetail('B');assert.equal(p.state.groups.value[2].parameters[4],90)
 }finally{p.dispose()}
})

test('missing historical conditions stay unknown and repeated plans retain group order',()=>{
 const batch={batch_id:'B',total_groups:5,request:{axes:[[30],[30],[2],[2],[70,80],[10]],repeats:2},groups:[]}
 assert.deepEqual(history.guidedHistoryGroups(batch,null).map(g=>g.parameters?.[4]),[70,70,80,80,undefined])
 assert.equal(history.guidedHistoryGroups({total_groups:1},null)[0]!.conditionSource,'条件未记录')
})

test('history reuse replaces a draft only after confirmation and copies input without execution identity',async()=>{
 const p=page();try{
  const request={axes:[[30],[30],[2],[2],[70,80],[10]],repeats:2,experiment_name:'旧名称',prime_drain_seconds:200,
   plumbing_confirmed:true,bottles_confirmed:true,priming_batch_id:'old',sample_id:'old-sample'}
  p.details.B={batch_id:'B',experiment_name:'旧名称',request,total_groups:4,groups:[]}
  await p.state.readDetail('B');p.stored.set(multiFeed.guidedMultiDraftKey,'existing');p.stored.set('heat.guided-draft.v1','separate')
  await p.state.reuseConditions();assert.equal(p.stored.get(multiFeed.guidedMultiDraftKey),'existing')
  p.confirm();await p.state.reuseConditions()
  const draft=JSON.parse(p.stored.get(multiFeed.guidedMultiDraftKey)!)
  assert.equal(p.route.query.new,'1');assert.equal(p.stored.get('heat.guided-draft.v1'),'separate')
  assert.deepEqual(draft.lanes.filter((l:any)=>l.selected).map((l:any)=>l.key),['A','B']);assert.equal(draft.target.list,'70, 80');assert.equal(draft.values.prime_drain_seconds,200)
  for(const key of ['experiment_name','plumbing_confirmed','bottles_confirmed','priming_batch_id','sample_id'])assert.equal(draft.values[key],undefined)
  assert.equal(request.plumbing_confirmed,true)
  assert.ok(p.calls.every(url=>url.startsWith('/api/guided/')||url==='/api/test-automation/current'||url==='/api/experiments/history/runs'))
 }finally{p.dispose()}
})

test('history reuse rechecks current execution and leaves draft intact if a batch needs attention',async()=>{
 for(const current of [{state:'running'},{state:'failed',recovery_required:true},{state:'failed',cleanup_required:true},{state:'failed',persistence_status:'error'}]){
  const p=page();try{
   p.details.B={batch_id:'B',request:{axes:[[30],[30],[2],[2],[70],[10]]},total_groups:1}
   await p.state.readDetail('B');p.confirm();p.stored.set('heat.guided-draft.v1','existing');p.setCurrent(current)
   await p.state.reuseConditions()
   assert.equal(p.stored.get('heat.guided-draft.v1'),'existing');assert.equal(p.route.query.new,undefined)
   assert.match(p.state.detailError.value,/恢复事项/)
  }finally{p.dispose()}
 }
})
test('new experiment replaces only a confirmed multi-feed draft and opens the unified form',async()=>{
 const p=page();try{
  for(const key of [multiFeed.multiDraftKey,multiFeed.guidedMultiDraftKey,timing.testDraftKey,multiFeed.legacyGuidedDraftKey])p.stored.set(key,'draft')
  p.state.checkDraft();assert.equal(p.state.drafts.value.length,4)
  await p.state.create();assert.equal(p.stored.size,4);assert.equal(p.route.path,'/experiment/batch')
  p.confirm();await p.state.create();assert.equal(p.stored.size,3);assert.ok(!p.stored.has(multiFeed.multiDraftKey))
   assert.equal(p.route.path,'/experiment/batch');assert.equal(p.route.query.mode,'flex');assert.equal(p.route.query.draft,'multi')
 }finally{p.dispose()}
})

test('combined history sorts and deduplicates by ID and never selects an unrelated deep link',async()=>{
 const p=page();try{
  const first={batch_id:'a',created_at:'2026-11-30T12:59:00Z'},second={batch_id:'b',created_at:'2026-12-01T01:00:00+08:00'}
  p.setRecords([first]);p.flexible.records=[second,first];await p.state.load()
  assert.equal(p.state.records.value.map((r:any)=>r.batch_id).join(','),'b,a')
  p.route.query={view:'history',batch_id:'gone'};await p.state.load()
  assert.equal(p.state.detail.value,null);assert.match(p.state.detailError.value,/指定批次/)
  assert.ok(!p.calls.includes('/api/guided/b'))
 }finally{p.dispose()}
})

test('partial failures retain actionable results and prevent any new setup',async()=>{
 const p=page();try{
  p.flexible.current={batch_id:'f',state:'paused',request:{feed_order:'multi',lanes:{D:{}}}}
  p.failed.add('/api/guided/current');p.failed.add('/api/test-automation/batches')
  p.setRecords([{batch_id:'a'}]);await p.state.load();assert.ok(p.state.error.value)
  assert.equal(p.state.records.value[0].batch_id,'a');assert.equal(p.state.pending.value.length,1)
  await p.state.create();assert.equal(p.route.path,'/experiment/batch')
   await p.state.openCurrent(p.state.pending.value[0]);assert.equal(p.route.path,'/experiment/batch');assert.equal(p.route.query.mode,'flex');assert.equal(p.route.query.batch_id,'f')
 }finally{p.dispose()}
})

test('both current sources route to the matching multi or dual control page',async()=>{
 for(const [source,request,path,marker,id] of [
  ['guided',{},'/experiment/batch',undefined,'B'],
  ['guided',{axes:[[30],[31],[2],[3],[70],[10]]},'/experiment/batch',undefined,'B'],
  ['guided',{lanes:{B:{}}},'/experiment/batch',undefined,'B'],
   ['test-automation',{feed_order:'AB'},'/experiment/batch','flex','B'],
   ['test-automation',{feed_order:'multi',lanes:{B:{}}},'/experiment/batch','flex','B'],
 ] as const){
  const p=page();try{
   p.setCurrent({state:'running',batch_id:'B',request});p.flexible.current={state:'interrupted',recovery_required:true,batch_id:'B',request}
   await p.state.load();assert.equal(p.state.pending.value.length,2)
   await p.state.openCurrent(p.state.pending.value.find((v:any)=>v.source===source))
    assert.equal(p.route.path,path);assert.equal(p.route.query.mode,marker);assert.equal(p.route.query.batch_id,id)
   if(path==='/experiment/batch')assert.equal(p.route.query.resume,'1')
  }finally{p.dispose()}
 }
})

test('old sequential conditions retain order, timing, draft destination and cross-mode barriers',async()=>{
 const p=page();try{
  const request={axes:[[30],[31],[2],[3],[70],[10]],repeats:1,feed_order:'BA',feed_anchor:'hold',delays_minutes:[2,3],hot_feed_confirmed:true}
  p.details.B={batch_id:'B',request,total_groups:2};await p.state.readDetail('B')
  assert.equal(p.state.groups.value[1].delay_minutes,3)
  p.flexible.current={state:'stopped',cleanup_required:true};await p.state.reuseConditions()
  assert.equal(p.stored.size,0);assert.match(p.state.detailError.value,/恢复事项/)
  p.flexible.current={state:'idle'};await p.state.load();await p.state.readDetail('B');await p.state.reuseConditions()
  const saved=JSON.parse(p.stored.get(timing.testDraftKey)!).request
  assert.equal(saved.feed_order,'BA');assert.equal(saved.feed_anchor,'hold');assert.deepEqual(saved.delays_minutes,[2,3])
   assert.equal(saved.hot_feed_confirmed,undefined);assert.equal(p.route.query.mode,'flex');assert.equal(p.route.query.timing,'1')
 }finally{p.dispose()}
})

test('late idle results cannot clear a newer recovery state',async()=>{
 const p=page();try{
  let resolve!:(v:any)=>void
  p.flexible.current=new Promise(r=>resolve=r);const stale=p.state.load()
  p.flexible.records=[{batch_id:'active',state:'completed'}]
  p.flexible.current={batch_id:'active',state:'failed',recovery_required:true};await p.state.load()
  resolve({state:'idle'});await stale;assert.ok(p.state.attention.value)
  assert.equal(p.state.recent.value[0].state,'failed')
 }finally{p.dispose()}
})
test('batch detail keeps parameters and partial/failed priming even with no executed groups',async()=>{
 const p=page();try{
  const batch={batch_id:'B',experiment_name:'同名批次',state:'failed',request:{axes:[[30]],prime_cycles:2},total_groups:3,groups:[],priming:{status:'failed',run_id:'prime'}}
  p.details.B=batch;p.plans.B={batch_id:'B',request:batch.request,priming:{},recipes:[]};p.setRuns([{run_id:'prime',status:'failed'},{run_id:'unrelated',experiment_name:'同名批次'}])
  await p.state.readDetail('B');assert.equal(p.state.detail.value.batch_id,'B');assert.equal(p.state.related.value.length,1);assert.equal(p.state.related.value[0].run_id,'prime');assert.equal(p.state.groups.value.length,3);assert.equal(p.state.groups.value[2].state,'pending')
  p.failPlan();await p.state.readDetail('B');assert.equal(p.state.detail.value.priming.status,'failed');assert.match(p.state.detailError.value,/快照/)
 }finally{p.dispose()}
})

test('batch history preserves bottle associations and distinguishes collection from final homing',async()=>{
 const p=page();try{
  const group={index:1,state:'completed',sample_id:'B_S001',bottle_number:1,collection_status:'collected',run_id:'R'}
  p.details.B={batch_id:'B',state:'failed',total_groups:1,groups:[group],finalization:{status:'failed',error:'回零失败'},turntable:{current_bottle:null,target_bottle:1},turntable_events:[{operation:'homing'}]}
  p.plans.B={batch_id:'B',request:{},priming:{},recipes:[]};p.setRuns([{run_id:'R',metadata:{batch_id:'B'}}])
  await p.state.readDetail('B')
  assert.equal(p.state.finalizationFailed.value,true);assert.equal(p.state.groups.value[0].bottle_number,1);assert.equal(p.state.groups.value[0].collection_status,'collected')
  p.details.B.groups=[{...group,state:'failed',collection_status:'possibly_partial',collection_error:'排液中断'}]
  await p.state.readDetail('B')
  assert.equal(p.state.finalizationFailed.value,false);assert.equal(p.state.groups.value[0].collection_status,'possibly_partial');assert.equal(p.state.groups.value[0].collection_error,'排液中断')
  assert.ok(p.calls.every(url=>url.startsWith('/api/guided/')||url==='/api/experiments/history/runs'))
 }finally{p.dispose()}
})

test('opening a batch requests filtered summaries and reports missing linked logs',async()=>{
 const p=page();try{
  p.details.B={batch_id:'B',groups:[{index:1,run_id:'R'},{index:2,run_id:'missing'}],priming:{run_id:'prime'}}
  p.plans.B={batch_id:'B'}
  p.setRuns([{run_id:'R',status:'completed'},{run_id:'prime',status:'completed'},{run_id:'unrelated'}])
  await p.state.readDetail('B')
  assert.equal(p.state.related.value.length,2)
  assert.match(p.state.detailError.value,/missing/)
  assert.equal(p.calls.filter(url=>url==='/api/experiments/history/runs').length,1)
  assert.ok(!p.calls.some(url=>url.endsWith('/unrelated')))
 }finally{p.dispose()}
})
