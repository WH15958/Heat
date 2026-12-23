export const guidedDeviceLabels:Record<string,string>={
  heater1:'前驱体 A 加热器',heater2:'前驱体 B 加热器',heater3:'前驱体 C 加热器',heater4:'前驱体 D 加热器',
  syringe_pump1:'注射泵 A',syringe_pump2:'注射泵 B',syringe_pump3:'注射泵 C',syringe_pump4:'注射泵 D',
  microwave1:'微波反应仪',pump1:'蠕动泵',valve1:'三通阀',turntable1:'产物收集转盘',
}

export function guidedDeviceLabel(id:string){return guidedDeviceLabels[id]||id}

export function primingLaneKeys(request:any):string[]{
  const lanes=Object.keys(request?.lanes||{}).filter(key=>/^[ABCD]$/.test(key)).sort()
  if(lanes.length)return lanes
  return ['A','B','C','D'].filter(lane=>request?.[`prime_volume_${lane.toLowerCase()}`]!=null||request?.[`initialization_${lane.toLowerCase()}`]!=null)
}

export function primingSummary(batch:any):string{
  const lanes=primingLaneKeys(batch?.request)
  const cycles=Array.isArray(batch?.priming?.completed_cycles)?batch.priming.completed_cycles:[]
  return lanes.length?lanes.map((lane,index)=>`${lane} ${cycles[index]??0}`).join(' / '):'待确认'
}
