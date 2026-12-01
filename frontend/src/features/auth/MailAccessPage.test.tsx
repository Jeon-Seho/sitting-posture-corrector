import type { ReactElement } from 'react'
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetSentMail, MailAccessPage } from './MailAccessPage'
import { LoginPage } from '../../pages/LoginPage'
import { MailApiError } from './mailApi'

const text = (node: ReactTestInstance): string => node.children.map(c => (typeof c === 'string' ? c : text(c))).join('')

describe('account email screens (codes only: email step, then code step)', () => {
  let renderer: ReactTestRenderer
  const api = { enabledFor: () => true, request: vi.fn(), confirmCode: vi.fn(), reset: vi.fn() }
  const input = (name: string) => renderer.root.findAll(node => node.type === 'input' && node.props.name === name)[0]
  const type = (name: string, value: string) => act(() => input(name).props.onChange({ target: { value } }))
  const page = () => renderer.root.findByType(LoginPage).props
  // Let the request settle and React run the effects it schedules (the countdown) before checking.
  const settle = () => act(async () => { await Promise.resolve() })
  const submit = async () => { await act(async () => { page().onSubmit() }); await settle() }
  // 코드 단계의 「코드 재전송」. 이메일 단계에서는 주 버튼이 「코드 받기」다.
  const sendButton = () => renderer.root.findByProps({ className: 'btn mail-send' })
  const send = async () => {
    const resend = renderer.root.findAllByProps({ className: 'btn mail-send' })[0]
    await act(async () => { if (resend) resend.props.onClick(); else page().onSubmit() })
    await settle()
  }
  const alert = () => renderer.root.findAllByProps({ role: 'alert' }).map(text).join('')
  const status = () => renderer.root.findAllByProps({ role: 'status' }).map(text).join(' ')
  const timer = () => text(renderer.root.findByProps({ role: 'timer' }))
  const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })
  const open = async (element: ReactElement) => { await act(async () => { renderer = create(element) }); await settle() }
  const reset = (email = '') => <MailAccessPage api={api} initialEmail={email} onBack={vi.fn()} />

  beforeEach(() => {
    vi.resetAllMocks()
    // Only the clock and the countdown are fake; React keeps its real timers.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    forgetSentMail()
    for (const fn of [api.request, api.confirmCode, api.reset]) fn.mockResolvedValue(undefined)
    vi.stubGlobal('window', {
      location: { hash: '', pathname: '/', search: '' }, history: { replaceState: vi.fn() },
      setInterval: (fn: () => void, ms: number) => setInterval(fn, ms), clearInterval: (id: number) => clearInterval(id),
    })
  })
  afterEach(() => { act(() => renderer?.unmount()); vi.unstubAllGlobals(); vi.useRealTimers() })

  it('goes email → code step → new password and folds the checked lines', async () => {
    await open(reset())
    expect(page().submitLabel).toBe('코드 받기')
    expect(input('mail-code')).toBeUndefined()
    type('email', 'A@Example.com')
    await send()
    expect(api.request).toHaveBeenCalledWith('reset', 'A@Example.com', expect.any(AbortSignal))
    // 코드 단계는 따로: 이메일 칸 대신 보낸 주소를 안내에 보이고, 6칸과 남은 시간, 아래에 재전송.
    expect(input('email')).toBeUndefined()
    expect(page().lead).toContain('a@example.com')
    expect(page().submitLabel).toBe('코드 확인')
    expect(status()).toContain('스팸함')
    expect(timer()).toBe('5:00')
    expect(sendButton().children.join('')).toBe('코드 재전송 60초')
    expect(input('mail-code').props.maxLength).toBeGreaterThanOrEqual('K7M - 4QX'.length)
    type('mail-code', 'k7m - 4qx')
    await submit()
    expect(api.confirmCode).toHaveBeenCalledWith('reset', { email: 'a@example.com', code: 'K7M4QX' }, expect.any(AbortSignal))
    // 확인된 이메일·코드 줄은 한 줄로 접히고, 같은 화면(같은 제목)에 새 비밀번호 칸이 열린다.
    expect(input('email')).toBeUndefined()
    expect(status()).toContain('a@example.com 확인됨')
    expect(page().title).toBe('비밀번호 찾기')
    type('new-password', 'synthetic-new-password')
    type('password-again', 'different-password')
    await submit()
    expect(alert()).toBe('새 비밀번호가 서로 달라요.')
    expect(api.reset).not.toHaveBeenCalled()
    type('password-again', 'synthetic-new-password')
    await submit()
    expect(api.reset).toHaveBeenCalledWith({ email: 'a@example.com', code: 'K7M4QX' }, 'synthetic-new-password', expect.any(AbortSignal))
    expect(renderer.root.findAllByType('input')).toHaveLength(0)
    expect(page().submitLabel).toBe('로그인으로 돌아가기')
  })

  it('shows the code one character per box and keeps only code characters', async () => {
    await open(reset('a@example.com'))
    await send()
    const boxes = () => renderer.root.findAllByProps({ 'aria-hidden': 'true' }).filter(n => String(n.props.className).startsWith('code-box')).map(text)
    expect(boxes()).toEqual(['', '', '', '', '', ''])
    type('mail-code', 'k7m - 4qx9')
    expect(input('mail-code').props.value).toBe('K7M4QX')
    expect(boxes()).toEqual(['K', '7', 'M', '4', 'Q', 'X'])
    // 메일처럼 3칸 · '-' · 3칸으로 보인다. '-'는 값에 들어가지 않는다.
    expect(text(renderer.root.findByProps({ className: 'code-boxes' }))).toBe('K7M-4QX')
    // 서버가 만들지 않는 0 O 1 I L은 칸에 들어가지 않는다.
    type('mail-code', 'o0i1l2')
    expect(boxes()).toEqual(['2', '', '', '', '', ''])
  })

  it('hands the new password to onPasswordChanged so the app can sign in at once', async () => {
    const onPasswordChanged = vi.fn()
    await open(<MailAccessPage api={api} initialEmail="A@example.com" onBack={vi.fn()} onPasswordChanged={onPasswordChanged} />)
    expect(page().title).toBe('비밀번호 찾기')
    expect(input('email').props.readOnly).toBe(false)
    await send()
    type('mail-code', 'K7M4QX')
    await submit()
    expect(page().submitLabel).toBe('저장하고 로그인')
    type('new-password', 'synthetic-new-password'); type('password-again', 'synthetic-new-password')
    await submit()
    expect(onPasswordChanged).toHaveBeenCalledWith('a@example.com', 'synthetic-new-password')
  })

  it('titles the signed-in change screen and keeps its email fixed', async () => {
    await open(<MailAccessPage api={api} initialEmail="a@example.com" signedIn onBack={vi.fn()} onPasswordChanged={vi.fn()} />)
    expect(page().title).toBe('비밀번호 변경')
    expect(input('email').props.readOnly).toBe(true)
  })

  it('goes back to the email field from the code step and sends to the new address', async () => {
    await open(reset('a@example.com'))
    await send()
    expect(input('mail-code')).toBeDefined()
    await act(async () => { renderer.root.findAllByType('button').find(b => text(b) === '이메일 다시 입력')!.props.onClick() })
    expect(input('mail-code')).toBeUndefined()
    type('email', 'b@example.com')
    await send()
    expect(api.request).toHaveBeenLastCalledWith('reset', 'b@example.com', expect.any(AbortSignal))
    expect(page().lead).toContain('b@example.com')
    expect(input('mail-code')).toBeDefined()
  })

  it('checks the email before asking for a code, and Enter in the email field sends', async () => {
    await open(reset())
    await send()
    expect(alert()).toBe('이메일을 입력해 주세요.')
    type('email', 'a@')
    await send()
    expect(alert()).toBe('이메일 주소 형식을 확인해 주세요.')
    expect(api.request).not.toHaveBeenCalled()
    type('email', 'a@example.com')
    const preventDefault = vi.fn()
    await act(async () => { input('email').props.onKeyDown({ key: 'Enter', preventDefault }) })
    await settle()
    expect(preventDefault).toHaveBeenCalled()
    expect(api.request).toHaveBeenCalledOnce()
  })

  it('does not spend a try on a malformed code, counts wrong codes and locks the code after 5', async () => {
    await open(reset('a@example.com'))
    await send()
    type('mail-code', 'K7M4Q')
    await submit()
    expect(alert()).toBe('메일의 6자리 코드를 확인해 주세요.')
    expect(api.confirmCode).not.toHaveBeenCalled()
    api.confirmCode.mockRejectedValue(new MailApiError('INVALID_CODE', '코드가 맞지 않거나 만료됐어요.'))
    type('mail-code', 'K7M4QX')
    await submit()
    expect(alert()).toBe('코드가 맞지 않거나 만료됐어요. 남은 횟수 4번')
    for (let i = 0; i < 4; i++) await submit()
    expect(api.confirmCode).toHaveBeenCalledTimes(5)
    expect(alert()).toBe('')
    expect(status()).toContain('이 코드는 더 쓸 수 없어요. 「코드 재전송」을 눌러 새 코드를 받아 주세요.')
    expect(input('mail-code').props.disabled).toBe(true)
    expect(page().submitDisabled).toBe(true)
    // 재전송은 마지막 요청에서 60초가 지나야 켜진다. 남은 초는 버튼에 보인다.
    expect(sendButton().props.disabled).toBe(true)
    await wait(60_000)
    expect(sendButton().children.join('')).toBe('코드 재전송')
    await send()
    expect(api.request).toHaveBeenCalledTimes(2)
    expect(status()).toContain('이전 코드는 더 쓸 수 없어요.')
    expect(input('mail-code').props.disabled).toBe(false)
  })

  it('stops the code after 5 minutes and turns resend back on', async () => {
    await open(reset('a@example.com'))
    await send()
    await wait(61_000)
    expect(timer()).toBe('3:59')
    await wait(4 * 60_000)
    expect(timer()).toBe('0:00')
    expect(status()).toContain('코드 유효 시간이 지났어요')
    expect(input('mail-code').props.disabled).toBe(true)
    expect(sendButton().props.disabled).toBe(false)
  })

  it('keeps the wait when the screen is opened again', async () => {
    await open(reset('a@example.com'))
    await send()
    await wait(10_000)
    act(() => renderer.unmount())
    await open(reset('a@example.com'))
    expect(sendButton().children.join('')).toBe('코드 재전송 50초')
    expect(timer()).toBe('4:50')
  })

  it('shows the server wait on 429 and opens no code line on a failed send', async () => {
    api.request.mockRejectedValueOnce(new MailApiError('RATE_LIMITED', '요청이 많아요. 버튼에 보이는 시간이 지나면 다시 요청할 수 있어요.', 90))
    await open(reset('a@example.com'))
    await send()
    expect(alert()).toContain('요청이 많아요')
    expect(page().submitLabel).toBe('90초 뒤 받기')
    expect(page().submitDisabled).toBe(true)
    await wait(30_000)
    expect(page().submitLabel).toBe('60초 뒤 받기')
    act(() => renderer.unmount())

    forgetSentMail()
    api.request.mockRejectedValueOnce(new MailApiError('MAIL_FAILED', '지금은 메일을 보낼 수 없어요. 잠시 후 다시 시도해 주세요.', 60))
    await open(reset('a@example.com'))
    await send()
    expect(alert()).toBe('지금은 메일을 보낼 수 없어요. 잠시 후 다시 시도해 주세요.')
    expect(input('mail-code')).toBeUndefined()
    expect(page().submitLabel).toBe('60초 뒤 받기')
  })

  it('explains short, too long and reused passwords without showing the byte limit', async () => {
    await open(reset('a@example.com'))
    await send()
    type('mail-code', 'K7M4QX')
    await submit()
    expect(JSON.stringify(renderer.toJSON())).not.toContain('바이트')
    type('new-password', 'short'); type('password-again', 'short')
    await submit()
    expect(alert()).toBe('새 비밀번호는 12자 이상으로 입력해 주세요.')
    type('new-password', '가'.repeat(25)); type('password-again', '가'.repeat(25))
    await submit()
    expect(alert()).toBe('새 비밀번호가 너무 길어요. 조금 줄여 주세요.')
    expect(api.reset).not.toHaveBeenCalled()
    api.reset.mockRejectedValueOnce(new MailApiError('PASSWORD_REUSED', '기존 비밀번호와 다른 새 비밀번호를 입력해 주세요.'))
    type('new-password', 'synthetic-old-password'); type('password-again', 'synthetic-old-password')
    await submit()
    expect(alert()).toBe('기존 비밀번호와 다른 새 비밀번호를 입력해 주세요.')
    expect(input('new-password')).toBeDefined()
  })

  it('goes back to the code line when the code ran out before saving', async () => {
    await open(reset('a@example.com'))
    await send()
    type('mail-code', 'K7M4QX')
    await submit()
    api.reset.mockRejectedValueOnce(new MailApiError('INVALID_CODE', '코드가 맞지 않거나 만료됐어요.'))
    type('new-password', 'synthetic-new-password'); type('password-again', 'synthetic-new-password')
    await submit()
    expect(alert()).toBe('코드를 다시 확인하지 못했어요. 재전송을 눌러 새 코드를 받아 주세요.')
    expect(input('new-password')).toBeUndefined()
    expect(input('mail-code').props.disabled).toBe(true)
  })

  it('sends a signup code and only continues registration after confirmation', async () => {
    const onVerified = vi.fn()
    await open(<MailAccessPage purpose="verify" initialEmail="synthetic@example.test" api={api} onVerified={onVerified} onBack={vi.fn()} />)
    expect(input('email').props.readOnly).toBe(true)
    await send()
    expect(api.request).toHaveBeenCalledWith('verify', 'synthetic@example.test', expect.any(AbortSignal))
    expect(timer()).toBe('5:00')
    // 가입 코드도 찾기 코드와 같은 대문자+숫자 6자리다. 모양이 아니면(옛 숫자 코드 포함) 보내지 않는다.
    expect(input('mail-code').props.inputMode).toBe('text')
    expect(input('mail-code').props.maxLength).toBeGreaterThanOrEqual('K7M - 4QX'.length)
    type('mail-code', '123456')
    await submit()
    expect(api.confirmCode).not.toHaveBeenCalled()
    expect(alert()).toBe('메일의 6자리 코드를 확인해 주세요.')
    type('mail-code', 'n6p-8ay')
    await submit()
    expect(api.confirmCode).toHaveBeenCalledWith('verify', { email: 'synthetic@example.test', code: 'N6P8AY' }, expect.any(AbortSignal))
    expect(onVerified).toHaveBeenCalledOnce()
  })

  it('stops the signup code at five minutes', async () => {
    await open(<MailAccessPage purpose="verify" initialEmail="synthetic@example.test" api={api} onBack={vi.fn()} />)
    await send()
    wait(300_000)
    expect(timer()).toBe('0:00')
    expect(input('mail-code').props.disabled).toBe(true)
    expect(api.confirmCode).not.toHaveBeenCalled()
  })
})
