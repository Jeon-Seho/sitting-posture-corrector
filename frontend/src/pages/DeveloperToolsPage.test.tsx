import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DeveloperToolsPage } from './DeveloperToolsPage'
import type { CameraController } from '../hooks/useCamera'
import { CAMERA_ERRORS } from '../features/camera/errors'

const camera = { state: 'off', quality: false, metrics: { fps: 0, inferenceMs: 0, delegate: 'CPU' }, trackingFps: null, subscribe: () => () => {}, setTrackingFps: vi.fn(), tryTrackingFps: vi.fn() } as unknown as CameraController

describe('developer tool destinations and visible sections', () => {
  let renderer: ReactTestRenderer
  const callbacks = () => ({ onHasHistory: vi.fn(), onCollect: vi.fn(), onCamera: vi.fn(), onSettings: vi.fn(), onRecords: vi.fn(), onCalendar: vi.fn() })
  const click = (label: string) => act(() => renderer.root.findAllByType('button').find(button => button.children.join('') === label)!.props.onClick())
  function mount() {
    const actions = callbacks()
    act(() => { renderer = create(<DeveloperToolsPage camera={camera} hasHistory={false} {...actions} />) })
    return actions
  }
  afterEach(() => { act(() => renderer?.unmount()); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers() })
  const press = (label: string) => act(() => renderer.root.findByProps({ 'aria-label': label }).props.onClick())
  const choose = (label: string, value: string) => act(() => renderer.root.findByProps({ 'aria-label': label }).props.onChange({ target: { value } }))
  it('lists every topic as one settings-style card in a fixed order', () => {
    mount()
    expect(renderer.root.findAllByType('section').map(section => section.props['data-dev-section'])).toEqual(['errors', 'camera', 'alerts', 'account', 'appearance', 'records', 'diagnostics'])
    expect(renderer.root.findAllByProps({ role: 'tab' })).toHaveLength(0)
    expect(renderer.root.findAllByType('details')).toHaveLength(0)
    const account = renderer.root.findByProps({ 'data-dev-section': 'account' })
    expect(account.findAllByProps({ 'aria-label': '계정 메일 흐름 열기' })).toHaveLength(1)
    expect(renderer.root.findByProps({ 'data-dev-section': 'appearance' }).findAllByProps({ 'aria-label': '계정 메일 흐름 열기' })).toHaveLength(0)
  })
  it('keeps collection and test-data controls in the records card', () => {
    mount()
    const records = renderer.root.findByProps({ 'data-dev-section': 'records' })
    expect(records.findAllByProps({ 'aria-label': '발표용 예시 기록 표시' })).toHaveLength(1)
    const entry = renderer.root.findByType('a')
    expect(entry.props.href).toBe('/dev')
    expect(entry.props.target).toBe('_blank')
    expect(entry.props.rel).toContain('noopener')
  })
  it('opens the account mail flow from its own card and offers the render failure only for app errors', () => {
    vi.stubGlobal('window', Object.assign(new EventTarget(), { location: { hash: '' } }))
    mount()
    press('계정 메일 흐름 열기')
    expect(renderer.root.findAllByType('dialog')).toHaveLength(1)
    click('미리보기 닫기')
    expect(renderer.root.findAllByProps({ 'aria-label': '앱 오류 실제 재현' })).toHaveLength(0)
    choose('웹 오류 종류', 'app')
    expect(renderer.root.findAllByProps({ 'aria-label': '앱 오류 실제 재현' })).toHaveLength(1)
  })
  it('opens collection in the current Electron window', () => {
    vi.stubGlobal('window', { posegoodDesktop: { version: 1, platform: 'win32' } })
    mount()
    expect(renderer.root.findByType('a').props.target).toBe('_self')
    expect(renderer.root.findByType('a').props.href).toBe('/dev')
  })
  it('reuses the real desktop connecting page for the fifth preview', () => {
    mount()
    choose('웹 오류 종류', 'connecting')
    press('웹 오류 화면 재현')
    const url = new URL(renderer.root.findByType('iframe').props.src, 'https://example.invalid')
    expect(url.pathname).toBe('/offline.html')
    expect(url.searchParams.get('accent')).toBe('#18794e')
    expect(renderer.root.findByType('iframe').props.title).toBe('앱 연결 중 화면')
  })
  it('reproduces the selected error with the actual themed ErrorPage component', () => {
    mount()
    choose('웹 오류 종류', 'offline')
    press('웹 오류 화면 재현')
    expect(renderer.root.findByProps({ id: 'error-title' }).children.join('')).toBe('인터넷 연결을 확인해 주세요')
    const close = renderer.root.findAllByType('button').find(button => button.children.join('') === '미리보기 닫기')!
    act(() => close.props.onClick())
    expect(renderer.root.findAllByType('dialog')).toHaveLength(0)
  })
  it('connects camera, theme, data collection and examples to actual destinations', () => {
    const actions = mount()
    press('측정하기로 이동'); expect(actions.onCamera).toHaveBeenCalledOnce()
    press('화면 꾸미기로 이동'); expect(actions.onSettings).toHaveBeenCalledOnce()
    press('기존 CSV 수집 열기'); expect(actions.onCollect).toHaveBeenCalledOnce()
    press('예시 오늘 화면 열기'); expect(actions.onHasHistory).toHaveBeenCalledWith(true); expect(actions.onRecords).toHaveBeenCalledOnce()
    press('예시 기록·달력 열기'); expect(actions.onCalendar).toHaveBeenCalledOnce()
  })
  it('executes recovery and media errors before displaying their outcomes', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('window', { posegoodDesktop: { version: 1 } })
    mount()
    choose('그래픽 가속 안내', 'cpu')
    press('그래픽 가속 안내 열기')
    expect(renderer.root.findAllByProps({ role: 'alertdialog' })).toHaveLength(0)
    await act(async () => { await vi.advanceTimersByTimeAsync(2200) })
    expect(renderer.root.findByProps({ role: 'alertdialog' }).findAllByType('p').some(p => p.children.join('').includes('CPU 처리로 전환'))).toBe(true)
    click('확인')
    click('테스트 종료')
    press('카메라 오류 안내 재현')
    await act(async () => { await vi.advanceTimersByTimeAsync(1100) })
    const preview = renderer.root.findByProps({ className: 'fault-preview-state' })
    expect(preview.findByType('p').children.join('')).toBe(CAMERA_ERRORS.permissionDenied)
    click('미리보기 닫기')
    expect(renderer.root.findAllByType('dialog')).toHaveLength(0)
  })
  it('opens an interactive modal instead of an inline motion sample', () => {
    mount()
    expect(renderer.root.findAllByType('dialog')).toHaveLength(0)
    press('준비 단계·차트·설명 열기')
    expect(renderer.root.findAllByType('dialog')).toHaveLength(1)
    click('준비 단계 넘기기')
    click('미리보기 닫기')
    expect(renderer.root.findAllByType('dialog')).toHaveLength(0)
  })
})
