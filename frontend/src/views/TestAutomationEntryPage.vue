<template>
  <MultiFeedPage v-if="setup && !legacySetup" />
  <TestAutomationPage v-else-if="setup" />
  <div v-else class="guided-entry" :class="{'history-mode':history}">
    <header><div><h2>{{ history ? '实验记录' : '引导式（进化版）' }}</h2><p>{{ history ? '查看批次结果与温度曲线' : '以命名批次保存参数、预充与各组实验记录。' }}</p></div><el-button v-if="history" @click="router.push('/experiment/test')">返回实验入口</el-button></header>
    <el-alert v-if="draftError" :title="draftError" type="warning" :closable="false" />
    <el-alert v-if="error" :title="error" type="error" :closable="false" />
    <section v-if="attention" class="attention"><h3>有正在执行或需要处理的批次</h3><p>{{ current.experiment_name || current.request?.experiment_name || current.batch_id }} · {{ label(current.state) }}</p><p>请先查看进度或处理恢复事项，再开始新批次。本机草稿会保留。</p><el-button type="primary" @click="openCurrent">查看当前批次 / 恢复事项</el-button></section>
    <div v-if="!history" class="entry-grid">
      <section><span class="entry-icon">＋</span><h3>新建实验</h3><p>选择本批参与的进料端，按七步引导设置实验条件。</p><el-button type="primary" :disabled="loading||!!error||attention" @click="create">新建实验</el-button><el-button v-if="hasDraft" :disabled="loading||!!error||attention" @click="continueDraft">继续填写草稿</el-button><small v-if="hasDraft">本机有未完成草稿，新建前会询问是否替换。</small></section>
      <section><span class="entry-icon">▤</span><h3>历史实验</h3><p>按批次查看完整参数、预充记录、各组结果与曲线，并导出整批记录。</p><el-button @click="router.push({path:'/experiment/test',query:{view:'history'}})">查看历史实验</el-button></section>
    </div>
    <template v-else>
      <div class="history-heading"><h3>全部批次 <span class="record-count">{{ records.length }}</span></h3><el-button size="small" :loading="loading" @click="load">刷新记录</el-button></div>
      <p v-if="!loading&&!records.length&&!error">暂无已保存的批次。</p>
      <div class="history-layout">
        <nav aria-label="历史批次"><button v-for="record in records" :key="record.batch_id" :class="{selected:detail?.batch_id===record.batch_id}" :aria-current="detail?.batch_id===record.batch_id ? 'true' : undefined" :title="record.batch_id" @click="selectBatch(record.batch_id)"><strong>{{ record.experiment_name || record.request?.experiment_name || '未命名实验' }}</strong><span class="record-meta"><span class="record-status" :data-state="record.state">{{ label(record.state) }}</span><span>{{ record.total_groups || 0 }} 组</span></span><small>{{ date(record.created_at) }}</small></button></nav>
        <section v-if="detail" class="batch-detail" :aria-busy="detailLoading" tabindex="0" aria-label="实验记录详情">
          <div class="detail-heading"><h3>{{ detail.experiment_name || detail.request?.experiment_name || '未命名实验' }}</h3><span class="record-status" :data-state="detail.state">{{ label(detail.state) }}</span></div><p class="detail-meta">{{ detail.total_groups || 0 }} 组实验 · {{ date(detail.created_at) }}</p>
          <el-alert v-if="detail.error" :title="detail.error" type="error" :closable="false" />
          <el-alert v-if="finalizationFailed" title="实验组已完成，收尾回零失败；已完成样品记录保留，请检查恢复事项。" type="warning" :closable="false" />
          <el-alert v-if="detail.persistence_status==='error'" title="批次保存失败，请检查记录恢复，不能视为完整归档。" type="error" :closable="false" />
          <el-alert v-if="detailError" :title="detailError" type="warning" :closable="false" />
          <div class="detail-actions"><el-button type="primary" :loading="reusing" :disabled="loading||!!error||detailLoading||attention||!(hasGuidedAxes(reuseRequest)||hasMultiFeedConditions(reuseRequest))" @click="reuseConditions">复用本批条件新建</el-button><el-button :loading="exporting" :disabled="detailLoading" @click="exportAll">导出整批记录</el-button><el-button @click="router.push({path:'/history',query:{batch_id:detail.batch_id}})">查看记录详情与曲线</el-button></div>
          <BatchHistoryCharts :key="detail.batch_id" :batch-id="detail.batch_id" :groups="detail.groups || []" />
          <details><summary>本批预充 · {{ label(detail.priming?.status || 'pending') }}</summary><p v-if="reuseRequest?.feed_order==='multi'">{{ Object.keys(reuseRequest.lanes).sort().map((k,i)=>k+' '+(detail.priming?.completed_cycles?.[i] || 0)+' 次').join(' / ') }}</p><p v-else>A {{ detail.priming?.completed_cycles?.[0] || 0 }} 次 / B {{ detail.priming?.completed_cycles?.[1] || 0 }} 次</p><p>记录编号：{{ detail.priming?.run_id || '未生成（可查看下方已关联记录）' }}</p></details>
          <p v-if="reuseRequest?.feed_order==='multi'">多路引导实验 · {{ Object.keys(reuseRequest.lanes).sort().join('、') }}</p><p v-else-if="reuseRequest">{{ feedOrderLabel(reuseRequest.feed_order) }} · {{ reuseRequest.feed_anchor==='hold'?'正式保温内进第二路，微波持续运行':'进液完成后加热' }}</p><h4>各组实验</h4><p class="condition-note">以下为设定条件；实际温度与执行过程请查看记录详情与曲线。未执行组展示计划条件。</p><div class="table-scroll"><table><thead><tr><th>组号</th><th>状态</th><th>实验条件</th><th>产物瓶</th><th>收取状态</th><th>样品编号</th><th>记录编号</th></tr></thead><tbody><tr v-for="g in groups" :key="g.index"><td>{{ g.index }}</td><td>{{ label(g.state) }}</td><td class="group-conditions"><small>{{ g.conditionSource }}</small><div v-if="reuseRequest?.feed_order==='multi'">{{ conditionLabel(g.lane_conditions || savedPlan?.recipes?.[g.index-1]?.metadata?.lane_conditions || {}) }}<template v-if="g.parameters"><br>微波（{{ microwaveModeLabel(g.microwave_mode) }}）：{{ g.parameters[Object.keys(reuseRequest.lanes).length*2] }} ℃ · 保温 {{ g.parameters[Object.keys(reuseRequest.lanes).length*2+1] }} 分钟<span v-if="g.microwave_mode!=='auto_power'"> · {{ g.microwave_mode==='manual_power'?'功率':'升温' }} {{ g.parameters[Object.keys(reuseRequest.lanes).length*2+2] }} {{ g.microwave_mode==='manual_power'?'%':'分钟' }}</span></template></div><template v-else-if="g.parameters"><div>前驱体 A：{{ g.parameters[0] }} ℃ · 进样 {{ g.parameters[2] }} mL</div><div>前驱体 B：{{ g.parameters[1] }} ℃ · 进样 {{ g.parameters[3] }} mL</div><div>微波（{{ microwaveModeLabel(g.microwave_mode) }}）：{{ g.parameters[4] }} ℃ · 保温 {{ g.parameters[5] }} 分钟<span v-if="g.microwave_mode==='constant_rate'&&g.parameters[6]!=null"> · 升温 {{ g.parameters[6] }} 分钟</span><span v-if="g.microwave_mode==='manual_power'&&g.parameters[6]!=null"> · 功率 {{ g.parameters[6] }} %</span></div><div v-if="g.feed_order==='AB_parallel'">A、B 同时进液，完成后升温</div><div v-if="g.feed_order?.length===2">第二路：{{ g.feed_anchor==='hold'?'保温开始后':'第一路进完后' }} {{ g.delay_minutes==null?'未记录':feedClock(Math.round(g.delay_minutes*60)) }}</div></template></td><td>{{ g.bottle_number==null ? '未记录' : collectionLocationLabel(g) }}</td><td>{{ collectionStatusLabel(g.collection_status) }}<p v-if="g.collection_error">{{ g.collection_error }}</p></td><td>{{ g.sample_id || '—' }}</td><td>{{ g.run_id || '尚未生成' }}</td></tr></tbody></table></div>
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
import {multiDraftKey,conditionLabel,hasMultiFeedConditions,multiHistoryDraft} from '../experiment/multiFeed'
import { ElMessageBox } from 'element-plus'
import TestAutomationPage from './TestAutomationPage.vue'
import MultiFeedPage from './MultiFeedPage.vue'
import BatchHistoryCharts from '../components/BatchHistoryCharts.vue'
import { collectionLocationLabel } from '../experiment/guidedCollection'
import { batchExport, batchRunIds, collectionStatusLabel, turntableBottleLabel } from '../experiment/guidedProgress'
import { hasGuidedAxes, microwaveModeLabel } from '../experiment/guidedHistory'
import {testHistoryDraft as guidedHistoryDraft,testHistoryGroups as guidedHistoryGroups,testDraftKey,feedClock,feedOrderLabel} from '../experiment/testAutomation'
const route=useRoute(),router=useRouter()
const draftError=ref('')
const setup=computed(()=>route.query.new==='1'||route.query.resume==='1')
const legacySetup=computed(()=>{
 if(route.query.resume==='1')return true
 try{return setup.value && !!localStorage.getItem(testDraftKey)}catch{return false}
})
const history=computed(()=>route.query.view==='history')
const records=ref<any[]>([]),current=ref<any>({}),detail=ref<any>(null),savedPlan=ref<any>(null),related=ref<any[]>([])
const loading=ref(false),detailLoading=ref(false),exporting=ref(false),error=ref(''),detailError=ref(''),hasDraft=ref(false)
const reusing=ref(false)
const attention=computed(()=>['running','paused'].includes(current.value.state)||!!(current.value.recovery_required||current.value.cleanup_pending||current.value.cleanup_required||current.value.persistence_status==='error'))
const groups=computed(()=>guidedHistoryGroups(detail.value,savedPlan.value))
const reuseRequest=computed(()=>detail.value?.request??(savedPlan.value?.batch_id===detail.value?.batch_id?savedPlan.value?.request:null))
const commonFields=computed(()=>[
 ...Object.keys(reuseRequest.value?.lanes || {A:null,B:null}).sort().map(key=>({key:'speed_'+key.toLowerCase(),label:key+' 进样速度',unit:'脉冲/秒'})),
 {key:'drain_flow',label:'产物 / 清洗排液流量',unit:'mL/min'},
 {key:'product_drain_seconds',label:'产物排液时间',unit:'秒'},{key:'clean_drain_seconds',label:'清洗排液时间',unit:'秒'},
 {key:'clean_volume',label:'每次清洗进液量',unit:'mL'},{key:'clean_flow',label:'清洗进液流量',unit:'mL/min'},
 {key:'clean_dwell',label:'清洗停留时间',unit:'秒'},{key:'clean_cycles',label:'清洗次数',unit:'次'},
 {key:'turntable_drip_seconds',label:'收集结束后滴液等待',unit:'秒'},
])
const commonValue=(key:string)=>reuseRequest.value?.feed_order==='multi' && key.startsWith('speed_') ? reuseRequest.value.lanes[key.slice(6).toUpperCase()]?.speed_hz : reuseRequest.value?.[key]
const finalizationFailed=computed(()=>detail.value?.finalization?.status==='failed'&&groups.value.length>0&&groups.value.every((g:any)=>g.state==='completed'))
const labels:Record<string,string>={idle:'未开始',pending:'未执行',running:'运行中',paused:'暂停',completed:'已完成',failed:'失败',stopped:'已停止',interrupted:'中断待确认',ready:'准备就绪'}
const label=(state:string)=>labels[state]||state||'未知'
const date=(value:string)=>value?new Date(value).toLocaleString('zh-CN'):'时间未记录'
function checkDraft(){draftError.value='';try{hasDraft.value=!!(localStorage.getItem(multiDraftKey)||localStorage.getItem(testDraftKey))}catch{hasDraft.value=false;draftError.value='无法读取本机草稿，请检查浏览器存储权限。'}}
function continueDraft(){
 try{
  if(localStorage.getItem(multiDraftKey))void router.push('/experiment/test/multi')
  else void router.push({path:'/experiment/test',query:{new:'1'}})
 }catch{draftError.value='无法读取本机草稿，请检查浏览器存储权限。'}
}
function openCurrent(){void router.push(current.value.request?.feed_order==='multi' ? {path:'/experiment/test/multi',query:{batch_id:current.value.batch_id}} : {path:'/experiment/test',query:{resume:'1'}})}
async function create(){
 if(loading.value||error.value||attention.value)return
 if(hasDraft.value){try{await ElMessageBox.confirm('将清除本机未完成草稿，开始空白实验。已执行批次记录不受影响。','替换草稿',{type:'warning',confirmButtonText:'新建空白实验',cancelButtonText:'保留草稿'})}catch{return}}
 try{localStorage.removeItem(testDraftKey);localStorage.removeItem(multiDraftKey)}catch{error.value='无法清除本机草稿，请检查浏览器存储。';return}
 void router.push('/experiment/test/multi')
}
async function reuseConditions(){
 if(reusing.value||loading.value||error.value||detailLoading.value||attention.value||!detail.value)return
 const id=detail.value.batch_id,token=sequence
 reusing.value=true;detailError.value=''
 try{
  const multi=reuseRequest.value?.feed_order==='multi'
  const draft=(multi?multiHistoryDraft:guidedHistoryDraft)(reuseRequest.value,detail.value.experiment_name||reuseRequest.value?.experiment_name||id)
  if(localStorage.getItem(testDraftKey)||localStorage.getItem(multiDraftKey))await ElMessageBox.confirm('将用本批条件替换本机未完成草稿，旧实验记录保留。','复用历史条件',{type:'warning',confirmButtonText:'替换并填写新实验',cancelButtonText:'保留草稿'})
  const {data}=await axios.get('/api/test-automation/current')
  if(token!==sequence||detail.value?.batch_id!==id||setup.value)return
  current.value=data
  if(attention.value){detailError.value='请先处理当前批次或恢复事项，再复用历史条件。';return}
  localStorage.setItem(multi?multiDraftKey:testDraftKey,JSON.stringify(draft))
  localStorage.removeItem(multi?testDraftKey:multiDraftKey)
  continueDraft()
 }catch(e){if(e!=='cancel'&&e!=='close')detailError.value='条件复用失败：'+String((e as Error).message||e)}finally{reusing.value=false}
}
let sequence=0, loadSequence=0
async function selectBatch(id:string){
 await router.replace({path:'/experiment/test',query:{view:'history',batch_id:id}})
}
async function readDetail(id:string){
 const token=++sequence;detailLoading.value=true;detail.value=null;savedPlan.value=null;related.value=[];detailError.value=''
 try{
  const {data}=await axios.get(`/api/guided/${encodeURIComponent(id)}`)
  if(token!==sequence)return
  if(data.batch_id!==id)throw Error('批次编号不一致')
  detail.value=data
  const ids=batchRunIds(data,[])
  const results=await Promise.allSettled([axios.get(`/api/guided/${encodeURIComponent(id)}/plan`),axios.get('/api/experiments/history/runs',{params:{batch_id:id}})])
  if(token!==sequence)return
  const warnings:string[]=[]
  if(results[0].status==='fulfilled')savedPlan.value=results[0].value.data;else warnings.push('完整流程快照读取失败')
  if(results[1].status==='fulfilled')related.value=results[1].value.data
  else warnings.push('执行记录摘要读取失败')
  const missing=ids.filter(runId=>!related.value.some(run=>run.run_id===runId))
  if(missing.length)warnings.push('部分执行日志缺失：'+missing.join('、'))
  if(!ids.length)warnings.push('本批未保存执行记录编号；可通过“查看记录详情与曲线”检查历史关联。')
  detailError.value=warnings.join('；')
 }catch{if(token===sequence)detailError.value='批次读取失败，请刷新记录。'}finally{if(token===sequence)detailLoading.value=false}
}
async function load(){
 const token=++loadSequence
 sequence++;detailLoading.value=false
 detail.value=null;savedPlan.value=null;related.value=[]
 loading.value=true;error.value='';checkDraft()
 try{
  const [active,list]=await Promise.all([axios.get('/api/test-automation/current'),axios.get('/api/test-automation/batches')])
  if(token!==loadSequence)return
  current.value=active.data;records.value=list.data
  if(history.value){const requested=route.query.batch_id;const id=records.value.some(r=>r.batch_id===requested)?requested:records.value[0]?.batch_id;if(id)await readDetail(id as string);else{sequence++;detail.value=null;savedPlan.value=null;related.value=[]}}
 }catch{if(token===loadSequence)error.value='批次列表或当前状态读取失败，请刷新后重试。'}finally{if(token===loadSequence)loading.value=false}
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
watch(()=>[route.query.view,route.query.batch_id,setup.value],()=>{
 if(setup.value){sequence++;loadSequence++}else void load()
},{flush:'sync'})
onMounted(()=>{if(!setup.value)void load()})
onUnmounted(()=>{sequence++;loadSequence++})
</script>
<style scoped>
.group-conditions{min-width:260px;line-height:1.8}.group-conditions small{display:block;color:#607a91;margin-bottom:4px}.condition-note{font-size:13px}.common-conditions{display:grid;grid-template-columns:minmax(180px,1fr) minmax(100px,1fr);gap:10px;font-size:13px}.common-conditions dt,.common-conditions dd{margin:0;padding:4px 0}
.guided-entry{color:#294763;max-width:1400px;margin:auto}header,.history-heading{display:flex;justify-content:space-between;align-items:center;gap:16px;margin-bottom:24px}h2{font-size:28px;margin:0}p{line-height:1.8;color:#607a91}.entry-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px;margin-top:28px}.entry-grid section,.batch-detail,.attention{background:white;border:1px solid #d7e6f4;border-radius:16px;padding:28px}.entry-icon{font-size:32px;color:#1688e8}.entry-grid small{display:block;margin-top:16px;color:#607a91}.attention{margin:20px 0;border-color:#e8b963}.history-heading{margin-top:24px}.history-layout{display:grid;grid-template-columns:minmax(220px,300px) minmax(0,1fr);gap:24px}.history-layout nav{display:flex;flex-direction:column;gap:12px}.history-layout nav button{text-align:left;border:1px solid #d7e6f4;border-radius:10px;padding:16px;background:white;color:#294763;cursor:pointer;display:flex;flex-direction:column;gap:8px;overflow-wrap:anywhere}.history-layout nav button.selected{border-color:#1688e8;background:#edf6ff}.batch-detail{min-width:0}.batch-detail>small{overflow-wrap:anywhere}.detail-actions{display:flex;flex-wrap:wrap;gap:10px;margin:20px 0}.table-scroll{overflow:auto}table{width:100%;border-collapse:collapse;font-size:13px}td,th{padding:10px;text-align:left;border-bottom:1px solid #e3ebf3;overflow-wrap:anywhere}details{margin-top:20px}summary{cursor:pointer}pre{max-height:400px;overflow:auto;background:#f4f8fc;padding:16px;font-size:12px}li{font-size:13px;overflow-wrap:anywhere;margin:10px 0}@media(max-width:800px){.entry-grid,.history-layout{grid-template-columns:1fr}.entry-grid section,.batch-detail{padding:20px}}
.history-mode{display:flex;flex-direction:column;padding-bottom:8px;box-sizing:border-box}.history-mode>header{margin-bottom:12px;flex-shrink:0}.history-mode>header h2{font-size:23px}.history-mode>header p{margin:5px 0 0;font-size:13px}.history-mode .history-heading{margin:0 0 12px;flex-shrink:0}.history-heading h3{font-size:14px;margin:0}.record-count{display:inline-block;margin-left:6px;padding:2px 8px;border-radius:12px;background:#e5eff9;color:#56728d;font-size:12px;font-weight:500}.history-mode .history-layout{grid-template-columns:minmax(210px,260px) minmax(0,1fr);gap:20px;align-items:start}.history-mode .history-layout nav{position:sticky;top:96px;max-height:calc(100dvh - 112px);overflow-y:auto;overscroll-behavior:contain;min-height:0;gap:8px;padding:2px 6px 4px 2px;scrollbar-width:thin}.history-mode .history-layout nav button{flex-shrink:0;padding:15px 16px;gap:9px;border-color:#e1e9f1;border-radius:10px;transition:background .15s,border-color .15s}.history-mode .history-layout nav button:hover{background:#f5f9fd;border-color:#aac9e7}.history-mode .history-layout nav button.selected{background:#edf5ff;border-color:#87b7eb;box-shadow:inset 3px 0 #3186d8}.history-mode .history-layout nav button strong{font-size:14px;line-height:1.5}.history-mode .history-layout nav button small{font-size:12px;color:#6d8093}.record-meta{display:flex;align-items:center;justify-content:space-between;font-size:12px;color:#6d8093}.record-status{display:inline-flex;align-items:center;font-size:12px;line-height:1.5;padding:3px 8px;border-radius:6px;background:#eef2f6;color:#62758a;white-space:nowrap}.record-status[data-state="completed"]{background:#eaf5ef;color:#337759}.record-status[data-state="failed"],.record-status[data-state="interrupted"]{background:#fff0ed;color:#a64f3e}.record-status[data-state="running"]{background:#e8f1ff;color:#286cb2}.history-mode .batch-detail{padding:24px 28px;border-color:#e1e9f1;border-radius:12px}.detail-heading{display:flex;align-items:center;justify-content:space-between;gap:16px}.detail-heading h3{font-size:22px;line-height:1.4;margin:0;overflow-wrap:anywhere}.detail-meta{font-size:13px;margin:9px 0 0}.detail-actions .el-button{margin-left:0;font-size:13px}.batch-detail details{padding:13px 0;border-top:1px solid #e7edf3;font-size:13px}.batch-detail details summary{color:#47617a;font-weight:500}.batch-id{overflow-wrap:anywhere}.batch-detail table th{background:#f5f8fc;color:#62758a;font-size:12px;white-space:nowrap}.batch-detail table td{font-size:12px;vertical-align:top}.batch-detail table tbody tr:hover{background:#f8fbfe}
@media(max-width:800px){.history-mode{height:auto;min-height:0}.history-mode .history-layout{display:grid;grid-template-columns:1fr;overflow:visible}.history-mode .history-layout nav{position:static;max-height:220px}.history-mode .batch-detail{overflow:visible;padding:20px 16px}.detail-heading h3{font-size:20px}.history-mode .history-layout nav button{padding:12px}.detail-actions{gap:8px}.common-conditions{grid-template-columns:1fr 1fr}}
</style>
