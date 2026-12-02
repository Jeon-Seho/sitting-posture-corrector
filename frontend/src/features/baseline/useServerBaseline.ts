import { useCallback, useEffect, useRef, useState } from 'react'
import { beginCapture, observeCapture, type CapturedBaseline, type LandmarkCapture, type RegisteredPosture } from './landmarkCapture'
import { subscribeServerAuth } from '../platform/serverAuth'
import type { Observation } from '../camera/types'
import { baselinePoints, nineJoints, record, recordingOn } from '../judgementRecord/recorder'

const OUT_OF_FRAME = '얼굴과 양쪽 어깨가 화면 안에 들어오게 앉은 뒤 다시 등록해 주세요.'

/**
 * The posture of this measurement (ADR 0055, 2026-12-01): captured right before each measurement
 * and kept only in the app. It is not saved through B1 any more; S1 carries the 9 points and the
 * server holds them for that session only (MySQL keeps no baseline). Forgotten when the
 * measurement ends, the camera closes or another account signs in, so the next measurement
 * captures again in the same seat and camera state. /dev consumes the same camera frames locally.
 */
export function useServerBaseline(enabled: boolean) {
  const capture = useRef<LandmarkCapture | null>(null)
  const [baseline, setBaseline] = useState<RegisteredPosture | null>(null)
  const [registrationError, setRegistrationError] = useState<string | null>(null)
  const [progress, setProgress] = useState<number | null>(null)

  /** The measurement is over (or the camera closed, or another account signed in): capture again next time. */
  const forget = useCallback(() => setBaseline(null), [])

  useEffect(() => {
    const unsubscribe = enabled ? subscribeServerAuth(forget) : () => {}
    return () => unsubscribe()
  }, [enabled, forget])

  const keep = useCallback((captured: CapturedBaseline) => {
    const kept: RegisteredPosture = {
      baselineId: crypto.randomUUID(),
      registeredAt: new Date().toISOString(),
      landmarks: captured.landmarks,
    }
    record('registration_mean', {
      calibration_ms: captured.calibrationMs,
      sample_count: captured.sampleCount,
      baseline: baselinePoints(captured.landmarks),
    })
    setBaseline(kept)
  }, [])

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
      capture.current = null
      setProgress(null)
      keep(next.ready)
    }
  }, [keep])

  const begin = useCallback(() => {
    if (!enabled || capture.current) return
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

  return { baseline, registrationError, progress,
    forget, observe, begin, clearCapture, interruptCapture, cancel, resetProgress }
}
