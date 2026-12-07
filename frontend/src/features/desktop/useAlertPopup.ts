import { useCallback, useEffect, useRef, useState } from 'react'
import type { LiveObservation } from '../session/live/messages'
import {
  alertPopupText,
  clearAlertPopup,
  FLASH_MS,
  popupAlert,
  popupGaugeSupported,
  progressPopup,
  RECOVERED_TITLE,
  showAlertPopup,
  updateAlertPopup,
  type ProgressPopup,
} from './alertPopup'

type Input = {
  /** A measurement is running and posture alerts are on for it. */
  active: boolean
  alerting: boolean
  observation: LiveObservation | null | undefined
  rules: { holdSeconds: number; recoverSeconds: number }
  /** Id of the last `recovery_confirmed` decision, so each recovery shows once. */
  recoveredEventId: number | null
  /** 개발자 옵션의 알림 흐름 재생: show the popup even while the app is in view or popups are off. */
  preview?: boolean
}

/**
 * The desktop posture popup (1.0.1, 12/03). Both ways are notices:
 * - while the server counts a collapse, a red ring fills (「자세가 흐트러지고 있어요」); the
 *   confirmed collapse shows full for a moment (`flashCollapse`, from the server `alert`);
 * - while it counts the recovery inside an alert, a green ring fills (「좋아요, 그대로 있어 주세요」);
 *   the confirmed recovery shows full for a moment (「바른 자세로 돌아왔어요」).
 * A count broken by the other posture hides its popup. The main process shows it only while the app
 * is covered or minimized and the setting is on. A shell before 1.0.1 has no ring control, so it
 * keeps the old popup on the confirmed collapse only.
 */
export function useAlertPopup({ active, alerting, observation, rules, recoveredEventId, preview = false }: Input) {
  const shown = useRef<ProgressPopup['kind'] | null>(null)
  const flashing = useRef(false)
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [flashEnded, setFlashEnded] = useState(0)
  const supported = popupGaugeSupported()

  const flash = useCallback((title: string, tone: 'collapse' | 'recovery') => {
    shown.current = null
    flashing.current = true
    if (flashTimer.current) clearTimeout(flashTimer.current)
    void showAlertPopup(title, { tone, progress: 1, title }, FLASH_MS, preview)
    flashTimer.current = setTimeout(() => {
      flashing.current = false
      flashTimer.current = null
      setFlashEnded((n) => n + 1)
    }, FLASH_MS)
  }, [preview])

  /** The server confirmed a collapse (`alert`; `reminder` again later). */
  const flashCollapse = useCallback((reminder: boolean) => {
    if (!supported) { popupAlert(reminder); return }
    flash(alertPopupText(reminder).title, 'collapse')
  }, [supported, flash])

  // The confirmed recovery, once per decision.
  const lastRecovered = useRef(recoveredEventId)
  useEffect(() => {
    if (recoveredEventId === lastRecovered.current) return
    lastRecovered.current = recoveredEventId
    if (supported && active && recoveredEventId !== null) flash(RECOVERED_TITLE, 'recovery')
  }, [recoveredEventId, supported, active, flash])

  const wanted = supported && active ? progressPopup(observation, alerting, rules, shown.current) : null
  const kind = wanted?.kind ?? null
  const tone = wanted?.gauge.tone
  const progress = wanted?.gauge.progress
  const title = wanted?.gauge.title
  useEffect(() => {
    if (!supported || flashing.current) return
    if (!kind || !tone || progress === undefined || !title) {
      if (shown.current) {
        shown.current = null
        clearAlertPopup()
      }
      return
    }
    const gauge = { tone, progress, title }
    if (shown.current === kind) {
      updateAlertPopup(gauge)
      return
    }
    // Not up yet (or the other kind): show it. While the app is in view the main process declines;
    // then try again on the next count so it appears once the app is covered.
    shown.current = kind
    void showAlertPopup(title, gauge, undefined, preview).then((onScreen) => {
      if (!onScreen && shown.current === kind) shown.current = null
    })
  }, [supported, kind, tone, progress, title, flashEnded, preview])

  // The measurement is over or alerts went off: nothing stays on screen.
  useEffect(() => {
    if (active) return
    if (flashTimer.current) clearTimeout(flashTimer.current)
    flashTimer.current = null
    flashing.current = false
    if (shown.current) clearAlertPopup()
    shown.current = null
  }, [active])
  useEffect(() => () => {
    if (flashTimer.current) clearTimeout(flashTimer.current)
  }, [])

  return { flashCollapse }
}
