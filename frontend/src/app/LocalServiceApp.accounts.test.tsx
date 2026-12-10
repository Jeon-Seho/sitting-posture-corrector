import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer'
import { AppSidebar } from './AppSidebar'
import { LocalServiceApp } from './LocalServiceApp'
import { LoginPage } from '../pages/LoginPage'
import { SetupPage } from '../pages/SetupPage'
import { KEYS } from '../lib/serviceStore'
import type { CameraController } from '../hooks/useCamera'
import { AccountError, type AccountClient, type AccountView } from '../features/auth/accountClient'
import { setServerAuth } from '../features/platform/serverAuth'
import { SettingsPage } from '../pages/SettingsPage'
import { DEFAULT_RULES } from '../data/posture'
import { accountMailApi } from '../features/auth/mailApi'
import { forgetSentMail } from '../features/auth/MailAccessPage'
import { AppErrorBoundary } from '../pages/ErrorPage'

vi.mock('../hooks/useWriterLock', () => ({ useWriterLock: () => ({ state: 'ready', retry: vi.fn() }) }))

const VIEW: AccountView = {
  user_id: '42',
  email: 'synthetic@example.invalid',
  profile: { name: '합성 서버', age: 31, occupation: null },
}

function camera(): CameraController {
  return {
    state: 'off',
    baseline: null,
    calibrationId: null,
    calibrationSummary: null,
    progress: null,
    quality: false,
    error: '',
    devices: [],
    deviceId: '',
    current: { current: null },
    lastFrame: { current: 0 },
    videoRef: { current: null },
    canvasRef: { current: null },
    streamRef: { current: null },
    metrics: { fps: 0, inferenceMs: 0, delegate: 'CPU' },
    visual: { mode: 'skeleton', enabled: true, reducedMotion: false, startedAt: 0 },
    stop: vi.fn(),
    connect: vi.fn(),
    calibrate: vi.fn(),
    cancelCalibration: vi.fn(),
    setOverlayEnabled: vi.fn(),
    setVisualMode: vi.fn(),
    reassemble: vi.fn(),
    setReducedMotion: vi.fn(),
    subscribe: () => () => {},
  } as unknown as CameraController
}

describe('sign-in with the account server (D-66, /auth)', () => {
  let data: Map<string, string>
  let renderer: ReactTestRenderer | undefined
  let accounts: { [K in keyof AccountClient]: ReturnType<typeof vi.fn> }
  const text = (node: ReactTestInstance | string): string =>
    typeof node === 'string' ? node : node.children.map(text).join('')
  const input = (name: string) => renderer!.root.find((node) => node.type === 'input' && node.props.name === name)
  const type = (name: string, value: string | number) =>
    act(() => input(name).props.onChange({ target: { value: String(value) } }))
  const submit = () => act(async () => renderer!.root.findByType(LoginPage).props.onSubmit())
  const click = (label: string) =>
    act(() => renderer!.root.findAllByType('button').find((b) => text(b) === label)!.props.onClick())
  const selectWebError = (kind: string) => act(() => renderer!.root.findByProps({ 'aria-label': '웹 오류 종류' }).props.onChange({ target: { value: kind } }))
  const press = (label: string) => act(() => renderer!.root.findByProps({ 'aria-label': label }).props.onClick())
  const mount = () =>
    act(async () => {
      renderer = create(<LocalServiceApp camera={camera()} accounts={accounts as unknown as AccountClient} />)
    })

  beforeEach(() => {
    data = new Map()
    vi.stubGlobal('localStorage', {
      getItem: vi.fn((key: string) => data.get(key) ?? null),
      setItem: vi.fn((key: string, value: string) => data.set(key, value)),
      removeItem: vi.fn((key: string) => data.delete(key)),
    })
    vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
    vi.stubGlobal('document', { hidden: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })
    accounts = {
      me: vi.fn(async () => null),
      register: vi.fn(async () => VIEW),
      login: vi.fn(async () => VIEW),
      logout: vi.fn(async () => undefined),
      userId: vi.fn(() => '42'),
    }
  })
  afterEach(() => {
    act(() => renderer?.unmount())
    renderer = undefined
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('opens nothing for an old reset link: the token leaves the address and the login cookie still signs in', async () => {
    const replaceState = vi.fn()
    vi.stubGlobal('window', { location: { hash: '#password-reset?token=synthetic-link', pathname: '/', search: '' }, history: { replaceState }, addEventListener: vi.fn(), removeEventListener: vi.fn() })
    accounts.me.mockResolvedValue(VIEW)
    const validate = vi.spyOn(accountMailApi, 'confirmCode')
    await mount()
    // Mail links are gone (plan 0101, 11/30): no reset screen, no server check of the old token.
    expect(replaceState).toHaveBeenCalledWith(null, '', '/')
    expect(validate).not.toHaveBeenCalled()
    expect(accounts.me).toHaveBeenCalled()
    expect(renderer!.root.findAll(node => node.type === 'input' && node.props.name === 'new-password')).toHaveLength(0)
  })

  it('wipes an old link that arrives while signed in without opening a reset screen', async () => {
    const listeners: Array<() => void> = []
    const location = { hash: '', pathname: '/', search: '' }
    const replaceState = vi.fn()
    vi.stubGlobal('window', {
      location, history: { replaceState },
      addEventListener: vi.fn((name: string, listener: () => void) => { if (name === 'hashchange') listeners.push(listener) }),
      removeEventListener: vi.fn((name: string, listener: () => void) => {
        const index = listeners.indexOf(listener)
        if (name === 'hashchange' && index >= 0) listeners.splice(index, 1)
      }),
    })
    await mount()
    type('email', VIEW.email)
    type('password', 'synthetic-password-12')
    await submit()
    expect(renderer!.root.findAllByType(LoginPage)).toHaveLength(0)
    location.hash = '#password-reset?token=synthetic-link-token-0123456789'
    act(() => [...listeners].forEach(listener => listener()))
    expect(replaceState).toHaveBeenCalledWith(null, '', '/')
    expect(renderer!.root.findAllByType(LoginPage)).toHaveLength(0)
    expect(text(renderer!.root)).not.toContain('재설정 링크')
  })

  it('checks the typed credentials on the server and keeps a profile copy on this device', async () => {
    await mount()
    type('email', VIEW.email)
    type('password', 'synthetic-password-12')
    await submit()
    expect(text(renderer!.root)).not.toContain('개발자 도구')
    click('설정')
    expect(text(renderer!.root)).not.toContain('발표용 예시 기록 표시')
    expect(accounts.login).toHaveBeenCalledWith(VIEW.email, 'synthetic-password-12')
    expect(renderer!.root.findAllByType(LoginPage)).toHaveLength(0)
    expect(JSON.parse(data.get(KEYS.profile)!)).toEqual({ name: '합성 서버', age: 31 })
    expect([...data.values()].some((value) => value.includes('synthetic-password-12'))).toBe(false)
  })
  it('signs in with the new password right after a reset, and falls back to login if that fails', async () => {
    forgetSentMail()
    vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn(), setInterval: vi.fn(), clearInterval: vi.fn() })
    vi.spyOn(accountMailApi, 'enabledFor').mockReturnValue(true)
    vi.spyOn(accountMailApi, 'request').mockResolvedValue(undefined)
    vi.spyOn(accountMailApi, 'confirmCode').mockResolvedValue(undefined)
    const reset = vi.spyOn(accountMailApi, 'reset').mockResolvedValue(undefined)
    const sendCode = () => act(async () => renderer!.root.findByProps({ className: 'btn mail-send' }).props.onClick())
    const resetPassword = async () => {
      click('비밀번호 찾기')
      type('email', VIEW.email)
      await sendCode()
      type('mail-code', 'k7m-4qx')
      await submit()
      type('new-password', 'synthetic-new-password')
      type('password-again', 'synthetic-new-password')
      expect(renderer!.root.findByType(LoginPage).props.submitLabel).toBe('저장하고 로그인')
      await submit()
    }
    await mount()
    await resetPassword()
    expect(reset).toHaveBeenCalledWith({ email: VIEW.email, code: 'K7M4QX' }, 'synthetic-new-password', expect.any(AbortSignal))
    expect(accounts.login).toHaveBeenCalledWith(VIEW.email, 'synthetic-new-password')
    expect(renderer!.root.findAllByType(LoginPage)).toHaveLength(0)
    expect(text(renderer!.root)).toContain('비밀번호를 바꾸고 로그인했어요.')
    act(() => renderer!.unmount())

    forgetSentMail()
    accounts.login.mockRejectedValueOnce(new AccountError('로그인하지 못했어요.', 503, null))
    await mount()
    await resetPassword()
    const login = renderer!.root.findByType(LoginPage)
    expect(login.props.title).toBe('로그인')
    expect(input('email').props.value).toBe(VIEW.email)
    expect(text(renderer!.root)).toContain('비밀번호를 바꿨어요. 새 비밀번호로 로그인해 주세요.')
  })
  it('does not open a direct collection address for an ordinary server account', async () => {
    vi.stubGlobal('window', { location: { hash: '#collection' }, addEventListener: vi.fn(), removeEventListener: vi.fn() })
    await mount()
    expect(text(renderer!.root)).not.toContain('1. 찍을 자세 선택')
    type('email', VIEW.email)
    type('password', 'synthetic-password-12')
    await submit()
    expect(renderer!.root.findAllByType(SetupPage)).toHaveLength(1)
    expect(text(renderer!.root)).not.toContain('1. 찍을 자세 선택')
    expect(text(renderer!.root)).not.toContain('개발자 도구')
  })
  it('accepts admin/1234 without server login or changing stored profile', async () => {
    await mount()
    type('email', 'admin')
    type('password', '1234')
    await submit()
    expect(accounts.login).not.toHaveBeenCalled()
    expect(renderer!.root.findAllByType(LoginPage)).toHaveLength(0)
    expect(text(renderer!.root)).toContain('개발자 계정')
    expect(data.has(KEYS.profile)).toBe(false)
    const tabs = renderer!.root.findAllByProps({ className: 'nav-item' }).map(text)
    expect(tabs.slice(-3)).toEqual(['설정', '개발자 도구', '자세 수집'])
    click('개발자 도구')
    expect(text(renderer!.root)).toContain('그래픽 가속 안내')
    expect(text(renderer!.root)).toContain('카메라 오류 안내')
    expect(renderer!.root.findAllByType('button').find(n => n.props['aria-label'] === '발표용 예시 기록 표시')?.props['aria-pressed']).toBe(false)
  })
  it('rejects a wrong developer password without sending it to the server', async () => {
    await mount()
    type('email', 'admin')
    type('password', 'wrong')
    await submit()
    expect(accounts.login).not.toHaveBeenCalled()
    expect(renderer!.root.findAllByType(LoginPage)).toHaveLength(1)
  })
  it('opens the real /dev observation route from the developer sidebar', async () => {
    const assign = vi.fn()
    vi.stubGlobal('window', { location: { assign }, addEventListener: vi.fn(), removeEventListener: vi.fn() })
    await mount()
    expect(renderer!.root.findAllByType('button').some(button => text(button) === '자세 수집')).toBe(false)
    type('email', 'admin'); type('password', '1234'); await submit()
    click('자세 수집')
    expect(assign).toHaveBeenCalledWith('/dev')
    expect(accounts.login).not.toHaveBeenCalled()
  })
  it('opens the selected developer error page without a server request', async () => {
    const assign = vi.fn()
    vi.stubGlobal('window', { location: { assign }, addEventListener: vi.fn(), removeEventListener: vi.fn() })
    await mount()
    type('email', 'admin'); type('password', '1234'); await submit()
    click('개발자 도구')
    selectWebError('offline')
    press('실제 오류 페이지로 이동')
    expect(assign).toHaveBeenCalledWith('/error/offline')
    expect(accounts.login).not.toHaveBeenCalled()
  })
  it('activates the real rendering error boundary from the developer test button', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await act(async () => { renderer = create(<AppErrorBoundary><LocalServiceApp camera={camera()} accounts={accounts as unknown as AccountClient} /></AppErrorBoundary>) })
    type('email', 'admin'); type('password', '1234'); await submit()
    click('개발자 도구')
    selectWebError('app')
    press('앱 오류 실제 재현')
    expect(text(renderer!.root)).toContain('화면을 불러오지 못했어요')
    expect(text(renderer!.root)).toContain('새로 고침')
  })
  it('ignores a late account restoration after developer entry', async () => {
    let restore!: (view: AccountView) => void
    accounts.me.mockImplementation(() => new Promise(resolve => { restore = resolve }))
    await mount()
    type('email', 'admin')
    type('password', '1234')
    await submit()
    await act(async () => restore(VIEW))
    expect(text(renderer!.root)).toContain('개발자 계정')
    expect(data.has(KEYS.profile)).toBe(false)
    const tabs = renderer!.root.findAllByProps({ className: 'nav-item' }).map(text)
    expect(tabs.slice(-3)).toEqual(['설정', '개발자 도구', '자세 수집'])
    click('개발자 도구')
    expect(text(renderer!.root)).toContain('그래픽 가속 안내')
    expect(text(renderer!.root)).toContain('카메라 오류 안내')
    expect(renderer!.root.findAllByType('button').find(n => n.props['aria-label'] === '발표용 예시 기록 표시')?.props['aria-pressed']).toBe(false)
  })

  it('stays on the sign-in screen with the server reason when login fails', async () => {
    accounts.login.mockRejectedValueOnce(new AccountError('x', 403, 'ACCOUNT_CLOSED'))
    await mount()
    type('email', VIEW.email)
    type('password', 'synthetic-password-12')
    await submit()
    expect(renderer!.root.findAllByType(LoginPage)).toHaveLength(1)
    expect(text(renderer!.root)).toContain('탈퇴한 계정입니다')
  })

  it('signs in again from the login cookie without typing (A4)', async () => {
    accounts.me.mockResolvedValueOnce(VIEW)
    await mount()
    expect(renderer!.root.findAllByType(LoginPage)).toHaveLength(0)
  })

  it('signs up on the server with 12+ character passwords and the agreed consents, then enters the app without a posture step (ADR 0055)', async () => {
    await mount()
    click('회원가입')
    click('전체 동의')
    await submit()
    expect(input('age').props.value).toBe('')
    type('email', VIEW.email)
    type('password', 'short-pw')
    type('name', '합성 서버')
    type('age', 31)
    type('occupation', '합성 직업')
    await submit()
    expect(accounts.register).not.toHaveBeenCalled()
    expect(text(renderer!.root)).toContain('12자 이상')
    type('password', 'synthetic-password-12')
    await submit()
    expect(accounts.register).toHaveBeenCalledOnce()
    const body = accounts.register.mock.calls[0][0]
    expect(body.profile).toEqual({ name: '합성 서버', age: 31, occupation: '합성 직업' })
    expect(body.consents.map((c: { type: string }) => c.type)).toContain('OPTIONAL_PROFILE')
    // Two steps (ADR 0055): signed in on 측정하기, which registers the posture when measuring starts.
    expect(renderer!.root.findAllByType(SetupPage)).toHaveLength(1)
    expect(text(renderer!.root)).not.toContain('자세 등록 (선택)')
  })

  it('submits the completed signup as soon as the email code is confirmed', async () => {
    forgetSentMail()
    vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn(), setInterval: vi.fn(), clearInterval: vi.fn() })
    vi.spyOn(accountMailApi, 'enabledFor').mockReturnValue(true)
    vi.spyOn(accountMailApi, 'request').mockResolvedValue(undefined)
    const confirmation = vi.spyOn(accountMailApi, 'confirmCode').mockResolvedValue(undefined)
    data.set(KEYS.profile, JSON.stringify({ name: '기존 프로필', age: 31 }))
    await mount()
    click('회원가입')
    click('전체 동의')
    await submit()
    expect(input('age').props.value).toBe('')
    type('email', VIEW.email)
    type('password', 'synthetic-password-12')
    type('name', '합성 서버')
    type('age', 24)
    type('occupation', '합성 직업')
    // 인증 전에는 주 버튼이 곧 「이메일 인증하기」이고, 따로 있던 보조 버튼은 없다.
    expect(renderer!.root.findByType(LoginPage).props.submitLabel).toBe('이메일 인증하기')
    expect(renderer!.root.findAllByType('button').filter((b) => b.props.type === 'button' && text(b).includes('이메일 인증'))).toHaveLength(0)
    await submit()
    expect(accounts.register).not.toHaveBeenCalled()
    await click('코드 받기')
    type('mail-code', 'n6p-8ay')
    await submit()
    expect(confirmation).toHaveBeenCalledWith('verify', { email: VIEW.email, code: 'N6P8AY' }, expect.any(AbortSignal))
    expect(accounts.register).toHaveBeenCalledOnce()
    expect(accounts.register.mock.calls[0][0].profile.age).toBe(24)
    expect(renderer!.root.findAllByType(SetupPage)).toHaveLength(1)
  })

  it('asks the server day again on opening 기록·달력, at most once a minute (ADR 0029)', async () => {
    accounts.me.mockResolvedValueOnce(VIEW)
    accounts.refreshServerTime = vi.fn(async () => undefined)
    await mount()
    const openTab = (tab: string) =>
      act(() => renderer!.root.findByType(AppSidebar).props.go(tab))
    openTab('records')
    expect(accounts.refreshServerTime).toHaveBeenCalledOnce()
    openTab('calendar')
    expect(accounts.refreshServerTime).toHaveBeenCalledOnce()
  })

  it('ends the server login on logout', async () => {
    accounts.me.mockResolvedValueOnce(VIEW)
    await mount()
    await act(async () => {
      renderer!.root.findAll((node) => typeof node.props.logout === 'function')[0].props.logout()
    })
    expect(accounts.logout).toHaveBeenCalledOnce()
    expect(renderer!.root.findAllByType(LoginPage)).toHaveLength(1)
  })

  it('shows the error page only when a screen cannot load, never for a wrong password or a failed save', async () => {
    const workspace = { schema_version: '2.0', profile: VIEW.profile, rules: DEFAULT_RULES, preferences: { alerts_on: true }, consents: { optional_profile: true }, records: [] }
    let down = true
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') return new Response(JSON.stringify({ code: 'INTERNAL' }), { status: 500 })
      if (down) return new Response(JSON.stringify({ code: 'INTERNAL' }), { status: 500 })
      return new Response(JSON.stringify(url.includes('/records') ? { today: '2026-11-10', records: [] } : workspace), { status: 200 })
    })
    vi.stubGlobal('fetch', fetch)
    accounts.login.mockRejectedValueOnce(new AccountError('x', 401, 'INVALID_CREDENTIALS'))
    accounts.login.mockImplementation(async () => {
      setServerAuth({ userId: '42', accessToken: async () => 'synthetic-token' })
      return VIEW
    })
    try {
      await mount()
      type('email', VIEW.email)
      type('password', 'synthetic-password-12')
      await submit()
      expect(renderer!.root.findAllByType(LoginPage)).toHaveLength(1)
      expect(text(renderer!.root)).not.toContain('잠시 서버에 문제가 생겼어요')

      type('password', 'synthetic-password-12')
      await submit()
      await act(async () => {})
      // 측정하기 needs W1: the page replaces only the content, the menu stays.
      expect(text(renderer!.root)).toContain('잠시 서버에 문제가 생겼어요')
      expect(text(renderer!.root)).toContain('오류 500')
      expect(renderer!.root.findAllByType(SetupPage)).toHaveLength(0)
      expect(renderer!.root.findAllByType(AppSidebar)).toHaveLength(1)

      down = false
      await act(async () => renderer!.root.findAllByType('button').find(b => text(b) === '다시 시도')!.props.onClick())
      await act(async () => {})
      expect(text(renderer!.root)).not.toContain('잠시 서버에 문제가 생겼어요')
      expect(renderer!.root.findAllByType(SetupPage)).toHaveLength(1)

      click('설정')
      await act(async () => {})
      await act(async () => renderer!.root.findByType(SettingsPage).props.onRules({ ...DEFAULT_RULES, holdSeconds: 10 }))
      await act(async () => {})
      expect(renderer!.root.findAllByType(SettingsPage)).toHaveLength(1)
      expect(text(renderer!.root)).not.toContain('잠시 서버에 문제가 생겼어요')
    } finally {
      setServerAuth(null)
    }
  })

  it('keeps the posture rules on the server: W1 after sign-in, W2 on change, none on this device', async () => {
    const serverRules = { holdSeconds: 5, recoverSeconds: 3, realertSeconds: 120, threshold: 0.6 }
    const workspace = (rules: typeof serverRules) => ({
      schema_version: '2.0', profile: VIEW.profile, rules, preferences: { alerts_on: true },
      consents: { optional_profile: true }, records: [],
    })
    let stored = serverRules
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') stored = JSON.parse(String(init.body)).rules
      return new Response(JSON.stringify(workspace(stored)), { status: 200 })
    })
    vi.stubGlobal('fetch', fetch)
    accounts.login.mockImplementation(async () => {
      setServerAuth({ userId: '42', accessToken: async () => 'synthetic-token' })
      return VIEW
    })
    try {
      await mount()
      type('email', VIEW.email)
      type('password', 'synthetic-password-12')
      await submit()
      await act(async () => {})
      click('설정')
      await act(async () => {})
      expect(renderer!.root.findByType(SettingsPage).props.rules).toEqual(serverRules)
      const next = { ...DEFAULT_RULES, holdSeconds: 10 }
      await act(async () => renderer!.root.findByType(SettingsPage).props.onRules(next))
      await act(async () => {})
      expect(stored).toEqual(next)
      expect(renderer!.root.findByType(SettingsPage).props.rules).toEqual(next)
      expect(data.has(KEYS.settings)).toBe(false)
    } finally {
      setServerAuth(null)
    }
  })

  it('reads W1 on 「측정 시작」, not on each visit to 측정하기, and saves a slider drag once (11/16 test)', async () => {
    const workspace = { schema_version: '2.0', profile: VIEW.profile, rules: DEFAULT_RULES, preferences: { alerts_on: true }, consents: { optional_profile: true }, records: [] }
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') return new Response(JSON.stringify({ ...workspace, rules: JSON.parse(String(init.body)).rules }), { status: 200 })
      return new Response(JSON.stringify(url.includes('/records') ? { today: '2026-11-10', records: [] } : workspace), { status: 200 })
    })
    vi.stubGlobal('fetch', fetch)
    accounts.login.mockImplementation(async () => {
      setServerAuth({ userId: '42', accessToken: async () => 'synthetic-token' })
      return VIEW
    })
    const workspaceCalls = (method: string) =>
      fetch.mock.calls.filter(([url, init]) => String(url).includes('/workspace') && (init?.method ?? 'GET') === method).length
    try {
      await mount()
      type('email', VIEW.email)
      type('password', 'synthetic-password-12')
      await submit()
      await act(async () => {})
      const afterSignIn = workspaceCalls('GET')
      for (const page of ['기록', '측정하기', '기록', '측정하기']) {
        click(page)
        await act(async () => {})
      }
      expect(workspaceCalls('GET')).toBe(afterSignIn)

      click('설정')
      click('알림')
      await act(async () => {})
      const slider = () => renderer!.root.find((node) => node.type === 'input' && node.props['aria-label'] === '재알림 간격')
      for (const value of [55, 45, 35, 25, 20]) act(() => slider().props.onChange({ target: { value: String(value) } }))
      expect(workspaceCalls('PUT')).toBe(0)
      expect(slider().props.value).toBe(20)
      await act(async () => slider().props.onPointerUp())
      await act(async () => {})
      expect(workspaceCalls('PUT')).toBe(1)
      expect(renderer!.root.findByType(SettingsPage).props.rules.realertSeconds).toBe(20)

      // The simple 「알리기까지 기다리는 시간」 moves the recovery time with it.
      await act(async () => renderer!.root.findAllByType('button').find((b) => text(b) === '5초')!.props.onClick())
      await act(async () => {})
      expect(renderer!.root.findByType(SettingsPage).props.rules).toMatchObject({ holdSeconds: 5, recoverSeconds: 5 })
    } finally {
      setServerAuth(null)
    }
  })
})
