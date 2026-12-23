import test from 'node:test'
import assert from 'node:assert/strict'
import { guidedDeviceLabel, primingSummary } from '../src/experiment/guidedProgressLabels'

test('guided progress labels cover all four lanes and syringe pumps', () => {
  assert.equal(guidedDeviceLabel('heater3'), '前驱体 C 加热器')
  assert.equal(guidedDeviceLabel('heater4'), '前驱体 D 加热器')
  assert.equal(guidedDeviceLabel('syringe_pump3'), '注射泵 C')
  assert.equal(guidedDeviceLabel('syringe_pump4'), '注射泵 D')
})

test('priming summary handles the standard two-lane request', () => {
  assert.equal(primingSummary({
    request: { prime_volume_a: 2, prime_volume_b: 2 },
    priming: { completed_cycles: [1, 2] },
  }), 'A 1 / B 2')
})

test('priming summary follows selected multi-feed lanes', () => {
  assert.equal(primingSummary({
    request: { lanes: { B: {}, D: {} } },
    priming: { completed_cycles: [2, 1] },
  }), 'B 2 / D 1')
})
