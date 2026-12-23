<template>
  <ExperimentWizardPage v-if="setup" :mode="wizardMode" />
  <div v-else class="guided-entry" :class="{'history-mode':history}" :data-legacy-setup="legacySetup ? '1' : undefined">
    <header v-if="history"><div><h2>历史实验</h2><p>查看批次结果与温度曲线</p></div><el-button @click="router.push('/experiment/batch')">返回实验入口</el-button></header>
    <el-alert v-if="draftError" :title="draftError" type="warning" :closable="false" />
    <el-alert v-if="error" :title="error" type="error" :closable="false" />
    <section v-for="item in pending" :key="item.source" class="attention" role="status">
      <div><strong>{{ attentionLabel(item.batch) }}</strong>
        <h3>{{ batchName(item.batch) }}</h3>
        <span>{{ label(item.batch.state) }} · {{ item.batch.total_groups ?? '—' }} 组 · {{ date(item.batch.created_at) }}</span>
      </div>
      <el-button type="primary" @click="openCurrent(item)">{{ item.batch.recovery_required ? '查看恢复事项' : '查看批次进度' }}</el-button>
    </section>
    <template v-if="!history">
      <div class="entry-grid">
        <button class="action new" :disabled="blocked" @click="create">
          <span class="icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6m-5 0v7l-6 9a1.4 1.4 0 0 0 1.3 2h13.4a1.4 1.4 0 0 0 1.3-2l-6-9V3M8 14h8M19 6h4m-2-2v4"/></svg></span>
          <strong>新建实验</strong><span>选择进料端，设置条件与时序</span>
        </button>
        <button class="action" :disabled="blocked || !drafts.length" :aria-expanded="drafts.length>1 ? choosing : undefined" @click="chooseDraft">
          <span class="icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M10 14l1-4 7-7a2 2 0 0 1 3 3l-7 7zM16 5l3 3"/></svg></span>
          <strong>继续草稿</strong><span>{{ drafts.length>1 ? `本机有 ${drafts.length} 份草稿，选择一份继续` : drafts[0]?.title || '本机暂无未完成的草稿' }}</span>
        </button>
        <button class="action" @click="openHistory()">
          <span class="icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4v5h5M3 9a9 9 0 1 1 1 8m8-10v5l3 2"/></svg></span>
          <strong>历史实验</strong><span>复用实验条件，导出整批记录</span>
        </button>
      </div>
      <section v-if="choosing && drafts.length>1" class="draft-picker" aria-label="本机草稿">
        <button v-for="draft in drafts" :key="draft.key" :disabled="blocked" @click="continueDraft(draft.key)">
          <strong>{{ draft.title }}</strong><span>{{ draft.type }}</span>
        </button>
      </section>
      <section class="recent" :aria-busy="loading">
        <div class="recent-heading">
          <h3>最近批次</h3>
          <button class="refresh" :disabled="loading" @click="load"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4v6h-6M20 10a8 8 0 1 0-1 6"/></svg>{{ loading ? '刷新中' : '刷新' }}</button>
        </div>
        <div v-if="records.length" class="recent-row columns"><span>实验名称</span><span>组数</span><span>状态</span><span>创建时间</span></div>
        <button v-for="record in recent" :key="record.batch_id" class="recent-row" :title="record.batch_id" @click="openHistory(record.batch_id)">
          <strong>{{ batchName(record) }}</strong><span>{{ record.total_groups ?? '—' }} 组</span>
          <span class="record-status" :data-state="record.state">{{ label(record.state) }}</span><time>{{ date(record.created_at) }}</time>
        </button>
        <div v-if="!records.length" class="no-records">{{ loading ? '正在读取批次…' : error ? '暂时无法确认批次记录，请刷新重试。' : '暂时没有批次。启动实验后，可以在这里查看进度和结果。' }}</div>
        <button v-if="records.length>5" class="all-records" @click="openHistory()">查看全部 {{ records.length }} 个批次</button>
      </section>
    </template>
    <template v-else>
      <div class="history-heading"><h3>全部批次 <span class="record-count">{{ records.length }}</span></h3><el-button size="small" :loading="loading" @click="load">刷新记录</el-button></div>
      <el-alert v-if="detailError && !detail" :title="detailError" type="warning" :closable="false" />
      <p v-if="!loading&&!records.length&&!error&&!detailError">暂无已保存的批次。</p>
      <div class="history-layout">
        <nav aria-label="历史批次"><button v-for="record in records" :key="record.batch_id" :class="{selected:detail?.batch_id===record.batch_id}" :aria-current="detail?.batch_id===record.batch_id ? 'true' : undefined" :title="record.batch_id" @click="selectBatch(record.batch_id)"><strong>{{ record.experiment_name || record.request?.experiment_name || '未命名实验' }}</strong><span class="record-meta"><span class="record-status" :data-state="record.state">{{ label(record.state) }}</span><span>{{ record.total_groups || 0 }} 组</span></span><small>{{ date(record.created_at) }}</small></button></nav>
        <section v-if="detail" class="batch-detail" :aria-busy="detailLoading" tabindex="0" aria-label="实验记录详情">
          <div class="detail-heading"><h3>{{ detail.experiment_name || detail.request?.experiment_name || '未命名实验' }}</h3><span class="record-status" :data-state="detail.state">{{ label(detail.state) }}</span></div><p class="detail-meta">{{ detail.total_groups || 0 }} 组实验 · {{ date(detail.created_at) }}</p>
          <el-alert v-if="detail.error" :title="detail.error" type="error" :closable="false" />
          <el-alert v-if="finalizationFailed" title="实验组已完成，收尾回零失败；已完成样品记录保留，请检查恢复事项。" type="warning" :closable="false" />
          <el-alert v-if="detail.persistence_status==='error'" title="批次保存失败，请检查记录恢复，不能视为完整归档。" type="error" :closable="false" />
          <el-alert v-if="detailError" :title="detailError" type="warning" :closable="false" />
          <div class="detail-actions"><el-button type="primary" :loading="reusing" :disabled="blocked||detailLoading||!(hasGuidedAxes(reuseRequest)||hasMultiFeedConditions(reuseRequest))" @click="reuseConditions">复用本批条件新建</el-button><el-button :loading="exporting" :disabled="detailLoading" @click="exportAll">导出整批记录</el-button><el-button @click="router.push({path:'/history',query:{batch_id:detail.batch_id}})">查看记录详情与曲线</el-button></div>
          <BatchHistoryCharts :key="detail.batch_id" :batch-id="detail.batch_id" :groups="detail.groups || []" />
          <details><summary>本批预充 · {{ label(detail.priming?.status || 'pending') }}</summary><p>{{ laneKeys.map((key,i)=>key+' '+(detail.priming?.completed_cycles?.[i]||0)+' 次').join(' / ') }}</p><p>记录编号：{{ detail.priming?.run_id || '未生成（可查看下方已关联记录）' }}</p></details>
          <p v-if="dualTiming">{{ feedOrderLabel(reuseRequest.feed_order) }} · {{ reuseRequest.feed_anchor==='hold'?'正式保温内进第二路，微波持续运行':'进液完成后加热' }}</p>
          <h4>各组实验</h4><p class="condition-note">以下为设定条件；实际温度与执行过程请查看记录详情与曲线。未执行组展示计划条件。</p><div class="table-scroll"><table><thead><tr><th>组号</th><th>状态</th><th>实验条件</th><th>产物瓶</th><th>收取状态</th><th>样品编号</th><th>记录编号</th></tr></thead><tbody><tr v-for="g in groups" :key="g.index"><td>{{ g.index }}</td><td>{{ label(g.state) }}</td><td class="group-conditions">
            <small>{{ g.conditionSource }}</small>
            <div v-if="g.timing">{{ g.timing }}</div>
            <template v-else-if="g.parameters">
              <div v-for="(key,i) in laneKeys" :key="key">前驱体 {{ key }}：{{ g.parameters[i] }} ℃ · 进样 {{ g.parameters[laneKeys.length+i] }} mL</div>
              <div v-if="reuseRequest?.feed_order==='multi'">进料时刻未记录</div>
              <div v-if="g.feed_order?.length===2">第二路：{{ g.feed_anchor==='hold'?'保温开始后':'第一路进完后' }} {{ g.delay_minutes==null?'未记录':feedClock(Math.round(g.delay_minutes*60)) }}</div>
            </template>
            <div v-if="g.parameters">微波（{{ microwaveModeLabel(g.microwave_mode) }}）：{{ g.parameters[laneKeys.length*2] }} ℃ · 保温 {{ g.parameters[laneKeys.length*2+1] }} 分钟<span v-if="g.microwave_mode==='constant_rate'&&g.parameters[laneKeys.length*2+2]!=null"> · 升温 {{ g.parameters[laneKeys.length*2+2] }} 分钟</span><span v-if="g.microwave_mode==='manual_power'&&g.parameters[laneKeys.length*2+2]!=null"> · 功率 {{ g.parameters[laneKeys.length*2+2] }} %</span></div>
          </td><td>{{ g.bottle_number==null ? '未记录' : collectionLocationLabel(g) }}</td><td>{{ collectionStatusLabel(g.collection_status) }}<p v-if="g.collection_error">{{ g.collection_error }}</p></td><td>{{ g.sample_id || '—' }}</td><td>{{ g.run_id || '尚未生成' }}</td></tr></tbody></table></div>
          <details v-if="reuseRequest"><summary>本批共用的进料、收集与清洗条件</summary><dl class="common-conditions"><template v-for="field in commonFields" :key="field.key"><dt>{{ field.label }}</dt><dd>{{ commonValue(field.key) ?? '未记录' }}<template v-if="commonValue(field.key)!=null"> {{ field.unit }}</template></dd></template></dl></details>
          <details v-if="detail.turntable"><summary>转盘与收尾记录</summary><p>最后确认瓶位：{{ collectionLocationLabel({...detail.turntable,bottle_number:detail.turntable.current_bottle}) }} · 目标：{{ turntableBottleLabel(detail.turntable.target_bottle) }}</p><p>收尾：{{ label(detail.finalization?.status || 'pending') }} {{ detail.finalization?.error || '' }}</p><pre>{{ JSON.stringify(detail.turntable_events || [],null,2) }}</pre></details>
          <details><summary>记录编号与关联日志（含预充）</summary><p class="batch-id">批次编号：{{ detail.batch_id }}</p><p v-if="!related.length">尚未找到执行日志；批次参数与检查点仍保留。</p><ul><li v-for="run in related" :key="run.run_id">{{ run.experiment_name || run.run_id }} · {{ label(run.status) }} · {{ run.run_id }}</li></ul></details>
          <details><summary>完整批次参数</summary><pre>{{ JSON.stringify(detail.request, null, 2) }}</pre></details>
          <details><summary>预充及各组完整流程快照</summary><pre>{{ savedPlan ? JSON.stringify(savedPlan,null,2) : '流程快照未读取成功，请检查记录。' }}</pre></details>
        </section>
        <p v-else-if="!loading&&records.length">请选择一个批次查看。</p>
      </div>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import axios from 'axios'
import { ElMessageBox } from 'element-plus'
import ExperimentWizardPage from './ExperimentWizardPage.vue'
import { conditionLabel, guidedMultiDraftKey, legacyGuidedDraftKey, multiDraftKey, hasMultiFeedConditions, multiHistoryDraft, legacyGuidedMultiDraft } from '../experiment/multiFeed'
import { testDraftKey, testHistoryDraft, testHistoryGroups, feedClock, feedOrderLabel } from '../experiment/testAutomation'
import BatchHistoryCharts from '../components/BatchHistoryCharts.vue'
import { collectionLocationLabel } from '../experiment/guidedCollection'
import { batchExport, batchRunIds, collectionStatusLabel, turntableBottleLabel } from '../experiment/guidedProgress'
import { guidedHistoryDraft, guidedHistoryGroups, hasGuidedAxes, microwaveModeLabel } from '../experiment/guidedHistory'
const route=useRoute(),router=useRouter()
const draftError=ref('')
const setup=computed(()=>route.query.new==='1'||route.query.resume==='1')
const wizardMode=computed(()=>route.query.mode==='flex'||route.query.source==='flex'?'flex':'guided')
// Kept as a read-only compatibility signal for integrations that used the old
// entry component. Rendering no longer branches to a separate page.
const legacySetup=computed(()=>route.query.resume==='1' && !route.query.batch_id)
const history=computed(()=>route.query.view==='history')
const records=ref<any[]>([]),detail=ref<any>(null),savedPlan=ref<any>(null),related=ref<any[]>([])
const loading=ref(false),detailLoading=ref(false),exporting=ref(false),error=ref(''),detailError=ref('')
const reusing=ref(false),creating=ref(false)
const sources=['guided','test-automation'] as const
type Current={source:typeof sources[number],batch:any}
const pending=ref<Current[]>([])
const recent=computed(()=>records.value.slice(0,5).map(record=>{
 const current=pending.value.find(item=>item.batch.batch_id===record.batch_id)
 return current ? {...record,state:current.batch.state} : record
}))
const attention=computed(()=>pending.value.length>0)
const blocked=computed(()=>loading.value||!!error.value||!!draftError.value||attention.value||creating.value||reusing.value)
const reuseRequest=computed(()=>detail.value?.request??savedPlan.value?.request)
const dualTiming=computed(()=>!!reuseRequest.value?.feed_order && reuseRequest.value.feed_order!=='multi')
const groups=computed(()=>{
 const rows=(dualTiming.value?testHistoryGroups:guidedHistoryGroups)(detail.value,savedPlan.value)
 if(reuseRequest.value?.feed_order!=='multi')return rows
 return rows.map((group:any)=>{
  const recipe=savedPlan.value?.recipes?.find((r:any,i:number)=>(r.metadata?.sample_index??i+1)===group.index)
  const timing=group.lane_conditions || recipe?.metadata?.lane_conditions
  return {...group,timing:timing ? conditionLabel(timing) : ''}
 })
})
const laneKeys=computed(()=>Object.keys(reuseRequest.value?.lanes || {A:null,B:null}).sort())
const commonFields=computed(()=>[
 ...laneKeys.value.map(key=>({key:'speed_'+key.toLowerCase(),label:key+' 进样速度',unit:'脉冲/秒'})),
 {key:'drain_flow',label:'产物 / 清洗排液流量',unit:'mL/min'},
 {key:'product_drain_seconds',label:'产物排液时间',unit:'秒'},{key:'clean_drain_seconds',label:'清洗排液时间',unit:'秒'},
 {key:'clean_volume',label:'每次清洗进液量',unit:'mL'},{key:'clean_flow',label:'清洗进液流量',unit:'mL/min'},
 {key:'clean_dwell',label:'清洗停留时间',unit:'秒'},{key:'clean_cycles',label:'清洗次数',unit:'次'},
 {key:'turntable_drip_seconds',label:'收集结束后滴液等待',unit:'秒'},
])
const commonValue=(key:string)=>reuseRequest.value?.lanes && key.startsWith('speed_')?reuseRequest.value.lanes[key.slice(6).toUpperCase()]?.speed_hz:reuseRequest.value?.[key]
const finalizationFailed=computed(()=>detail.value?.finalization?.status==='failed'&&groups.value.length>0&&groups.value.every((g:any)=>g.state==='completed'))
const labels:Record<string,string>={idle:'未开始',pending:'未执行',running:'运行中',paused:'暂停',completed:'已完成',failed:'失败',stopped:'已停止',interrupted:'中断待确认',ready:'准备就绪'}
const label=(state:string)=>labels[state]||state||'未知'
const date=(value:string)=>value?new Date(value).toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}):'时间未记录'
const batchName=(batch:any)=>batch.experiment_name || batch.request?.experiment_name || batch.batch_id || '未命名实验'
function attentionLabel(batch:any){
 if(batch.recovery_required)return '需要现场确认恢复'
 if(batch.cleanup_required || batch.cleanup_pending || batch.cleanup_in_progress)return '设备清理待确认'
 if(batch.persistence_status==='error')return '批次保存失败'
 return batch.phase==='ready'?'预充就绪':'当前批次'
}
function openCurrent({source,batch}:Current){
 const query:Record<string,string>={resume:'1'}
 if(batch.request?.feed_order==='multi'){query.mode='flex';query.batch_id=batch.batch_id}
 else if(source==='test-automation'){query.mode='flex';query.timing='1';query.batch_id=batch.batch_id}
 else if(batch.request?.lanes)query.batch_id=batch.batch_id
 return router.push({path:'/experiment/batch',query})
}
function openHistory(id?:string){
 return router.push({path:'/experiment/batch',query:{view:'history',batch_id:id}})
}

const draftTypes=[
 {key:multiDraftKey,type:'分组进料'}, {key:guidedMultiDraftKey,type:'升温前进料'},
 {key:testDraftKey,type:'双路时序进料'}, {key:legacyGuidedDraftKey,type:'双路升温前进料'},
]
const drafts=ref<{key:string,type:string,title:string}[]>([]),choosing=ref(false)
function checkDraft(){
 draftError.value=''
 try{
  drafts.value=draftTypes.flatMap(({key,type})=>{
   const raw=localStorage.getItem(key)
   if(!raw)return []
   let saved
   try{saved=JSON.parse(raw)}catch{ /* The target wizard reports unreadable drafts without deleting them. */ }
   return [{key,type,title:saved?.name || saved?.experimentName || saved?.sourceName || type+'草稿'}]
  })
 }catch{drafts.value=[];draftError.value='无法读取本机草稿，请检查浏览器存储权限。'}
}
function chooseDraft(){
 if(blocked.value)return
 if(drafts.value.length>1)choosing.value=!choosing.value
 else if(drafts.value[0])continueDraft(drafts.value[0].key)
}
function continueDraft(key:string){
 const query:Record<string,string>={new:'1'}
 if(key===multiDraftKey){query.mode='flex';query.draft='multi'}
 if(key===testDraftKey){query.mode='flex';query.timing='1';query.draft='test'}
 if(key===legacyGuidedDraftKey)query.draft='legacy'
 return router.push({path:'/experiment/batch',query})
}

let sequence=0
async function checkCurrent(token:number){
 const results=await Promise.allSettled(sources.map(source=>axios.get(`/api/${source}/current`)))
 if(token!==sequence)return false
 const active:Current[]=[]
 let unknown=false
 results.forEach((result,i)=>{
  const batch=result.status==='fulfilled'?result.value.data:null
  if(!batch || !Object.hasOwn(labels,batch.state))unknown=true
  if(batch && (['running','paused','ready'].includes(batch.state)||batch.recovery_required||batch.cleanup_pending||batch.cleanup_in_progress||batch.cleanup_required||batch.persistence_status==='error')){
   active.push({source:sources[i]!,batch})
  }
 })
 pending.value=active
 if(unknown)error.value='部分批次状态读取失败，请刷新确认后再填写实验。'
 return !unknown && !attention.value
}
async function create(){
 if(blocked.value)return
 const token=sequence
 creating.value=true
 try{
  const existing=localStorage.getItem(multiDraftKey)
  if(existing)await ElMessageBox.confirm('新建空白实验会替换本机的分组进料草稿。其他草稿和实验记录会保留。','替换草稿',{type:'warning',confirmButtonText:'新建空白实验',cancelButtonText:'保留草稿'})
  if(token!==sequence || !await checkCurrent(token))return
  if(existing!==localStorage.getItem(multiDraftKey)){error.value='本机草稿已变化，请刷新后重试。';return}
  if(existing)localStorage.removeItem(multiDraftKey)
  await continueDraft(multiDraftKey)
 }catch(e){if(e!=='cancel'&&e!=='close')error.value='新建失败，请检查本机草稿和浏览器存储。'}
 finally{creating.value=false}
}
async function reuseConditions(){
 if(blocked.value||detailLoading.value||!detail.value)return
 const id=detail.value.batch_id,token=sequence
 reusing.value=true;detailError.value=''
 try{
  const request=reuseRequest.value
  const name=detail.value.experiment_name||request?.experiment_name||id
  const key=dualTiming.value?testDraftKey:request?.feed_order==='multi'?multiDraftKey:guidedMultiDraftKey
  const draft=dualTiming.value?testHistoryDraft(request,name):request?.lanes?multiHistoryDraft(request,name):legacyGuidedMultiDraft(guidedHistoryDraft(request,name))
  const existing=localStorage.getItem(key)
  if(existing)await ElMessageBox.confirm(`将用本批条件替换本机的${draftTypes.find(d=>d.key===key)?.type}草稿。其他草稿和实验记录会保留。`,'复用历史条件',{type:'warning',confirmButtonText:'替换并填写新实验',cancelButtonText:'保留草稿'})
  if(token!==sequence)return
  const clear=await checkCurrent(token)
  if(token!==sequence||detail.value?.batch_id!==id||setup.value)return
  if(!clear){detailError.value=error.value||'请先处理当前批次或恢复事项，再复用历史条件。';return}
  if(existing!==localStorage.getItem(key)){detailError.value='本机草稿已变化，请刷新后重试。';return}
  localStorage.setItem(key,JSON.stringify(draft))
  await continueDraft(key)
 }catch(e){if(e!=='cancel'&&e!=='close'&&token===sequence)detailError.value='条件复用失败：'+String((e as Error).message||e)}finally{reusing.value=false}
}
async function selectBatch(id:string){
 await router.replace({path:'/experiment/batch',query:{view:'history',batch_id:id}})
}
async function readDetail(id:string,token=++sequence){
 detailLoading.value=true;detail.value=null;savedPlan.value=null;related.value=[];detailError.value=''
 try{
  const {data}=await axios.get(`/api/guided/${encodeURIComponent(id)}`)
  if(token!==sequence)return
  if(data.batch_id!==id)throw Error('批次编号不一致')
  detail.value=data
  const ids=batchRunIds(data,[])
  const results=await Promise.allSettled([axios.get(`/api/guided/${encodeURIComponent(id)}/plan`),axios.get('/api/experiments/history/runs',{params:{batch_id:id}})])
  if(token!==sequence)return
  const warnings:string[]=[]
  if(results[0].status==='fulfilled' && results[0].value.data?.batch_id===id)savedPlan.value=results[0].value.data;else warnings.push('完整流程快照读取失败')
  if(results[1].status==='fulfilled')related.value=results[1].value.data
  else warnings.push('执行记录摘要读取失败')
  const missing=ids.filter(runId=>!related.value.some(run=>run.run_id===runId))
  if(missing.length)warnings.push('部分执行日志缺失：'+missing.join('、'))
  if(!ids.length)warnings.push('本批未保存执行记录编号；可通过“查看记录详情与曲线”检查历史关联。')
  detailError.value=warnings.join('；')
 }catch{if(token===sequence)detailError.value='批次读取失败，请刷新记录。'}finally{if(token===sequence)detailLoading.value=false}
}
async function load(){
 const token=++sequence
 loading.value=true;error.value='';choosing.value=false;checkDraft()
 detailLoading.value=false;detailError.value='';detail.value=null;savedPlan.value=null;related.value=[]
 try{
  const [,lists]=await Promise.all([checkCurrent(token),Promise.allSettled(sources.map(source=>axios.get(`/api/${source}/batches`)))])
  if(token!==sequence)return
  const batches=new Map<string,any>()
  for(const result of lists){
   if(result.status==='rejected'||!Array.isArray(result.value.data)){
    error.value=error.value || '部分批次列表读取失败，当前记录可能不完整，请刷新重试。'
    continue
   }
   for(const batch of result.value.data)if(batch?.batch_id)batches.set(batch.batch_id,batch)
  }
  const timestamp=(record:any)=>Date.parse(record.created_at)||0
  records.value=[...batches.values()].sort((a,b)=>timestamp(b)-timestamp(a))
  if(history.value){
   const requested=route.query.batch_id
   if(requested && !batches.has(String(requested))){detailError.value='未在列表中找到指定批次，请核对编号或刷新记录。';return}
   const id=requested || records.value[0]?.batch_id
   if(id)await readDetail(id,token)
  }
 }finally{if(token===sequence)loading.value=false}
}
async function exportAll(){
 if(!detail.value||exporting.value)return
 exporting.value=true;detailError.value=''
 try{
  const content=await batchExport(detail.value,url=>axios.get(url))
  const url=URL.createObjectURL(new Blob([JSON.stringify(content,null,2)],{type:'application/json'}))
  const link=document.createElement('a');link.href=url;link.download=`batch_${content.batch_id}.json`;link.click();URL.revokeObjectURL(url)
 }catch(e){detailError.value=(e as Error).message}finally{exporting.value=false}
}
watch(()=>[route.query.view,route.query.batch_id,setup.value],()=>{if(setup.value)sequence++;else void load()},{flush:'sync'})
onMounted(()=>{if(!setup.value)void load()})
onUnmounted(()=>{sequence++})
</script>
<style scoped>
.group-conditions{min-width:260px;line-height:1.8}.group-conditions small{display:block;color:#607a91;margin-bottom:4px}.condition-note{font-size:13px}.common-conditions{display:grid;grid-template-columns:minmax(180px,1fr) minmax(100px,1fr);gap:10px;font-size:13px}.common-conditions dt,.common-conditions dd{margin:0;padding:4px 0}
.guided-entry{color:#294763;max-width:1400px;margin:auto}header,.history-heading{display:flex;justify-content:space-between;align-items:center;gap:16px;margin-bottom:24px}h2{font-size:28px;margin:0}p{line-height:1.8;color:#607a91}
.entry-grid,.draft-picker{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;margin-bottom:18px}
.action,.recent,.attention,.batch-detail,.draft-picker button{background:white;border:1px solid var(--edge);border-radius:18px;box-shadow:0 4px 18px #22456e07}
.action,.recent button,.draft-picker button{font:inherit;text-align:left;color:inherit;cursor:pointer}
.action{position:relative;display:flex;flex-direction:column;align-items:flex-start;gap:6px;padding:22px 24px;transition:border-color .18s,box-shadow .18s}
.action.new{background:linear-gradient(115deg,var(--wash),var(--mist));border-color:color-mix(in srgb,var(--bloom) 22%,white)}
.action:not(:disabled):hover,.draft-picker button:hover{border-color:var(--bloom);box-shadow:0 5px 18px #22456e12}
.action:disabled,.draft-picker button:disabled{cursor:default;background:#f8fafd;color:#60758c}
.action strong{font-size:19px;line-height:1.5}
.action span:last-child{font-size:13px;line-height:1.6;color:#526b85;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.action .icon{display:grid;place-items:center;background:var(--mist);color:var(--bloom);border-radius:13px;width:44px;height:44px;margin-bottom:8px}
.new .icon{color:white;background:var(--bloom)}
.action:disabled .icon{color:#647e98;background:#eaf0f6}
.icon svg,.refresh svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.action:enabled::after,button.recent-row::after{content:'';width:7px;height:7px;border-top:2px solid;border-right:2px solid;transform:rotate(45deg);color:var(--bloom)}
.action:enabled::after{position:absolute;right:26px;top:35px}
.draft-picker{grid-template-columns:repeat(auto-fit,minmax(min(210px,100%),1fr))}.draft-picker button{padding:16px 20px;overflow-wrap:anywhere}
.draft-picker span{display:block;margin-top:6px;font-size:12px;color:#536f87}
.recent{padding:0 24px 8px}
.recent-heading,.attention{display:flex;align-items:center;justify-content:space-between;gap:12px}
.recent-heading{padding:16px 0}
.recent-heading h3,.attention h3{margin:0;font-size:18px}
.recent button{background:none;border:0}
.recent .refresh,.recent .all-records{display:flex;align-items:center;gap:6px;font-weight:600;font-size:13px;color:var(--bloom);padding:7px 10px;border-radius:8px}
.recent .all-records{margin:6px auto}
.refresh svg{width:17px;height:17px}
.recent-row{display:grid;width:100%;grid-template-columns:minmax(0,1fr) 12% 15% 170px 16px;align-items:center;justify-items:start;gap:12px;padding:13px 16px;font-variant-numeric:tabular-nums}
.recent .columns{background:var(--mist);color:#536b85;font-size:13px;padding-block:10px;border-radius:9px}
.recent button.recent-row + button.recent-row{border-top:1px solid #eaf0f6}
.recent-row strong{max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:600}
.recent-row time{color:#526b85;font-size:13px}
.recent button:hover{background:var(--mist)}
.recent .record-status[data-state="paused"]{background:#fff2ce;color:#815613}
.no-records{text-align:center;color:#60758c;padding:32px 16px 48px;line-height:1.8}
.guided-entry>.el-alert{margin-bottom:16px}
.attention{margin:0 0 16px;padding:18px 24px;background:#fffaed;border-color:#efce86}
.attention div{min-width:0;overflow-wrap:anywhere}
.attention strong,.attention span{color:#805624;font-size:13px}
.attention h3{margin:5px 0}
@media(max-width:1000px){.entry-grid,.draft-picker{gap:10px}.action{padding:18px 14px}.action:enabled::after{right:18px}.action span:last-child{white-space:normal;overflow-wrap:anywhere}}
@media(max-width:760px){
 .entry-grid,.draft-picker{grid-template-columns:1fr}.action{display:grid;grid-template-columns:auto 1fr;column-gap:14px;row-gap:1px;padding:14px 36px 14px 15px}
 .action strong{font-size:17px}.action .icon{grid-row:1/3;margin:0}.action:enabled::after{top:calc(50% - 5px)}
 .attention{padding:16px;flex-wrap:wrap}.recent{padding:0 16px 8px}.recent .columns{display:none}.recent-heading{padding:10px 0}
 .recent-row{grid-template-columns:minmax(0,1fr) auto;gap:6px;padding:12px 0}.recent button.recent-row::after{display:none}
 .recent-row .record-status{grid-row:1;grid-column:2;justify-self:end}.recent-row time{grid-row:2;grid-column:1}.recent-row>span:first-of-type{justify-self:end;font-size:13px}
}
.history-heading{margin-top:24px}.history-layout{display:grid;grid-template-columns:minmax(220px,300px) minmax(0,1fr);gap:24px}.history-layout nav{display:flex;flex-direction:column;gap:12px}.history-layout nav button{text-align:left;border:1px solid #d7e6f4;border-radius:10px;padding:16px;background:white;color:#294763;cursor:pointer;display:flex;flex-direction:column;gap:8px;overflow-wrap:anywhere}.history-layout nav button.selected{border-color:#1688e8;background:#edf6ff}.batch-detail{min-width:0}.batch-detail>small{overflow-wrap:anywhere}.detail-actions{display:flex;flex-wrap:wrap;gap:10px;margin:20px 0}.table-scroll{overflow:auto}table{width:100%;border-collapse:collapse;font-size:13px}td,th{padding:10px;text-align:left;border-bottom:1px solid #e3ebf3;overflow-wrap:anywhere}details{margin-top:20px}summary{cursor:pointer}pre{max-height:400px;overflow:auto;background:#f4f8fc;padding:16px;font-size:12px}li{font-size:13px;overflow-wrap:anywhere;margin:10px 0}@media(max-width:800px){.history-layout{grid-template-columns:1fr}.batch-detail{padding:20px}}
.history-mode{display:flex;flex-direction:column;padding-bottom:8px;box-sizing:border-box}.history-mode>header{margin-bottom:12px;flex-shrink:0}.history-mode>header h2{font-size:23px}.history-mode>header p{margin:5px 0 0;font-size:13px}.history-mode .history-heading{margin:0 0 12px;flex-shrink:0}.history-heading h3{font-size:14px;margin:0}.record-count{display:inline-block;margin-left:6px;padding:2px 8px;border-radius:12px;background:#e5eff9;color:#56728d;font-size:12px;font-weight:500}.history-mode .history-layout{grid-template-columns:minmax(210px,260px) minmax(0,1fr);gap:20px;align-items:start}.history-mode .history-layout nav{position:sticky;top:96px;max-height:calc(100dvh - 112px);overflow-y:auto;overscroll-behavior:contain;min-height:0;gap:8px;padding:2px 6px 4px 2px;scrollbar-width:thin}.history-mode .history-layout nav button{flex-shrink:0;padding:15px 16px;gap:9px;border-color:#e1e9f1;border-radius:10px;transition:background .15s,border-color .15s}.history-mode .history-layout nav button:hover{background:#f5f9fd;border-color:#aac9e7}.history-mode .history-layout nav button.selected{background:#edf5ff;border-color:#87b7eb;box-shadow:inset 3px 0 #3186d8}.history-mode .history-layout nav button strong{font-size:14px;line-height:1.5}.history-mode .history-layout nav button small{font-size:12px;color:#6d8093}.record-meta{display:flex;align-items:center;justify-content:space-between;font-size:12px;color:#6d8093}.record-status{display:inline-flex;align-items:center;font-size:12px;line-height:1.5;padding:3px 8px;border-radius:6px;background:#eef2f6;color:#62758a;white-space:nowrap}.record-status[data-state="completed"]{background:#eaf5ef;color:#337759}.record-status[data-state="failed"],.record-status[data-state="interrupted"]{background:#fff0ed;color:#a64f3e}.record-status[data-state="running"]{background:#e8f1ff;color:#286cb2}.history-mode .batch-detail{padding:24px 28px;border-color:#e1e9f1;border-radius:12px}.detail-heading{display:flex;align-items:center;justify-content:space-between;gap:16px}.detail-heading h3{font-size:22px;line-height:1.4;margin:0;overflow-wrap:anywhere}.detail-meta{font-size:13px;margin:9px 0 0}.detail-actions .el-button{margin-left:0;font-size:13px}.batch-detail details{padding:13px 0;border-top:1px solid #e7edf3;font-size:13px}.batch-detail details summary{color:#47617a;font-weight:500}.batch-id{overflow-wrap:anywhere}.batch-detail table th{background:#f5f8fc;color:#62758a;font-size:12px;white-space:nowrap}.batch-detail table td{font-size:12px;vertical-align:top}.batch-detail table tbody tr:hover{background:#f8fbfe}
@media(max-width:800px){.history-mode{height:auto;min-height:0}.history-mode .history-layout{display:grid;grid-template-columns:1fr;overflow:visible}.history-mode .history-layout nav{position:static;max-height:220px}.history-mode .batch-detail{overflow:visible;padding:20px 16px}.detail-heading h3{font-size:20px}.history-mode .history-layout nav button{padding:12px}.detail-actions{gap:8px}.common-conditions{grid-template-columns:1fr 1fr}}
</style>
