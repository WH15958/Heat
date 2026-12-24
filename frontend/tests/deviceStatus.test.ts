import assert from 'node:assert/strict'
import test from 'node:test'
import { describeSyringe, describeTurntable, describeValve, syringeReadings } from '../src/utils/deviceStatus'
import { deferred, plain, view, vue } from './helpers/sfc'
import * as history from '../src/utils/monitorHistory'

function dashboard() {
  const data = vue.ref<any>({ heaters: {}, pumps: {}, microwaves: {}, valves: {}, turntables: {}, syringe_pumps: {} })
  const fresh = vue.ref(true)
  const monitorState = vue.ref('live')
  const monitorHistory = history.createMonitorHistory()
  const p = view('views/Dashboard.vue', {
    '../lib/echarts': {}, '../composables/useDashboardDemo': {}, '../composables/demoDevices': { isOfflineDemo: false },
    '../api/devices': {}, '../api/turntables': {}, '../utils/monitorHistory': history,
    '../composables/useWebSocket': { useWebSocket: () => ({ monitorData: data, monitorFresh: fresh, monitorState, monitorHistory }) },
  })
  return { ...p, data, fresh, monitorState, monitorHistory }
}

const waiting = { configured: true, connected: true, read_ok: true, fault_code: 7, busy: false, position_trusted: false, position: 0, action: {} }

test('dashboard strip reports only fresh device connections, not stale registry entries or failed reads', () => {
  const p = dashboard()
  try {
    p.state.registeredDevices.value = { pumps: { p: { connected: true } }, heaters: { a: {}, b: {} } }
    const group = (key: string) => p.state.deviceGroups.value.find((g: any) => g.key === key)
    assert.equal(group('pumps').connectionLabel, '未连接')
    assert.equal(group('heaters').connectionLabel, '未连接')
    p.data.value.heaters.a = { run_status: 'STOP' }
    assert.equal(group('heaters').connectionLabel, '1 / 2 已连接')
    p.data.value.pumps.p = { error: 'read_timeout' }
    assert.equal(group('pumps').connectionLabel, '未连接')
    assert.equal(group('pumps').attention[0].label, '设备关闭')
    p.data.value.pumps.p = { channels: { 1: { read_ok: true, running: false } } }
    assert.equal(group('pumps').connectionLabel, '已连接')
    p.data.value.pumps.p.connected = false
    assert.equal(group('pumps').connectionLabel, '未连接')
    p.fresh.value = false
    assert.equal(group('heaters').connectedCount, 0)
    assert.doesNotMatch(group('pumps').connectionLabel, /已连接/)
  } finally { p.dispose() }
})

test('registered devices show closed immediately while the first telemetry frame is pending', () => {
  const p = dashboard()
  try {
    p.state.registeredDevices.value = { pumps: { p: { connected: true } } }
    p.monitorState.value = 'waiting'
    assert.equal(p.state.deviceInfo('pumps', 'p').status.label, '设备关闭')
    p.monitorState.value = 'live'
    p.data.value.pumps.p = { channels: { 1: { read_ok: true, running: false } } }
    assert.equal(p.state.deviceInfo('pumps', 'p').status.label, '在线')
  } finally { p.dispose() }
})

test('unconfirmed stop warnings do not count as proof of a device connection', () => {
  const p = dashboard()
  try {
    p.data.value.syringe_pumps.s = { connected: true, read_ok: false, action: { result: 'stop_unconfirmed' } }
    const group = p.state.deviceGroups.value[0]
    assert.equal(group.attention[0].label, '停止未确认')
    assert.equal(group.connectionLabel, '连接待确认')
    assert.equal(group.connectedCount, 0)
  } finally { p.dispose() }
})

test('dashboard separates four pending initializations from faults and prioritizes overload', () => {
  const p = dashboard()
  try {
    p.data.value.syringe_pumps = Object.fromEntries([1, 2, 3, 4].map(n => [`syringe_pump${n}`, { ...waiting }]))
    const attention = () => plain(p.state.deviceGroups.value[0].attention)
    assert.deepEqual(attention(), [{ label: '待初始化', count: 4, tone: 'warning' }])
    Object.assign(p.data.value.syringe_pumps.syringe_pump4, { fault_code: 9, busy: true, fault_description: '活塞过载' })
    assert.deepEqual(attention(), [{ label: '故障', count: 1, tone: 'danger' }, { label: '待初始化', count: 3, tone: 'warning' }])
    assert.match(p.state.dashboardSyringes.value.syringe_pump4.status.hint, /9.*活塞过载/)
    p.fresh.value = false
    assert.equal(p.state.dashboardSyringes.value.syringe_pump1.read_ok, false)
    assert.equal(p.state.dashboardSyringes.value.syringe_pump1.status.label, '状态未知')
  } finally { p.dispose() }
})

test('a microwave read timeout retains only historical temperature and never diagnoses physical power', () => {
  const p = dashboard()
  try {
    p.state.registeredDevices.value = { microwaves: { m: { connected: true, connection_port: 'TEST' } } }
    p.monitorHistory.lastMicrowaves.m = { material_temperature: 45 }
    p.data.value.microwaves.m = { error: 'read_timeout', stop_confirmed: true, power_percent: 0 }
    const m = () => p.state.dashboardMicrowaves.value.m
    assert.equal(m().status.label, '设备关闭')
    assert.match(m().status.hint, /关闭或通信中断/)
    assert.equal(m().connected, false)
    assert.equal(m().material_temperature, 45)
    assert.equal(m().power_percent, undefined)
    assert.match(p.state.dataStatusLabel.value, /1 台读取异常/)
    delete p.data.value.microwaves.m
    assert.equal(m().connected, false)
    assert.equal(m().status.label, '未连接')
    p.data.value.microwaves.m = { material_temperature: null, power_percent: 0, control_active: false }
    assert.equal(m().status.label, '状态未知')
    assert.equal(m().material_temperature, null)
    p.data.value.microwaves.m.stop_confirmed = true
    assert.equal(m().status.label, '已确认停止')
    p.data.value.microwaves.m.output_active = true
    assert.equal(m().status.label, '运行中')
    p.data.value.microwaves.m.fault_code = 4
    assert.equal(m().status.tone, 'danger')
  } finally { p.dispose() }
})

test('partial channel failure keeps healthy pump readings and distinguishes heater alarms', () => {
  const p = dashboard()
  try {
    p.data.value.pumps.p = { channels: { 1: { read_ok: true, running: true, flow_rate: 3 }, 2: { read_ok: false } } }
    p.data.value.heaters.h = { alarms: ['超温'], run_status: 'RUN' }
    assert.equal(p.state.deviceInfo('pumps', 'p').status.label, '部分通道读取失败')
    assert.equal(p.state.dashboardPumps.value.p.channels[1].flow_rate, 3)
    assert.equal(p.state.deviceInfo('heaters', 'h').status.label, '报警')
    assert.match(p.state.dataStatusLabel.value, /1 台读取异常/)
    assert.notEqual(p.state.flowUnitLabel(undefined), 'mL/min')
  } finally { p.dispose() }
})

test('syringe panel uses actual action, busy, fault, and trust without changing initialization permissions', () => {
  const state = vue.reactive<any>({ ...waiting, device_id: 's', capacity_ml: 2.5 })
  const p = view('components/SyringePumpControl.vue', { '../api/syringePumps': {} }, {}, { state })
  try {
    const status = () => p.state.status.value
    assert.equal(status().label, '待初始化')
    assert.match(status().hint, /7/)
    assert.equal(p.state.canInitialize.value, true)
    assert.equal(p.state.canControl.value, false)
    state.owner = 'run'
    assert.doesNotMatch(status().hint, /设备准备/)
    assert.equal(p.state.canInitialize.value, false)
    state.owner = null
    state.busy = true
    state.action = { action: 'initialize', result: 'accepted' }
    assert.equal(status().label, '初始化中')
    state.action.result = 'running'
    assert.equal(status().label, '初始化中')
    state.busy = false
    assert.equal(status().label, '初始化失败')
    state.action.result = 'failed'
    assert.equal(status().tone, 'danger')
    state.fault_code = 1
    assert.equal(status().tone, 'danger')
    state.fault_code = 0
    assert.equal(status().label, '初始化失败')
    state.action = { action: 'move', result: 'failed' }
    assert.equal(status().label, '动作失败')
    state.action.result = 'stop_unconfirmed'
    assert.equal(status().label, '停止未确认')
    state.action = {}
    assert.equal(status().label, '位置未确认')
    state.position_trusted = true
    assert.equal(status().label, '已就绪')
    assert.equal(p.state.canControl.value, true)
    state.read_ok = false
    assert.equal(status().label, '状态未知')
    state.connected = false
    assert.equal(status().label, '未连接')
  } finally { p.dispose() }
})

test('a delayed registry response must not replace newer syringe status or revive it after disconnection', async () => {
  const data = vue.ref<any>(null), fresh = vue.ref(true)
  const registry = deferred()
  const p = view('components/SyringePumpGroup.vue', {
    '../api/syringePumps': { syringeApi: { list: () => registry.promise } },
    '../composables/useWebSocket': { useWebSocket: () => ({ data, fresh }) },
  })
  try {
    const loading = p.mounted[0]!()
    data.value = { syringe_pumps: { s: { ...waiting, device_id: 's' } } }
    await vue.nextTick()
    registry.resolve({ data: { syringe_pumps: { s: { ...waiting, device_id: 's', fault_code: 0, position_trusted: true } } } })
    await loading
    assert.equal(p.state.states.value.s.fault_code, 7)
    fresh.value = false
    await vue.nextTick()
    assert.equal(p.state.states.value.s.read_ok, false)
    assert.equal(data.value.syringe_pumps.s.read_ok, true, 'local expiry must not mutate the shared monitor frame')
  } finally { p.dispose() }
})

test('uncertain position, ownership and stop requests are not ready or verified stops', () => {
  const state = { ...waiting, fault_code: 0, position_trusted: true, theoretical_volume_ul: 0 }
  assert.equal(describeSyringe({ ...state, owner: 'experiment' }).label, '实验占用')
  assert.equal(describeSyringe({ ...state, action: { result: 'stopped' }, stop_confirmed: false }).label, '停止未确认')
  assert.equal(describeSyringe({ ...state, action: { result: 'stopped' }, stop_confirmed: true }).label, '已确认停止')
  assert.equal(describeSyringe({ ...state, read_ok: false, read_error: 'read_timeout' }).label, '设备关闭')
  assert.equal(syringeReadings({ ...state, position: null }).positionText, '未知')
  assert.equal(syringeReadings({ ...state, read_ok: false }).volumeText, '未知')
  assert.equal(syringeReadings({ ...state, fault_code: 7 }).volumeText, '未知')
  assert.equal(syringeReadings(state).volumeText, '0.00 µL')
})

test('a missing relay state is not a verified route and a blocked axis is not simply online', () => {
  assert.equal(describeValve(true, true, null).label, '状态未知')
  assert.equal(describeValve(true, true, false).label, '在线')
  const axis = { connected: true, read_ok: true, motion_blocked: true }
  assert.equal(describeTurntable(axis).label, '运动受限')
  assert.equal(describeTurntable({ ...axis, action: { action: 'stop', result: 'stop_unconfirmed' } }).tone, 'danger')
})

test('platform startup reset and an unresolved stop are distinct', () => {
  const axis = { connected: true, read_ok: true, collection_axis: 'radial' as const, work_state: 0, busy: false }
  assert.equal(describeTurntable(axis).label, '平台复位')
  assert.equal(describeTurntable({ ...axis, platform_zero_confirmed: true }).label, '复位 · 零点已核对')
  assert.equal(describeTurntable({ ...axis, motion_blocked: true, stop_required: true }).label, '停止未确认')
})
