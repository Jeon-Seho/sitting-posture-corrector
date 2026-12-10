import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer'
import { APP_DOWNLOADS, AppDownloadBar, appDownloadBarWanted, resetAppDownloadBar } from './AppDownloadBar'

const text = (node: ReactTestInstance | string): string => (typeof node === 'string' ? node : node.children.map(text).join(''))

function memoryStorage() {
  const values = new Map<string, string>()
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  }
}

let root: { dataset: Record<string, string> }

function browser({ userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', desktop = false } = {}) {
  const win = Object.assign(new EventTarget(), {
    navigator: { userAgent },
    sessionStorage: memoryStorage(),
    ...(desktop ? { posegoodDesktop: { version: 1, platform: 'win32' } } : {}),
  })
  vi.stubGlobal('window', win)
  return win
}

beforeEach(() => {
  root = { dataset: {} }
  vi.stubGlobal('document', { documentElement: root })
})
afterEach(() => vi.unstubAllGlobals())

describe('app download bar (web only, 12/08)', () => {
  it('opens the download popup (Windows link, Mac placeholder) and pushes the screens down', () => {
    browser()
    let renderer!: ReactTestRenderer
    act(() => { renderer = create(<AppDownloadBar />) })
    expect(text(renderer.root)).toContain('이곳을 클릭해서 앱을 다운받으세요')
    expect(root.dataset.appBar).toBe('')

    act(() => renderer.root.findByProps({ className: 'app-bar-open' }).props.onClick())
    const links = renderer.root.findAllByType('a').map(link => link.props.href)
    expect(links).toEqual([APP_DOWNLOADS.windows])
    // Mac has no installer: a plain button with no link.
    expect(text(renderer.root.findByProps({ role: 'dialog' }))).toContain('Mac용 다운로드')
  })

  it('stays closed for the rest of the visit and comes back from developer tools', () => {
    const win = browser()
    let renderer!: ReactTestRenderer
    act(() => { renderer = create(<AppDownloadBar />) })
    act(() => renderer.root.findByProps({ 'aria-label': '앱 다운로드 안내 닫기' }).props.onClick())
    expect(renderer.toJSON()).toBeNull()
    expect(root.dataset.appBar).toBeUndefined()

    // A reload in the same tab keeps it closed.
    act(() => { renderer = create(<AppDownloadBar />) })
    expect(renderer.toJSON()).toBeNull()

    act(() => resetAppDownloadBar())
    expect(win.sessionStorage.getItem('posegood.appDownloadBar.hidden')).toBeNull()
    expect(renderer.toJSON()).not.toBeNull()
  })

  it('is not shown in the desktop app or on a phone', () => {
    browser({ desktop: true })
    expect(appDownloadBarWanted()).toBe(false)
    browser({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' })
    expect(appDownloadBarWanted()).toBe(false)
    browser({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)' })
    expect(appDownloadBarWanted()).toBe(true)
  })
})
