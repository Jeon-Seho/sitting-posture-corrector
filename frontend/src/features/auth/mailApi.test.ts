import { describe, expect, it, vi } from 'vitest'
import { MAIL_RULES, EMAIL_CODE_ALPHABET, createMailApi, emailLooksValid, isOldMailLink, mailCode, newPasswordValid } from './mailApi'

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })

describe('account mail API (codes only, plan 0101)', () => {
  it('does not make a request or claim success before backend activation', async () => {
    const fetcher = vi.fn()
    await expect(createMailApi({ fetcher }).request('reset', 'a@example.com')).rejects.toMatchObject({ code: 'NOT_CONNECTED' })
    expect(fetcher).not.toHaveBeenCalled()
  })
  it('normalizes the email on the reset request (no CSRF since the token login)', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(null, { status: 202 }))
    await createMailApi({ enabled: true, fetcher }).request('reset', ' A@Example.com ')
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher.mock.calls[0]).toEqual(['/api/auth/password-reset/requests', expect.objectContaining({
      body: JSON.stringify({ email: 'a@example.com' }), credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
    })])
  })
  it.each([400, 410, 429, 500])('returns bounded error messages for HTTP %s', async status => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const fetcher = vi.fn().mockResolvedValueOnce(new Response('private server detail', { status }))
    await expect(createMailApi({ enabled: true, fetcher }).confirmCode('verify', { email: 'a@example.com', code: '123456' })).rejects.not.toThrow('private server detail')
  })
  it('sends the reset code with the email and never a link token', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    const api = createMailApi({ enabled: true, fetcher })
    await api.confirmCode('reset', { email: 'a@example.com', code: 'K7M4QX' })
    await api.reset({ email: 'a@example.com', code: 'K7M4QX' }, 'new-password')
    expect(fetcher.mock.calls[0][0]).toBe('/api/auth/password-reset/validate')
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ email: 'a@example.com', code: 'K7M4QX' })
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({ email: 'a@example.com', code: 'K7M4QX', new_password: 'new-password' })
  })
  it('sends the signup code in `token`, as the contract names it', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(null, { status: 204 }))
    await createMailApi({ enabled: true, fetcher }).confirmCode('verify', { email: 'a@example.com', code: '123456' })
    expect(fetcher.mock.calls[0][0]).toBe('/api/auth/email-verification/confirm')
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ token: '123456' })
  })
  it('answers a wrong, expired or used code with one message (the server does not say which)', async () => {
    const fetcher = vi.fn().mockResolvedValue(json(410, { code: 'RESET_TOKEN_INVALID' }))
    const api = createMailApi({ enabled: true, fetcher })
    await expect(api.confirmCode('reset', { email: 'a@example.com', code: 'K7M4QX' })).rejects.toMatchObject({ code: 'INVALID_CODE', message: '코드가 맞지 않거나 만료됐어요.' })
    await expect(api.confirmCode('verify', { email: 'a@example.com', code: '123456' })).rejects.toMatchObject({ code: 'INVALID_CODE', message: '인증 코드가 맞지 않거나 만료됐어요.' })
  })
  it('tells the kinds of 400 apart instead of calling them a wrong code', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const fetcher = vi.fn()
      .mockResolvedValueOnce(json(400, { code: 'INVALID_CONTRACT' }))
      .mockResolvedValueOnce(json(400, { error: { code: 'PASSWORD_REUSED' } }))
      .mockResolvedValueOnce(json(400, { code: 'INVALID_PASSWORD' }))
      .mockResolvedValueOnce(json(400, { code: 'INVALID_CONTRACT' }))
    const api = createMailApi({ enabled: true, fetcher })
    await expect(api.request('reset', 'a@example')).rejects.toMatchObject({ code: 'BAD_EMAIL', message: '이메일 주소 형식을 확인해 주세요.' })
    await expect(api.reset({ email: 'a@example.com', code: 'K7M4QX' }, 'synthetic-old-password')).rejects.toMatchObject({ code: 'PASSWORD_REUSED' })
    await expect(api.reset({ email: 'a@example.com', code: 'K7M4QX' }, 'short')).rejects.toMatchObject({ code: 'INVALID_PASSWORD' })
    await expect(api.confirmCode('reset', { email: 'a@example.com', code: 'K7M4QX' })).rejects.toMatchObject({ code: 'BAD_REQUEST', message: expect.stringContaining('처음부터') })
    expect(console.error).toHaveBeenCalledWith(expect.any(String), 'password-reset/validate', 'INVALID_CONTRACT')
  })
  it('keeps the request button off for Retry-After seconds on 429, else for the resend wait', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(json(429, { code: 'RATE_LIMITED' }, { 'Retry-After': '540' }))
      .mockResolvedValueOnce(json(429, { code: 'RATE_LIMITED' }))
    const api = createMailApi({ enabled: true, fetcher })
    await expect(api.request('reset', 'a@example.com')).rejects.toMatchObject({ code: 'RATE_LIMITED', retryAfter: 540 })
    await expect(api.request('reset', 'a@example.com')).rejects.toMatchObject({ code: 'RATE_LIMITED', retryAfter: MAIL_RULES.resendSeconds })
  })
  it('blocks the request on any 503 so nothing looks sent, and tells slow, down and offline apart', async () => {
    const mailFailed = vi.fn().mockResolvedValueOnce(json(503, { error: { code: 'MAIL_UNAVAILABLE' } }))
    await expect(createMailApi({ enabled: true, fetcher: mailFailed }).request('verify', 'a@example.com'))
      .rejects.toMatchObject({ code: 'MAIL_FAILED', retryAfter: MAIL_RULES.resendSeconds, message: '지금은 메일을 보낼 수 없어요. 잠시 후 다시 시도해 주세요.' })
    const proxyDown = vi.fn().mockResolvedValueOnce(json(503, { code: 'SERVICE_UNAVAILABLE' }))
    await expect(createMailApi({ enabled: true, fetcher: proxyDown }).request('reset', 'a@example.com')).rejects.toMatchObject({ code: 'MAIL_FAILED' })
    const saveDown = vi.fn().mockResolvedValueOnce(new Response(null, { status: 503 }))
    await expect(createMailApi({ enabled: true, fetcher: saveDown }).reset({ email: 'a@example.com', code: 'K7M4QX' }, 'new-password'))
      .rejects.toMatchObject({ code: 'UNAVAILABLE', message: expect.stringContaining('서버') })
    const slow = vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) =>
      init.signal!.addEventListener('abort', () => reject(init.signal!.reason))))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(createMailApi({ enabled: true, fetcher: slow as unknown as typeof fetch, timeoutMs: 20 }).request('verify', 'a@example.com'))
      .rejects.toMatchObject({ code: 'TIMEOUT', message: expect.stringContaining('서버 응답이 늦어요') })
    const offline = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await expect(createMailApi({ enabled: true, fetcher: offline }).request('verify', 'a@example.com'))
      .rejects.toMatchObject({ code: 'UNAVAILABLE', message: expect.stringContaining('네트워크') })
  })
  it('turns typed input into a code only when it can be one', () => {
    expect(mailCode('reset', 'k7m 4qx')).toBe('K7M4QX')
    // 서버가 만들지 않는 글자(0 O 1 I L), 길이가 다른 값, 옛 링크 토큰은 보내지 않는다.
    for (const bad of ['K7M4Q', 'K7M4QO', 'K7M4Q1', 'K7M4QL', '', 'Ab3_-xYz0123456789']) expect(mailCode('reset', bad)).toBeNull()
    expect([...EMAIL_CODE_ALPHABET].some(c => '0O1IL'.includes(c))).toBe(false)
    expect(mailCode('verify', ' 123456 ')).toBe('123456')
    expect(mailCode('verify', ' k7m-4qx ')).toBe('K7M4QX')
    for (const bad of ['12345', '12345a']) expect(mailCode('verify', bad)).toBeNull()
  })
  it('recognizes old mail links only to wipe them', () => {
    expect(isOldMailLink('#password-reset?token=example-token')).toBe(true)
    expect(isOldMailLink('#verify-email?token=example-token')).toBe(true)
    expect(isOldMailLink('#collection')).toBe(false)
    expect(isOldMailLink('')).toBe(false)
  })
  it('checks emails like the server before asking for a code', () => {
    expect(emailLooksValid(' a@example.com ')).toBe(true)
    for (const bad of ['', 'a@', '@example.com', 'a b@example.com', `${'x'.repeat(251)}@a.b`]) expect(emailLooksValid(bad)).toBe(false)
  })
  it('uses the server password length and UTF-8 byte limits for new passwords', () => {
    expect(newPasswordValid('x'.repeat(11))).toBe(false)
    expect(newPasswordValid('x'.repeat(12))).toBe(true)
    expect(newPasswordValid('가'.repeat(24))).toBe(true)
    expect(newPasswordValid('가'.repeat(25))).toBe(false)
  })
})
