import type { LiveObservation } from '../session/live/messages'

/**
 * 개발자 옵션 「알림 흐름 재생」: a synthetic run of what the server sends in one measurement, one
 * frame per 0.5 s interval — `observation` (`posture`, `hold_ms`, `recovery_ms`), whether a confirmed
 * collapse is open (`decision`), the `alert` of that moment and the id of the last confirmed recovery.
 * It is fed to the real popup hook (`useAlertPopup`) and the real small-window status, so the popup
 * and the window border can be watched without a server. Nothing here is a judgement of a posture.
 */
export const FLOW_STEP_MS = 500
export const FLOW_RULES = { holdSeconds: 3, recoverSeconds: 3 }

export type FlowFrame = {
  /** What this part of the run is, for the status line. */
  label: string
  observation: LiveObservation
  alerting: boolean
  alert?: 'collapse_confirmed' | 'reminder'
  recoveredEventId: number | null
}

const good = (recovery_ms = 0): LiveObservation =>
  ({ valid: true, posture: 'good', collapse_probability: 0.1, hold_ms: 0, recovery_ms, invalid_reason: null })
const bad = (hold_ms: number): LiveObservation =>
  ({ valid: true, posture: 'bad', collapse_probability: 0.9, hold_ms, recovery_ms: 0, invalid_reason: null })
const unjudged: LiveObservation = { valid: false, posture: null, collapse_probability: null, hold_ms: 0, recovery_ms: 0, invalid_reason: 'unmeasurable' }

export function alertFlow(): FlowFrame[] {
  const frames: FlowFrame[] = []
  let recoveredEventId: number | null = null
  const add = (label: string, observation: LiveObservation, alerting: boolean, alert?: FlowFrame['alert']) =>
    frames.push({ label, observation, alerting, alert, recoveredEventId })
  const count = (n: number) => Array.from({ length: n }, (_, i) => (i + 1) * FLOW_STEP_MS)

  for (let i = 0; i < 2; i++) add('바른 자세', good(), false)
  for (const ms of count(6)) add('흐트러지는 중', bad(ms), false)
  // The hold time is full: `decision(collapse_confirmed)` and `alert` arrive, bad goes on.
  for (const ms of count(5)) add('흐트러짐 확정', bad(3000 + ms), true, ms === FLOW_STEP_MS ? 'collapse_confirmed' : undefined)
  for (const ms of count(3)) add('회복하는 중', good(ms), true)
  for (const ms of count(2)) add('회복이 끊김', bad(5500 + ms), true)
  for (const ms of count(5)) add('다시 알림', bad(6500 + ms), true, ms === FLOW_STEP_MS ? 'reminder' : undefined)
  for (const ms of count(6)) add('회복하는 중', good(ms), true)
  recoveredEventId = 1
  for (let i = 0; i < 5; i++) add('회복 확정', good(), false)
  for (const ms of count(3)) add('다시 흐트러지는 중', bad(ms), false)
  for (let i = 0; i < 2; i++) add('확정 전에 돌아옴', good(), false)
  for (let i = 0; i < 2; i++) add('판정 불가', unjudged, false)
  return frames
}
