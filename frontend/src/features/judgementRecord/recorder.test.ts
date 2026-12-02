import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FrameBatch } from '../session/realtime/frames'
import { clearRecord, featuresBody, nineJoints, record, recordCount, recordText, RECORD_KEY, recordingOn, setRecordingOn } from './recorder'

const nine = Array.from({ length: 9 }, (_, i) => [0.4 + i / 100, 0.3, 0.9] as [number, number, number])
const baseline = Array.from({ length: 9 }, (_, i) => [0.4 + i / 100, 0.3])
const batch = (patch: Partial<FrameBatch>): FrameBatch => ({
  schema_version: '3.0', feature_version: 'keypoints-9-v1', sequence: 4, start_ms: 1000, end_ms: 1500,
  phase: 'running', frames: [{ t_ms: 1000, p: nine }], ...patch,
})

describe('judgement record (test only)', () => {
  beforeEach(() => {
    const data = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v), removeItem: (k: string) => data.delete(k) })
    setRecordingOn(false)
    clearRecord()
  })
  afterEach(() => {
    setRecordingOn(false)
    vi.unstubAllGlobals()
  })

  it('keeps nothing while off and remembers the switch on this device', () => {
    record('features', {})
    expect(recordCount()).toBe(0)
    setRecordingOn(true)
    expect(localStorage.getItem(RECORD_KEY)).toBe('on')
    expect(recordingOn()).toBe(true)
    // Switching on alone leaves nothing to download (the button stays hidden).
    expect(recordCount()).toBe(0)
    record('features', { sequence: 1 })
    expect(recordCount()).toBe(2) // record_started + the line
  })

  it('writes the interval the way the server puts it on Kafka (BE InferenceRequest.from)', () => {
    expect(featuresBody(batch({}), 'b-1', baseline)).toEqual({
      baseline_id: 'b-1', sequence: 4, start_ms: 1000, end_ms: 1500, phase: 'running', baseline, t_ms: 1000, p: nine,
    })
    // Nobody tracked: unmeasurable with the frame time and p null.
    expect(featuresBody(batch({ frames: [{ t_ms: 1200, p: null }] }), 'b-1', baseline))
      .toMatchObject({ phase: 'unmeasurable', t_ms: 1200, p: null })
    // No frame inside the interval: unmeasurable without a time.
    const empty = featuresBody(batch({ frames: [] }), 'b-1', baseline)
    expect(empty).toMatchObject({ phase: 'unmeasurable', p: null })
    expect(empty).not.toHaveProperty('t_ms')
    // rest and away carry neither.
    const rest = featuresBody(batch({ phase: 'rest', frames: [] }), 'b-1', baseline)
    expect(rest).not.toHaveProperty('p')
    expect(rest).not.toHaveProperty('t_ms')
  })

  it('exports JSON Lines that the D-117 scripts read (kind, produced_at, body)', () => {
    setRecordingOn(true)
    record('features', featuresBody(batch({}), 'b-1', baseline))
    const lines = recordText().trim().split('\n').map((line) => JSON.parse(line))
    expect(lines[0]).toMatchObject({ kind: 'record_info', body: { format: 'posegood-judgement-record-1' } })
    const features = lines.find((line) => line.kind === 'features')
    expect(Date.parse(features.produced_at)).not.toBeNaN()
    expect(features.body).toMatchObject({ phase: 'running', p: nine, baseline })
  })

  it('holds one measurement: a new measurement drops the previous one but keeps what came after it', () => {
    setRecordingOn(true)
    record('session_started', { session_id: 'first' })
    record('features', { sequence: 0 })
    record('session_ended', {})
    record('camera_open', { path: 'plain' })
    record('registration_mean', {})
    record('session_started', { session_id: 'second' })
    const kinds = recordText().trim().split('\n').map((line) => JSON.parse(line).kind)
    expect(kinds).toEqual(['record_info', 'camera_open', 'registration_mean', 'session_started'])
  })

  it('keeps the 9 joints with null for a joint the tracker did not give', () => {
    const landmarks = Array.from({ length: 33 }, () => ({ x: 0.123456789, y: 0.5, z: 0, visibility: 0.987 }))
    delete (landmarks as unknown[])[7]
    const joints = nineJoints(landmarks)
    expect(joints).toHaveLength(9)
    expect(joints[0]).toEqual([0.12346, 0.5, 0.99])
    expect(joints[3]).toBeNull() // index 7 (left ear) is the 4th of the 9
  })
})
