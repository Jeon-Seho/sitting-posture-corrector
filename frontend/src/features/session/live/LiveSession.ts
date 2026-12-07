import type { Landmark } from '../../../../../model/prototype/pose'
import { apiRequest, ApiError, type ApiErrorKind, type ApiOptions } from '../../platform/api'
import { getServerAuth } from '../../platform/serverAuth'
import { noteServerTime } from '../../platform/serverClock'
import { API_ROOT, SERVER } from '../../platform/serverConfig'
import { FrameBatcher, type FrameBatch, type FramePhase } from '../realtime/frames'
import type { BaselineLandmarks } from '../../baseline/landmarkCapture'
import {
  EMPTY_SUMMARY,
  parseServerMessage,
  parseSessionView,
  type Decision,
  type LiveObservation,
  type PausedReason,
  type ServerMessage,
  type SessionView,
  type Summary,
} from './messages'

/**
 * One measurement against the server (BE api-spec 7장·11장, FE proposal F1·F3, 2026-10-21):
 * S1 creates the session, `/realtime` carries one 0.5 s coordinate interval per message,
 * and everything shown comes from the server. No reconnect, no resend (ADR 0024): a lost
 * connection ends the measurement and the server saves it up to the last interval.
 */
export type LivePhase = 'creating' | 'connecting' | 'running' | 'paused' | 'ending' | 'ended' | 'failed'

export type LiveState = {
  /**
   * The server session this connection measures now: the S1 id, then the server-made id after a KST
   * midnight `session_rollover` (BE api-spec 11.3). Records and S4 use this, not the S1 id.
   */
  sessionId: string
  phase: LivePhase
  /** What the app sends while not running: the user's pause or camera input that stopped. */
  sending: FramePhase
  observation: LiveObservation | null
  /**
   * The app's own verdict on the latest frame (ADR 0021 10/12 exception): false while it cannot
   * tell where the user is (a shoulder out of view, nobody tracked). The screen hides the score at
   * once instead of waiting for the server's `observation.valid` (10/27).
   */
  placeable: boolean
  summary: Summary
  events: Decision[]
  /** The last interval the server reported on (`progress`, S4); -1 before any. */
  lastSequence: number
  /** A confirmed collapse without a later recovery, interruption or end (server decisions). */
  alerting: boolean
  pausedReason: PausedReason
  stalled: boolean
  /** User-facing reason the measurement stopped or could not start; '' otherwise. */
  message: string
  /** Ended because the connection was lost or the server shut down. */
  lost: boolean
  /**
   * Could not start: the server could not open the measurement (S1 5xx, or `closed(session_lost)`
   * before `ready` — in kafka mode Kafka is down), or the connection to it could not be made (the
   * socket did not open, closed before `ready`, or `ready` took over 5 s). Nothing was measured, so
   * it is one error page for all of them.
   */
  serverDown: boolean
  /**
   * Could not start because the server is full (S1 429). Nothing is wrong on the user's side, so the
   * failed screen's button is 「다시 시도」 (a new measurement at once), like the `serverDown` page.
   */
  busy: boolean
  /**
   * S4 answered 404 after 「측정 종료」: the server has this measurement neither in memory nor stored.
   * Still `ended`, so the record stays pending on this device (FE 예외 처리 방안 2.1).
   */
  resultMissing: boolean
  /** `closed` did not come within `END_TIMEOUT_MS` after 「측정 종료」: the result is from S4 or the last `progress`. */
  late: boolean
  /**
   * While measuring, no word from the server: `offline` as soon as the device says it lost the
   * internet, `server` after `SILENT_AFTER_MS` without any message (12/07). Any message clears it;
   * after `LOST_AFTER_MS` the measurement ends as a lost connection.
   */
  unreachable: 'offline' | 'server' | null
  /** When the server started and ended the session (`ready.started_at`, `closed.ended_at`, ADR 0029); null until sent. */
  startedAt: string | null
  endedAt: string | null
}

export type Policy = { hold_ms: number; recovery_ms: number; reminder_ms: number; threshold: number }

export type SocketLike = {
  readyState: number
  send: (data: string) => void
  close: (code?: number) => void
  onopen: ((event: unknown) => void) | null
  onmessage: ((event: { data: unknown }) => void) | null
  onclose: ((event: unknown) => void) | null
  onerror: ((event: unknown) => void) | null
}

type Options = {
  sessionId: string
  policy: Policy
  /** The 9 points captured right before this measurement, sent as S1 `baseline` (ADR 0055). */
  baseline: BaselineLandmarks
  onChange: (state: LiveState) => void
  onAlert?: (kind: 'collapse_confirmed' | 'reminder') => void
  /** Called once when the measurement is over (ended, lost or failed). */
  onEnded?: (state: LiveState) => void
  /** KST midnight: the previous session as the server stored it; the measurement goes on (`session_rollover`). */
  onRolledOver?: (previous: LiveState) => void
  now?: () => number
  openSocket?: (url: string) => SocketLike
  api?: ApiOptions
  readyTimeoutMs?: number
  endTimeoutMs?: number
}

const OPEN = 1
export const READY_TIMEOUT_MS = 5000
// 2026-11-11: 5 s (was 10). Local mode answers in under a second, kafka mode in about 1–3 s;
// longer only when a server service is down, and then the last `progress` result is shown.
export const END_TIMEOUT_MS = 5_000
/**
 * 2026-12-07 user decision: results come every 0.5 s (kafka mode 1–3 s late), so 5 s of silence means
 * the connection or the server is not answering; the screen says so. 30 s ends the measurement (the
 * server keeps what it received). The server's own `stalled` is also 5 s and is itself a message.
 */
export const SILENT_AFTER_MS = 5_000
export const LOST_AFTER_MS = 30_000

const MESSAGES: Record<ApiErrorKind, string> = {
  signed_out: '로그인이 필요해요. 다시 로그인한 뒤 측정해 주세요.',
  invalid: '측정을 시작하지 못했어요. 앱을 새로 고친 뒤 다시 시작해 주세요.',
  // S1 409 CONFLICT: the 판정 기준 changed on another device or tab after W1 (the posture rides in S1).
  conflict: '설정이 바뀌었어요. 다시 확인한 뒤 측정해 주세요.',
  not_found: '서버에서 이 측정을 찾지 못했어요.',
  busy: '서버가 다른 작업을 처리하고 있어요. 잠시 뒤 다시 시작해 주세요.',
  limit: '사람이 몰려 지금은 측정을 시작할 수 없어요. 잠시 뒤 다시 시작해 주세요.',
  server: '서버에 문제가 있어 측정을 시작하지 못했어요. 잠시 뒤 다시 시작해 주세요.',
  network: '서버에 연결하지 못했어요. 연결을 확인한 뒤 다시 시작해 주세요.',
}

/** `closed.reason` → what the user sees (api-ws-spec 5.3). */
const CLOSED: Record<string, { message: string; failed: boolean; lost?: boolean }> = {
  ended: { message: '', failed: false },
  unauthorized: { message: '로그인이 만료됐어요. 다시 로그인해 주세요.', failed: true },
  not_owner: { message: '측정을 이어갈 수 없어요. 다시 시작해 주세요.', failed: true },
  bad_message: { message: '측정을 이어갈 수 없어요. 다시 시작해 주세요.', failed: true },
  session_lost: { message: '서버에서 측정이 끝났어요. 저장이 확인되면 기록에 나와요.', failed: false, lost: true },
  server_shutdown: { message: '서버 연결이 끊겨 측정을 마쳤어요. 저장이 확인되면 기록에 나와요.', failed: false, lost: true },
  limit_reached: { message: '한 번에 측정할 수 있는 시간을 넘어 측정을 마쳤어요.', failed: false },
  // BE 11.3: no judgeable posture or away for 30 min (server default); the server stored it and ended it.
  unmeasurable_timeout: { message: '자세를 확인할 수 없는 상태가 30분 이어져 측정을 마쳤어요. 그때까지 저장됐어요.', failed: false },
  // BE 11.3: at midnight the server stored the day but could not go on in a new session.
  day_changed: { message: '자정이 지나 측정을 마쳤어요. 자정 전까지 저장됐어요. 새 측정을 시작해 주세요.', failed: false },
}
/**
 * Closed while measuring (after `ready`): the server still stored up to the last interval (BE
 * 10/27), so the record is kept like a lost connection. Before `ready` these stay failures. With the
 * token login the connection is signed in once at `hello`, so `unauthorized` while measuring means a
 * password change or withdrawal (BE ADR 0031), not an expired login.
 */
const CLOSED_WHILE_MEASURING: Record<string, { message: string; failed: boolean; lost?: boolean }> = {
  unauthorized: { message: '비밀번호 변경이나 탈퇴로 로그인이 끝나 측정을 마쳤어요. 그때까지 저장됐어요.', failed: false, lost: true },
  bad_message: { message: '측정을 이어갈 수 없어 마쳤어요. 그때까지 저장됐어요.', failed: false, lost: true },
}
/** S1 409 MEASUREMENT_IN_PROGRESS: 로그인은 여러 기기에서 되지만 측정은 계정당 한 기기만 한다. */
export const MEASURING_ELSEWHERE = '다른 기기에서 측정 중이에요. 그 기기에서 측정을 끝낸 뒤 다시 시작해 주세요.'
const LOST = '서버 연결이 끊겨 측정을 마쳤어요. 저장이 확인되면 기록에 나와요.'
const LOST_OFFLINE = '인터넷 연결이 30초 넘게 끊겨 측정을 마쳤어요. 저장이 확인되면 기록에 나와요.'
const LOST_SILENT = '서버 응답이 30초 넘게 없어 측정을 마쳤어요. 저장이 확인되면 기록에 나와요.'

/** A server time from a message: kept as given and moves 「오늘」 (ADR 0029); null when absent or not a time. */
function serverTime(value: unknown): string | null {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return null
  noteServerTime(value)
  return value
}

export function realtimeUrl(): string {
  if (SERVER.apiBase) return `${SERVER.apiBase.replace(/^http/, 'ws')}${API_ROOT}/realtime`
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
  return `${scheme}://${location.host}${API_ROOT}/realtime`
}

export class LiveSession {
  state: LiveState = {
    sessionId: '',
    phase: 'creating',
    sending: 'running',
    observation: null,
    placeable: true,
    summary: EMPTY_SUMMARY,
    events: [],
    lastSequence: -1,
    alerting: false,
    pausedReason: null,
    stalled: false,
    message: '',
    lost: false,
    serverDown: false,
    busy: false,
    resultMissing: false,
    late: false,
    unreachable: null,
    startedAt: null,
    endedAt: null,
  }
  private socket: SocketLike | null = null
  private batcher: FrameBatcher | null = null
  private origin = 0
  private ready = false
  private waiting: FrameBatch[] = []
  /** Sequence of the observation on screen; the connection's axis, so it keeps going across midnight. */
  private shownSequence = -1
  /** The newest `event_id` that closed an episode; an `alert` below it came late (kafka mode). */
  private closedEventId = -1
  private timer: ReturnType<typeof setTimeout> | null = null
  private disposed = false
  /** The user (or the app) sent `end`; a server `session_ended` alone does not set this. */
  private ending = false
  /** S4 is on its way: the timer, a closed socket and `stalled` must not ask twice. */
  private fetching = false
  /** When the last server message came (`ready` on); the silence watch counts from here. */
  private lastHeard = 0
  /** The device reported no internet (`offline`) and no server message has come since. */
  private offline = false
  private readonly now: () => number

  constructor(private readonly options: Options) {
    this.now = options.now ?? (() => performance.now())
    this.state = { ...this.state, sessionId: options.sessionId }
  }

  private set(patch: Partial<LiveState>) {
    if (this.disposed) return
    this.state = { ...this.state, ...patch }
    this.options.onChange(this.state)
  }

  private over() {
    return this.state.phase === 'ended' || this.state.phase === 'failed'
  }

  private finish(patch: Partial<LiveState>) {
    if (this.over()) return
    this.clearTimer()
    this.set({ ...patch, alerting: false, unreachable: null })
    const socket = this.socket
    this.socket = null
    if (socket) {
      socket.onclose = null
      socket.onmessage = null
      if (socket.readyState === OPEN) socket.close(1000)
    }
    if (!this.disposed) this.options.onEnded?.(this.state)
  }

  private clearTimer() {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }

  /** S1, then the socket, `hello` and `ready` (5 s). */
  async start() {
    const { sessionId, policy, baseline } = this.options
    try {
      const view = parseSessionView(
        await apiRequest(
          `/sessions/${encodeURIComponent(sessionId)}`,
          // The posture of this measurement travels with S1; the server keeps it for this session
          // only and MySQL stores none (ADR 0055).
          { method: 'PUT', body: { policy, baseline } },
          MESSAGES,
          // No answer: the same id and body again (api-ws-spec 4장 S1).
          { retryUnanswered: true, ...this.options.api },
        ),
      )
      if (!view) throw new ApiError('server', MESSAGES.server)
    } catch (cause) {
      console.error('[features/session/live/LiveSession.ts:start] Operation failed', cause)
      const error = cause instanceof ApiError ? cause : new ApiError('server', MESSAGES.server)
      const message = error.code === 'MEASUREMENT_IN_PROGRESS' ? MEASURING_ELSEWHERE : error.message
      // 5xx or no answer at all: the server could not be reached or could not open it.
      this.finish({
        phase: 'failed',
        message,
        serverDown: (error.status ?? 0) >= 500 || error.kind === 'network',
        busy: error.kind === 'limit',
      })
      return
    }
    // Ended (「측정 종료」, the small window's X) while S1 was still on its way.
    if (this.disposed || this.over()) return
    // `t_ms` 0 is the moment S1 answered (api-ws-spec 4.4).
    this.origin = this.now()
    this.batcher = new FrameBatcher(this.origin, this.state.sending)
    this.set({ phase: 'connecting' })
    // `hello` signs the connection in once with the access token (BE ADR 0031); S1 just renewed
    // it if it was about to end, so this is normally the token in memory.
    let accessToken: string
    try {
      const auth = getServerAuth()
      if (!auth) throw new ApiError('signed_out', MESSAGES.signed_out)
      accessToken = await auth.accessToken()
    } catch (caughtError) {
      console.error('[features/session/live/LiveSession.ts:start] Operation failed', caughtError)
      const signedIn = !!getServerAuth()
      this.finish({ phase: 'failed', message: signedIn ? MESSAGES.network : MESSAGES.signed_out, serverDown: signedIn })
      return
    }
    if (this.disposed || this.over()) return
    let socket: SocketLike
    try {
      socket = (this.options.openSocket ?? ((url) => new WebSocket(url) as unknown as SocketLike))(realtimeUrl())
    } catch (caughtError) {
      console.error('[features/session/live/LiveSession.ts:start] Operation failed', caughtError)
      this.finish({ phase: 'failed', message: MESSAGES.network, serverDown: true })
      return
    }
    this.socket = socket
    socket.onopen = () => {
      socket.send(
        JSON.stringify({
          // No contract version (FE reply to the flattened contract, 11/19).
          type: 'hello',
          purpose: 'measure',
          session_id: sessionId,
          access_token: accessToken,
        }),
      )
    }
    socket.onmessage = (event) => {
      if (typeof event.data === 'string') this.receive(event.data)
    }
    socket.onclose = () => this.closedBySocket()
    socket.onerror = () => {}
    this.timer = setTimeout(() => {
      if (!this.ready) this.finish({ phase: 'failed', message: MESSAGES.network, serverDown: true })
    }, this.options.readyTimeoutMs ?? READY_TIMEOUT_MS)
  }

  private closedBySocket() {
    this.socket = null
    if (this.over()) return
    if (this.state.phase === 'ending') {
      // S4 now instead of after the 5 s wait.
      this.clearTimer()
      void this.fetchResult()
      return
    }
    if (!this.ready) {
      this.finish({ phase: 'failed', message: MESSAGES.network, serverDown: true })
      return
    }
    this.finish({ phase: 'ended', lost: true, message: LOST })
  }

  private receive(text: string) {
    const message = parseServerMessage(text)
    if (!message || this.over()) return
    // Any message proves the connection works, whatever the device said about the internet.
    this.lastHeard = this.now()
    this.offline = false
    if (this.state.unreachable) this.set({ unreachable: null })
    this.handle(message)
  }

  private handle(message: ServerMessage) {
    switch (message.type) {
      case 'ready':
        if (this.ready) return
        this.ready = true
        this.lastHeard = this.now()
        this.clearTimer()
        this.set({ phase: this.state.sending === 'running' ? 'running' : 'paused', startedAt: serverTime(message.started_at) })
        // Intervals made before `ready` go first, one per message in order (api-ws-spec 1.1).
        for (const batch of this.waiting.splice(0)) this.send(batch)
        return
      case 'observation':
        this.show(message.observation)
        return
      case 'progress':
        this.set({
          summary: message.summary,
          lastSequence: message.last_sequence,
          pausedReason: message.paused_reason ?? null,
          stalled: false,
        })
        return
      case 'decision': {
        const event = message.event
        const alerting =
          event.kind === 'collapse_confirmed' || event.kind === 'reminder'
            ? true
            : event.kind === 'recovery_confirmed' || event.kind === 'interrupted' || event.kind === 'session_ended'
              ? false
              : this.state.alerting
        if (event.kind === 'recovery_confirmed' || event.kind === 'interrupted' || event.kind === 'session_ended')
          this.closedEventId = Math.max(this.closedEventId, event.event_id)
        this.set({ events: [...this.state.events, event], summary: message.summary, alerting })
        if (event.kind === 'session_ended' && this.state.phase !== 'ending') this.set({ phase: 'ending' })
        return
      }
      case 'alert':
        // In kafka mode `alert` comes on its own topic through the store service, so it can arrive
        // after the episode already closed (or after 「측정 종료」): no sound for a posture already fixed.
        if (this.state.phase === 'ending' || message.event_id < this.closedEventId) return
        this.options.onAlert?.(message.kind)
        return
      case 'stalled':
        // After 「측정 종료」 this is the server saying the save is late (kafka mode, 3 s, D-57 ⑧):
        // read the result now instead of waiting out the 5 s.
        if (this.state.phase === 'ending') {
          this.clearTimer()
          void this.fetchResult(true)
          return
        }
        this.set({ stalled: true })
        return
      case 'closed': {
        const reason = message.reason in CLOSED ? message.reason : 'bad_message'
        if (!this.ready && reason === 'session_lost') {
          // Nothing was measured: the server could not open the measurement (kafka mode: Kafka is down).
          this.finish({ phase: 'failed', message: MESSAGES.server, serverDown: true })
          return
        }
        const known = (this.ready && CLOSED_WHILE_MEASURING[reason]) || CLOSED[reason]
        this.finish({
          phase: known.failed ? 'failed' : 'ended',
          message: known.message,
          lost: !!known.lost,
          endedAt: serverTime(message.ended_at),
        })
        return
      }
      case 'session_rollover':
        if (this.ready) this.rollOver(message)
        return
    }
  }

  /**
   * KST midnight (BE api-spec 11.3): the server already sent `decision(session_ended)` and stored
   * the previous session; hand that over as ended and go on with the new one from zero. Times and
   * sequences keep the connection's axis (the server converts them), so the batcher is untouched.
   */
  /** A result older than the one on screen never replaces it (4.0 `sequence`, plan 0084 27). */
  private show(observation: LiveObservation) {
    const sequence = observation.sequence
    if (sequence !== undefined) {
      if (sequence <= this.shownSequence) return
      this.shownSequence = sequence
    }
    this.set({ observation, stalled: false })
  }

  private rollOver(message: Extract<ServerMessage, { type: 'session_rollover' }>) {
    const previous: LiveState = {
      ...this.state,
      sessionId: message.ended.session_id,
      phase: 'ended',
      summary: message.ended.summary,
      endedAt: serverTime(message.ended.ended_at),
      alerting: false,
    }
    if (!this.disposed) this.options.onRolledOver?.(previous)
    const sending = this.state.sending === 'running' ? 'running' : 'paused'
    // The new session numbers its events from the start again.
    this.closedEventId = -1
    this.set({
      sessionId: message.session_id,
      phase: this.ending ? 'ending' : sending,
      startedAt: serverTime(message.started_at),
      endedAt: null,
      summary: EMPTY_SUMMARY,
      events: [],
      alerting: false,
      stalled: false,
    })
  }

  private send(batch: FrameBatch) {
    if (!this.ready) {
      this.waiting.push(batch)
      return
    }
    if (this.socket?.readyState !== OPEN) return
    this.socket.send(JSON.stringify({ type: 'features', ...batch }))
  }

  private sendAll(batches: FrameBatch[]) {
    for (const batch of batches) this.send(batch)
  }

  private sendingNow() {
    const phase = this.state.phase
    return !!this.batcher && (phase === 'connecting' || phase === 'running' || phase === 'paused')
  }

  /**
   * One camera observation. `judgeable` false marks a frame where the app cannot tell where the
   * user is (a shoulder out of view, F11); the server leaves it out of the judgement.
   */
  ingest(timeMs: number, landmarks: Landmark[], judgeable: boolean) {
    if (!this.sendingNow()) return
    const placeable = judgeable && landmarks.length > 0
    if (placeable !== this.state.placeable) this.set({ placeable })
    this.sendAll(this.batcher!.push({ timeMs, landmarks, judgeable }))
  }

  /** Closes intervals on time even without frames, so the server's clock never stalls. */
  tick() {
    if (!this.sendingNow()) return
    this.sendAll(this.batcher!.tick(this.now()))
    this.watch()
  }

  /** The device lost (true) or got back (false) the internet (`offline`/`online` events). */
  setOffline(offline: boolean) {
    this.offline = offline
    this.watch()
  }

  /** While measuring: say when the server has gone quiet, and end after `LOST_AFTER_MS`. */
  private watch() {
    const phase = this.state.phase
    if (!this.ready || (phase !== 'running' && phase !== 'paused')) return
    const silent = this.now() - this.lastHeard
    if (silent >= LOST_AFTER_MS) {
      this.finish({ phase: 'ended', lost: true, message: this.offline ? LOST_OFFLINE : LOST_SILENT })
      return
    }
    const unreachable = this.offline ? 'offline' : silent >= SILENT_AFTER_MS ? 'server' : null
    if (unreachable !== this.state.unreachable) this.set({ unreachable })
  }

  private switchTo(phase: FramePhase) {
    if (!this.sendingNow() || this.state.sending === phase) return
    this.sendAll(this.batcher!.setPhase(phase, this.now()))
    const ready = this.state.phase !== 'connecting'
    this.set({ sending: phase, ...(ready ? { phase: phase === 'running' ? 'running' : 'paused' } : {}) })
  }

  /** 「잠시 쉬기」: `rest` intervals (no frames) until resumed. */
  pause() {
    this.switchTo('rest')
  }

  /**
   * The camera picture stopped (frames over 1 s late): `away` until the user resumes. Also during
   * a rest: DB V2.3 puts `ABSENCE` before `PAUSE`, so a stopped camera wins (FE proposal 3.2, 10/15).
   */
  away() {
    this.switchTo('away')
  }

  resume() {
    this.switchTo('running')
  }

  /** 「측정 종료」, the small window's X or an unplugged camera: `end`, then wait 5 s. */
  end() {
    if (this.over() || this.state.phase === 'ending') return
    if (!this.batcher || !this.ready) {
      // Nothing measured yet: just stop.
      this.finish({ phase: 'ended' })
      return
    }
    this.ending = true
    const now = this.now()
    this.sendAll(this.batcher.finish(now))
    const endMs = Math.max(0, Math.round(now - this.origin))
    this.set({ phase: 'ending', unreachable: null })
    if (this.socket?.readyState === OPEN) this.socket.send(JSON.stringify({ type: 'end', end_ms: endMs }))
    this.clearTimer()
    this.timer = setTimeout(() => void this.fetchResult(true), this.options.endTimeoutMs ?? END_TIMEOUT_MS)
  }

  /** No `closed(ended)` in time (or the socket closed while ending): S4 has the saved result. */
  private async fetchResult(late = false) {
    if (this.over() || this.fetching) return
    this.fetching = true
    try {
      const view: SessionView | null = parseSessionView(
        await apiRequest(`/sessions/${encodeURIComponent(this.state.sessionId)}`, {}, MESSAGES, this.options.api),
      )
      // S4 answers (D-85): a finished result in memory, else the stored one rebuilt from the DB
      // (`last_sequence` -1, so `total_ms` is compared), else the running state in memory (kafka
      // mode: the last results this server passed on). A view that measured less than the screen
      // showed must not replace it. An ended view is the server's final word and is taken whole;
      // a running one may hold fewer events than arrived, so the screen keeps its own then.
      if (view && view.summary.total_ms >= this.state.summary.total_ms) {
        this.finish({
          phase: 'ended',
          summary: view.summary,
          events: view.ended || view.events.length >= this.state.events.length ? view.events : this.state.events,
          lastSequence: Math.max(view.last_sequence, this.state.lastSequence),
          late,
        })
        return
      }
    } catch (caughtError) {
      console.error('[features/session/live/LiveSession.ts:fetchResult] Operation failed', caughtError)
      // 404: the server has it neither in memory nor stored — a server fault that should be rare.
      // An error page, and this device keeps nothing: what the server received stays on the server
      // (an open session row); the server does not close it, so it stays out of R1 (rare, not requested
      // from the server, 2026-11-16).
      if (caughtError instanceof ApiError && caughtError.status === 404) {
        this.finish({ phase: 'ended', late, resultMissing: true })
        return
      }
    } finally {
      this.fetching = false
    }
    this.finish({ phase: 'ended', late })
  }

  dispose() {
    this.clearTimer()
    const socket = this.socket
    this.socket = null
    if (socket) {
      socket.onclose = null
      socket.onmessage = null
      if (socket.readyState === OPEN) socket.close(1000)
    }
    this.disposed = true
  }
}
