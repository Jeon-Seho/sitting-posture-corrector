import { afterEach, describe, expect, it, vi } from 'vitest'
import { alertPopupText, popupAlert, progressPopup } from './alertPopup'

// The test runner has no DOM; a plain object stands in for the page's window.
describe('desktop posture alert popup', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('uses neutral copy without the posture type and marks reminders', () => {
    expect(alertPopupText()).toEqual({
      title: '자세가 흐트러졌어요',
      body: '처음 등록한 편한 자세로 돌아가 볼까요?',
    })
    expect(alertPopupText(true).body).toContain('아직 자세가 돌아오지 않았어요.')
  })

  it('asks the desktop shell to show it and ignores a browser tab or a failure', async () => {
    vi.stubGlobal('window', {})
    expect(() => popupAlert()).not.toThrow()
    const showAlert = vi.fn().mockRejectedValue(new Error('synthetic IPC failure'))
    window.posegoodDesktop = {
      version: 1,
      platform: 'win32',
      getLaunchInfo: vi.fn(),
      setLaunchAtLogin: vi.fn(),
      setAutoCamera: vi.fn(),
      showAlert,
    }
    popupAlert(true)
    expect(showAlert).toHaveBeenCalledWith(alertPopupText(true))
    await Promise.resolve()
  })
})

describe('alert popup ring (1.0.1)', () => {
  const rules = { holdSeconds: 3, recoverSeconds: 3 }
  const obs = (o: object) => ({ valid: true, ...o }) as never

  it('fills red while a collapse is counted, before any alert', () => {
    expect(progressPopup(obs({ posture: 'bad', hold_ms: 1500 }), false, rules))
      .toEqual({ kind: 'caution', gauge: { tone: 'collapse', progress: 0.5, title: '자세가 흐트러지고 있어요' } })
  })

  it('fills green while the recovery is counted inside an alert', () => {
    expect(progressPopup(obs({ posture: 'good', recovery_ms: 2250 }), true, rules))
      .toEqual({ kind: 'recovering', gauge: { tone: 'recovery', progress: 0.75, title: '좋아요, 그대로 있어 주세요' } })
  })

  it('shows nothing when nothing is counted: good without alert, bad inside the alert, a broken count', () => {
    expect(progressPopup(obs({ posture: 'good', hold_ms: 0 }), false, rules)).toBeNull()
    expect(progressPopup(obs({ posture: 'bad', hold_ms: 9000 }), true, rules)).toBeNull()
    expect(progressPopup(obs({ posture: 'good', recovery_ms: 0 }), true, rules)).toBeNull()
    expect(progressPopup(obs({ valid: false, posture: null }), false, rules)).toBeNull()
  })

  it('does not pop up for a blip, but keeps a popup already shown', () => {
    expect(progressPopup(obs({ posture: 'bad', hold_ms: 300 }), false, rules)).toBeNull()
    expect(progressPopup(obs({ posture: 'bad', hold_ms: 300 }), false, rules, 'caution')?.gauge.progress).toBe(0.1)
  })
})
