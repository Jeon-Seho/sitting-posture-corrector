import { afterEach, describe, expect, it, vi } from 'vitest'
import { canOfferDesktopApp, desktopResetLink } from './appLink'

const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36'

describe('desktop app hand-over link', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('builds the only link the app accepts and refuses odd tokens', () => {
    expect(desktopResetLink('Ab3_-xYz0123456789abcdefghijklmnopqrstuvwxy'))
      .toBe('posegood://password-reset?token=Ab3_-xYz0123456789abcdefghijklmnopqrstuvwxy')
    for (const token of ['', 'short', 'a'.repeat(129), 'synthetic-secret&next=x', 'abc def ghi jkl mno']) expect(desktopResetLink(token)).toBeNull()
  })

  it('offers the app only in a Windows browser outside the desktop shell', () => {
    vi.stubGlobal('window', {})
    expect(canOfferDesktopApp(WINDOWS)).toBe(true)
    expect(canOfferDesktopApp('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)')).toBe(false)
    expect(canOfferDesktopApp('Mozilla/5.0 (Linux; Android 14)')).toBe(false)
    vi.stubGlobal('window', { posegoodDesktop: { version: 1 } })
    expect(canOfferDesktopApp(WINDOWS)).toBe(false)
  })
})
