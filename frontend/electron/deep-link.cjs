// 브라우저에서 「PoseGood 앱에서 열기」로 넘어온 링크(posegood://…)를 검사한다(계획 0100).
// 받는 것은 비밀번호 재설정 하나뿐이다: posegood://password-reset?token=<base64url>.
// 통과하면 웹 화면이 이미 처리하는 해시(#password-reset?token=…)를 돌려주고, 그 밖은 모두 버린다.

const SCHEME = 'posegood'
// 서버 재설정 토큰은 32바이트 base64url(43자, SocialPending.random). 여유를 두되 다른 문자는 받지 않는다.
const TOKEN = /^[A-Za-z0-9_-]{16,128}$/

/** `posegood://password-reset?token=…`이면 웹 화면용 해시(앞 `#` 없음), 아니면 null. */
function parseDeepLink(value) {
  if (typeof value !== 'string' || value.length > 512) return null
  let url
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.protocol !== `${SCHEME}:` || url.host !== 'password-reset') return null
  // Windows는 끝에 `/`를 붙여 넘기기도 한다. 그 밖의 경로·사용자 정보·조각은 받지 않는다.
  if ((url.pathname !== '' && url.pathname !== '/') || url.username || url.password || url.hash) return null
  const keys = [...url.searchParams.keys()]
  const token = url.searchParams.get('token')
  if (keys.length !== 1 || keys[0] !== 'token' || !token || !TOKEN.test(token)) return null
  return `password-reset?token=${token}`
}

/** 실행 인자 가운데 마지막 올바른 링크(Windows는 링크를 인자로 넘긴다). */
function findDeepLink(argv) {
  if (!Array.isArray(argv)) return null
  for (let i = argv.length - 1; i >= 0; i--) {
    const link = parseDeepLink(argv[i])
    if (link) return link
  }
  return null
}

/** 웹 주소에 해시를 붙인 주소. 주소의 경로·검색어는 그대로 둔다. */
function linkURL(base, fragment) {
  const url = new URL(base)
  url.hash = fragment
  return url.toString()
}

module.exports = { SCHEME, parseDeepLink, findDeepLink, linkURL }
