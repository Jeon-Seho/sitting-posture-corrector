# Mac 설치 파일 요구사항

> 작성자: klaod-tech(FE) · 작성: 2026-12-08
> **이 문서의 역할:** 웹 앱 다운로드 줄의 「Mac」 링크가 가리킬 설치 파일을 무엇으로, 어디서, 어떻게 만들지 정한다. 다운로드 줄 동작은 [FE 기능 명세](fe-feature-spec.md) 「앱 다운로드 안내」를 따른다.

## 1. 왜 필요한가

웹 맨 위 다운로드 줄은 `Windows | Mac` 두 가지를 보여 준다. Windows 설치 파일(`PoseGood-Setup.exe`)은 있지만 Mac 설치 파일은 아직 없다. Mac 파일은 Windows PC에서 만들 수 없어서 macOS 환경이 필요하다.

## 2. 결과물

| 항목 | 값 |
|---|---|
| 파일 | `PoseGood.dmg` (이름 고정, 버전 없음) |
| 올릴 곳 | GitHub Releases 최신 릴리스, Windows `PoseGood-Setup.exe`와 같은 릴리스 |
| 웹 링크 | `https://github.com/Jeon-Seho/sitting-posture-corrector/releases/latest/download/PoseGood.dmg` |
| 앱 화면 | 설치 앱은 `https://app.posegood.site`를 연다(Windows와 같음). 화면 변경은 웹 배포로 반영된다 |

## 3. 빌드 방법

- 설정: `frontend/package.json`의 `build.mac`(대상 `dmg`, 아이콘 `public/branding/posegood-icon.png` 512px, 카메라 권한 문구 `NSCameraUsageDescription`), `build.dmg.artifactName`.
- 명령: macOS에서 `cd frontend && npm run desktop:mac` → `frontend/release/PoseGood.dmg`.
- Mac이 없으면 GitHub Actions `Desktop Mac build`(`.github/workflows/desktop-mac.yml`)를 Actions 탭에서 수동 실행하고, 결과 artifact `PoseGood-mac`에서 dmg를 받는다. push·PR 때는 돌지 않고 릴리스에 자동으로 올리지도 않는다.

## 4. 서명

- Apple 개발자 계정(연 $99)이 없어서 서명·공증을 하지 않는다(`identity: null`).
- 사용자는 처음 열 때 「확인되지 않은 개발자」 경고를 본다. 「시스템 설정 → 개인정보 보호 및 보안 → 그래도 열기」를 눌러야 한다.
- 계정이 생기면 `CSC_LINK`·`CSC_KEY_PASSWORD`와 공증용 Apple ID 값을 Actions secret으로 두고 `identity: null`을 뺀다.

## 5. 확인할 것

Mac 실물이 없어 아래는 확인하지 않았다. 빌드한 dmg를 Mac에서 열 때 본다.

1. dmg를 열어 응용 프로그램 폴더로 옮기고 실행된다.
2. 처음 카메라를 켤 때 macOS 카메라 권한 창에 위 문구가 나온다.
3. 운영 화면(`app.posegood.site`)이 열리고 로그인이 유지된다.
4. 창 왼쪽 위 신호등 버튼과 화면 상단이 겹치지 않는다(`data-desktop='darwin'`).
5. 알림창·작은 카메라 창·로그인 시 자동 실행이 동작한다.

## 6. 범위 밖

- 발표(12/10)에서는 Mac 링크를 누르지 않는다. 그 전까지는 틀(링크·설정·빌드 작업)만 둔다.
- 자동 업데이트, Apple Silicon·Intel 별도 파일은 하지 않는다. `macos-latest` 러너 기준 Apple Silicon(arm64) 하나만 만든다.
