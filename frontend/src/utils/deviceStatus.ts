import type { SyringeState } from '../api/syringePumps'
import type { TurntableState } from '../api/turntables'
import type { HeaterRealtimeData, MicrowaveRealtimeData, PumpRealtimeData } from '../composables/useWebSocket'

// Display only. Connection, a valid read and permission to move are separate facts.
export interface DeviceStatus {
  label: string
  tone: 'info' | 'success' | 'primary' | 'warning' | 'danger'
  hint?: string
  readFailed?: boolean
  connectionPending?: boolean
}

const disconnected: DeviceStatus = { label: '未连接', tone: 'info' }
const unknown: DeviceStatus = { label: '状态未知', tone: 'warning', connectionPending: true }
const online: DeviceStatus = { label: '在线', tone: 'success' }
const running: DeviceStatus = { label: '运行中', tone: 'success' }

export function deviceUnavailable(error?: unknown): DeviceStatus {
  const detail = typeof error === 'string' && error ? ` ${error}` : ''
  return {
    label: '设备关闭',
    tone: 'warning',
    readFailed: true,
    hint: `未收到设备响应，可能已关闭或通信中断。${detail}`,
  }
}

function readFailure(error: string): DeviceStatus {
  return deviceUnavailable(error)
}

function actionIssue(result?: string): DeviceStatus | undefined {
  switch (result) {
    case 'failed': return { label: '动作失败', tone: 'danger' }
    case 'unknown': return { label: '结果未知', tone: 'warning' }
    case 'paused': return { label: '硬件暂停', tone: 'warning' }
    case 'stop_requested': return { label: '停止已请求', tone: 'warning' }
    case 'stop_unconfirmed': return { label: '停止未确认', tone: 'danger' }
    case 'sent_unverified': return { label: '未完整验证', tone: 'warning' }
  }
}

export function describeSyringe(state: Partial<SyringeState>): DeviceStatus {
  if (!state.connected && state.binding_error === 'unbound') return { label: '待绑定', tone: 'warning' }
  if (state.configured === false) return { label: '待配置', tone: 'warning' }
  if (!state.connected) return disconnected
  if (state.action?.result === 'stop_unconfirmed') return { label: '停止未确认', tone: 'danger', hint: state.action.error, connectionPending: !state.read_ok }
  if (!state.read_ok) return state.read_error ? { ...readFailure(state.read_error), hint: state.read_error }
    : { ...unknown, hint: '尚无有效读数，无法确认当前位置。' }

  const { fault_code: code, busy, action } = state
  const initializing = action?.action === 'initialize'
  const active = action?.result === 'accepted' || action?.result === 'running'
  const detail = code ? `状态码 ${code}：${state.fault_description || '请核对设备面板'}` : undefined
  // Only a busy, accepted initialization can temporarily report code 7 during motion.
  if (initializing && active && busy === true && (code === 7 || code === 0)) {
    return { label: '初始化中', tone: 'primary', hint: '正在移动活塞并切阀，请等待设备确认完成。' }
  }
  if (code === 7 && busy === false && !action?.action && !action?.result) {
    const next = state.owner ? '实验占用中。' : '请核对安装与液路。「设备准备」中的初始化会移动活塞并切阀。'
    return { label: '待初始化', tone: 'warning', hint: `尚未初始化（状态码 7）。${next}` }
  }
  if (code === 1 || (initializing && (code === 7 || (!code && action?.result === 'failed')))) {
    return { label: '初始化失败', tone: 'danger', hint: detail || action?.error || '请核对设备与动作记录。' }
  }
  if (code) return { label: '故障', tone: 'danger', hint: detail }
  const issue = actionIssue(action?.result)
  if (issue) return { ...issue, hint: action?.error }
  if (action?.result === 'stopped') return state.stop_confirmed && busy === false ? { label: '已确认停止', tone: 'info' } : { label: '停止未确认', tone: 'danger' }
  if (busy) return running
  if (active) return { label: '等待动作确认', tone: 'primary' }
  if (busy !== false || code !== 0) return unknown
  if (!state.position_trusted || state.position == null || state.initialized === false) return { label: '位置未确认', tone: 'warning', hint: '位置读数尚未验证，不能据此判断筒内体积。' }
  return state.owner ? { label: '实验占用', tone: 'primary' } : { label: '已就绪', tone: 'success' }
}

export function syringeReadings(state: Partial<SyringeState>) {
  const valid = state.connected && state.read_ok
  const trusted = valid && state.position != null && state.position_trusted && state.fault_code === 0 && state.busy === false && state.initialized !== false
  const positionText = !valid ? '未知' : state.busy ? '运动中' : state.position == null ? '未知'
    : `${state.position} 步${trusted ? '' : '（未确认）'}`
  const volumeText = trusted && state.theoretical_volume_ul != null ? `${state.theoretical_volume_ul.toFixed(2)} µL` : '未知'
  return { trusted, positionText, volumeText }
}

export function describeMicrowave(connected: boolean, data?: MicrowaveRealtimeData | null): DeviceStatus {
  if (!connected) return disconnected
  if (data?.error) return { ...readFailure(data.error), hint: '微波仪可能未开机，也可能是通信异常。请检查电源开关和通信线，不能据此确认已停止。' }
  if (data?.fault_code) return { label: '故障', tone: 'danger' }
  if (data?.control_active || data?.output_active) return running
  if (data?.stop_confirmed) return { label: '已确认停止', tone: 'info' }
  return { ...unknown, hint: '尚未确认运行或停止状态，请核对现场设备。' }
}

export function describeHeater(connected: boolean, data?: HeaterRealtimeData | null): DeviceStatus {
  if (!connected) return disconnected
  if (!data) return unknown
  if (data.error) return readFailure(data.error)
  if (data.alarms?.length) return { label: '报警', tone: 'danger' }
  switch (data.run_status) {
    case 'RUN': return running
    case 'HOLD': return { label: '保持', tone: 'info' }
    case 'STOP': return { label: '停止', tone: 'info' }
    default: return unknown
  }
}

export function describePump(connected: boolean, data?: PumpRealtimeData): DeviceStatus {
  if (!connected) return disconnected
  if (!data) return unknown
  if (data.error) return readFailure(data.error)
  const channels = Object.values(data.channels || {})
  if (!channels.length) return unknown
  const failures = channels.filter(channel => channel.read_ok === false).length
  if (failures && !channels.some(channel => channel.read_ok === true)) return readFailure('read_failed')
  if (failures) return { label: '部分通道读取失败', tone: 'warning', readFailed: true }
  return channels.every(channel => channel.read_ok === true && channel.running != null) ? online : unknown
}

export function describeTurntable(state: Partial<TurntableState>): DeviceStatus {
  if (state.configured === false) return { label: '待配置', tone: 'warning' }
  if (!state.connected) return disconnected
  const issue = actionIssue(state.action?.result)
  if (issue) return state.read_ok ? issue : { ...issue, connectionPending: true }
  if (!state.read_ok) return state.read_error ? readFailure(state.read_error) : unknown
  if (state.stop_required) return { label: '停止未确认', tone: 'danger' }
  if (state.motion_blocked) return { label: '运动受限', tone: 'warning' }
  if (state.collection_axis === 'radial' && state.work_state === 0 && !state.busy) {
    return { label: state.platform_zero_confirmed ? '复位 · 零点已核对' : '平台复位', tone: 'warning' }
  }
  return state.busy ? running : online
}

export function describeValve(connected: boolean, readOk?: boolean, relay?: boolean | null): DeviceStatus {
  if (!connected) return disconnected
  if (readOk === false) return readFailure('read_failed')
  return readOk && typeof relay === 'boolean' ? online : unknown
}

// Full live frames omit disconnected serial devices; controller snapshots have an explicit flag.
export function sampleConnected(sample?: object | null) {
  return !!sample && (!('connected' in sample) || sample.connected === true)
}

export function sampleCommunicationFailure(sample?: object | null) {
  if (!sample || typeof sample !== 'object') return false
  const state = sample as Record<string, any>
  if (typeof state.error === 'string' && state.error) return true
  if (typeof state.read_error === 'string' && state.read_error) return true
  const channels = state.channels && typeof state.channels === 'object'
    ? Object.values(state.channels) as Array<Record<string, any>>
    : []
  return channels.length > 0 && channels.every(channel => channel.read_ok === false)
}

export function summarizeConnections(members: { online: boolean; status: DeviceStatus }[], stale: boolean) {
  const count = members.length
  const online = members.filter(device => device.online)
  const connectedCount = stale ? 0 : online.filter(device => !device.status.connectionPending).length
  const connectionLabel = !online.length ? '未连接' : stale ? '待采样' : !connectedCount ? '连接待确认'
    : count === 1 ? '已连接' : `${connectedCount} / ${count} 已连接`
  return { count, connectedCount, connectionLabel }
}

export type StatusCount = Pick<DeviceStatus, 'label' | 'tone'> & { count: number }

export function summarizeStatuses(members: { status: DeviceStatus }[]): StatusCount[] {
  const counts: StatusCount[] = []
  const priority = ['danger', 'warning', 'primary', 'success']
  for (const { status: { label, tone } } of members) {
    if (tone === 'info' || (tone === 'success' && label !== running.label)) continue
    const item = counts.find(entry => entry.label === label)
    if (item) item.count++
    else counts.push({ label, tone, count: 1 })
  }
  return counts.sort((a, b) => priority.indexOf(a.tone) - priority.indexOf(b.tone))
}
