import axios from 'axios'

const api = axios.create({ baseURL: '/api' })

export const PUMP_MODES = [
  { value: 'FLOW_MODE', label: '流量模式', desc: '设置流速持续运行' },
  { value: 'TIME_QUANTITY', label: '定时定量', desc: '设定时间后定量分装' },
  { value: 'TIME_SPEED', label: '定时定速', desc: '设定时间后定速运行' },
  { value: 'QUANTITY_SPEED', label: '定量定速', desc: '设定总量后定速运行' },
] as const

export const TUBE_MODELS = [
  { value: 0, label: '1×1', innerDiameterMm: 1, maxFlow: 7.55 },
  { value: 1, label: '2×1', innerDiameterMm: 2, maxFlow: 27.52 },
  { value: 2, label: '2.4×0.86', innerDiameterMm: 2.4, maxFlow: 38.13 },
  { value: 3, label: '3×1', innerDiameterMm: 3, maxFlow: 48.38 },
  { value: 4, label: '0.13×0.86', innerDiameterMm: 0.13, maxFlow: 0.29 },
  { value: 5, label: '0.19×0.86', innerDiameterMm: 0.19, maxFlow: 0.44 },
  { value: 6, label: '0.25×0.86', innerDiameterMm: 0.25, maxFlow: 0.76 },
  { value: 7, label: '0.51×0.86', innerDiameterMm: 0.51, maxFlow: 2.00 },
  { value: 8, label: '0.89×0.86', innerDiameterMm: 0.89, maxFlow: 4.47 },
  { value: 9, label: '1.14×0.86', innerDiameterMm: 1.14, maxFlow: 9.16 },
  { value: 10, label: '1.42×0.86', innerDiameterMm: 1.42, maxFlow: 18.75 },
  { value: 11, label: '1.52×0.86', innerDiameterMm: 1.52, maxFlow: 22.0 },
  { value: 12, label: '2.06×0.86', innerDiameterMm: 2.06, maxFlow: 29.60 },
  { value: 13, label: '2.79×0.86', innerDiameterMm: 2.79, maxFlow: 42.86 },
] as const

export const FLOW_UNITS = [
  { value: 0, label: 'uL/min' },
  { value: 1, label: 'mL/min' },
  { value: 2, label: 'L/min' },
  { value: 3, label: 'RPM' },
] as const

export const TIME_UNITS = [
  { value: 0, label: '秒(sec)' },
  { value: 1, label: '分(min)' },
  { value: 2, label: '时(hour)' },
] as const

export const VOLUME_UNITS = [
  { value: 0, label: 'uL' },
  { value: 1, label: 'mL' },
  { value: 2, label: 'L' },
] as const

export type PumpMode = typeof PUMP_MODES[number]['value']

export const MICROWAVE_MODES = [
  { value: 'manual_power', label: '手动功率' },
  { value: 'auto_power', label: '自动功率' },
  { value: 'constant_rate', label: '恒速率' },
] as const

export type MicrowaveMode = typeof MICROWAVE_MODES[number]['value']

export interface MicrowaveSegmentPayload {
  segment: number
  heating_temperature: number
  target_temperature?: number | null
  holding_temperature: number
  heating_power_percent?: number | null
  holding_power_percent?: number | null
  holding_deviation?: number
  hours: number
  minutes: number
  seconds: number
  ramp_hours?: number
  ramp_minutes?: number
  ramp_seconds?: number
}

const MICROWAVE_CONFIG_PATH: Record<MicrowaveMode, string> = {
  manual_power: 'manual',
  auto_power: 'auto_power',
  constant_rate: 'constant_rate',
}

export interface ValveState {
  connected: boolean
  status: string
  connection_port: string
  binding_label: string
  binding_resolved: boolean
  read_ok: boolean
  relay_energized: boolean | null
  physical_route_confirmed: boolean
  experiment_owned?: boolean
}

export const devicesApi = {
  valveOperation: (id: string, action: 'connect' | 'disconnect' | 'status' | 'switch', energized?: boolean) =>
    action === 'status' ? api.get(`/valve/${id}/status`) : api.post(`/valve/${id}/${action}`, action === 'switch' ? { energized } : undefined),
  list: () => api.get('/devices'),
  refreshBindings: () => api.post('/devices/refresh_bindings'),

  connectHeater: (id: string) => api.post(`/heater/${id}/connect`),
  disconnectHeater: (id: string) => api.post(`/heater/${id}/disconnect`),
  readHeaterData: (id: string) => api.get(`/heater/${id}/data`),
  setTemperature: (id: string, temperature: number) =>
    api.post(`/heater/${id}/set_temperature`, { temperature }),
  startHeater: (id: string) => api.post(`/heater/${id}/start`),
  stopHeater: (id: string) => api.post(`/heater/${id}/stop`),

  connectPump: (id: string) => api.post(`/pump/${id}/connect`),
  disconnectPump: (id: string) => api.post(`/pump/${id}/disconnect`),
  readPumpStatus: (id: string) => api.get(`/pump/${id}/status`),
  startPump: (
    id: string,
    channel: number,
    flowRate: number,
    direction = 'CW',
    mode: PumpMode = 'FLOW_MODE',
    runTime?: number,
    dispenseVolume?: number,
    tubeModel?: number,
    flowUnit?: number,
    timeUnit?: number,
    volumeUnit?: number,
    repeatCount?: number,
    intervalTime?: number,
    intervalTimeUnit?: number,
  ) =>
    api.post(`/pump/${id}/start`, {
      channel,
      flow_rate: flowRate,
      direction,
      mode,
      run_time: runTime ?? null,
      dispense_volume: dispenseVolume ?? null,
      tube_model: tubeModel ?? null,
      flow_unit: flowUnit ?? null,
      time_unit: timeUnit ?? null,
      volume_unit: volumeUnit ?? null,
      repeat_count: repeatCount ?? null,
      interval_time: intervalTime ?? null,
      interval_time_unit: intervalTimeUnit ?? null,
    }),
  stopPump: (id: string, channel?: number) =>
    api.post(`/pump/${id}/stop`, { channel: channel ?? null }),

  connectMicrowave: (id: string) => api.post(`/microwave/${id}/connect`),
  disconnectMicrowave: (id: string) => api.post(`/microwave/${id}/disconnect`),
  readMicrowaveData: (id: string) => api.get(`/microwave/${id}/data`),
  configureMicrowave: (
    id: string,
    mode: MicrowaveMode,
    segments: MicrowaveSegmentPayload[],
    confirmRealHardwareWrite = false,
  ) => api.post(`/microwave/${id}/configure/${MICROWAVE_CONFIG_PATH[mode]}`, {
    segments,
    confirm_real_hardware_write: confirmRealHardwareWrite,
  }),
  startMicrowave: (id: string, mode: MicrowaveMode) =>
    api.post(`/microwave/${id}/start`, { mode }),
  stopMicrowave: (id: string) => api.post(`/microwave/${id}/stop`),
  previewMicrowaveProgram: (id: string, body: unknown) => api.post(`/microwave-program/${id}/preview`, body),
  startMicrowaveProgram: (id: string, body: unknown) => api.post(`/microwave-program/${id}/start`, body),
  currentMicrowaveProgram: (id: string) => api.get(`/microwave-program/${id}/current`),
  stopMicrowaveProgram: (id: string) => api.post(`/microwave-program/${id}/stop`),
  acknowledgeMicrowaveProgram: (id: string, programId: string) => api.post(`/microwave-program/${id}/acknowledge-interrupted`, { program_id: programId, devices_stopped_confirmed: true }),

  emergencyStop: () => api.post('/emergency_stop'),
}
