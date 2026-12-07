import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { useAlertPopup } from './useAlertPopup'

// A fake desktop shell (1.0.1+): records what the app asks the popup to do.
const calls: string[] = []
const bridge = {
  version: 1,
  showAlert: vi.fn(async (alert: { title: string; gauge?: { tone: string; progress: number }; durationMs?: number }) => {
    calls.push(`show ${alert.title} ${alert.gauge?.tone} ${alert.gauge?.progress}${alert.durationMs ? ` ${alert.durationMs}ms` : ''}`)
    return 'popup'
  }),
  updateAlert: vi.fn(async (gauge: { tone: string; progress: number }) => {
    calls.push(`update ${gauge.tone} ${gauge.progress}`)
    return true
  }),
  clearAlert: vi.fn(async () => {
    calls.push('clear')
    return true
  }),
}

type Props = Parameters<typeof useAlertPopup>[0]
const rules = { holdSeconds: 3, recoverSeconds: 3 }
const base: Props = { active: true, alerting: false, observation: null, rules, recoveredEventId: null }
let flashCollapse: (reminder: boolean) => void = () => {}
function Probe(props: Props) {
  flashCollapse = useAlertPopup(props).flashCollapse
  return null
}

describe('desktop alert popup flow (1.0.1)', () => {
  let root: ReactTestRenderer
  const render = async (props: Partial<Props>) => {
    await act(async () => {
      if (root) root.update(<Probe {...base} {...props} />)
      else root = create(<Probe {...base} {...props} />)
    })
  }
  beforeEach(() => {
    calls.length = 0
    vi.useFakeTimers()
    vi.stubGlobal('window', { posegoodDesktop: bridge })
  })
  afterEach(() => {
    act(() => root?.unmount())
    root = undefined as unknown as ReactTestRenderer
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('fills red while the collapse is counted, flashes it full when confirmed, then goes', async () => {
    await render({ observation: { valid: true, posture: 'bad', hold_ms: 900 } as never })
    await render({ observation: { valid: true, posture: 'bad', hold_ms: 1800 } as never })
    expect(calls).toEqual(['show 자세가 흐트러지고 있어요 collapse 0.3', 'update collapse 0.6'])
    await act(async () => flashCollapse(false))
    await render({ alerting: true, observation: { valid: true, posture: 'bad', hold_ms: 3000 } as never })
    expect(calls.at(-1)).toBe(`show 자세가 흐트러졌어요 collapse 1 2000ms`)
    await act(async () => { vi.advanceTimersByTime(2000) })
    // Still bad inside the alert: nothing is counted, nothing more shows.
    expect(calls.filter((c) => c.startsWith('show'))).toHaveLength(2)
  })

  it('hides the red popup when the posture is good again before the collapse is confirmed', async () => {
    await render({ observation: { valid: true, posture: 'bad', hold_ms: 1500 } as never })
    await render({ observation: { valid: true, posture: 'good', hold_ms: 0 } as never })
    expect(calls).toEqual(['show 자세가 흐트러지고 있어요 collapse 0.5', 'clear'])
  })

  it('fills green while the recovery is counted and flashes 「바른 자세로 돌아왔어요」 when confirmed', async () => {
    await render({ alerting: true, observation: { valid: true, posture: 'good', recovery_ms: 1500 } as never })
    await render({ alerting: true, observation: { valid: true, posture: 'good', recovery_ms: 2400 } as never })
    await render({ alerting: false, recoveredEventId: 7, observation: { valid: true, posture: 'good', recovery_ms: 0 } as never })
    expect(calls).toEqual([
      'show 좋아요, 그대로 있어 주세요 recovery 0.5',
      'update recovery 0.8',
      'show 바른 자세로 돌아왔어요 recovery 1 2000ms',
    ])
  })

  it('hides the green popup when the posture breaks during the recovery', async () => {
    await render({ alerting: true, observation: { valid: true, posture: 'good', recovery_ms: 1500 } as never })
    await render({ alerting: true, observation: { valid: true, posture: 'bad', recovery_ms: 0 } as never })
    expect(calls).toEqual(['show 좋아요, 그대로 있어 주세요 recovery 0.5', 'clear'])
  })
})

// Read on 2026-12-07 (PR #179 review): the shell hides the popup when the app gets focus or the user
// presses X, and answers `updateAlert` with false from then on. The hook does not read that answer,
// so a count already shown is not shown again when the app is covered once more — only the next
// kind of popup (the confirmed flash, the other count) brings it back. Pinned here as it behaves.
describe('desktop alert popup: hidden by the shell in the middle of a count', () => {
  let root: ReactTestRenderer
  beforeEach(() => {
    calls.length = 0
    vi.useFakeTimers()
    vi.stubGlobal('window', { posegoodDesktop: bridge })
  })
  afterEach(() => {
    act(() => root?.unmount())
    bridge.updateAlert.mockImplementation(async (gauge: { tone: string; progress: number }) => {
      calls.push(`update ${gauge.tone} ${gauge.progress}`)
      return true
    })
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('keeps sending the ring to a hidden popup instead of showing it again', async () => {
    const render = (hold_ms: number) => act(async () => {
      const node = <Probe {...base} observation={{ valid: true, posture: 'bad', hold_ms } as never} />
      if (root) root.update(node)
      else root = create(node)
    })
    await render(900)
    bridge.updateAlert.mockImplementation(async (gauge: { tone: string; progress: number }) => {
      calls.push(`update ${gauge.tone} ${gauge.progress} → hidden`)
      return false
    })
    await render(1800)
    await render(2700)
    expect(calls).toEqual([
      'show 자세가 흐트러지고 있어요 collapse 0.3',
      'update collapse 0.6 → hidden',
      'update collapse 0.9 → hidden',
    ])
  })
})
