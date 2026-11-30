// Main process: PC 창의 생성, 시작 프로그램 등록, 앱 종료를 담당한다.
const { app, BrowserWindow, dialog, ipcMain, net, protocol, screen, nativeImage, nativeTheme, shell } = require('electron')
const { pathToFileURL } = require('node:url')
const fs = require('node:fs')
const path = require('node:path')
const { installCameraWindow } = require('./camera-window.cjs')
const { installThemeIcon } = require('./theme-icon.cjs')
const { fallbackAppearance } = require('./fallback-appearance.cjs')
const { SCHEME, parseDeepLink, findDeepLink, linkURL } = require('./deep-link.cjs')

// 일체형 제목 표시줄: OS 기본 틀 대신 앱 화면을 창 끝까지 그리고, 창 버튼만 위에 겹친다.
// 높이와 색은 frontend/src/styles/base.css의 --titlebar-h, --bg와 맞춘다.
const TITLEBAR_HEIGHT = 40
const MIN_WIDTH = 1180
const MIN_HEIGHT = 760
const isMac = process.platform === 'darwin'
// Test artifacts and icon persistence must stay in the smoke test's isolated profile.
if (process.argv.includes('--posegood-smoke-hidden')) {
  const profileArg = process.argv.find(arg => arg.startsWith('--user-data-dir='))
  if (profileArg) app.setPath('userData', path.resolve(profileArg.slice('--user-data-dir='.length)))
}

// 설치용(패키징) 앱은 웹과 같은 주소의 화면을 연다. 같은 사이트라 로그인 유지 쿠키(refresh)가 실려
// 웹처럼 자동 로그인된다(FE 제안서 F14). POSEGOOD_APP_URL은 https 주소만 받는다.
const REMOTE_URL = process.env.POSEGOOD_APP_URL || 'https://app.posegood.site/'
// 연결 중·연결 실패 화면과 자세 알림 팝업은 서버 없이도 떠야 해서 앱에 든 dist를 app://posegood 으로 제공한다.
const LOCAL = new URL('app://posegood/')
const LOADING_URL = new URL('offline.html', LOCAL).toString()
const OFFLINE_URL = `${LOADING_URL}?state=offline`
const RETRY_URL = new URL('retry', LOCAL).toString()
// 화면이 이 시간 안에 안 열리면 연결 실패 화면으로 바꾸고, 실패 화면에서는 이 간격으로 다시 시도한다.
const LOAD_TIMEOUT_MS = 10000
const DIST = path.join(__dirname, '..', 'dist')
if (app.isPackaged) {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  ])
}
const DEV_URL = process.env.POSEGOOD_DEV_URL || 'http://127.0.0.1:5173/'
// 개발 실행은 로컬 개발 서버만 연다. 외부 웹 주소는 받지 않는다.
const address = new URL(app.isPackaged ? REMOTE_URL : DEV_URL)
if (!app.isPackaged && (address.protocol !== 'http:' || address.hostname !== '127.0.0.1'))
  throw new Error('Local development URL required')
if (app.isPackaged && address.protocol !== 'https:') throw new Error('HTTPS app URL required')

// 개발 실행에서만: POSEGOOD_DEBUG_PORT를 주면 로컬 CDP 포트를 열어 앱 화면을 자동 점검할 수 있다.
if (!app.isPackaged && /^\d{4,5}$/.test(process.env.POSEGOOD_DEBUG_PORT ?? '')) {
  app.commandLine.appendSwitch('remote-debugging-address', '127.0.0.1')
  app.commandLine.appendSwitch('remote-debugging-port', process.env.POSEGOOD_DEBUG_PORT)
}

// 시작 프로그램으로 실행될 때 붙는 인자. 페이지는 이 값으로 자동 카메라 연결 여부를 정한다.
const LOGIN_ARG = '--launched-at-login'
// Portable 실행 파일은 임시 폴더에 풀리므로 원래 EXE를 시작 프로그램 대상으로 사용한다.
const loginExecutable = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath
const loginOptions = { path: loginExecutable, args: [LOGIN_ARG] }
const launchedAtLogin =
  process.argv.includes(LOGIN_ARG) ||
  (process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin === true)

// (계획 0100) 브라우저의 「PoseGood 앱에서 열기」(posegood://password-reset?token=…)로 받은 재설정 링크.
// 화면을 아직 못 열었으면(불러오는 중·연결 실패) 여기 두었다가 웹 화면을 열 때 해시로 붙인다.
let pendingLink = findDeepLink(process.argv)

// 개발 실행(electron main.cjs)은 개발 서버가 있어야 하므로 시작 프로그램 등록을 막는다.
// 패키징된 앱에서만 OS 시작 프로그램에 등록한다. 패키징은 docs/design/desktop-app.md 참고.
const loginItemSupported = app.isPackaged && (process.platform === 'win32' || process.platform === 'darwin')

const settingsFile = () => path.join(app.getPath('userData'), 'desktop-settings.json')
// Read lazily after smoke-profile setup; the local fallback has a different origin from the website.
let fallbackTheme = null
const fallback = () => fallbackTheme ??= fallbackAppearance(app)
function readSettings() {
  try {
    const value = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'))
    // 자세 알림 팝업은 기본으로 켠다. 설정 화면에서 끌 수 있다.
    return { autoCamera: value.autoCamera === true, alertPopup: value.alertPopup !== false }
  } catch {
    return { autoCamera: false, alertPopup: true }
  }
}
function writeSettings(next) {
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true })
  fs.writeFileSync(settingsFile(), JSON.stringify(next, null, 2))
}

function launchInfo() {
  return {
    platform: process.platform,
    packaged: app.isPackaged,
    launchedAtLogin,
    launchAtLoginSupported: loginItemSupported,
    launchAtLogin: loginItemSupported ? app.getLoginItemSettings(loginOptions).openAtLogin : false,
    ...readSettings(),
  }
}

// IPC 요청은 이 앱 창이 연 화면 주소(설치용은 웹 주소, 개발은 로컬 개발 주소)에서 온 것만 받는다.
// 앱에 든 연결 실패 화면(app://)은 IPC를 쓰지 않는다.
function trusted(event) {
  try {
    return sameAddress(new URL(event.senderFrame.url))
  } catch {
    return false
  }
}

function sameAddress(url) {
  return url.protocol === address.protocol && url.host === address.host
}

ipcMain.handle('desktop:launch-info', (event) => (trusted(event) ? launchInfo() : null))
let applyThemeIcon = null
let popupTheme = null
ipcMain.handle('desktop:fallback-appearance', (event, value) => {
  if (!trusted(event) || !mainWindow || event.sender !== mainWindow.webContents) return false
  return fallback().save(value)
})
ipcMain.handle('desktop:popup-theme', (event, theme) => {
  if (!trusted(event) || !mainWindow || event.sender !== mainWindow.webContents || !theme ||
    !['background', 'text', 'muted', 'accent', 'track'].every(key => typeof theme[key] === 'string' && /^#[0-9a-f]{6}$/i.test(theme[key]))) return false
  popupTheme = Object.fromEntries(['background', 'text', 'muted', 'accent', 'track'].map(key => [key, theme[key]]))
  popupTheme.dark = theme.dark === true
  if (popupWindow && !popupWindow.isDestroyed()) popupWindow.webContents.send('popup:theme', popupTheme)
  return true
})
ipcMain.handle('desktop:theme-icon', (event, payload) => {
  if (!trusted(event) || !mainWindow || event.sender !== mainWindow.webContents) return false
  return applyThemeIcon?.(payload) ?? false
})
// public/error-theme.js의 바탕색과 같게 둔다(블랙·블러플은 어두운 바탕이 다르다).
const toneColors = (tone, accent) => tone === 'dark'
  ? { color: accent === '#242424' ? '#101010' : accent === '#5865f2' ? '#1e1f22' : '#131920', symbolColor: '#f0f4f8' }
  : tone === 'gray' ? { color: '#c7cbd1', symbolColor: '#202b33' } : { color: '#f6f7f9', symbolColor: '#202b33' }
ipcMain.handle('desktop:appearance-tone', (event, tone) => {
  if (!trusted(event) || !mainWindow || event.sender !== mainWindow.webContents || !['light', 'gray', 'dark'].includes(tone)) return false
  const { color, symbolColor } = toneColors(tone, fallback().accent())
  mainWindow.setBackgroundColor(color)
  if (process.platform !== 'darwin') mainWindow.setTitleBarOverlay({ color, symbolColor })
  return true
})
ipcMain.handle('desktop:dark-mode', (event, dark) => {
  if (!trusted(event) || !mainWindow || event.sender !== mainWindow.webContents) return false
  const color = dark === true ? '#131920' : '#f6f7f9'
  mainWindow.setBackgroundColor(color)
  if (process.platform !== 'darwin') mainWindow.setTitleBarOverlay({ color, symbolColor: dark === true ? '#f0f4f8' : '#202b33' })
  return true
})
ipcMain.handle('desktop:set-launch-at-login', (event, enabled) => {
  if (!trusted(event)) return null
  if (loginItemSupported) app.setLoginItemSettings({ ...loginOptions, openAtLogin: enabled === true })
  return launchInfo()
})
ipcMain.handle('desktop:set-auto-camera', (event, enabled) => {
  if (!trusted(event)) return null
  writeSettings({ ...readSettings(), autoCamera: enabled === true })
  return launchInfo()
})
// 서버 연결이 끊긴 세션의 「종료하기」: 앱 전체를 닫는다.
ipcMain.handle('desktop:quit', (event) => {
  if (!trusted(event)) return false
  setImmediate(() => app.quit())
  return true
})
ipcMain.handle('desktop:set-alert-popup', (event, enabled) => {
  if (!trusted(event)) return null
  writeSettings({ ...readSettings(), alertPopup: enabled === true })
  if (enabled !== true) hidePopup()
  return launchInfo()
})

// 자세 알림 팝업: 앱 창이 가려졌거나 최소화됐을 때만 화면 오른쪽 아래에 띄운다.
// 포커스를 가져가지 않고(showInactive) 일정 시간 뒤 스스로 숨는다. 앱을 보고 있으면 앱 안 토스트만 쓴다.
const POPUP_WIDTH = 360
const POPUP_HEIGHT = 76
const POPUP_MS = 8000
let mainWindow = null
let popupWindow = null
let popupTimer = null
const popupURL = app.isPackaged ? new URL('alert-popup.html', LOCAL).toString() : new URL('alert-popup.html', DEV_URL).toString()

function popupText(value, limit) {
  return typeof value === 'string' ? value.trim().slice(0, limit) : ''
}

async function ensurePopup() {
  if (popupWindow && !popupWindow.isDestroyed()) return popupWindow
  popupWindow = new BrowserWindow({
    width: POPUP_WIDTH, height: POPUP_HEIGHT, show: false, frame: false, transparent: true,
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: true, hasShadow: false, backgroundColor: '#00000000',
    title: 'PoseGood 자세 알림',
    webPreferences: {
      nodeIntegration: false, contextIsolation: true, sandbox: true,
      preload: path.join(__dirname, 'popup-preload.cjs'),
    },
  })
  popupWindow.setAlwaysOnTop(true, 'screen-saver')
  popupWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  popupWindow.webContents.on('will-navigate', (event) => event.preventDefault())
  popupWindow.on('closed', () => {
    popupWindow = null
  })
  await popupWindow.loadURL(popupURL)
  return popupWindow
}

function hidePopup() {
  if (popupTimer) clearTimeout(popupTimer)
  popupTimer = null
  if (popupWindow && !popupWindow.isDestroyed() && popupWindow.isVisible()) popupWindow.hide()
}

function appInView() {
  return !!mainWindow && mainWindow.isVisible() && !mainWindow.isMinimized() && mainWindow.isFocused()
}

ipcMain.handle('desktop:alert', async (event, alert) => {
  if (!trusted(event) || !mainWindow || event.sender !== mainWindow.webContents) return null
  // 개발자 옵션의 미리보기는 설정·앱 화면 여부와 상관없이 띄운다.
  const preview = alert?.preview === true
  if (!preview && !readSettings().alertPopup) return 'off'
  if (!preview && appInView()) return 'in-app'
  const title = popupText(alert?.title, 60), body = popupText(alert?.body, 140)
  if (!title) return null
  const popup = await ensurePopup()
  const area = screen.getDisplayMatching(mainWindow.getBounds()).workArea
  popup.setBounds({
    x: Math.round(area.x + area.width - POPUP_WIDTH - 12),
    y: Math.round(area.y + area.height - POPUP_HEIGHT - 12),
    width: POPUP_WIDTH, height: POPUP_HEIGHT,
  })
  popup.webContents.send('popup:show', { title, body, durationMs: POPUP_MS, theme: popupTheme })
  if (!process.argv.includes('--posegood-smoke-hidden')) popup.showInactive()
  if (popupTimer) clearTimeout(popupTimer)
  popupTimer = setTimeout(hidePopup, POPUP_MS)
  return 'popup'
})
ipcMain.on('popup:close', (event) => {
  if (popupWindow && event.sender === popupWindow.webContents) hidePopup()
})
ipcMain.on('popup:open-app', (event) => {
  if (!popupWindow || event.sender !== popupWindow.webContents) return
  hidePopup()
  if (!mainWindow) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
})

async function createWindow() {
  // 마지막에 쓴 테마(없으면 Windows 밝게/어둡게 설정)로 창을 열어 시작 때 밝은 화면이 번쩍이지 않게 한다.
  const start = toneColors(fallback().tone(nativeTheme.shouldUseDarkColors), fallback().accent())
  const window = new BrowserWindow({
    // 자동 점검은 화면을 띄우지 않는다. 일반 실행은 기존처럼 창을 표시한다.
    show: !process.argv.includes('--posegood-smoke-hidden'),
    // 최소 크기 아래로는 카메라·오른쪽 패널·머리 영역이 함께 들어가지 않는다(docs/design/desktop-app.md).
    width: 1360, height: 860, minWidth: MIN_WIDTH, minHeight: MIN_HEIGHT,
    title: 'PoseGood',
    icon: path.join(__dirname, '..', app.isPackaged ? 'dist' : 'public', 'branding',
      process.platform === 'win32' ? 'posegood-icon.ico' : 'posegood-icon.png'),
    backgroundColor: start.color,
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    ...(isMac ? {} : { titleBarOverlay: { ...start, height: TITLEBAR_HEIGHT } }),
    webPreferences: {
      nodeIntegration: false, contextIsolation: true, sandbox: true,
      preload: path.join(__dirname, 'preload.cjs'),
      // Camera inference and its native preview must continue while the main window is minimized.
      backgroundThrottling: false,
    },
  })
  mainWindow = window
  applyThemeIcon = installThemeIcon({ app, nativeImage, shell, mainWindow: window,
    executable: loginExecutable, isolated: process.argv.includes('--posegood-smoke-hidden') })
  // 앱을 다시 보면 팝업은 필요 없다. 앱을 닫으면 숨은 팝업 창도 함께 정리해 앱이 종료되게 한다.
  window.on('focus', hidePopup)
  // 측정 중 X·Alt+F4: 화면의 beforeunload가 닫기를 막으면 Electron은 아무것도 묻지 않고 무시한다.
  // 웹 브라우저의 「사이트에서 나가시겠습니까?」와 같은 역할로 여기서 묻는다. 닫아도 기록은 서버가 저장한다.
  window.webContents.on('will-prevent-unload', (event) => {
    const choice = dialog.showMessageBoxSync(window, {
      type: 'question',
      buttons: ['닫기', '계속 측정'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
      title: 'PoseGood',
      message: '측정 중이에요. 정말 닫을까요?',
      detail: '닫으면 측정이 끝나요. 그때까지의 기록은 서버에 저장돼요.',
    })
    if (choice === 0) event.preventDefault()
  })
  window.on('closed', () => {
    mainWindow = null
    if (popupWindow && !popupWindow.isDestroyed()) popupWindow.destroy()
  })
  // Alt를 눌러도 File/Edit 메뉴 바가 나타나지 않게 메뉴 자체를 없앤다(macOS는 시스템 메뉴 유지).
  if (!isMac) window.removeMenu()
  if (!app.isPackaged) {
    // 메뉴가 없어도 개발 중에는 새로고침·개발자 도구 단축키를 쓸 수 있게 둔다.
    window.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return
      const key = input.key.toLowerCase()
      if (input.key === 'F12' || ((input.control || input.meta) && input.shift && key === 'i')) {
        window.webContents.toggleDevTools()
        event.preventDefault()
      } else if ((input.control || input.meta) && key === 'r') {
        window.webContents.reload()
        event.preventDefault()
      }
    })
  }
  installCameraWindow({ mainWindow: window, screen, ipcMain, trusted })
  window.webContents.on('will-navigate', (event, url) => {
    // 연결 실패 화면의 「다시 시도」, 그리고 인터넷이 다시 연결됐을 때 한 번.
    if (app.isPackaged && url === RETRY_URL) {
      event.preventDefault()
      void openApp(window)
      return
    }
    if (!sameAddress(new URL(url))) event.preventDefault()
  })
  if (!app.isPackaged) {
    try {
      await window.loadURL(takeLinkURL(DEV_URL))
      // 여는 동안 받은 링크는 화면이 열린 뒤 붙인다(설치판의 openApp과 같음).
      if (pendingLink) openDeepLink(pendingLink)
    } catch {
      dialog.showErrorBox('화면을 열 수 없습니다', '개발 서버를 켜거나 바탕화면 바로가기로 다시 실행해 주세요.')
      app.quit()
    }
    return
  }
  // 웹 화면을 연 뒤 새로 고침 등으로 다시 못 열면 연결 실패 화면으로 바꾼다(ERR_ABORTED -3은 이동 취소라 뺀다).
  window.webContents.on('did-fail-load', (_event, code, _description, url, isMainFrame) => {
    if (!opening && isMainFrame && code !== -3 && sameAddress(new URL(url))) showOffline(window)
  })
  // 서버를 기다리는 동안 빈 창 대신 앱에 든 「연결하는 중」 화면을 먼저 보인다.
  await window.loadURL(fallback().url(LOADING_URL)).catch(() => {})
  await openApp(window)
}

// openApp이 웹 화면을 여는 중이면 실패는 openApp이 처리한다(did-fail-load와 겹치지 않게).
let opening = false

/**
 * 웹 화면을 연다. LOAD_TIMEOUT_MS 안에 못 열면 연결 실패 화면으로 바꾼다. 다시 여는 것은 사용자가
 * 「다시 시도」를 누를 때와 인터넷이 다시 연결됐을 때 한 번(offline.html)뿐이다. 주기적으로 다시 열면
 * 화면이 계속 바뀌어 사용자가 상황을 알기 어렵다.
 */
async function openApp(window) {
  if (opening || window.isDestroyed()) return
  opening = true
  const timeout = setTimeout(() => { if (!window.isDestroyed()) window.webContents.stop() }, LOAD_TIMEOUT_MS)
  let failed = false
  const link = pendingLink
  try {
    await window.loadURL(takeLinkURL(REMOTE_URL))
  } catch {
    failed = true
    // 못 열었으면 링크를 버리지 않는다 — 「다시 시도」나 인터넷 재연결로 열 때 이어서 연다.
    pendingLink ??= link
  } finally {
    clearTimeout(timeout)
    opening = false
  }
  if (failed) { showOffline(window); return }
  // 여는 동안 브라우저가 넘긴 링크는 열 주소에 못 붙었다. 화면이 열렸으니 이제 해시로 붙인다.
  if (pendingLink) openDeepLink(pendingLink)
}

/** 기다리던 재설정 링크가 있으면 해시를 붙인 주소를 주고 비운다. */
function takeLinkURL(base) {
  const link = pendingLink
  pendingLink = null
  return link ? linkURL(base, link) : base
}

/**
 * 받은 재설정 링크를 앱 창에서 연다. 웹 화면이 떠 있으면 해시만 바뀌어(같은 문서 이동) 화면을 다시 읽지 않고,
 * 화면의 hashchange 처리(LocalServiceApp)가 재설정 화면을 연다. 웹 화면이 아직이면 열 때 붙인다.
 */
function openDeepLink(link) {
  if (!link) return
  pendingLink = link
  const window = mainWindow
  if (!window || window.isDestroyed()) return
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
  let current = null
  try { current = new URL(window.webContents.getURL()) } catch { /* 아직 빈 창 */ }
  if (opening || !current || !sameAddress(current)) {
    // 연결 실패 화면이면 기다리지 않고 바로 다시 연다(사용자가 링크를 눌렀으므로).
    if (app.isPackaged && !opening && current?.protocol === LOCAL.protocol) void openApp(window)
    return
  }
  window.loadURL(takeLinkURL(window.webContents.getURL())).catch(() => {})
}

// 패키징한 Windows 앱만 posegood:// 을 현재 사용자(HKCU)로 등록한다. 실행할 때마다 다시 등록해 exe를 옮겨도
// 한 번 실행하면 맞춰진다. portable은 임시 폴더에 풀리므로 시작 프로그램과 같은 원래 EXE를 등록한다.
// 자동 점검(격리 프로필)은 레지스트리를 건드리지 않는다.
function registerLinkScheme() {
  if (!app.isPackaged || process.platform !== 'win32' || process.argv.includes('--posegood-smoke-hidden')) return
  if (!app.setAsDefaultProtocolClient(SCHEME, loginExecutable, []))
    console.error('[electron/main.cjs:registerLinkScheme] posegood:// registration failed')
}

// macOS는 링크를 인자가 아니라 open-url로 준다(지금 배포는 Windows만, 등록은 Info.plist가 필요).
app.on('open-url', (event, url) => {
  event.preventDefault()
  const link = parseDeepLink(url)
  if (!link) return
  if (app.isReady()) openDeepLink(link)
  else pendingLink = link
})

/** 실패한 이동은 빈 화면이나 오류 화면을 남기므로 매번 연결 실패 화면을 다시 연다. */
function showOffline(window) {
  if (window.isDestroyed()) return
  window.loadURL(fallback().url(OFFLINE_URL)).catch(() => {})
}

// 시작 프로그램과 사용자가 동시에 실행해도 창은 하나만 둔다.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', (_event, argv) => {
    // 이미 켜진 앱에 브라우저가 링크를 넘기면 두 번째 실행의 인자로 온다.
    const link = findDeepLink(argv)
    if (link) { openDeepLink(link); return }
    const window = mainWindow
    if (!window) return
    if (window.isMinimized()) window.restore()
    window.focus()
  })
  app.whenReady().then(() => {
    registerLinkScheme()
    if (app.isPackaged) {
      // 앱에 든 화면(연결 중·연결 실패, 자세 알림 팝업)만 제공한다. dist 밖의 파일은 제공하지 않는다.
      protocol.handle('app', (request) => {
        try {
          const url = new URL(request.url)
          if (url.protocol !== LOCAL.protocol || url.host !== LOCAL.host) return new Response('Not found', { status: 404 })
          const file = path.resolve(DIST, '.' + decodeURIComponent(url.pathname))
          const relative = path.relative(DIST, file)
          if (relative.startsWith('..') || path.isAbsolute(relative)) return new Response('Not found', { status: 404 })
          return net.fetch(pathToFileURL(file).toString())
        } catch {
          return new Response('Bad request', { status: 400 })
        }
      })
    }
    createWindow()
    app.on('activate', () => {
      if (!mainWindow) createWindow()
    })
  })
}
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
