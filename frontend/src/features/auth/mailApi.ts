import { API_ROOT, SERVER } from '../platform/serverConfig'

/**
 * Account mail routes (BE /auth/password-reset/*). Password reset is a one-time link: the
 * server never mails a password. Each purpose is off until its server side is deployed:
 * `VITE_PASSWORD_RESET_ENABLED=true` for reset; `VITE_EMAIL_VERIFICATION_ENABLED=true` for signup
 * (`VITE_ACCOUNT_MAIL_API_ENABLED=true` turns both on, as before).
 */
export type MailPurpose = 'reset' | 'verify'
export class MailApiError extends Error {
  constructor(public code: string, message: string) { super(message) }
}

export function newPasswordValid(value: string) {
  return value.length >= 12 && new TextEncoder().encode(value).length <= 72
}

export function mailRoute(hash: string): { purpose: MailPurpose; token: string } | null {
  const [path, query = ''] = hash.replace(/^#/, '').split('?')
  if (path !== 'password-reset' && path !== 'verify-email') return null
  const token = new URLSearchParams(query).get('token') ?? ''
  return { purpose: path === 'password-reset' ? 'reset' : 'verify', token: token.length <= 512 ? token : '' }
}

/** 재설정 메일 코드 글자(계획 0101). 헷갈리는 0 O 1 I L은 서버가 만들지 않는다. */
export const RESET_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
const RESET_CODE = new RegExp(`^[${RESET_CODE_ALPHABET}]{6}$`)
// 바뀌기 전 메일의 긴 코드(링크 토큰). 배포 전후 30분 동안 붙여 넣을 수 있게 받는다.
const LEGACY_TOKEN = /^[A-Za-z0-9_-]{16,128}$/

/** 링크로 왔으면 `{token}`, 화면에서 코드를 넣었으면 `{email, code}`. 서버 본문과 같은 모양이다. */
export type ResetProof = { token: string } | { email: string; code: string }

/** 서버와 같은 정리: 대문자로 바꾸고 공백·`-`를 뺀다. */
export function normalizeResetCode(value: string) {
  return value.toUpperCase().replace(/[\s-]/g, '')
}

/** 입력값을 서버에 보낼 본문으로 바꾼다. 6자리 코드도, 옛 긴 코드도 아니면 null(서버에 보내지 않는다). */
export function resetProof(email: string, input: string): ResetProof | null {
  const code = normalizeResetCode(input)
  if (RESET_CODE.test(code)) return { email: email.trim().toLowerCase(), code }
  const raw = input.trim()
  return LEGACY_TOKEN.test(raw) ? { token: raw } : null
}

const NOT_CONNECTED = '메일 서비스 연결을 준비 중이에요. 잠시 후 다시 시도해 주세요.'

export function createMailApi({ enabled = false, resetEnabled = enabled, verifyEnabled = enabled, base = '', fetcher = fetch, timeoutMs = 15_000 }: {
  enabled?: boolean; resetEnabled?: boolean; verifyEnabled?: boolean; base?: string; fetcher?: typeof fetch; timeoutMs?: number
} = {}) {
  const enabledFor = (purpose: MailPurpose) => (purpose === 'reset' ? resetEnabled : verifyEnabled)
  async function post(purpose: MailPurpose, path: string, body: Record<string, string>, signal?: AbortSignal) {
    if (!enabledFor(purpose)) throw new MailApiError('NOT_CONNECTED', NOT_CONNECTED)
    const deadline = AbortSignal.timeout(timeoutMs)
    const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline
    try {
      // No CSRF since the token login (BE ADR 0031, 2026-10-27): these routes need no sign-in.
      const response = await fetcher(`${base}${API_ROOT}/auth/${path}`, {
        method: 'POST', credentials: 'include', signal: requestSignal, cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      if (response.ok) return
      // The server has the route turned off (not configured yet).
      if (response.status === 404) throw new MailApiError('NOT_CONNECTED', NOT_CONNECTED)
      if (response.status === 429) throw new MailApiError('RATE_LIMITED', '요청이 많아요. 잠시 기다린 뒤 다시 시도해 주세요.')
      if (response.status === 400) {
        const detail = await response.json().catch(() => null)
        if (detail?.error?.code === 'PASSWORD_REUSED' || detail?.code === 'PASSWORD_REUSED')
          throw new MailApiError('PASSWORD_REUSED', '기존 비밀번호와 다른 새 비밀번호를 입력해 주세요.')
      }
      if (response.status === 400 || response.status === 410) throw new MailApiError('INVALID_TOKEN', purpose === 'verify'
        ? '인증 코드가 올바르지 않거나 만료됐어요. 코드를 확인하거나 새 메일을 요청해 주세요.'
        : 'code' in body
          ? '코드가 맞지 않거나 만료됐어요. 5번 틀리면 새 메일을 받아야 해요.'
          : '링크가 만료됐거나 이미 사용됐어요. 새 메일을 요청해 주세요.')
      if (response.status === 503) {
        const detail = await response.json().catch(() => null)
        // 서버는 보내지 못한 요청도 재발송 60초 간격에 넣는다(EmailVerificationService). 화면이 60초를 센다.
        if (detail?.error?.code === 'MAIL_UNAVAILABLE' || detail?.code === 'MAIL_UNAVAILABLE')
          throw new MailApiError('MAIL_FAILED', '메일을 보내지 못했어요. 1분 뒤 다시 요청해 주세요.')
      }
      if (response.status >= 500) throw new MailApiError('UNAVAILABLE', '서버가 잠시 요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.')
      throw new MailApiError('UNAVAILABLE', '요청을 완료하지 못했어요. 잠시 후 다시 시도해 주세요.')
    } catch (error) {
      if (signal?.aborted || error instanceof MailApiError) throw error
      console.error('[features/auth/mailApi.ts:post] Operation failed', error)
      // 15초 안에 답이 없으면 인터넷이 아니라 서버가 늦은 경우가 많다(11/27 DB PC 멈춤).
      if (deadline.aborted) throw new MailApiError('TIMEOUT', '서버 응답이 늦어요. 잠시 후 다시 시도해 주세요.')
      throw new MailApiError('UNAVAILABLE', '네트워크 연결을 확인한 뒤 다시 시도해 주세요.')
    }
  }
  return {
    enabledFor,
    request: (purpose: MailPurpose, email: string, signal?: AbortSignal) =>
      post(purpose, purpose === 'reset' ? 'password-reset/requests' : 'email-verification/requests', { email: email.trim().toLowerCase() }, signal),
    validate: (proof: ResetProof, signal?: AbortSignal) => post('reset', 'password-reset/validate', { ...proof }, signal),
    reset: (proof: ResetProof, password: string, signal?: AbortSignal) => post('reset', 'password-reset/confirm', { ...proof, new_password: password }, signal),
    verify: (token: string, signal?: AbortSignal) => post('verify', 'email-verification/confirm', { token }, signal),
  }
}

const allMail = import.meta.env.VITE_ACCOUNT_MAIL_API_ENABLED === 'true'
export const accountMailApi = createMailApi({
  resetEnabled: allMail || import.meta.env.VITE_PASSWORD_RESET_ENABLED === 'true',
  verifyEnabled: allMail || import.meta.env.VITE_EMAIL_VERIFICATION_ENABLED === 'true',
  base: SERVER.apiBase,
})
