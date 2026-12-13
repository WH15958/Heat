import type { ValveState } from '../api/devices'
import type { SyringeState } from '../api/syringePumps'
import type { TurntableState } from '../api/turntables'
import type { RealtimeData } from './useWebSocket'

export { isOfflineDemo } from '../previewMode'

type DemoDeviceInfo = Record<string, any>

export interface DemoRegistry {
  heaters: Record<string, DemoDeviceInfo>
  pumps: Record<string, DemoDeviceInfo>
  microwaves: Record<string, DemoDeviceInfo>
  syringe_pumps: Record<string, SyringeState>
  valves: Record<string, ValveState>
  turntables: Record<string, TurntableState>
}

function demoBinding(name: string, connected = false) {
  return {
    connected,
    connection_port: 'DEMO',
    connection_binding_mode: 'demo',
    binding_label: name,
    binding_resolved: true,
    binding_error: null,
  }
}

function demoReadAt() {
  return new Date().toISOString()
}

function createPumpChannels() {
  return Object.fromEntries([1, 2, 3, 4].map(channel => [channel, {
    enabled: true,
    tube_model: 11,
    max_flow_rate: 22,
  }]))
}

function createSyringeStates(connected = true): Record<string, SyringeState> {
  return Object.fromEntries([1, 2, 3, 4].map(index => {
    const id = `syringe_pump${index}`
    return [id, {
      device_id: id,
      name: `注射泵 ${String.fromCharCode(64 + index)}`,
      connected,
      configured: true,
      connection_port: 'DEMO',
      binding_resolved: true,
      capacity_ml: 2.5,
      address: index,
      orientation: 'Z',
      microstep: 0,
      read_ok: connected,
      busy: connected ? false : null,
      initialized: connected,
      position: connected ? 12000 : null,
      position_trusted: connected,
      theoretical_volume_ul: connected ? 1250 : null,
      valve_position: connected ? 0 : null,
      fault_code: connected ? 0 : null,
      fault_description: null,
      read_error: null,
      read_at: connected ? demoReadAt() : null,
      owner: null,
      stop_confirmed: connected,
      action: connected ? { action: 'idle', result: 'completed' } : undefined,
    } satisfies SyringeState]
  }))
}

function createTurntableState(
  id: string,
  name: string,
  axis: 'rotation' | 'radial',
  peer: string,
  connected = true,
): TurntableState {
  return {
    device_id: id,
    name,
    collection_axis: axis,
    collection_peer: peer,
    ring_counts: axis === 'rotation' ? [28, 20, 16, 8] : undefined,
    ring_positions: axis === 'rotation' ? [0, -147246, -297396, -444103] : undefined,
    position_tolerance: axis === 'radial' ? 10 : 0,
    counts_per_revolution: axis === 'rotation' ? 144000 : undefined,
    configured: true,
    connected,
    state_session: 'demo-session',
    state_revision: 1,
    connection_port: 'DEMO',
    connection_binding_mode: 'demo',
    binding_label: name,
    binding_resolved: true,
    binding_error: null,
    read_ok: connected,
    read_at: connected ? demoReadAt() : null,
    read_error: null,
    busy: connected ? false : null,
    position: connected ? 0 : null,
    speed_raw: connected ? 0 : null,
    input_raw: connected ? 255 : null,
    inputs: connected ? { positive_limit: false, home: true, negative_limit: false, input4: false } : null,
    work_state: connected ? 0x20 : null,
    state_name: connected ? 'stopped' : 'unknown',
    stop_confirmed: connected,
    motion_blocked: false,
    homed: connected,
    home_enabled: true,
    position_encoding_verified: true,
    bottle_count: axis === 'rotation' ? 12 : undefined,
    pulses_per_bottle: axis === 'rotation' ? 12000 : undefined,
    current_bottle: connected && axis === 'rotation' ? 1 : null,
    next_bottle: connected && axis === 'rotation' ? 2 : null,
    bottle_ready: connected && axis === 'rotation',
    bottle_error: null,
    bottle_token: connected && axis === 'rotation' ? 'demo-bottle-1' : null,
    action: connected ? { action: 'stop', result: 'completed', actual_position: 0 } : null,
  }
}

function createValveState(connected = true): ValveState {
  return {
    connected,
    status: 'NO',
    connection_port: 'DEMO',
    binding_label: '三通阀 1',
    binding_resolved: true,
    read_ok: connected,
    relay_energized: connected ? false : null,
    physical_route_confirmed: connected,
    experiment_owned: false,
  }
}

export function createDemoRegistry(): DemoRegistry {
  return {
    heaters: Object.fromEntries([1, 2, 3, 4].map(index => {
      const id = `heater${index}`
      return [id, {
        name: `加热器 ${index}`,
        ...demoBinding(`加热器 ${index}`),
        min_temperature: 0,
        max_temperature: 300,
      }]
    })),
    pumps: {
      pump1: {
        name: '蠕动泵 1',
        ...demoBinding('蠕动泵 1'),
        channels: createPumpChannels(),
      },
    },
    microwaves: {
      microwave1: {
        name: '微波仪 1',
        ...demoBinding('微波仪 1'),
        allow_experiment_control: true,
        allow_real_hardware_writes: false,
        enable_control_writes: false,
      },
    },
    syringe_pumps: createSyringeStates(false),
    valves: {
      valve1: createValveState(false),
    },
    turntables: {
      turntable1: createTurntableState('turntable1', '接样转盘', 'rotation', 'collection_platform1', false),
      collection_platform1: createTurntableState('collection_platform1', '接样移动平台', 'radial', 'turntable1', false),
    },
  }
}

export const demoRegistry = createDemoRegistry()

export function demoRealtimeFrame(tick: number): RealtimeData {
  const readAt = demoReadAt()
  const temperature = (target: number, offset = 0) => {
    const progress = Math.min(1, Math.max(0, (tick + offset * 2) / (target + 12)))
    const ramp = (1 - Math.cos(Math.PI * progress)) / 2
    return 25 + (target - 25) * ramp + Math.sin(tick / 5 + offset) * 0.65
  }
  const pumpChannels = Object.fromEntries([1, 2, 3, 4].map(channel => [String(channel), {
    running: channel === 1 && tick % 12 < 7,
    run_status: channel === 1 && tick % 12 < 7 ? 'RUN' : 'STOP',
    flow_rate: channel === 1 && tick % 12 < 7 ? 8.5 : 0,
    volume: channel === 1 ? Math.max(0, (tick % 12) * 1.1) : 0,
    direction: 'CW',
    flow_unit: 'ML_MIN',
    read_ok: true,
  }]))
  const syringes = createSyringeStates(true)
  for (const state of Object.values(syringes)) state.read_at = readAt
  const turntables = {
    turntable1: createTurntableState('turntable1', '接样转盘', 'rotation', 'collection_platform1', true),
    collection_platform1: createTurntableState('collection_platform1', '接样移动平台', 'radial', 'turntable1', true),
  }
  for (const state of Object.values(turntables)) state.read_at = readAt
  return {
    type: 'realtime',
    sampled_at_ms: Date.now(),
    heaters: {
      heater1: { pv: temperature(80), sv: 80, mv: tick < 31 ? 85 : 18, alarms: [], run_status: 'RUN' },
      heater2: { pv: temperature(75, -3), sv: 75, mv: tick < 31 ? 80 : 15, alarms: [], run_status: 'RUN' },
      heater3: { pv: temperature(65, 3), sv: 65, mv: tick < 21 ? 76 : 13, alarms: [], run_status: 'RUN' },
      heater4: { pv: temperature(55, 6), sv: 55, mv: tick < 14 ? 70 : 11, alarms: [], run_status: 'RUN' },
    },
    microwaves: {
      microwave1: {
        device_id: 'microwave1',
        material_temperature: temperature(120),
        power_percent: 40,
        current: 1.2,
        runtime_seconds: tick,
        current_segment: 1,
        mode: 'auto_power',
        fault_code: 0,
        control_active: true,
        output_active: true,
        status_confirmed: true,
        stop_confirmed: false,
      },
    },
    pumps: { pump1: { device_id: 'pump1', connection_port: 'DEMO', channels: pumpChannels } },
    syringe_pumps: syringes,
    valves: { valve1: createValveState(true) },
    turntables,
  }
}
