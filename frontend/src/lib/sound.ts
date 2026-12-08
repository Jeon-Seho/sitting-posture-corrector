/**
 * The posture alert sound (12/08): a soft notification clip (public/sounds/posture-alert.mp3,
 * Pixabay licence) instead of the old 660 Hz beep, which felt harsh. It plays through the same
 * Web Audio context the user unlocked with 「소리 켜기」, so it is allowed without a new click.
 * Until the clip is loaded (or if it cannot be), the old beep still plays, so no alert is silent.
 */
const ALERT_URL = '/sounds/posture-alert.mp3'
/**
 * Alert volume 0–100 from 설정 → 알림 (12/08). This device keeps a copy; a signed-in account
 * takes the server's value from W1 and saves changes with W2 (FE 제안서 요구 16, 계획 0110).
 * 60 is the default (also the server's): the clip is loud as mastered.
 */
export const DEFAULT_SOUND_VOLUME = 60
const VOLUME_KEY = 'posegood.alertVolume'
/** The last volume above 0, so the speaker button can unmute back to it. */
const LAST_VOLUME_KEY = 'posegood.alertVolume.last'
export const clampVolume = (value: number) => Math.round(Math.min(100, Math.max(0, Number.isFinite(value) ? value : DEFAULT_SOUND_VOLUME)))

export function soundVolume(): number {
  try {
    const saved = globalThis.localStorage?.getItem(VOLUME_KEY)
    return saved === null || saved === undefined ? DEFAULT_SOUND_VOLUME : clampVolume(Number(saved))
  } catch {
    return DEFAULT_SOUND_VOLUME
  }
}

/** Where the speaker button returns to after mute: the last saved volume above 0. */
export function lastAudibleVolume(): number {
  try {
    const saved = Number(globalThis.localStorage?.getItem(LAST_VOLUME_KEY) ?? Number.NaN)
    return saved > 0 && saved <= 100 ? Math.round(saved) : DEFAULT_SOUND_VOLUME
  } catch {
    return DEFAULT_SOUND_VOLUME
  }
}

const listeners = new Set<(volume: number) => void>()

export function setSoundVolume(value: number) {
  const volume = clampVolume(value)
  try {
    globalThis.localStorage?.setItem(VOLUME_KEY, String(volume))
    if (volume > 0) globalThis.localStorage?.setItem(LAST_VOLUME_KEY, String(volume))
  } catch (caughtError) {
    console.error('[lib/sound.ts:setSoundVolume] Operation failed', caughtError)
  }
  listeners.forEach(listener => listener(volume))
  return volume
}

/** Tells an open settings screen when the volume changes elsewhere (the server's W1 value). */
export function onSoundVolumeChange(listener: (volume: number) => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

let context: AudioContext | null = null
let clip: AudioBuffer | null = null
let loading: Promise<void> | null = null

function loadClip(audio: AudioContext) {
  loading ??= fetch(ALERT_URL)
    .then((response) => {
      if (!response.ok) throw new Error(`alert sound ${response.status}`)
      return response.arrayBuffer()
    })
    .then((bytes) => audio.decodeAudioData(bytes))
    .then((decoded) => {
      clip = decoded
    })
    .catch((caughtError) => {
      // Keep the beep; try the file again the next time sound is turned on.
      loading = null
      console.error('[lib/sound.ts:loadClip] Operation failed', caughtError)
    })
  return loading
}

export async function enableSound() {
  context ??= new AudioContext()
  await context.resume()
  // Small file (~80 KB); a failed load resolves too and leaves the beep in place.
  await loadClip(context)
}

export function playCorrection() {
  if (!context || context.state !== 'running') return false
  if (soundVolume() === 0) return true
  const gain = context.createGain()
  gain.connect(context.destination)
  if (clip) {
    const source = context.createBufferSource()
    source.buffer = clip
    gain.gain.value = soundVolume() / 100
    source.connect(gain)
    source.start()
    return true
  }
  const tone = context.createOscillator()
  tone.frequency.value = 660
  // The beep was 0.08 at the old fixed level; it follows the same volume (60 → 0.08).
  gain.gain.setValueAtTime(Math.max(0.0001, 0.08 * soundVolume() / DEFAULT_SOUND_VOLUME), context.currentTime)
  gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.22)
  tone.connect(gain)
  tone.start()
  tone.stop(context.currentTime + 0.23)
  return true
}
