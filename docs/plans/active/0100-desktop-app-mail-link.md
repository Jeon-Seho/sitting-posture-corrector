# 데스크톱 앱에서 비밀번호 재설정 링크 이어 받기

- 상태: in_progress (2026-11-29 코드·단위 시험 끝, 커밋 전·설치판 실기 확인 전 — 2026-11-30 FE 검토)
- 담당: FE
- 시작일: 2026-11-29
- 브랜치: `feature/frontend-desktop-app-link` (develop `f4981595`에서)
- 관련: [ADR 0017](../../decisions/0017-desktop-app-shell-and-redesign.md) 결정 8(앱은 웹 주소를 연다)·**결정 10(이 계획)**,
  [ADR 0050](../../decisions/0050-account-email-and-discord-link.md)(계정 메일), [계획 0088](0088-discord-login-and-password-reset.md)(재설정 링크),
  [계정 계약](../../../contracts/accounts.md), [FE 제안서](../../design/fe/fe-server-proposal.md) 할 일 9

## 문제와 완료 기준

비밀번호 재설정 메일의 링크(`https://app.posegood.site/#password-reset?token=…`)는 기본 브라우저에서 열린다.
데스크톱 앱 사용자는 브라우저에서 재설정을 끝내고 앱으로 돌아와 다시 로그인해야 한다. 데스크톱 앱은 브라우저를
쓰지 않으려고 쓰는 것인데 이 흐름만 브라우저로 넘어간다(2026-11-29 PR #147 검토 중 확인).

재설정은 **링크를 유지**하고, 브라우저에서 앱으로 넘겨 주는 길을 더한다(ADR 0017 결정 10).

### 바뀐 흐름

```
메일 링크 클릭
  → 브라우저: 링크 확인(A20) → 「비밀번호 재설정」 화면 + [PoseGood 앱에서 열기]
      ├─ 버튼 안 누름 / 앱 없음 / 열기 거절 → 지금처럼 브라우저에서 저장
      └─ 버튼 → 브라우저 「PoseGood을(를) 여시겠습니까?」 → 허락
           → 앱(posegood://password-reset?token=…): 링크 검사 → 창을 앞으로
               ├─ 웹 화면이 떠 있음 → 해시만 바꿈 → hashchange → 재설정 화면
               ├─ 꺼져 있음 → 시작 인자로 받아 처음 열 때 해시를 붙임
               └─ 불러오는 중·연결 실패 → 열 때 붙임(연결 실패면 바로 다시 연결)
           → 앱에서 같은 토큰을 다시 확인(A20) → 새 비밀번호 저장(A21) → 앱에서 로그인
```

### 완료 기준

- 브라우저 재설정 화면에 「PoseGood 앱에서 열기」가 보인다 — 앱 밖의 Windows 브라우저이고, 서버가 토큰을 확인한 뒤일 때만.
- 누르고 허락하면 앱이 앞으로 나와 같은 토큰의 재설정 화면을 연다. 앱이 꺼짐·켜짐(창 하나 유지)·연결 실패 화면 어느 상태든 같다.
- 앱은 `posegood://password-reset?token=<base64url 16~128자>`만 받는다. 다른 경로·검색어·조각·잘못된 토큰은 버린다.
- 앱이 없거나 거절하면 브라우저에서 지금처럼 계속할 수 있다.
- BE·메일 내용·계약은 바뀌지 않는다.

## 범위와 제외

| 영역 | 파일 | 내용 |
|---|---|---|
| Electron | `frontend/electron/deep-link.cjs`(새) | 링크 검사(`parseDeepLink`), 실행 인자에서 찾기(`findDeepLink`), 해시 붙이기(`linkURL`) |
| Electron | `frontend/electron/main.cjs` | 프로토콜 등록(`registerLinkScheme`), 시작 인자·`second-instance`·macOS `open-url` 처리(`openDeepLink`), 화면을 열 때 붙이기(`takeLinkURL`, `openApp`) |
| 웹 | `frontend/src/features/desktop/appLink.ts`(새) | 앱으로 넘길 주소(`desktopResetLink`), 권할지(`canOfferDesktopApp` — 앱 밖 + Windows) |
| 웹 | `frontend/src/features/auth/MailAccessPage.tsx` | 재설정 비밀번호 단계에 버튼·안내 한 줄, 누르면 「앱이 없으면 여기서 계속」 안내 |
| 시험 | `scripts/deep-link.test.cjs`(새, `npm test`에 넣음), `appLink.test.ts`(새), `MailAccessPage.test.tsx` | 아래 검증 |

**제외**: 가입 이메일 인증(6자리 코드라 이미 앱 안에서 끝남), 메일 링크 자체를 `posegood://`로 바꾸기(앱 없는 사람이 못 엶),
설치 프로그램(nsis) 전환([ADR 0017](../../decisions/0017-desktop-app-shell-and-redesign.md) 남은 결정), macOS 패키징(지금 Windows만 배포).

## 작업 단계

- [x] 관련 문서와 현재 구현 확인 (main.cjs 단일 창·`second-instance`, `LocalServiceApp` `hashchange`, 토큰 = 32바이트 base64url 43자 `SocialPending.random`)
- [x] 링크 검사 모듈 + `node --test` 시험
- [x] main.cjs 연결
- [x] 웹 버튼 + 시험
- [x] `npm run lint`, `npm test`, `npm run build`
- [x] 문서: ADR 0017 결정 10, FE 제안서 할 일 9·10·2.1, `docs/index.md`
- [ ] **11/30 FE 검토**: 아래 「내일 확인할 것」
- [ ] 실기: 설치판에서 브라우저 링크 → 앱
- [ ] 커밋(로컬) → PR은 FE가 정할 때
- [ ] 실기 결과 기록 뒤 `completed/`로

## 내일 확인할 것 (11/30)

1. **코드 읽기**: `git diff develop -- frontend/electron frontend/src` — 특히 `openDeepLink`가 웹 화면이 떠 있을 때
   `loadURL(같은 주소#해시)`로 같은 문서 이동만 하는지(측정 중이어도 화면을 다시 읽지 않음).
2. **버튼 위치·문구**: 「PoseGood 앱에서 열기」가 재설정 화면 아래쪽 보조 버튼(`btn-quiet`)이다. 문구 개선(할 일 10)과 같이 볼지.
3. **실기 순서**(설치판):
   1. `npm run desktop:pack` → 바탕화면 바로가기로 한 번 실행(등록) →
      `reg query HKCU\Software\Classes\posegood\shell\open\command`로 `release\win-unpacked\PoseGood.exe`를 가리키는지.
   2. 앱 **꺼진 상태**에서 Windows Chrome으로 재설정 메일 링크 → 버튼 → 「열기」 → 앱이 재설정 화면으로 뜨는지.
   3. 앱 **켜진 상태**(로그아웃, 로그인 화면)에서 같은 시험 → 창이 하나로 남고 앞으로 나오는지.
   4. 인터넷을 끊어 **연결 실패 화면**인 상태에서 링크 → 인터넷을 켜면 재설정 화면으로 이어지는지.
   5. 새 비밀번호 저장 → 앱에서 그 비밀번호로 로그인.
   6. 브라우저에서 「열기」 거절 → 브라우저에서 저장되는지.
   - 개발 실행으로 빠르게 볼 때: `npm run dev` 켠 뒤 `npx electron electron/main.cjs "posegood://password-reset?token=<토큰>"`(등록은 안 함).
4. **개발자 옵션**: FE `AGENTS.md`는 새 사용자 기능에 개발자 옵션 재현을 두라고 한다. 위 개발 실행 명령으로 재현할 수 있어
   버튼을 따로 둘지 정한다(지금은 안 둠).

## 결정과 진행 기록

- **2026-11-29 재설정은 링크 유지**: 6자리 코드(A안)는 앱 안에서 끝나지만 BE 변경이 필요하고, 웹 사용자에게는 링크가 더 간단하며
  긴 토큰이 추측에 강하다. Discord도 데스크톱 앱에서 재설정 링크가 브라우저로 열린다. 링크를 앱으로 넘기는 B안을 골랐다(FE만, BE 변경 없음).
- **등록 대상 실행 파일**: portable은 임시 폴더에 풀리므로 시작 프로그램과 같이 `PORTABLE_EXECUTABLE_FILE`(원래 EXE)을,
  `desktop:pack`(실행기 + `release/win-unpacked`)은 `win-unpacked/PoseGood.exe`를 등록한다(`loginExecutable`). 실행할 때마다 다시
  등록해 exe를 옮겨도 한 번 실행하면 맞춰진다. 개발 실행·자동 점검(`--posegood-smoke-hidden`)은 등록하지 않는다.
- **버튼은 확인된 토큰에서만**: 서버 확인(A20) 뒤 새 비밀번호 단계에서만 보여 만료된 링크를 앱으로 넘기지 않는다. 앱도 받은 토큰을 다시 확인한다.
- **로그인한 상태**: 웹과 같이 로그인 중에는 재설정 링크를 무시한다(`LocalServiceApp` 기존 동작). 바꾸지 않는다.
- **연결 실패 화면에서 링크를 받으면 바로 다시 연결**한다. 사용자가 방금 링크를 눌렀으므로 「다시 시도」를 기다리게 하지 않는다. 못 열면 링크를 남겨 다음 시도에 붙인다.
- 2026-11-29: 사용자는 계획만 요청했으나 구현까지 진행됐다. 변경은 남기고 11/30에 검토하기로 했다(커밋 전).

## 검증 결과와 남은 한계

2026-11-29 작업 PC(Windows, PowerShell `frontend/`):
- `node --test` 4파일(새 `deep-link.test.cjs` 포함): 12 / 12 통과. 받는 링크(끝 `/` 있음·없음), 버리는 링크
  (다른 scheme·`verify-email`·다른 경로·사용자 정보·조각·검색어 추가·토큰 중복·짧은 토큰·인용부호·600자·숫자·null), 실행 인자 찾기, 해시 붙이기.
- `npx vitest run` 새 시험: `MailAccessPage`(확인된 재설정 링크에서만 버튼, 앱 안·만료 링크에는 없음, 누르면 안내)·`appLink` 6 / 6 통과.
- `npm run lint` 오류·경고 0. `npm run build` 통과(기존 500kB 묶음 경고만). `node --check electron/main.cjs` 통과.
- `npm test` 전체: 1053 통과 / 1 실패 — `recordTimezone.test.tsx` 1건은 이 변경을 빼도(develop) 똑같이 실패하는 기존 문제.
  vitest가 실패해 `npm test`의 node 시험 단계는 위처럼 따로 돌렸다.

2026-11-29 Electron 실행 시험(숨긴 창·격리 프로필, 일회성 스크립트 — 저장소에 넣지 않음):
- **개발 실행**(`electron main.cjs` + 로컬 Vite, 재설정 확인 A20은 가짜 204): 4 / 4 통과 — ① 꺼진 앱을 링크로 시작 → 새 비밀번호 화면,
  주소창 해시 지워짐, 앱 안에는 「앱에서 열기」 없음 ② 켜진 앱(로그인 화면)에 두 번째 실행으로 링크 → 같은 문서(다시 읽지 않음)에서
  새 비밀번호 화면, 두 번째 실행은 0으로 끝남 ③ 켜진 앱에 잘못된 링크 4종(짧은 토큰·`verify-email`·검색어 추가·https) → 무시
  ④ 잘못된 링크로 시작 → 보통 로그인 화면. (개발 모드는 StrictMode라 A20이 두 번 나간다 — 운영 빌드에서는 한 번)
- **설치판**(`npx electron-builder --win --dir` → `release/win-unpacked/PoseGood.exe`, 화면은 운영 `app.posegood.site`, API는 CDP로 가로채 로컬 응답):
  3 / 3 통과 — ① 켜진 앱에 링크 → 같은 문서에서 새 비밀번호 화면 ② 연결 실패 화면(`POSEGOOD_APP_URL=https://127.0.0.1:9/`)에 링크 → 앱이 죽지 않고
  연결 실패 화면 유지 ③ 점검 모드는 레지스트리에 `posegood`을 쓰지 않음(전후 확인).
- 작업 환경 주의: VS Code 안의 셸은 `ELECTRON_RUN_AS_NODE`가 켜져 있어 EXE·electron이 Node로 떠 `bad option`으로 끝난다. 시험 전에 지운다.
- 기존 `scripts/smoke-packaged-ui.mjs`는 지금 실패한다(`packaged reset entry` 시간 초과). 화면이 앱 안(`app://`)에 있던 옛 구조를 기준으로
  `app://` 페이지에서 로그인 화면을 찾기 때문으로 보인다(F14 뒤 연결 중 화면만 `app://`). 이 변경과 무관해 보이나 develop으로 다시 만들어 확인하지는 않았다.

2026-11-29 데스크톱 앱 사용자 흐름(이 계획 범위 밖, 같은 날 함께 확인 — 개발 실행 Electron + `browser-smoke` Vite(합성 카메라만) + 이 PC의
로컬 Docker compose API·MySQL·판정. 학교 서버·운영 DB에는 요청 없음, 계정은 로컬 DB의 `@example.invalid`):
- 5 / 5 통과 — A 가입 → 3/3 자세 등록(B1) → 「앱 시작」(카메라가 이어져 바로 「측정 시작」) → 첫 측정 → 오늘 기록 · B 빈 프로필에서 로그인 →
  B1 없이 측정 → 오늘 기록 2건 · C 앱 재실행 → 자동 로그인 → 기록 → 「프로필 설정」 → 「서버 계정 탈퇴」 → 「탈퇴」(A7 204) → 로그인 화면 ·
  D 같은 계정 로그인 403 「탈퇴한 계정입니다…」, 같은 이메일 재가입 409 「가입할 수 없는 이메일이에요…」 · E 강제 종료 뒤 재실행(아래).
- 추가 5 / 5 통과 — F 한 PC 두 계정: 로그아웃 뒤 다른 계정은 오늘 기록 0건·사이드바 이름 바뀜, 첫 계정으로 돌아오면 1건 ·
  G 비밀번호 변경: 바꾼 PC는 「비밀번호를 변경했어요. 새 비밀번호로 로그인해 주세요.」, 다른 기기는 새로고침 때 로그아웃, 옛 비밀번호
  「이메일 또는 비밀번호가 맞지 않아요.」, 새 비밀번호 로그인 · H 같은 계정 두 기기: PC 측정 중 노트북 시작 → S1 409 「측정을 시작하지 못했어요 /
  다른 기기에서 측정 중이에요…」 + 카메라 꺼짐 + 「다시 준비하기」, PC가 끝내면 노트북 측정 시작 · I 틀린 비밀번호 「이메일 또는 비밀번호가 맞지 않아요.」,
  12자 미만 비밀번호·잘못된 이메일은 가입 요청 없이 칸 안내 · J 가입 때 자세 건너뜀 → 측정하기에서 등록(B1) 뒤 측정, 4초 앉음 + 10초 자리 비움 →
  서버 요약 total 14000ms·valid 4250ms(비운 시간은 유효 시간에서 빠짐)·「보이지 않」 안내, 「다시 등록」 → 새 B1.
- 시험 뒤 로컬 compose는 `docker compose down`(볼륨은 남김)으로 내리고 Docker Desktop도 껐다.
- 발견: 쿠키가 바뀐 직후 약 30초 안에 **강제 종료**하면 다시 켰을 때 로그아웃된다(가입 2초 뒤 종료 → 401, 40초 뒤 → 유지, 정상 종료는 늘 유지).
  그대로 두기로 했다 — 원인·위험 구간·고칠 때 방법은 [FE 제안서 「데스크톱 앱 강제 종료 직후 로그아웃 막기」](../../design/fe/fe-server-proposal.md#데스크톱-앱-강제-종료-직후-로그아웃-막기).

계획했지만 아직 안 한 검증: 위 「내일 확인할 것」 3 가운데 실제 등록(HKCU)·브라우저 「열기」 묻기·portable EXE·연결 실패 뒤 인터넷 재연결로 이어 열기·꺼진 설치판을 링크로 시작.

남은 한계:
- 프로토콜은 앱을 한 번 실행해야 등록된다. 받은 exe를 한 번도 실행하지 않았거나 옮긴 뒤 실행하지 않았으면 「열기」가 아무 일도 하지 않는다(브라우저에서 계속하면 됨).
- 로그인한 상태의 앱은 재설정 링크를 무시한다(웹과 같음). 앱은 14일 자동 로그인이라 웹보다 자주 생기고, 이때 창만 앞으로 나오고 아무 안내가 없다(개선 후보).
- `frontend/electron/` 변경이라 기존 EXE 사용자는 새 EXE를 받아야 한다. 웹 버튼은 Vercel 배포 즉시 보이므로, 옛 EXE 사용자는 눌러도 반응이 없다(배포 순서·공지).
- portable EXE는 실행할 때마다 압축을 풀어, 브라우저에서 넘길 때 두 번째 실행이 몇 초 걸릴 수 있다(실기 확인).
- 아무 웹사이트나 `posegood://` 링크를 만들 수 있어 남의 재설정 토큰으로 화면을 열게 할 수는 있다. 지금 https 메일 링크로도 같고 재설정은 자동 로그인하지 않아 새 위험은 아니다. 토큰은 두 번째 실행의 명령줄 인자로 잠깐 보인다(같은 PC 안, 일회용·만료 있음).
- 앱을 지워도 HKCU 등록은 남는다(portable이라 제거 단계가 없음). 남은 등록은 없는 exe를 가리켜 아무 일도 하지 않는다.
- 브라우저는 앱이 없는지 알려 주지 않아, 앱이 없을 때 버튼은 아무 반응이 없다. 누를 때 「앱이 없으면 여기서 계속」 안내로 대신한다.
