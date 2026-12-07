import { desktopBridge, type AlertGauge } from './bridge'
import type { LiveObservation } from '../session/live/messages'

export const CAUTION_TITLE = '자세가 흐트러지고 있어요'
export const RECOVERING_TITLE = '좋아요, 그대로 있어 주세요'
export const RECOVERED_TITLE = '바른 자세로 돌아왔어요'
/** How long the confirmed collapse / recovery popup stays before it goes (12/03). */
export const FLASH_MS = 2000
/** A blip of one bad or good frame does not pop up: the ring must be this full first. */
const MIN_SHOWN = 0.15

/** The popup to show while a count runs: `caution` before a collapse, `recovering` inside one. */
export type ProgressPopup = { kind: 'caution' | 'recovering'; gauge: AlertGauge }

/**
 * The popup while the server is counting (ADR 0021, the app counts no time) — both are notices:
 * bad and no alert yet → red filling with `hold_ms` over the hold time, 「자세가 흐트러지고 있어요」;
 * good inside an open alert → green filling with `recovery_ms` over the recovery time,
 * 「좋아요, 그대로 있어 주세요」. A count drops to 0 when the other posture comes back, so the popup goes
 * and starts empty next time. Null otherwise (nothing counting, not judgeable). `shown` keeps a
 * popup already up while its count is still small.
 */
export function progressPopup(
  observation: LiveObservation | null | undefined,
  alerting: boolean,
  rules: { holdSeconds: number; recoverSeconds: number },
  shown: ProgressPopup['kind'] | null = null,
): ProgressPopup | null {
  if (!observation?.valid || !observation.posture) return null
  const fill = (ms: number | undefined, seconds: number) =>
    seconds > 0 ? Math.round(Math.min(Math.max((ms ?? 0) / (seconds * 1000), 0), 1) * 100) / 100 : 1
  let kind: ProgressPopup['kind']
  if (!alerting && observation.posture === 'bad') kind = 'caution'
  else if (alerting && observation.posture === 'good') kind = 'recovering'
  else return null
  const progress = kind === 'caution' ? fill(observation.hold_ms, rules.holdSeconds) : fill(observation.recovery_ms, rules.recoverSeconds)
  if (progress <= 0 || (progress < MIN_SHOWN && shown !== kind)) return null
  return kind === 'caution'
    ? { kind, gauge: { tone: 'collapse', progress, title: CAUTION_TITLE } }
    : { kind, gauge: { tone: 'recovery', progress, title: RECOVERING_TITLE } }
}

/** True when this desktop shell can show and drive the ring (1.0.1+); older ones keep their timer. */
export function popupGaugeSupported() {
  return typeof desktopBridge()?.updateAlert === 'function'
}

/**
 * Shows the popup with its ring set (1.0.1+). `durationMs` hides it on its own (the confirmed
 * collapse / recovery flash); without it the app hides it. Resolves whether it is on screen.
 * `preview` (개발자 옵션의 알림 흐름 재생) shows it even while the app is in view or popups are off.
 */
export async function showAlertPopup(title: string, gauge: AlertGauge, durationMs?: number, preview = false) {
  try {
    return (await desktopBridge()?.showAlert?.({ title, body: '', gauge: { tone: gauge.tone, progress: gauge.progress }, durationMs, ...(preview ? { preview } : {}) })) === 'popup'
  } catch (caughtError) {
    console.error('[features/desktop/alertPopup.ts:showAlertPopup] Operation failed', caughtError)
    return false
  }
}

/** Sends the ring to the shown popup (desktop 1.0.1+; older shells keep their timer). */
export function updateAlertPopup(gauge: AlertGauge) {
  void desktopBridge()
    ?.updateAlert?.(gauge)
    ?.catch((caughtError) => {
      console.error('[features/desktop/alertPopup.ts:updateAlertPopup] Operation failed', caughtError)
    })
}

/** Hides the popup once the alert is over (recovered or the measurement ended). */
export function clearAlertPopup() {
  void desktopBridge()
    ?.clearAlert?.()
    ?.catch((caughtError) => {
      console.error('[features/desktop/alertPopup.ts:clearAlertPopup] Operation failed', caughtError)
    })
}

/**
 * Popup text for one posture alert. The posture type is not shown (ADR 0021), so the copy
 * matches the in-app toast.
 */
export function alertPopupText(reminder = false) {
  return {
    title: reminder ? '흐트러진 자세가 이어지고 있어요' : '자세가 흐트러졌어요',
    body: reminder
      ? '아직 자세가 돌아오지 않았어요. 처음 등록한 편한 자세로 돌아가 볼까요?'
      : '처음 등록한 편한 자세로 돌아가 볼까요?',
  }
}

/**
 * Also shows the alert outside the app (desktop only). The main process shows the popup only
 * when the app window is covered or minimized and the setting is on; a browser tab does nothing.
 */
export function popupAlert(reminder = false) {
  void desktopBridge()
    ?.showAlert?.(alertPopupText(reminder))
    ?.catch((caughtError) => {
      console.error('[features/desktop/alertPopup.ts:popupAlert] Operation failed', caughtError)
    })
}

/** The same outside-the-app popup for a measurement notice that is not a posture alert. */
export function popupNotice(alert: { title: string; body: string }) {
  void desktopBridge()
    ?.showAlert?.(alert)
    ?.catch((caughtError) => {
      console.error('[features/desktop/alertPopup.ts:popupNotice] Operation failed', caughtError)
    })
}
