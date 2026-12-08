/**
 * The posture alert sound (12/08): a soft notification clip (public/sounds/posture-alert.mp3,
 * Pixabay licence) instead of the old 660 Hz beep, which felt harsh. It plays through the same
 * Web Audio context the user unlocked with 「소리 켜기」, so it is allowed without a new click.
 * Until the clip is loaded (or if it cannot be), the old beep still plays, so no alert is silent.
 */
const ALERT_URL = '/sounds/posture-alert.mp3'
/** The clip is loud as mastered; this keeps it gentle next to the screen alert. */
const ALERT_VOLUME = 0.6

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
  const gain = context.createGain()
  gain.connect(context.destination)
  if (clip) {
    const source = context.createBufferSource()
    source.buffer = clip
    gain.gain.value = ALERT_VOLUME
    source.connect(gain)
    source.start()
    return true
  }
  const tone = context.createOscillator()
  tone.frequency.value = 660
  gain.gain.setValueAtTime(0.08, context.currentTime)
  gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.22)
  tone.connect(gain)
  tone.start()
  tone.stop(context.currentTime + 0.23)
  return true
}
