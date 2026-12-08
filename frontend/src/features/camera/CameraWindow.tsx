import { ThemeIllustration } from '../appearance/ThemeIllustration'
import { useEffect, useRef, useState, type PointerEvent, type KeyboardEvent, type ReactNode } from 'react'
import { ArrowsOutSimple, Minus, Square, X } from '../../components/icons'
import { createPortal } from 'react-dom'
import type { CameraController } from '../../hooks/useCamera'
import {
  endRunningMeasurement,
  useMeasurementStatus,
  WINDOW_END_REASON,
  type MeasurementStatus,
} from '../session/sessionControl'
import { useCameraWindow } from './useCameraWindow'
import { desktopBridge } from '../desktop/bridge'
import { CAMERA_TEST_EVENT, publishCameraTest, type CameraTestAction } from './cameraWindowTesting'

function StreamPreview({ camera }: { camera: CameraController }) {
  const preview = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const video = preview.current
    if (!video) return
    video.srcObject = camera.streamRef.current
    void video.play().catch((caughtError) => {
      console.error('[features/camera/CameraWindow.tsx:StreamPreview] Operation failed', caughtError)
    })
    return () => { video.srcObject = null }
  }, [camera.streamRef])
  return <video ref={preview} autoPlay muted playsInline aria-label="작은 창 웹캠 미리보기" />
}

/** What the status dot means, for screen readers and the tooltip (2026-10-20). */
const STATUS_WORDS: Record<MeasurementStatus | 'camera' | 'demo', string> = {
  camera: '카메라 사용 중',
  demo: 'PiP 예시 · 카메라 미사용',
  good: '바른 자세예요',
  caution: '자세가 흐트러지고 있어요',
  alert: '자세가 흐트러졌어요',
  recovering: '바른 자세로 복구하고 있어요',
  unknown: '자세를 확인할 수 없어요',
  paused: '쉬는 중',
}

/**
 * Words shown beside the dot. Good and the confirmed alert show the dot only (12/08): the alert
 * popup above the small window already says it, so the same words twice were just noise.
 */
const STATUS_TEXT: Record<MeasurementStatus | 'camera' | 'demo', string> = { ...STATUS_WORDS, good: '', alert: '' }

type Controls = {
  status: MeasurementStatus | 'camera' | 'demo'
  minimized: boolean
  onMinimize: () => void
  /** Back to 측정하기, wherever the app is. Absent on the collection screen. */
  onExpand?: () => void
  /** While measuring: end and save (2026-10-20). Otherwise: close the window only. */
  onClose: () => void
  measuring: boolean
  /** The draggable label; the native window is moved through its OS drag region. */
  label: (text: string, words: string) => ReactNode
}

/**
 * The bar of a picture-in-picture style window, like YouTube's: minimize (hide the video, keep
 * measuring), expand (back to the measurement) and close. Playback controls do not apply here.
 */
function PipBar({ status, minimized, onMinimize, onExpand, onClose, measuring, label }: Controls) {
  return (
    <div className="camera-window-bar">
      {label(STATUS_TEXT[status], STATUS_WORDS[status])}
      <span className="camera-window-tools">
        <button aria-label={minimized ? '영상 보이기' : '최소화'} title={minimized ? '영상 보이기' : '최소화'} onClick={onMinimize}>
          {minimized ? <Square size={14} weight="bold" aria-hidden="true" /> : <Minus size={16} weight="bold" aria-hidden="true" />}
        </button>
        {onExpand && (
          <button aria-label="측정 화면으로 돌아가기" title="측정 화면으로 돌아가기" onClick={onExpand}>
            <ArrowsOutSimple size={16} weight="bold" aria-hidden="true" />
          </button>
        )}
        <button aria-label={measuring ? '측정 종료' : '작은 창 닫기'} title={measuring ? '측정 종료·저장' : '닫기'} onClick={onClose}>
          <X size={16} weight="bold" aria-hidden="true" />
        </button>
      </span>
    </div>
  )
}

/** Inside the frameless native child window, shown over other applications. */
function WindowPreview({ camera, controls, demo = false }: { camera: CameraController; controls: Omit<Controls, 'label'>; demo?: boolean }) {
  useEffect(() => { void desktopBridge()?.showCameraWindow?.() }, [])
  return (
    <section className={`camera-window-view ${controls.minimized ? 'is-minimized' : ''} status-${controls.status}`} aria-label="카메라 작은 창">
      {!controls.minimized && (demo ? <div className="camera-window-demo" aria-label="카메라 없는 PiP 예시 화면">
        <ThemeIllustration kind="baseline" /><p>예시 화면 · 카메라를 사용하지 않아요</p>
      </div> : <StreamPreview camera={camera} />)}
      <PipBar {...controls} label={(text, words) => <span className="camera-window-label" role="status" aria-label={words} title={words}>{text}</span>} />
    </section>
  )
}

/**
 * The same window inside the app (another tab of PoseGood): drag it anywhere; the bar appears on
 * hover or focus, and stays while minimized.
 */
function FloatingPreview({ camera, controls }: { camera: CameraController; controls: Omit<Controls, 'label'> }) {
  const panel = useRef<HTMLElement>(null)
  const drag = useRef<{ pointer: number; dx: number; dy: number } | null>(null)
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null)
  const move = (x: number, y: number) => {
    const rect = panel.current?.getBoundingClientRect()
    if (!rect) return
    setPosition({
      x: Math.max(0, Math.min(x, Math.max(0, window.innerWidth - rect.width))),
      y: Math.max(0, Math.min(y, Math.max(0, window.innerHeight - rect.height))),
    })
  }
  useEffect(() => {
    const resized = () => {
      const rect = panel.current?.getBoundingClientRect()
      if (rect) move(rect.x, rect.y)
    }
    window.addEventListener('resize', resized)
    return () => window.removeEventListener('resize', resized)
  }, [])
  function begin(event: PointerEvent<HTMLElement>) {
    // The bar's buttons click; anywhere else on the window drags it.
    if (event.button !== 0 || (event.target as HTMLElement).closest('.camera-window-tools')) return
    const rect = panel.current?.getBoundingClientRect()
    if (!rect) return
    drag.current = { pointer: event.pointerId, dx: event.clientX - rect.x, dy: event.clientY - rect.y }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  function keyboardMove(event: KeyboardEvent<HTMLButtonElement>) {
    const delta: Record<string, [number, number]> = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }
    const rect = panel.current?.getBoundingClientRect()
    if (!delta[event.key] || !rect) return
    event.preventDefault()
    move(rect.x + delta[event.key][0], rect.y + delta[event.key][1])
  }
  const stop = () => { drag.current = null }
  return (
    <aside ref={panel} className={`camera-window-controls ${controls.minimized ? 'is-minimized' : ''} status-${controls.status}`} aria-label="카메라 작은 창"
      onPointerDown={begin} onPointerMove={(event) => {
        const current = drag.current
        if (current?.pointer === event.pointerId) move(event.clientX - current.dx, event.clientY - current.dy)
      }} onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop}
      style={position ? {
        left: position.x, top: position.y, right: 'auto', bottom: 'auto',
        maxWidth: `calc(100vw - ${position.x + 8}px)`, maxHeight: `calc(100vh - ${position.y + 8}px)`,
      } : undefined}>
      {!controls.minimized && <StreamPreview camera={camera} />}
      <PipBar {...controls} label={(text, words) => (
        <button className="camera-window-drag" aria-label={`${words} · 방향키로 창 옮기기`} title={words} onKeyDown={keyboardMove}>
          <span role="status">{text}</span>
        </button>
      )} />
    </aside>
  )
}

/**
 * `floating` hides the in-app window on screens that already show the camera large.
 * `onExpand` returns to the measurement; without it (collection screen) there is no expand.
 * `measuring` makes the X end and save the measurement (2026-10-20); otherwise it closes the window.
 * Camera windows are a desktop-app feature; web pages render no floating preview or PiP source.
 */
export function CameraWindow({ camera, floating = true, onExpand, measuring = false }: {
  camera: CameraController
  floating?: boolean
  onExpand?: () => void
  measuring?: boolean
}) {
  if (!desktopBridge()) return null
  return <DesktopCameraWindow camera={camera} floating={floating} onExpand={onExpand} measuring={measuring} />
}

function DesktopCameraWindow({ camera, floating, onExpand, measuring }: {
  camera: CameraController
  floating: boolean
  onExpand?: () => void
  measuring: boolean
}) {
  const [demo, setDemo] = useState(false)
  const queuedOpen = useRef<'demo' | 'camera' | null>(null)
  const { open, close, supported, pipWindow, message } = useCameraWindow(camera, demo)
  useEffect(() => {
    if (queuedOpen.current === (demo ? 'demo' : 'camera')) {
      queuedOpen.current = null
      void open()
    }
  }, [demo, open])
  const posture = useMeasurementStatus()
  const [dismissed, setDismissed] = useState(false)
  const [minimized, setMinimized] = useState(false)
  useEffect(() => {
    if (!supported) return
    const report = () => publishCameraTest({ opened: !!pipWindow, collapsed: minimized, message })
    const receive = (event: Event) => {
      const action = (event as CustomEvent<CameraTestAction>).detail
      if (action === 'status') { report(); return }
      if (action === 'demo') {
        if (demo) void open()
        else { queuedOpen.current = 'demo'; setDemo(true) }
        return
      }
      if (action === 'close') { close(); setDemo(false); return }
      if (!demo && camera.state !== 'on') return
      if (action === 'open') {
        if (demo) { queuedOpen.current = 'camera'; setDemo(false) }
        else void open()
        return
      }
      if (action === 'return') {
        void desktopBridge()?.returnFromCameraWindow?.()
        close()
        setDemo(false)
        if (!demo) onExpand?.()
        return
      }
      if ((action === 'collapse' || action === 'restore') && pipWindow) {
        const collapsed = action === 'collapse'
        void desktopBridge()?.collapseCameraWindow?.(collapsed).then(ok => {
          if (ok) setMinimized(collapsed)
        })
      }
    }
    window.addEventListener(CAMERA_TEST_EVENT, receive)
    report()
    return () => window.removeEventListener(CAMERA_TEST_EVENT, receive)
  }, [demo, camera.state, supported, pipWindow, message, open, close, minimized, onExpand])
  useEffect(() => {
    if (pipWindow) {
      setMinimized(false)
    }
  }, [pipWindow])
  // Closing lasts until the camera is shown large again (e.g. back on 측정하기).
  useEffect(() => {
    if (!floating) {
      setDismissed(false)
      if (!pipWindow) setMinimized(false)
    }
  }, [floating, pipWindow])
  // 12/03: leaving 측정하기 for 오늘·기록 opens the small window; coming back to it closes it
  // (the camera is large there). Minimizing or covering the app still opens it as before.
  const wasFloating = useRef(floating)
  useEffect(() => {
    const left = floating && !wasFloating.current
    const back = !floating && wasFloating.current
    wasFloating.current = floating
    if (!supported || demo || camera.state !== 'on') return
    if (left) void open()
    if (back) close()
  }, [floating, supported, demo, camera.state, open, close])
  // Back in the app on 측정하기 (after minimizing or another app): the large camera is in view again.
  useEffect(() => {
    if (!supported || floating || !pipWindow || demo) return
    const focused = () => close()
    window.addEventListener('focus', focused)
    return () => window.removeEventListener('focus', focused)
  }, [supported, floating, pipWindow, demo, close])
  if (camera.state !== 'on' && !demo) return null
  const controls = {
    status: demo ? 'demo' as const : (measuring && posture) || ('camera' as const),
    minimized,
    measuring: measuring && !demo,
    onMinimize: () => {
      if (pipWindow) void desktopBridge()?.collapseCameraWindow?.(!minimized)
      setMinimized((old) => !old)
    },
    onExpand: onExpand && (() => {
      // Restore the main native window before navigating to the measurement.
      if (pipWindow) {
        void desktopBridge()?.returnFromCameraWindow?.()
        close()
      }
      setDemo(false)
      if (!demo) onExpand()
    }),
    onClose: () => {
      if (demo) { close(); setDemo(false); return }
      if (measuring && endRunningMeasurement(WINDOW_END_REASON)) {
        close()
        return
      }
      if (pipWindow) close()
      else setDismissed(true)
    },
  }
  return (
    <>
      {/* A shell without the native small window keeps the in-app one. */}
      {floating && !supported && !demo && !dismissed && <FloatingPreview camera={camera} controls={controls} />}
      {pipWindow && createPortal(
        <WindowPreview camera={camera} controls={controls} demo={demo} />,
        pipWindow.document.body,
      )}
    </>
  )
}
