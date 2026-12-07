import { describe, expect, it } from 'vitest'
import type { LiveState } from './LiveSession'
import { lastRecoveredEventId, measurementStatus } from './useLiveSession'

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

  it('shows a confirmed collapse red, and green once sitting well counts toward recovery', () => {
    expect(measurementStatus('running', live({ alerting: true, posture: 'bad' }))).toBe('alert')
    expect(measurementStatus('running', live({ alerting: true, posture: 'good' }))).toBe('recovering')
    expect(measurementStatus('running', live({ alerting: true, valid: false }))).toBe('alert')
  })

  it('finds the last confirmed recovery', () => {
    const events = [{ kind: 'collapse_confirmed', event_id: 1 }, { kind: 'recovery_confirmed', event_id: 1 }, { kind: 'collapse_confirmed', event_id: 2 }]
    expect(lastRecoveredEventId({ events } as unknown as LiveState)).toBe(1)
    expect(lastRecoveredEventId(null)).toBeNull()
  })

  it('has no posture when not judgeable, paused or not running', () => {
    expect(measurementStatus('running', live({ valid: false }))).toBe('unknown')
    expect(measurementStatus('running', live({ placeable: false }))).toBe('unknown')
    // No word from the server: the last posture is not shown as current (12/07).
    expect(measurementStatus('running', { ...live({ posture: 'bad' }), unreachable: 'server' })).toBe('unknown')
    expect(measurementStatus('paused', live({ posture: 'bad' }))).toBe('paused')
    expect(measurementStatus('connecting', null)).toBe('unknown')
  })
})
