import { useEffect, useState } from 'react'
import { apiRequest, type ApiErrorKind } from '../platform/api'
import { fromApiProfile, toApiProfile, type ApiProfile, type SocialClient } from '../auth/accountClient'
import { LoginMethodsSection } from './LoginMethodsSection'
import { ConfirmDialog } from '../dialog/ConfirmDialog'
import { validProfileInput } from '../storage/validation'
import { sameSnapshot } from '../storage/serverSnapshots'
import { Card } from '../../components/ui'
import { ArrowLeft } from '../../components/icons'
import type { Profile } from '../storage/types'
import type { Rules } from '../../lib/engine'

type Workspace = { profile: ApiProfile; rules: Rules; preferences: { alerts_on: boolean }; consents: { optional_profile: boolean } }
const messages = Object.fromEntries(['signed_out', 'invalid', 'conflict', 'not_found', 'busy', 'limit', 'server', 'network'].map(k => [k, '변경하지 못했어요. 입력과 서버 연결을 확인해 주세요.'])) as Record<ApiErrorKind, string>
const request = (path: string, method: 'GET' | 'PUT' | 'DELETE' = 'GET', body?: unknown) => apiRequest(path, { method, body }, messages, { retries: 0 })
const editable = (w: Workspace) => ({ profile: w.profile, rules: w.rules, preferences: w.preferences })

/** Mutations always go to the JWT account; a local copy is never presented as a server change. */
export function ServerAccountPage({ blocked, onProfile, onSignedOut, onBusy, social, showDiscord, onPasswordChange, onSettings }: {
  social?: SocialClient
  showDiscord?: boolean
  onPasswordChange?: () => void
  onSettings?: () => void
  blocked: boolean; onProfile: (profile: Profile) => void; onSignedOut: (message: string) => void; onBusy: (busy: boolean) => void
}) {
  const [base, setBase] = useState<Workspace | null>(null)
  const [name, setName] = useState('')
  const [age, setAge] = useState('')
  const [occupation, setOccupation] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  useEffect(() => {
    let live = true
    request('/workspace').then(value => {
      const w = value as Workspace
      if (!live) return
      if (!w?.profile || !w.rules || !w.preferences || !w.consents) throw Error('설정 응답을 확인하지 못했어요.')
      setBase(w); setName(w.profile.name); setAge(w.profile.age === null ? '' : String(w.profile.age)); setOccupation(w.profile.occupation ?? '')
    }).catch((caughtError) => {
      console.error('[features/profile/ServerAccountPage.tsx:ServerAccountPage] Operation failed', caughtError)
      if (live) setMessage('서버 설정을 불러오지 못했어요. 다시 열어 주세요.')
    })
    return () => { live = false }
  }, [])
  const disabled = blocked || busy || !base
  async function run(action: () => Promise<void>) {
    if (disabled) return
    setBusy(true); onBusy(true); setMessage('')
    try { await action() } catch (error) {
      console.error('[features/profile/ServerAccountPage.tsx:run] Operation failed', error)
      setMessage(error instanceof Error ? error.message : '변경하지 못했어요.')
    }
    finally { setBusy(false); onBusy(false) }
  }
  async function save() {
    if (!base) return
    const next: Profile = { name: name.trim(), ...(base.consents.optional_profile ? { ...(age ? { age: Number(age) } : {}), ...(occupation.trim() ? { occupation: occupation.trim() } : {}) } : {}) }
    if (!validProfileInput(next)) throw Error('이름·나이·직업을 확인해 주세요.')
    const latest = await request('/workspace') as Workspace
    if (!sameSnapshot(editable(base), editable(latest))) throw Error('다른 화면에서 설정이 바뀌었어요. 이 화면을 다시 열고 확인해 주세요.')
    const saved = await request('/workspace', 'PUT', { ...editable(latest), profile: toApiProfile(next) }) as Workspace
    setBase(saved); onProfile(fromApiProfile(saved.profile)); setMessage('서버에 저장했어요.')
  }
  const showLoginMethods = !!social && !!(showDiscord || onPasswordChange)

  return <div className="profile-page account-settings">
    <div className="page-head">
      <h1 className="page-title">프로필 설정</h1>
      {onSettings && <button type="button" className="btn btn-quiet" onClick={onSettings}>
        <ArrowLeft size={16} />설정으로
      </button>}
    </div>
    {blocked && <p className="profile-text" role="status">측정을 끝낸 뒤 계정을 변경해 주세요.</p>}
    <div className={`account-settings-grid${showLoginMethods ? ' has-security' : ''}`}>
      <Card title="기본 정보">
        <form className="profile-form" onSubmit={e => { e.preventDefault(); void run(save) }}>
          <label className="field">이름<input className="input" name="serverName" value={name} onChange={e => setName(e.target.value)} required maxLength={30} /></label>
          {base?.consents.optional_profile && <div className="account-profile-fields">
            <label className="field">나이 (선택)<input className="input" type="number" min={14} max={120} value={age} onChange={e => setAge(e.target.value)} /></label>
            <label className="field">직업 (선택)<input className="input" maxLength={80} value={occupation} onChange={e => setOccupation(e.target.value)} /></label>
          </div>}
          <div className="account-profile-actions">
            {message && <p className="fine" role="status">{message}</p>}
            <button className="btn btn-primary" disabled={disabled}>변경 저장</button>
          </div>
        </form>
      </Card>
      {showLoginMethods && <LoginMethodsSection social={social} showDiscord={showDiscord}
        onPasswordChange={onPasswordChange} disabled={blocked || busy} />}
    </div>
    <Card title="회원 탈퇴" className="account-withdrawal">
      <div className="account-withdrawal-body">
        <p className="profile-text">탈퇴하면 30일 뒤 계정과 기록이 삭제됩니다. 탈퇴를 되돌릴 수 없어요.</p>
        <button type="button" className="btn btn-danger" disabled={disabled} onClick={() => setConfirming(true)}>서버 계정 탈퇴</button>
      </div>
    </Card>
    {confirming && <ConfirmDialog
      title="정말 삭제하시겠습니까?"
      confirmLabel="탈퇴"
      disabled={blocked}
      onCancel={() => setConfirming(false)}
      onConfirm={async () => {
        onBusy(true)
        try {
          await request('/auth/account', 'DELETE')
        } finally { onBusy(false) }
        onSignedOut('서버에 탈퇴를 접수했어요.')
      }}
      formatError={(error) => error instanceof Error ? error.message : '탈퇴하지 못했어요.'}
    >
      <p>탈퇴는 되돌릴 수 없고 30일 뒤 계정과 기록이 삭제돼요.</p>
    </ConfirmDialog>}
  </div>
}
