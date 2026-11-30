# 개발자 도구를 설정식 목록으로 정리

- 상태: completed
- 담당: frontend
- 시작일: 2026-11-29
- 관련: [계획 0086](0086-developer-tool-tabs-and-desktop-observation.md)(탭 도입), [계획 0089](0089-email-recovery-social-link.md)(계정 메일 합성 점검)

## 문제와 완료 기준

개발자 도구가 위쪽 칩 탭 6개 + 탭마다 2열 카드였다. 카드 높이·설명 방식(접기 / 상태 줄 / 버튼)이 제각각이었고, 「계정 인증 흐름」이 「화면·모션」 탭 안 접기 속에 있었다. 사용자(FE 담당)는 화면이 한눈에 들어오지 않는다고 했다.

완료 기준: 기능은 그대로 두고 배치·문구·스타일만 바꾼다. 앱의 설정 화면과 같은 모양으로 주제별 카드 안에 도구를 한 줄씩 놓는다. 관련 단위 시험과 `npm run check`, 개발 서버 화면 확인.

## 범위와 제외

`frontend/src/pages/DeveloperToolsPage.tsx`, 새 `features/developer/DeveloperRow.tsx`, 줄 안에 들어가는 `CameraFaultTests`(compact)·`AlertPreview`·`CameraWindowTest`의 겉모양, `styles/forest.css`, 관련 시험과 `scripts/smoke-developer-page.mjs`.
`features/auth/AccountFlowPreview.tsx`는 계획 0101 브랜치가 바꾸고 있어 건드리지 않았다. 카메라·서버·기록 동작은 바꾸지 않았다.

## 결정과 진행 기록

- 사용자에게 고른 방식(11/29): 개발자 도구 흔한 모양 네 가지(설정식 묶음 목록, 스토리북식 카탈로그, Ctrl+K 실행창, 화면 구석 패널) 중 **설정식 묶음 목록**. 앱 설정 화면과 같은 모양이고, 재현 화면은 이미 팝업으로 열려 목록에서 버튼 하나면 된다.
- 탭을 없애고 한 페이지에 카드 7개: 오류 화면 · 카메라 · 알림·연결 · **계정**(새로 만듦) · 화면·모션 · 기록·수집 · 실행 정보(이전 「상태·버전」, 버전 정보가 없어 이름을 바꿈).
- 한 줄 규칙: 왼쪽 이름 + 설명 한 줄(상태 값도 여기), 오른쪽 고르기 칸 + 버튼. 버튼 글자는 짧게(재현 / 열기 / 이동 / ~로), 무엇을 하는지는 `aria-label`(예: 「카메라 오류 안내 재현」)에 둔다. 팝업·이동 버튼 뒤의 `›`, 새 탭의 `↗`는 CSS로 붙여 글자에 섞이지 않는다.
- 실제 화면·장치를 쓰는 줄에만 「실제」 표시. 표시가 없는 줄은 합성 미리보기.
- 합친 줄: 「그래픽 가속 상태」 + 「성능 안내 팝업」 → 「그래픽 가속 안내」(고르기에 「이 기기 실제 확인」 포함). 「실제 카메라 연결」은 상태 줄과 이동 버튼만 남기고 「추적 속도·떨림 점검」은 바로 아래 줄.
- 남긴 것: 「기존 CSV 수집」(사용자 확인).
- 웹 오류 그림 미리보기는 페이지에서 빼고 「재현」 팝업에서 본다. 「앱 오류」를 고르면 「렌더링 예외」 버튼이 같은 줄에 나온다.
- 알림 표시: 버튼 4개 → 「알림 종류」 고르기 + 「띄우기」.
- 쓰는 곳이 없어진 `AppearanceDiagnostics`와 탭·카드 CSS(`dev-jump-nav`, `dev-section*`, `dev-tool-grid`, `dev-tool-card*`, `dev-select-action`, `dev-error-*`)를 지웠다.

## 검증 결과와 남은 한계

- `npx vitest run`: 관련 시험(DeveloperToolsPage 9개, AlertPreview, CameraFaultTests, CameraWindowTest, LocalServiceApp.accounts, ServiceApp) 통과.
- `npm run check`: Vitest 1050개 통과·1개 실패. 실패로 check가 빌드 전에 멈춰서 `npm run build`(tsc + Vite)와 Node 시험 8개를 따로 돌렸고 모두 통과했다. `git diff --check` 통과. 실패한 `src/features/history/recordTimezone.test.tsx` 1개는 이 PC의 로캘 때문에 실패(「오전」 대신 「AM」). 원래 작업 폴더(다른 브랜치)에서도 똑같이 실패해 이 변경과 관계없다.
- 개발 서버(5174, 로컬 개발 계정)에서 1440·800 너비 화면을 확인했다. 웹 오류 재현, 계정 메일 흐름, 준비 단계·차트·설명, 카메라 오류 안내 팝업이 열리고 닫혔다.
- `npm run test:developer-page`는 패키징된 EXE(`release/win-unpacked`)가 있어야 돌아서 이번에는 실행하지 않았다. 스크립트는 새 구조에 맞게 고쳤고 `node --check`로 문법만 확인했다. 고치기 전에도 develop에서 섹션 5개, `.dev-data-banner` 같은 예전 구조를 기대하고 있었다.
