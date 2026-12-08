import { useEffect, useState } from 'react'
import { AppleLogo, DownloadSimple, WindowsLogo, X } from '@phosphor-icons/react'
import { desktopBridge } from './bridge'

/**
 * Web only: a thin bar on top that tells visitors about the desktop app and links its
 * installers. Closing it hides it for this visit (tab session) only, so the next visit shows
 * it again: the app is the complete way to use the service.
 */
const RELEASES = 'https://github.com/Jeon-Seho/sitting-posture-corrector/releases/latest/download/'
/** Fixed names on the latest GitHub release, so the web never needs a new link per version. */
export const APP_DOWNLOADS = {
  windows: `${RELEASES}PoseGood-Setup.exe`,
  mac: `${RELEASES}PoseGood.dmg`,
} as const

const HIDDEN_KEY = 'posegood.appDownloadBar.hidden'
/** Developer tools fire this after clearing the hidden mark, to show the bar again. */
export const APP_BAR_RESET = 'posegood:app-download-bar-reset'

/** Not in the desktop app, not on a phone or tablet, and not closed during this visit. */
export function appDownloadBarWanted(): boolean {
  if (typeof window === 'undefined' || desktopBridge()) return false
  if (/Android|iPhone|iPad|iPod/i.test(window.navigator?.userAgent ?? '')) return false
  try {
    return window.sessionStorage.getItem(HIDDEN_KEY) !== '1'
  } catch {
    return true
  }
}

/** Developer tools: forget the close for this visit and show the bar again. */
export function resetAppDownloadBar() {
  try {
    window.sessionStorage.removeItem(HIDDEN_KEY)
  } catch {
    // Storage blocked: the bar was never remembered as closed.
  }
  window.dispatchEvent(new Event(APP_BAR_RESET))
}

export function AppDownloadBar() {
  const [visible, setVisible] = useState(appDownloadBarWanted)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const reset = () => {
      setOpen(false)
      setVisible(appDownloadBarWanted())
    }
    window.addEventListener(APP_BAR_RESET, reset)
    return () => window.removeEventListener(APP_BAR_RESET, reset)
  }, [])

  // The mark makes the screens below move down by the bar's height (styles/app-bar.css).
  useEffect(() => {
    if (!visible) return
    const root = document.documentElement
    root.dataset.appBar = ''
    return () => {
      delete root.dataset.appBar
    }
  }, [visible])

  if (!visible) return null
  const close = () => {
    try {
      window.sessionStorage.setItem(HIDDEN_KEY, '1')
    } catch {
      // Storage blocked: hide for now; a reload shows it again.
    }
    setVisible(false)
  }
  return (
    <aside className="app-bar" aria-label="PoseGood 앱 다운로드">
      <div className="app-bar-card">
        <span className="app-bar-badge" aria-hidden="true">
          <DownloadSimple size={15} weight="bold" />
        </span>
        {open ? (
          <div className="app-bar-choices">
            <span className="app-bar-lead">PoseGood 앱 받기</span>
            <a className="app-bar-link" href={APP_DOWNLOADS.windows} download>
              <WindowsLogo size={15} weight="fill" aria-hidden="true" />
              Windows
            </a>
            <a className="app-bar-link" href={APP_DOWNLOADS.mac} download>
              <AppleLogo size={15} weight="fill" aria-hidden="true" />
              Mac
            </a>
          </div>
        ) : (
          <button type="button" className="app-bar-open" onClick={() => setOpen(true)}>
            이곳을 클릭해서 앱을 다운받으세요
          </button>
        )}
        <button type="button" className="app-bar-close" aria-label="앱 다운로드 안내 닫기" onClick={close}>
          <X size={15} weight="bold" aria-hidden="true" />
        </button>
      </div>
    </aside>
  )
}
