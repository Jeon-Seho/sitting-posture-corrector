import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { ApiError } from '../platform/api'
import { setServerAuth } from '../platform/serverAuth'
import type { CameraController } from '../../hooks/useCamera'
import type { LocalWorkspace } from '../storage/useLocalWorkspace'
import { DEFAULT_RULES } from '../../data/posture'
import { useSessionPersistence } from './useSessionPersistence'

const records = vi.hoisted(() => ({ fetchServerRecords: vi.fn(), settleUnconfirmed: vi.fn(), dropOldPendingResults: vi.fn() }))
vi.mock('../storage/serverRecords', () => records)
const pageErrors = vi.hoisted(() => ({ reportPageError: vi.fn(), clearPageError: vi.fn() }))
vi.mock('../connection/pageError', async (original) => ({ ...(await original<typeof import('../connection/pageError')>()), ...pageErrors }))

/** Background record checks (R1 every 15 s while not measuring) with a synthetic server only. */
describe('background record checks (12/07)', () => {
  let renderer: ReactTestRenderer | undefined
  let listeners: Record<string, () => void>
  let online: boolean
  const setError = vi.fn()
  const setRecords = vi.fn()

  function Probe() {
    useSessionPersistence({
      session: null,
      setSession: () => {},
      ended: { current: false },
      workspace: { rules: DEFAULT_RULES, setRecords } as unknown as LocalWorkspace,
      camera: {} as CameraController,
      go: () => {},
      setError,
    })
    return null
  }
  const flush = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve() })
  const after = async (ms: number) => { act(() => { vi.advanceTimersByTime(ms) }); await flush() }

  beforeEach(() => {
    vi.useFakeTimers()
    listeners = {}
    online = true
    setError.mockReset()
    setRecords.mockReset()
    records.fetchServerRecords.mockReset()
    pageErrors.reportPageError.mockReset()
    pageErrors.clearPageError.mockReset()
    vi.stubGlobal('navigator', { get onLine() { return online } })
    vi.stubGlobal('window', {
      addEventListener: vi.fn((name: string, listener: () => void) => { listeners[name] = listener }),
      removeEventListener: vi.fn(),
    })
    setServerAuth({ userId: '7', accessToken: async () => 'access' })
  })
  afterEach(() => {
    act(() => renderer?.unmount())
    renderer = undefined
    setServerAuth(null)
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('leaves a server failure to the records error state (no repeating card), and resets on success', async () => {
    records.fetchServerRecords.mockRejectedValue(new ApiError('server', '서버 기록을 확인하지 못했어요.', 503))
    act(() => { renderer = create(<Probe />) })
    await flush()
    await after(15000)
    await after(15000)
    expect(records.fetchServerRecords).toHaveBeenCalledTimes(3)
    expect(setError).not.toHaveBeenCalled()
    expect(pageErrors.reportPageError).toHaveBeenCalledTimes(3)

    records.fetchServerRecords.mockResolvedValueOnce([])
    await after(15000)
    expect(setRecords).toHaveBeenCalledWith([])
    expect(pageErrors.clearPageError).toHaveBeenCalledWith('records')
  })

  it('says an unreadable answer once per run of failures, and again after a success', async () => {
    records.fetchServerRecords.mockRejectedValue(new Error('서버 기록 응답을 확인하지 못했어요.'))
    act(() => { renderer = create(<Probe />) })
    await flush()
    await after(15000)
    expect(setError).toHaveBeenCalledTimes(1)
    records.fetchServerRecords.mockResolvedValueOnce([])
    await after(15000)
    await after(15000)
    expect(setError).toHaveBeenCalledTimes(2)
  })

  it('sends nothing while the device is offline and reads again when it comes back', async () => {
    records.fetchServerRecords.mockResolvedValue([])
    act(() => { renderer = create(<Probe />) })
    await flush()
    expect(records.fetchServerRecords).toHaveBeenCalledTimes(1)
    online = false
    await after(45000)
    expect(records.fetchServerRecords).toHaveBeenCalledTimes(1)
    online = true
    listeners.online()
    await flush()
    expect(records.fetchServerRecords).toHaveBeenCalledTimes(2)
  })
})
