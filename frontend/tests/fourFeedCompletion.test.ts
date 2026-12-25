import assert from 'node:assert/strict'
import { test } from 'node:test'
import { view, moduleFromSource, plain, vue } from './helpers/sfc'
import * as multi from '../src/experiment/multiFeed'
import * as batch from '../src/experiment/batch'
import * as timing from '../src/experiment/testAutomation'
import * as history from '../src/experiment/guidedHistory'
import * as progress from '../src/experiment/guidedProgress'
import * as labels from '../src/experiment/guidedProgressLabels'
import * as document from '../src/experiment/document'
import * as devices from '../src/api/devices'

function storage() {
  const data=new Map<string,string>()
  return {data,localStorage:{getItem:(key:string)=>data.get(key)??null,setItem:(key:string,value:string)=>data.set(key,value),removeItem:(key:string)=>data.delete(key)}}
}

test('legacy guided drafts preserve unfinished fields and ranges while opening C/D selection',()=>{
  const axis=(start:any)=>({mode:'fixed',start,end:null,interval:null,list:''})
  const old={version:3,experimentName:'未完成',stage:1,microwaveMode:'constant_rate',axes:[axis(30),axis(40),
    {...axis(0.1),mode:'range',end:0.5,interval:0.1},axis(null),axis(100),axis(10),axis(2),axis(null)],
    fixed:[{key:'drainFlow',value:20}],priming:[{key:'prime_volume_a',value:1},{key:'source_available_a_ml',value:10}],
    initialization:[{direction:'Z',initialization_code:0},{direction:'Y',initialization_code:1}],speedA:100,speedB:null,repeats:2,
    primeHeatMinutes:0,turntableDripSeconds:5,drainDirection:'CW',cleanDirection:'CW'}
  const draft=multi.legacyGuidedMultiDraft(old)
  assert.equal(draft.lanes.length,4)
  assert.deepEqual(draft.lanes.map(l=>l.selected),[true,true,false,false])
  assert.deepEqual(draft.lanes[0]!.volumes,{...multi.makeAxis('A 路剂量','mL'),mode:'range',start:'0.1',end:'0.5',interval:'0.1',list:''})
  assert.equal(draft.lanes[1]!.volumes.start,'');assert.equal(draft.lanes[1]!.speed,'')
  assert.equal(draft.values.drain_flow,20);assert.equal(draft.direction.drain_direction,'CCW')
  assert.equal(draft.modeValues.constant_rate.start,'2')
  assert.equal(old.drainDirection,'CW')
})

test('saving a converted A/B draft preserves a separate four-lane draft and can be reopened',()=>{
  const store=storage()
  store.data.set(multi.legacyGuidedDraftKey,JSON.stringify(history.guidedHistoryDraft({axes:[[30],[35],[1],[2],[90],[10]]},'A/B')))
  store.data.set(multi.guidedMultiDraftKey,'other draft')
  const open=()=>view('views/ExperimentWizardPage.vue',{
    '../experiment/guidedProgress':progress,
    '../experiment/multiFeed':multi,'../experiment/batch':batch,'../experiment/testAutomation':timing,
    'vue-router':{useRoute:()=>({path:'/experiment/batch',query:{new:'1',draft:'ab'}}),useRouter:()=>({})},
  },{localStorage:store.localStorage,AbortController,setTimeout:()=>1,clearTimeout(){}},{standardGuided:true})
  const p=open()
  try {
    assert.equal(p.state.lanes[1].temps.start,'35')
    p.state.name.value='早期实验';p.state.saveDraft()
    assert.equal(store.data.get(multi.guidedMultiDraftKey),'other draft')
  } finally {p.dispose()}
  const restored=open()
  try {
    assert.equal(restored.state.name.value,'早期实验')
    assert.equal(restored.state.lanes[1].temps.start,'35')
  } finally {restored.dispose()}
})

test('ordinary guided form posts four initial feeds to guided API and keeps drafts separate',async()=>{
  const store=storage(),posts:any[]=[],routes:any[]=[]
  const p=view('views/ExperimentWizardPage.vue',{
    '../experiment/guidedProgress':progress,
    '../experiment/multiFeed':multi,'../experiment/batch':batch,'../experiment/testAutomation':timing,
    'vue-router':{useRoute:()=>({path:'/experiment/batch',query:{new:'1'}}),useRouter:()=>({replace:(r:any)=>routes.push(r)})},
    axios:{post:async(url:string,body:any)=>{posts.push({url,body:plain(body)});return {data:{batch_id:'normal',total_groups:1}}}},
  },{localStorage:store.localStorage,AbortController,setTimeout:()=>1,clearTimeout(){}},{standardGuided:true})
  try {
    const s=p.state
    assert.deepEqual(plain(s.lanes.slice(0,2).map((lane:any)=>({prime:lane.prime,available:lane.available,direction:lane.direction,code:lane.code,speed:lane.speed}))),[
      {prime:2,available:'',direction:'Z',code:0,speed:100},
      {prime:2,available:'',direction:'Z',code:0,speed:100},
    ])
    assert.equal(s.values.prime_cycles,2)
    assert.equal(s.values.prime_heat_minutes,0)
    assert.equal(s.values.prime_drain_flow,15)
    assert.equal(s.values.prime_drain_seconds,200)
    for(const lane of s.lanes){lane.selected=true;lane.temps.start='30';lane.volumes.start='0.1'}
    s.target.start='100';s.hold.start='10';s.mode.value='auto_power'
    s.saveDraft()
    assert.ok(store.data.has(multi.guidedMultiDraftKey));assert.ok(!store.data.has(multi.multiDraftKey))
    assert.deepEqual(plain(s.delayed.value),[])
    await s.preview()
    assert.equal(posts[0].url,'/api/guided/preview')
    assert.deepEqual(Object.keys(posts[0].body.lanes),['A','B','C','D'])
    for(const lane of Object.values(posts[0].body.lanes) as any[]) {
      assert.equal(lane.prime_volume_ml,2)
      assert.equal(lane.speed_hz,100)
      assert.deepEqual(lane.initialization,{direction:'Z',initialization_code:0})
    }
    assert.equal(posts[0].body.prime_cycles,2)
    assert.equal(posts[0].body.prime_heat_minutes,0)
    assert.equal(posts[0].body.prime_drain_flow,15)
    assert.equal(posts[0].body.prime_drain_seconds,200)
    assert.equal(posts[0].body.feed_order,undefined)
    assert.equal(posts[0].body.feed_margin_seconds,undefined)
    for(const lane of Object.values(posts[0].body.lanes) as any[])assert.equal(lane.hold_offsets_seconds,undefined)
    s.confirmed.value=s.plumbingConfirmed.value=s.primingConfirmed.value=s.initializationConfirmed.value=s.bottlesConfirmed.value=true
    await s.start()
    assert.equal(posts[1].url,'/api/guided/start')
    assert.equal(posts[1].body.hot_feed_confirmed,undefined)
    assert.deepEqual(plain(routes[0]),{path:'/experiment/batch',query:{resume:'1',batch_id:'normal'}})
    assert.ok(!store.data.has(multi.guidedMultiDraftKey))
  } finally {p.dispose()}
})

test('guided draft restore fills defaults over previously saved empty priming fields',()=>{
  const store=storage()
  const open=()=>view('views/ExperimentWizardPage.vue',{
    '../experiment/guidedProgress':progress,'../experiment/multiFeed':multi,'../experiment/batch':batch,'../experiment/testAutomation':timing,
    'vue-router':{useRoute:()=>({path:'/experiment/batch',query:{new:'1'}}),useRouter:()=>({})},
  },{localStorage:store.localStorage,AbortController,setTimeout:()=>1,clearTimeout(){}},{standardGuided:true})
  const first=open()
  try {
    first.state.lanes[0].prime='';first.state.lanes[0].direction='';first.state.lanes[0].code=''
    first.state.values.prime_cycles='';first.state.values.prime_heat_minutes='';first.state.values.prime_drain_flow='';first.state.values.prime_drain_seconds=''
    first.state.saveDraft()
  } finally {first.dispose()}
  const restored=open()
  try {
    assert.equal(restored.state.lanes[0].prime,2)
    assert.equal(restored.state.lanes[0].direction,'Z')
    assert.equal(restored.state.lanes[0].code,0)
    assert.equal(restored.state.values.prime_cycles,2)
    assert.equal(restored.state.values.prime_heat_minutes,0)
    assert.equal(restored.state.values.prime_drain_flow,15)
    assert.equal(restored.state.values.prime_drain_seconds,200)
  } finally {restored.dispose()}
})

test('combined history shows and reuses initial C/D feeds with their original settings',async()=>{
  const store=storage(),routes:any[]=[]
  const p=view('views/GuidedEntryPage.vue',{
    '../experiment/multiFeed':multi,'../experiment/testAutomation':timing,'../experiment/guidedHistory':history,'../experiment/guidedProgress':progress,
    'vue-router':{useRoute:()=>({query:{view:'history'}}),useRouter:()=>({push:(r:any)=>routes.push(r)})},
    axios:{get:async()=>({data:{state:'idle'}})},
  },{localStorage:store.localStorage})
  try {
    const request={microwave_mode:'auto_power',reaction_axes:[[100],[10]],lanes:Object.fromEntries(['C','D'].map(k=>[k,{
      temperatures:[30],volumes_ml:[0.1],speed_hz:200,prime_volume_ml:1,available_ml:20,initialization:{direction:'Z',initialization_code:0}}]))}
    p.state.detail.value={batch_id:'normal',experiment_name:'普通四路',request,total_groups:1,
      groups:[{index:1,state:'completed',parameters:[30,30,0.1,0.1,100,10]}]}
    assert.deepEqual(plain(p.state.laneKeys.value),['C','D'])
    assert.equal(p.state.groups.value[0].parameters[4],100)
    assert.equal(p.state.commonValue('speed_c'),200)
    await p.state.reuseConditions()
    const draft=JSON.parse(store.data.get(multi.guidedMultiDraftKey)!)
    assert.deepEqual(draft.lanes.filter((l:any)=>l.selected).map((l:any)=>[l.key,l.phase]),[['C','initial'],['D','initial']])
    assert.deepEqual(plain(routes[0]),{path:'/experiment/batch',query:{new:'1'}})
    assert.ok(!store.data.has(multi.multiDraftKey))
  } finally {p.dispose()}
})

for(const waitType of ['heater_pair_reached','heater_pair_stable'])test(`editor retains 1–4 distinct heater targets for ${waitType}`,async()=>{
  const p=view('views/ExperimentEditor.vue',{
    '../experiment/document':document,'../experiment/catalog':moduleFromSource('experiment/catalog.ts',{'../api/devices':devices}),
    '../api/devices':{devicesApi:{}},'../api/experimentEditor':{editorApi:{}},
  })
  try {
    const s=p.state
    s.changeSource(`name: 四路等待\nsteps:\n  - id: heat\n    type: wait\n    wait: {type: ${waitType}, timeout: 3600${waitType==='heater_pair_stable'?', seconds: 30, tolerance: 5':''}, targets: [{device_id: heater1, target_temperature: 30}]}\n`)
    await vue.nextTick()
    for(let i=1;i<4;i++){
      s.addHeaterTarget();await vue.nextTick()
      s.set(['steps',0,'wait','targets',i],{device_id:'heater'+(i+1),target_temperature:30+i});await vue.nextTick()
    }
    assert.equal(s.heaterTargets.value.length,4)
    assert.deepEqual(plain(s.localErrors.value),[])
    s.addHeaterTarget();await vue.nextTick();assert.equal(s.heaterTargets.value.length,4)
    s.set(['steps',0,'wait','targets',3,'device_id'],'heater3');await vue.nextTick()
    assert.ok(s.localErrors.value.some((e:string)=>e.includes('重复')))
    for(let i=3;i>0;i--){s.removeHeaterTarget(i);await vue.nextTick()}
    s.removeHeaterTarget(0);await vue.nextTick();assert.equal(s.heaterTargets.value.length,1)
    assert.deepEqual(plain(s.localErrors.value),[])
    assert.equal(document.inspectSource(s.source.value).doc!.toJS().steps[0].wait.targets[0].device_id,'heater1')
  } finally {p.dispose()}
})

test('four-feed progress keeps stale readings, cleanup and recovery distinct from completion',async()=>{
  let offline=false
  const data:any={batch_id:'demo',state:'running',progress:{activity:{wait_type:'heater_pair_reached'}}}
  const p=view('views/ExperimentWizardPage.vue',{
    '../experiment/guidedProgress':progress,'../experiment/multiFeed':multi,
    '../experiment/batch':batch,'../experiment/testAutomation':timing,
    'vue-router':{useRoute:()=>({path:'/experiment/batch/multi',query:{batch_id:'demo'}}),useRouter:()=>({})},
    axios:{get:async()=>{if(offline)throw Error('offline');return {data:{...data}}}},
  },{localStorage:storage().localStorage,AbortController,setTimeout:()=>1,clearTimeout(){}})
  try {
    const s=p.state
    await s.refresh()
    assert.equal(s.artwork.value,'warming')
    data.cleanup_pending=true;data.cleanup_required=true
    await s.refresh()
    assert.equal(s.stateLabel.value,'运行中')
    assert.equal(s.artwork.value,'warming')
    data.state='paused';await s.refresh();assert.equal(s.stateLabel.value,'已暂停')
    data.state='completed';data.cleanup_pending=true;await s.refresh()
    assert.equal(s.stateLabel.value,'清理未确认')
    data.cleanup_pending=true;data.cleanup_required=false;data.recovery_required=true;await s.refresh()
    assert.equal(s.stateLabel.value,'等待现场恢复')
    data.cleanup_pending=false;data.recovery_required=false;await s.refresh();assert.equal(s.artwork.value,'complete')
    offline=true;await s.refresh();assert.equal(s.stateLabel.value,'状态未知')
    assert.equal(s.artwork.value,'offline')
    offline=false;await s.refresh();assert.equal(s.stateLabel.value,'已完成')
    assert.equal(s.artwork.value,'complete')
    s.artNow.value=s.artReceived.value+6001
    assert.equal(s.stateLabel.value,'状态未知')
  } finally {p.dispose()}
})

test('progress panel does not call a recovery lock unconfirmed cleanup',()=>{
  const p=view('components/ExperimentProgressPanel.vue',{
    '../experiment/guidedProgress':progress,
    '../experiment/multiFeed':multi,
    '../experiment/guidedProgressLabels':labels,
  }, {}, {
    batch:{batch_id:'demo',state:'failed',recovery_required:true,cleanup_pending:true,cleanup_required:false},
    runId:'demo',
  })
  try {
    assert.equal(p.state.cleanupUnconfirmed.value,false)
    assert.equal(p.state.computedStateLabel.value,'等待现场恢复')
    assert.equal(p.state.statusTone.value,'interrupted')
  } finally {p.dispose()}
})

test('progress panel ignores normal active cleanup ownership',()=>{
  const p=view('components/ExperimentProgressPanel.vue',{
    '../experiment/guidedProgress':progress,
    '../experiment/multiFeed':multi,
    '../experiment/guidedProgressLabels':labels,
  }, {}, {
    batch:{batch_id:'demo',state:'running',cleanup_pending:true,cleanup_required:true},
    runId:'demo',
  })
  try {
    assert.equal(p.state.cleanupUnconfirmed.value,false)
    assert.equal(p.state.computedStateLabel.value,'执行中')
  } finally {p.dispose()}
})
