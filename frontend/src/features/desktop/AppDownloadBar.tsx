import { useEffect, useState } from 'react'
import { DownloadSimple, X } from '@phosphor-icons/react'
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
} as const

/** Marks in a 24×24 box. Windows: the window in perspective. Apple: Simple Icons outline (CC0 data; the marks are trademarks). */
/**
 * Placement on the 100×100 circle. The apple is 20% larger than the window (12/08) and sits so
 * its body (not body + leaf) is centred: body centre (12.1, 14.93) in the 24×24 box → (50, 50).
 */
const MARK_TRANSFORM = {
  windows: 'translate(27 27) scale(1.9167)',
  mac: 'translate(22.17 15.66) scale(2.3)',
} as const

const MARK_PATHS = {
  windows: 'M0 3.449 9.75 2.1v9.451H0m10.949-9.602L24 0v11.4H10.949M0 12.6h9.75v9.451L0 20.699M10.949 12.6H24V24l-13.051-1.801',
  mac: 'M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701',
} as const
/**
 * A white platform mark on a theme-coloured circle. A soft shade around the mark lifts it
 * slightly off the circle; a thin round-joined stroke softens the corners.
 */
function PlatformMark({ kind }: { kind: keyof typeof MARK_PATHS }) {
  const shade = `app-mark-shade-${kind}`
  return (
    <svg className="app-mark" viewBox="0 0 100 100" aria-hidden="true">
      <defs>
        <filter id={shade} x="-30%" y="-30%" width="160%" height="160%">
          <feDropShadow dx="0" dy="1.6" stdDeviation="2.2" floodColor="#000000" floodOpacity="0.28" />
        </filter>
      </defs>
      <circle className="app-mark-bg" cx="50" cy="50" r="48" />
      <path className="app-mark-fg" d={MARK_PATHS[kind]} transform={MARK_TRANSFORM[kind]} filter={`url(#${shade})`} />
    </svg>
  )
}

const PLATFORMS = [
  { id: 'windows', name: 'Windows' },
  { id: 'mac', name: 'Mac' },
] as const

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

  // The download popup closes on Esc, its X or a press on the dimmed backdrop.
  useEffect(() => {
    if (!open) return
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [open])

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
        <button type="button" className="app-bar-open" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
          이곳을 클릭해서 앱을 다운받으세요
        </button>
        <button type="button" className="app-bar-close" aria-label="앱 다운로드 안내 닫기" onClick={close}>
          <X size={15} weight="bold" aria-hidden="true" />
        </button>
      </div>
      {open && (
        <div className="app-download-backdrop" onClick={event => { if (event.target === event.currentTarget) setOpen(false) }}>
          <div className="app-download" role="dialog" aria-modal="true" aria-labelledby="app-download-title">
            <button type="button" className="app-download-close" aria-label="다운로드 창 닫기" onClick={() => setOpen(false)} autoFocus>
              <X size={18} weight="bold" aria-hidden="true" />
            </button>
            <h2 className="app-download-title" id="app-download-title">PoseGood 앱 받기</h2>
            <div className="app-download-choices">
              {PLATFORMS.map(({ id, name }) => (
                <section className="app-download-choice" key={id}>
                  <div className="app-download-art" aria-hidden="true"><PlatformMark kind={id} /></div>
                  <div className="app-download-name">{name}</div>
                  {id === 'windows' ? (
                    <a className="btn btn-primary app-download-button" href={APP_DOWNLOADS.windows} download onClick={() => setOpen(false)}>
                      <DownloadSimple size={18} weight="bold" aria-hidden="true" />
                      {name}용 다운로드
                    </a>
                  ) : (
                    // No Mac installer is made (12/08): the button is a placeholder and does nothing.
                    <button type="button" className="btn btn-primary app-download-button">
                      <DownloadSimple size={18} weight="bold" aria-hidden="true" />
                      {name}용 다운로드
                    </button>
                  )}
                </section>
              ))}
            </div>
          </div>
        </div>
      )}
    </aside>
  )
}