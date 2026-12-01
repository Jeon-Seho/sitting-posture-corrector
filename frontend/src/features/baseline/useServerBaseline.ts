import { useCallback, useEffect, useRef, useState } from 'react'
import { beginCapture, observeCapture, type LandmarkCapture } from './landmarkCapture'
import { registerBaseline, type ServerBaseline } from './client'
import { ApiError } from '../platform/api'
import { subscribeServerAuth } from '../platform/serverAuth'
import type { Observation } from '../camera/types'
import { baselinePoints, nineJoints, record, recordingOn } from '../judgementRecord/recorder'

const OUT_OF_FRAME = '얼굴과 양쪽 어깨가 화면 안에 들어오게 앉은 뒤 다시 등록해 주세요.'

/**
 * The posture of this measurement (ADR 0055, 2026-12-01): registered right before each
 * measurement (B1) and forgotten when it ends, so the next one registers again in the same seat
 * and camera state. The server's earlier postures are never loaded (no B2); they stay in the DB
 * because past sessions point at them. /dev consumes the same camera frames locally.
 */
export function useServerBaseline(enabled: boolean) {
  const capture = useRef<LandmarkCapture | null>(null)
  const saving = useRef(false)
  const mounted = useRef(true)
  const [baseline, setBaseline] = useState<ServerBaseline | null>(null)
  const [registering, setRegistering] = useState(false)
  const [registrationError, setRegistrationError] = useState<string | null>(null)
  const [progress, setProgress] = useState<number | null>(null)

  const applyBaseline = useCallback((saved: ServerBaseline | null) => {
    setBaseline(saved)
  }, [])
  /** The measurement is over (or another account signed in): the next one registers again. */
  const forget = useCallback(() => setBaseline(null), [])

  useEffect(() => {
    mounted.current = true
    const unsubscribe = enabled ? subscribeServerAuth(forget) : () => {}
    return () => {
      mounted.current = false
      unsubscribe()
    }
  }, [enabled, forget])

  const save = useCallback((captured: Parameters<typeof registerBaseline>[0]) => {
    saving.current = true
    setRegistering(true)
    registerBaseline(captured, crypto.randomUUID())
      .then((saved) => {
        record('baseline_saved', { baseline_id: saved.baselineId, registered_at: saved.registeredAt, baseline: baselinePoints(saved.landmarks) })
        if (mounted.current) applyBaseline(saved)
      })
      .catch((cause: unknown) => {
        console.error('[hooks/useCamera.ts:save] Operation failed', cause)
        if (mounted.current)
          setRegistrationError(cause instanceof ApiError ? cause.message : '서버에 자세를 저장하지 못했어요. 다시 등록해 주세요.')
      })
      .finally(() => {
        saving.current = false
        if (mounted.current) setRegistering(false)
      })
  }, [applyBaseline])

  const observe = useCallback((observation: Observation, observationGap: number) => {
    if (!capture.current) return
    const next = observeCapture(capture.current, observation.measurable ? observation.landmarks : null, observation.timeMs, observationGap)
    if (recordingOn())
      record('registration_frame', {
        t_ms: Math.round(observation.timeMs),
        measurable: observation.measurable,
        shoulders: observation.shoulders ?? null,
        video_width: observation.width,
        video_height: observation.height,
        restarted: next.capture.count === 0,
        p: nineJoints(observation.landmarks),
      })
    capture.current = next.capture
    setProgress(next.progress)
    if (next.outOfFrame) {
      record('registration_out_of_frame', {})
      capture.current = null
      setProgress(null)
      setRegistrationError(OUT_OF_FRAME)
    } else if (next.ready) {
      record('registration_mean', {
        calibration_ms: next.ready.calibrationMs,
        sample_count: next.ready.sampleCount,
        baseline: baselinePoints(next.ready.landmarks),
      })
      capture.current = null
      setProgress(null)
      save(next.ready)
    }
  }, [save])

  const begin = useCallback(() => {
    if (!enabled || capture.current || saving.current) return
    setRegistrationError(null)
    setProgress(0)
    capture.current = beginCapture()
  }, [enabled])
  const clearCapture = useCallback(() => { capture.current = null }, [])
  const interruptCapture = useCallback(() => {
    if (capture.current) {
      capture.current = beginCapture()
      setProgress(0)
    }
  }, [])
  const cancel = useCallback(() => { clearCapture(); setProgress(null) }, [clearCapture])
  const resetProgress = useCallback(() => setProgress(null), [])

  return { baseline, registering, registrationError, progress,
    forget, observe, begin, clearCapture, interruptCapture, cancel, resetProgress }
}
