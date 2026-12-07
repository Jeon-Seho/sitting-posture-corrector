import { useEffect, useMemo, useRef, useState } from 'react'
import { Switch } from '../../components/ui'
import { DeveloperRow } from '../developer/DeveloperRow'
import { publishMeasurementStatus, useMeasurementStatus } from '../session/sessionControl'
import { measurementStatus } from '../session/live/useLiveSession'
import { alertFlow, FLOW_RULES, FLOW_STEP_MS } from './alertFlowScript'
import { desktopBridge } from './bridge'
import { useAlertPopup } from './useAlertPopup'

/**
 * 개발자 옵션: plays a synthetic server run (alertFlowScript) through the real popup hook and the
 * real small-window status, so the whole flow — 흐트러지는 중 → 확정 → 회복하는 중 → 회복 확정 → 다시
 * 흐트러짐, 다시 알림 — can be watched without a server. It sends nothing and stores nothing.
 */
export function AlertFlowPreview() {
  const frames = useMemo(alertFlow, [])
  const [index, setIndex] = useState<number | null>(null)
  const [overApp, setOverApp] = useState(true)
  const [note, setNote] = useState('')
  const running = index !== null
  const frame = running ? frames[index] : null
  const published = useMeasurementStatus()

  const { flashCollapse } = useAlertPopup({
    active: running,
    alerting: !!frame?.alerting,
    observation: frame?.observation,
    rules: FLOW_RULES,
    recoveredEventId: frame?.recoveredEventId ?? null,
    preview: overApp,
  })
  const flash = useRef(flashCollapse)
  flash.current = flashCollapse

  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setIndex((old) => (old === null || old + 1 >= frames.length ? null : old + 1)), FLOW_STEP_MS)
    return () => clearInterval(timer)
  }, [running, frames.length])
  // The server's `alert` of this frame, and the small window's status as a measurement publishes it.
  useEffect(() => {
    if (!frame) return
    if (frame.alert) flash.current(frame.alert === 'reminder')
    publishMeasurementStatus(measurementStatus('running', { placeable: true, observation: frame.observation, alerting: frame.alerting }))
  }, [frame])
  useEffect(() => {
    if (running) return () => publishMeasurementStatus(null)
  }, [running])

  function toggle() {
    if (running) { setIndex(null); return }
    // A running measurement owns the popup and the small window's status.
    if (published !== null) { setNote('측정 중에는 재생할 수 없어요. 측정을 끝낸 뒤 눌러 주세요.'); return }
    setNote(desktopBridge()?.updateAlert ? '' : '앱 밖 알림창은 데스크톱 앱(1.0.1 이상)에서만 떠요. 아래 상태만 재생해요.')
    setIndex(0)
  }

  const observation = frame?.observation
  return (
    <DeveloperRow
      name="알림 흐름 재생"
      description={`합성 서버 값(${frames.length * FLOW_STEP_MS / 1000}초, 유지·회복 각 ${FLOW_RULES.holdSeconds}초)으로 앱 밖 알림창과 작은 창 테두리를 실제 코드로 움직여요. 서버로 보내지 않아요.`}
    >
      <span className="dev-row-desc">앱을 보는 중에도 띄우기</span>
      <Switch checked={overApp} onChange={setOverApp} label="앱을 보는 중에도 알림창 띄우기" disabled={running} />
      <button className="btn btn-sm dev-go" aria-label={running ? '알림 흐름 재생 멈춤' : '알림 흐름 재생'} onClick={toggle}>{running ? '멈춤' : '재생'}</button>
      <p role="status" className="fine">
        {frame && observation
          ? `${index! + 1}/${frames.length} · ${frame.label} · posture ${observation.posture ?? 'null'} · hold_ms ${observation.hold_ms} · recovery_ms ${observation.recovery_ms} · ${frame.alerting ? '경고 열림' : '경고 없음'}${frame.alert ? ` · alert(${frame.alert})` : ''}`
          : note || '멈춤'}
      </p>
    </DeveloperRow>
  )
}
