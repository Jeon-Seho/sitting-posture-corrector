# 앱 기능이 없는 REST 4개 삭제

- 상태: in_progress (1단계 S2·R2·S5·S6 삭제 2026-10-29 통과, 2단계 S3·R3·C1 삭제 2026-11-12 통과, 3단계 A6 삭제 2026-12-01, 4단계 W1 `records`·B1·B2 삭제 2026-12-02 통과(PR 전). 남은 것: 다른 담당 알림)
- 담당: Kimyoujin(BE)
- 시작일: 2026-10-28 (2026-10-29 develop의 계획 0060·0061과 번호가 겹쳐 0061 → 0062로 바꿈)
- 관련 요구사항/ADR: [ADR 0021](../../decisions/0021-app-sends-information-server-judges.md)(앱은 좌표만, `/v2/realtime`), [BE API 명세](../../design/api-spec.md), [계약 accounts.v2](../../../contracts/accounts.md), FE 요청 BE-1([FE 제안서](../../design/fe/fe-server-proposal.md) 0장)

## 문제와 완료 기준

API를 한 번에 만들면서 앱 기능이 없는 경로까지 생겼다. 앱(FE V3)이 부르는 것은 A2~A5·A8, B1·B2, S1·S4, `/v2/realtime`이고,
W1·W2·A6·A7·C1·R1·R3은 화면이 있어 연결만 남았다. 아래 4개는 쓰는 화면도 계획도 없다.

**2026-11-12 다시 확인:** W1·W2·A6·A7·R1은 앱에 연결됐다. S3·R3은 지웠다(D-88). C1은 부르는 화면도 계획도 없어 지우기로 했다. W1 응답의 `records`는 R1이 기록을 맡아 빼기로 했다(아래 「남긴 것」). H1 `GET /health`는 앱이 부르지 않지만 배포 확인과 평소 상태 확인(컨테이너 healthcheck·gateway)에 쓰여 남긴다. 할 일은 [FE 제안서](../../design/fe/fe-server-proposal.md) 요구 11(BE-21).

| API | 지운 이유 |
| --- | --- |
| S2 `POST /v2/sessions/{id}/features` | 측정은 `/v2/realtime`으로만 한다(ADR 0021). BE-1에서 지우기로 했던 것 |
| R2 `POST /v2/records` | 앱 기록을 서버 판정과 대조해 세션을 닫던 경로. 서버가 측정 종료 때 직접 저장한다. BE-1 |
| S5 `GET /v2/sessions/{id}/metadata` | 쓰는 화면이 없다. 시각은 WS `ready.started_at`·`closed.ended_at`, 기준은 B2, 저장된 세션은 R1 |
| S6 `DELETE /v2/sessions/{id}` | R3 `DELETE /v2/records/{id}`와 같은 일(기록 = 세션) |

완료 기준:

- 4개 경로가 서버에 없다(`MySqlIntegrationTest.unusedRoutesAreRemoved`가 확인).
- 이 경로로 측정하던 Java 시험(`MySqlIntegrationTest`, `SessionServiceTest`)이 `/v2/realtime`과 현재 `frames` 경로로 같은 동작을 확인한다. 당시 함께 고친 `tools/service_smoke.py`는 후속 도구 정리에서 제거했다.
- `make check-backend`의 기본 Java 검사와 명시적 `backend/gradlew -p backend build -Pmysql-integration` 결과를 구분해 확인한다. 2026-10-29 통과 기록은 당시 통합 명령 구성이다.
- 지운 코드는 git 이력(이 계획의 커밋 직전)과 작성자 로컬 백업에 있다.

## 범위와 제외

- 범위(BE): `backend/api`의 `SessionController`·`SessionService`(`features`·`metadata`·`closeForRecord` 삭제), `WorkspaceController`·`WorkspaceService`(`save` 삭제),
  `ServerRecordVerifier` 파일 삭제, `RecordValidator`의 기록 검사 삭제(설정 검사는 W2가 써서 남김), `SessionRepository.closeLost` 삭제,
  `SessionRequests.FeatureResponse` 삭제. 시험 `SessionServiceTest`·`RecordValidatorTest`·`MySqlIntegrationTest`. 당시 수정한 `tools/service_smoke.py`는 후속 정리에서 제거했고 `tools/realtime_client.py`는 유지한다.
  문서 [BE API 명세](../../design/api-spec.md), [백엔드 상태](../../backend-status.md), `backend/README.md`, 계약 `accounts.md`·`contracts/README.md`, `docs/code-structure.md` 한 줄.
- 남긴 것(판단 필요): S3 `POST /v2/sessions/{id}/end` — 앱은 부르지 않지만, S1 뒤 WS가 열리지 않은 세션을 닫을 수단이 이것뿐이다. W1 응답의 `records` — R1과 겹치지만 응답 형식을 바꾸는 일이라 FE가 W1을 붙이기 전에 함께 정한다. **11/12 결정: 뺀다.** 앱은 읽지 않는데 W1을 부를 때마다 서버가 R1과 같은 전체 기록을 다시 만든다.
- 남긴 계약: `feature-response.v1.schema.json`과 예시는 저장소에 남아 있다. 이를 검사하던 `tests/test_feature_response.py`와 HTTP 부하 측정 도구는 후속 정리에서 제거했으므로 현재 사용을 이유로 유지한다고 설명하지 않는다. 계약 파일의 추가 정리는 이 문서 갱신 범위에 포함하지 않는다. 추론 입력 `inference-request.v2`는 API → FastAPI 계약이라 그대로다.
  `SessionService.accept`의 재전송 지문 비교(같은 순번·같은 본문이면 다시 쓰기)는 S2 재시도용이었다. `/v2/realtime`은 중복 순번을 먼저 409로 거절하므로 지금은 닿지 않는다 — 재전송 기억(120개)과 함께 정리할지 따로 정한다.
- 제외: DB(V2.6 그대로), 앱 코드, 다른 담당의 도구(아래 표).

### 다른 담당에게 알릴 것

| 담당 | 고칠 곳 | 내용 |
| --- | --- | --- |
| FE | `docs/design/fe/api-ws-spec.md` 3장(「R2·S2는 서버 코드에 아직 있다」), `fe-server-proposal.md` 1.0·BE-1 | S2·R2·S5·S6 삭제됨. BE-1의 S2·R2 부분 끝 |
| FE | `tools/browser/scenarios.mjs`·종합 `check-browser` | 도구 간소화로 삭제 유지. 구형 S2 시나리오를 다시 쓰는 과제는 폐기하고 현재 개별 점검은 품질 기준을 따름 |
| DevOps | `tools/deploy/smoke.py`·종합 `check-compose` | 원격의 WS 전환 수정까지 검토한 뒤 삭제 유지. 해당 종합 검사의 복원·API 수정 과제는 없음 |
| 부하 측정(benchmark-server) | `tools/benchmark/runner.py`, `tools/server_benchmark.py`, `tests/test_feature_response.py` | 삭제됨. WS 부하 측정 도구로 다시 만드는 과제는 두지 않음. 계약·예시는 남아 있음 |
| 데이터 플랫폼 | `tools/platform/io_api_smoke.py` | S2·S5 제거와 R3 삭제 사용이 코드에 반영됨. 측정은 별도 `ws_realtime_smoke.py`가 담당하며 실제 서버 성공 여부는 명시적 실행으로 확인 |
| 데이터 플랫폼 | `tools/platform/ws_realtime_smoke.py` 정리 단계(`finally`) | R3 삭제 사용이 코드에 반영됨. 현재 환경에서 정리 성공까지 확인하는 것은 별도 서버 점검 범위 |
| PM·문서 | `docs/index.md` | 이 계획 링크 |

## 작업 단계

- [x] 관련 문서와 현재 구현 확인(앱이 부르는 API, 도구가 부르는 API)
- [x] BE 코드 삭제(위 범위)
- [x] BE 시험을 `/v2/realtime`으로 옮김: `SessionServiceTest`(`frames`), `MySqlIntegrationTest`(측정·추론 실패 `stalled`·남의 세션 `not_owner`·경로 삭제 확인), `service_smoke.py`
- [x] BE 문서·계약 동기화
- [x] 단위 빌드 `gradlew -p backend build`
- [x] MySQL이 있는 환경에서 `make check-backend` (2026-10-29)
- [ ] 다른 담당에게 알림(위 표)

## 결정과 진행 기록

- 2026-10-28 사용자 요청: 지워도 되는 API는 지우고 지운 코드는 로컬에 따로 보관. 「지워도 되는 것」은 앱 기능도 계획도 없는 4개로 정했다. S3와 W1 `records`는 위 이유로 남겼다.
- 판정 상태를 잃은 세션(API 재시작 뒤 `SESSION_LOST`)의 DB 행은 R2가 닫았다(전체 MISSING, good=0). R2를 지우면 그 행은 `ended_at` NULL로 남고 R1에 나오지 않는다.
  앱은 이미 R2를 부르지 않았으므로 실제 동작은 바뀌지 않는다. 시작할 때 열린 행을 닫는 등 서버 쪽 정리는 따로 정한다(남은 일).
- REST 오류에서 `SESSION_ENDED`·`INFERENCE_FAILED`가 없어졌다(S2만 냈다). 실시간 연결은 `closed(ended)`·`stalled`로 그대로 알린다.

## 검증 결과와 남은 한계

실행한 것(2026-10-28, Windows):

- `backend/gradlew -p backend build` — **통과.** 시험 147개 중 실패 0, 건너뜀 11(MySQL이 없어 `MySqlIntegrationTest` 11개 — 새 `unusedRoutesAreRemoved` 포함).
  `SessionServiceTest` 3개는 `/v2/realtime` 입력(`frames`)으로 바꿔 통과.
- `python -m py_compile tools/service_smoke.py tools/realtime_client.py` — 통과.

2026-10-29 `python tools/dev.py check-backend`(로컬 MySQL80, 커밋 `1b58f80`) — **통과.** 시험 147개 중 실패 0, 건너뜀 0(`MySqlIntegrationTest` 11개 — `unusedRoutesAreRemoved`, 실시간 측정 9초 요약, `stalled` 뒤 다음 구간, 열린 채 남는 유실 세션 포함).
`service_smoke.py`의 실제 추론 + `/v2/realtime` 측정 6단계도 PASS.

## 2단계: 앱이 부르지 않는 S3·R3·C1 삭제 (2026-11-12)

사용자 요청으로 앱(develop `0c4de46`)이 부르지 않는 REST 3개를 지웠다. 브랜치 `refactor/backend-remove-unused-s3-r3-c1`(develop에서 만듦, 주소는 `/v2` 그대로).

| API | 지운 이유 |
| --- | --- |
| S3 세션 종료 `POST /v2/sessions/{id}/end` | 앱은 측정을 WS `end`로 끝내고, 연결이 끊기면 서버가 마지막 구간 끝에서 끝낸다(ADR 0024). 결과는 S4로 읽는다. 데이터 플랫폼 점검 도구도 11/11 S3 사용을 뺐다(D-88) |
| R3 기록 삭제 `DELETE /v2/records/{id}` | 기록을 지우는 화면이 없다. 11/11 제거로 정함(D-88). 세션 행은 탈퇴 최종 삭제(J3) 때 지워진다 |
| C1 선택 정보 동의·철회 `PUT /v2/consents/optional-profile` | 부르는 화면이 없다. 선택 정보 동의는 가입(A2) 때 받고 W1 `consents.optional_profile`로 읽는다 |

- 코드: `SessionController.end`·`SessionService.end`·`SessionRequests.End`, `WorkspaceController`의 기록 삭제·동의 경로와 `OptionalConsent`, `WorkspaceService.deleteRecord`·`optionalConsent`(그리고 R3만 쓰던 `SessionService` 의존), `SessionService.delete`·`SessionRepository.delete`, `ConsentRepository.optional(owner, agreed, version)`, `IdentityGuard`의 `/v2/consents`.
- 시험(`MySqlIntegrationTest`): 경로 삭제 확인에 3개 추가. S3로 세션을 닫던 두 곳은 앱처럼 WS `end`로 닫는다(`baselinesOwnershipLossAndInferenceFailure`, `baselineRetryIsImmutableAndAnEmptyMeasurementEnds` — 이름 바꿈). R3·S3 재시도 확인 삭제. C1 시험은 가입 동의와 나이 검사만 남김(`registrationConsentsAndOptionalProfileAge`).
- 문서: BE API 명세(REST 18 → 15, S3·R3·C1 절은 삭제 표시만 남김, 409 `CONFLICT`의 「적재된 기록 삭제」 사유 삭제), FE 연동 명세 3장 표·S3·R3·C1 절, 백엔드 상태, `backend/README.md`, `contracts/accounts.md`.
- 앱 코드·점검 도구·DB는 바꾸지 않았다(셋 다 부르지 않음, 표 그대로).

남은 한계:

- S1은 됐지만 WS가 열리지 않았거나 `hello` 전에 끊긴 세션, 종료 저장이 DB 오류로 실패한 세션을 닫을 길이 이제 없다(전에는 S3가 유일한 길이었지만 앱은 부르지 않았다). `ended_at` NULL 행이 남아 R1·J1·J2에서 빠진다. 서버 시간 제한 등으로 닫을지 정해야 한다([백엔드 상태](../../backend-status.md) 4장).
- 사용자가 선택 정보 동의를 거둘 화면·API가 없다. 지금 거두는 길은 탈퇴(A7)뿐이다. 동의 철회 기능이 필요하면 다시 만든다.
- 사용자가 기록 하나를 지울 길이 없다.

검증(2026-11-12, Windows, 로컬 MySQL80): `backend/gradlew -p backend build -Pmysql-integration` **통과** — 시험 118개 중 실패 0, 건너뜀 0(`MySqlIntegrationTest` 13개 포함). 실서버·브라우저 점검은 하지 않았다.

## 3단계: 앱이 부르지 않는 A6 비밀번호 변경 삭제 (2026-12-01)

사용자 요청으로 남은 REST 중 앱이 부르지 않는 것을 다시 찾았다. 앱(`frontend/src`·`frontend/electron`)·운영 도구(`tools/platform`)·인프라 설정에서
부르는 곳을 맞춰 본 결과, 앱도 도구도 부르지 않는 것은 A6 `PUT /auth/password` 하나였다. 브랜치 `refactor/repo-remove-password-change-api`(develop `775032ab`에서 만듦).

| API | 지운 이유 |
| --- | --- |
| A6 비밀번호 변경 `PUT /auth/password` | 로그인한 사용자가 현재 비밀번호로 비밀번호를 바꾸던 경로(10/01 처음 생김, 10/29 앱 연결). 11/30 `86ab47bd`에서 앱의 「비밀번호 변경」을 비밀번호 찾기와 같은 메일 코드 재설정(A9·A20·A10, `/auth/password-reset/*`)으로 바꿔 부르는 곳이 시험뿐이었다 |

앱이 부르지 않지만 남긴 것: 처리 서비스의 운영·시험용 `GET /judge/status`·`/judge/sessions/{id}`·`/store/service-db`·`/report/store`·`/report/sessions/{id}`, 시험용 입구 `POST /api/realtime/features`(모두 `tools/platform` 점검 도구가 부름), Discord가 돌려보내는 `GET /auth/social/{provider}/callback`, 배포 점검 `GET /health`.

- 코드: `AuthController.password`, `AccountService.changePassword`, `AccountContracts.PasswordChange`, `IdentityGuard`의 `/auth/password` 확인. 재설정이 쓰는 `AccountRepository.changePassword`와 소셜 연결이 쓰는 `AccountService.requireCurrent`는 남김.
- 시험(MySQL 통합): `MySqlIntegrationTest.accountSettingsAndLoginRemoval`의 「로그인 철회 → refresh 토큰 모두 철회·refresh 401·실시간 연결 `closed(unauthorized)`」 확인을 탈퇴(A7)로 옮김(탈퇴도 같은 `LoginsRemoved`). 비밀번호 변경 뒤 새 비밀번호 로그인, access 토큰이 남는지(`/auth/me` 200) 확인은 빠짐 — 재설정 시험(`PasswordResetMySqlIntegrationTest`)이 새 비밀번호 로그인과 refresh 철회를 확인한다. `PasswordResetMySqlIntegrationTest.mailedCodeResetsOnceAndEndsLogins`의 「로그인이 끊기면 남은 재설정 코드 무효」도 탈퇴로 옮김. `unusedRoutesAreRemoved`에 `PUT /auth/password` 추가, 남는 것에 `POST /auth/password-reset/confirm` 추가.
- 문서: BE API 명세(REST 15 → 14, A6 절은 삭제 표시만 남김, 변경 이력), FE 연동 명세 3장 표·A6 절, `contracts/accounts.md`, `backend/README.md`, 백엔드 상태, `frontend/README.md`, 계획 0027 해당 줄에 메모.
- 앱 코드·DB는 바꾸지 않았다(앱은 이미 부르지 않음).

남은 한계:

- 로그인한 상태의 비밀번호 변경은 이제 메일 코드 재설정뿐이다. 앱은 `VITE_PASSWORD_RESET_ENABLED`(또는 `VITE_ACCOUNT_MAIL_API_ENABLED`)가 켜져 있어야 설정에 「비밀번호 변경」 버튼을 보이고, 서버 메일(SMTP)도 켜져 있어야 한다. 저장소의 Docker 빌드(`infra/docker/frontend.Dockerfile`)는 이 값을 넘기지 않는다. 운영(Vercel) 환경 변수는 확인하지 않았다.

검증(2026-12-01, Windows, 로컬 MySQL80):

- `backend/gradlew -p backend build -Pmysql-integration` — **실패.** 시험 215개 중 실패 1: `PasswordResetMySqlIntegrationTest.mailedCodeResetsOnceAndEndsLogins`가 196줄(첫 재설정 메일 받기, 이번에 고친 곳보다 앞)에서 「reset mail was not sent」. 변경을 stash한 develop(`775032ab`)에서 이 시험만 돌려도 같은 곳에서 실패한다 — 이번 변경 전부터 있던 실패다. 그래서 이 시험 끝에 옮긴 「탈퇴로 남은 재설정 코드 무효」 확인은 실행되지 못했다(미검증).
- `MySqlIntegrationTest` 단독 — **통과.** 16개 중 실패 0(`accountSettingsAndLoginRemoval`·`unusedRoutesAreRemoved` 포함).
- `backend/gradlew -p backend build -x :api:test`(컴파일·Checkstyle·처리 서비스 시험) — **통과.**
- 앱 코드는 바꾸지 않아 FE 검사는 돌리지 않았다. 실서버·브라우저 점검은 하지 않았다.

## 4단계: W1 응답의 `records` 빼기, B1·B2 삭제 (2026-12-02 계획)

FE(klaod-tech)의 12/02 요청(기준 develop `41c70343`, FE 제안서 요구 11 BE-21)으로 앱이 쓰지 않는 둘을 정리한다.
브랜치 `refactor/repo-remove-workspace-records-and-baseline-api`(develop `41c70343`에서 만듦). 서버만 바뀌고 FE 할 일은 없다.

| 대상 | 정리 이유 |
| --- | --- |
| W1 설정 조회 `GET /workspace` 응답의 `records` | 앱은 읽지 않고 버린다. 측정 기록은 R1 `GET /records`가 맡는다. W1은 로그인·화면 이동·판정 기준 변경 때마다 불리는데, 그때마다 R1과 같은 함수(`RecordHistory.list`)로 끝난 세션 전체를 다시 만든다. DB의 기록 데이터는 바꾸지 않는다 |
| B1 기준 자세 등록 `POST /baselines`, B2 현재 기준 자세 조회 `GET /baselines/current` | #165·#167(12/01~02) 뒤 앱은 기준 좌표를 S1 `{policy, baseline}`에 싣고 두 경로를 부르지 않는다([ADR 0055](../../decisions/0055-baseline-per-measurement.md), [계획 0107](0107-baseline-memory-only.md)) |

범위:

- W1 코드: `WorkspaceService.get`의 `records` 줄만 지운다. `WorkspaceService.records()`·`RecordHistory`는 R1이 써서 남긴다. Javadoc 이름 「설정 조회」.
- B1·B2 코드: `session/BaselineController.java`·`BaselineRepository.java` 삭제, `IdentityGuard`의 `/baselines` 확인 삭제. `BaselineIds`(세션 UUID → 기준 ID, `SessionRepository`·`ClosedSessions`)와 `SessionRequests`(S1)는 남긴다.
- 시험(`MySqlIntegrationTest`): W1 `records` = R1 비교를 「W1에 `records` 없음」으로, W1 응답을 W2 본문으로 쓸 때 지우는 칸 목록에서 `records` 빼기. `baselineRetryIsImmutableAndAnEmptyMeasurementEnds`의 B1 재전송·409·400 확인과 두 시험의 B2 404 확인 삭제(빈 측정 종료·소유권·추론 실패·세션 분실 확인은 남김, 시험 이름 정리). `unusedRoutesAreRemoved`에 `POST /baselines`·`GET /baselines/current` 추가.
- 점검 도구: `tools/platform/io_api_smoke.py`의 B1·B2 단계 삭제. 「S1 옛 본문(`baseline_id`만)은 400」은 B1 응답 대신 임의 UUID로 확인한다. `integration_test.sh`에는 B1·B2 호출이 없다(1026·1043줄은 `baseline_posture` 행 수 확인이라 테이블 삭제 때 다룬다).
- 문서·계약: BE API 명세(W1 이름·설명·응답 예시, 1147줄 RecordItem 설명, 엔드포인트 표, B1·B2 절은 삭제 표시만, 1311줄 등 B1 언급, 변경 이력), `contracts/accounts.md` 「기준 자세」 절, `contracts/realtime/realtime-ws.schema.json` 설명, `backend/README.md`, [백엔드 상태](../../backend-status.md), [아키텍처](../../architecture.md) 103·124줄, `model/BACKEND_DATA_FLOW.md`, [FE 제안서](../../design/fe/fe-server-proposal.md) 요구 11 진행, [계획 0107](0107-baseline-memory-only.md) 정리 항목.
- 제외: DB(`baseline_posture` 테이블 삭제 여부는 DB 결정, 계획 0107 순서상 022 뒤), 앱 코드, H1 `GET /health`(배포·healthcheck용으로 남김).

### 4단계 작업

- [x] W1 `records` 빼기와 시험·명세
- [x] B1·B2 코드·`IdentityGuard` 삭제와 시험
- [x] `io_api_smoke.py` B1·B2 단계 정리
- [x] 문서·계약 동기화
- [x] 검증: `backend/gradlew -p backend build -Pmysql-integration`(로컬 MySQL80), `python -m py_compile tools/platform/io_api_smoke.py`, `git diff --check`
- [ ] FE에 알림: develop의 `tools/browser/console-policy.mjs`·`account-mail.mjs`, `frontend/scripts/console-policy.test.mjs`에 B2 흔적이 남아 있음(요청서는 FE가 12/02에 지웠다고 함 — 아직 병합 전으로 보임. 남아도 서버 삭제에는 지장 없음)

### 4단계 결과

- W1: `WorkspaceService.get`의 `records` 줄 삭제, 이름 「설정 조회」. W2 응답도 같은 형식이라 `records`가 없다. `WorkspaceService.records()`·`RecordHistory`는 R1용으로 남김.
- B1·B2: `BaselineController`·`BaselineRepository` 삭제, `IdentityGuard`의 `/baselines` 삭제. `404 BASELINE_NOT_FOUND`가 없어짐. `BaselineIds`·`SessionRequests`는 주석만 고침.
- 시험(`MySqlIntegrationTest`): W1에 `records`가 없음을 확인. `baselineRetryIsImmutableAndAnEmptyMeasurementEnds` → `oldSessionShapeIsRejectedAndAnEmptyMeasurementEnds`(B1 재전송·409·400 확인 삭제, 옛 S1 본문 400·빈 측정 종료는 남김). `baselinesOwnershipLossAndInferenceFailure`의 B2 404 확인 삭제. 기준 좌표 도우미(`baseline`·`upright`)는 B1 본문 없이 좌표만 만든다. `unusedRoutesAreRemoved`에 두 경로 추가.
- 점검 도구: `io_api_smoke.py`에서 B1·B2 단계를 빼고 W1에 `records`가 없는지 본다. 「S1 옛 본문은 400」은 임의 UUID로 확인. `tools/platform/README.md`의 시험 계정 행 설명 고침.
- 문서: 위 범위 그대로. 요청서에 없던 곳(`IdentityGuard`, `realtime-ws.schema.json` 설명, `backend/README.md`, 백엔드 상태, 아키텍처, `model/BACKEND_DATA_FLOW.md`)도 고쳤다. `backend/README.md`의 S1 줄(`{policy, baseline_id}`, 기준 FK)은 계획 0107 뒤 남아 있던 옛 설명이라 같이 고쳤다.

검증(2026-12-02, Windows, 로컬 MySQL80):

- `backend/gradlew -p backend build -Pmysql-integration --rerun-tasks` — **통과.** api 시험 215개·processing 77개, 실패 0, 건너뜀 0(`MySqlIntegrationTest` 16개 포함). 바꾼 Java 파일의 Checkstyle 경고는 줄 끝(CRLF, 작업 사본만)뿐이다.
- Python(`.venv`): `tests.test_realtime_contracts`·`test_realtime_flat_contract`·`test_realtime_ws`·`test_smoke_fixed_account` 31개 통과. `python -m py_compile tools/platform/io_api_smoke.py` 통과. `git diff --check` 통과.
- 실서버 `io_api_smoke.py` 실행, FE 검사, 브라우저 점검은 하지 않았다(앱 코드 변경 없음).

남은 것: `baseline_posture` 테이블 삭제 여부(DB 결정, 계획 0107 순서상 022 뒤), FE에 알림(develop 브라우저 점검 도구의 B2 흔적).
