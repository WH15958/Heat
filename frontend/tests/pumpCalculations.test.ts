import { test } from 'node:test'
import assert from 'node:assert/strict'
import { calculatePrimingTimeSeconds } from '../src/utils/pumpCalculations'

test('pump priming estimates use the supplied volume and flow without an implicit margin', () => {
  assert.equal(calculatePrimingTimeSeconds(0.2 + 0.3, 2), 15)
  assert.equal(calculatePrimingTimeSeconds(1 + 2, 2), 90)
  assert.equal(calculatePrimingTimeSeconds(1, 1), 60)
  assert.equal(calculatePrimingTimeSeconds((2 + 2) * 2, 1), 480)
  assert.equal(calculatePrimingTimeSeconds((1.5 + 2) * 3, 2), 315)
})

test('invalid flow, volume and overflow cannot produce a duration', () => {
  for (const value of [0, -1, NaN, Infinity]) {
    assert.equal(calculatePrimingTimeSeconds(1, value), null)
    assert.equal(calculatePrimingTimeSeconds(value, 1), null)
  }
  assert.equal(calculatePrimingTimeSeconds(1, null), null)
  assert.equal(calculatePrimingTimeSeconds(Number.MAX_VALUE, Number.MIN_VALUE), null)
  assert.equal(calculatePrimingTimeSeconds(Number.MIN_VALUE, Number.MAX_VALUE), null)
})
