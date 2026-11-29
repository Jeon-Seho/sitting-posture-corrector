import { describe, expect, it, vi } from 'vitest'
import { RESET_CODE_ALPHABET, createMailApi, mailRoute, newPasswordValid, normalizeResetCode, resetProof } from './mailApi'

describe('future mail API connection', () => {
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
    const fetcher = vi.fn().mockResolvedValueOnce(new Response('private server detail', { status }))
    await expect(createMailApi({ enabled: true, fetcher }).verify('synthetic-token')).rejects.not.toThrow('private server detail')
  })
  it('reports an unavailable server once', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 503 }))
    await expect(createMailApi({ enabled: true, fetcher }).reset({ token: 'token' }, 'new-password')).rejects.toMatchObject({ code: 'UNAVAILABLE' })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('tells a failed send apart from a slow or stopped server', async () => {
    const json = (status: number, code: string) => new Response(JSON.stringify({ error: { code } }), { status, headers: { 'Content-Type': 'application/json' } })
    const mailFailed = vi.fn().mockResolvedValueOnce(json(503, 'MAIL_UNAVAILABLE'))
    await expect(createMailApi({ enabled: true, fetcher: mailFailed }).request('verify', 'a@example.com'))
      .rejects.toMatchObject({ code: 'MAIL_FAILED', message: expect.stringContaining('1분 뒤') })
    const serverDown = vi.fn().mockResolvedValueOnce(json(503, 'SERVICE_UNAVAILABLE'))
    await expect(createMailApi({ enabled: true, fetcher: serverDown }).request('verify', 'a@example.com'))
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
  it('sends the proposed reset body without placing the bearer token in a URL', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(null, { status: 204 }))
    await createMailApi({ enabled: true, fetcher }).reset({ token: 'synthetic-secret' }, 'new-password')
    expect(fetcher.mock.calls[0][0]).not.toContain('synthetic-secret')
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ token: 'synthetic-secret', new_password: 'new-password' })
  })
  it('explains password reuse separately and validates links before a reset', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 'PASSWORD_REUSED' }), { status: 400 }))
    const api = createMailApi({ enabled: true, fetcher })
    await api.validate({ token: 'synthetic-token' })
    expect(fetcher.mock.calls[0][0]).toBe('/api/auth/password-reset/validate')
    await expect(api.reset({ token: 'synthetic-token' }, 'synthetic-old-password')).rejects.toMatchObject({ code: 'PASSWORD_REUSED' })
  })
  it('sends a typed reset code as {email, code} and explains the 5-try limit when it is wrong', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 'RESET_TOKEN_INVALID' }), { status: 410 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 'RESET_TOKEN_INVALID' }), { status: 410 }))
    const api = createMailApi({ enabled: true, fetcher })
    await api.reset({ email: 'a@example.com', code: 'K7M4QX' }, 'new-password')
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ email: 'a@example.com', code: 'K7M4QX', new_password: 'new-password' })
    await expect(api.validate({ email: 'a@example.com', code: 'K7M4QX' })).rejects.toMatchObject({ message: expect.stringContaining('5번 틀리면') })
    await expect(api.validate({ token: 'synthetic-token' })).rejects.toMatchObject({ message: expect.stringContaining('링크가 만료') })
  })
  it('turns typed input into the reset body the server expects', () => {
    expect(normalizeResetCode(' k7m-4qx ')).toBe('K7M4QX')
    expect(resetProof(' A@Example.com ', 'k7m 4qx')).toEqual({ email: 'a@example.com', code: 'K7M4QX' })
    expect(resetProof('a@example.com', 'Ab3_-xYz0123456789')).toEqual({ token: 'Ab3_-xYz0123456789' })
    // 서버가 만들지 않는 글자(0 O 1 I L)나 길이가 다른 값은 보내지 않는다.
    for (const bad of ['K7M4Q', 'K7M4QO', 'K7M4Q1', 'K7M4QL', '', 'x'.repeat(129)]) expect(resetProof('a@example.com', bad)).toBeNull()
    expect([...RESET_CODE_ALPHABET].some(c => '0O1IL'.includes(c))).toBe(false)
  })
  it('separates email confirmation from password reset links and ignores unrelated routes', () => {
    expect(mailRoute('#password-reset?token=example-token')).toEqual({ purpose: 'reset', token: 'example-token' })
    expect(mailRoute('#verify-email?token=example-token')).toEqual({ purpose: 'verify', token: 'example-token' })
    expect(mailRoute('#collection')).toBeNull()
    expect(mailRoute('#password-reset?token=' + 'x'.repeat(513))?.token).toBe('')
  })
  it('uses the server password length and UTF-8 byte limits for new passwords', () => {
    expect(newPasswordValid('x'.repeat(11))).toBe(false)
    expect(newPasswordValid('x'.repeat(12))).toBe(true)
    expect(newPasswordValid('가'.repeat(24))).toBe(true)
    expect(newPasswordValid('가'.repeat(25))).toBe(false)
  })
})
