import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AlertFlowPreview } from './AlertFlowPreview'
import { alertFlow, FLOW_STEP_MS } from './alertFlowScript'

// A fake desktop shell (1.0.1+) that records what the popup is asked to do, with the time of the run.
let calls: string[] = []
let at = 0
const bridge = {
  version: 1,
  showAlert: vi.fn(async (alert: { title: string; preview?: boolean; gauge?: { tone: string; progress: number }; durationMs?: number }) => {
    calls.push(`${at} show ${alert.title} ${alert.gauge?.tone} ${alert.gauge?.progress}${alert.durationMs ? ` ${alert.durationMs}ms` : ''}${alert.preview ? ' preview' : ''}`)
    return 'popup'
  }),
  updateAlert: vi.fn(async (gauge: { tone: string; progress: number }) => {
    calls.push(`${at} update ${gauge.tone} ${gauge.progress}`)
    return true
  }),
  clearAlert: vi.fn(async () => {
    calls.push(`${at} clear`)
    return true
  }),
}

describe('개발자 옵션 알림 흐름 재생', () => {
  let renderer: ReactTestRenderer | undefined
  beforeEach(() => {
    calls = []
    at = 0
    vi.useFakeTimers()
  })
  afterEach(() => {
    act(() => renderer?.unmount())
    renderer = undefined
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  const button = (label: string) => renderer!.root.findByProps({ 'aria-label': label })
  const status = () => renderer!.root.findByProps({ role: 'status' }).children.join('')
  const step = async () => {
    at += FLOW_STEP_MS
    await act(async () => { vi.advanceTimersByTime(FLOW_STEP_MS) })
  }

  it('drives the real popup hook through the whole run: red count, confirmed, green count, recovered, again', async () => {
    vi.stubGlobal('window', { posegoodDesktop: bridge })
    await act(async () => { renderer = create(<AlertFlowPreview />) })
    await act(async () => button('알림 흐름 재생').props.onClick())
    const frames = alertFlow()
    for (let i = 1; i < frames.length; i++) await step()
    expect(status()).toContain(`${frames.length}/${frames.length} · 판정 불가`)
    await step()
    expect(status()).toBe('멈춤')
    expect(calls).toEqual([
      // 흐트러지는 중: the ring starts at 500/3000 and fills with hold_ms.
      '1000 show 자세가 흐트러지고 있어요 collapse 0.17 preview',
      '1500 update collapse 0.33',
      '2000 update collapse 0.5',
      '2500 update collapse 0.67',
      '3000 update collapse 0.83',
      '3500 update collapse 1',
      // 확정: `decision` opens the alert, so the counting popup is cleared, then `alert` shows it full
      // for 2 s (a hide and a show in a row: the popup may blink here). It goes although bad goes on.
      '4000 clear',
      '4000 show 자세가 흐트러졌어요 collapse 1 2000ms preview',
      // 회복하는 중, then broken by a bad posture.
      '6500 show 좋아요, 그대로 있어 주세요 recovery 0.17 preview',
      '7000 update recovery 0.33',
      '7500 update recovery 0.5',
      '8000 clear',
      '9000 show 흐트러진 자세가 이어지고 있어요 collapse 1 2000ms preview',
      // 회복하는 중 → 회복 확정.
      '11500 show 좋아요, 그대로 있어 주세요 recovery 0.17 preview',
      '12000 update recovery 0.33',
      '12500 update recovery 0.5',
      '13000 update recovery 0.67',
      '13500 update recovery 0.83',
      '14000 update recovery 1',
      '14500 show 바른 자세로 돌아왔어요 recovery 1 2000ms preview',
      // 다시 흐트러지는 중, back to good before the hold time.
      '17000 show 자세가 흐트러지고 있어요 collapse 0.17 preview',
      '17500 update collapse 0.33',
      '18000 update collapse 0.5',
      '18500 clear',
    ])
  })

  it('leaves the app-in-view rule to the shell when the switch is off, and stops on demand', async () => {
    vi.stubGlobal('window', { posegoodDesktop: bridge })
    await act(async () => { renderer = create(<AlertFlowPreview />) })
    await act(async () => button('앱을 보는 중에도 알림창 띄우기').props.onClick())
    await act(async () => button('알림 흐름 재생').props.onClick())
    await step(); await step()
    expect(calls).toEqual(['1000 show 자세가 흐트러지고 있어요 collapse 0.17'])
    await act(async () => button('알림 흐름 재생 멈춤').props.onClick())
    expect(calls.at(-1)).toBe('1000 clear')
    expect(status()).toBe('멈춤')
  })

  it('plays only the status line where there is no desktop popup', async () => {
    await act(async () => { renderer = create(<AlertFlowPreview />) })
    await act(async () => button('알림 흐름 재생').props.onClick())
    expect(status()).toContain('1/')
    expect(calls).toEqual([])
  })
})
