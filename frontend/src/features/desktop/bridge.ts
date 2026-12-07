/**
 * Typed access to the Electron preload bridge (frontend/electron/preload.cjs).
 * In a normal browser tab the bridge is absent and every helper reports "not desktop".
 */
export type LaunchInfo = {
  platform: string
  packaged: boolean
  /** The OS started the app from the startup list. */
  launchedAtLogin: boolean
  /** Registering as a startup program needs a packaged build. */
  launchAtLoginSupported: boolean
  launchAtLogin: boolean
  /** Connect the camera automatically when the app was started at login. */
  autoCamera: boolean
  /** Show posture alerts in a small popup while the app window is covered or minimized. */
  alertPopup?: boolean
}

/** Where the main process delivered a posture alert. */
export type AlertDelivery = 'popup' | 'in-app' | 'off' | null

export type DesktopBridge = {
  version: 1
  platform: string
  setFallbackAppearance?: (appearance: { mode: 'light' | 'gray' | 'dark' | 'system'; accent: string }) => Promise<boolean>
  getLaunchInfo: () => Promise<LaunchInfo | null>
  cameraWindow?: boolean
  setThemeIcon?: (icon: { accent: string; png: string }) => Promise<boolean>
  setPopupTheme?: (theme: { background: string; text: string; muted: string; accent: string; track: string; dark: boolean }) => Promise<boolean>
  setAppearanceTone?: (tone: 'light' | 'gray' | 'dark') => Promise<boolean>
  setDarkMode?: (dark: boolean) => Promise<boolean>
  setCameraWindowEnabled?: (enabled: boolean) => Promise<boolean>
  showCameraWindow?: () => Promise<boolean>
  returnFromCameraWindow?: () => Promise<boolean>
  collapseCameraWindow?: (collapsed: boolean) => Promise<boolean>
  onCameraWindowRequested?: (callback: () => void) => () => void
  setLaunchAtLogin: (enabled: boolean) => Promise<LaunchInfo | null>
  setAutoCamera: (enabled: boolean) => Promise<LaunchInfo | null>
  /** Closes the whole app. Absent in desktop shells built before 2026-10-13. */
  quit?: () => Promise<boolean>
  setAlertPopup?: (enabled: boolean) => Promise<LaunchInfo | null>
  /** `preview` (개발자 옵션) shows the popup even while the app is in view or popups are off. */
  showAlert?: (alert: {
    title: string
    body: string
    preview?: boolean
    /** 1.0.1+: the ring to start with; then the app drives it (`updateAlert`) and hides it. */
    gauge?: Omit<AlertGauge, 'title'>
    /** 1.0.1+: hide on its own after this long (the confirmed collapse / recovery flash). */
    durationMs?: number
  }) => Promise<AlertDelivery>
  /** The shown popup's ring and words while the alert is open (desktop 1.0.1+, 12/03). */
  updateAlert?: (gauge: AlertGauge) => Promise<boolean>
  /** Hides the popup: the server confirmed recovery or the measurement ended (desktop 1.0.1+). */
  clearAlert?: () => Promise<boolean>
}

/** Red fills while the bad posture lasts (`hold_ms`), green while recovering (`recovery_ms`). */
export type AlertGauge = { tone: 'collapse' | 'recovery'; progress: number; title: string }

declare global {
  interface Window {
    posegoodDesktop?: DesktopBridge
  }
}

export function desktopBridge(): DesktopBridge | null {
  if (typeof window === 'undefined') return null
  const bridge = window.posegoodDesktop
  return bridge && bridge.version === 1 ? bridge : null
}

/**
 * Marks <html> so CSS can reserve the integrated title bar (window buttons + drag strip).
 * `data-desktop` is "win32", "darwin" or "linux"; absent in a normal browser.
 */
export function markDesktopShell() {
  const bridge = desktopBridge()
  if (bridge) document.documentElement.dataset.desktop = bridge.platform
}
