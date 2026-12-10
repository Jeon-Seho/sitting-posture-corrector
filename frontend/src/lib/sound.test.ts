import { afterEach, describe, expect, it, vi } from 'vitest'
import { clampVolume, DEFAULT_SOUND_VOLUME, onSoundVolumeChange, setSoundVolume, soundVolume } from './sound'

function memoryStorage() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('alert sound volume (설정 → 알림, 12/08)', () => {
  it('starts at the default and keeps a saved value on this device', () => {
    vi.stubGlobal('localStorage', memoryStorage())
    expect(soundVolume()).toBe(DEFAULT_SOUND_VOLUME)
    expect(setSoundVolume(35)).toBe(35)
    expect(soundVolume()).toBe(35)
  })

  it('keeps typed values inside 0–100 as whole numbers', () => {
    expect([clampVolume(-5), clampVolume(140), clampVolume(42.6), clampVolume(Number.NaN)]).toEqual([0, 100, 43, DEFAULT_SOUND_VOLUME])
  })

  it('tells listeners about a new volume until they stop listening', () => {
    vi.stubGlobal('localStorage', memoryStorage())
    const heard: number[] = []
    const stop = onSoundVolumeChange(volume => heard.push(volume))
    setSoundVolume(35)
    stop()
    setSoundVolume(80)
    expect(heard).toEqual([35])
  })

  it('falls back to the default when storage is blocked', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } })
    expect(soundVolume()).toBe(DEFAULT_SOUND_VOLUME)
  })
})
