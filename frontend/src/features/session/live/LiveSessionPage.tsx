import { useEffect, useState } from 'react'
import { ChartBar, Pause, Play, SpeakerHigh, SpeakerSlash, Stop, WarningCircle } from '../../../components/icons'
import { ThemeIllustration } from '../../appearance/ThemeIllustration'
import type { CameraController } from '../../../hooks/useCamera'
import { CameraStage } from '../../../components/CameraStage'
import { Ring } from '../../../components/Ring'
import { Card, Ledger, Meter, Stat } from '../../../components/ui'
import { postureScore } from '../../../lib/postureScore'
import { formatClock, formatDuration, formatPercent, formatRate } from '../../../lib/stats'
import { ErrorPage } from '../../../pages/ErrorPage'
import { EventTable } from '../SessionEvents'
import { collapseEvents } from './events'
import type { LiveState } from './LiveSession'
import type { SocketLike } from './LiveSession'
import { INPUT_PAUSED_NOTICE, ROLLED_OVER, useLiveSession, type LiveSessionDescriptor, type LiveSessionService } from './useLiveSession'

/**
 * 「측정 종료」 to the result (`closed`, or S4 after at most 5 s): a spinner over the camera area
 * only, so the rest of the app stays as it was. The stage buttons are locked meanwhile (plan 0059 4⑤).
 */
export function EndingNotice({ open }: { open: boolean }) {
  if (!open) return null
  return (
    <div className="stage-saving" role="status" aria-busy="true">
      <span className="saving-spinner" aria-hidden="true" />
      <strong>측정 결과를 저장하고 있어요</strong>
      <span>저장되면 바로 결과를 보여 드려요.</span>
    </div>
  )
}

/** Past this, the connecting notice says it is taking longer than usual (it still waits). */
export const CONNECTING_SLOW_MS = 10_000
/** The connecting notice stays at least this long so a fast server does not make it flash. */
export const CONNECTING_MIN_MS = 1_000

/**
 * From 「측정 시작」 until the server's first judgement: S1, the WebSocket and the first interval's
 * round trip. Until then nothing on the stage is the server's yet, so the 「판정 불가」 box would be
 * misleading (11/20 test). A pause or the end shows its own screen instead.
 */
export function connecting(state: LiveState | null, phase: string) {
  if (!state || phase === 'creating' || phase === 'connecting') return true
  return phase === 'running' && !state.observation
}

/**
 * The connecting overlay: shown while `active`, for at least `CONNECTING_MIN_MS`, and `slow` once
 * it has been up for `CONNECTING_SLOW_MS`. Waits for the real result; no fixed delay.
 */
export function useConnectingNotice(active: boolean) {
  const [since, setSince] = useState<number | null>(() => (active ? Date.now() : null))
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (active) {
      if (since === null) setSince(Date.now())
      return
    }
    if (since === null) return
    const hide = setTimeout(() => { setSince(null); setSlow(false) }, Math.max(0, since + CONNECTING_MIN_MS - Date.now()))
    return () => clearTimeout(hide)
  }, [active, since])
  useEffect(() => {
    if (since === null || !active) return
    const timer = setTimeout(() => setSlow(true), Math.max(0, since + CONNECTING_SLOW_MS - Date.now()))
    return () => clearTimeout(timer)
  }, [since, active])
  return { open: since !== null, slow }
}

/** The 「연결하는 중이에요」 art (hourglass, as in the desktop app's connecting page) over the camera area. */
export function ConnectingNotice({ open, slow }: { open: boolean; slow: boolean }) {
  if (!open) return null
  return (
    <div className="stage-saving stage-connecting" role="status" aria-busy="true">
      <ThemeIllustration kind="error-504" className="connecting-art" width={240} height={180} />
      <strong>{slow ? '평소보다 오래 걸리고 있어요' : '연결하는 중이에요'}</strong>
      <span>{slow ? '서버의 첫 판정을 기다리고 있어요. 잠시만 더 기다려 주세요.' : '잠시만 기다려 주세요.'}</span>
    </div>
  )
}

export type LiveSessionPageProps = {
  session: LiveSessionDescriptor
  camera: CameraController
  service: LiveSessionService
  alertsOn?: boolean
  onDashboard: () => void
  onPrepare: () => void
  /** 「지금은 측정을 시작할 수 없어요」 → 「다시 시도」: start a new measurement right away. */
  onRetry?: () => void
  /** The result's 「다시 측정」: 측정하기 that starts by itself once the camera is ready (11/17). */
  onMeasureAgain?: () => void
  openSocket?: (url: string) => SocketLike
}

/**
 * The 「연결 상태」 line. After 「측정 종료」 a `stalled` (kafka mode, saving over 5 s) is not shown:
 * the app moves on at 5 s and the result screen says why (`lateResult`).
 */
export const STALLED_NOTICE = '서버에 문제가 생겨 잠시 분석을 멈췄어요. 측정은 계속돼요.'

export function connectionText(phase: string, stalled: boolean) {
  if (phase === 'ending') return '측정 결과를 저장하고 있어요.'
  return stalled ? STALLED_NOTICE : '0.5초마다 관절 좌표를 서버로 보내요. 영상은 보내지 않아요.'
}

/**
 * 「측정 종료」 got no `closed` within 5 s and the server has not confirmed the end either: say so
 * honestly. The record stays pending and R1 (every 15 s while not measuring) confirms it later.
 */
export function lateResult(state: Pick<LiveState, 'late' | 'events'> | null) {
  return !!state?.late && !state.events.some((e) => e.kind === 'session_ended')
}

export function headline(state: LiveState | null, phase: string) {
  if (!state || phase === 'creating' || phase === 'connecting') return '서버에 연결하고 있어요'
  if (phase === 'ending') return '측정을 마무리하고 있어요'
  if (phase === 'failed') return '측정을 시작하지 못했어요'
  if (phase === 'paused') return state.sending === 'away' ? '카메라 영상을 기다리고 있어요' : '쉬는 중'
  if (awaitingFirstResult(state)) return '자세를 똑바로 해주세요'
  if (!state.placeable || !state.observation?.valid) return '자세를 확인할 수 없어요'
  if (state.alerting) return '자세가 흐트러졌어요'
  return state.observation.posture === 'bad' ? '자세가 흐트러지고 있어요' : '바른 자세예요'
}

/**
 * The person is in view but the server's first judgement has not come yet (the first interval's
 * round trip), so this is not 「cannot be judged」.
 */
export function awaitingFirstResult(state: LiveState | null) {
  return !!state?.placeable && !state.observation
}

/**
 * Score ring colour follows the score it draws: the server's momentary `posture` (bad = score
 * under 30 at threshold 0.7), red while that bad posture is a confirmed collapse. A recovering
 * score during the confirmed alert is not red. The app sets no score bands (ADR 0021).
 */
export function ringColor(measured: LiveState | null) {
  if (measured?.observation?.posture !== 'bad') return undefined
  return measured.alerting ? 'var(--alert)' : 'var(--warn-fill)'
}

/**
 * The box above the controls: 「cannot judge」, the confirmed alert, or the caution before it — in
 * the same place, so a server `posture: 'bad'` is as visible as an unmeasurable frame.
 */
export function nudgeKind(state: LiveState | null, measurable: boolean) {
  if (!measurable) return awaitingFirstResult(state) ? null : 'unknown'
  const good = state!.observation!.posture === 'good'
  if (state!.alerting) return good ? 'recovering' : 'alert'
  return good || !state!.observation!.posture ? null : 'caution'
}

export type NudgeKind = NonNullable<ReturnType<typeof nudgeKind>>

/** Title and line of each box; the hold and recovery times are the session's own rules. */
export function nudgeText(kind: NudgeKind, rules: { holdSeconds: number; recoverSeconds: number }) {
  if (kind === 'unknown') {
    return {
      title: '자세를 확인할 수 없어요',
      desc: '얼굴과 어깨가 보이지 않아요. 이 시간은 집계에서 빠져요.',
    }
  }
  if (kind === 'caution') return { title: '자세가 흐트러지고 있어요', desc: `${rules.holdSeconds}초 넘게 이어지면 알려드려요.` }
  if (kind === 'recovering') return { title: '좋아요, 그대로 있어 주세요', desc: `바르게 앉으면 ${rules.recoverSeconds}초 뒤에 알림이 사라져요.` }
  return { title: '자세를 살짝 고쳐볼까요?', desc: '바른 자세로 돌아오면 사라져요.' }
}

/** The server's count (`hold_ms`·`recovery_ms`, 4.0) over the policy time; null when not sent (3.0). */
function serverProgress(ms: number | undefined, seconds: number) {
  if (ms === undefined || seconds <= 0) return null
  return Math.min(ms / (seconds * 1000), 1)
}

/**
 * The caution gauge: the server's own count of bad time (`hold_ms`) over the policy hold time,
 * so it empties exactly when the server's count breaks and is full when the confirmation comes.
 * The app does not count time (ADR 0029).
 */
export function holdProgress(state: LiveState | null, holdSeconds: number) {
  return serverProgress(state?.observation?.hold_ms, holdSeconds)
}

/**
 * The recovery gauge during a confirmed alert: good time in the open event (`recovery_ms`) over the
 * policy recovery time; the alert ends with the server's `recovery_confirmed` when it is full.
 */
export function recoveryProgress(state: LiveState | null, recoverSeconds: number) {
  return serverProgress(state?.observation?.recovery_ms, recoverSeconds)
}

/** Box colour: caution waits (amber), recovery is calm (default, green gauge), unknown is quiet. */
function nudgeTone(kind: NudgeKind, alertsOn: boolean) {
  if (kind === 'caution') return 'wait'
  return kind === 'unknown' || !alertsOn ? 'quiet' : ''
}

/** Pill colour; `measured` is null while nothing can be judged. */
export function statusTone(measured: LiveState | null) {
  if (!measured) return 'unknown'
  if (measured.alerting) return 'collapse'
  return measured.observation?.posture === 'bad' ? 'caution' : 'good'
}

/**
 * The measurement screen. Every number and state here is what the server sent (ADR 0021,
 * 2026-10-21): the score is 100 × (1 − collapse_probability), the caution is the server's momentary
 * `posture: 'bad'` before the 3 s confirmation (no sound), the alert is the server's
 * confirmed collapse, the statistics are its summary.
 */
export function LiveSessionPage(props: LiveSessionPageProps) {
  const { camera, service, session, onDashboard, onPrepare, onRetry = onPrepare, onMeasureAgain = onPrepare, alertsOn = true } = props
  const screen = useLiveSession(props)
  const { state, phase } = screen
  const summary = state?.summary
  const running = phase === 'running'
  // The app's own 「판정 불가」 shows at once; the server's `valid` covers what only it can tell (head turn, quality).
  const measurable = running && !!state?.placeable && !!state?.observation?.valid
  const score = postureScore(measurable ? state!.observation!.collapse_probability : null)
  const label = headline(state, phase)
  const tone = statusTone(measurable ? state : null)
  const loading = useConnectingNotice(connecting(state, phase))
  // Nothing to warn about before the server's first judgement: the connecting notice covers it.
  const nudge = running && !loading.open ? nudgeKind(state, measurable) : null
  const hold = holdProgress(state, session.rules.holdSeconds)
  const recovery = recoveryProgress(state, session.rules.recoverSeconds)
  const nudgeBox = nudge ? nudgeText(nudge, session.rules) : null
  // The server stopped judging for a while (`stalled`): the posture shown is the last one, so its
  // gauges would stand still. Say so and hide them until results come again; no grey screen.
  const stalledNow = running && !!state?.stalled
  const keepRate = summary?.keep_rate ?? null
  const totalSeconds = (summary?.total_ms ?? 0) / 1000
  const validSeconds = (summary?.valid_ms ?? 0) / 1000
  const excludedSeconds = ((summary?.rest_ms ?? 0) + (summary?.away_ms ?? 0) + (summary?.unknown_ms ?? 0) + (summary?.missing_ms ?? 0)) / 1000
  const events = collapseEvents(state?.events ?? [])

  const details = (
    <details className="more">
      <summary>자세히 보기 · 서버 사건과 통계</summary>
      <div className="more-body">
        <Ledger cols={4}>
          <Stat label="유효 측정 시간" value={formatDuration(validSeconds)} sub={`전체 ${formatDuration(totalSeconds)}`} small />
          <Stat label="기준 자세 유지율" value={formatPercent(keepRate)} small />
          <Stat
            label="자세 이탈"
            value={`${summary?.collapse_count ?? 0}건`}
            sub={`확정·재알림 ${summary?.alert_count ?? 0}회`}
            small
          />
          <Stat label="시간당 이탈" value={formatRate(summary?.events_per_hour ?? null, '회')} small />
        </Ledger>
        <Ledger cols={4}>
          <Stat
            label="발생 간격 평균"
            value={formatDuration(summary?.mean_interval_ms == null ? null : summary.mean_interval_ms / 1000)}
            small
          />
          <Stat
            label="최초 알림부터 복귀"
            value={formatDuration(summary?.mean_recovery_ms == null ? null : summary.mean_recovery_ms / 1000)}
            small
          />
          <Stat label="집계 제외" value={formatDuration(excludedSeconds)} sub="휴식·자리 비움·측정 불가·관측 공백" small />
        </Ledger>
        <Card title="서버 확정 사건" note="확정과 재알림 횟수는 서버 판정 수이며 실제 소리 전달 횟수와 다릅니다.">
          <EventTable events={events} muted={new Set()} />
        </Card>
      </div>
    </details>
  )

  // No word from the server while measuring: cover the measurement so the user knows why nothing moves.
  if ((running || phase === 'paused') && state?.unreachable)
    return <ErrorPage kind={state.unreachable === 'offline' ? 'measure_offline' : 'measure_server'} inline onRetry={screen.end} />
  if (phase === 'failed' && state?.serverDown) return <ErrorPage kind="measure" inline onRetry={onRetry} />
  if (phase === 'ended' && state?.resultMissing) return <ErrorPage kind="result" inline onRetry={onPrepare} />

  if (phase === 'failed')
    return (
      <section className="result" aria-labelledby="live-failed-title">
        <div>
          <div className="result-eyebrow">측정</div>
          <h1 className="result-title" id="live-failed-title">
            {label}
          </h1>
          <p className="fine result-note" style={{ marginTop: 8 }} role="status">
            {state?.message}
          </p>
        </div>
        <div className="result-actions">
          {/* Busy (S1 429) only needs another go, like the `serverDown` page; the rest need preparing again. */}
          <button className="btn btn-primary" onClick={state?.busy ? onRetry : onPrepare}>
            {state?.busy ? '다시 시도' : '다시 준비하기'}
          </button>
        </div>
      </section>
    )

  if (phase === 'ended')
    return (
      <>
        {lateResult(state) && (
          <div role="status" className="notice">
            <div>
              <strong>서버 응답이 늦어 결과를 먼저 보여 드려요</strong>
              <br />
              사용자 잘못이 아니에요. 측정 기록은 서버에 저장되고 있고, 저장이 확인되면 기록에 자동으로 반영돼요.
            </div>
          </div>
        )}
        <section className="result" aria-labelledby="live-result-title">
          <div className="result-head">
            <Ring value={keepRate} label="바른 자세 비율">
              <span className="ring-value" style={{ fontSize: 34 }}>
                {keepRate === null ? '—' : <>{Math.round(keepRate * 100)}<small>%</small></>}
              </span>
              <span className="ring-label">바른 자세</span>
            </Ring>
            <div>
              <div className="result-eyebrow">측정 결과</div>
              <h1 className="result-title" id="live-result-title">
                {formatDuration(validSeconds)} 측정했어요
              </h1>
              <p className="fine result-note" style={{ marginTop: 8 }}>
                {screen.note || state?.message || '서버에 저장했어요.'}
              </p>
            </div>
          </div>
          <div className="result-tiles">
            <div className="result-tile">
              <span>자세 이탈</span>
              <b>{summary?.collapse_count ?? 0}건</b>
            </div>
            <div className="result-tile">
              <span>알림</span>
              <b>{summary?.alert_count ?? 0}회</b>
            </div>
            <div className="result-tile">
              <span>집계 제외</span>
              <b>{formatDuration(excludedSeconds)}</b>
            </div>
          </div>
          <div className="result-actions">
            <button className="btn" onClick={onDashboard}>
              <ChartBar size={18} weight="bold" className="icon" />
              오늘 기록 보기
            </button>
            <button className="btn btn-primary" onClick={onMeasureAgain}>
              다시 측정
            </button>
          </div>
        </section>
        {details}
      </>
    )

  const waitingInput = phase === 'paused' && state?.sending === 'away'
  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{label}</h1>
          <p className="page-desc">
            {waitingInput ? INPUT_PAUSED_NOTICE : '자세는 서버가 판정해요. 영상은 보내지 않고 관절 좌표만 보내요.'}
          </p>
        </div>
        <div className="page-actions">
          <button
            className="chip"
            aria-pressed={screen.showSkeleton}
            onClick={() => screen.setShowSkeleton(!screen.showSkeleton)}
          >
            관절 표시
          </button>
        </div>
      </div>

      <div className="measure">
        <div className={`stage ${state?.alerting && running && alertsOn ? 'is-alert' : ''}`}>
          {service.active && <CameraStage camera={camera} showSkeleton={screen.showSkeleton} />}
          <EndingNotice open={phase === 'ending'} />
          <ConnectingNotice open={loading.open && phase !== 'ending'} slow={loading.slow} />
          <div className="stage-overlay">
            <div className="stage-top">
              <span className={`pill ${tone}`} role="status">
                <span className="dot" />
                {label}
              </span>
              <span className="pill small">
                {running && <span className="rec-dot" />}
                측정 · <span className="num">{formatClock(totalSeconds)}</span>
              </span>
            </div>
            {stalledNow && (
              <p role="status" className="stage-notice">
                {STALLED_NOTICE}
              </p>
            )}
            <div className="stage-bottom">
              {nudge && nudgeBox && (
                <div className={`nudge ${nudgeTone(nudge, alertsOn)}`}>
                  <div className="nudge-icon">
                    <WarningCircle size={24} weight="bold" />
                  </div>
                  <div className="nudge-body">
                    <div className="nudge-title">{nudgeBox.title}</div>
                    <div className="nudge-desc">{nudgeBox.desc}</div>
                    {!stalledNow && nudge === 'caution' && hold !== null && <Meter value={hold} />}
                    {!stalledNow && nudge === 'recovering' && recovery !== null && <Meter value={recovery} />}
                  </div>
                </div>
              )}
              <div className="dock">
                {running ? (
                  <button className="btn dock-main" onClick={screen.pause}>
                    <Pause size={18} weight="fill" className="icon" />
                    잠시 쉬기
                  </button>
                ) : (
                  <button className="btn dock-main" disabled={!screen.canResume} onClick={screen.resume}>
                    <Play size={18} weight="fill" className="icon" />
                    측정 재개
                  </button>
                )}
                <button className="btn" disabled={phase === 'ending'} onClick={screen.end}>
                  <Stop size={18} weight="fill" className="icon" />
                  측정 종료
                </button>
                <button
                  className="btn btn-icon"
                  aria-pressed={screen.soundOn}
                  aria-label={screen.soundOn ? '알림 소리 끄기' : '알림 소리 켜기'}
                  onClick={screen.toggleSound}
                >
                  {screen.soundOn ? <SpeakerHigh size={20} weight="bold" /> : <SpeakerSlash size={20} weight="bold" />}
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="measure-panel">
          <section className="card score-card" aria-label="자세 점수">
            <Ring value={score === null ? null : score / 100} color={ringColor(measurable ? state : null)}>
              <span className="ring-value" style={{ fontSize: 40 }}>
                {score === null ? '—' : Math.round(score)}
              </span>
              <span className="ring-label">자세 점수</span>
            </Ring>
            <div>
              <div className="score-title">서버 판정</div>
              <p className="score-desc">개인 기준 변화 규칙이에요. 의학적 점수나 정확도가 아니에요.</p>
            </div>
          </section>
          <section className="card">
            <h3 className="card-title" style={{ marginBottom: 14 }}>
              이번 측정
            </h3>
            <div className="kv">
              바른 자세 유지<b>{formatPercent(keepRate, 0)}</b>
            </div>
            <div className="kv">
              측정한 시간<b>{formatDuration(validSeconds)}</b>
            </div>
            <div className="kv">
              알림<b>{summary?.alert_count ?? 0}회</b>
            </div>
          </section>
          <section className="card panel-fill">
            <h3 className="card-title" style={{ marginBottom: 10 }}>
              연결 상태
            </h3>
            <p className="fine" role="status">
              {connectionText(phase, !!state?.stalled)}
            </p>
            <p className="fine" style={{ marginTop: 8 }}>
              {session.rules.holdSeconds}초 지속 시 확정 · {session.rules.recoverSeconds}초 정상 복귀 · 같은 사건{' '}
              {session.rules.realertSeconds}초 재알림
            </p>
          </section>
        </div>
      </div>

      <div className="controls">
        <button className="btn btn-sm" onClick={onPrepare}>
          카메라 준비 다시 확인
        </button>
      </div>
      {screen.rolledOver && running && <p role="status" className="notice">{ROLLED_OVER}</p>}
      {screen.soundError && <p role="status" className="notice">{screen.soundError}</p>}
      {details}

      {screen.toast && running && alertsOn && (
        <div className="toast" role="status">
          <WarningCircle size={22} weight="fill" className="icon" />
          <div>
            <div className="alert-title">자세를 확인해 주세요</div>
            <div className="alert-desc">{screen.toast}</div>
          </div>
        </div>
      )}
    </>
  )
}
