import { afterEach, describe, expect, it, vi } from 'vitest'
import { alertGauge, alertPopupText, popupAlert } from './alertPopup'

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

  it('fills red with the server bad count while the posture is bad', () => {
    expect(alertGauge({ valid: true, posture: 'bad', hold_ms: 1500, recovery_ms: 0 } as never, rules))
      .toEqual({ tone: 'collapse', progress: 0.5, title: '자세가 흐트러졌어요' })
    expect(alertGauge({ valid: true, posture: 'bad', hold_ms: 9000 } as never, rules)?.progress).toBe(1)
  })

  it('fills green with the server recovery count and starts again from 0', () => {
    expect(alertGauge({ valid: true, posture: 'good', hold_ms: 0, recovery_ms: 2250 } as never, rules))
      .toEqual({ tone: 'recovery', progress: 0.75, title: '좋아요, 그대로 있어 주세요' })
    expect(alertGauge({ valid: true, posture: 'good', recovery_ms: 0 } as never, rules)?.progress).toBe(0)
  })

  it('leaves the ring as it is when the moment is not judgeable', () => {
    expect(alertGauge({ valid: false, posture: null } as never, rules)).toBeNull()
    expect(alertGauge(null, rules)).toBeNull()
  })
})
