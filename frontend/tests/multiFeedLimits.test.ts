import * as progress from '../src/experiment/guidedProgress'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { view, deferred, plain, vue } from './helpers/sfc'
import * as multiFeed from '../src/experiment/multiFeed'
import * as batch from '../src/experiment/batch'
import * as testAutomation from '../src/experiment/testAutomation'

test('delay inputs clamp to the latest second and merge equivalent list times',()=>{
  const axis=multiFeed.makeAxis('C 路','分钟')
  axis.start='10'
  assert.equal(multiFeed.limitFeedAxis(axis,570),true)
  assert.equal(axis.start,'9.5')
  assert.deepEqual(multiFeed.axisValues(axis,true),[570])
  axis.mode='list';axis.list='5, 9.5, 9:30, 10, 15'
  multiFeed.limitFeedAxis(axis,570)
  assert.deepEqual(multiFeed.axisValues(axis,true),[300,570])
  axis.list='5, invalid, 10'
  multiFeed.limitFeedAxis(axis,535)
  assert.match(axis.list,/invalid/)
  assert.throws(()=>multiFeed.axisValues(axis,true))
})

test('range limits preserve whole-second intervals and handle a zero latest time',()=>{
  const axis=multiFeed.makeAxis('D 路','分钟')
  Object.assign(axis,{mode:'range',start:'1',end:'10',interval:'0.5'})
  multiFeed.limitFeedAxis(axis,583)
  assert.equal(axis.end,'9.5')
  assert.equal(multiFeed.axisValues(axis,true).at(-1),570)
  Object.assign(axis,{start:'10',end:'15',interval:'0.5'})
  multiFeed.limitFeedAxis(axis,535)
  assert.deepEqual(multiFeed.axisValues(axis,true),[535])
  multiFeed.limitFeedAxis(axis,0)
  assert.deepEqual(multiFeed.axisValues(axis,true),[0])
})

function page(query:Record<string,string>={}) {
  const calls:any[]=[],posts:any[]=[],timers=new Map<number,()=>void>()
  let timerId=0
  let get=(params:any):Promise<any>=>Promise.resolve({data:{motion_seconds:30,margin_seconds:params.margin,latest_seconds:params.hold*60-30-params.margin}})
  const p=view('views/ExperimentWizardPage.vue',{
    '../experiment/guidedProgress':progress,
    '../experiment/multiFeed':multiFeed,'../experiment/batch':batch,'../experiment/testAutomation':testAutomation,
    'vue-router':{useRoute:()=>({query}),useRouter:()=>({push(){},replace(){}})},
    axios:{get:async(url:string,{params,signal}:any)=>{calls.push({url,params,signal});return get(params)},post:async(...args:any[])=>{posts.push(args);return {data:{total_groups:1}}}},
  },{AbortController,setTimeout:(fn:()=>void)=>{timers.set(++timerId,fn);return timerId},clearTimeout:(id:number)=>timers.delete(id)})
  const s=p.state
  s.lanes[2].selected=true;s.lanes[2].phase='hold';s.lanes[2].volumes.start='2.5';s.lanes[2].times.start='10'
  s.hold.start='10';s.values.feed_margin_seconds=0
  return {...p,calls,posts,readWith:(fn:typeof get)=>{get=fn},calculate:async()=>{
    const callbacks=[...timers.values()];timers.clear();callbacks.forEach(fn=>fn())
    await new Promise(resolve=>setImmediate(resolve));await vue.nextTick()
  }}
}

test('four-feed page computes each active delayed lane from the largest dose and shortest hold',async()=>{
  const p=page(),s=p.state
  try {
    Object.assign(s.lanes[2].volumes,{mode:'list',list:'1, 2.5'})
    Object.assign(s.hold,{mode:'list',list:'10, 15'})
    Object.assign(s.lanes[3],{selected:true,phase:'hold',speed:200})
    s.lanes[3].volumes.start='1';s.lanes[3].times.start='10'
    await p.calculate()
    assert.deepEqual(plain(p.calls.map(c=>c.params)),[
      {lane:'C',volume:2.5,hold:10,speed:100,margin:0,timeout:120},
      {lane:'D',volume:1,hold:10,speed:200,margin:0,timeout:120},
    ])
    assert.equal(s.lanes[2].times.start,'9.5')
    assert.match(s.feedWindows.value.C.notice,/已自动调整/)
    s.lanes[2].times.start='10';s.limitFeedTimes()
    assert.equal(s.lanes[2].times.start,'9.5')
    s.hold.mode='fixed';s.hold.start='5'
    assert.equal(s.feedWindows.value.C.window,null)
    await p.calculate()
    assert.equal(s.lanes[2].times.start,'4.5')
    s.values.syringe_timeout=180
    await p.calculate()
    assert.equal(p.calls.at(-1).params.timeout,180)
    s.lanes[3].selected=false
    await p.calculate()
    assert.equal(s.feedWindows.value.D,undefined)
  } finally { p.dispose() }
})

test('stale estimates cannot clamp edited values, and pending or failed estimates block preview',async()=>{
  const p=page(),s=p.state,old=deferred()
  try {
    p.readWith(()=>old.promise)
    await p.calculate()
    await s.preview()
    assert.equal(p.posts.length,0)
    assert.match(s.error.value,/正在计算/)
    s.lanes[2].speed=200
    assert.equal(p.calls[0].signal.aborted,true)
    p.readWith(async()=>({data:{motion_seconds:15,margin_seconds:0,latest_seconds:585}}))
    await p.calculate()
    assert.equal(s.lanes[2].times.start,'9.75')
    old.resolve({data:{motion_seconds:120,margin_seconds:0,latest_seconds:480}})
    await new Promise(resolve=>setImmediate(resolve))
    assert.equal(s.lanes[2].times.start,'9.75')
    s.lanes[2].speed=300
    p.readWith(async()=>{throw {response:{data:{detail:'保温时间不足'}}}})
    await p.calculate();await s.preview()
    assert.equal(p.posts.length,0)
    assert.match(s.error.value,/C 路：保温时间不足/)
    assert.equal(s.lanes[2].times.start,'9.75')
  } finally { p.dispose() }
})

test('clamping invalidates a previous preview, and running batches are never adjusted',async()=>{
  const p=page(),s=p.state
  try {
    await p.calculate()
    s.lanes[2].times.start='10';s.plan.value={};s.confirmed.value=true
    s.limitFeedTimes()
    assert.equal(s.plan.value,null)
    assert.equal(s.confirmed.value,false)
  } finally { p.dispose() }
  const running=page({batch_id:'saved'})
  try {
    await running.calculate();running.state.limitFeedTimes()
    assert.equal(running.calls.length,0)
    assert.equal(running.state.lanes[2].times.start,'10')
  } finally { running.dispose() }
})
