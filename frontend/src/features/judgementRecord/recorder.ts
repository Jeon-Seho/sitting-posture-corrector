import type { Landmark } from '../../../../model/prototype/pose'
import { FRAME_JOINTS, type FrameBatch } from '../session/realtime/frames'
import { BASELINE_JOINT_NAMES, type BaselineLandmarks } from '../baseline/landmarkCapture'

/**
 * 「판정 기록」 (TEST ONLY — remove before the official release, FE 할 일 「판정 기록 삭제」).
 *
 * Model scores swung between sessions after the frame RF went in (12/01). To tell apart the
 * suspected causes — distance, the camera zooming by itself, results not coming back, a format
 * mismatch — this keeps, on this device only, what the app saw and sent and what the server
 * answered: each camera opening (path and real settings), every registration frame, the
 * registered baseline, every interval sent (in the server's `posture.features` body shape) and
 * every server message. No video. Nothing is sent anywhere; the user downloads one JSON Lines file.
 *
 * The file is read as is by the D-117 diagnosis scripts (`rf_input_diag.py` reads `kind:
 * "features"` lines, `inference_diag.py` reads `features`/`observation` with `produced_at`).
 */
export const RECORD_KEY = 'posegood.judgementRecord'
/** About 2 h of measurement at 30 fps (plus registration); older lines are dropped past it. */
export const RECORD_LIMIT = 250_000

export type RecordLine = { kind: string; produced_at: string; at_ms: number; body: unknown }

let lines: RecordLine[] = []
let dropped = 0
let enabled: boolean | null = null
const listeners = new Set<() => void>()

function readEnabled() {
  try {
    return localStorage.getItem(RECORD_KEY) === 'on'
  } catch (caughtError) {
    console.error('[features/judgementRecord/recorder.ts:readEnabled] Operation failed', caughtError)
    return false
  }
}

function changed() {
  for (const listener of listeners) listener()
}

export function recordingOn() {
  enabled ??= readEnabled()
  return enabled
}

export function setRecordingOn(on: boolean) {
  enabled = on
  try {
    if (on) localStorage.setItem(RECORD_KEY, 'on')
    else localStorage.removeItem(RECORD_KEY)
  } catch (caughtError) {
    console.error('[features/judgementRecord/recorder.ts:setRecordingOn] Operation failed', caughtError)
  }
  if (on) record('record_started', { user_agent: typeof navigator !== 'undefined' ? navigator.userAgent : null })
  changed()
}

/**
 * Adds one line when recording is on. `body` must already be plain data (it is kept by reference).
 * One file holds one measurement: a new `session_started` drops everything up to the previous
 * measurement's end, keeping what came after it (the camera opened again, a new registration).
 */
export function record(kind: string, body: unknown) {
  if (!recordingOn()) return
  if (kind === 'session_started') {
    const lastEnd = lines.map((line) => line.kind).lastIndexOf('session_ended')
    if (lastEnd >= 0) {
      lines = lines.slice(lastEnd + 1)
      dropped = 0
    }
  }
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
  lines.push({ kind, produced_at: new Date().toISOString(), at_ms: Math.round(now * 10) / 10, body })
  if (MEASURED.has(kind)) measured = true
  if (lines.length > RECORD_LIMIT) {
    const extra = lines.length - RECORD_LIMIT
    lines = lines.slice(extra)
    dropped += extra
  }
  // Counting is only for the button label; telling the UI on every frame would re-render it 30×/s.
  // The end of a measurement always updates it, so the result screen shows the final count.
  if (lines.length % 30 === 1 || kind === 'session_ended') changed()
}

/** Lines that come from registering or measuring; switching on and off alone leaves nothing to download. */
const MEASURED = new Set(['registration_frame', 'session_started', 'features', 'observation'])
let measured = false

/** Lines to download, or 0 while nothing was registered or measured (the button stays hidden). */
export function recordCount() {
  return measured ? lines.length : 0
}

export function clearRecord() {
  lines = []
  dropped = 0
  measured = false
  changed()
}

export function subscribeRecord(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function recordText() {
  const head: RecordLine = {
    kind: 'record_info',
    produced_at: new Date().toISOString(),
    at_ms: 0,
    body: { format: 'posegood-judgement-record-1', lines: lines.length, dropped_before: dropped },
  }
  return [head, ...lines].map((line) => JSON.stringify(line)).join('\n') + '\n'
}

export function downloadRecord() {
  const url = URL.createObjectURL(new Blob([recordText()], { type: 'application/x-ndjson' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `posegood-judgement-record-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/* ---- What each place records ---- */

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits

/** The 9 joints as the app has them, `[x, y, visibility]` (null where the tracker gave nothing). */
export function nineJoints(landmarks: Landmark[]) {
  return FRAME_JOINTS.map((i) => {
    const p = landmarks[i]
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null
    return [round(p.x, 5), round(p.y, 5), Number.isFinite(p.visibility) ? round(p.visibility!, 2) : null]
  })
}

export function baselinePoints(landmarks: BaselineLandmarks) {
  return BASELINE_JOINT_NAMES.map((name) => [landmarks[name].x, landmarks[name].y])
}

/** The real settings of an opened camera track (what the browser actually gave). */
export function trackInfo(stream: MediaStream) {
  const track = stream.getVideoTracks()[0]
  if (!track) return null
  const settings = track.getSettings() as MediaTrackSettings & { resizeMode?: string; zoom?: number }
  let zoom: unknown = null
  try {
    zoom = (track.getCapabilities?.() as { zoom?: unknown } | undefined)?.zoom ?? null
  } catch (caughtError) {
    console.error('[features/judgementRecord/recorder.ts:trackInfo] Operation failed', caughtError)
  }
  return {
    label: track.label,
    device_id: settings.deviceId ?? null,
    width: settings.width ?? null,
    height: settings.height ?? null,
    aspect_ratio: settings.aspectRatio ?? null,
    frame_rate: settings.frameRate ?? null,
    resize_mode: settings.resizeMode ?? null,
    zoom: settings.zoom ?? null,
    zoom_capability: zoom,
  }
}

/**
 * One interval as the server puts it on Kafka (`posture.features`, BE `InferenceRequest.from`):
 * the interval's last frame when it lies inside it, `unmeasurable` when there is no tracked frame.
 */
export function featuresBody(batch: FrameBatch, baselineId: string | null, baseline: number[][] | null) {
  let phase: string = batch.phase
  let tMs: number | null = null
  let points: [number, number, number][] | null = null
  if (batch.phase === 'running') {
    const frame = batch.frames.at(-1)
    if (frame && frame.t_ms >= batch.start_ms && frame.t_ms < batch.end_ms) {
      tMs = frame.t_ms
      points = frame.p
    }
    if (!points) phase = 'unmeasurable'
  }
  const body: Record<string, unknown> = {
    baseline_id: baselineId,
    sequence: batch.sequence,
    start_ms: batch.start_ms,
    end_ms: batch.end_ms,
    phase,
    baseline,
  }
  if (tMs !== null) body.t_ms = tMs
  if (phase === 'running' || phase === 'unmeasurable') body.p = points
  return body
}
