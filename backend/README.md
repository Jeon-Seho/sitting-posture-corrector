# 백엔드 — 세션·계정·판정 API

Java 17·Spring Boot 4.0.8·Gradle로 만든 API 하나다([ADR 0020](../docs/decisions/0020-single-api-decision-engine.md) 1절).
앱(FE V3)은 `/realtime`으로 관절 좌표만 보낸다([ADR 0021](../docs/decisions/0021-app-sends-information-server-judges.md)). 앱 기능이 없던 특징 입력(S2)·기록 저장(R2)·세션 메타데이터(S5)·세션 삭제(S6)는 2026-10-28 지웠다([계획 0062](../docs/plans/active/0062-remove-unused-apis.md)).
DB는 MySQL [스키마 V2.6](../database/README.md)만 쓴다. 현재 점수는 FastAPI `POST /infer`가 만들고,
붕괴·회복·재알림 시간 판정은 API 안의 판정 엔진이 한다. 학습된 LSTM, 미래 예측, 사용자별 재학습은 구현하지 않았다.

## 코드 구조

```text
backend/api/src/main/java/org/posegood/api/
├── ApiApplication.java
├── common/     # 오류 응답 {error,code,message}, KST 시각 변환, JSON·SHA-256
├── contract/   # 경계 계약 record (특징 입력, 관측, 사건·조회, 세션 요청)
├── engine/     # 판정 엔진: SessionEngine(순서·누락·중복), Timeline(시간 누적),
│               # EpisodeLedger(사건·통계), DecisionRules(정책 임계 비교 — 이곳에만 있다)
├── policy/     # 판정 정책: 공개 ThresholdPolicyService·PolicyValues, threshold_policy 찾기·추가(행은 고치지 않는다)
├── account/    # 가입·로그인(JWT access + refresh 토큰)·비밀번호·탈퇴 접수(철회 없음, 최종 삭제는 Spark J3)
├── session/    # 세션 생성·특징·종료·삭제, 진행 중 상태(LiveSessions), FastAPI 호출, DB 기록, 끝난 세션 조회(ClosedSessionRows)
├── workspace/  # 설정(AccountService·ThresholdPolicyService로), 앱 기록 검증·끝난 세션에서 다시 만들기
├── realtime/   # /realtime WebSocket
└── system/     # /health, 시작 시 스키마 V2.6 확인
```

패키지끼리는 공개 서비스·조회(`AccountService`, `ThresholdPolicyService`, `ClosedSessionRows` 등)로만 부르고, 다른 패키지의 저장소·테이블은 쓰지 않는다(아키텍처 v5 원칙, 계획 0108). 예외는 시작 스키마 검사 `system/SchemaVerifier`.

흐름: `SessionController`·`RealtimeHandler`(좌표 → `FrameFeatures`) → `SessionService` → `InferenceClient`(FastAPI) → `SessionEngine` → `SessionRepository`(MySQL).
세션 하나의 요청은 세션 잠금 안에서 차례로 처리한다(추론 호출 포함). 판정 결과는 처리 직후 DB에 쓰고 실시간 채널로 보낸다.

## 진행 중 상태와 DB

DB 스키마에는 관측·스냅샷 테이블이 없다(CR-04). 그래서 진행 중 세션의 판정 상태는 API 메모리에 있다.

| 시점 | DB에 쓰는 것 |
| --- | --- |
| 가입·동의 | 계정+필수 5종/선택 동의를 한 트랜잭션으로 저장. 선택 동의 철회 API(C1)는 2026-11-12 삭제 |
| 기준 자세 | DB에 쓰지 않는다. 앱이 측정마다 S1에 좌표를 싣고 API는 측정 동안 메모리에만 둔다(DB V3.0, 계획 0107). 등록 REST B1·B2는 2026-12-02 삭제, 테이블 `baseline_posture`는 DB V3.1(migration 022)에서 삭제 |
| 세션 생성 | 계정의 현재 정책·알림 설정을 `monitor_session`에 고정(기준 칸은 넣지 않음 — V3.0 DB에서는 NULL, V3.1에는 칸이 없음) |
| 좌표 구간 처리 (`/realtime`) | 사건과 알림 시도 시각을 저장. 회복이면 `ended_at`·`recovered_at`, 중단이면 `ended_at` |
| 종료 | 종료 시각·`good_sec`, 제외 구간을 한 번만 반영. 일별 통계(`daily_stat`)는 쓰지 않는다 — Spark J2가 매일 00:00에 전날(KST)을 집계한다 |

- DB 쓰기에 실패하면 503이다. 판정 상태는 이미 반영됐으므로 같은 요청을 다시 보내면 남은 사건을 쓴다.
- API를 재시작하면 진행 중 세션의 상태는 사라진다. 행이 남은 세션은 `404 SESSION_LOST`로 알리고, 앱은 마지막 확인 요약을 기록으로 남긴다.
  그 세션 행은 닫는 경로가 없어 열린 채 남는다(기록 저장 R2가 닫던 것, 계획 0062 남은 일).
  그래서 API는 한 인스턴스로 실행한다. 종료된 세션 상태는 끝난 뒤 조회(S4)를 위해 30분 보관한다(`posegood.ended-session-retention`).
- 모든 `DATETIME(3)`은 KST다. JDBC 연결도 `connectionTimeZone=Asia/Seoul`이다. API 응답 시각은 UTC ISO-8601이다.
- 알림 시도는 `(monitor_session_id,event_seq,attempted_at)`으로 저장한다. 전달 여부·억제 사유 컬럼은 없다.
- 현재 앱 `alerts_on`은 `user_account.sound_alert_enabled`(기본 true, DB V2.6)에 대응한다. 기준 등록·재조회는 평균 좌표를 정본으로 사용한다.
- 알림 소리 크기 `alert_sound_volume`(W1·W2 `preferences`, W2에서 선택)은 `user_account.alert_sound_volume`(0~100, 기본 60, DB V3.2)에 대응한다.
  세션에 복사하지 않는다. API는 시작할 때 이 칼럼을 확인하므로 migration 023을 먼저 적용한다(계획 0110).
- 앱 기록은 따로 저장하지 않는다(V2.1에서 `client_record` 삭제). `GET /records`는 닫힌 세션을 위 테이블에서 다시 만든다.
  사건 방향은 저장 칸이 없어 `unspecified`다([계약](../contracts/accounts.md)).
- 로그인([ADR 0031](../docs/decisions/0031-jwt-access-refresh-login.md), `account/AuthTokens`): access 토큰(JWT HS256, 30분, `Authorization: Bearer`, 저장 안 함)과
  refresh 토큰(14일, HttpOnly 쿠키 `posegood_refresh`, DB `refresh_token`에는 SHA-256만). `POST /auth/refresh`가 refresh 토큰을 바꿔 준다.
  바꾼 토큰의 30초 안 재사용은 허용, 그 뒤 재사용은 그 사용자의 refresh 토큰을 모두 철회한다. 서명 키는 `POSEGOOD_JWT_SECRET`(32바이트 이상, 배포 필수).
  서버는 로그인 상태를 저장하지 않는다(세션·CSRF 없음). `SPRING_SESSION` 테이블은 쓰지 않지만 남겨 둔다.
- 로그아웃은 그 기기의 refresh 토큰, 비밀번호 재설정·탈퇴는 그 사용자의 refresh 토큰을 모두 철회하고, 비밀번호 재설정·탈퇴는 열린 실시간 연결도 닫는다.
  access 토큰은 철회하지 않는다(만료까지 최대 30분). 탈퇴한 계정은 요청마다 계정 상태를 확인해 바로 401이다.
- 아키텍처 v5.2(2026-10-15 공지): API는 `daily_stat`을 읽기만 하고, 탈퇴는 접수만 한다. 탈퇴는 철회할 수 없고
  CLOSED 계정은 로그인 `403 ACCOUNT_CLOSED`, 같은 이메일 재가입은 최종 삭제 전까지 `409`다.
  30일 유예 뒤 최종 삭제(사용자 HDFS 폴더 → `feature_archive.deleted_at` → 행)와 삭제 완료 안내 메일은 Spark J3(cron 매일 04:00)가 맡는다.

## API

모든 경로는 Nginx·Vite에서 `/api` 접두사를 떼고 전달된다. 계정·토큰·소유권·오류 형식은 [계정·저장 API](../contracts/accounts.md)을 따른다.

| 경로 | 역할 |
| --- | --- |
| `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `GET /auth/me`, `POST /auth/logout` | 계정·로그인·로그인 유지 |
| `POST /auth/email-verification/requests`·`/confirm`, `POST /auth/password-reset/requests`·`/validate`·`/confirm` | 가입 코드 인증·비밀번호 찾기(기본 꺼짐, [연결·SMTP 설정](../docs/design/email-account-handoff.md)) |
| `GET /auth/social/pending-link`, `POST .../verify`·`.../confirm`, `DELETE /auth/social/pending-link` | Discord 이메일 충돌의 기존 비밀번호 확인·연결 승인·취소 |
| `DELETE /auth/account` | 탈퇴 접수. 비밀번호 변경 `PUT /auth/password`(A6)는 2026-12-01 삭제 — 앱은 메일 코드 재설정(`/auth/password-reset/*`)으로 바꾼다 |
| `GET`·`PUT /workspace`, `GET /records` | 설정 조회·저장(2026-12-02부터 `/workspace`에 기록 없음), 기록 조회. 기록 삭제 `DELETE /records/{id}`(R3)는 2026-11-12 삭제 |
| `PUT /sessions/{UUID}` | `{policy, baseline}`(기준 좌표 9곳)으로 세션 생성. 정책은 현재 계정 정책과 일치해야 함. 같은 값의 재시도는 멱등, 다른 값은 409 |
| `GET /sessions/{UUID}` | 조회 형식(session-view). 종료는 WebSocket `end`·연결 끊김으로만 한다(REST 종료 S3는 2026-11-12 삭제) |
| `GET /realtime` (WebSocket) | 실시간 채널(아래). v1(`/v1/realtime`)은 2026-10-26 삭제 |
| `GET /health` | DB 연결 확인 |

### 판정 규칙

[ADR 0020](../docs/decisions/0020-single-api-decision-engine.md)와 [계약 설명](../contracts/README.md)을 따른다. 정책은 세션 생성 때 고정한다.

- 관측 점수가 `threshold` 이상이면 이탈 후보다. 후보가 연속으로 `hold_ms` 이상이면 `collapse_confirmed`(최초 알림),
  같은 사건에서 마지막 알림 뒤 `reminder_ms`가 지나고 계속 이탈이면 `reminder`, 기준 내 자세가 연속 `recovery_ms` 이상이면 `recovery_confirmed`다.
- 휴식·자리 비움·저품질·시간 공백·순번 누락은 열린 사건을 중단(`interrupted`)하고 연속 누적을 0으로 만든다. 정상이나 회복으로 바꾸지 않는다.
- 같은 sequence·같은 본문의 재시도는 처음 결과를 돌려준다. 다른 본문 중복, 역순·겹친 구간, 종료 후 입력은 409다. 재전송은 최근 120개 구간(`SessionEngine.RETRY_WINDOW`)까지 알아보고, 더 오래된 순번은 역순으로 409다. 그래서 측정이 길어도 세션 메모리가 늘지 않는다.
  제품 한도는 없고(2026-10-26), 계약의 시각 상한인 24시간(`posegood.realtime.max-session-duration`)을 넘는 구간만 429다.

### 실시간 채널

`/realtime`은 [현재 WebSocket 계약](../contracts/realtime/realtime-ws.schema.json)을 따른다. `hello`의 `access_token`으로 연결 때 한 번만 인증하고(측정 중 만료돼도 연결 유지) 같은 출처 페이지만 허용한다
(`posegood.realtime.allowed-origins`로 추가, 프록시는 원래 Host(포트 포함)를 넘긴다). REST API를 다른 출처 화면(Vercel)에서 부를 때는 `posegood.cors.allowed-origins`(`POSEGOOD_CORS_ALLOWED_ORIGINS`)에 그 출처를 넣는다([BE API 명세](../docs/design/api-spec.md) 1장). 세션 생성·조회는 HTTP로 한다. 연결 하나가 측정 한 번이고
재연결은 없다([ADR 0024](../docs/decisions/0024-session-ends-on-lost-connection.md)). 앱은 [단일 프레임](../contracts/realtime/frames/posture-frame.schema.json) 또는 호환 기간의 [구형 좌표 구간](../contracts/realtime/frames/posture-frames.schema.json)을
보내고, API가 `FrameFeatures`로 기준 대비 특징 변화량을 계산해 기존 `POST /infer`·판정에 넣는다(A안, 규칙은 [BE API 명세](../docs/design/api-spec.md) 11.3과 합성 기준값 `contracts/examples/frames/reference-rule-cases.json`).

- `hello`(신형은 버전 없음, 구형 `schema_version: "2.0"`도 허용)는 연결 뒤 10초 안에 첫 메시지여야 한다(`posegood.realtime.hello-timeout`). 아니면 `closed: bad_message`.
- `purpose: measure`: 내 세션·진행 중·기준 자세 확인 뒤 `ready`(`started_at` = 서버의 세션 시작 시각, ADR 0028). 끝난 세션은 `session_lost`, 기준 없음은 `no_baseline`, 남의 세션은 `not_owner`.
  준비가 `posegood.realtime.ready-timeout`(5초, 앱 대기 시간)을 넘으면 그 세션을 끝내고 `session_lost`.
- `features`는 메시지마다 구간 1개다. 2개 이상·목적과 맞지 않는 `phase`·64KB 초과·형식 오류·중복/역순 순번은 `closed: bad_message`.
  구간마다 `observation`(관측 4.0: `sequence`·`valid`·`posture`·`collapse_probability`·`hold_ms`·`recovery_ms`·`invalid_reason`, 2026-11-03 — `sequence`는 앱이 보낸 순번, `posture`는 세션 `threshold`를 적용한 그 구간의 `good`·`bad`, `hold_ms`는 확정 규칙이 세는 이탈 연속 시간, `recovery_ms`는 회복 규칙이 세는 열린 사건의 바른 연속 시간(사건이 없으면 0), 판정 불가면 점수 null·`hold_ms`·`recovery_ms` 0), 새 사건마다 `decision`과 알림을 켠 세션이면 `alert`, `progress`(`paused_reason`)를 보낸다. `ack`는 보내지 않는다.
- 신형은 평탄화 features, 구형은 items 배열로 받는다. 특징은 마지막 한 장으로 계산하며 평균하지 않는다.
- 판정 불가 사유는 `unmeasurable`이다. FE가 감지 실패·관측 공백을 전달하며 서버 품질·위치·고개 돌림 필터는 제거했다.
  휴식·자리 비움 구간도 계약상 사유가 필요해 `unmeasurable`이고, 멈춘 이유는 `paused_reason`(`rest`·`away`·`unmeasurable`)이 알린다. `settling`은 기준이 정해지지 않아 아직 보내지 않는다.
- 기준 자세의 특징은 저장된 좌표 18개로 계산한다. DB에 visibility가 없어 기준 품질은 1이다.
- 추론·DB 일시 장애는 `stalled`만 보내고 연결을 유지한다. 그 구간은 다시 받지 않으므로 다음 구간과의 빈 시간은 누락(MISSING)이 된다.
- 최대 측정 시간(24시간)을 넘으면 마지막 구간 끝에서 세션을 끝내고 `decision(session_ended)` → `closed: limit_reached`.
- 판정 불가·자리 비움(`away`)이 이어진 시간이 `posegood.realtime.unmeasurable-timeout`(기본 30분, 10/28 결정)에 닿으면 그 구간 끝에서 끝내고 저장한 뒤
  `decision(session_ended)` → `closed: unmeasurable_timeout`. 유효한 구간이나 쉬기(`rest`)가 오면 다시 센다. 0이면 끈다.
- 자정 넘김(`posegood.realtime.midnight-rollover`, 기본 꺼짐): KST 자정을 넘는 구간이 오거나 00:00:30까지 구간이 없으면 이전 세션을 마지막 구간 끝에서 끝내 저장하고,
  같은 연결에서 서버가 만든 새 세션(`started_at` = 자정, 같은 기준 자세·설정·알림)으로 잇는다 → `decision(session_ended)` → `session_rollover`.
  앱은 시간·순번을 연결 기준으로 계속 보내고 서버가 자정 위치·순번 기준을 빼서 바꾼다. 새 세션을 못 만들면 `closed: day_changed`(API 명세 11.3).
- `end` → `decision(session_ended)` → `closed: ended`. `closed.ended_at`은 이 연결에서 세션이 끝났을 때 서버의 종료 시각(`started_at + total_ms`, DB와 같은 값)이고, 그 전에 닫히면 `null`이다. `end_ms`가 마지막 구간보다 앞서면 마지막 구간 끝을 쓴다.
  측정 중 연결이 끊기면 마지막으로 받은 구간 끝에서 세션을 끝낸다.
- 기준 좌표는 S1 본문에 싣는다(B1 `POST /baselines`는 2026-12-02 삭제). WebSocket 등록(`purpose: calibration`, `calibration_result`)은 2026-10-27 지웠다 — 보내면 `closed: bad_message`.
- 놓친 사건 다시 보내기(삭제한 v1의 `last_event_id`)는 없다. 같은 세션에 두 번째 연결은 `bad_message`다.

## 준비와 검증

컴파일·시험용 JDK 17과 Checkstyle용 JDK 21, Python 3.9+, Node 24+가 필요하다(설치 목록: [requirements-front.txt](../requirements-front.txt)). Gradle은 설치하지 않아도 된다.
`backend/gradlew`(Gradle Wrapper 9.7.1)가 처음 실행할 때 Gradle을 받는다. 의존성은 Maven Central·PyPI에서 받는다.
`make` 명령(`tools/`)도 이 Wrapper를 부르며, 개인 설정이 섞이지 않도록 Gradle 홈을 `.cache/gradle`(Git 제외)로 따로 둔다. `POSEGOOD_GRADLE_HOME`으로 바꿀 수 있다.

```sh
make setup
make check-backend   # 기본 단위 시험·Checkstyle·빌드 (MySQL 불필요)
```

MySQL 통합 시험은 기본 검사에 포함하지 않는다. Gradle 직접 명령 전에 loopback 시험 MySQL을 준비하고 `POSEGOOD_TEST_MYSQL_URL`(기본 `jdbc:mysql://127.0.0.1:3306/`)·`POSEGOOD_TEST_MYSQL_USER`(기본 `root`)·`POSEGOOD_TEST_MYSQL_PASSWORD`를 설정한다. 값은 문서나 커밋에 기록하지 않는다.

개발 실행 `dev-server`의 `tools/test_mysql.py`는 다음 순서로 MySQL을 고른다. 이 선택 helper와 Gradle 직접 실행의 환경변수 경로는 다르다.

1. `POSEGOOD_TEST_MYSQL_PASSWORD` 또는 Git 제외 파일 `.cache/test-mysql-password`(로컬 loopback MySQL, 기본 `root`).
   `POSEGOOD_TEST_MYSQL_URL`(기본 `jdbc:mysql://127.0.0.1:3306/`)·`POSEGOOD_TEST_MYSQL_USER`로 바꿀 수 있다. 계정은 데이터베이스를 만들고 지울 수 있어야 한다.
2. 없으면 Docker로 Compose와 같은 MySQL 이미지 컨테이너를 잠시 띄운다.

시험은 `posture_service_it_<임의값>` 데이터베이스를 `schema_V3_1.sql`과 시드로 만들고 끝나면 지운다(API는 V3.0 이상 DB에서만 시작한다 — 세션의 기준 칸이 있으면 NULL 허용이어야 함, 계획 0096·0101·0107. V3.1은 그 칸과 `baseline_posture`가 없다). 합성 계정·입력만 쓴다.
Gradle 직접 실행에서는 `-Pmysql-integration`이 실제 MySQL 시험을 켠다. `.cache/test-mysql-password`를 자동으로 읽거나 Docker MySQL을 자동 시작하지 않는다. Windows는 `backend\gradlew.bat`을 쓴다.

```sh
backend/gradlew -p backend build                        # 컴파일·기본 시험·Checkstyle·JAR
backend/gradlew -p backend build -Pmysql-integration    # + 실제 MySQL (위 환경변수 필요)
```

JAR는 `backend/api/build/libs/session-api-0.1.0-SNAPSHOT.jar`다(Maven 때는 `backend/api/target/`).

처리 서비스 `backend/processing`(옛 `platform/api-server` — Kafka 판정·판정 결과 저장·운영 API, 패키지 `com.posture.api`)도 같은 Gradle 빌드의 모듈이다.
`backend/gradlew -p backend :processing:build`로 시험하고, JAR는 `backend/processing/build/libs/api-server.jar`다.
이미지는 `infra/docker/java.Dockerfile`의 `processing` target이며 서버 PC의 [빅데이터 compose](../infra/compose/bigdata.yaml)가 빌드한다.

수동 실행: API는 MySQL(`POSEGOOD_DATABASE_URL`·`_USER`·`_PASSWORD`, 기본 `127.0.0.1:3306/posture_service`)과
추론(`make dev-inference`, 127.0.0.1:8092)이 필요하다. `make dev-api`로 JAR를 실행한다.
`make dev-server`는 임시 DB·API·추론·일반 Vite 프록시를 함께 띄우고 끝나면 자신이 시작한 프로세스와 DB를 정리한다. 실제 배포는 [Compose 안내](../infra/README.md)를 따른다.

## 다음 결정

1. 다중 인스턴스: 진행 중 상태를 공유할 저장소(Redis 등)나 세션 고정 라우팅이 필요하다.
2. Kafka([계획 0031](../docs/plans/active/0031-realtime-kafka-transition.md)): 지금은 실시간 채널이 API 안에서 바로 처리한다. 토픽 전환 때 같은 메시지 계약을 쓴다.
3. 알림의 실제 표시 여부 전달(현재 DB에는 시도만 기록).
4. Spark 배치 전환 시점(공지 ⑤): 이 API는 이미 `daily_stat` 누적과 탈퇴 최종 삭제를 하지 않는다. J2가 켜지기 전까지 서버의 일별 통계는 비고,
   J3가 켜지기 전까지 유예가 끝난 탈퇴 계정이 남는다. J2 첫 실행 때 이 변경 이후 날짜를 다시 계산하고, J3는 밀린 요청부터 지운다.
   오늘 화면은 서버의 일별 통계와 별개로 로컬 수집 결과를 사용한다. 서버 연동 뒤에도 T1은 어제까지 제공·표시하고 오늘 목록·요약·달력·그래프는 앱이 받은 서버 결과로 집계한다(2026-10-22 확정, [FE 연동 명세 4.5](../docs/design/fe/api-ws-spec.md#45-기록통계-r1r1bt1)).
   T1(`GET /stats/daily`)은 이 API가 `daily_stat`을 읽어 돌려줄 경로로, 형식만 정했고 구현 전이다([API 명세 T1](../docs/design/api-spec.md#t1)). R1b(`GET /records/{id}`)도 구현 전이다.
