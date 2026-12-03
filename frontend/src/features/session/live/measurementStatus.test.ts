import { describe, expect, it } from 'vitest'
import type { LiveState } from './LiveSession'
import { measurementStatus } from './useLiveSession'

const live = (part: Partial<LiveState> & { posture?: 'good' | 'bad' | null; valid?: boolean }): LiveState => ({
  placeable: true,
  alerting: false,
  ...part,
  observation: { valid: part.valid ?? true, posture: part.posture ?? 'good' },
} as unknown as LiveState)

describe('measurementStatus (small camera window border)', () => {
  it('follows the server posture of this moment while running', () => {
    expect(measurementStatus('running', live({ posture: 'good' }))).toBe('good')
    expect(measurementStatus('running', live({ posture: 'bad' }))).toBe('caution')
  })

  it('shows a confirmed collapse as alert, even when this moment is good again', () => {
    expect(measurementStatus('running', live({ alerting: true, posture: 'good' }))).toBe('alert')
  })

  it('has no posture when not judgeable, paused or not running', () => {
    expect(measurementStatus('running', live({ valid: false }))).toBe('unknown')
    expect(measurementStatus('running', live({ placeable: false }))).toBe('unknown')
    expect(measurementStatus('paused', live({ posture: 'bad' }))).toBe('paused')
    expect(measurementStatus('connecting', null)).toBe('unknown')
  })
})
