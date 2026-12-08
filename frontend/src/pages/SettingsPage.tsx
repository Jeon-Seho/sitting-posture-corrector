import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { AppearanceSettings } from '../features/appearance/AppearanceSettings'
import { Segmented, ThumbLayer, useSlidingThumb } from '../components/Segmented'
import { ArrowCounterClockwise, SignOut, UserCircle, Bell, Timer, VideoCamera, SlidersHorizontal, ClockCounterClockwise, Power, GearSix, X } from '../components/icons'
import { postureScore } from '../lib/postureScore'
import { DEFAULT_RULES } from '../data/posture'
import { Card, Switch } from '../components/ui'
import { useDesktopLaunch } from '../features/desktop/useDesktopLaunch'
import { CameraPicker, camerasHidden } from '../features/camera/CameraPicker'
import type { CameraController } from '../hooks/useCamera'
import { activateModal, trapTab } from '../features/dialog/modalFocus'
import { clampVolume, enableSound, lastAudibleVolume, onSoundVolumeChange, playCorrection, setSoundVolume, soundVolume } from '../lib/sound'

const sections = [
  { id: 'appearance', label: '화면', title: '화면 설정', icon: GearSix },
  { id: 'alerts', label: '알림', title: '알림 설정', icon: Bell },
  { id: 'camera', label: '카메라', title: '카메라 설정', icon: VideoCamera },
  { id: 'account', label: '계정', title: '계정 설정', icon: UserCircle },
] as const
export type SettingsSection = (typeof sections)[number]['id']

type CameraChoice = Pick<
  CameraController,
  | 'devices'
  | 'deviceId'
  | 'state'
  | 'mainDeviceId'
  | 'mainMissing'
  | 'chooseMainCamera'
  | 'refreshDevices'
  | 'quality'
  | 'subscribe'
  | 'trackingFps'
  | 'setTrackingFps'
  | 'tryTrackingFps'
>

type Rules = typeof DEFAULT_RULES

/** Three plain choices cover most people; exact sliders stay under "세밀하게 조정". */
const SENSITIVITY: [string, number][] = [
  ['느긋하게', 20],
  ['보통', 30],
  ['꼼꼼하게', 40],
]
const HOLD: [string, number][] = [
  ['3초', 3],
  ['5초', 5],
  ['10초', 10],
]
const REALERT: [string, number][] = [
  ['1분', 60],
  ['2분', 120],
  ['3분', 180],
]

const thresholdFor = (score: number) => Math.round((1 - score / 100) * 100) / 100

function Choice({
  label,
  options,
  value,
  onChange,
  unit,
}: {
  label: string
  options: [string, number][]
  value: number
  onChange: (v: number) => void
  unit: string
}) {
  const custom = !options.some(([, v]) => v === value)
  return (
    <div className="setting-control">
      {custom && <span className="fine">사용자 지정 {value}{unit}</span>}
      <Segmented label={label}>
        {options.map(([name, v]) => (
          <button key={name} aria-pressed={v === value} onClick={() => onChange(v)}>
            {name}
          </button>
        ))}
      </Segmented>
    </div>
  )
}

function Slider({
  name,
  desc,
  value,
  min,
  max,
  step,
  unit,
  onChange,
}: {
  name: string
  desc: string
  value: number
  min: number
  max: number
  step: number
  unit: string
  onChange: (v: number) => void
}) {
  // While dragging only the shown value moves; the rule is saved once when the drag ends (W2 per
  // step sent many requests, 11/16 test). Keyboard arrows save on key release.
  const [draft, setDraft] = useState<number | null>(null)
  const shown = draft ?? value
  const commit = () => {
    if (draft === null) return
    setDraft(null)
    if (draft !== value) onChange(draft)
  }
  return (
    <div className="setting-row">
      <div>
        <div className="setting-name">{name}</div>
        <div className="setting-desc">{desc}</div>
      </div>
      <div className="setting-control">
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={shown}
          onChange={(e) => setDraft(Number(e.target.value))}
          onPointerUp={commit}
          onKeyUp={commit}
          onBlur={commit}
          aria-label={name}
        />
        <span className="slider-value">
          {shown}
          {unit}
        </span>
      </div>
    </div>
  )
}

/** Speaker that draws a slash across itself when muted (waves fade out, slash draws in). */
function SpeakerMark({ muted }: { muted: boolean }) {
  return (
    <svg className={`speaker-mark ${muted ? 'is-muted' : ''}`} viewBox="0 0 24 24" aria-hidden="true">
      <path className="speaker-body" d="M4 9.2h3.6L12.4 5v14l-4.8-4.2H4z" />
      <path className="speaker-wave speaker-wave-1" d="M15.6 9.2a4 4 0 0 1 0 5.6" />
      <path className="speaker-wave speaker-wave-2" d="M18.2 6.6a7.6 7.6 0 0 1 0 10.8" />
      <path className="speaker-slash" d="M3.5 3.5 20.5 20.5" pathLength={1} />
    </svg>
  )
}

/**
 * 알림 소리 크기 설정 (12/08): one line of speaker button (5%), slider (88%) and a number box (7%)
 * that shows the value and takes typing. The speaker mutes (0) and unmutes back to the last
 * volume above 0. Like the rule sliders, it saves once when the drag or typing ends, then plays
 * the alert at the new volume so the user hears what they picked.
 */
function SoundVolume({ onSave }: Readonly<{ onSave?: (volume: number) => void }>) {
  const [volume, setVolume] = useState(soundVolume)
  const [draft, setDraft] = useState<string | null>(null)
  const [dragging, setDragging] = useState<number | null>(null)
  // The account's value can arrive from W1 while this screen is open.
  useEffect(() => onSoundVolumeChange(setVolume), [])
  const shown = dragging ?? volume
  const save = (next: number) => {
    const saved = setSoundVolume(next)
    setVolume(saved)
    onSave?.(saved)
    if (saved === 0) return
    void enableSound().then(playCorrection).catch((caughtError) => {
      console.error('[pages/SettingsPage.tsx:SoundVolume] Operation failed', caughtError)
    })
  }
  const muted = shown === 0
  const commitSlider = () => {
    if (dragging === null) return
    setDragging(null)
    if (dragging !== volume) save(dragging)
  }
  const commitBox = () => {
    if (draft === null) return
    setDraft(null)
    if (draft.trim() === '') return
    const next = clampVolume(Number(draft))
    if (next !== volume) save(next)
  }
  return (
    <div className="setting-row setting-row-stack sound-volume-row">
      <div className="setting-name"><Bell size={24} weight="bold" aria-hidden="true" />알림 소리 크기 설정</div>
      <div className="sound-volume">
        <button
          type="button"
          className="sound-volume-mute"
          aria-pressed={muted}
          aria-label={muted ? '알림 소리 켜기' : '알림 소리 끄기'}
          title={muted ? '소리 켜기' : '소리 끄기'}
          onClick={() => save(muted ? lastAudibleVolume() : 0)}
        >
          <SpeakerMark muted={muted} />
        </button>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={shown}
          onChange={(e) => setDragging(Number(e.target.value))}
          onPointerUp={commitSlider}
          onKeyUp={commitSlider}
          onBlur={commitSlider}
          aria-label="알림 소리 크기"
        />
        <label className="sound-volume-box">
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={100}
            step={1}
            value={draft ?? String(shown)}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitBox}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') { setDraft(null); e.currentTarget.blur() }
            }}
            aria-label="알림 소리 크기 숫자"
          />
          <span aria-hidden="true">%</span>
        </label>
      </div>
    </div>
  )
}

function MainCamera({ camera }: { camera: CameraChoice }) {
  const { devices } = camera
  const hidden = camerasHidden(devices)
  const unnamed = !hidden && devices.some((d) => !d.label)
  const desc =
    devices.length === 0
      ? '연결된 카메라를 찾지 못했어요. 카메라를 꽂은 뒤 다시 찾아 주세요.'
      : hidden
        ? `카메라 ${devices.length}대를 찾았어요. 측정하기에서 카메라를 한 번 켜면 고를 수 있어요.`
        : camera.mainMissing
        ? '저장한 메인 카메라를 찾지 못해 기본 카메라를 쓰고 있어요.'
        : devices.length > 1
          ? '카메라가 여러 대일 때 측정에 쓸 카메라예요. 바꾸면 다음에 켤 때부터 이 카메라를 써요.'
          : '연결된 카메라가 1대예요.'
  return (
    <Row name="메인 카메라" desc={unnamed ? `${desc} 카메라를 한 번 켜면 이름이 보여요.` : desc}>
      <div className="setting-control">
        <CameraPicker camera={camera} />
        <button className="chip" onClick={() => void camera.refreshDevices()}>
          다시 찾기
        </button>
      </div>
    </Row>
  )
}

function Row({ name, desc, children }: { name: string; desc: string; children?: ReactNode }) {
  const Icon = name.includes('카메라') || name.includes('기준 자세') ? VideoCamera
    : name.includes('간격') ? ClockCounterClockwise : name.includes('시간') ? Timer
    : name.includes('민감') ? SlidersHorizontal : name.includes('열기') ? Power : Bell
  return (
    <div className="setting-row">
      <div>
        <div className="setting-name"><Icon size={24} weight="bold" aria-hidden="true" />{name}</div>
        {desc && <div className="setting-desc">{desc}</div>}
      </div>
      {children}
    </div>
  )
}

export function SettingsPage({
  section,
  onSection,
  onClose,
  rules,
  onRules,
  alertsOn,
  onAlerts,
  onSoundVolume,
  serviceMode = false,
  account,
  profile,
  camera,
  error,
  rulesUnavailable = false,
  onRetryRules,
  disabled = false,
}: {
  section: SettingsSection
  onSection: (section: SettingsSection) => void
  onClose: () => void
  camera?: CameraChoice
  serviceMode?: boolean
  rules: Rules
  onRules: (r: Rules) => void
  alertsOn: boolean
  onAlerts: (v: boolean) => void
  /** A signed-in account also saves the alert volume on the server (W2). */
  onSoundVolume?: (volume: number) => void
  account: { name: string; onLogout: () => void }
  profile: ReactNode
  error?: string
  rulesUnavailable?: boolean
  onRetryRules?: () => void
  disabled?: boolean
}) {
  const set = (patch: Partial<Rules>) => onRules({ ...rules, ...patch })
  const desktop = useDesktopLaunch()
  const score = postureScore(rules.threshold)!
  const titleId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const modal = useRef<ReturnType<typeof activateModal> | null>(null)
  const sectionHighlight = useSlidingThumb<HTMLElement>('button[aria-current="true"]')
  const sectionTitle = sections.find(item => item.id === section)?.title
  useLayoutEffect(() => {
    if (dialog.current) modal.current = activateModal(dialog.current, heading.current)
    return () => modal.current?.close()
  }, [])
  useEffect(() => () => modal.current?.restoreFocus(), [])
  useLayoutEffect(() => {
    if (content.current) content.current.scrollTop = 0
  }, [section])

  return (
    <dialog ref={dialog} className="settings-dialog" aria-labelledby={titleId}
      onKeyDown={event => { if (!event.defaultPrevented) trapTab(event) }}
      onCancel={event => { if (event.target === event.currentTarget) { event.preventDefault(); onClose() } }}>
      <div className="settings-dialog-layout">
        <header className="settings-dialog-header">
          <h1 id={titleId} ref={heading} tabIndex={-1}>
            <span className="settings-wide-title">{sectionTitle}</span>
            <span className="settings-compact-title">설정</span>
          </h1>
          <button type="button" className="btn btn-quiet settings-close" aria-label="설정 닫기" onClick={onClose}>
            <X size={20} />
          </button>
        </header>
        <div className="settings-rail">
          <div className="settings-rail-heading" aria-hidden="true">설정</div>
          <nav ref={sectionHighlight.ref} className={`settings-section-nav${sectionHighlight.thumb ? ' has-thumb' : ''}`} aria-label="설정 구역">
            <ThumbLayer thumb={sectionHighlight.thumb} className="nav-thumb settings-section-thumb" />
            {sections.map(({ id, label, icon: Icon }) =>
              <button key={id} type="button" aria-current={id === section ? 'true' : undefined} onClick={() => onSection(id)}>
                <Icon size={21} />{label}
              </button>)}
          </nav>
        </div>
        <div ref={content} className="settings-dialog-content">
          <h2 className="settings-panel-heading">{sectionTitle}</h2>
          {error && <p role="status" className="settings-status">{error}</p>}
          <fieldset className="account-fieldset settings-section" disabled={disabled}>
            {section === 'appearance' && <AppearanceSettings />}
            {section === 'alerts' && <>
              <Card title="알림 방식">
                <Row
                  name="자세 알림"
                  desc=""
                >
                  {serviceMode ? (
                    <span className="badge good">
                      <i className="pip" />
                      켜짐
                    </span>
                  ) : (
                    <Switch checked={alertsOn} onChange={onAlerts} label="교정 알림 사용" />
                  )}
                </Row>
                {desktop.desktop && (
                  <Row
                    name="다른 창을 볼 때 팝업"
                    desc={
                      desktop.desktop
                        ? '앱이 가려져 있거나 최소화돼 있어도 화면 오른쪽 아래 작은 창으로 알려드려요.'
                        : '데스크톱 앱에서 사용할 수 있어요.'
                    }
                  >
                    <Switch
                      checked={desktop.info?.alertPopup !== false && !!desktop.info}
                      onChange={(v) => void desktop.setAlertPopup(v)}
                      label="다른 창을 볼 때 팝업으로 알림"
                      disabled={!desktop.info}
                    />
                  </Row>
                )}
                <SoundVolume onSave={onSoundVolume} />
              </Card>
              {rulesUnavailable ? <Card title="자세 알림 기준">
                <p className="profile-text" role="status">서버의 알림 기준을 불러오지 못했어요.</p>
                {onRetryRules && <button type="button" className="btn btn-quiet settings-rules-retry" onClick={onRetryRules}>다시 시도</button>}
              </Card> : <Card title="자세 알림 기준" note="다음 측정부터 적용돼요.">
                <div className="settings-alert-choices">
                  <div className="settings-choice-card">
                    <strong>알림 민감도</strong>
                    <Choice
                      label="알림 민감도"
                      options={SENSITIVITY}
                      value={score}
                      unit="점"
                      onChange={(v) => set({ threshold: thresholdFor(v) })}
                    />
                  </div>
                  <div className="settings-choice-card">
                    <strong>알림 대기 시간</strong>
                    <Choice
                      label="알림 대기 시간"
                      options={HOLD}
                      value={rules.holdSeconds}
                      unit="초"
                      // The simple setting moves both waits; 세밀하게 조정 sets them apart (11/16 test).
                      onChange={(v) => set({ holdSeconds: v, recoverSeconds: v })}
                    />
                  </div>
                  <div className="settings-choice-card">
                    <strong>재알림 간격</strong>
                    <Choice
                      label="재알림 간격"
                      options={REALERT}
                      value={rules.realertSeconds}
                      unit="초"
                      onChange={(v) => set({ realertSeconds: v })}
                    />
                  </div>
                </div>

                <details className="more">
                  <summary>세밀하게 조정</summary>
                  <div className="more-body">
                    <Slider
                      name="붕괴 확정 지속 시간"
                      desc="이 시간만큼 이어져야 자세 이탈로 확정합니다."
                      value={rules.holdSeconds}
                      min={1}
                      max={10}
                      step={0.5}
                      unit="초"
                      onChange={(v) => set({ holdSeconds: v })}
                    />
                    <Slider
                      name="재알림 간격"
                      desc="같은 이탈이 이어질 때 다시 알리기까지의 최소 간격입니다."
                      value={rules.realertSeconds}
                      min={15}
                      max={180}
                      step={5}
                      unit="초"
                      onChange={(v) => set({ realertSeconds: v })}
                    />
                    <Slider
                      name="정상 복귀 유지 시간"
                      desc="이 시간만큼 바른 자세가 이어져야 복귀로 인정합니다."
                      value={rules.recoverSeconds}
                      min={1}
                      max={10}
                      step={0.5}
                      unit="초"
                      onChange={(v) => set({ recoverSeconds: v })}
                    />
                    <Slider
                      name="자세 점수 알림 기준"
                      desc="자세 점수가 이 값 이하로 이어지면 알립니다. 검증 전 값입니다."
                      value={score}
                      min={5}
                      max={50}
                      step={1}
                      unit="점"
                      onChange={(v) => set({ threshold: thresholdFor(v) })}
                    />
                    <button className="btn btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => onRules(DEFAULT_RULES)}>
                      <ArrowCounterClockwise size={16} weight="bold" className="icon" />
                      기본값으로 되돌리기
                    </button>
                  </div>
                </details>
              </Card>}
            </>}
            {section === 'camera' && <>
              {camera && <Card title="카메라 선택"><MainCamera camera={camera} /></Card>}
              <Card title="기준 자세">
                <Row name="기준 자세는 측정할 때마다 등록해요" desc="「측정하기」를 누르면 먼저 지금 앉은 자세를 3초 동안 기억하고, 그 자세와 비교해 측정해요. 측정이 끝나면 다음 측정에서 새로 등록해요." />
              </Card>

              {desktop.desktop && (
                <Card title="컴퓨터를 켤 때">
                  <Row
                    name="열릴 때 카메라 바로 켜기"
                    desc="자동으로 열렸을 때 카메라를 연결해요. 기준 자세는 한 번 확인해 주세요."
                  >
                    <Switch
                      checked={!!desktop.info?.autoCamera}
                      onChange={(v) => void desktop.setAutoCamera(v)}
                      label="열릴 때 카메라 바로 켜기"
                      disabled={!desktop.info}
                    />
                  </Row>
                </Card>
              )}

            </>}
            {section === 'account' && <>
              <Card className="settings-account-summary">
                <div className="account-row">
                  <span className="avatar" aria-hidden="true">
                    {account.name.trim().slice(0, 1) || '나'}
                  </span>
                  <div>
                    <div className="setting-name">{account.name || '내 계정'}</div>
                  </div>
                  <button className="btn btn-sm btn-quiet" onClick={account.onLogout}>
                    <SignOut size={16} weight="bold" className="icon" />
                    로그아웃
                  </button>
                </div>
              </Card>
              {profile}
              {desktop.desktop && <Card title="앱 시작">
                <Row name="자동으로 PoseGood 열기"
                  desc={desktop.info?.launchAtLoginSupported ? '컴퓨터를 켜면 PoseGood을 열어요.' : '설치된 데스크톱 앱에서 사용할 수 있어요.'}>
                  <Switch checked={!!desktop.info?.launchAtLogin} onChange={v => void desktop.setLaunchAtLogin(v)}
                    label="자동으로 PoseGood 열기" disabled={!desktop.info?.launchAtLoginSupported} />
                </Row>
              </Card>}
            </>}
            {desktop.message && (section === 'camera' || section === 'account' || section === 'alerts') &&
              <p role="status" className="fine">{desktop.message}</p>}
          </fieldset>
        </div>
      </div>
    </dialog>
  )
}
