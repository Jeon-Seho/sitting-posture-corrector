import { useMemo, useState } from 'react'
import { MailAccessPage } from './MailAccessPage'
import { SocialAccountLinkPage, type SocialLinkClient } from './SocialAccountLinkPage'
import { MAIL_RULES, MailApiError, accountMailApi, type MailApi, type ResetProof } from './mailApi'

/** 실제 계정 화면 재사용. 모든 응답은 명시적인 합성 값이며 네트워크를 호출하지 않는다. */
export function AccountFlowPreview({ onClose }: { onClose: () => void }) {
  const [flow, setFlow] = useState<'reset' | 'verify' | 'social'>('reset')
  const [expired, setExpired] = useState(false)
  const [sendFails, setSendFails] = useState(false)
  const [tooMany, setTooMany] = useState(false)
  const [result, setResult] = useState('')
  const api = useMemo((): MailApi => ({
    enabledFor: () => true,
    request: async () => {
      if (tooMany) throw new MailApiError('RATE_LIMITED', '요청이 많아요. 버튼에 보이는 시간이 지나면 다시 요청할 수 있어요.', 90)
      if (sendFails) throw new MailApiError('MAIL_FAILED', '지금은 메일을 보낼 수 없어요. 잠시 후 다시 시도해 주세요.', MAIL_RULES.resendSeconds)
    },
    // 서버처럼 이유를 나누지 않는 410 하나. 틀린 횟수는 화면이 센다.
    validate: async (proof: ResetProof) => { if (expired || proof.code !== 'K7M4QX') throw new MailApiError('INVALID_CODE', '코드가 맞지 않거나 만료됐어요.') },
    verify: async (code: string) => { if (expired || code !== 'P3W9KD') throw new MailApiError('INVALID_CODE', '인증 코드가 맞지 않거나 만료됐어요.') },
    reset: async (_proof: ResetProof, password: string) => { if (password === 'synthetic-old-password') throw new MailApiError('PASSWORD_REUSED', '기존 비밀번호와 다른 새 비밀번호를 입력해 주세요.') },
  }), [expired, sendFails, tooMany])
  const social = useMemo(() => ({
    linkDraft: async () => ({ provider: 'discord', email: 'synthetic@example.test', verified: false }),
    verifyLink: async () => {},
    confirmLink: async () => ({ user_id: 'synthetic', email: 'synthetic@example.test', profile: { name: '합성 사용자', age: null, occupation: null } }),
    cancelLink: async () => {},
  }) satisfies SocialLinkClient, [])
  return <>
    <p className="fine">합성 화면 점검 · 실제 메일 발송/계정 연결 없음. 가입 코드 P3W-9KD, 찾기 코드 K7M-4QX(5번 틀리면 재전송 필요), 이전 비밀번호 synthetic-old-password. 재전송 60초·코드 5분은 실제와 같이 센다.</p>
    <div className="dev-tool-actions">{(['reset', 'verify', 'social'] as const).map(id => <button className="chip" key={id} aria-pressed={flow === id} onClick={() => { setFlow(id); setResult('') }}>{id === 'reset' ? '비밀번호 찾기' : id === 'verify' ? '이메일 인증' : 'Discord 연결'}</button>)}
      <label><input type="checkbox" checked={expired} onChange={e => setExpired(e.target.checked)} />만료 응답</label>
      <label><input type="checkbox" checked={sendFails} onChange={e => setSendFails(e.target.checked)} />발송 실패 응답</label>
      <label><input type="checkbox" checked={tooMany} onChange={e => setTooMany(e.target.checked)} />요청 많음 응답(90초)</label>
    </div>
    {result ? <p role="status">{result}</p> : flow === 'social' ? <SocialAccountLinkPage social={social} onComplete={() => setResult('합성 연결·로그인 완료')} onCancel={onClose} onFindPassword={() => setFlow('reset')} /> : <MailAccessPage key={flow} purpose={flow} initialEmail="synthetic@example.test" api={api} onBack={onClose} onVerified={flow === 'verify' ? () => setResult('합성 인증 완료') : undefined} />}
  </>
}

export function AccountMailStatus() {
  return <p className="fine">빌드 설정 · 비밀번호 찾기 {accountMailApi.enabledFor('reset') ? '켜짐' : '꺼짐'} · 이메일 인증 {accountMailApi.enabledFor('verify') ? '켜짐' : '꺼짐'}</p>
}
