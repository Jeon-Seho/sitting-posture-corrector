import { desktopBridge } from './bridge'

/**
 * (계획 0100) 브라우저에서 연 비밀번호 재설정 링크를 데스크톱 앱으로 넘기는 주소.
 * 앱(frontend/electron/deep-link.cjs)은 이 모양만 받는다. 토큰 모양이 다르면 null.
 */
export function desktopResetLink(token: string): string | null {
  return /^[A-Za-z0-9_-]{16,128}$/.test(token) ? `posegood://password-reset?token=${token}` : null
}

/** 앱 밖의 Windows 브라우저에서만 권한다(지금 데스크톱 앱은 Windows만 배포). */
export function canOfferDesktopApp(userAgent = typeof navigator === 'undefined' ? '' : navigator.userAgent): boolean {
  return !desktopBridge() && /Windows NT/.test(userAgent)
}
