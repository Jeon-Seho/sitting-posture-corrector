import { desktopBridge, type AlertGauge } from './bridge'
import type { LiveObservation } from '../session/live/messages'

const RECOVERING_TITLE = '좋아요, 그대로 있어 주세요'
const COLLAPSED_TITLE = '자세가 흐트러졌어요'

/**
 * The popup ring while an alert is open, from the server's own counts like the web gauges
 * (ADR 0021, the app counts no time): bad now → red filling with `hold_ms` over the hold time;
 * good now → green filling with `recovery_ms` over the recovery time. Either count drops to 0 when
 * the other posture comes back, so the ring starts again. Null when this moment is not judgeable.
 */
export function alertGauge(
  observation: LiveObservation | null | undefined,
  rules: { holdSeconds: number; recoverSeconds: number },
): AlertGauge | null {
  if (!observation?.valid || !observation.posture) return null
  const fill = (ms: number | undefined, seconds: number) =>
    seconds > 0 ? Math.round(Math.min(Math.max((ms ?? 0) / (seconds * 1000), 0), 1) * 100) / 100 : 1
  return observation.posture === 'good'
    ? { tone: 'recovery', progress: fill(observation.recovery_ms, rules.recoverSeconds), title: RECOVERING_TITLE }
    : { tone: 'collapse', progress: fill(observation.hold_ms, rules.holdSeconds), title: COLLAPSED_TITLE }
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
