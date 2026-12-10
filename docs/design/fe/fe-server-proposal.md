# FE 제안서: 서버 판정 이전과 연동

> 작성자: klaod-tech(FE) · 작성: 2026-10-11
> **대상:** 팀 전원 — 팀장(Jeon-Seho), DB·BE(김유진, GitHub `sunshine-yj`), DevOps(홍규, `ghdrb1246`), ML(지성, `jisung`), 화면(`lellon0403`). FE는 `klaod-tech`다.
> **이 문서의 역할:** 다른 파트에 요청·질문(0장), FE가 해야 할 일(1장), 지금 FE·서버·DB·배포 구조(2장), FE가 정한 앱 동작(3장). 앱이 언제 무엇을 보내고 받는지와 API 상세는 [연동 명세](api-ws-spec.md), 기능별 동작은 [FE 기능 명세](fe-feature-spec.md), 필드 규칙은 [BE API 명세](../api-spec.md), 결정의 근거는 ADR([0021](../../decisions/0021-app-sends-information-server-judges.md)·[0024](../../decisions/0024-session-ends-on-lost-connection.md)·[0027](../../decisions/0027-today-records-from-collected-server-results.md)·[0029](../../decisions/0029-midnight-cut-and-server-time.md))이다.
> **코드 읽는 법:** A·W·B·S·R·T·C + 숫자(예: S1, B2)는 서버 API([연동 명세](api-ws-spec.md) 3장). 요구 N은 다른 파트에 요청(0장), 할 일 N은 FE가 할 일(1장). BE-2·BE-13~BE-27은 남은 BE 요청(0장), F14는 데스크톱 앱이 웹 주소를 여는 것([ADR 0017](../../decisions/0017-desktop-app-shell-and-redesign.md) 결정 8). D-nn·T-nn은 BE·DevOps 작업 번호, J1·J2·J3은 서버의 Spark 배치다.

## 0. 남은 질문과 요청

기준: develop `ad987568`(2026-12-02, #165·#167·#170 병합 뒤) 코드로 확인. FE가 다른 파트에 요청·확인해야 하는 것(0장)과 FE가 할 일(1장)만 남긴다. 끝난 것은 지우고(경위는 git 기록, 정리 전 판은 12/02 직전 커밋), 다른 파트 안의 일은 적지 않는다. 항목마다 **한줄요약 · 발단 · 원인 · 요구사항/변경사항** 순서로 적는다. 번호는 다른 문서가 가리키므로 다시 매기지 않는다.

| # | 요구 | 누가 | 지금 상태(12/02) | 언제 |
|---|---|---|---|---|
| 11 | 안 쓰는 API 정리: W1 응답에서 `records` 빼기, B1·B2 삭제 (BE-21) | BE·DB | C1(#121)·A6(#170) 끝. W1 `records`·B1·B2 남음 | 급하지 않음 |
| 13 | 메시지 안 버전 필드(`schema_version`) 빼기 (BE-26) | 팀장·BE | 앱 입력은 #172·#176, 서버 구형 파서 종료는 계획 0099. 남은 것: 응답·Kafka 버전 필드 제거 | 별도 계약 전환 |
| 16 | 알림 소리 크기를 계정에 저장 | DB·BE·DevOps | DB V3.2·W1·W2 develop 반영(#190, 계획 0110). FE 연결 끝. 남은 것: 운영 migration 023 → API 배포 | 다음 운영 배포 |

**닫은 요구(12/02 정리):** 1 탈퇴를 비밀번호 없이(#131·#132 배포), 2 Kafka 판정 순서(운영 kafka 12/01~, 통신 시험 확인), 3 API 경로 `/v2` 빼기(앱·gateway에서 없어짐), 4 실시간 `ack` 빼기(서버가 보내지 않음), 5 `features` 묶음 단계 빼기(앱 #172, 서버 구형 지원 종료는 계획 0099), 6 판정기 세션 정책(#150), 7 운영 자정 넘김(11/26 켜짐, local·kafka 확인), 8 짧은 끊김 봐주기 규칙(진행하는 곳이 없고 앱은 서버 `hold_ms`를 그대로 그려 뺌), 14 옛 계정 자세 알림 꺼짐(12/02 시험에서 알림이 오는 것을 확인). 9 쉬기 자동 종료, 10 1분 미만 세션 거르기, 12 T1 일별 통계는 「지금 하지 않는 것」으로 옮겼다. 그 전에 닫은 것: 서버 health(서버 몫), 열린 채 남는 세션 닫기(11/16 요청 안 함), 한 계정 한 측정(#127).

### 요구 11. 안 쓰는 API 정리: W1 응답에서 `records` 빼기, B1·B2 삭제 (BE-21)

- **한줄요약:** 앱이 버리는 W1 `records` 칸과 앱이 부르지 않는 B1·B2를 지운다.
- **발단:** 11/12 계획 0062(안 쓰는 API 정리)의 남은 항목. 12/02 서버 경로 30개를 앱·도구 호출과 맞춰 다시 확인했다.
- **원인:**
  - **W1 `records`:** 기록은 R1(`GET /records`)이 맡는데, W1은 부를 때마다 R1과 같은 함수(`RecordHistory.list`)로 그 사용자의 끝난 세션 전체를 읽어 요약을 다시 계산한다(`WorkspaceService` 67줄). 앱은 이 칸을 읽지 않고, W1은 로그인 뒤·측정하기·설정·프로필을 열 때·판정 기준을 바꿀 때마다 불린다.
  - **B1·B2:** 기준 자세를 측정마다 등록해 S1에 싣게 되어([ADR 0055](../../decisions/0055-baseline-per-measurement.md), #165·#167) 앱이 부르지 않는다. V3.0부터 세션이 `baseline_posture`를 참조하지 않는다.
- **요구사항/변경사항:**
  1. BE: `WorkspaceService.get`에서 `result.set("records", …)`를 지우고, BE API 명세 W1 응답·서버 시험을 고친다.
  2. BE: B1·B2 경로와 `BaselineController`·`BaselineRepository`, 서버 시험, 점검 도구 `tools/platform/io_api_smoke.py`의 B1·B2 단계를 지운다. `baseline_posture` 테이블을 지울지는 DB가 정한다.
  3. FE: 할 일 없음. 앱은 W1 `records`를 읽지 않고(칸이 없어도 형식 검사 통과) B1·B2를 부르지 않는다. 브라우저 점검 도구의 B2 흔적도 12/02 지웠다. 서버를 먼저 바꿔도 운영 화면에 영향이 없다.
  4. H1(`GET /health`)은 남긴다. 앱은 부르지 않지만 컨테이너 healthcheck·gateway·배포 확인에 쓴다. Discord 콜백(`/auth/social/{provider}/callback`)은 브라우저가 Discord에서 돌아올 때 쓴다.

### 요구 13. 메시지 안 버전 필드(`schema_version`) 빼기 (BE-26)

- **한줄요약:** 앱·서버가 주고받는 메시지의 `schema_version`은 하는 일이 없으니 없앤다. 순서: 먼저 모두 **검사를 멈추고**, 그다음 **칸을 뺀다**.
- **발단:** 11/18 `/v2` 삭제를 정리하다 남은 버전 이름을 찾았다. [ADR 0049](../../decisions/0049-no-version-in-names.md) 결정 4가 「다음 단계」로 남긴 일이다. 11/19 BE(김유진) 동의 — 값에 따라 다르게 처리하는 로직은 없다.
- **지금(12/02 코드):**
  - 앱 → 서버: #172·#176이 병합됐고 [계획 0099](../../plans/completed/0099-realtime-message-simplification.md)에서 `RealtimeHandler`의 구형 파서를 제거했다.
  - 서버 → 앱: 앱은 응답의 `schema_version`을 보지 않는다(#137, 칸이 있어도 없어도 받음). 서버는 아직 W1 등에 넣는다.
- **요구사항/변경사항:**
  1. BE: 응답에서 `schema_version`을 제거한다.
  2. BE·DevOps: io-api ↔ 추론, Kafka 봉투·본문은 처리 서비스가 따로 배포되므로 「받는 쪽이 있어도 없어도 받기 → 보내는 쪽 빼기 → 받는 쪽 정리」 순서로 한다. 「검사하지 않는다」는 칸이 있어도 없어도 받는다는 뜻이다(`fail-on-unknown-properties`라 값 검사만 지워서는 안 된다).
  - 지우지 않는 것: 개발자 실험실 파일 형식 이름, 동의 문서 버전 `service-v2`, DB·모델·특징 버전(ADR 0049 예외), 처리 서비스 Redis 판정 상태의 `v`(`SessionJudge.SNAPSHOT_VERSION`).

### 요구 16. 알림 소리 크기를 계정에 저장

- **한줄요약:** 설정 → 알림의 「알림 소리 크기」(0~100)를 계정에 저장해, 다른 기기·웹과 데스크톱 앱에서도 같은 크기로 울리게 한다.
- **발단:** 12/08 자세 경고 소리를 비프음에서 부드러운 알림 소리(`frontend/public/sounds/posture-alert.mp3`)로 바꾸면서, 소리 크기는 사용자가 직접 정하는 게 맞다고 FE가 정했다. 설정의 「알림 방식」 바로 밑에 0~100 슬라이더와 숫자 칸을 넣었다(손을 떼거나 입력을 마치면 한 번 저장).
- **원인(지금 구조, 12/08 코드):**
  - 크기는 이 기기 `localStorage`(`posegood.alertVolume`)에만 저장한다([sound.ts](../../../frontend/src/lib/sound.ts)). 다른 기기, 웹과 설치 앱(저장소가 따로)에서는 기본값 60으로 울린다.
  - 소리 켜기·끄기는 이미 계정에 있다: `user_account.sound_alert_enabled` ↔ W1·W2 `preferences.alerts_on`. 크기도 같은 길로 두는 게 자연스럽다.
- **요구사항/변경사항:**
  1. **DB:** `user_account`에 `alert_sound_volume TINYINT UNSIGNED NOT NULL DEFAULT 60` 추가, `CHECK (alert_sound_volume BETWEEN 0 AND 100)`. 기존 계정은 기본값 60. 새 migration과 스키마 문서·ERD·`SchemaVerifier` 목록에 반영. 세션(`monitor_session`)에는 복사하지 않는다 — 크기는 기록·판정과 상관없는 화면 설정이다.
  2. **BE:** W1 응답 `preferences.alert_sound_volume`(정수 0~100) 추가. W2 `preferences`에서 받는다 — 빠지면 그대로 두고, 0~100 JSON 정수가 아니면 400 `INVALID_CONTRACT`(W2의 기존 형식 오류 코드). BE API 명세 W1·W2 표와 서버 시험을 고친다.
  3. **FE(끝, 12/08):** W1을 받을 때(로그인 뒤·설정 열 때) 서버 값으로 크기를 정하고, 바꿀 때 W2로 보낸다. W1에 칸이 없으면(옛 서버) W2로 보내지 않고 이 기기 값을 쓰므로 서버보다 먼저 배포해도 된다. 저장 실패는 상단 문구로 알리고 이 기기 값은 그대로 둔다.
  4. **기기에만 있던 값(12/08 결정):** 서버 값을 따른다. V3.2 전에 이 기기에서만 바꾼 크기는 서버의 60으로 바뀐다(옮기지 않음).
  - 소리 종류 고르기·내 소리 올리기는 하지 않는다(12/08, 시간 부족 — 기본 소리 하나만).

## 1. 해야 할 일

FE(klaod-tech)가 직접 하는 일이다. 번호는 다른 문서가 가리키므로 다시 매기지 않는다. 닫은 할 일: 2(발표용 예시 기록 지우기, 하지 않기로 함), 6(Discord 로그인 버튼 켜기, 11/16), 7·8(`/v2` 삭제 배포·저장 키에서 버전 빼기, 배포됨), 9(데스크톱 재설정 링크, 11/30 메일 코드로 바꿔 하지 않음), 10(메일 화면 개선, 배포됨), 11(테스트용 「판정 기록」 지우기 — D-117 진단을 마치고 12/03 버튼·기록 코드·`posegood.judgementRecord` 읽기를 지움. 이미 켠 기기에 남은 `on` 값은 읽는 곳이 없어 그대로 둠).

| # | 할 일 | 언제 |
|---|---|---|
| 1 | 탈퇴한 계정 문의 안내 | 문의처가 정해지면 |
| 3 | 시험 전용 로컬 로그인 지우기 | 급하지 않음 |
| 4 | Cloudflare 요청 제한 좁히기 | 시연 전 |
| 5 | 정식 공개 때 검색 노출 막기 지우기 | 정식 공개 |
| 12 | 실시간 메시지를 버전 없는 `hello`·평탄화 `features`로 바꾸기 | 코드 반영 완료(#172·#176) |
| 13 | 자정 점검 시나리오 다시 정하기 | 지금 할 수 있음(운영 자정 넘김 켜짐) |
| 14 | 앱 날짜 나누기 정리 | 지금 할 수 있음, 화면 담당과 같이 |

#### 할 일 1. 탈퇴한 계정 문의 안내

- **한줄요약:** 탈퇴한 계정으로 들어오려 하면 문의처를 안내한다.
- **발단:** 탈퇴 철회 API는 없다. 탈퇴한 계정 로그인은 403 `ACCOUNT_CLOSED`, 같은 이메일 재가입은 30일 동안 409다. 서버의 30일은 최종 삭제(Spark J3)까지의 유예일 뿐 복구 기간이 아니다.
- **원인:** 탈퇴를 되돌리고 싶은 사람은 앱 안에서 할 수 있는 것이 없어 사람에게 연락해야 한다.
- **요구사항/변경사항:** 탈퇴 확인 창과 로그인 403 `ACCOUNT_CLOSED` 안내(`accountClient.ts`)에 문의처를 넣는다. 예: 「탈퇴한 계정이에요. 되돌릴 수 없고 탈퇴 30일 뒤 삭제돼요. 도움이 필요하면 examplegmail.com으로 연락해 주세요.」 **문의처(이메일)는 정하기 전**이다. 오류 화면의 「계속되면 알려 주세요」 문의처([frontend README](../../../frontend/README.md) 「오류 안내 페이지」)와 같은 주소로 한다.

#### 할 일 3. 시험 전용 로컬 로그인 지우기

- **한줄요약:** 옛 화면 시험만 쓰는 「이 기기 로그인」 경로를 지운다.
- **발단:** 로그인은 항상 서버 계정인데, `ServiceApp.test.tsx`만 계정 클라이언트를 「없음」으로 바꿔 이 기기 로그인으로 돈다([계획 0054](../../plans/active/0054-pip-fix-and-server-only-login.md) 2단계).
- **원인:** 시험 때문에 실제 앱에는 없는 로그인 경로(`LocalServiceApp`의 계정 없음 분기, `KEYS.account`)가 코드에 남아 있다.
- **요구사항/변경사항:** `ServiceApp.test.tsx`를 가짜 계정 서버(`frontend/scripts/fake-server.mjs` 방식)로 바꾸고, `LocalServiceApp.tsx`의 이 기기 계정 읽기·쓰기와 `KEYS.account`를 지운다(`useProfileForm.ts`의 지우기 목록 포함).

#### 할 일 4. Cloudflare 요청 제한 좁히기

- **한줄요약:** 로그인·가입에만 요청 제한을 걸고, 평소 값과 시연 날 값을 정한다.
- **발단:** DevOps 질문(9.6.3 Q3).
- **원인:** 지금 규칙 `auth-rate-limit`(같은 IP 10초 20번)은 옛 `/api/v2/auth/*` 기준이라 `/v2`가 없어진 뒤로는 실제 경로에 맞는지 다시 봐야 하고, 넓게 걸면 로그인 유지(A8 refresh)도 걸린다. 학교 공인 IP 하나 뒤에서 여러 명이 쓰면 막힐 수 있다.
- **요구사항/변경사항:** klaod-tech의 Cloudflare 규칙 `auth-rate-limit`만 바꾼다. ① 대상을 `/api/auth/login`·`/api/auth/register`로 좁힘(메일 코드 요청은 서버가 15분 5번으로 막음) ② 평소 값을 넉넉하게 ③ 시연 날 값을 따로. 서버·gateway는 할 일 없음.

#### 할 일 5. 정식 공개 때 검색 노출 막기 지우기

- **한줄요약:** 정식 공개 때 검색 차단 두 줄을 지운다.
- **발단:** 실제 연동 전까지 검색 결과에 안 나오게 넣었다(10/20, `72ab5ec`).
- **원인:** 접속이 아니라 검색 노출만 막는 설정이라, 공개하면 지워야 검색에 나온다.
- **요구사항/변경사항:** [robots.txt](../../../frontend/public/robots.txt)의 `Disallow: /`와 [vercel.json](../../../frontend/vercel.json)의 `X-Robots-Tag`를 지우고 배포한다.

#### 할 일 12. 실시간 메시지를 버전 없는 `hello`·평탄화 `features`로 바꾸기

- **한줄요약:** 앱이 보내는 `hello`에서 `schema_version`을 빼고, `features`를 `items[1]` 없이 구간 하나로 보낸다([ADR 0053](../../decisions/0053-realtime-flat-input-and-server-filter-removal.md)).
- **발단:** 팀장 계약안(11/18)과 요구 13. 앱 구현은 11/19 `feat/fe-realtime-flat-features`(`6841772a`)에 있다.
- **원인:** 서버는 두 모양을 다 받지만, 앱이 옛 모양을 보내는 동안 서버는 옛 모양 받기를 지울 수 없다(요구 13의 2번).
- **진행(12/02):** 11/23 뒤 PR을 올리지 않은 채 원격 브랜치가 지워져 있었다. 로컬 브랜치에 develop(`41c70343`)을 합쳐 PR로 올린다. 서버가 이미 받으므로 앱만 배포해도 된다.
- **검증:** FE 송신 코드와 공유 계약 비교, 서버의 구형 파서 제거 및 검증 결과는 [계획 0099](../../plans/completed/0099-realtime-message-simplification.md)에 기록한다.

#### 할 일 13. 자정 점검 시나리오 다시 정하기

- **한줄요약:** 자정 점검을 「세션이 둘로 나뉨」 흐름으로 바꾼다.
- **발단:** 팀장 10/30 인계서 4번. 운영 자정 넘김이 11/26 켜져(옛 요구 7) 지금 할 수 있다.
- **원인:** 지금 점검은 「자정에도 같은 세션 유지」 전제라 실제 동작(서버가 `session_rollover`로 새 세션으로 이음)과 다르다.
- **요구사항/변경사항:** [midnight.mjs](../../../tools/browser/midnight.mjs)와 [frontend README](../../../frontend/README.md) 자정 측정 절을 함께 고친다.

#### 할 일 14. 앱 날짜 나누기 정리

- **한줄요약:** 서버가 자정에 세션을 나누므로 앱의 날짜 나누기를 지운다.
- **발단:** 서버가 자정에 끊지 않던 때, 자정을 넘긴 측정(예: 22:50~02:00)을 앱이 날짜별로 나눠 보관했다(10/26 lellon0403 `ad7cd42`, [dailyMeasurement.ts](../../../frontend/src/features/storage/dailyMeasurement.ts), [ADR 0027](../../decisions/0027-today-records-from-collected-server-results.md)).
- **원인:** 서버가 자정에 끊으면 측정 하나가 하루 안에 있어 나눌 필요가 없다.
- **요구사항/변경사항:** 따로 계획을 세워 지운다(인계서 5번). 기록·달력 화면이 함께 바뀌어 화면 담당과 같이 한다.

### 지금 하지 않는 것

| 항목 | 언제 |
|---|---|
| 쉬기 자동 종료 (옛 요구 9, BE-13) | 쉬기를 켠 채 떠나 측정이 오래 열려 있는 일이 실제로 생기면 |
| 측정 시간 1분 미만인 세션 거르기 (옛 요구 10, BE-22) | 짧은 기록이 기록·달력을 어지럽힌다는 신고가 생기면 |
| T1 일별 통계 API (옛 요구 12, BE-2) | 기록이 많아져 R1로 계산하기 어려워질 때 |
| 데스크톱 앱 강제 종료 직후 로그아웃 막기 | 사용자 신고가 생기면 (11/29 그대로 두기로 함) |
| 「서버 응답이 늦어」 안내를 `stalled`와 5초 넘김으로 나누기 | 사용자가 헷갈린다는 신고가 생기면 |
| 데스크톱 측정 중 닫기 확인 창을 앱 디자인으로 | 디자인(lellon0403)과 정할 때 |

#### 쉬기 자동 종료

- **한줄요약:** 쉬기가 30분 이어지면 서버가 측정을 끝내고 저장한다.
- **안:** `unmeasurable_timeout`과 같은 방식으로 서버가 쉬기(`rest`) 시간을 세어 30분이면 끝내고 새 사유(안: `closed(rest_timeout)`)를 보낸다. local 엔진과 kafka 결과 구독 모두. 앱은 새 사유 문구만 더한다(`LiveSession.ts` `CLOSED`).

#### 측정 시간 1분 미만인 세션 거르기

- **한줄요약:** 실제 측정 시간(`valid_ms`)이 1분이 안 되는 세션을 서버가 기록·통계에서 거른다. 통계(J2)는 이미 5분 미만 세션을 「붕괴까지 걸린 시간」에서 뺀다.
- **안:** BE가 R1·S4·J2에서 같은 기준으로 거르고, 걸렀다는 표시를 `closed`·S4에 준다. 그렇지 않으면 앱이 R1에 없는 측정을 S4로 묻고 404를 받아 「서버 문제로 지난 측정이 기록에 남지 않았어요」라고 잘못 알린다. 앱은 같은 기준으로 저장 확인을 하지 않고(`useSessionPersistence` `finish`) 결과 화면에 「1분 미만 측정은 기록에 남지 않아요」를 띄운다.

#### T1 일별 통계 API

- **한줄요약:** J2가 매일 00:10에 채우는 `daily_stat`을 돌려주는 T1 `GET /stats/daily`를 만든다. 형식만 확정됐다.
- **안:** 앱은 기간 화면을 어제까지 T1, 오늘은 R1로 계산한다(같은 날짜를 겹쳐 더하지 않음, [연동 명세](api-ws-spec.md) 4.5). 00:00~00:10에 어제가 비어 있는 문제는 T1을 붙일 때 정한다.

#### 「서버 응답이 늦어」 안내 나누기

- **지금 안 하는 이유:** 지금 문구 「서버 응답이 늦어 결과를 먼저 보여 드려요」는 두 경우 모두 사실이다. 운영(kafka 모드) 통신 시험에서 종료 뒤 동작은 확인했다(12/02 FE).
- **한줄요약:** 측정 종료 뒤 서버가 저장 지연을 알린 경우(`stalled`)와 5초까지 아무 소식이 없는 경우를 다른 문구로 보인다.
- **안:** `stalled` → 「서버 처리가 늦어지고 있어요. 사용자 잘못이 아니에요. 저장이 확인되면 기록에 자동으로 반영돼요」, 5초 넘김 → 「서버와 연결이 원활하지 않아 결과를 먼저 보여 드려요. 저장이 확인되면 기록에 자동으로 반영돼요」. 고칠 곳은 `LiveSessionPage` `lateResult`와 [FE 예외 처리 모음](fe-exception-log.md) B-2.

#### 데스크톱 측정 중 닫기 확인 창

- **지금 안 하는 이유:** 지금 OS 기본 대화상자(`electron/main.cjs` `will-prevent-unload`)로 역할(저장을 기다리지 않고 묻기만)은 한다.
- **한줄요약:** PiP 창처럼 앱 디자인에 맞춘 창으로 바꿀지 lellon0403과 정한다. 앱 본체를 고치는 것이라 설치 파일을 다시 배포해야 반영된다.

#### 데스크톱 앱 강제 종료 직후 로그아웃 막기

- **지금 안 하는 이유:** 드물고, 생겨도 다시 로그인하면 끝난다(11/29 FE 결정). 사용자 신고가 생기면 아래 고치는 법으로 한다.
- **한줄요약:** 로그인 유지 쿠키가 바뀐 직후 약 30초 안에 앱이 **강제로** 꺼지면, 다시 켰을 때 로그아웃돼 있다.
- **발단:** 11/29 로컬 서버(Docker compose)로 데스크톱 앱 사용자 흐름을 시험하다 발견([계획 0100](../../plans/completed/0100-desktop-app-mail-link.md) 검증 기록).
  - 같은 프로필에서 가입 2초 뒤 강제 종료 → 다시 켜면 `POST /auth/refresh` 401, 로그인 화면.
  - 가입 40초 뒤 강제 종료 → 자동 로그인 유지(200).
  - 창을 닫는 정상 종료 → 매번 자동 로그인 유지.
- **원인:** 두 동작이 겹친다.
  1. **서버는 refresh 쿠키를 쓸 때마다 바꾸고 옛 값을 바로 무효로 한다**([ADR 0031](../../decisions/0031-jwt-access-refresh-login.md)). 쿠키가 바뀌는 때는 가입·로그인, 그리고 access 토큰(30분)이 끝나기 1~2분 전의 갱신(약 28분마다)이다.
  2. **Electron(Chromium)은 쿠키를 받는 즉시 메모리에 두고, 디스크에는 모아서 약 30초 뒤에 쓴다.** 정상 종료 때는 남은 것을 다 쓴다. 이 저장 방식은 팀 설정이 아니라 Chromium 기본 동작이다(웹사이트가 쿠키를 자주 바꿔도 디스크 쓰기를 줄이려는 것). 일반 크롬 브라우저도 같다.
  - 그래서 쿠키가 A에서 B로 바뀐 뒤 30초 안에 강제 종료되면, 디스크에는 서버가 이미 무효로 만든 A가 남는다. 다시 켜면 A로 갱신을 요청해 401을 받고 로그아웃된다.
- **위험 구간:** 가입·로그인 직후 약 30초, 그리고 그 뒤 약 28분마다 오는 갱신 직후 약 30초. 「가입하고 28분 뒤」 같은 한 시점이 아니다.
- **해당하지 않는 것:** 창 닫기(X)·앱 종료 메뉴 같은 정상 종료, 위험 구간 밖의 강제 종료. 계정·기록은 그대로이고 로그인만 다시 하면 된다.
- **봇과는 관계없다:** 쿠키를 모아 쓰는 것은 앱 안의 저장 방식이라 서버로 가는 요청을 줄이거나 막지 않는다. 로그인 반복 같은 요청은 서버 쪽(Cloudflare 요청 제한 — 할 일 4, 서버 429)이 막는다.
- **확인한 정도:** 가입 직후 구간만 실제로 시험했다. 갱신 직후 구간은 28분을 기다려야 해 시험하지 않았다(같은 원리). 「약 30초」는 시험 결과(2초 잃음·40초 유지)와 Chromium 기본값을 근거로 한 값이고 초 단위로 재지 않았다.
- **요구사항/변경사항(고칠 때):** 둘 중 하나.
  - FE(몇 줄): `frontend/electron/main.cjs`에서 `session.defaultSession.cookies`의 `changed` 이벤트로 `posegood_refresh`가 바뀔 때만 `cookies.flushStore()`를 부른다. 약 28분에 한 번이라 디스크 부담은 없다. 데스크톱 앱만 막고 웹 브라우저는 그대로다.
  - BE: 갱신 직후 짧은 시간 동안 옛 refresh 쿠키를 한 번 더 받아 준다. 웹 브라우저까지 막지만 토큰 재사용 보안 검토가 필요하다.


## 2. 지금 구조

기준: develop `3ef07981`(2026-12-03, 아키텍처 v5.6). 운영 서버는 12/01부터 kafka 경로(`POSEGOOD_REALTIME_PIPELINE=kafka`, [계획 0104](../../plans/completed/0104-frame-rf-service-inference.md))이고, 추론은 프레임 RF다([ADR 0054](../../decisions/0054-frame-rf-service-inference.md)). 경위·지난 진행 기록은 git 기록에 있다.

```
브라우저 / 데스크톱 앱(Electron, 웹 주소를 엶)
  ├─ https://app.posegood.site                 Vercel: 화면 파일만 (포크 develop)
  └─ https://api.posegood.site/api/…           Cloudflare 터널 → gateway(nginx) → io-api
     wss://api.posegood.site/api/realtime      같은 경로 (측정 WebSocket)

io-api(backend/api) ─ MySQL(계정·설정·세션·사건·기록)
   │  kafka(운영): 좌표 → Kafka → 추론(프레임 RF) → 판정·저장(처리 서비스) → Kafka → io-api → 앱
   │  local(설정으로 켬): 좌표 → 추론(POST /infer) → 판정 → MySQL → 앱
Spark J1·J2·J3(cron) ─ MySQL·HDFS
```

### 2.1 FE 구조

**앱 두 가지**

| 앱 | 화면 출처 | 비고 |
|---|---|---|
| 웹 | `https://app.posegood.site`(Vercel, 포크 develop) | 다른 탭에 가도 측정이 이어진다(프레임 타이머 Worker, `features/camera/frameTimer.ts`). 작은 카메라 창은 없다([ADR 0017](../../decisions/0017-desktop-app-shell-and-redesign.md)) |
| 데스크톱(Electron, `frontend/electron/`) | 설치용은 웹 주소를 연다(F14, [ADR 0017](../../decisions/0017-desktop-app-shell-and-redesign.md) 결정 8). 개발 실행은 로컬 개발 서버 | 작은 카메라 창, 앱 밖 알림 팝업, 시작 프로그램, 측정 중 닫기 확인(`posegood://` 재설정 링크 받기는 11/30 지움, [계획 0100](../../plans/completed/0100-desktop-app-mail-link.md)) |

**앱이 하는 일과 안 하는 일**

- 하지 않는다: 자세 판정, 점수·상태·사건 계산, 시간 세기(3초 확정·자정·날짜). 모두 서버 값을 그대로 보인다([ADR 0021](../../decisions/0021-app-sends-information-server-judges.md)·[0029](../../decisions/0029-midnight-cut-and-server-time.md)).
- 한다: 카메라에서 관절 9개를 뽑아 프레임마다 보낸다. 사용자 위치를 알 수 없는 프레임은 좌표 없이 「판정 불가」 신호만 보낸다. 측정할 때마다 자세 등록 3초 평균을 내서 측정 시작(S1)에 싣는다([ADR 0055](../../decisions/0055-baseline-per-measurement.md)). 쉬기·카메라 끊김·종료를 알린다.
- 메시지·API 규칙은 [연동 명세](api-ws-spec.md), 기능별 동작은 [FE 기능 명세](fe-feature-spec.md).

**화면과 코드 위치** (사이드바: 측정하기·기록·달력·설정. 화면 모양은 lellon0403, 서버 연결·로직은 klaod-tech)

| 화면 | 코드 |
|---|---|
| 앱 조립·로그인 상태·화면 이동 | `app/ServiceApp.tsx`, `LocalServiceApp.tsx`, `ServiceScreens.tsx`, `AppSidebar.tsx`, `navigation.ts` |
| 로그인·가입·계정 | `pages/LoginPage.tsx`, `features/auth/`(`accountClient.ts` 요청·토큰 갱신, `consents.ts` 동의), `features/profile/` |
| 측정하기 준비·자세 등록 | `pages/SetupPage.tsx`, `features/camera/`, `features/baseline/`(등록은 앱 안에서 끝나고 S1에 실음) |
| 측정 중·결과 | `features/session/live/`(`LiveSession.ts` 연결·메시지, `LiveSessionPage.tsx` 화면, `messages.ts` 형식 검사), `features/session/realtime/frames.ts`(구간 만들기), `features/session/useSessionPersistence.ts`(결과 보관·R1 확인) |
| 기록·달력 | `features/history/`(`recordsSource.ts`가 R1 기록으로 일별 합계를 계산), `features/storage/serverRecords.ts`(R1) |
| 설정 | `pages/SettingsPage.tsx`, `features/storage/serverWorkspace.ts`(W1·W2) |
| 오류 화면 | `pages/ErrorPage.tsx`, `features/connection/pageError.ts` |
| 요청 공통 | `features/platform/api.ts`(재시도·토큰), `serverConfig.ts`(주소), `serverAuth.ts`, `serverClock.ts`(서버 날짜) |
| 개발자 도구·학습용 수집 | `pages/DeveloperToolsPage.tsx`, `pages/CollectionPage.tsx`(jisung) |

**이 기기에 두는 것**

| 무엇 | 어디 | 언제 지움 |
|---|---|---|
| access 토큰 | 메모리만 | 로그아웃·새로 고침 |
| refresh 토큰 | HttpOnly 쿠키 `posegood_refresh`(서버가 심음) | 로그아웃·비밀번호 재설정·탈퇴 때 서버가 철회 |
| 데스크톱 설정(시작 프로그램·알림 팝업·자동 카메라) | `userData/desktop-settings.json` | — |

기준 자세·판정 기준·기록(측정 결과 포함)은 이 기기에 두지 않고 서버에서 받는다. 서버 확인 없이 끝난 측정의 세션 ID만 앱이 켜진 동안 메모리에 둔다(11/13).

**연결 설정** (`features/platform/serverConfig.ts`)

| 변수 | 뜻 |
|---|---|
| `VITE_API_BASE_URL` | API 주소. 운영 `https://api.posegood.site`(Vercel Production에 설정). 비우면 같은 출처 `/api`. WS 주소도 여기서 만든다(`https:`면 `wss:`) |
| `POSEGOOD_API_URL` | 개발 서버의 `/api` 중계 대상. 기본 `http://127.0.0.1:8090` |
| `POSEGOOD_APP_URL` | 데스크톱 앱이 열 웹 주소. 기본 `https://app.posegood.site/` |
| `VITE_DISCORD_LOGIN_ENABLED` | `true`면 웹에 Discord 로그인·연결(A11~A17)을 켠다. 데스크톱 앱은 늘 숨김. 운영 웹 켜짐(11/16) |
| `VITE_PASSWORD_RESET_ENABLED` | `true`면 비밀번호 찾기(A9·A20·A10)를 서버로 보낸다. 운영 서버 메일이 켜진 뒤 켠다 |
| `VITE_EMAIL_VERIFICATION_ENABLED` | `true`면 가입 때 이메일 6자리 코드 인증(A18·A19)을 한다. 서버 `POSEGOOD_EMAIL_VERIFICATION_ENABLED`와 함께 켜고, 운영 서버 메일이 켜진 뒤 켠다. `VITE_ACCOUNT_MAIL_API_ENABLED=true`는 재설정과 인증을 함께 켠다 |

**데스크톱 앱** (`frontend/electron/`, 시각 규칙 [DESIGN.md](../../../DESIGN.md))

| 파일 | 역할 |
|---|---|
| `main.cjs` | 창 생성, 단일 실행, 외부 주소 차단(`sameAddress`), 시작 프로그램 등록, 설정 파일. 설치용은 웹 주소를 열고 10초 안에 못 열면 앱에 든 연결 실패 화면(`public/offline.html`), 「다시 시도」를 누르거나 인터넷이 다시 연결되면 한 번 다시 연다(주기적으로 다시 열지 않음). 측정 중 닫기는 「측정 중이에요. 정말 닫을까요?」(`will-prevent-unload`) |
| `preload.cjs` | 페이지에 `window.posegoodDesktop`(시작 정보, 시작 프로그램, 자동 카메라, 알림 팝업, 작은 카메라 창)만 노출 |
| `camera-window.cjs` | 작은 카메라 창: 앱 창이 가려지거나 최소화되면 오른쪽 아래에 저절로 보이고, 앞으로 오면 숨는다. 버튼은 접기·앱으로 돌아가기·X(측정 중이면 종료·저장) |
| `popup-preload.cjs` | 앱 밖 알림 팝업(`app://posegood/alert-popup.html`, 서버 없이도 뜸)에 문구·닫기·앱 열기만 노출. 앱 창이 가려졌을 때만 뜨고 8초 뒤 숨는다 |
| `launch-dev.mjs` | 개발 실행: 개발 서버 → 창 → 종료 때 서버 정리 |

보안: IPC는 앱 창이 연 화면 주소에서 온 요청만 받는다. `nodeIntegration` 끔, `contextIsolation`·`sandbox` 켬. 실행 명령은 [frontend README](../../../frontend/README.md).

### 2.2 서버 구조

| 서버 | 코드 | 하는 일 |
|---|---|---|
| **io-api** (입출구 서버) | `backend/api` | 로그인(JWT access 30분·refresh 14일, [ADR 0031](../../decisions/0031-jwt-access-refresh-login.md)), REST(A·W·S·R, B는 정리 대상 — 요구 11), 측정 WebSocket `/realtime`. 앱이 통신하는 곳은 여기 하나다 |
| 추론 | `backend/inference` | kafka(운영): `posture.features`를 읽어 결과를 낸다. local: io-api가 `POST /infer`로 부른다. 점수는 프레임 RF([ADR 0054](../../decisions/0054-frame-rf-service-inference.md)) |
| 처리 서비스 | `backend/processing` | kafka 경로(운영)에서 판정(`SessionJudge`)과 저장. local에는 쓰이지 않는다 |
| gateway | `infra/nginx`, compose `gateway` | 터널로 들어온 요청 중 `/api/`·`/api/realtime`·`/health`만 io-api로. `X-Forwarded-Proto https` 고정. 화면 파일은 내지 않는다 |
| web(8088) | compose `web` | 서버 PC 안 시험용 화면+API(SSH 포워딩) |

**측정 한 번 (kafka, 운영)**

1. 앱이 기준 자세를 등록하고, S1(`{policy, baseline}`)으로 세션을 만들고 WS `hello`(access 토큰) → `ready`.
2. 앱이 프레임마다 `features`를 보낸다. io-api가 구간을 Kafka에 쓰고 → 추론(프레임 RF, 기준 자세 대비) → 처리 서비스 판정(3초 확정·회복·60초 재알림, 시간은 앱이 찍은 구간 시각으로)·MySQL 저장.
3. 결과가 Kafka로 io-api에 돌아와 `observation`·(`decision`·`alert`)·`progress`를 같은 연결로 보낸다. 처리가 늦으면 `stalled`(측정 중 5초, 종료 뒤 3초).
4. `end` → `decision(session_ended)` → DB 저장이 끝나면 `closed(ended)`. 연결이 끊기면 마지막으로 받은 구간 끝에서 서버가 끝내 저장한다. 재연결은 없다([ADR 0024](../../decisions/0024-session-ends-on-lost-connection.md)).
5. 판정 불가·자리 비움이 30분 이어지면 서버가 끝낸다(`unmeasurable_timeout`). 자정 넘김(`session_rollover`)은 11/26부터 운영에서 켜져 있다(PR #150).

**local 경로**: 앱 쪽 계약은 같다. io-api 안에서 판정·저장하고 `closed`가 1초 안에 온다. 오류 때 앱 처리는 [FE 예외 처리 모음](fe-exception-log.md).

**서버 설정값** (운영, DevOps)

| 변수 | 값 |
|---|---|
| `POSEGOOD_CORS_ALLOWED_ORIGINS`, `POSEGOOD_REALTIME_ALLOWED_ORIGINS` | `https://app.posegood.site`(끝 `/` 없이) |
| `POSEGOOD_COOKIE_SECURE` | `true` |
| `POSEGOOD_JWT_SECRET` | 32바이트 이상 비밀값 파일(없으면 재시작마다 모두 로그아웃) |
| `POSEGOOD_MIDNIGHT_ROLLOVER` | 코드 기본 `false`, 운영 `true`(11/26) |
| `POSEGOOD_UNMEASURABLE_TIMEOUT` | 기본 30분 |

서버 상세는 [BE API 명세](../api-spec.md)·[백엔드 상태](../../backend-status.md)·저장소 `infra/README.md`.

### 2.3 DB·데이터 구조

**MySQL** (V3.0, [DB 안내](../../../database/README.md)). 앱이 직접 닿는 표만 적는다.

| 표 | 무엇 | 앱에서 보이는 곳 |
|---|---|---|
| `user_account` | 계정, 프로필, 자세 알림 켜기(`sound_alert_enabled`) | 가입·프로필·설정(W1·W2) |
| `user_consent` | 동의 항목 | 가입 |
| `refresh_token` | 로그인 유지 토큰 해시 | A8 |
| `threshold_policy` | 판정 기준(민감도·확정·회복·재알림) | 설정(W1·W2), S1 `policy` |
| `baseline_posture` | 기준 자세(관절 좌표 평균). V3.0부터 세션이 참조하지 않고 앱이 쓰지 않음(정리는 요구 11) | 없음(옛 B1·B2) |
| `monitor_session` | 측정 세션(시작·종료 시각, 정책. V3.0부터 기준 자세 참조 없음) | 기록(R1) |
| `collapse_event`, `correction_alert`, `excluded_interval` | 사건, 알림, 집계 제외 구간 | 기록 상세 |
| `daily_stat` | 일별 통계(Spark J2가 씀) | 아직 안 씀(T1 없음, 「지금 하지 않는 것」) |
| `social_identity`, `password_reset_token` | 소셜 로그인 연결, 비밀번호 재설정 토큰(V2.7) | Discord 로그인·연결(A11~A17), 비밀번호 찾기(A9·A20·A10) |

**Spark 배치** ([bigdata/README.md](../../../bigdata/README.md), 서버 PC cron)

| 잡 | 시각 | 하는 일 |
|---|---|---|
| J1 | 매시 20분 | 측정 원문(Kafka 구간 — 좌표·기준 자세 9점 포함)을 HDFS에 쌓는다. 고정 시험 계정은 뺀다(#166) |
| J2 | 매일 00:10 | 어제~7일 전 끝난 세션 → 사용자별 `daily_stat`. 자정에 끊긴 세션이 저장될 시간을 두려고 00:00에서 미뤘다 |
| J3 | 매일 04:00 | 탈퇴 30일 지난 계정 최종 삭제 |

### 2.4 배포·운영

| 항목 | 지금 |
|---|---|
| 도메인·DNS | `posegood.site`(klaod-tech 개인 계정, 가비아), DNS는 Cloudflare 무료. `app.`은 DNS only(Vercel), `api.`는 프록시(터널) |
| 화면 | Vercel 프로젝트는 klaod-tech 포크(`klaod-tech/sitting-posture-corrector`) develop을 배포한다. 원래 저장소 develop에 합쳐도 포크를 올려야 운영에 나간다: `git fetch origin && git push fork origin/develop:develop`. 빌드는 `frontend`·`model`이 바뀌었을 때만(`frontend/vercel.json`). #168(CD)로 원래 저장소 `main` 병합 때 Vercel CLI로 배포하게 바뀌었고, 첫 `main` 운영 배포가 되면 포크 자동 배포를 끈다 |
| 서버 | Cloudflare 이름 있는 터널 `posegood-api` → compose `cloudflared` → `http://gateway:80`. 연결 토큰은 klaod-tech가 서버 비밀값 파일에 직접 넣는다(저장소·채팅에 올리지 않음) |
| Cloudflare 보안 | 요청 제한 `auth-rate-limit`(옛 `/api/v2/auth/*` 기준, 같은 IP 10초 20번 → 10초 차단, 할 일 4에서 고침). Bot Fight Mode 끔(API 요청에 사람 확인이 끼면 깨짐) |
| 검색 노출 | 막아 둠(`robots.txt`, `X-Robots-Tag`) — 정식 공개 때 지움(할 일 5) |
| 주의 | Vercel 기본 주소(`*.vercel.app`)나 `app://`에서는 `api.`와 다른 사이트라 refresh 쿠키가 실리지 않아 로그인 유지가 안 된다. 실제 서버는 `app.posegood.site`에서만 쓴다 |
| 확인할 것 | Vercel 무료 요금제는 비상업용만. 도메인 갱신 가격은 첫해(3,300원)와 다르다(10/19 구입, 1년) |

## 3. FE가 정한 앱 동작

| 항목 | 결정 |
|---|---|
| 판정 | 앱은 판정하지 않는다. 점수 = 100 × (1 − `collapse_probability`)로 표시만 한다. 앱이 정하는 것은 「사용자 위치를 알 수 없음(판정 불가)」 하나다([ADR 0021](../../decisions/0021-app-sends-information-server-judges.md)) |
| 오늘 기록 | 결과 화면은 방금 끝난 세션만. 목록·합산·달력·잔디는 R1 기록을 앱이 집계한다([ADR 0027](../../decisions/0027-today-records-from-collected-server-results.md)) |
| 날짜·시각 | 서버 시각을 따르고 앱은 시간을 세지 않는다. 측정은 KST 00:00에 서버가 끊는다([ADR 0029](../../decisions/0029-midnight-cut-and-server-time.md)) |
| 민감도 | 화면 3단계(느긋하게 0.80·보통 0.70·꼼꼼하게 0.60)와 세밀 조정(0.5~0.95). DB에는 값 하나 |
| 소리 | 저장하지 않는다. 측정마다 꺼진 채 시작(브라우저는 사용자 동작 없이 소리를 켤 수 없음). 「자세 알림」 켜기만 서버에 저장 |
| 영상 크기 | 640×480을 요청하고 서버에 보내지 않는다. 4:3이 아니게 열리면 4:3 필수로 다시 열어 잘라 받고, 4:3이 아니면 카메라를 쓰지 않는다([ADR 0048](../../decisions/0048-camera-picture-is-four-by-three.md)). 측정 중 크기가 바뀌면 종료·저장 |
| 카메라 | 측정하기에서 메인 카메라를 고른다. 기준 자세는 측정마다 그 카메라로 새로 찍는다. 쓰던 카메라가 빠지면 종료·저장 |
| 자세 등록 | 측정할 때마다 앱이 관절 9개 3초 평균을 내서 측정 시작(S1)에 싣는다([ADR 0055](../../decisions/0055-baseline-per-measurement.md)). 서버는 측정 동안 메모리에만 두고, 이 기기에도 저장하지 않는다 |
| 끊김 | 재연결·재전송 없음. 끊기면 측정을 끝내고 서버가 끊긴 곳까지 저장([ADR 0024](../../decisions/0024-session-ends-on-lost-connection.md)) |
| 측정 종료 | 결과가 올 때까지 「저장하고 있어요」 창으로 막고, 5초 안에 없으면 결과 화면에서 알린다([FE 예외 처리 모음](fe-exception-log.md) B-2) |
| 모델명·버전 | 화면에 보이지 않는다(API 필드는 그대로) |
| 5분 미만 세션 | 저장하고 기록·통계에 넣는다. 「붕괴까지 걸린 시간」 최소·최대에서만 뺀다(DB V2.3) |
| 탈퇴 | 되돌릴 수 없다. 30일 뒤 최종 삭제(J3). 문구는 [연동 명세](api-ws-spec.md) 2장 |

## 4. 판정 규칙과 시험 데이터

판정 규칙(판정 가능 검사, 특징값, 고개 돌림, 점수, 복귀 대기, 판정 불가 시간)은 서버가 구현하고 BE·ML이 정한다. 원문은 이 파일의 git 기록 `d69b22c`.

- [합성 시험 데이터](../../../contracts/examples/frames/reference-rule-cases.json): 좌표 → 기대 결과(프레임 17·시간 순서 4·보정 1). 서버가 같은 결과를 내는지 확인용이다. 다시 만드는 것은 서버 쪽 몫이다.
