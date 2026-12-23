import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testHistoryGroups } from '../src/experiment/testAutomation'
import * as multiFeed from '../src/experiment/multiFeed'
import * as testAutomation from '../src/experiment/testAutomation'
import * as history from '../src/experiment/guidedHistory'
import * as progress from '../src/experiment/guidedProgress'
import { view, plain } from './helpers/sfc'

function request() {
  return {feed_order:'multi',experiment_name:'四路历史',microwave_mode:'constant_rate',reaction_axes:[[100],[10],[2]],
    lanes:{A:{temperatures:[30],volumes_ml:[0.1,0.2],speed_hz:100,prime_volume_ml:1,available_ml:10,
      initialization:{direction:'Z',initialization_code:0},hold_offsets_seconds:null},
    D:{temperatures:[40],volumes_ml:[0.3],speed_hz:200,prime_volume_ml:1.5,available_ml:15,
      initialization:{direction:'Y',initialization_code:1},hold_offsets_seconds:[300,535]}},
    repeats:2,feed_margin_seconds:5,prime_cycles:1,drain_direction:'CW',clean_direction:'CW',syringe_timeout:180,
    hot_feed_confirmed:true,plumbing_confirmed:true,priming_batch_id:'old-run'}
}

test('four-feed historical rows retain execution conditions and reaction axes',()=>{
  const parameters=[30,31,32,33,0.1,0.2,0.3,0.4,100,10,2]
  const request={feed_order:'multi',microwave_mode:'constant_rate',lanes:{A:{},B:{},C:{},D:{}}}
  const groups=testHistoryGroups({batch_id:'multi',total_groups:1,request,groups:[
    {index:1,state:'completed',parameters,lane_conditions:{A:{temperature:30,volume_ml:0.1,hold_offset_seconds:null}}},
  ]},null)
  assert.deepEqual(groups[0]!.parameters,parameters)
  assert.equal(groups[0]!.conditionSource,'执行记录中的设定条件')
})

test('reuse preserves selected lanes and exact seconds without copying old execution approval',()=>{
  const original=request(),draft=multiFeed.multiHistoryDraft(original,'四路历史')
  assert.deepEqual(draft.lanes.filter(l=>l.selected).map(l=>l.key),['A','D'])
  assert.deepEqual(multiFeed.axisValues(draft.lanes[0]!.volumes),[0.1,0.2])
  assert.deepEqual(multiFeed.axisValues(draft.lanes[3]!.times,true),[300,535])
  assert.equal(draft.lanes[3]!.direction,'Y')
  assert.equal(draft.values.repeats,2)
  assert.equal(draft.values.syringe_timeout,180)
  assert.equal(draft.direction.drain_direction,'CCW')
  assert.equal('hot_feed_confirmed' in draft.values,false)
  assert.equal('priming_batch_id' in draft.values,false)
  assert.equal(original.priming_batch_id,'old-run')
})

test('entry routes four-feed reuse to the four-feed draft and blocks reuse during recovery',async()=>{
  const storage=new Map<string,string>(),routes:any[]=[]
  let current:any={state:'idle'}
  const p=view('views/GuidedEntryPage.vue',{
    '../experiment/multiFeed':multiFeed,'../experiment/testAutomation':testAutomation,
    '../experiment/guidedHistory':history,'../experiment/guidedProgress':progress,
    'vue-router':{useRoute:()=>({query:{view:'history'}}),useRouter:()=>({push:(r:any)=>routes.push(r)})},
    axios:{get:async()=>({data:current})},
  },{localStorage:{getItem:(key:string)=>storage.get(key)??null,setItem:(key:string,value:string)=>storage.set(key,value),removeItem:(key:string)=>storage.delete(key)}})
  try {
    p.state.detail.value={batch_id:'saved',experiment_name:'四路历史',request:request()}
    await p.state.reuseConditions()
     assert.deepEqual(plain(routes[0]),{path:'/experiment/batch',query:{new:'1',mode:'flex',draft:'multi'}})
    const draft=JSON.parse(storage.get(multiFeed.multiDraftKey)!)
    assert.deepEqual(draft.lanes.filter((l:any)=>l.selected).map((l:any)=>l.key),['A','D'])
    assert.deepEqual(plain(p.state.commonFields.value.slice(0,2).map((f:any)=>p.state.commonValue(f.key))),[100,200])
    current={state:'failed',recovery_required:true}
    await p.state.reuseConditions()
    assert.equal(routes.length,1)
    assert.match(p.state.detailError.value,/恢复事项/)
  } finally {p.dispose()}
})
