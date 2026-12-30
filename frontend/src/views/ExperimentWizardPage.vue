<template>
  <div class="guided" :data-bloom="artwork">
    <header><h2>{{ runId ? '实验进度' : '新建实验' }}</h2><el-button @click="router.push(entryPath)">返回实验入口</el-button></header>
    <nav v-if="!runId" aria-label="实验步骤"><button v-for="(title,i) in stages" :key="title" :class="{active:stage===i, visited:i<stage}" :aria-current="stage===i?'step':undefined" :disabled="i>stage || busy" @click="go(i)"><b>{{ i+1 }}</b><svg class="step-icon" viewBox="0 0 24 24" aria-hidden="true"><path :d="i<stage?'M5 12l4 4L19 6':setupIcons[i]" /></svg>{{ title }}</button></nav>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="exportError" class="error" role="alert">{{ exportError }}</p>
    <ExperimentProgressPanel v-if="runId" :batch="batch" :run-id="runId" :stale="statusExpired" :read-error="readError" :stop-error="stopError" :busy="busy" :stopping="stopping" :state-label="stateLabel" :entry-path="entryPath" :exporting="exporting" @export="exportRecords" @control="control" />
    <form v-else class="layout" @submit.prevent="advance" @change="limitFeedTimes">
      <main><section>
        <h3>{{ stages[stage] }}</h3>
        <template v-if="stage===0">
          <label>实验名称<input v-model.trim="name" required maxlength="80" placeholder="请输入实验名称"></label>
          <h4>本批参与的进料端</h4>
          <p v-if="legacyTiming">旧双路时序会加热和预充 A、B 两路，正式进料顺序在下一步选择。</p>
          <div v-else class="selector"><label v-for="lane in selectableLanes" :key="lane.key" :data-lane="lane.key"><input v-model="lane.selected" type="checkbox"> {{ lane.key }} 路</label></div>
          <p v-if="!legacyTiming">只对勾选的端加热、预充和进料。</p>
        </template>
        <template v-if="stage===1 && !standardGuided">
          <div v-if="legacyTiming" class="grid">
            <label>正式进液顺序<select v-model="feedOrder"><option value="A">只进 A</option><option value="B">只进 B</option><option value="AB">A 后进 B</option><option value="BA">B 后进 A</option><option value="AB_parallel">A、B 同时进液</option></select></label>
            <label v-if="feedOrder.length===2">第二路进液起点<select v-model="feedAnchor"><option value="before_heat">第一路完成后，升温前</option><option value="hold">正式保温开始后</option></select></label>
            <label v-if="feedOrder.length===2">进液时间余量（秒）<input v-model.number="feedMargin" type="number" min="0" max="3600" step="1"></label>
          </div>
          <div v-if="!legacyTiming" class="grid"><label v-for="lane in active" :key="lane.key" :data-lane="lane.key">{{ lane.key }} 路进料阶段<select v-model="lane.phase"><option value="initial">升温前初始进料</option><option value="hold">保温内延迟进料</option></select></label></div>
          <p>{{ legacyTiming ? feedOrderLabel(feedOrder)+(feedOrder.length===2 ? (feedAnchor==='hold'?' · 第二路从正式保温开始计时':' · 第一条路完成后再进第二路') : '') : '延迟端从正式保温开始计时，可同时进料。' }}</p>
        </template>
        <p v-if="stage===1 && standardGuided">所有参与端并行进料，各端确认完成后再启动微波升温。</p>
        <label v-if="stage===2">微波模式<select v-model="mode"><option value="constant_rate">恒速率</option><option value="auto_power">自动功率</option><option value="manual_power">手动功率</option></select></label>
        <div v-for="axis in stageAxes" :key="axis.label" class="axis" :data-lane="axis.label.match(/^([A-D]) 路/)?.[1]">
          <div class="axis-heading"><strong>{{ axis.label }}（{{ axis.unit }}）</strong></div>
          <div class="axis-controls">
            <label>设置方式<select v-model="axis.mode"><option value="fixed">固定值</option><option value="range">范围与间隔</option><option value="list">指定数值</option></select></label>
            <label v-if="axis.mode!=='list'">{{ axis.mode==='fixed'?'数值':'起点' }}<input v-model="axis.start" required type="number" step="any" :max="delayMaximum(axis)"></label>
            <template v-if="axis.mode==='range'"><label>终点<input v-model="axis.end" required type="number" step="any" :max="delayMaximum(axis)"></label><label>间隔<input v-model="axis.interval" required type="number" step="any"></label></template>
            <label v-if="axis.mode==='list'">逗号分隔<input v-model="axis.list" required :placeholder="axis.unit==='分钟' && stage===1?'如 5, 10, 15:30':'如 1, 2, 3'"></label>
          </div>
        </div>
        <div v-if="stage===1" class="grid settings"><label v-for="lane in active" :key="lane.key" :data-lane="lane.key">{{ lane.key }} 路进料速度（Hz）<input v-model.number="lane.speed" required type="number" min="5" max="5000"></label></div>
        <p v-if="stage===3">反应液降至 100℃ 及以下后收集，每组使用独立产物瓶。</p>
        <p v-if="stage===4">通道三进清洗液，通道四排液。清洗后等待滴液，再换瓶。</p>
        <template v-if="stage===5">
          <p>每批初始化和预充一次，按第一组目标温度加热。</p>
          <div v-for="lane in prepared" :key="lane.key" :data-lane="lane.key" class="axis"><h4>{{ lane.key }} 路预充</h4><div class="grid">
            <label>初始化方向<select v-model="lane.direction" required><option value="">请选择</option><option value="Z">Z：左吸右排</option><option value="Y">Y：右吸左排</option></select></label>
            <label>初始化代码<select v-model.number="lane.code" required><option value="">请选择</option><option v-for="code in codes" :key="code" :value="code">{{ code }}</option></select></label>
            <label>单次预充量（mL）<input v-model.number="lane.prime" required type="number" step="any"></label>
            <label>可用储液量（mL）<input v-model.number="lane.available" required type="number" step="any"></label>
          </div></div>
        </template>
        <div class="grid settings">
          <label v-for="field in stageFields" :key="field[0]">{{ field[1] }}<input v-model.number="values[field[0]]" required type="number" step="any"></label>
          <label v-if="stage===3">排液方向<select v-model="direction.drain_direction"><option value="CW">顺时针（CW）</option><option value="CCW">逆时针（CCW）</option></select></label>
          <label v-if="stage===4">清洗进液方向<select v-model="direction.clean_direction"><option value="CW">顺时针（CW）</option><option value="CCW">逆时针（CCW）</option></select></label>
        </div>
        <div v-if="[1,2,6].includes(stage) && delayed.length" class="notice" role="status">
          <p v-for="lane in delayed" :key="lane.key" :data-lane="lane.key">
            <strong>{{ lane.key }} 路：</strong>
            <template v-if="feedWindows[lane.key]?.window">最晚在保温第 {{ feedClock(feedWindows[lane.key]!.window!.latest_seconds) }} 开始进料。</template>
            <template v-else>{{ feedWindows[lane.key]?.pending ? '正在计算最晚进料时刻…' : feedWindows[lane.key]?.error || '填写剂量、速度、余量和保温时长后，自动限制最晚时刻。' }}</template>
            <span v-if="feedWindows[lane.key]?.notice" class="limit-notice">{{ feedWindows[lane.key]!.notice }}</span>
          </p>
        </div>
        <p v-if="stage===6">生成批次后，逐组核对参与端、剂量和进料时刻。</p>
      <section v-if="plan"><h3>批次预览 · {{ plan.total_groups }} 组</h3>
        <div class="table"><table><thead><tr><th>组号</th><th v-for="l in prepared" :key="l.key">{{ l.key }} 路</th><th>反应温度 / 保温</th><th v-if="mode!=='auto_power'">{{ mode==='manual_power'?'功率':'升温时长' }}</th></tr></thead>
          <tbody><tr v-for="{metadata} in plan.recipes" :key="metadata.sample_index"><td>{{ metadata.sample_index }}</td>
            <td v-for="(l,i) in prepared" :key="l.key">
              <template v-if="legacyTiming">{{ metadata.guided_parameters[i] }} ℃ · {{ metadata.guided_parameters[i+2] }} mL<br>
                {{ legacyFeedLabel(metadata,l.key) }}
              </template>
              <template v-else>{{ metadata.lane_conditions[l.key].temperature }} ℃ · {{ metadata.lane_conditions[l.key].volume_ml }} mL<br>
              {{ metadata.lane_conditions[l.key].hold_offset_seconds===null?'升温前':'保温 '+feedClock(metadata.lane_conditions[l.key].hold_offset_seconds) }}
              </template>
            </td>
            <td>{{ metadata.guided_parameters[reactionIndex] }} ℃ / {{ metadata.guided_parameters[reactionIndex+1] }} 分钟</td>
            <td v-if="mode!=='auto_power'">{{ metadata.guided_parameters[reactionIndex+2] }} {{ mode==='manual_power'?'%':'分钟' }}</td>
          </tr></tbody></table></div>
        <details><summary>预充及各组完整步骤</summary><pre>{{ JSON.stringify([plan.priming,...plan.recipes],null,2) }}</pre></details>
        <label class="check"><input v-model="confirmed" type="checkbox">我已核对本批预览中的参与端、剂量、进料时刻和各组空瓶</label>
        <div class="confirm-grid">
          <label class="check"><input v-model="plumbingConfirmed" type="checkbox">已核对进液、排液方向及三通阀实际出口接管</label>
          <label class="check"><input v-model="primingConfirmed" type="checkbox">已核对前驱体相容性、液路排气、容量和废液条件</label>
          <label class="check"><input v-model="initializationConfirmed" type="checkbox">已核对初始化方向与代码，允许活塞运动和切阀</label>
          <label class="check"><input v-model="bottlesConfirmed" type="checkbox">已将本批所需产物瓶清空并按编号就位</label>
          <label v-if="!standardGuided && delayed.length" class="check"><input v-model="hotFeedConfirmed" type="checkbox">已确认保温期间进液的现场安全条件</label>
        </div>
        <el-button type="primary" :disabled="busy || !startReady" @click="start">启动真实批次</el-button>
      </section>
      </section></main>
      <aside><h3>本批实验</h3><p class="next-stage">第 {{ stage+1 }} / {{ stages.length }} 步 · {{ stages[stage+1] ? '下一步：'+stages[stage+1] : '最终确认' }}</p><p>参与端　{{ active.map(l=>l.key).join('、') || '待选择' }}</p>
        <p v-if="stage>0 && legacyTiming">正式进料　{{ feedOrderLabel(feedOrder) }}</p>
        <p v-else-if="stage>0">初始进料　{{ active.filter(l=>l.phase==='initial').map(l=>l.key).join('、') || '待选择' }}</p>
        <p v-if="stage>0 && !standardGuided && !legacyTiming">延迟进料　{{ active.filter(l=>l.phase==='hold').map(l=>l.key).join('、') || '无' }}</p>
        <div class="estimate"><small>预计实验组数</small><div class="count">{{ groupCount ?? '—' }}<small> 组</small></div></div>
        <router-link v-if="stage===1 && !standardGuided" to="/experiment/batch/timing?example=overlap" target="_blank">查看重叠进料示例 ↗</router-link>
      </aside>
      <footer><el-button v-if="stage>0" :disabled="busy" @click="go(stage-1)">上一步</el-button>
        <el-button native-type="submit" type="primary" :loading="busy">{{ stage===6?'生成并校验批次':'下一步' }}</el-button>
      </footer>
    </form>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import axios from 'axios'
import { feedClock, feedOrderLabel, testDraftKey, type FeedOrder, type FeedAnchor } from '../experiment/testAutomation'
import { ElMessageBox } from 'element-plus'
import { usePendingConfirmation } from '../composables/pendingConfirmation'
import ExperimentProgressPanel from '../components/ExperimentProgressPanel.vue'
import { setupIcons, batchArtwork, batchCompletionConfirmed, batchExport, cleanupNeedsAttention, downloadBatch, staleStatus } from '../experiment/guidedProgress'
import { makeAxis, axisValues, multiDraftKey, guidedMultiDraftKey, legacyGuidedDraftKey, legacyGuidedMultiDraft, legacyTestAutomationDraft, limitFeedAxis, type FeedAxis } from '../experiment/multiFeed'
import { microwaveHoldSeconds } from '../experiment/batch'

const props=defineProps<{standardGuided?:boolean;mode?:'guided'|'flex'}>()
const route=useRoute(), router=useRouter()
const resolvedMode=props.mode ?? (props.standardGuided===true ? 'guided' : props.standardGuided===false ? 'flex' : (route.query.mode==='guided' ? 'guided' : 'flex'))
const standardGuided=resolvedMode==='guided'
const entryPath='/experiment/batch'
const apiPrefix=standardGuided?'/api/guided':'/api/test-automation'
const requestedDraft=String(route.query.draft || '')
const hasStoredDraft=(key:string)=>{
  try{return typeof window!=='undefined' && !!localStorage.getItem(key)}catch{return false}
}
const sourceDraftKey=standardGuided
  ? (requestedDraft==='ab' || requestedDraft==='legacy' ? legacyGuidedDraftKey : guidedMultiDraftKey)
  : requestedDraft==='test' ? testDraftKey : requestedDraft==='multi' ? multiDraftKey
    : (hasStoredDraft(multiDraftKey) ? multiDraftKey : testDraftKey)
// All new edits use one canonical key per API mode. If a user explicitly opens
// an older draft while a different canonical draft already exists, keep the two
// drafts isolated so conversion cannot overwrite unrelated work.
const canonicalDraftKey=standardGuided ? guidedMultiDraftKey : multiDraftKey
const preserveExistingCanonical=sourceDraftKey!==canonicalDraftKey
  && hasStoredDraft(canonicalDraftKey)
const draftKey=preserveExistingCanonical ? sourceDraftKey : canonicalDraftKey
const error=ref('')
let savedDraft:any
if(!route.query.batch_id){
  try { savedDraft=JSON.parse(localStorage.getItem(sourceDraftKey) || 'null') }
  catch { error.value='草稿读取失败，请返回入口重新新建实验' }
}
const legacyTiming=!standardGuided && (route.query.timing==='1' || requestedDraft==='test'
  || savedDraft?.legacyTiming===true || (sourceDraftKey===testDraftKey && !!savedDraft))
const runId=computed(()=>typeof route.query.batch_id==='string'?route.query.batch_id:'')
const stages=['前驱体加热','前驱体进料','微波反应','产物收集','清洗与排液','预充与排气','批次确认']
const stage=ref(0)
const name=ref(''), mode=ref<'auto_power'|'constant_rate'|'manual_power'>('constant_rate')
const feedOrder=ref<FeedOrder>('AB'), feedAnchor=ref<FeedAnchor>('hold'), feedMargin=ref<number|string>(5)
const delayAxis=reactive(makeAxis('第二路进液等待时间','分钟'))
const target=reactive(makeAxis('微波反应温度','℃')), hold=reactive(makeAxis('保温时长','分钟'))
const modeValues=reactive({constant_rate:makeAxis('升温时长','分钟'),manual_power:makeAxis('微波功率','%')})
const codes=[0,1,2,...Array.from({length:31},(_,i)=>i+10)]
const defaultLaneSettings={speed:100,prime:2,available:'',direction:'Z',code:0}
const lanes=reactive(Array.from('ABCD',(key,i)=>({key,selected:i<2,phase:'initial',times:makeAxis(key+' 路延迟进料时刻','分钟'),temps:makeAxis(key+' 路目标温度','℃'),volumes:makeAxis(key+' 路剂量','mL'),
  ...defaultLaneSettings})))
const fields=[
 ['repeats','每项条件重复次数'],['feed_margin_seconds','进液余量（秒）'],['prime_cycles','每端预充次数'],
 ['prime_heat_minutes','预充前保温（分钟）'],['prime_drain_flow','预充排液流量（mL/min）'],['prime_drain_seconds','预充排液时长（秒）'],
 ['reactor_available_ml','反应器可用容积（mL）'],['waste_available_ml','废液瓶可用容积（mL）'],
 ['drain_flow','产物与清洗排液流量（mL/min）'],['product_drain_seconds','产物排液时长（秒）'],
 ['clean_volume','单次清洗量（mL）'],['clean_flow','清洗进液流量（mL/min）'],['clean_dwell','清洗停留时间（秒）'],
 ['clean_cycles','清洗次数'],['clean_drain_seconds','清洗排液时长（秒）'],['turntable_drip_seconds','换瓶前滴液等待（秒）']
] as const
const selectableLanes=computed(()=>legacyTiming ? lanes.filter(l=>l.key==='A'||l.key==='B') : lanes)
const active=computed(()=>lanes.filter(l=>l.selected && (!legacyTiming || l.key==='A'||l.key==='B')))
const prepared=computed(()=>legacyTiming?selectableLanes.value:active.value)
const reactionIndex=computed(()=>prepared.value.length*2)
function legacyFeedLabel(metadata:any,key:string){
  const {feed_order:order,feed_anchor:anchor,delay_seconds:delay}=metadata
  if(order==='AB_parallel')return '升温前同时进料'
  if(!order.includes(key))return '仅预充，正式实验不进料'
  if(order[0]===key)return order.length===1?'升温前进料':'升温前先进料'
  return anchor==='hold'?'保温开始后 '+feedClock(delay):order[0]+' 路完成后等待 '+feedClock(delay)
}
const startReady=computed(()=>confirmed.value && plumbingConfirmed.value && primingConfirmed.value
  && initializationConfirmed.value && bottlesConfirmed.value && (standardGuided || !delayed.value.length || hotFeedConfirmed.value))
const reactionAxes=computed(()=>[target,hold,...(mode.value==='auto_power'?[]:[modeValues[mode.value]])])
const delayed=computed(()=>{
  if(standardGuided)return []
  if(legacyTiming)return feedAnchor.value==='hold' && feedOrder.value.length===2
    ? active.value.filter(l=>l.key===feedOrder.value.at(-1)) : []
  return active.value.filter(l=>l.phase==='hold')
})
const feedAxes=computed(()=>{
  const axes=active.value.flatMap(l=>[l.volumes,...(!standardGuided && !legacyTiming && l.phase==='hold'?[l.times]:[])])
  if(legacyTiming && feedOrder.value.length===2)axes.push(delayAxis)
  return axes
})
const tempAxes=computed(()=>prepared.value.map(l=>l.temps))
const stageAxes=computed(()=>[tempAxes.value,feedAxes.value,reactionAxes.value][stage.value] || [])
const fieldSteps:Record<typeof fields[number][0],number>={
  repeats:6,feed_margin_seconds:1,prime_cycles:5,prime_heat_minutes:5,prime_drain_flow:5,prime_drain_seconds:5,
  reactor_available_ml:5,waste_available_ml:5,drain_flow:3,product_drain_seconds:3,
  clean_volume:4,clean_flow:4,clean_dwell:4,clean_cycles:4,clean_drain_seconds:4,turntable_drip_seconds:4,
}
const stageFields=computed(()=>fields.filter(([key])=>fieldSteps[key]===stage.value
  && (key!=='feed_margin_seconds'||(!legacyTiming && active.value.some(l=>l.phase==='hold')))))
const defaultValues:Record<string,number|string>={repeats:1,feed_margin_seconds:5,prime_cycles:2,prime_heat_minutes:0,prime_drain_flow:15,prime_drain_seconds:200}
const values=reactive<Record<string,number|string>>({...defaultValues})
const defaultDirection:Record<string,string>={drain_direction:'CCW',clean_direction:'CW'}
const direction=reactive({...defaultDirection})
const busy=ref(false), stopping=ref(false), plan=ref<any>(null), batch=ref<any>(null), confirmed=ref(false)
const plumbingConfirmed=ref(false), primingConfirmed=ref(false), initializationConfirmed=ref(false), bottlesConfirmed=ref(false), hotFeedConfirmed=ref(false)
const readError=ref(''), stopError=ref('')
const exporting=ref(false), exportError=ref('')
const confirmations=usePendingConfirmation()
let readSequence=0, controlSequence=0
const artReceived=ref(0), artNow=ref(0)
const statusExpired=computed(()=>batch.value?.batch_id!==runId.value || staleStatus(artReceived.value,artNow.value,readError.value))
const artwork=computed(()=>{
  if(!runId.value)return 'setup'
  if(batch.value?.batch_id!==runId.value)return 'neutral'
  if(statusExpired.value)return 'offline'
  if(error.value || stopError.value)return 'neutral'
  return batchArtwork(batch.value,statusExpired.value,batch.value.progress?.activity?.wait_type)
})
const states:Record<string,string>={running:'运行中',paused:'已暂停',failed:'失败',stopped:'已停止',completed:'已完成',interrupted:'中断'}
const stateLabel=computed(()=>{
  if(readError.value)return '状态未知'
  if(!batch.value)return '读取中'
  if(statusExpired.value)return '状态未知'
  if(batch.value.recovery_required)return '等待现场恢复'
  if(cleanupNeedsAttention(batch.value))return '清理未确认'
  if(batch.value.state==='completed' && !batchCompletionConfirmed(batch.value))return '收尾未确认'
  return states[batch.value.state] || '状态未知'
})
type FeedWindow = {motion_seconds:number,margin_seconds:number,latest_seconds:number}
const feedWindows=ref<Record<string,{window:FeedWindow|null,pending:boolean,error:string,notice:string}>>({})
const windowInputs=computed(()=>runId.value?[]:delayed.value.map(lane=>{
  try {
    const volume=Math.max(...axisValues(lane.volumes)), holdMinutes=Math.min(...axisValues(hold))
    const marginValue=legacyTiming?feedMargin.value:values.feed_margin_seconds
    const speed=lane.speed, margin=String(marginValue).trim()?Number(marginValue):NaN
    const timeout=Number(values.syringe_timeout ?? 120)
    if(!(volume>0)||!Number.isInteger(speed)||speed<5||speed>5000||!Number.isInteger(margin)||margin<0||margin>3600)throw Error()
    if(!Number.isFinite(timeout)||timeout<=0||timeout>3600)throw Error()
    microwaveHoldSeconds(holdMinutes)
    return {key:lane.key,params:{lane:lane.key,volume,hold:holdMinutes,speed,margin,timeout}}
  } catch { return {key:lane.key,params:null} }
}))
function delayMaximum(axis:FeedAxis) {
  const lane=delayed.value.find(l=>(legacyTiming?delayAxis:l.times)===axis)
  const window=lane && feedWindows.value[lane.key]?.window
  return window ? window.latest_seconds/60 : undefined
}
function limitFeedTimes() {
  if(runId.value)return
  for(const lane of delayed.value) {
    const state=feedWindows.value[lane.key]
    if(state?.window && !state.pending && limitFeedAxis(legacyTiming?delayAxis:lane.times,state.window.latest_seconds))
      state.notice='已自动调整进料时刻；列表中重复时刻只生成一次。请核对调整后的实验组合。'
  }
}
function feedTimingIssue() {
  for(const lane of delayed.value) {
    const state=feedWindows.value[lane.key]
    if(state?.pending)return '正在计算最晚进料时刻，请稍后继续'
    if(!state?.window)return lane.key+' 路：'+(state?.error||'请填写有效的剂量、速度、余量和保温时长')
    try { axisValues(legacyTiming?delayAxis:lane.times,true) } catch(e) { return (e as Error).message }
  }
  return ''
}
watch(()=>JSON.stringify(windowInputs.value),(_,__,onCleanup)=>{
  const inputs=windowInputs.value
  feedWindows.value=Object.fromEntries(inputs.map(({key,params})=>[key,{window:null,pending:!!params,error:'',notice:''}]))
  const controller=new AbortController()
  const timer=setTimeout(()=>{
    void Promise.all(inputs.map(async({key,params})=>{
      if(!params)return
      try {
        const {data}=await axios.get('/api/test-automation/feed-window',{params,signal:controller.signal})
        if(!controller.signal.aborted)feedWindows.value[key]!.window=data
      } catch(e:any) {
        if(!controller.signal.aborted)feedWindows.value[key]!.error=String(e.response?.data?.detail||'无法计算最晚进料时刻，请检查连接')
      } finally {
        if(!controller.signal.aborted){feedWindows.value[key]!.pending=false;limitFeedTimes()}
      }
    }))
  },200)
  onCleanup(()=>{clearTimeout(timer);controller.abort()})
},{immediate:true,flush:'sync'})
function go(index:number) {
  error.value=''
  stage.value=index
}
function advance() {
  if(busy.value)return
  error.value=''
  try {
    limitFeedTimes()
    if(!active.value.length)throw Error('请选择本批参与端')
    if(stage.value===1 && !legacyTiming && !active.value.some(l=>l.phase==='initial'))throw Error('请至少选择一个初始进料端')
    for(const axis of stageAxes.value) {
      const vs=axisValues(axis,axis===delayAxis || active.value.some(l=>axis===l.times))
      if(vs.some(v=>v<0 || (v===0 && active.value.some(l=>axis===l.volumes))))throw Error(axis.label+' 超出有效范围')
    }
    if(stage.value>=2 && feedTimingIssue())throw Error(feedTimingIssue())
    if(stage.value<6)go(stage.value+1)
    else void preview()
  }catch(e){report(e)}
}
const groupCount=computed(()=>{
  try {
    if(!active.value.length || !(Number(values.repeats)>0))return null
    return [...tempAxes.value,...feedAxes.value,...reactionAxes.value].reduce((count,axis)=>
      count*axisValues(axis,axis===delayAxis || active.value.some(l=>axis===l.times)).length,Number(values.repeats))
  }catch{return null}
})
function request() {
  const axes=reactionAxes.value.map(axis=>axisValues(axis))
  const selected=lanes.filter(l=>l.selected)
  const settings={...values}
  if(legacyTiming){
    const laneA=lanes.find(l=>l.key==='A')!, laneB=lanes.find(l=>l.key==='B')!
    const delays=feedOrder.value.length===2 ? axisValues(delayAxis,true).map(seconds=>seconds/60) : [0]
    return {...settings,feed_order:feedOrder.value,feed_anchor:feedOrder.value.length===2?feedAnchor.value:'before_heat',
      delays_minutes:delays,feed_margin_seconds:Number(feedMargin.value),
      experiment_name:name.value,microwave_mode:mode.value,
      axes:[axisValues(laneA.temps),axisValues(laneB.temps),
        laneA.selected?axisValues(laneA.volumes):[0],laneB.selected?axisValues(laneB.volumes):[0],...axes],
      ...direction,product_port:'NO',
      speed_a:laneA.speed,speed_b:laneB.speed,
      prime_volume_a:laneA.prime,prime_volume_b:laneB.prime,
      source_available_a_ml:laneA.available,source_available_b_ml:laneB.available,
      initialization_a:{direction:laneA.direction,initialization_code:laneA.code},
      initialization_b:{direction:laneB.direction,initialization_code:laneB.code},}
  }
  if(standardGuided)delete settings.feed_margin_seconds
  return {...(standardGuided?{}:{feed_order:'multi'}),experiment_name:name.value,microwave_mode:mode.value,reaction_axes:axes,
    ...settings,...direction,lanes:Object.fromEntries(selected.map(l=>[l.key,{temperatures:axisValues(l.temps),
    volumes_ml:axisValues(l.volumes),speed_hz:l.speed,prime_volume_ml:l.prime,available_ml:l.available,
    initialization:{direction:l.direction,initialization_code:l.code},...(standardGuided?{}:{hold_offsets_seconds:l.phase==='hold'?axisValues(l.times,true):null})}]))}
}
let revision=0
let activeReadRequests=0
watch([name,mode,feedOrder,feedAnchor,feedMargin,delayAxis,target,hold,modeValues,lanes,values,direction],()=>{
  revision++;plan.value=null;confirmed.value=false
  plumbingConfirmed.value=primingConfirmed.value=initializationConfirmed.value=bottlesConfirmed.value=hotFeedConfirmed.value=false
},{deep:true,flush:'sync'})
function report(e:any) {
  const detail=e.response?.data?.detail
  error.value=Array.isArray(detail)?detail.filter(d=>!String(d.loc?.[1]).includes('FlexibleRequest')).map(d=>d.loc.slice(2).join(' / ')+' '+d.msg).join('；'):detail || e.message
}
async function preview(){
  if(busy.value)return
  limitFeedTimes()
  const issue=feedTimingIssue()
  if(issue){error.value=issue;return}
  busy.value=true;error.value='';plan.value=null;confirmed.value=false
  const token=revision
  try {
    const input=request()
    const {data}=await axios.post(apiPrefix+'/preview',input)
    if(token!==revision)return
    if('axes' in input && (!data.recipes?.length || data.recipes.some(({metadata:m}:any)=>
      m?.feed_order!==input.feed_order || m.feed_anchor!==input.feed_anchor ||
      !Number.isInteger(m.delay_seconds) || !input.delays_minutes.includes(m.delay_seconds/60) ||
      m.guided_parameters?.length!==input.axes.length)))throw Error('双路时序预览不完整或与请求不符，请重新校验')
    plan.value=data
  }
  catch(e){if(token===revision)report(e)}finally{busy.value=false}
}
async function start(){
  if(!plan.value || !startReady.value || busy.value)return
  const token=revision
  busy.value=true;error.value=''
  try{
    await ElMessageBox.confirm('现场设备将开始批次准备、回零和预充。','启动真实批次')
    if(token!==revision || !confirmed.value)return
    const {data}=await axios.post(apiPrefix+'/start',{...request(),plumbing_confirmed:plumbingConfirmed.value,
      initialization_confirmed:initializationConfirmed.value,bottles_confirmed:bottlesConfirmed.value,
      priming_confirmed:primingConfirmed.value,...(standardGuided?{}:{hot_feed_confirmed:!delayed.value.length || hotFeedConfirmed.value})})
    if(token!==revision || !confirmations.isActive())return
    batch.value=data
    await router.replace({path:route.path,query:{resume:'1',...(standardGuided?{}:{mode:'flex',...(legacyTiming?{timing:'1'}:{})}),batch_id:data.batch_id}})
    if(!confirmations.isActive() || (runId.value && runId.value!==data.batch_id))return
    try{
      localStorage.removeItem(draftKey)
      if(sourceDraftKey!==draftKey)localStorage.removeItem(sourceDraftKey)
    }catch{error.value='批次已启动，本机草稿清理失败'}
  }catch(e){if(e!=='cancel'&&e!=='close')report(e)}finally{busy.value=false}
}
async function refresh(force = false){
  const id=runId.value
  if(!id || !confirmations.isActive() || (!force && activeReadRequests > 0))return
  const token=++readSequence
  activeReadRequests++
  try{
    const {data}=await axios.get('/api/guided/'+encodeURIComponent(id))
    if(token!==readSequence || id!==runId.value)return
    if(data.batch_id!==id)throw Error('批次编号不一致')
    batch.value=data
    artReceived.value=Date.now()
    readError.value=''
  }catch(e:any){
    if(token!==readSequence || id!==runId.value)return
    confirmations.cancel()
    readError.value=`批次状态读取失败，已显示的信息可能过期。${e.response?.data?.detail || e.message}`
  } finally {
    activeReadRequests--
  }
}
async function exportRecords(){
  if(exporting.value || statusExpired.value || stopping.value || stopError.value || !batchCompletionConfirmed(batch.value))return
  const token=revision
  exporting.value=true;exportError.value=''
  try{
    const content=await batchExport(batch.value,(url,options)=>axios.get(url,options))
    if(token===revision)downloadBatch(content)
  }catch(e:any){
    if(token===revision)exportError.value='导出失败，'+(e.response?.data?.detail || e.message)
  }finally{if(token===revision)exporting.value=false}
}
async function control(action:string){
  const id=runId.value, recovery=action==='acknowledge-interrupted'
  if(!id || !confirmations.isActive() || batch.value?.batch_id!==id)return
  if(action==='stop'){
    if(stopping.value)return
    stopping.value=true
    confirmations.cancel()
  }
  else if(busy.value || readError.value)return
  const token=++controlSequence
  busy.value=true
  error.value=''
  try{
    if(recovery && !await confirmations.confirm('recover',()=>ElMessageBox.confirm(
      `批次 ${id}：确认所有设备已停止，已检查液路和残液。解除锁定不会续跑实验。`,'解除恢复锁'),
      ()=>runId.value===id && batch.value?.batch_id===id && batch.value.recovery_required===true && !readError.value))return
    ++readSequence
    const {data}=await axios.post('/api/guided/'+encodeURIComponent(id)+'/'+action,recovery?{devices_stopped_confirmed:true}:{})
    if(token!==controlSequence)return
    if(action==='stop')stopError.value=data?.success===true?'':'停止结果未确认，请检查设备及恢复事项，必要时重试停止。'
    if(recovery && data?.recovery_required===false)stopError.value=''
    await refresh(true)
  }catch(e){
    if(token!==controlSequence)return
    if(action==='stop')stopError.value='停止结果未确认，请现场核对并重试停止。'
    report(e)
  }finally{if(token===controlSequence){busy.value=false;stopping.value=false}}
}
watch(runId,()=>{
  revision++;readSequence++;controlSequence++;confirmations.cancel();stopping.value=false
  confirmed.value=false;plan.value=null;busy.value=false
  plumbingConfirmed.value=primingConfirmed.value=initializationConfirmed.value=bottlesConfirmed.value=hotFeedConfirmed.value=false
  if(batch.value?.batch_id!==runId.value)batch.value=null
  artReceived.value=0
  exporting.value=false;exportError.value=''
  readError.value='';stopError.value='';error.value=''
  void refresh(true)
},{flush:'sync'})
watch(()=>batch.value?.recovery_required,required=>{if(!required)confirmations.cancel()},{flush:'sync'})
function saveDraft() {
  if(runId.value)return
  try {localStorage.setItem(draftKey,JSON.stringify({name:name.value,stage:stage.value,mode:mode.value,
    ...(legacyTiming?{legacyTiming:true,feedOrder:feedOrder.value,feedAnchor:feedAnchor.value,feedMargin:feedMargin.value,delayAxis}:{}),
    lanes,target,hold,modeValues,values,direction}))}catch{error.value='无法保存本机草稿'}
}
function restoreDraft() {
  if(runId.value)return
  try {
    const saved=savedDraft
    if(!saved)return
    const d=sourceDraftKey===legacyGuidedDraftKey && !saved.lanes
      ? legacyGuidedMultiDraft(saved)
      : sourceDraftKey===testDraftKey && !saved.lanes
        ? legacyTestAutomationDraft(saved)
        : saved
    if(!Array.isArray(d.lanes)||d.lanes.length!==4||!stages[d.stage])throw Error()
    lanes.forEach((lane,i)=>{
      const savedLane=d.lanes[i]||{}
      const restoredLane={...savedLane}
      for(const [key,value] of Object.entries(defaultLaneSettings))if(restoredLane[key]===''||restoredLane[key]===null||restoredLane[key]===undefined)restoredLane[key]=value
      Object.assign(lane,restoredLane,{key:lane.key},standardGuided?{phase:'initial'}:{})
    })
    name.value=d.name;mode.value=d.mode;stage.value=d.stage
    if(legacyTiming){
      feedOrder.value=d.feedOrder ?? feedOrder.value
      feedAnchor.value=d.feedAnchor ?? feedAnchor.value
      feedMargin.value=d.feedMargin ?? feedMargin.value
      if(d.delayAxis)Object.assign(delayAxis,d.delayAxis)
    }
    Object.assign(target,d.target);Object.assign(hold,d.hold);Object.assign(modeValues,d.modeValues)
    Object.assign(values,d.values||{})
    for(const [key,value] of Object.entries(defaultValues))if(values[key]===''||values[key]===null||values[key]===undefined)values[key]=value
    Object.assign(direction,d.direction||{})
    for(const [key,value] of Object.entries(defaultDirection))if(direction[key]===''||direction[key]===null||direction[key]===undefined)direction[key]=value
    if(sourceDraftKey!==draftKey){
      localStorage.setItem(draftKey,JSON.stringify(d))
      localStorage.removeItem(sourceDraftKey)
    }
  }catch{error.value='草稿读取失败，请返回入口重新新建实验'}
}
restoreDraft()
watch(feedOrder,order=>{
  if(!legacyTiming)return
  const selected=new Set(order==='A'?['A']:order==='B'?['B']:['A','B'])
  lanes.forEach(lane=>{lane.selected=selected.has(lane.key)})
},{immediate:true,flush:'sync'})
watch([name,stage,mode,feedOrder,feedAnchor,feedMargin,delayAxis,lanes,target,hold,modeValues,values,direction],saveDraft,{deep:true})
let timer:ReturnType<typeof setInterval>
onMounted(()=>{void refresh();timer=setInterval(()=>{if(runId.value){artNow.value=Date.now();void refresh()}},2000)})
onUnmounted(()=>{revision++;readSequence++;controlSequence++;confirmed.value=false;clearInterval(timer)})
</script>
<style scoped src="../styles/guidedWizard.css"></style>
<style scoped>
.batch-id{overflow-wrap:anywhere;color:#536d82}
.buttons :deep(.el-button + .el-button){margin-left:0}
.guided{max-width:1400px}.layout main{min-width:0}h4{margin:20px 0 10px}
.selector,.buttons{display:flex;flex-wrap:wrap;gap:12px}.selector label,.check{display:flex;flex-direction:row;align-items:center;gap:8px}
.selector label{padding:8px 16px;border:1px solid #ccddeb;border-radius:8px}.selector label:has(:checked){background:#edf7ff;border-color:#409eff}
.check{margin:10px 0}.confirm-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 20px;margin:16px 0}.error{color:#aa332b}.estimate .count small{display:inline}aside a{display:inline-block;margin-top:14px}
.limit-notice{display:block;margin-top:4px}
@media(max-width:760px){.confirm-grid{grid-template-columns:1fr}}
</style>
