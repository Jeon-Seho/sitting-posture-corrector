import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MailAccessPage } from './MailAccessPage'
import { LoginPage } from '../../pages/LoginPage'
import { MailApiError } from './mailApi'

describe('account email screens', () => {
  let renderer: ReactTestRenderer
  const api = { enabledFor: () => true, request: vi.fn(), validate: vi.fn(), verify: vi.fn(), reset: vi.fn() }
  const type = (name: string, value: string) => act(() => renderer.root.find(node => node.type === 'input' && node.props.name === name).props.onChange({ target: { value } }))
  const submit = () => act(async () => { renderer.root.findByType(LoginPage).props.onSubmit() })
  beforeEach(() => {
    vi.resetAllMocks()
    for (const fn of [api.request, api.validate, api.verify, api.reset]) fn.mockResolvedValue(undefined)
    vi.stubGlobal('window', { location: { hash: '', pathname: '/', search: '' }, history: { replaceState: vi.fn() }, setTimeout, clearTimeout })
  })
  afterEach(() => { act(() => renderer?.unmount()); vi.unstubAllGlobals() })

  it('checks an email link before showing passwords and rejects mismatched confirmation', async () => {
    window.location.hash = '#password-reset?token=synthetic-secret'
    await act(async () => { renderer = create(<MailAccessPage api={api} onBack={vi.fn()} />) })
    expect(api.validate).toHaveBeenCalledWith({ token: 'synthetic-secret' }, expect.any(AbortSignal))
    expect(window.history.replaceState).toHaveBeenCalledWith(null, '', '/')
    expect(renderer.root.findByType(LoginPage).props.title).toBe('비밀번호 재설정')
    type('new-password', 'synthetic-new-password')
    type('password-again', 'different-password')
    await submit()
    expect(api.reset).not.toHaveBeenCalled()
    type('password-again', 'synthetic-new-password')
    await submit()
    expect(api.reset).toHaveBeenCalledWith({ token: 'synthetic-secret' }, 'synthetic-new-password', expect.any(AbortSignal))
    expect(renderer.root.findAllByType('input')).toHaveLength(0)
  })

  it('keeps expired links out of the password screen', async () => {
    window.location.hash = '#password-reset?token=expired'
    api.validate.mockRejectedValueOnce(new MailApiError('INVALID_TOKEN', '만료된 링크예요.'))
    await act(async () => { renderer = create(<MailAccessPage api={api} onBack={vi.fn()} />) })
    expect(renderer.root.findAllByProps({ name: 'new-password' })).toHaveLength(0)
    expect(renderer.root.findByProps({ role: 'alert' }).children.join('')).toContain('만료')
  })

  it('offers the desktop app only for a checked reset link in a browser', async () => {
    const token = 'Ab3_-xYz0123456789abcdefghijklmnopqrstuvwxy'
    const appLinks = () => renderer.root.findAll(node => node.type === 'a' && String(node.props.href).startsWith('posegood://'))
    window.location.hash = `#password-reset?token=${token}`
    await act(async () => { renderer = create(<MailAccessPage api={api} onBack={vi.fn()} offerDesktopApp={() => true} />) })
    expect(appLinks().map(node => node.props.href)).toEqual([`posegood://password-reset?token=${token}`])
    act(() => appLinks()[0].props.onClick())
    expect(renderer.root.findByProps({ role: 'status' }).children.join('')).toContain('앱이 열리지 않으면 이 화면에서 계속')
    act(() => renderer.unmount())

    // Inside the app (or not Windows) and for expired links there is nothing to hand over.
    window.location.hash = `#password-reset?token=${token}`
    await act(async () => { renderer = create(<MailAccessPage api={api} onBack={vi.fn()} offerDesktopApp={() => false} />) })
    expect(appLinks()).toHaveLength(0)
    act(() => renderer.unmount())
    window.location.hash = `#password-reset?token=${token}`
    api.validate.mockRejectedValueOnce(new MailApiError('INVALID_TOKEN', '만료된 링크예요.'))
    await act(async () => { renderer = create(<MailAccessPage api={api} onBack={vi.fn()} offerDesktopApp={() => true} />) })
    expect(appLinks()).toHaveLength(0)
  })

  it('accepts the 6-character mail code with the email, however it is typed', async () => {
    const button = (text: string) => renderer.root.findAllByType('button').find(b => b.children.join('') === text)!
    await act(async () => { renderer = create(<MailAccessPage api={api} onBack={vi.fn()} />) })
    act(() => button('이미 받은 6자리 코드 입력').props.onClick())
    // 이메일을 모르고 왔으니 코드 칸 위에 이메일 칸이 함께 보인다.
    expect(renderer.root.findAll(node => node.type === 'input' && node.props.name === 'email')).toHaveLength(1)
    type('mail-token', 'k7m-4qx')
    await submit()
    expect(api.validate).not.toHaveBeenCalled()
    expect(renderer.root.findByProps({ role: 'alert' }).children.join('')).toContain('이메일을 입력')
    type('email', ' Synthetic@Example.TEST ')
    type('mail-token', 'k7m - 4qx')
    await submit()
    expect(api.validate).toHaveBeenCalledWith({ email: 'synthetic@example.test', code: 'K7M4QX' }, expect.any(AbortSignal))
    type('new-password', 'synthetic-new-password')
    type('password-again', 'synthetic-new-password')
    await submit()
    expect(api.reset).toHaveBeenCalledWith({ email: 'synthetic@example.test', code: 'K7M4QX' }, 'synthetic-new-password', expect.any(AbortSignal))
  })

  it('uses the requested email, keeps old long codes working and does not spend a try on a malformed code', async () => {
    await act(async () => { renderer = create(<MailAccessPage initialEmail="synthetic@example.test" api={api} onBack={vi.fn()} />) })
    await submit()
    expect(renderer.root.findByProps({ role: 'status' }).children.join('')).toContain('6자리 코드')
    expect(renderer.root.findAll(node => node.type === 'input' && node.props.name === 'email')).toHaveLength(0)
    for (const bad of ['K7M4Q', 'K7M4QO', '12345678']) {
      type('mail-token', bad)
      await submit()
      expect(renderer.root.findByProps({ role: 'alert' }).children.join('')).toBe('메일의 6자리 코드를 입력해 주세요.')
    }
    expect(api.validate).not.toHaveBeenCalled()
    // 바뀌기 전 메일의 긴 코드는 대소문자를 그대로 링크 토큰으로 보낸다.
    type('mail-token', ' Ab3_-xYz0123456789abcdefghijklmnopqrstuvwxy ')
    await submit()
    expect(api.validate).toHaveBeenCalledWith({ token: 'Ab3_-xYz0123456789abcdefghijklmnopqrstuvwxy' }, expect.any(AbortSignal))
  })

  it('explains short, too long and reused passwords without showing the byte limit', async () => {
    const alert = () => renderer.root.findByProps({ role: 'alert' }).children.join('')
    window.location.hash = '#password-reset?token=synthetic-secret'
    await act(async () => { renderer = create(<MailAccessPage api={api} onBack={vi.fn()} />) })
    expect(JSON.stringify(renderer.toJSON())).not.toContain('바이트')
    type('new-password', 'short'); type('password-again', 'short')
    await submit()
    expect(alert()).toBe('새 비밀번호는 12자 이상으로 입력해 주세요.')
    type('new-password', '가'.repeat(25)); type('password-again', '가'.repeat(25))
    await submit()
    expect(alert()).toBe('새 비밀번호가 너무 길어요. 조금 줄여 주세요.')
    expect(api.reset).not.toHaveBeenCalled()
    // 기존 비밀번호와 같은지는 서버만 안다(PASSWORD_REUSED). 화면은 그 자리에서 다시 입력하게 한다.
    api.reset.mockRejectedValueOnce(new MailApiError('PASSWORD_REUSED', '기존 비밀번호와 다른 새 비밀번호를 입력해 주세요.'))
    type('new-password', 'synthetic-old-password'); type('password-again', 'synthetic-old-password')
    await submit()
    expect(alert()).toBe('기존 비밀번호와 다른 새 비밀번호를 입력해 주세요.')
    expect(renderer.root.findAllByProps({ name: 'new-password' }).length).toBeGreaterThan(0)
  })

  it('sends a signup code and only continues registration after confirmation', async () => {
    const onVerified = vi.fn()
    await act(async () => { renderer = create(<MailAccessPage purpose="verify" initialEmail="synthetic@example.test" api={api} onVerified={onVerified} onBack={vi.fn()} />) })
    await submit()
    expect(api.request).toHaveBeenCalledWith('verify', 'synthetic@example.test', expect.any(AbortSignal))
    expect(onVerified).not.toHaveBeenCalled()
    type('mail-token', '123456')
    await submit()
    expect(api.verify).toHaveBeenCalledWith('123456', expect.any(AbortSignal))
    await submit()
    expect(onVerified).toHaveBeenCalledOnce()
  })

  it('points to the spam folder after sending and counts down 60 seconds after a failed send', async () => {
    const label = () => renderer.root.findByType(LoginPage).props.submitLabel
    await act(async () => { renderer = create(<MailAccessPage purpose="verify" initialEmail="synthetic@example.test" api={api} onBack={vi.fn()} />) })
    api.request.mockRejectedValueOnce(new MailApiError('MAIL_FAILED', '메일을 보내지 못했어요. 1분 뒤 다시 요청해 주세요.'))
    await submit()
    expect(renderer.root.findByProps({ role: 'alert' }).children.join('')).toContain('1분 뒤')
    expect(label()).toBe('60초 후 다시 요청')
    expect(renderer.root.findByType(LoginPage).props.submitDisabled).toBe(true)
    act(() => renderer.unmount())

    await act(async () => { renderer = create(<MailAccessPage purpose="verify" initialEmail="synthetic@example.test" api={api} onBack={vi.fn()} />) })
    await submit()
    expect(renderer.root.findByProps({ role: 'status' }).children.join('')).toContain('스팸함')
    const again = renderer.root.findAllByType('button').find(b => String(b.children.join('')).startsWith('메일 다시 요청하기'))!
    expect(again.children.join('')).toBe('메일 다시 요청하기 (60초 후)')
  })
})
