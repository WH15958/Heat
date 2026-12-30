<template>
  <section class="progress-monitor" aria-label="实验进度">
    <div class="monitor-heading">
      <div>
        <span class="monitor-eyebrow">实验进度监控</span>
        <h3>{{ experimentName }}</h3>
        <p class="monitor-id">批次编号 {{ batch?.batch_id || runId }}</p>
      </div>
      <span class="monitor-status" :data-state="statusTone">{{ displayStateLabel }}</span>
    </div>

    <div v-if="!showCompletion" class="monitor-actions">
      <el-button v-if="batch?.state==='running'&&!batch?.pause_pending" :disabled="busy || !!readError" @click="emit('control','pause')">暂停</el-button>
      <el-button v-if="batch?.state==='paused'||batch?.pause_pending" :disabled="busy || !!readError" @click="emit('control','resume')">{{ batch?.pause_pending ? '取消暂停' : '继续批次' }}</el-button>
      <el-button v-if="['running','paused'].includes(batch?.state) || batch?.cleanup_pending || stopError" type="danger" :disabled="stopping" @click="emit('control','stop')">{{ stopError ? '重试停止批次' : '停止批次' }}</el-button>
      <el-button v-if="batch?.recovery_required" type="warning" :disabled="busy || !!readError" @click="emit('control','acknowledge-interrupted')">现场确认后解除锁定</el-button>
      <router-link class="history-link" :to="historyTarget">查看批次记录</router-link>
    </div>

    <div v-if="readError" class="monitor-alert warning" role="alert">{{ readError }}</div>
    <div v-if="stopError" class="monitor-alert danger" role="alert">{{ stopError }}</div>
    <div v-if="batch?.cleanup_in_progress" class="monitor-alert info" role="status">正在清理设备，等待停止确认。</div>
    <div v-else-if="cleanupUnconfirmed" class="monitor-alert warning" role="status">设备清理尚未确认，请核对现场状态。</div>
    <div v-if="!showCompletion && persistenceStatus==='error'" class="monitor-alert danger" role="alert">批次记录保存失败，请检查存储并保留恢复记录。</div>
    <div v-if="batch?.recovery_required" class="monitor-alert danger" role="alert">批次已锁定。请现场确认所有设备停止，检查液路和残液后再解除锁定。</div>
    <div v-if="batch?.pause_pending" class="monitor-alert warning" role="status">已请求暂停，当前动作完成后暂停，不派发下一段。</div>
    <div v-if="batch?.error" class="monitor-alert danger" role="alert">{{ batch.error }}</div>

    <BatchCompletionPanel v-if="showCompletion" :experiment-name="experimentName" :completed-count="completedGroups"
      :total-count="totalGroups" :persistence-status="persistenceStatus" :exporting="exporting"
      @history="$router.push(historyTarget)" @export="emit('export')" />
    <component :is="showCompletion ? 'details' : 'div'" class="monitor-hero" :class="{stale}">
      <summary v-if="showCompletion">最后动作快照</summary>
      <div class="hero-heading">
        <div>
          <span v-if="!showCompletion" class="monitor-eyebrow">{{ terminalRun ? '最后动作快照' : '当前动作' }}</span>
          <h4>{{ operationTitle }}</h4>
          <p>{{ operationDescription }}</p>
        </div>
        <span class="phase-pill">{{ phaseLabel }}</span>
      </div>
      <div v-if="dripWait && !terminalRun && !batch?.stop_requested && !batch?.cleanup_in_progress" class="reading-grid">
        <div class="reading-card">
          <small>滴液等待剩余</small>
          <strong>{{ dripRemaining }}</strong>
          <span>{{ batch?.state==='paused' ? '已暂停，继续后恢复计时' : '按设定时长等待，计时结束不代表管路已排空。' }}</span>
        </div>
      </div>
      <div v-else-if="!dripWait" class="reading-grid">
        <div v-for="reading in readings" :key="reading.device_id" class="reading-card">
          <small>{{ deviceLabel(reading.device_id) }}</small>
          <strong>{{ reading.read_ok ? formatTemperature(reading.value) : '温度未知' }}</strong>
          <span v-if="reading.target!=null">目标 {{ reading.target }} ℃{{ reading.tolerance!=null ? ` ±${reading.tolerance}℃` : '' }}</span>
          <b :class="{reached:reading.status==='已达标'}">{{ reading.status }}</b>
        </div>
        <div v-if="activity.ramp_remaining_seconds>0" class="reading-card">
          <small>最短升温剩余</small>
          <strong>{{ seconds(activity.ramp_remaining_seconds) }}</strong>
          <span>倒计时结束后再判断到温</span>
        </div>
        <div v-if="activity?.stable_required_seconds!=null" class="reading-card">
          <small>连续稳定</small>
          <strong>{{ seconds(activity.stable_seconds) }} / {{ seconds(activity.stable_required_seconds) }}</strong>
          <span>越界或暂停后重新计时</span>
        </div>
        <div v-if="activity?.hold_mode==='timed' && activity.remaining_seconds!=null" class="reading-card">
          <small>定时保温剩余</small>
          <strong>{{ seconds(activity.remaining_seconds) }}</strong>
          <span>以设备完成确认为准</span>
        </div>
        <div v-if="activity?.duration_seconds!=null && activity?.remaining_seconds!=null && activity?.qualified_seconds==null" class="reading-card">
          <small>{{ activity.wait_type==='flow_duration' ? '流量排液剩余' : activity.reference ? '设定时长参考剩余' : '有效计时剩余' }}</small>
          <strong>{{ seconds(activity.remaining_seconds) }}</strong>
          <span>{{ activity.reference ? '以设备完成确认为准' : '暂停期间不计时' }}</span>
        </div>
        <div v-for="(device,id) in activity?.devices||{}" :key="id" class="reading-card">
          <small>{{ deviceLabel(String(id)) }}</small>
          <strong>{{ deviceStatus(device) }}</strong>
          <span v-if="device.fault_code">故障码 {{ device.fault_code }}</span>
        </div>
        <div v-if="!terminalRun && !readings.length && !Object.keys(activity?.devices||{}).length" class="reading-card empty-reading">
          <small>当前读数</small>
          <strong>{{ currentStepLabel }}</strong>
          <span>等待设备返回可展示的读数</span>
        </div>
      </div>
    </component>

    <ol class="stage-track" aria-label="实验阶段">
      <li v-for="(name,index) in stageNames" :key="name" :class="stageState(batch || {},index)" :aria-current="stageState(batch || {},index)==='running' ? 'step' : undefined">
        <span class="stage-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path :d="stagePath(index)" /></svg></span>
        <strong>{{ name }}</strong>
        <small>{{ stageLabels[stageState(batch || {},index)] || '待执行' }}</small>
      </li>
    </ol>

    <div class="summary-grid">
      <div class="summary-card progress-card">
        <small>整批完成组数</small>
        <strong>{{ completedGroups }} / {{ totalGroups }}</strong>
        <div class="progress-track"><span :style="{width: `${progressPercent}%`}" /></div>
      </div>
      <div class="summary-card">
        <small>当前实验组</small>
        <strong>{{ currentGroupLabel }}</strong>
        <span>{{ phaseLabel }}</span>
      </div>
      <div class="summary-card">
        <small>整批累计用时</small>
        <strong>{{ batch ? batchElapsedLabel(batch) : '—' }}</strong>
        <span>{{ stale ? '状态已过期' : terminalRun ? '已结束 · 用时已固定' : '含暂停时间，持续更新' }}</span>
      </div>
      <div class="summary-card" v-if="batch?.turntable">
        <small>接样瓶位</small>
        <strong>{{ bottleLabel(batch.turntable.current_bottle) }}</strong>
        <span>目标 {{ bottleLabel(batch.turntable.target_bottle) }}</span>
      </div>
      <div class="summary-card" v-else-if="batch?.priming">
        <small>预充进度</small>
        <strong>{{ primingSummary }}</strong>
        <span>初始化与预充每批执行一次</span>
      </div>
    </div>

    <section v-if="groups.length" class="groups-panel" aria-label="各组进度">
      <div class="groups-heading">
        <div>
          <span class="monitor-eyebrow">执行明细</span>
          <h4>各组实验进度</h4>
        </div>
        <button class="text-button" type="button" @click="showCompleted=!showCompleted">{{ showCompleted ? '折叠已完成组' : '展开已完成组' }}</button>
      </div>
      <div class="group-list">
        <article v-for="group in visibleGroups" :key="group.index" class="group-card" :class="{current:group.index===batch?.current_group, completed:group.state==='completed'}">
          <div class="group-number">{{ group.index }}</div>
          <div class="group-content">
            <div class="group-heading"><strong>第 {{ group.index }} 组</strong><span class="group-status" :data-state="group.state">{{ groupLabel(group.state) }}</span></div>
            <p>{{ groupCondition(group) }}</p>
            <div v-if="group.bottle_number!=null || group.collection_status" class="group-meta">
              <span>产物瓶 {{ bottleLabel(group.bottle_number) }}</span>
              <span>收取 {{ collectionStatusLabel(group.collection_status) }}</span>
            </div>
            <div v-for="trace in group.hold_feed||[]" :key="trace.device_id" class="trace-line">
              {{ deviceLabel(trace.device_id) }} · 计划 {{ seconds(trace.scheduled_seconds) }} · 完成 {{ seconds(trace.completed_seconds) }}
            </div>
          </div>
        </article>
      </div>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import BatchCompletionPanel from './BatchCompletionPanel.vue'
import { batchCompletionConfirmed, batchElapsedLabel, batchPersistenceStatus, cleanupNeedsAttention, collectionStatusLabel, formatTemperature, stageNames, stagePaths, stageState, temperatureReadingStatus, turntableBottleLabel } from '../experiment/guidedProgress'
import { conditionLabel } from '../experiment/multiFeed'
import { guidedDeviceLabel, primingSummary as primingSummaryText } from '../experiment/guidedProgressLabels'

const props=withDefaults(defineProps<{
  batch:any
  runId:string
  stale?:boolean
  readError?:string
  stopError?:string
  busy?:boolean
  stopping?:boolean
  exporting?:boolean
  entryPath?:string
  stateLabel?:string
}>(),{stale:false,readError:'',stopError:'',busy:false,entryPath:'/experiment/batch'})
const emit=defineEmits<{control:[action:string];export:[]}>()
const historyTarget=computed(()=>({path:props.entryPath,query:{view:'history',batch_id:props.runId}}))
const showCompletion=computed(()=>props.batch?.batch_id===props.runId && !props.stale && !props.readError &&
  !props.stopping && !props.stopError && batchCompletionConfirmed(props.batch))
const persistenceStatus=computed(()=>props.batch && batchPersistenceStatus(props.batch))
const showCompleted=ref(false)
const states:Record<string,string>={idle:'未运行',pending:'待执行',running:'执行中',paused:'已暂停',completed:'已完成',failed:'失败',stopped:'已停止',interrupted:'中断待确认',ready:'准备就绪'}
const phases:Record<string,string>={preparing:'批次准备与机械回零',priming:'初始化、加热与预充',ready:'预充完成，等待正式启动',experiments:'正式实验执行',indexing:'清洗后换瓶',finishing:'批次收尾与机械回零'}
const stageLabels:Record<string,string>={pending:'待执行',running:'进行中',completed:'已完成',paused:'已暂停',failed:'失败',stopped:'已结束',stopping:'正在停止',cleanup:'清理中'}
const dripWait=computed(()=>props.batch?.progress?.step_id==='turntable_settle')
const dripDescriptions:Record<string,string>={
  preparing:'等待管口残液滴落，随后检查回零条件并定位到 1 号瓶。',
  indexing:'等待管口残液滴落，随后检查换瓶条件并转到下一瓶。',
  finishing:'等待管口残液滴落，随后确认设备停机并回到机械原点。',
}
const activity=computed(()=>{
  const progress=props.batch?.progress
  if(!dripWait.value)return progress?.activity||{}
  // Older servers also used the post-cleaning label during startup.
  const title=!progress.activity && props.batch.phase==='preparing' ? '首次回零前等待滴液' : progress.step_label
  return {...progress.activity,title,description:dripDescriptions[props.batch.phase]}
})
const dripRemaining=computed(()=>{
  const remaining=activity.value.remaining_seconds
  if(props.stale || props.readError || !Number.isFinite(remaining) || remaining<0)return '未确认'
  return Math.ceil(remaining)+' 秒'
})
const readings=computed(()=>Array.isArray(activity.value.readings)
  ? activity.value.readings.map((reading:any)=>({...reading,status:temperatureReadingStatus(reading,activity.value.wait_type)}))
  : [])
const groups=computed(()=>Array.isArray(props.batch?.groups)?props.batch.groups:[])
const visibleGroups=computed(()=>groups.value.filter((group:any)=>showCompleted.value||group.state!=='completed'||group.index===props.batch?.current_group))
const totalGroups=computed(()=>Number(props.batch?.total_groups ?? groups.value.length ?? 0))
const completedGroups=computed(()=>groups.value.filter((group:any)=>group.state==='completed').length)
const progressPercent=computed(()=>totalGroups.value>0?Math.min(100,Math.round(completedGroups.value/totalGroups.value*100)):0)
const terminalRun=computed(()=>['completed','failed','stopped','interrupted'].includes(props.batch?.state))
const cleanupUnconfirmed=computed(()=>cleanupNeedsAttention(props.batch))
const computedStateLabel=computed(()=>{
  if(props.readError||props.stale)return '状态未知'
  if(!props.batch)return '读取中'
  if(props.batch.recovery_required)return '等待现场恢复'
  if(cleanupUnconfirmed.value)return '清理未确认'
  return states[props.batch.state]||'状态未知'
})
const displayStateLabel=computed(()=>props.stateLabel||computedStateLabel.value)
const statusTone=computed(()=>{
  if(props.stale||props.readError)return 'stale'
  if(props.batch?.recovery_required)return 'interrupted'
  if(cleanupUnconfirmed.value)return 'cleanup_pending'
  if(persistenceStatus.value==='error')return 'failed'
  return props.batch?.state||'unknown'
})
const phaseLabel=computed(()=>phases[props.batch?.phase]||props.batch?.phase||'记录动作')
const currentStepLabel=computed(()=>props.batch?.state==='completed'?'全部实验组已完成':props.batch?.phase==='ready'?'预充已完成，等待正式启动':props.batch?.progress?.step_label||(props.batch?.state==='running'?'正在准备执行':'暂无步骤信息'))
const currentGroupLabel=computed(()=>['preparing','priming','ready'].includes(props.batch?.phase)?'批次准备':props.batch?.phase==='finishing'?'批次收尾':props.batch?.current_group?`第 ${props.batch.current_group} 组`:'—')
const experimentName=computed(()=>props.batch?.experiment_name||props.batch?.request?.experiment_name||props.batch?.name||'未命名实验')
const operationTitle=computed(()=>props.batch?.cleanup_in_progress?'正在清理设备':terminalRun.value?'已结束 · '+(activity.value.title||props.batch?.progress?.step_label||'本批实验'):props.batch?.stop_requested?'正在停止本批次':activity.value.title||currentStepLabel.value)
const operationDescription=computed(()=>props.batch?.cleanup_in_progress?'等待设备停止和资源释放确认。':terminalRun.value?(props.batch?.cleanup_required?'清理未确认，请检查恢复事项。':props.batch?.recovery_required?'批次已中止，仍需现场检查并解除恢复锁定。':'最后一次动作与读数保留如下。'):props.batch?.stop_requested?'停止请求已发出，等待设备与记录处理完成。':activity.value.description||'以下显示已确认的步骤信息。')
const primingSummary=computed(()=>primingSummaryLabel(props.batch))
function stagePath(index:number){
  const state=stageState(props.batch||{},index)
  return state==='completed'?'M5 12l4 4L19 6':state==='paused'?'M8 5v14M16 5v14':state==='failed'?'M12 4v10M12 18v2':stagePaths[index]
}
function deviceLabel(id:string){return guidedDeviceLabel(id)}
function primingSummaryLabel(batch:any):string{return primingSummaryText(batch)}
function seconds(value:unknown){return typeof value==='number'&&Number.isFinite(value)?Math.floor(value)+' 秒':'未确认'}
function deviceStatus(device:any){
  if(device.read_ok!==true)return '状态未知'
  if(device.relay_energized!=null)return '已确认 '+(device.relay_energized?'NC':'NO')
  if(device.busy===true||device.running===true||device.control_active===true)return '设备运行中'
  if(device.result==='completed')return '动作已完成'
  if(device.running===false)return '设备已停止'
  return '等待设备确认'
}
function groupLabel(state:string){return states[state]||state||'未知'}
function groupCondition(group:any){
  if(group.conditionSource)return group.conditionSource
  if(group.lane_conditions)return conditionLabel(group.lane_conditions)
  if(Array.isArray(group.parameters)&&group.parameters.length)return '设定参数 · '+group.parameters.join(' / ')
  return '条件未记录'
}
function bottleLabel(value:unknown){return turntableBottleLabel(value)}
</script>

<style scoped>
.batch-completion{margin-top:18px}
details.monitor-hero{padding:14px 18px;border:1px solid #d8e5f0;background:#f7fafd}
details.monitor-hero summary{cursor:pointer;font-size:14px;color:#48657f}
details.monitor-hero[open] summary{margin-bottom:14px}
.progress-monitor{margin-top:24px;padding:26px;border:1px solid #d8e5f0;border-radius:18px;background:linear-gradient(180deg,#fff 0%,#fbfdff 100%);box-shadow:0 12px 30px rgba(35,75,112,.07);color:#243e58}
.monitor-heading,.hero-heading,.groups-heading,.group-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:18px}
.monitor-eyebrow{display:block;color:#6c8298;font-size:12px;letter-spacing:.08em}
.monitor-heading h3{margin:6px 0 0;font-size:26px;line-height:1.35}
.monitor-id{margin:5px 0 0;color:#71869b;font-size:12px;overflow-wrap:anywhere}
.monitor-status,.group-status{display:inline-flex;align-items:center;padding:7px 12px;border-radius:999px;background:#eef3f7;color:#63798d;font-size:13px;white-space:nowrap}
.monitor-status[data-state="running"]{background:#e7f3ff;color:#176da8}.monitor-status[data-state="paused"]{background:#fff3d6;color:#8a5d17}.monitor-status[data-state="completed"]{background:#e8f6ef;color:#33785c}.monitor-status[data-state="failed"],.monitor-status[data-state="interrupted"],.monitor-status[data-state="stale"]{background:#fff0ed;color:#a74b3c}.monitor-status[data-state="cleanup_pending"]{background:#fff3d6;color:#8a5d17}
.monitor-actions{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-top:18px;padding-bottom:18px;border-bottom:1px solid #e6edf3}.history-link{color:#2e73a9;text-decoration:none;font-size:13px}.history-link:hover{text-decoration:underline}
.monitor-alert{margin-top:12px;padding:11px 14px;border-radius:10px;font-size:13px;line-height:1.6}.monitor-alert.info{background:#edf7ff;color:#2d678f}.monitor-alert.warning{background:#fff7e2;color:#825d1e}.monitor-alert.danger{background:#fff0ed;color:#a54c3c}
.monitor-hero{margin-top:18px;padding:22px;border:1px solid #cce3f5;border-left:4px solid #2089dc;border-radius:14px;background:#edf7ff}.monitor-hero.stale{border-color:#dfbd75;border-left-color:#b58424;background:#fff8e8}.hero-heading h4{margin:7px 0 6px;font-size:23px;line-height:1.45}.hero-heading p{margin:0;max-width:760px}.phase-pill{padding:7px 12px;border-radius:999px;background:#fff;color:#3c6c8b;font-size:12px;white-space:nowrap}
.reading-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-top:18px}.reading-card{display:flex;min-width:0;flex-direction:column;gap:6px;padding:14px;border-radius:11px;background:#fff}.reading-card small,.summary-card small{color:#6a8196;font-size:12px}.reading-card strong{font-size:19px;overflow-wrap:anywhere}.reading-card span{color:#6b8193;font-size:12px}.reading-card b{color:#8a5d17;font-size:12px}.reading-card b.reached{color:#34745e}.empty-reading{grid-column:1/-1}
.stage-track{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:10px;margin:20px 0;padding:0;list-style:none}.stage-track li{display:flex;min-width:0;min-height:112px;flex-direction:column;gap:7px;padding:14px 12px;border:1px solid #dce7f1;border-radius:12px;background:#f6f9fc}.stage-track li strong{font-size:13px;line-height:1.45}.stage-track li small{font-size:12px;color:#71869a}.stage-icon{display:grid;place-items:center;width:28px;height:28px;border-radius:9px;background:#eaf1f7;color:#6d8296}.stage-icon svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}.stage-track li.running{border-color:#1979c0;background:#1979c0;color:#fff}.stage-track li.running small{color:#e7f5ff}.stage-track li.running .stage-icon{background:#0e639f;color:#fff}.stage-track li.completed{border-color:#b4d8c6;background:#eff8f3;color:#34745c}.stage-track li.completed .stage-icon{background:#d8efe2;color:#34745c}.stage-track li.paused,.stage-track li.stopping,.stage-track li.cleanup{border-color:#e2c27f;background:#fff8e8;color:#825d1e}.stage-track li.failed{border-color:#dfa097;background:#fff0ed;color:#a54c3c}
.summary-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}.summary-card{display:flex;min-height:94px;flex-direction:column;justify-content:center;gap:7px;padding:16px;border:1px solid #dce7f1;border-radius:12px;background:#f2f7fc}.summary-card strong{font-size:23px;line-height:1.2}.summary-card span{color:#6b8193;font-size:12px}.progress-track{height:8px;overflow:hidden;border-radius:999px;background:#d8e8f4}.progress-track span{display:block;height:100%;border-radius:inherit;background:#2089dc;transition:width .25s ease}
.groups-panel{margin-top:22px;padding-top:20px;border-top:1px solid #e1eaf1}.groups-heading{align-items:center}.groups-heading h4{margin:4px 0 0;font-size:18px}.text-button{border:0;background:transparent;color:#2e73a9;cursor:pointer;font-size:13px}.group-list{display:grid;gap:10px;margin-top:14px}.group-card{display:grid;grid-template-columns:44px minmax(0,1fr);gap:14px;padding:15px;border:1px solid #dce7f1;border-radius:12px;background:#fff}.group-card.current{border-color:#68a9d8;box-shadow:inset 3px 0 #2089dc;background:#f4faff}.group-card.completed{background:#f7fbf9}.group-number{display:grid;place-items:center;width:36px;height:36px;border-radius:10px;background:#eaf1f7;color:#45677f;font-weight:700}.group-card.current .group-number{background:#2089dc;color:#fff}.group-content p{margin:7px 0;color:#60788e;font-size:13px;line-height:1.6}.group-heading{align-items:center}.group-heading strong{font-size:15px}.group-status{padding:4px 9px;font-size:12px}.group-status[data-state="completed"]{background:#e8f6ef;color:#33785c}.group-status[data-state="running"]{background:#e7f3ff;color:#176da8}.group-status[data-state="failed"]{background:#fff0ed;color:#a74b3c}.group-meta{display:flex;flex-wrap:wrap;gap:14px;color:#6a8196;font-size:12px}.trace-line{margin-top:6px;color:#6a8196;font-size:12px}
@media(max-width:1100px){.stage-track{grid-template-columns:repeat(4,minmax(0,1fr))}.summary-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:700px){.progress-monitor{padding:18px}.monitor-heading,.hero-heading{flex-direction:column}.monitor-heading h3{font-size:22px}.stage-track{grid-template-columns:repeat(2,minmax(0,1fr))}.summary-grid{grid-template-columns:1fr}.group-card{grid-template-columns:34px minmax(0,1fr);gap:10px}.group-number{width:30px;height:30px}.reading-grid{grid-template-columns:1fr}}
</style>
