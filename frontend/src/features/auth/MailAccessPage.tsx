import { useEffect, useId, useRef, useState } from 'react'
import { LoginPage } from '../../pages/LoginPage'
import { ValidatedInput } from '../../components/InlineForm'
import { CheckCircle } from '../../components/icons'
import { accountMailApi, emailLooksValid, mailCode, MAIL_RULES, MailApiError, newPasswordValid, type MailApi, type MailPurpose, type ResetProof } from './mailApi'

const SPAM_HINT = '메일이 보이지 않으면 스팸함도 확인해 주세요.'

// 이 창에서 보낸 코드(계획 0101, 11/30). 화면을 나갔다 와도 재전송 60초·유효 시간·틀린 횟수가 이어진다.
type Sent = { at: number; misses: number }
const sentMail = new Map<string, Sent>()
// 429·메일 발송 실패 뒤 서버가 다시 받지 않는 시각.
const blockedUntil: Record<MailPurpose, number> = { reset: 0, verify: 0 }
const mailKey = (purpose: MailPurpose, email: string) => `${purpose}:${email.trim().toLowerCase()}`

/** 시험용: 이 창에서 보낸 코드와 막힌 시간을 잊는다. */
export function forgetSentMail() {
  sentMail.clear()
  blockedUntil.reset = 0
  blockedUntil.verify = 0
}

const secondsLeft = (until: number, now: number) => Math.max(0, Math.ceil((until - now) / 1000))
const clockText = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
const errorText = (e: unknown) => (e instanceof Error ? e.message : '요청을 완료하지 못했어요.')

/**
 * 비밀번호 찾기와 가입 이메일 인증. 한 화면에서 아래로 열어 간다(11/30 결정):
 * 이메일과 「코드 받기」 → 메일의 6자리 코드와 남은 시간 → (찾기만) 확인된 줄로 접고 새 비밀번호.
 */
export function MailAccessPage({ purpose = 'reset', initialEmail = '', onBack, onVerified, api = accountMailApi }: {
  purpose?: MailPurpose; initialEmail?: string; onBack: () => void; onVerified?: () => void; api?: MailApi
}) {
  const id = useId()
  const [email, setEmail] = useState(initialEmail)
  const [code, setCode] = useState('')
  const [stage, setStage] = useState<'code' | 'password' | 'done'>('code')
  // 확인을 통과한 이메일+코드. 새 비밀번호를 저장할 때 같은 것을 다시 보낸다.
  const [proof, setProof] = useState<ResetProof | null>(null)
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState<'send' | 'check' | 'save' | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [now, setNow] = useState(() => {
    const at = Date.now()
    for (const [key, sent] of sentMail) if (at - sent.at >= MAIL_RULES.lifetimeSeconds.verify * 1000) sentMail.delete(key)
    return at
  })
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])

  const key = mailKey(purpose, email)
  // 화면에 쓰는 값은 상태로 둔다. sentMail은 화면을 다시 열 때 이어 받는 데만 쓴다.
  const [sentState, setSentState] = useState(() => ({ key, sent: sentMail.get(key) }))
  const [blocked, setBlocked] = useState(() => blockedUntil[purpose])
  const remember = (next: Sent | undefined, at = key) => {
    if (next) sentMail.set(at, next); else sentMail.delete(at)
    setSentState({ key: at, sent: next })
  }
  const block = (until: number) => { blockedUntil[purpose] = until; setBlocked(until) }
  if (sentState.key !== key) setSentState({ key, sent: sentMail.get(key) })
  const sent = stage === 'code' && sentState.key === key ? sentState.sent : undefined
  const waitLeft = Math.max(sent ? secondsLeft(sent.at + MAIL_RULES.resendSeconds * 1000, now) : 0, secondsLeft(blocked, now))
  const codeLeft = sent ? secondsLeft(sent.at + MAIL_RULES.lifetimeSeconds[purpose] * 1000, now) : 0
  const usedUp = !!sent && sent.misses >= MAIL_RULES.attempts
  const codeDead = !!sent && (usedUp || codeLeft === 0)
  const ticking = stage === 'code' && (waitLeft > 0 || codeLeft > 0)
  useEffect(() => {
    if (!ticking) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [ticking])

  function start(kind: 'send' | 'check' | 'save') {
    const controller = new AbortController()
    pending.current = controller
    setBusy(kind)
    return controller.signal
  }

  async function send() {
    if (busy || waitLeft || stage !== 'code') return
    setError(''); setMessage('')
    if (!email.trim()) { setError('이메일을 입력해 주세요.'); return }
    if (!emailLooksValid(email)) { setError('이메일 주소 형식을 확인해 주세요.'); return }
    const resend = !!sent
    const signal = start('send')
    try {
      await api.request(purpose, email, signal)
      if (signal.aborted) return
      const at = Date.now()
      remember({ at, misses: 0 })
      setNow(at); setCode('')
      setMessage(`${purpose === 'reset' ? '가입된 이메일이라면 6자리 코드를 보내드려요.' : '인증 메일을 보냈어요.'} 메일의 6자리 코드를 입력해 주세요.${resend ? ' 이전 코드는 더 쓸 수 없어요.' : ''} ${SPAM_HINT}`)
    } catch (e) {
      if (signal.aborted) return
      // 너무 자주 요청했거나 메일을 보내지 못했으면 서버가 정한 시간 동안 버튼을 막고 남은 초를 보인다.
      if (e instanceof MailApiError && e.retryAfter) { block(Date.now() + e.retryAfter * 1000); setNow(Date.now()) }
      setError(errorText(e))
    } finally { if (!signal.aborted) setBusy(null) }
  }

  async function check() {
    if (busy || !sent || codeDead) return
    // 6자리 코드 모양이 아니면 서버에 보내지 않는다(틀린 횟수를 쓰지 않는다).
    const typed = mailCode(purpose, code)
    if (!typed) { setError(purpose === 'reset' ? '메일의 6자리 코드를 확인해 주세요.' : '메일의 6자리 숫자 코드를 확인해 주세요.'); return }
    setError(''); setMessage('')
    const signal = start('check')
    try {
      if (purpose === 'reset') {
        const next = { email: email.trim().toLowerCase(), code: typed }
        await api.validate(next, signal)
        if (signal.aborted) return
        setProof(next); setStage('password')
      } else {
        await api.verify(typed, signal)
        if (signal.aborted) return
        remember(undefined); setStage('done')
        setMessage('이메일 인증이 완료됐어요. 회원가입을 계속해 주세요.')
      }
    } catch (e) {
      if (signal.aborted) return
      if (e instanceof MailApiError && e.code === 'INVALID_CODE') {
        // 서버는 이유를 나누지 않는다(가입 여부가 드러나지 않게). 틀린 횟수는 화면이 센다. 5번이면 서버도 그 메일을 무효로 한다.
        const misses = sent.misses + 1
        remember({ ...sent, misses })
        setNow(Date.now())
        const left = MAIL_RULES.attempts - misses
        setError(left > 0 ? `${e.message} 남은 횟수 ${left}번` : '')
      } else setError(errorText(e))
    } finally { if (!signal.aborted) setBusy(null) }
  }

  async function save() {
    if (busy || !proof) return
    setError(''); setMessage('')
    // 서버 한도(UTF-8 72바이트)는 화면에 숫자로 보이지 않는다. 넘으면 줄여 달라고만 한다(영문 72자, 한글 24자쯤).
    if (password.length < 12) { setError('새 비밀번호는 12자 이상으로 입력해 주세요.'); return }
    if (!newPasswordValid(password)) { setError('새 비밀번호가 너무 길어요. 조금 줄여 주세요.'); return }
    if (password !== again) { setError('새 비밀번호가 서로 달라요.'); return }
    const signal = start('save')
    try {
      await api.reset(proof, password, signal)
      if (signal.aborted) return
      remember(undefined, mailKey(purpose, proof.email))
      setProof(null); setPassword(''); setAgain(''); setStage('done')
      setMessage('비밀번호를 재설정했어요. 모든 기기에서 로그아웃됐으니 새 비밀번호로 로그인해 주세요.')
    } catch (e) {
      if (signal.aborted) return
      if (e instanceof MailApiError && e.code === 'INVALID_CODE') {
        // 확인 뒤 저장 전에 코드가 만료됐다. 그 코드는 다시 쓸 수 없으니 코드 줄로 돌아가 재전송을 받게 한다.
        const used = sentMail.get(mailKey(purpose, proof.email))
        if (used) remember({ ...used, misses: MAIL_RULES.attempts }, mailKey(purpose, proof.email))
        setProof(null); setPassword(''); setAgain(''); setStage('code'); setNow(Date.now())
        setError('코드를 다시 확인하지 못했어요. 재전송을 눌러 새 코드를 받아 주세요.')
      } else setError(errorText(e))
    } finally { if (!signal.aborted) setBusy(null) }
  }

  function submit() {
    if (stage === 'done') { if (purpose === 'verify' && onVerified) onVerified(); else onBack(); return }
    if (stage === 'password') void save()
    else if (sent) void check()
    else void send()
  }

  const sendLabel = busy === 'send' ? '보내는 중…'
    : waitLeft ? (sent ? `재전송 ${waitLeft}초` : `${waitLeft}초 뒤 받기`)
      : sent ? '재전송' : '코드 받기'
  const deadText = usedUp ? '이 코드는 더 쓸 수 없어요. 재전송을 눌러 새 코드를 받아 주세요.' : '코드 유효 시간이 지났어요. 재전송을 눌러 새 코드를 받아 주세요.'

  return <LoginPage title={purpose === 'verify' ? '회원가입 · 이메일 인증' : '비밀번호 찾기'}
    lead={stage === 'password' ? '기존 비밀번호와 다른 새 비밀번호를 두 번 입력해 주세요.'
      : purpose === 'reset' ? '가입한 이메일로 받은 6자리 코드로 본인을 확인해요.' : '메일로 받은 6자리 코드로 이메일을 확인해요.'}
    submitLabel={stage === 'done' ? purpose === 'verify' && onVerified ? '회원가입 계속하기' : '로그인으로 돌아가기'
      : busy === 'check' || busy === 'save' ? '처리 중…'
        : stage === 'password' ? '새 비밀번호 저장' : purpose === 'reset' ? '코드 확인' : '인증 코드 확인'}
    submitDisabled={!!busy || (stage === 'code' && (!sent || codeDead))} onSubmit={submit}
    footer={<>
      {!api.enabledFor(purpose) && <p className="fine mail-pending" role="status">메일 서비스 연결을 준비 중이에요. 잠시 후 다시 시도해 주세요.</p>}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert" className="form-error">{error}</p>}
      {stage !== 'done' && <button type="button" className="btn btn-quiet" disabled={!!busy} onClick={onBack}>돌아가기</button>}
    </>}>
    {stage === 'code' ? <>
      <div className="field">
        <label htmlFor={`${id}-email`}>이메일</label>
        <div className="mail-row">
          <div className="mail-input">
            <ValidatedInput id={`${id}-email`} className="input" name="email" validationLabel="이메일" type="email" required maxLength={254}
              value={email} disabled={!!busy} readOnly={purpose === 'verify' && !!onVerified} autoComplete="email"
              onChange={e => { setEmail(e.target.value); setCode(''); setError(''); setMessage('') }}
              onKeyDown={e => { if (e.key === 'Enter' && !sent) { e.preventDefault(); void send() } }} />
          </div>
          <button type="button" className="btn mail-send" disabled={!!busy || waitLeft > 0} onClick={() => void send()}>{sendLabel}</button>
        </div>
      </div>
      {sent && <div className="field mail-open">
        <span className="mail-code-head">
          <label htmlFor={`${id}-code`}>메일의 6자리 코드</label>
          {/* 찾기 코드는 5분이라 남은 시간을 보인다. 가입 코드(15분)는 충분히 길어 보이지 않고, 지나면 막기만 한다. */}
          {purpose === 'reset' && <span className="mail-timer" role="timer">{clockText(codeLeft)}</span>}
        </span>
        <ValidatedInput id={`${id}-code`} className={purpose === 'reset' ? 'input input-code' : 'input'} name="mail-code" validationLabel="6자리 코드" required
          maxLength={purpose === 'reset' ? 12 : 6} inputMode={purpose === 'reset' ? 'text' : 'numeric'} autoCapitalize="characters"
          autoComplete="one-time-code" spellCheck={false} placeholder={purpose === 'reset' ? '예: K7M-4QX' : '예: 123456'}
          value={code} disabled={!!busy || codeDead} onChange={e => { setCode(e.target.value); setError('') }} />
        {codeDead && <p className="fine" role="status">{deadText}</p>}
      </div>}
    </> : <p className="mail-verified mail-open" role="status">
      <CheckCircle size={18} weight="fill" className="icon" />{(proof?.email ?? email).trim().toLowerCase()} 확인됨
    </p>}
    {stage === 'password' && <div className="mail-open mail-section">
      <label className="field">새 비밀번호<ValidatedInput className="input" name="new-password" validationLabel="새 비밀번호" type="password" required minLength={12} maxLength={72} autoComplete="new-password" value={password} disabled={!!busy} onChange={e => setPassword(e.target.value)} /></label>
      <p className="fine">12자 이상, 기존 비밀번호와 다르게 입력해 주세요.</p>
      <label className="field">새 비밀번호 확인<ValidatedInput className="input" name="password-again" validationLabel="비밀번호 확인" type="password" required minLength={12} maxLength={72} autoComplete="new-password" value={again} disabled={!!busy} onChange={e => setAgain(e.target.value)} /></label>
    </div>}
  </LoginPage>
}
