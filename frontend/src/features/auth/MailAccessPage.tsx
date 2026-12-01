import { useEffect, useId, useRef, useState } from 'react'
import { LoginPage } from '../../pages/LoginPage'
import { ValidatedInput } from '../../components/InlineForm'
import { PasswordField } from './PasswordField'
import { CheckCircle } from '../../components/icons'
import { MailCodeBoxes } from './MailCodeBoxes'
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
 * 이메일과 「코드 받기」 → 메일의 6자리 코드(한 칸에 한 글자)와 남은 시간 → (찾기만) 확인된 줄로 접고 새 비밀번호.
 * 새 비밀번호를 저장하면 `onPasswordChanged`가 그 비밀번호로 바로 로그인한다(12/1 결정). 없으면 완료 줄을 보인다.
 * `signedIn`: 로그인한 채 설정에서 연 비밀번호 변경. 제목이 바뀌고 이메일은 고칠 수 없다.
 */
export function MailAccessPage({ purpose = 'reset', initialEmail = '', signedIn = false, onBack, onVerified, onPasswordChanged, api = accountMailApi }: {
  purpose?: MailPurpose; initialEmail?: string; signedIn?: boolean; onBack: () => void; onVerified?: () => void | Promise<void>
  onPasswordChanged?: (email: string, password: string) => void | Promise<void>; api?: MailApi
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
  // 코드 단계에서 「이메일 다시 입력」을 누르면 이메일 칸으로 돌아간다. 새로 보내면 다시 코드 단계.
  const [changingEmail, setChangingEmail] = useState(false)
  const [now, setNow] = useState(() => {
    const at = Date.now()
    for (const [key, sent] of sentMail) if (at - sent.at >= MAIL_RULES.lifetimeSeconds * 1000) sentMail.delete(key)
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
  const codeLeft = sent ? secondsLeft(sent.at + MAIL_RULES.lifetimeSeconds * 1000, now) : 0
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
      setNow(at); setCode(''); setChangingEmail(false)
      setMessage(`${resend ? '새 코드를 보냈어요. 이전 코드는 더 쓸 수 없어요. ' : ''}${SPAM_HINT}`)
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
    const typed = mailCode(code)
    if (!typed) { setError('메일의 6자리 코드를 확인해 주세요.'); return }
    setError(''); setMessage('')
    const signal = start('check')
    try {
      const next = { email: email.trim().toLowerCase(), code: typed }
      await api.confirmCode(purpose, next, signal)
      if (signal.aborted) return
      if (purpose === 'reset') {
        setProof(next); setStage('password')
      } else {
        remember(undefined)
        if (onVerified) {
          await onVerified()
        } else {
          setStage('done')
          setMessage('이메일 인증이 완료됐어요.')
        }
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
      if (onPasswordChanged) {
        // 서버는 저장과 함께 모든 기기를 로그아웃시킨다. 새 비밀번호로 바로 다시 로그인한다.
        await onPasswordChanged(proof.email, password)
        return
      }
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
    if (stage === 'done') { onBack(); return }
    if (stage === 'password') void save()
    else if (sent && !changingEmail) void check()
    else void send()
  }

  const codeView = stage === 'code' && !!sent && !changingEmail
  const resendLabel = busy === 'send' ? '보내는 중…' : waitLeft ? `코드 재전송 ${waitLeft}초` : '코드 재전송'
  const deadText = usedUp ? '이 코드는 더 쓸 수 없어요. 「코드 재전송」을 눌러 새 코드를 받아 주세요.' : '코드 유효 시간이 지났어요. 「코드 재전송」을 눌러 새 코드를 받아 주세요.'
  const shownEmail = email.trim().toLowerCase()
  const fixedEmail = !!onVerified || signedIn

  return <LoginPage title={purpose === 'verify' ? '회원가입 · 이메일 인증' : signedIn ? '비밀번호 변경' : '비밀번호 찾기'}
    lead={stage === 'password' ? '기존 비밀번호와 다른 새 비밀번호를 두 번 입력해 주세요.'
      : codeView ? purpose === 'reset' ? `가입된 이메일이라면 ${shownEmail} 주소로 6자리 코드를 보냈어요.` : `${shownEmail} 주소로 보낸 6자리 코드를 입력해 주세요.`
        : purpose === 'reset' ? '가입한 이메일로 6자리 코드를 보내 본인을 확인해요.' : '메일로 받은 6자리 코드로 이메일을 확인해요.'}
    submitLabel={stage === 'done' ? purpose === 'verify' ? '돌아가기' : '로그인으로 돌아가기'
      : busy === 'check' || busy === 'save' ? '처리 중…'
        : stage === 'password' ? onPasswordChanged ? '저장하고 로그인' : '새 비밀번호 저장'
          : codeView ? purpose === 'reset' ? '코드 확인' : '인증 코드 확인'
            : busy === 'send' ? '보내는 중…' : waitLeft ? `${waitLeft}초 뒤 받기` : '코드 받기'}
    submitDisabled={!!busy || (stage === 'code' && (codeView ? codeDead : waitLeft > 0))} onSubmit={submit}
    footer={<>
      {!api.enabledFor(purpose) && <p className="fine mail-pending" role="status">메일 서비스 연결을 준비 중이에요. 잠시 후 다시 시도해 주세요.</p>}
      {message && <p role="status" className={codeView ? 'fine mail-center' : undefined}>{message}</p>}
      {error && <p role="alert" className={`form-error${codeView ? ' mail-center' : ''}`}>{error}</p>}
      {codeView ? <div className="mail-links">
        <button type="button" className="btn mail-send" disabled={!!busy || waitLeft > 0} onClick={() => void send()}>{resendLabel}</button>
        {!fixedEmail && <button type="button" className="btn btn-quiet" disabled={!!busy} onClick={() => {
          setChangingEmail(true); setCode(''); setError(''); setMessage('')
        }}>이메일 다시 입력</button>}
        <button type="button" className="btn btn-quiet" disabled={!!busy} onClick={onBack}>돌아가기</button>
      </div> : stage !== 'done' && <button type="button" className="btn btn-quiet" disabled={!!busy} onClick={onBack}>돌아가기</button>}
    </>}>
    {stage === 'code' && !codeView && <div className="field">
      <label htmlFor={`${id}-email`}>이메일</label>
      <ValidatedInput id={`${id}-email`} className="input" name="email" validationLabel="이메일" type="email" required maxLength={254}
        value={email} disabled={!!busy} readOnly={fixedEmail} autoComplete="email"
        onChange={e => { setEmail(e.target.value); setCode(''); setError(''); setMessage('') }}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void send() } }} />
    </div>}
    {codeView && <div className="mail-code-step mail-open">
      <label htmlFor={`${id}-code`} className="sr-only">메일의 6자리 코드</label>
      <MailCodeBoxes id={`${id}-code`} value={code} disabled={!!busy || codeDead} invalid={!!error}
        onChange={next => { setCode(next); setError('') }} />
      <p className="mail-code-meta">남은 시간 <span className="mail-timer" role="timer">{clockText(codeLeft)}</span></p>
      {codeDead && <p className="fine mail-center" role="status">{deadText}</p>}
    </div>}
    {stage !== 'code' && <p className="mail-verified mail-open" role="status">
      <CheckCircle size={18} weight="fill" className="icon" />{(proof?.email ?? email).trim().toLowerCase()} 확인됨
    </p>}
    {stage === 'password' && <div className="mail-open mail-section">
      <PasswordField name="new-password" validationLabel="새 비밀번호" required minLength={12} maxLength={72} autoComplete="new-password" value={password} disabled={!!busy} onChange={e => setPassword(e.target.value)} />
      <p className="fine">12자 이상, 기존 비밀번호와 다르게 입력해 주세요.</p>
      <PasswordField name="password-again" validationLabel="새 비밀번호 확인" required minLength={12} maxLength={72} autoComplete="new-password" value={again} disabled={!!busy} onChange={e => setAgain(e.target.value)} />
    </div>}
  </LoginPage>
}
