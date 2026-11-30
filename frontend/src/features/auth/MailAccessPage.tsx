import { useEffect, useRef, useState } from 'react'
import { LoginPage } from '../../pages/LoginPage'
import { ValidatedInput } from '../../components/InlineForm'
import { accountMailApi, MailApiError, mailRoute, newPasswordValid, resetProof, type MailPurpose, type ResetProof } from './mailApi'
import { canOfferDesktopApp, desktopResetLink } from '../desktop/appLink'

const SPAM_HINT = '메일이 보이지 않으면 스팸함도 확인해 주세요.'

export function MailAccessPage({ purpose: initialPurpose = 'reset', initialEmail = '', onBack, onVerified,
  api = accountMailApi, offerDesktopApp = canOfferDesktopApp }: {
  purpose?: MailPurpose; initialEmail?: string; onBack: () => void; onVerified?: () => void
  api?: typeof accountMailApi; offerDesktopApp?: () => boolean
}) {
  const [landing] = useState(() => mailRoute(window.location.hash))
  // 메일 링크로 브라우저에서 연 재설정이면 같은 토큰으로 데스크톱 앱에서 이어 할 수 있게 한다(계획 0100).
  const [appLink] = useState(() => landing?.purpose === 'reset' && landing.token && offerDesktopApp()
    ? desktopResetLink(landing.token) : null)
  const purpose = landing?.purpose ?? initialPurpose
  const [token, setToken] = useState(landing?.token ?? '')
  const [stage, setStage] = useState<'request' | 'code' | 'password' | 'done'>(landing?.token ? 'code' : 'request')
  const [email, setEmail] = useState(initialEmail)
  // 「이미 받은 코드 입력」으로 바로 왔거나 링크가 실패해 코드로 이어 갈 때, 이메일을 모르면 코드 칸 위에 이메일 칸을 함께 보인다.
  const [askEmail, setAskEmail] = useState(!initialEmail.trim())
  // 확인을 통과한 링크 토큰 또는 이메일+코드. 새 비밀번호를 저장할 때 같은 것을 다시 보낸다.
  const [proof, setProof] = useState<ResetProof | null>(null)
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(!!landing?.token && purpose === 'reset')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [cooldown, setCooldown] = useState(0)
  const pending = useRef<AbortController | null>(null)
  useEffect(() => {
    if (landing) window.history.replaceState(null, '', window.location.pathname + window.location.search)
    if (landing?.token && landing.purpose === 'reset') {
      const controller = new AbortController(); pending.current = controller
      const linkProof = { token: landing.token }
      void api.validate(linkProof, controller.signal).then(() => {
        if (!controller.signal.aborted) { setProof(linkProof); setStage('password') }
      }).catch(e => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '링크를 확인하지 못했어요.')
      }).finally(() => { if (!controller.signal.aborted) setBusy(false) })
    }
    return () => { pending.current?.abort() }
  }, [landing, api])
  useEffect(() => {
    if (!cooldown) return
    const id = window.setTimeout(() => setCooldown(v => Math.max(0, v - 1)), 1000)
    return () => window.clearTimeout(id)
  }, [cooldown])

  async function submit() {
    if (busy) return
    if (stage === 'done') { if (purpose === 'verify' && onVerified) onVerified(); else onBack(); return }
    setError(''); setMessage('')
    if (stage === 'code' && !token.trim()) { setError(purpose === 'reset' ? '메일의 6자리 코드를 입력해 주세요.' : '메일의 인증 코드를 입력해 주세요.'); return }
    const typed = stage === 'code' && purpose === 'reset' ? resetProof(email, token) : null
    if (stage === 'code' && purpose === 'reset') {
      // 6자리도 옛 긴 코드도 아니면 서버에 보내지 않는다(틀린 횟수 5번을 아낀다).
      if (!typed) { setError('메일의 6자리 코드를 입력해 주세요.'); return }
      if ('code' in typed && !typed.email) { setError('비밀번호 찾기 메일을 받은 이메일을 입력해 주세요.'); return }
    }
    if (stage === 'password') {
      // 서버 한도(UTF-8 72바이트)는 화면에 숫자로 보이지 않는다. 넘으면 줄여 달라고만 한다(영문 72자, 한글 24자쯤).
      if (password.length < 12) { setError('새 비밀번호는 12자 이상으로 입력해 주세요.'); return }
      if (!newPasswordValid(password)) { setError('새 비밀번호가 너무 길어요. 조금 줄여 주세요.'); return }
      if (password !== again) { setError('새 비밀번호가 서로 달라요.'); return }
    }
    const controller = new AbortController(); pending.current = controller; setBusy(true)
    try {
      if (stage === 'request') {
        await api.request(purpose, email, controller.signal)
        if (controller.signal.aborted) return
        setCooldown(60); setStage('code'); setToken(''); setAskEmail(false)
        setMessage(purpose === 'reset'
          ? `가입된 이메일이라면 비밀번호 찾기 안내를 보내드려요. 메일의 링크를 열거나, 이 화면에 메일의 6자리 코드를 입력해 주세요. ${SPAM_HINT}`
          : `인증 메일을 보냈어요. 메일의 6자리 코드를 이 화면에 입력해 주세요. ${SPAM_HINT}`)
      } else if (stage === 'code' && purpose === 'reset') {
        await api.validate(typed!, controller.signal)
        if (!controller.signal.aborted) { setProof(typed); setStage('password') }
      } else {
        if (purpose === 'reset') await api.reset(proof!, password, controller.signal)
        else await api.verify(token.trim(), controller.signal)
        if (controller.signal.aborted) return
        setToken(''); setProof(null); setPassword(''); setAgain(''); setStage('done')
        setMessage(purpose === 'reset' ? '비밀번호를 재설정했어요. 모든 기기에서 로그아웃됐으니 새 비밀번호로 로그인해 주세요.' : '이메일 인증이 완료됐어요. 회원가입을 계속해 주세요.')
      }
    } catch (e) {
      if (controller.signal.aborted) return
      setError(e instanceof Error ? e.message : '요청을 완료하지 못했어요.')
      // 보내지 못했거나 너무 자주 요청했으면 서버가 60초 동안 다시 받지 않는다. 버튼에 남은 시간을 보인다.
      if (stage === 'request' && e instanceof MailApiError && (e.code === 'MAIL_FAILED' || e.code === 'RATE_LIMITED')) setCooldown(60)
    } finally { if (!controller.signal.aborted) setBusy(false) }
  }

  function requestAgain() {
    setStage('request'); setToken(''); setProof(null); setPassword(''); setAgain(''); setError(''); setMessage('')
  }

  return <LoginPage title={purpose === 'verify' ? '회원가입 · 이메일 인증' : stage === 'password' ? '비밀번호 재설정' : '비밀번호 찾기'}
    lead={purpose === 'reset' ? stage === 'password' ? '기존 비밀번호와 다른 새 비밀번호를 두 번 입력해 주세요.' : '가입한 이메일로 받은 링크나 6자리 코드로 본인을 확인해요.' : '서버에서 보낸 6자리 코드로 이메일을 확인해요.'}
    submitLabel={stage === 'done' ? purpose === 'verify' && onVerified ? '회원가입 계속하기' : '로그인으로 돌아가기' : busy ? '처리 중…' : stage === 'password' ? '새 비밀번호 저장' : stage === 'code' ? purpose === 'reset' ? '코드 확인' : '인증 코드 확인' : cooldown ? `${cooldown}초 후 다시 요청` : purpose === 'reset' ? '비밀번호 찾기 메일 받기' : '인증 코드 받기'}
    submitDisabled={busy || (stage === 'request' && cooldown > 0)} onSubmit={() => void submit()}
    footer={<>
      {!api.enabledFor(purpose) && <p className="fine mail-pending" role="status">메일 서비스 연결을 준비 중이에요. 잠시 후 다시 시도해 주세요.</p>}
      {appLink && stage === 'password' && <>
        <a className="btn btn-quiet" href={appLink}
          onClick={() => setMessage('앱이 열리면 앱에서 새 비밀번호를 저장해 주세요. 앱이 열리지 않으면 이 화면에서 계속하면 돼요.')}>PoseGood 앱에서 열기</a>
        <p className="fine">PoseGood 데스크톱 앱을 쓰고 있다면 앱에서 이어서 할 수 있어요.</p>
      </>}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert" className="form-error">{error}</p>}
      {stage === 'request' && purpose === 'reset' && <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => { setAskEmail(!email.trim()); setError(''); setMessage(''); setStage('code') }}>이미 받은 6자리 코드 입력</button>}
      {stage !== 'request' && stage !== 'done' && <button type="button" className="btn btn-quiet" disabled={busy} onClick={requestAgain}>{cooldown ? `메일 다시 요청하기 (${cooldown}초 후)` : '메일 다시 요청하기'}</button>}
      {stage !== 'done' && <button type="button" className="btn btn-quiet" disabled={busy} onClick={onBack}>돌아가기</button>}
    </>}>
    {stage === 'request' && <label className="field">이메일<ValidatedInput className="input" name="email" validationLabel="이메일" type="email" required maxLength={254} value={email} disabled={busy} readOnly={purpose === 'verify' && !!onVerified} autoComplete="email" onChange={e => setEmail(e.target.value)} /></label>}
    {stage === 'code' && purpose === 'reset' && askEmail && <label className="field">이메일<ValidatedInput className="input" name="email" validationLabel="이메일" type="email" maxLength={254} value={email} disabled={busy} autoComplete="email" onChange={e => setEmail(e.target.value)} /></label>}
    {stage === 'code' && purpose === 'verify' && <label className="field">6자리 인증 코드<ValidatedInput className="input" name="mail-token" validationLabel="인증 코드" required maxLength={6} pattern="[0-9]{6}" inputMode="numeric" autoComplete="one-time-code" spellCheck={false} value={token} disabled={busy} onChange={e => setToken(e.target.value)} /></label>}
    {/* 128자: 바뀌기 전 메일의 긴 코드도 붙여 넣을 수 있게(계획 0101). 긴 코드는 대소문자를 구분하므로 값은 그대로 두고 보이는 글자만 대문자로. */}
    {stage === 'code' && purpose === 'reset' && <label className="field">메일의 6자리 코드<ValidatedInput className="input input-code" name="mail-token" validationLabel="6자리 코드" required maxLength={128} inputMode="text" autoCapitalize="characters" autoComplete="one-time-code" spellCheck={false} placeholder="예: K7M-4QX" value={token} disabled={busy} onChange={e => setToken(e.target.value)} /></label>}
    {stage === 'password' && <>
      <label className="field">새 비밀번호<ValidatedInput className="input" name="new-password" validationLabel="새 비밀번호" type="password" required minLength={12} maxLength={72} autoComplete="new-password" value={password} disabled={busy} onChange={e => setPassword(e.target.value)} /></label>
      <p className="fine">12자 이상, 기존 비밀번호와 다르게 입력해 주세요.</p>
      <label className="field">새 비밀번호 확인<ValidatedInput className="input" name="password-again" validationLabel="비밀번호 확인" type="password" required minLength={12} maxLength={72} autoComplete="new-password" value={again} disabled={busy} onChange={e => setAgain(e.target.value)} /></label>
    </>}
  </LoginPage>
}
