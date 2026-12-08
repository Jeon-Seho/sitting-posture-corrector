import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, CheckCircle, WarningCircle, X } from '../components/icons'
import type { CameraController } from '../hooks/useCamera'
import type { CollectionController } from '../hooks/useCollection'
import { SetupPage } from '../pages/SetupPage'
import { DeveloperToolsPage } from '../pages/DeveloperToolsPage'
import { SettingsPage, type SettingsSection } from '../pages/SettingsPage'
import { kstDay } from '../lib/kst'
import { exampleRecords } from '../data/exampleRecords'
import { CollectionPage } from '../pages/CollectionPage'
import { CameraWindow } from '../features/camera/CameraWindow'
import { useLaunchAutomation } from '../features/desktop/useLaunchAutomation'
import { useServerToday } from '../features/platform/serverClock'
import { LocalHistory } from '../features/history/LocalHistory'
import { RecordCalendarPage } from '../features/history/RecordCalendarPage'
import { LiveSessionPage } from '../features/session/live/LiveSessionPage'
import type { useSessionPersistence } from '../features/session/useSessionPersistence'
import type { ServiceSession } from '../features/session/types'
import type { LocalWorkspace } from '../features/storage/useLocalWorkspace'
import type { Rules } from '../lib/engine'
import { historyFor } from '../lib/history'
import { daySessionNumber, sessionLabel } from '../lib/sessionNumber'
import { summary } from '../lib/serviceStore'
import { AppSidebar } from './AppSidebar'
import { ErrorPage, useOfflineArt } from '../pages/ErrorPage'
import { PAGE_ERROR_SCREENS, retryPageErrors, useOnline, usePageErrors, type PageErrorSource } from '../features/connection/pageError'
import { RecordsDownNotice } from '../features/connection/RecordsDownNotice'
import { CAMERA_PAGES, resolvePage, type Page, type Tab } from './navigation'

type Props = {
  developer?: boolean
  camera: CameraController
  collection: CollectionController
  workspace: LocalWorkspace
  persistence: ReturnType<typeof useSessionPersistence>
  session: ServiceSession | null
  page: Page
  error: string
  measuring: boolean
  go: (page: Page) => void
  openCollection: () => void
  logout: () => void
  saveRules: (rules: Rules) => void
  saveDemoPreference: (enabled: boolean) => void
  storageNotice: ReactNode
  settingsSection: SettingsSection | null
  onSettingsSection: (section: SettingsSection | null) => void
  profilePage: ReactNode
  alertsOn?: boolean
  onAlerts?: (enabled: boolean) => void
  /** Server accounts: the alert volume picked in 설정 → 알림 also goes to W2. */
  onSoundVolume?: (volume: number) => void
  settingsDisabled?: boolean
  /** Clears the floating notice (auto after a few seconds, or with its close button). */
  onClearError?: () => void
  /** Server accounts only: a screen whose data did not load, or no internet, shows an error page. */
  pageErrors?: boolean
}

const NOTICE_MS = 6000

/** Problems get the warm warning icon; greetings and confirmations get the check. */
function noticeTone(text: string) {
  return /못했|못 했|실패|없어요|없습니다|확인해 주세요|마친 뒤|다시 시도|오류|할 수 없/.test(text) ? 'is-warn' : 'is-ok'
}

/** The local prototype and signed-in account share measurement/history presentation. */
export function ServiceScreens({
  developer = false,
  camera,
  collection,
  workspace,
  persistence,
  session,
  page,
  error,
  measuring,
  go,
  openCollection,
  logout,
  saveRules,
  saveDemoPreference,
  storageNotice,
  settingsSection,
  onSettingsSection,
  profilePage,
  alertsOn = true,
  onAlerts = () => {},
  onSoundVolume,
  settingsDisabled = false,
  onClearError,
  pageErrors: showPageErrors = false,
}: Props) {
  const { profile, records, rules, showDemo } = workspace
  const view = resolvePage((page === 'developer' || page === 'collection') && !developer ? 'home' : page, measuring)
  // 발표용 예시 기록: the same 기록·달력 screens, fed with fixed example records (never stored).
  const serverDay = useServerToday()
  const example = useMemo(() => {
    if (!showDemo) return null
    const reference = serverDay === kstDay(Date.now()) ? new Date() : new Date(`${serverDay}T23:59:59+09:00`)
    return exampleRecords(reference)
  }, [showDemo, serverDay])
  const shownRecords = example ?? records
  const today = summary(historyFor(records, 'all', 'today', serverDay))
  // Never over a measurement: it has its own pause and no-answer screens (frontend README 「오류 안내 페이지」).
  const online = useOnline()
  const failed = usePageErrors()
  const source = (Object.keys(PAGE_ERROR_SCREENS) as PageErrorSource[]).find(s => failed[s] && PAGE_ERROR_SCREENS[s].includes(view))
  const pageError = source ? failed[source] : undefined
  const errorKind = !showPageErrors || measuring || view === 'session' ? null
    : !online ? 'offline' : pageError && pageError.kind !== 'offline' ? pageError.kind : null
  const shown = errorKind ? null : view
  // The result's 「다시 측정」: 측정하기 starts by itself once ready; any other way out forgets it.
  const [measureAgain, setMeasureAgain] = useState(false)
  useEffect(() => {
    if (view !== 'setup' || settingsSection) setMeasureAgain(false)
  }, [view, settingsSection])
  useOfflineArt(showPageErrors)
  const wasOnline = useRef(online)
  useEffect(() => {
    if (online && !wasOnline.current) retryPageErrors()
    wasOnline.current = online
  }, [online])
  useLaunchAutomation({ camera, ready: !measuring && shown === 'setup' })
  // Each screen opens at its top instead of inheriting the previous tab's scroll.
  const main = useRef<HTMLElement>(null)
  useEffect(() => {
    if (main.current) main.current.scrollTop = 0
  }, [view])
  useEffect(() => {
    if (!error || !onClearError) return
    const timer = setTimeout(onClearError, NOTICE_MS)
    return () => clearTimeout(timer)
  }, [error, onClearError])

  function openTab(tab: Tab) {
    if (tab === 'developer') { if (developer) go('developer') }
    else if (tab === 'measure') go(measuring ? 'session' : 'setup')
    else go(tab === 'records' ? 'dashboard' : tab === 'calendar' ? 'calendar' : 'settings')
  }

  return (
    <div className="shell">
      <video
        ref={camera.videoRef}
        className="capture-source"
        muted
        playsInline
        disablePictureInPicture
        aria-hidden="true"
      />
      <AppSidebar
        developer={developer}
        page={settingsSection ? (settingsSection === 'account' ? 'profile' : 'settings') : view}
        measuring={measuring}
        go={openTab}
        onLogout={logout}
        onProfile={() => go('profile')}
        name={profile?.name ?? ''}
        today={{ rate: today.rate, valid: today.valid }}
        onToday={() => go('dashboard')}
      />
      <main ref={main} className="main service-main">
        {storageNotice}
        {errorKind && (
          <ErrorPage
            inline
            kind={errorKind}
            status={pageError?.status}
            at={pageError?.at}
            recordsSafe={source === 'records'}
            onRetry={errorKind === 'offline' ? retryPageErrors : pageError?.retry}
          />
        )}
        {/* A short notice goes first; the record-check card comes back after it (same place). */}
        <RecordsDownNotice
          failure={failed.records}
          shown={showPageErrors && online && !measuring && !errorKind && !error && !settingsSection && !PAGE_ERROR_SCREENS.records.includes(view)}
        />
        {error && !errorKind && !settingsSection && (
          <p role="status" className={`service-notice ${noticeTone(error)}`}>
            {noticeTone(error) === 'is-warn' ? (
              <WarningCircle size={20} weight="fill" className="icon" />
            ) : (
              <CheckCircle size={20} weight="fill" className="icon" />
            )}
            <span>{error}</span>
            {onClearError && (
              <button className="snack-close" aria-label="알림 닫기" onClick={onClearError}>
                <X size={16} weight="bold" />
              </button>
            )}
          </p>
        )}
        {shown === 'dashboard' && (
          <LocalHistory
            records={shownRecords}
            example={!!example}
            measuring={measuring}
            onStart={() => go(measuring ? 'session' : 'setup')}
            onCalendar={() => go('calendar')}
          />
        )}
        {shown === 'calendar' && (
          <RecordCalendarPage
            records={shownRecords}
            example={!!example}
          />
        )}
        {shown === 'collection' && (
          <>
            <div className="page-actions">
              <button className="btn btn-sm" onClick={() => go('settings')}>
                <ArrowLeft size={16} weight="bold" className="icon" />
                설정으로
              </button>
            </div>
            <CollectionPage camera={camera} collection={collection} />
          </>
        )}
        {shown === 'setup' && (
          <SetupPage
            camera={camera}
            onStart={persistence.start}
            measuring={measuring}
            startWhenReady={measureAgain}
            onOpenSession={() => go('session')}
            blocked={developer
              ? '개발자 계정은 화면 확인용이에요. 서버 측정은 일반 계정으로 로그인해 주세요.'
              : !workspace.canWrite ? '저장소 안내를 확인해 주세요. 이 탭에서는 새 측정을 시작할 수 없어요.' : null}
          />
        )}
        {session && (
          <section className="session-slot" hidden={view !== 'session'}>
            <LiveSessionPage
              key={session.id}
              session={session}
              camera={camera}
              alertsOn={alertsOn}
              onDashboard={() => go('dashboard')}
              onPrepare={() => go('setup')}
              onMeasureAgain={() => { setMeasureAgain(true); go('setup') }}
              // A new measurement at once; back to 측정하기 when the camera or posture needs attention.
              onRetry={() => { if (!persistence.start()) go('setup') }}
              service={{
                active: view === 'session',
                onEnded: persistence.finish,
                sessionLabel: sessionLabel(
                  session.startedAt,
                  daySessionNumber(
                    records.filter((record) => record.id !== session.id).map((record) => record.startedAt),
                    session.startedAt,
                  ),
                ),
              }}
            />
          </section>
        )}
        {developer && shown === 'developer' && <DeveloperToolsPage camera={camera} hasHistory={showDemo} onHasHistory={saveDemoPreference} onCollect={openCollection} onCamera={() => go('setup')} onSettings={() => go('settings')} onRecords={() => go('dashboard')} onCalendar={() => go('calendar')} />}
      </main>
      {settingsSection && <SettingsPage
        section={settingsSection}
        onSection={onSettingsSection}
        onClose={() => onSettingsSection(null)}
        serviceMode
        rules={rules}
        onRules={saveRules}
        alertsOn={alertsOn}
        onAlerts={onAlerts}
        onSoundVolume={onSoundVolume}
        account={{ name: profile?.name ?? '', onLogout: logout }}
        profile={profilePage}
        camera={camera}
        disabled={settingsDisabled}
        error={error}
        rulesUnavailable={showPageErrors && !measuring && (!online || !!failed.rules)}
        onRetryRules={online ? failed.rules?.retry : undefined}
      />}
      <CameraWindow
        camera={camera}
        floating={!CAMERA_PAGES.includes(view)}
        onExpand={() => go(measuring ? 'session' : 'setup')}
        measuring={measuring}
      />
    </div>
  )
}
