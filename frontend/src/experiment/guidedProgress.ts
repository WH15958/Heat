export const stageNames=['回零、初始化与预充','正式进料前稳定到温','吸液与进料','微波升温与保温','降温与收集','清洗与排液','换瓶与收尾']
export const stageIds=['preparation','stabilizing','feeding','reaction','collection','cleaning','bottle_handling']
export const stagePaths=[
 'M9 3h6v4l3 3v10H6V10l3-3V3M8 14h8M10 17h4',
 'M10 14V5a2 2 0 0 1 4 0v9a4 4 0 1 1-4 0M12 9v8',
 'M5 3l4 4M3 5l4 4M8 6l10 10-4 4L4 10M16 18l5 3M9 11l3-3',
 'M3 5h18v14H3V5M6 8h10v8H6V8M19 9v2M9 10l-1 2 2 2 1-2 2 2',
 'M7 3h10M9 3v6l-5 9v3h16v-3l-5-9V3M7 16h10',
 'M12 3C9 8 5 12 5 16a7 7 0 0 0 14 0c0-4-4-8-7-13M9 16a3 3 0 0 0 3 3',
 'M20 11a8 8 0 1 0-2 7M20 4v7h-7M12 8v4l3 2',
]
// Wizard order differs from the executor's stage order.
export const setupIcons=[stagePaths[1],stagePaths[2],stagePaths[3],stagePaths[4],stagePaths[5],stagePaths[0], 'M5 3h14v18H5zM8 12l3 3 5-6']
export function activeStage(batch:any):number {
 if(batch.phase==='preparing'||batch.progress?.step_id==='turntable_home_start')return 0
 if(['indexing','finishing'].includes(batch.phase)||['turntable_next','turntable_settle','turntable_home_finish'].includes(batch.progress?.step_id))return 6
 const activity=batch.progress?.activity
 if(activity?.stage)return stageIds.indexOf(activity.stage)
 if(batch.phase==='priming'||batch.phase==='ready')return 0
 const id=batch.progress?.step_id||''
 if(id.startsWith('heat_'))return 1
 if(id.startsWith('aspirate_')||id==='feed_both')return 2
 if(id.startsWith('microwave_')||id==='hold')return 3
 if(id.startsWith('cool_')||id==='recheck_temperature'||id==='product_route'||id.startsWith('collect_'))return 4
 return id.startsWith('clean_')?5:-1
}
export function stageState(batch:any,index:number):string {
 const current=activeStage(batch), terminal=['completed','failed','stopped','interrupted'].includes(batch.state)
 if(index===0&&batch.priming?.status==='completed'&&batch.phase!=='preparing')return 'completed'
 if(batchCompletionConfirmed(batch))return 'completed'
 if(index<current)return 'completed'
 if(index!==current)return 'pending'
 if(index===6&&batch.finalization?.status==='failed')return 'failed'
 if(batch.cleanup_in_progress)return 'cleanup'
 if(terminal)return batch.state==='failed'?'failed':batch.state==='completed'?'completed':'stopped'
 if(batch.stop_requested)return 'stopping'
 if(batch.state==='paused')return 'paused'
 return batch.state==='running'?'running':'pending'
}
export function staleStatus(last:number,now:number,error:string){return !!error||!last||now-last>6000}
export function batchElapsedLabel(batch:any):string {
 const elapsed=batch.elapsed_seconds
 if(typeof elapsed!=='number'||!Number.isFinite(elapsed)||elapsed<0)return '未记录'
 const seconds=Math.floor(elapsed)
 return `${Math.floor(seconds/3600)}:${String(Math.floor(seconds/60)%60).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`
}
export function batchCompletionConfirmed(batch:any):boolean {
 return batch?.state==='completed'&&batch.phase!=='priming'&&!batch.stop_requested&&!batch.pause_pending&&!batch.error&&
  !batch.cleanup_in_progress&&!batch.cleanup_pending&&!batch.cleanup_required&&!batch.recovery_required&&
  (batch.finalization==null?batch.request?.turntable_drip_seconds==null:batch.finalization.status==='completed')
}
export function cleanupNeedsAttention(batch:any):boolean {
 const terminal=['completed','failed','stopped','interrupted'].includes(batch?.state)
 return Boolean(!batch?.recovery_required && (batch?.cleanup_in_progress ||
  (terminal && (batch?.cleanup_pending || batch?.cleanup_required))))
}
export function collectionStatusLabel(status:unknown):string {
 return ({pending:'未收取',collecting:'收取中',collected:'已收取',possibly_partial:'可能部分收取'} as Record<string,string>)[String(status)]||'未记录'
}
export function turntableBottleLabel(value:unknown):string {
 return typeof value==='number'&&Number.isInteger(value)&&value>=1?`${value} 号瓶`:'未确认'
}
function linkedRunIds(batch:any):string[]{
 return [batch.priming?.run_id,...(batch.groups||[]).map((g:any)=>g.run_id)].filter(Boolean)
}
export function batchRunIds(batch:any,runs:any[]):string[]{
 return [...new Set<string>([...linkedRunIds(batch),
  ...runs.filter(r=>r.metadata?.batch_id===batch.batch_id).map(r=>r.run_id)].filter(Boolean))]
}
export function batchPersistenceStatus(batch:any):string|undefined {
 if(batch.priming?.persistence_status==='error'||batch.groups?.some((g:any)=>g.persistence_status==='error'))return 'error'
 return batch.persistence_status
}
export async function batchExport(batch:any,get:(url:string,options?:{params:{batch_id:string}})=>Promise<{data:any}>){
 if(!batch.batch_id)throw new Error('批次编号缺失，未导出')
 if(batchPersistenceStatus(batch)==='error')throw new Error('本批记录保存失败，请先处理记录恢复')
 const groups=batch.groups||[]
 const completedTotal=batch.state==='completed' && Number.isInteger(batch.total_groups) ? batch.total_groups : null
 if(completedTotal!=null && (groups.length!==completedTotal || groups.some((g:any)=>g.state!=='completed')))
  throw new Error('本批实验组记录不完整，未导出')
 // Extra logs with matching metadata must not mask a repeated run ID in the checkpoint.
 const linked=linkedRunIds(batch)
 if(new Set(linked).size!==linked.length)throw new Error('批次执行记录编号重复，未导出')
 const {data:runs}=await get('/api/experiments/history/runs',{params:{batch_id:batch.batch_id}})
 const ids=batchRunIds(batch,runs)
 const selected=new Set(ids)
 const checkOwner=(run:any)=>{
  const owner=run.metadata?.batch_id
  if(owner!=null&&owner!==''&&owner!==batch.batch_id)throw new Error(`记录 ${run.run_id} 的批次编号不一致，未导出`)
 }
 for(const run of runs)if(selected.has(run.run_id))checkOwner(run)
 const expected=groups.filter((g:any)=>g.state!=='pending').length+(batch.priming?.status==='completed'||batch.priming?.run_id?1:0)
 if(!ids.length||ids.length<expected)throw new Error('批次记录缺失，未导出；请检查预充及各组记录')
 const details=await Promise.all(ids.map(async id=>{
  const {data}=await get(`/api/experiments/history/runs/${encodeURIComponent(id)}`)
  if(data.run_id!==id||data.persistence_status==='error'||data.log_saved===false)throw new Error(`记录 ${id} 缺失或保存失败，未导出`)
  checkOwner(data)
  return data
 }))
 const {data:plan}=await get(`/api/guided/${encodeURIComponent(batch.batch_id)}/plan`)
 if(!plan||plan.batch_id!==batch.batch_id||!plan.request||!plan.priming||!Array.isArray(plan.recipes)||
  (completedTotal!=null&&plan.recipes.length!==completedTotal))throw new Error('批次流程快照缺失或不匹配，未导出')
 return {exported_at:new Date().toISOString(),batch_id:batch.batch_id,batch,plan,count:details.length,runs:details}
}

export function downloadBatch(content:Awaited<ReturnType<typeof batchExport>>){
 const url=URL.createObjectURL(new Blob([JSON.stringify(content,null,2)],{type:'application/json'}))
 try{
  const link=document.createElement('a')
  link.href=url
  link.download=`batch_${content.batch_id}.json`
  link.click()
 }finally{URL.revokeObjectURL(url)}
}

export function formatTemperature(value:unknown):string {
 return typeof value==='number'&&Number.isFinite(value)?`${value.toFixed(1)} ℃`:'温度未知'
}

export function temperatureReadingStatus(reading:any,waitType?:string):string {
 if(!reading.read_ok)return '读取未确认'
 if(reading.target==null)return '最新读数'
 if(waitType==='microwave_temperature_reached'&&reading.tolerance==null){
  return reading.value>=reading.target?'已达标':'等待达到目标温度'
 }
 const reached=waitType==='heater_pair_reached'?reading.value>=reading.target:
  reading.tolerance!=null?Math.abs(reading.value-reading.target)<=reading.tolerance:reading.value<=reading.target
 return reached?'已达标':'等待达标'
}

// Presentation only. Never infer successful completion from elapsed time or group count.
export function batchArtwork(batch:any, stale:boolean, waitType?:string) {
 if(stale)return 'offline'
 if(batch.stop_requested||cleanupNeedsAttention(batch)||batch.recovery_required||batch.error||batch.pause_pending)return 'neutral'
 if(batchCompletionConfirmed(batch))return 'complete'
 if(batch.state!=='running')return 'neutral'
 return waitType==='heater_pair_reached'||waitType==='microwave_temperature_reached'?'warming':'running'
}
