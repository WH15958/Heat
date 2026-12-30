import type { PumpMode } from '../api/devices'

export interface ChannelConfig {
  flowRate: number
  direction: string
  mode: PumpMode
  runTime: number
  timeUnit: number
  dispenseVolume: number
  volumeUnit: number
  repeatCount: number
  intervalTime: number
  intervalTimeUnit: number
  tubeModel: number
  maxFlowRate: number
  flowUnit: number
  tubeSegmentLengthsCm: Array<number | null>
  starting: boolean
  stopping: boolean
}

export function needsRunTime(mode: PumpMode): boolean {
  return mode === 'TIME_QUANTITY' || mode === 'TIME_SPEED'
}

export function needsDispenseVolume(mode: PumpMode): boolean {
  return mode === 'TIME_QUANTITY' || mode === 'QUANTITY_SPEED'
}

export function calcFlowRate(ch: ChannelConfig): number {
  if (ch.mode === 'TIME_QUANTITY' && ch.runTime > 0) {
    const volumeMl = ch.volumeUnit === 0
      ? ch.dispenseVolume / 1000
      : ch.volumeUnit === 2
        ? ch.dispenseVolume * 1000
        : ch.dispenseVolume
    const timeMinutes = ch.timeUnit === 0
      ? ch.runTime / 60
      : ch.timeUnit === 2
        ? ch.runTime * 60
        : ch.runTime
    return volumeMl / timeMinutes
  }
  return ch.flowRate
}

export function calculateDeadVolumeMl(innerDiameterMm: number, lengthsCm: Array<number | null>): number {
  if (!Number.isFinite(innerDiameterMm) || innerDiameterMm <= 0) return 0

  const totalLengthCm = lengthsCm.reduce<number>((total, lengthCm) => {
    return total + (typeof lengthCm === 'number' && Number.isFinite(lengthCm) && lengthCm > 0 ? lengthCm : 0)
  }, 0)

  return Math.PI * (innerDiameterMm / 2) ** 2 * totalLengthCm / 100
}

export function convertFlowToMlMin(flowRate: number, flowUnit: number): number | null {
  if (!Number.isFinite(flowRate) || flowRate <= 0 || flowUnit === 3) return null
  if (flowUnit === 0) return flowRate / 1000
  if (flowUnit === 2) return flowRate * 1000
  return flowUnit === 1 ? flowRate : null
}

export function calculatePrimingTimeSeconds(deadVolumeMl: number, flowMlMin: number | null): number | null {
  if (!Number.isFinite(deadVolumeMl) || deadVolumeMl <= 0 || flowMlMin === null || flowMlMin <= 0) return null
  const seconds = deadVolumeMl / flowMlMin * 60
  return Number.isFinite(seconds) && seconds > 0 ? seconds : null
}

export function normalizeTubeSegmentLengths(value: unknown): Array<number | null> {
  if (!Array.isArray(value)) return [null]
  const lengths = value.filter(
    (length): length is number => typeof length === 'number' && Number.isFinite(length) && length > 0,
  )
  return lengths.length > 0 ? lengths : [null]
}
