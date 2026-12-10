import { useState, type ReactNode } from 'react'
import { Switch } from '../components/ui'
import { CameraFaultTests } from '../features/developer/CameraFaultTests'
import { CameraFaultPreview } from '../features/developer/CameraFaultPreview'
import { DeveloperPreviewDialog } from '../features/developer/DeveloperPreviewDialog'
import { DeveloperRow } from '../features/developer/DeveloperRow'
import { InteractionPreview } from '../features/developer/DeveloperGroup'
import { TrackingRateCheck } from '../features/camera/TrackingRateCheck'
import { CameraWindowTest } from '../features/developer/CameraWindowTest'
import { AlertPreview } from '../features/desktop/AlertPreview'
import { probeAcceleration, type PerformanceNotice } from '../features/camera/acceleration'
import { PerformanceDialog } from '../features/camera/CameraPerformanceDialog'
import { CAMERA_ERRORS } from '../features/camera/errors'
import type { CameraController } from '../hooks/useCamera'
import { ErrorPage, ERROR_PAGES } from './ErrorPage'
import { desktopBridge } from '../features/desktop/bridge'
import { resetAppDownloadBar } from '../features/desktop/AppDownloadBar'
import { enableSound, playCorrection } from '../lib/sound'
import { AccountFlowPreview, AccountMailStatus } from '../features/auth/AccountFlowPreview'
import { useAppearance } from '../features/appearance/theme'

// Settings-style list: one card per topic, one row per tool (plan 0102).
const GROUPS = { errors: '오류 화면', camera: '카메라', alerts: '알림·연결', account: '계정', appearance: '화면·모션', records: '기록·수집', diagnostics: '실행 정보' } as const
type GroupId = keyof typeof GROUPS
const WEB_ERRORS = [['request', '400번대'], ['server', '500번대'], ['offline', '인터넷 끊김'], ['app', '앱 오류'], ['connecting', '연결 중 (앱)']] as const
const ERROR_LABELS: Record<keyof typeof CAMERA_ERRORS, string> = { unsupported: '지원하지 않는 환경', preparationTimeout: '카메라 열기 시간 초과', trackingRestartTimeout: 'CPU 재준비 시간 초과', modelStalled: '모델 받기 멈춤', videoUnavailable: '영상 준비 실패', disconnected: '연결 끊김', trackingFailed: '추적 실패', permissionDenied: '권한 거부', deviceMissing: '카메라 없음', deviceBusy: '다른 앱에서 사용 중', deviceUnavailable: '선택 카메라 사용 불가', preparationFailed: '카메라 준비 실패', modelOffline: '모델 받기 실패(오프라인)', modelServer: '모델 받기 실패(서버)', modelUnsupported: '모델 실행 실패(브라우저)', aspectUnsupported: '4:3 화면 불가' }
const GRAPHICS_CHOICES = [['probe', '이 기기 실제 확인'], ['cpu', 'CPU 전환 안내'], ['limited', '가속 제한 안내'], ['unknown', '가속 확인 불가 안내']] as const
type GraphicsChoice = typeof GRAPHICS_CHOICES[number][0]

function Group({ id, children }: { id: GroupId; children: ReactNode }) {
  return <section className="card dev-group-card" data-dev-section={id} aria-labelledby={`dev-heading-${id}`}>
    <h2 className="dev-group-title" id={`dev-heading-${id}`}>{GROUPS[id]}</h2>
    {children}
  </section>
}

export function DeveloperToolsPage({ camera, hasHistory, onHasHistory, onCollect, onCamera, onSettings, onRecords, onCalendar }: {
  camera: CameraController; hasHistory: boolean; onHasHistory: (enabled: boolean) => void; onCollect: () => void
  onCamera: () => void; onSettings: () => void; onRecords: () => void; onCalendar: () => void
}) {
  const desktop = !!desktopBridge()
  const appearance = useAppearance()
  const connectingUrl = `/offline.html?${new URLSearchParams({ mode: appearance.mode, accent: appearance.accent })}`
  const [simulation, setSimulation] = useState<PerformanceNotice | null>(null)
  const [notice, setNotice] = useState<PerformanceNotice | null>(null)
  const [selectedError, setSelectedError] = useState<keyof typeof CAMERA_ERRORS>('permissionDenied')
  const [graphics, setGraphics] = useState<GraphicsChoice>('probe')
  const [errorPreview, setErrorPreview] = useState<keyof typeof CAMERA_ERRORS | null>(null)
  const [accountPreview, setAccountPreview] = useState(false)
  const [interaction, setInteraction] = useState(false)
  const [webError, setWebError] = useState<typeof WEB_ERRORS[number][0]>('server')
  const [webErrorPreview, setWebErrorPreview] = useState(false)
  const [silentKind, setSilentKind] = useState<'measure_offline' | 'measure_server'>('measure_offline')
  const [silentPreview, setSilentPreview] = useState(false)
  const [renderFailure, setRenderFailure] = useState(false)
  if (renderFailure) throw new Error('Synthetic developer test: screen rendering failure')
  const openGraphics = () => graphics === 'probe' ? setNotice(probeAcceleration()) : setSimulation(graphics)
  const webErrorTitle = webError === 'connecting' ? '연결하는 중이에요' : ERROR_PAGES[webError].title
  return <div className="developer-page">
    <div className="page-head"><div><h1 className="page-title">개발자 도구</h1><p className="page-desc">표시가 없는 항목은 합성 미리보기라 실제 상태를 바꾸지 않아요. <span className="dev-real">실제</span> 항목은 실제 화면·장치를 써요.</p></div></div>
    <div className="dev-groups">
      <Group id="errors">
        <DeveloperRow name="웹 오류 화면" description={`고른 오류를 같은 그림·설명으로 재현해요 · ${webErrorTitle}`}>
          <select className="dev-row-select" aria-label="웹 오류 종류" value={webError} onChange={event => setWebError(event.target.value as typeof webError)}>{WEB_ERRORS.map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}</select>
          <button className="btn btn-sm dev-go" aria-label="웹 오류 화면 재현" onClick={() => setWebErrorPreview(true)}>재현</button>
          {webError === 'app' && <button className="btn btn-sm" aria-label="앱 오류 실제 재현" onClick={() => setRenderFailure(true)}>렌더링 예외</button>}
        </DeveloperRow>
        <DeveloperRow name="실제 오류 페이지" real description="고른 오류의 실제 페이지로 이동해요. 홈으로 돌아가 복구할 수 있어요.">
          <button className="btn btn-sm dev-go" aria-label="실제 오류 페이지로 이동" onClick={() => window.location.assign(webError === 'connecting' ? connectingUrl : `/error/${webError}`)}>이동</button>
        </DeveloperRow>
      </Group>
      <Group id="camera">
        <DeveloperRow name="GPU·CPU 복구 흐름" description="준비부터 복구까지 사용자 화면으로 재현해요."><CameraFaultTests compact /></DeveloperRow>
        <DeveloperRow name="카메라 오류 안내" description="고른 오류의 사용자 안내 화면을 열어요.">
          <select className="dev-row-select" aria-label="카메라 오류 상황" value={selectedError} onChange={event => setSelectedError(event.target.value as keyof typeof CAMERA_ERRORS)}>{Object.entries(ERROR_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
          <button className="btn btn-sm dev-go" aria-label="카메라 오류 안내 재현" onClick={() => setErrorPreview(selectedError)}>재현</button>
        </DeveloperRow>
        <DeveloperRow name="그래픽 가속 안내" description="이 기기의 가속을 실제로 확인하거나 안내 팝업을 재현해요.">
          <select className="dev-row-select" aria-label="그래픽 가속 안내" value={graphics} onChange={event => setGraphics(event.target.value as GraphicsChoice)}>{GRAPHICS_CHOICES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
          <button className="btn btn-sm dev-go" aria-label="그래픽 가속 안내 열기" onClick={openGraphics}>열기</button>
        </DeveloperRow>
        <DeveloperRow name="실제 카메라" real description={`${camera.state} · ${camera.metrics.delegate} · ${camera.metrics.fps.toFixed(1)} FPS · 추론 ${camera.metrics.inferenceMs.toFixed(1)} ms`}>
          <button className="btn btn-sm dev-go" aria-label="측정하기로 이동" onClick={onCamera}>측정하기로</button>
        </DeveloperRow>
        <DeveloperRow name="추적 속도·떨림 점검" real description="카메라를 켠 뒤 속도를 고르거나 떨림을 점검해요."><TrackingRateCheck camera={camera} /></DeveloperRow>
        <CameraWindowTest />
      </Group>
      <Group id="alerts">
        <AlertPreview />
        <DeveloperRow name="알림 소리" real description="자세가 흐트러졌을 때 나는 소리를 실제와 같은 방법으로 들려줘요.">
          <button className="btn btn-sm dev-go" aria-label="알림 소리 들어 보기" onClick={() => { void enableSound().then(playCorrection) }}>들어 보기</button>
        </DeveloperRow>
        <DeveloperRow name="측정 중 응답 없음" description="측정 중 인터넷이 끊기거나 서버 응답이 5초 넘게 없을 때 측정 화면을 덮는 안내예요. 30초가 지나면 측정을 마쳐요.">
          <select className="dev-row-select" aria-label="응답 없음 종류" value={silentKind} onChange={event => setSilentKind(event.target.value as typeof silentKind)}><option value="measure_offline">인터넷 끊김</option><option value="measure_server">서버 응답 없음</option></select>
          <button className="btn btn-sm dev-go" aria-label="측정 중 응답 없음 재현" onClick={() => setSilentPreview(true)}>재현</button>
        </DeveloperRow>
      </Group>
      <Group id="account">
        <DeveloperRow name="계정 메일 흐름" description={<>비밀번호 찾기·이메일 인증·Discord 연결을 합성 응답으로 점검해요.<AccountMailStatus /></>}>
          <button className="btn btn-sm dev-go" aria-label="계정 메일 흐름 열기" onClick={() => setAccountPreview(true)}>열기</button>
        </DeveloperRow>
      </Group>
      <Group id="appearance">
        {!desktop && <DeveloperRow name="앱 다운로드 줄" real description="이번 접속에서 닫은 상단 「앱 다운로드」 줄을 다시 보여요. 앱에서는 나오지 않아요.">
          <button className="btn btn-sm dev-go" aria-label="앱 다운로드 줄 다시 보기" onClick={resetAppDownloadBar}>다시 보기</button>
        </DeveloperRow>}
        <DeveloperRow name="앱 테마·아이콘" real description={`설정의 화면 꾸미기에서 바꿔요 · 지금 ${appearance.mode} · ${appearance.accent}`}>
          <button className="btn btn-sm dev-go" aria-label="화면 꾸미기로 이동" onClick={onSettings}>화면 꾸미기로</button>
        </DeveloperRow>
        <DeveloperRow name="준비 단계·차트·설명" description="실제 부품으로 움직임과 설명 표시를 확인해요.">
          <button className="btn btn-sm dev-go" aria-label="준비 단계·차트·설명 열기" onClick={() => setInteraction(true)}>열기</button>
        </DeveloperRow>
      </Group>
      <Group id="records">
        <DeveloperRow name="발표용 예시 기록" description="최신 KST 날짜 · 현재 기록 형식 · 오늘의 짧은 측정을 오늘·기록 화면에 보여 줘요.">
          <Switch checked={hasHistory} onChange={onHasHistory} label="발표용 예시 기록 표시" />
        </DeveloperRow>
        <DeveloperRow name="예시 화면" real description="예시 기록을 켜고 실제 화면으로 이동해요.">
          <button className="btn btn-sm dev-go" aria-label="예시 오늘 화면 열기" onClick={() => { onHasHistory(true); onRecords() }}>오늘</button>
          <button className="btn btn-sm dev-go" aria-label="예시 기록·달력 열기" onClick={() => { onHasHistory(true); onCalendar() }}>기록·달력</button>
        </DeveloperRow>
        <DeveloperRow name="자세 데이터 수집 (/dev)" real description={`카메라·수치 그래프·리플레이로 관측하고 JSON으로 내려받아요. ${desktop ? '현재 창에서' : '새 탭에서'} 열어요.`}>
          <a className={`btn btn-sm ${desktop ? 'dev-go' : 'dev-out'}`} href="/dev" target={desktop ? '_self' : '_blank'} rel="noopener noreferrer" aria-label="자세 데이터 수집 열기 (/dev)">{desktop ? '열기' : '새 탭'}</a>
        </DeveloperRow>
        <DeveloperRow name="기존 CSV 수집" real description="자세 종류와 촬영 길이를 고르는 이전 수집 도구예요.">
          <button className="btn btn-sm dev-go" aria-label="기존 CSV 수집 열기" onClick={onCollect}>열기</button>
        </DeveloperRow>
      </Group>
      <Group id="diagnostics">
        <dl className="dev-runtime"><dt>판정</dt><dd>서버 판정 · 기준 자세 REST 등록</dd><dt>관절 추출</dt><dd>MediaPipe Pose · 기기 내 처리</dd><dt>전송</dt><dd>관절 좌표 · 서버에서 계산</dd><dt>복구 테스트</dt><dd>합성 오류 사용 · 실제 카메라와 서버 세션은 변경하지 않음</dd></dl>
      </Group>
    </div>
    {simulation && <CameraFaultPreview scenario="fallback" performance={simulation === 'limited' || simulation === 'unknown' ? simulation : undefined} onClose={() => setSimulation(null)} />}
    {notice && <PerformanceDialog notice={notice} preview onDismiss={() => setNotice(null)} />}
    {errorPreview && <CameraFaultPreview scenario="failed" errorKey={errorPreview} onClose={() => setErrorPreview(null)} />}
    {accountPreview && <DeveloperPreviewDialog title="계정 메일 흐름 · 합성 점검" onClose={() => setAccountPreview(false)}><AccountFlowPreview onClose={() => setAccountPreview(false)} /></DeveloperPreviewDialog>}
    {interaction && <DeveloperPreviewDialog title="준비 단계·차트·설명" onClose={() => setInteraction(false)}><InteractionPreview /></DeveloperPreviewDialog>}
    {silentPreview && <DeveloperPreviewDialog title="측정 중 응답 없음" onClose={() => setSilentPreview(false)}><ErrorPage kind={silentKind} onClose={() => setSilentPreview(false)} /></DeveloperPreviewDialog>}
    {webErrorPreview && <DeveloperPreviewDialog title="웹 오류 페이지" onClose={() => setWebErrorPreview(false)}>{webError === 'connecting' ? <iframe className="dev-connecting-preview" title="앱 연결 중 화면" src={connectingUrl} /> : <ErrorPage kind={webError} status={webError === 'request' ? 400 : webError === 'server' ? 503 : null} at={Date.now()} recordsSafe onClose={() => setWebErrorPreview(false)} />}</DeveloperPreviewDialog>}
  </div>
}
