import { API_ROOT, SERVER } from '../platform/serverConfig'

/**
 * Account mail routes (BE /auth/password-reset/*, /auth/email-verification/*). Both flows use a
 * code typed on the screen; mail links are not used (plan 0101, 2026-11-30). The server never mails
 * a password. Each purpose is off until its server side is deployed:
 * `VITE_PASSWORD_RESET_ENABLED=true` for reset; `VITE_EMAIL_VERIFICATION_ENABLED=true` for signup
 * (`VITE_ACCOUNT_MAIL_API_ENABLED=true` turns both on, as before).
 */
export type MailPurpose = 'reset' | 'verify'
export class MailApiError extends Error {
  /** `retryAfter`: seconds the request button stays off (429, mail not sent). */
  constructor(public code: string, message: string, public retryAfter = 0) { super(message) }
}

/** Rules the screen counts (plan 0101, 2026-11-30): wrong codes per mail, resend wait, code lifetime. */
export const MAIL_RULES = {
  attempts: 5,
  resendSeconds: 60,
  // Reset codes last 5 minutes (11/30 decision). Signup codes last 15 minutes on the server (contracts/accounts.md).
  lifetimeSeconds: { reset: 5 * 60, verify: 15 * 60 } satisfies Record<MailPurpose, number>,
}

export function newPasswordValid(value: string) {
  return value.length >= 12 && new TextEncoder().encode(value).length <= 72
}

/** A mail link from before 11/30 (`#password-reset?…`, `#verify-email?…`). The app opens nothing for it. */
export function isOldMailLink(hash: string) {
  const path = hash.replace(/^#/, '').split('?')[0]
  return path === 'password-reset' || path === 'verify-email'
}

/** Same check as the server, so an obvious typo never reaches it. */
export function emailLooksValid(value: string) {
  const email = value.trim()
  return email.length <= 254 && /^[^@\s]+@[^@\s]+$/.test(email)
}

/** 재설정 메일 코드 글자(계획 0101). 헷갈리는 0 O 1 I L은 서버가 만들지 않는다. */
export const RESET_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
const RESET_CODE = new RegExp(`^[${RESET_CODE_ALPHABET}]{6}$`)
const VERIFY_CODE = /^[0-9]{6}$/

/** 서버와 같은 정리: 대문자로 바꾸고 공백·`-`를 뺀다. */
export function normalizeResetCode(value: string) {
  return value.toUpperCase().replace(/[\s-]/g, '')
}

/** The code to send, or null when it cannot be a code (not sent, so it does not use up a try). */
export function mailCode(purpose: MailPurpose, input: string): string | null {
  if (purpose === 'verify') {
    const code = input.trim()
    return VERIFY_CODE.test(code) ? code : null
  }
  const code = normalizeResetCode(input)
  return RESET_CODE.test(code) ? code : null
}

/** 서버 본문과 같은 모양: 이메일과 메일의 6자리 코드. */
export type ResetProof = { email: string; code: string }

const NOT_CONNECTED = '메일 서비스 연결을 준비 중이에요. 잠시 후 다시 시도해 주세요.'

async function errorCode(response: Response): Promise<string> {
  const detail = await response.json().catch(() => null)
  return detail?.error?.code ?? detail?.code ?? ''
}

/** `Retry-After` in seconds (the only form the server sends), else the usual resend wait. */
function retryAfter(response: Response) {
  const seconds = Number(response.headers?.get('Retry-After'))
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : MAIL_RULES.resendSeconds
}

export function createMailApi({ enabled = false, resetEnabled = enabled, verifyEnabled = enabled, base = '', fetcher = fetch, timeoutMs = 15_000 }: {
  enabled?: boolean; resetEnabled?: boolean; verifyEnabled?: boolean; base?: string; fetcher?: typeof fetch; timeoutMs?: number
} = {}) {
  const enabledFor = (purpose: MailPurpose) => (purpose === 'reset' ? resetEnabled : verifyEnabled)
  async function post(purpose: MailPurpose, kind: 'request' | 'code' | 'save', path: string, body: Record<string, string>, signal?: AbortSignal) {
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
      if (response.status === 429)
        throw new MailApiError('RATE_LIMITED', '요청이 많아요. 버튼에 보이는 시간이 지나면 다시 요청할 수 있어요.', retryAfter(response))
      if (response.status === 400) {
        const code = await errorCode(response)
        if (code === 'PASSWORD_REUSED') throw new MailApiError('PASSWORD_REUSED', '기존 비밀번호와 다른 새 비밀번호를 입력해 주세요.')
        if (code === 'INVALID_PASSWORD') throw new MailApiError('INVALID_PASSWORD', '새 비밀번호는 12자 이상으로 입력해 주세요.')
        if (kind === 'request') throw new MailApiError('BAD_EMAIL', '이메일 주소 형식을 확인해 주세요.')
        // The screen checks the code and email before sending, so any other 400 is an app bug.
        console.error('[features/auth/mailApi.ts:post] Request refused', path, code)
        throw new MailApiError('BAD_REQUEST', '요청을 처리하지 못했어요. 처음부터 다시 시도해 주세요.')
      }
      if (response.status === 410) throw new MailApiError('INVALID_CODE', purpose === 'verify'
        ? '인증 코드가 맞지 않거나 만료됐어요.'
        : '코드가 맞지 않거나 만료됐어요.')
      // Mail not sent (MAIL_UNAVAILABLE) or mail turned off: the server counts it in the 60-second wait.
      if (response.status === 503 && kind === 'request')
        throw new MailApiError('MAIL_FAILED', '지금은 메일을 보낼 수 없어요. 잠시 후 다시 시도해 주세요.', MAIL_RULES.resendSeconds)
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
      post(purpose, 'request', purpose === 'reset' ? 'password-reset/requests' : 'email-verification/requests', { email: email.trim().toLowerCase() }, signal),
    validate: (proof: ResetProof, signal?: AbortSignal) => post('reset', 'code', 'password-reset/validate', { ...proof }, signal),
    reset: (proof: ResetProof, password: string, signal?: AbortSignal) => post('reset', 'save', 'password-reset/confirm', { ...proof, new_password: password }, signal),
    // The signup code goes in `token` (contracts/accounts.md).
    verify: (code: string, signal?: AbortSignal) => post('verify', 'code', 'email-verification/confirm', { token: code }, signal),
  }
}

export type MailApi = Pick<ReturnType<typeof createMailApi>, 'enabledFor' | 'request' | 'validate' | 'reset' | 'verify'>

const allMail = import.meta.env.VITE_ACCOUNT_MAIL_API_ENABLED === 'true'
export const accountMailApi = createMailApi({
  resetEnabled: allMail || import.meta.env.VITE_PASSWORD_RESET_ENABLED === 'true',
  verifyEnabled: allMail || import.meta.env.VITE_EMAIL_VERIFICATION_ENABLED === 'true',
  base: SERVER.apiBase,
})
