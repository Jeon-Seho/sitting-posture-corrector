# 코드 구조와 수정 위치

2026-10-01에 기존 동작을 유지하면서 앱 조립, 기능별 상태·저장, HTTP, 추론, 시간 판정을 분리했다.
구조 정리는 프레임워크·라이브러리·버전·저장 키·기존 계약을 유지했다.
후속 서버 연결은 새 입력/응답 계약과 선택 필드·`dev-server` 명령을 추가했다([ADR 0020](decisions/0020-single-api-decision-engine.md)).
전체 저장소를 하나의 거대한 계층 구조로 재배치하지 않고 기존 frontend/backend/model/contracts 경계를 유지한다.

## 전체 지도

```text
frontend/src/
  app/                    앱 조립, 화면 이동, 사이드바, 저장소 안내
  features/
    auth/                 로컬 가입·동의 화면, 계정 서버 연결 전 입력
    dialog/               공통 확인창·키보드 초점과 동작 생명주기
    mediapipe/            SDK 준비, 13점 원본 선택, 추론 주기·메트릭 (React·그리기·저장 없음)
    camera/               카메라 장치, 원본 관측의 특징·그리기 연결, 기준 자료 보존
    developer/            /dev 로컬 연구 화면·수집·모델 비교
    forecast/             #forecast 로컬 LSTM 비교 실험 연결
    profile/              프로필 편집, 로컬 자료 삭제 확인
    session/              측정 화면, 결과·이벤트 표시, 저장·복구
      engine/             상태·시간 정책, 합성 시나리오, 화면 snapshot
      server/             서버 계약·순서 큐·복구·결과 투영·전용 화면
    history/              기록·달력·상세 조회
    storage/              저장 타입, 검증, 브라우저 IO, 기록 변환
    testing/              명시적 개발 테스트 모드의 합성 카메라·시계
  pages/                  측정 준비·자세 등록·수집·설정·로그인 화면
  components/             여러 화면에서 쓰는 UI·카메라 표시
  hooks/                  카메라·수집·세션·탭 잠금 React 연결
  lib/                    통계·표시·수집 도구와 기존 공개 진입점
  data/                   설정 기본값, 발표용 예시 기록 생성기
  styles/                 토큰·레이아웃·컴포넌트·화면별 스타일
  styles.css              기존 순서를 유지하는 스타일 import

backend/
  api/                    org.posegood.api (API 하나, ADR 0020)
    .../common/           오류 응답·KST 시각·JSON
    .../contract/         경계 계약 record
    .../engine/           판정 엔진; 시간 임계값 비교는 DecisionRules에만
    .../policy/           threshold_policy 찾기·추가
    .../account/          인증·CSRF·현재 주체·비밀번호·탈퇴
    .../session/          세션 생성·특징·종료, 진행 중 상태, 추론 호출, DB 기록
    .../workspace/        설정 저장·검증, 기록 조회(세션 테이블에서 다시 만듦)·삭제
    .../realtime/         /realtime WebSocket(좌표 프레임)
    .../system/           health, DB V2.6 확인

model/
  prototype/              판정 가능 프레임 검사(코·양 어깨·양 귀). 앱은 판정하지 않는다
  inference/              Python 추론 HTTP 경계와 규칙 점수
  analysis/               별도 CSV 연구 분석
    dataset/              명시적 설정·CSV 검증·참여자 분할·시간 창·산출물
database/                 DB 담당 스키마 V2.7·시드·마이그레이션(API는 검증만)
infra/                    컨테이너 빌드·Nginx·배포 안내
compose.yaml              서버 개발용 전체 서비스·private 네트워크·볼륨
contracts/                버전 있는 JSON Schema와 합성 예제
tools/                    실행·검증·시험 서버 관리
  browser/                공통 CDP·Chrome, 수동 테마·JWT와 날짜별 누적값 검사 진입점
tests/                    남은 Python 계약·추론·연구·배포 보호 검사
```

Java 트리의 `.../`는 `src/main/java/org/posegood/api` 경로를 줄인 표시다.

## 프론트 수정 위치

| 바꿀 내용 | 시작할 파일 | 책임 |
| --- | --- | --- |
| 메뉴·화면 연결 | [앱](../frontend/src/app/ServiceApp.tsx), [탐색 정의](../frontend/src/app/navigation.ts) | 컨트롤러와 화면 조립. 개별 기능 내부 구현은 넣지 않는다. |
| 프로필 편집·삭제 확인 | [프로필 hook](../frontend/src/features/profile/useProfileForm.ts), [화면](../frontend/src/features/profile/ProfilePage.tsx) | 입력·저장·취소와 확인창을 구분한다. |
| 확인창 키보드·초점 | [공통 확인창](../frontend/src/features/dialog/ConfirmDialog.tsx), [초점 처리](../frontend/src/features/dialog/modalFocus.ts) | 취소 우선·native modal·Tab 순환·초점 복귀·중복 실행 차단 |
| 측정 시작·결과 보관 | [세션 hook](../frontend/src/features/session/useSessionPersistence.ts) | 서버 측정을 시작하고, 서버 기록 화면(R1)이 붙기 전까지 결과를 이 기기에도 남긴다. 이어하기·재전송은 없다(ADR 0024). |
| 서버 측정 (`/realtime`) | [LiveSession](../frontend/src/features/session/live/LiveSession.ts), [메시지](../frontend/src/features/session/live/messages.ts), [좌표 구간](../frontend/src/features/session/realtime/frames.ts) | S1 → `hello`·`ready` → 0.5초 좌표 구간 → `end`. 판정은 하지 않고 서버가 보낸 것만 상태로 만든다(ADR 0021). |
| 측정 화면 | [화면 hook](../frontend/src/features/session/live/useLiveSession.ts), [화면](../frontend/src/features/session/live/LiveSessionPage.tsx) | 카메라 프레임 전달, 영상 멈춤(`away`)·카메라 빠짐·크기 변경 종료, 소리·알림, 측정 상태·종료를 작은 창에 알림(`sessionControl.ts`). |
| 자세 등록 | [평균](../frontend/src/features/baseline/landmarkCapture.ts), [B1](../frontend/src/features/baseline/client.ts), [측정마다 기준](../frontend/src/features/baseline/useServerBaseline.ts) | 앱이 관절 9개 3초 평균을 내서 B1로 저장(10/20 전체 회의). 측정할 때마다 등록하고 끝나면 버린다(ADR 0055, B2는 안 씀). |
| 서버 요청 공통 | [API](../frontend/src/features/platform/api.ts), [로그인 정보](../frontend/src/features/platform/serverAuth.ts) | `/api` 접두사, 쿠키, CSRF·계정 헤더, 502·503 재시도. 로그인 정보는 BE 로그인 연결이 채운다. |
| 기록 속 서버 결과 | [SessionView 형식](../frontend/src/features/session/server/contracts.ts), [검증](../frontend/src/features/session/server/validation.ts), [사건 투영](../frontend/src/features/session/server/projection.ts) | R1 `RecordItem.server.view`의 형식·일관성 검사와 기록 화면용 사건 행. |
| 저장 형식·손상 검사 | [타입](../frontend/src/features/storage/types.ts), [검증](../frontend/src/features/storage/validation.ts) | localStorage 키와 기존 자료 호환성을 유지한다. |
| 저장 읽기·쓰기 | [저장소](../frontend/src/features/storage/localRepository.ts) | 원본 보존, 쓰기 전 검증을 담당한다. |
| 기록 집계 | [기록 함수](../frontend/src/features/storage/records.ts), [기록 화면](../frontend/src/features/history/LocalHistory.tsx) | 계산/변환과 React 표시를 분리한다. |
| 기록 상세·달력 | [상세](../frontend/src/features/history/RecordDetails.tsx), [달력](../frontend/src/features/history/RecordCalendarPage.tsx), [발표용 예시 기록](../frontend/src/data/exampleRecords.ts) | 저장된 사건·설정을 표시하며 없는 자료는 추정하지 않는다. 예시 기록은 설정의 토글로만 보이고 저장하지 않는다. |
| 카메라 | [카메라 hook](../frontend/src/hooks/useCamera.ts), [카메라 기능](../frontend/src/features/camera/) | React 생명주기와 순수 처리/모델 어댑터를 구분한다. 프레임 반복 타이머는 숨은 탭에서도 늦춰지지 않게 Worker로(`frameTimer.ts`, 2026-10-26). |
| 데스크톱 작은 창 | [작은 창](../frontend/src/features/camera/CameraWindow.tsx), [열기·닫기](../frontend/src/features/camera/useCameraWindow.ts), [Electron 창 정책](../frontend/electron/camera-window.cjs) | 데스크톱 앱에서만. 화면이 `window.open('about:blank', 'posegood-camera')`로 열고 portal로 같은 스트림을 그린다. 크기·테두리 없음·항상 위·허용 주소는 main이 정한다([ADR 0017](decisions/0017-desktop-app-shell-and-redesign.md), [계획 0057](plans/active/0057-native-camera-window-and-design-review.md), lellon0403 develop PR #64). |
| 색·서체·간격 | [토큰](../frontend/src/styles/base.css), [스타일 진입](../frontend/src/styles.css) | import 순서는 기존 cascade와 같게 유지한다. |

`lib/engine.ts`, `lib/serviceStore.ts`는 기존 소비자에게 같은 API를 제공하는 작은 export 진입점이다.
새 기능을 이 파일에 다시 모으지 않는다. 서버 모드는 서버 사건만 소비하고 프론트 시간 엔진을 실행하지 않는다.

## 서버·Python 수정 위치

| 바꿀 내용 | 위치 | 책임 |
| --- | --- | --- |
| 세션 HTTP·처리 순서 | [SessionController](../backend/api/src/main/java/org/posegood/api/session/SessionController.java), [SessionService](../backend/api/src/main/java/org/posegood/api/session/SessionService.java) | 세션 잠금 안에서 추론 → 판정 → DB 기록; 재시도 hash |
| 추론 연결 | [InferenceClient](../backend/api/src/main/java/org/posegood/api/session/InferenceClient.java) | FastAPI 호출과 출력 검증(502) |
| DB 기록 | [SessionRepository](../backend/api/src/main/java/org/posegood/api/session/SessionRepository.java) | 세션·기준 자세·사건·제외 구간 (일별 통계는 쓰지 않음 — Spark J2) |
| 입력 순서·종료 | [SessionEngine](../backend/api/src/main/java/org/posegood/api/engine/SessionEngine.java) | 중복·역순·누락과 결정 적용 조정 |
| 시간 누적·사건 통계 | [Timeline](../backend/api/src/main/java/org/posegood/api/engine/Timeline.java), [EpisodeLedger](../backend/api/src/main/java/org/posegood/api/engine/EpisodeLedger.java) | 유효/제외 시간과 사건 이력; 시간 임계값 비교 없음 |
| 시간 조건 | [DecisionRules](../backend/api/src/main/java/org/posegood/api/engine/DecisionRules.java) | 시간 임계값 비교는 이 파일 하나에 유지 |
| 실시간 채널 | [RealtimeHandler](../backend/api/src/main/java/org/posegood/api/realtime/RealtimeHandler.java) | `/realtime` 좌표 프레임 → `FrameFeatures`, 같은 처리 경로 사용 |
| 계정·탈퇴 | [AccountService](../backend/api/src/main/java/org/posegood/api/account/AccountService.java) | 가입·비밀번호·탈퇴 유예·일괄 삭제 |
| FastAPI 앱 조립 | [app.py](../model/inference/app.py) | 앱 생성, 라우터·오류 처리 연결; 기존 `model.inference.app:app` 실행 유지 |
| 추론 계약·현재 점수·HTTP | [schemas.py](../model/inference/schemas.py), [service.py](../model/inference/service.py), [routes.py](../model/inference/routes.py) | 계약/점수/전달 분리; 학습 모델이나 시간 엔진이 아님 |
| 개발 명령 | [dev.py](../tools/dev.py), [dev_tasks.py](../tools/dev_tasks.py), [runtime.py](../tools/runtime.py) | CLI/작업 순서/실행 경로 분리 |
| 개발 서비스 생명주기 | [service_processes.py](../tools/service_processes.py) | 로컬 API·추론의 준비·종료·회수. 구형 종합 HTTP 검사는 삭제했다. |
| 브라우저 점검 | [browser](../tools/browser/), [합성 입력](../frontend/src/features/testing/) | 공통 CDP·Chrome과 수동 테마·JWT·자정 점검. `midnight.mjs`는 준비된 시험 API·DB·Vite를 대상으로 합성 카메라 입력을 보내 등록·측정·날짜별 보관·기록 표시를 확인한다. 일반 개발·빌드는 합성 입력을 활성화하지 않는다. |
| 학습 자료 준비 | [dataset](../model/analysis/dataset/) | 참여자 분할 후 실제 시각·품질·라벨·구간 경계를 유지해 창을 만든다. |
| 서버 개발 실행 | [server_dev.py](../tools/server_dev.py), [frontend_proxy.py](../tools/frontend_proxy.py) | 임시 MySQL·API·FastAPI와 loopback 개발 프록시 실행·전체 종료 감시 |

## 작성 원칙과 검증

- 함수는 한 책임을 담고, 분기·오류 처리·JSX·JSON·XML을 일반적인 여러 줄 형식으로 쓴다.
- 부작용이 있는 IO·React hook·HTTP 어댑터와 순수 계산을 구분한다.
- 새 파일은 기능이나 경계가 생길 때 만든다. 구현 하나를 감싸기 위한 인터페이스·중복 계층은 추가하지 않는다.
- 공유 타입은 실제 생산자 책임에 두고, 기능 모듈이 앱 화면 조립 코드에 의존하지 않게 한다.
- 기존 API·저장·시간 의미를 바꾸면 계약·합성 회귀 검증과 관련 결정을 함께 갱신한다.
- `.editorconfig`의 들여쓰기·개행을 따른다. 이번 포맷 도구는 임시 실행했으며 프로젝트 의존성에 추가하지 않았다.

기본 검증은 `make check`다. [품질 기준](quality.md)을 함께 확인한다.

로컬 관측·연구 경계는 [개발 모듈](../frontend/src/features/developer/README.md)과 [예측 화면](../frontend/src/pages/ForecastPage.tsx)을 따른다.
