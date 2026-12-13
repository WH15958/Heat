import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as devices from '../src/api/devices'
import * as connection from '../src/composables/connectionBatch'
import { createDemoRegistry, demoRealtimeFrame } from '../src/composables/demoDevices'
import { isOfflineDemo, supportsPreview } from '../src/previewMode'
import * as program from '../src/utils/microwaveProgram'
import * as calculations from '../src/utils/pumpCalculations'
import { view, vue } from './helpers/sfc'

test('only the monitor and control routes support development previews', () => {
  assert.equal(isOfflineDemo, false)
  assert.equal(supportsPreview('/'), true)
  assert.equal(supportsPreview('/control'), true)
  assert.equal(supportsPreview('/experiment/batch'), false)
  assert.equal(supportsPreview('/history'), false)
})

test('demo registry remains offline while simulated samples advance', () => {
  const registry = createDemoRegistry()
  const all = Object.values(registry).flatMap(group => Object.values(group))
  assert.equal(all.length, 13)
  const first = demoRealtimeFrame(1)
  const later = demoRealtimeFrame(121)
  assert.ok(later.heaters.heater1!.pv > first.heaters.heater1!.pv)
  assert.ok(all.every(device => !device.connected))
  for (const state of [...Object.values(registry.turntables), ...Object.values(registry.syringe_pumps)]) {
    assert.equal(state.read_ok, false)
    assert.equal(state.position, null)
    assert.equal(state.stop_confirmed, false)
    assert.ok(!state.action)
  }
  assert.equal(registry.turntables.turntable1?.bottle_ready, false)
})

test('preview mounts without device access or restoring and saving real parameters', async () => {
  const accesses: string[] = []
  const page = view('views/ControlPanel.vue', {
    '../api/devices': { ...devices, devicesApi: { list: () => accesses.push('list') } },
    '../api/syringePumps': { syringeApi: {} }, '../api/turntables': { turntableApi: {} },
    '../utils/microwaveProgram': program, '../utils/pumpCalculations': calculations,
    '../composables/connectionBatch': connection,
    '../composables/useWebSocket': { useWebSocket: (options: { enabled: boolean }) => {
      assert.equal(options.enabled, false)
      return { data: vue.ref(null), fresh: vue.ref(false) }
    } },
    '../composables/demoDevices': { isOfflineDemo: true, createDemoRegistry },
  }, { localStorage: { getItem: () => accesses.push('read'), setItem: () => accesses.push('write') } })
  try {
    for (const mount of page.mounted) await mount()
    assert.equal(page.state.selectedDevice.value, 'heater')
    page.state.devices.heaters.heater1.targetTemp++
    await vue.nextTick()
    await page.state.connectAll()
    await page.state.emergencyStop()
    assert.deepEqual(accesses, [])
  } finally { page.unmount() }
})
