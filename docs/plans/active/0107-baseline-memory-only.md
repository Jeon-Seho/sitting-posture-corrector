# 기준 자세를 DB에 저장하지 않고 측정 동안만 API 메모리에 두기

- 상태: in_progress
- 담당: DB·BE(Kimyoujin), FE 후속(klaod-tech), 배포 순서(DevOps)
- 시작일: 2026-12-01
- 브랜치: `feature/repo-baseline-memory-only`
- 관련: PR #163(FE, 기준 자세를 측정할 때마다 등록 — ADR 0055·계획 0106, 아직 develop 병합 전), FE 요청 「기준 자세를 MySQL에 저장하지 않고 측정하는 동안만 서버 메모리에 두기」(2026-12-01, 저장소 밖)

## 문제와 완료 기준

PR #163부터 앱은 「측정하기」마다 기준 자세를 새로 찍어 B1(`POST /baselines`)으로 보내고 바로 S1(`PUT /sessions/{id}`)을 연다(DevOps 진단 D-117 — 등록 때와 측정 때의 거리·카메라 차이로 크기 특징이 약 1.57배 어긋남). 지금 구조에서는 측정 한 번마다 `baseline_posture` 행이 쌓이고, 세션이 FK-27로 그 행을 가리켜 지울 수도 없다. 기준 좌표는 그 측정 동안에만 필요하고, 측정에 쓴 좌표는 Kafka `posture.features` 메시지마다 실려 J1이 HDFS에 남긴다.

완료 기준:

- 앱은 S1 본문에 기준 좌표를 싣고, API는 좌표를 진행 중 세션 메모리에만 둔다. 세션 행은 기준 자세를 가리키지 않는다(`baseline_posture_id` NULL).
- Kafka·추론·처리 서비스의 메시지 모양은 바뀌지 않는다(`baseline_id`는 계속 UUID).
- 운영 DB는 021 적용 → 새 API·FE 배포 → 안정된 뒤 022로 칼럼을 지운다. 측정이 늘어도 `baseline_posture` 행이 늘지 않는다.

## 범위와 제외

| 구성 | 바꾸는 것 |
|---|---|
| DB | migration 021: FK-27과 자동 인덱스 삭제, `monitor_session.baseline_posture_id` NULL 허용. 스키마 V3.0, 무결성 검사, README |
| API | S1 본문 `baseline_id` → `baseline`(좌표 9점), 메모리 보관, 실시간 연결·구간·자정 넘김·Kafka 발행은 메모리 좌표와 계산한 기준 UUID, R1 `baseline_id`는 세션 UUID에서 계산, 시작 검사 |
| 처리 서비스 | 세션 조회와 스키마 검사에서 `baseline_posture_id` 빼기(022 전) |
| 제외 | B1·B2 API 삭제(시점은 따로 정함), `baseline_posture` 테이블 삭제, Kafka·R1의 `baseline_id` 칸 삭제, FE 변경(klaod-tech가 별도 PR로 BE와 같은 날 배포) |

## 작업 단계

- [x] 관련 코드·계약 확인, 결정 정리(아래)
- [x] DB: migration 021, `schema_V3_0.sql`, `integrity_check.py`, README, ERD 원본(`.drawio`)
- [x] ERD PNG 2장 다시 내보내기(draw.io, DB 커밋 `02d637dc`에 포함)
- [x] API: S1 좌표, 메모리 보관, 기준 UUID 계산, 자정 넘김, Kafka, R1, 시작 검사, 시험, Compose·통합 시험을 V3.0 스키마로
- [x] 처리 서비스: `JdbcEpisodeStore`·`ServiceSchemaVerifier`·`JdbcReportTestFixtures`, `tools/platform/integration_test.sh`
- [x] 계약·명세(`contracts/accounts.md`·`README.md`, `docs/design/api-spec.md`, `docs/design/fe/api-ws-spec.md`의 S1, `inference-request.schema.json` 설명), `docs/backend-status.md`
- [ ] ADR 0055 보완(#163 병합 뒤), FE 연동 명세 5.4 앱 흐름(FE 후속 PR)
- [ ] 운영: 021 적용 → API·FE 같은 때 배포 → 확인
- [ ] 정리: 022(칼럼 삭제), B1·B2 삭제(12/02 [계획 0062](0062-remove-unused-apis.md) 4단계에서 함, PR 전) → `baseline_posture` 삭제(처리 서비스 판 표시 칼럼 교체, J3, D-39 포함)

## 결정과 진행 기록

- (12/01) **기준 UUID는 세션 UUID에서 계산한다**: `UUID.nameUUIDFromBytes(UTF8("posegood:baseline:" + 세션 UUID))`. 판정에는 쓰지 않고 계약이 UUID 칸을 요구해서 채우는 값이다. 무작위로 만들면 측정이 끝난 뒤(메모리가 빈 뒤) R1에 같은 값을 줄 수 없고, 계산하면 따로 보관하지 않아도 측정 중·재전송·R1이 같은 값이다. 자정 넘김으로 생긴 새 세션은 새 세션 UUID로 계산한다(Kafka 경로는 새 세션으로 `session_started`를 다시 보낸다). FE는 이 값을 만들지 않는다.
- (12/01) **S1 필드는 `baseline`**, 모양은 B1 `landmarks`와 같다(`{nose:{x,y}, …}` 9곳, 0~1). B1의 `registration_id`·`calibration_ms`·`sample_count`는 옮기지 않는다.
- (12/01) **같은 S1 재전송은 요청서대로 좌표를 비교한다**(추가 규칙 없음).
- (12/01) **B1·B2는 이번에 지우지 않는다.** 앱은 부르지 않는다(#163부터 B2, FE 후속부터 B1). B1이 남아 있는 동안은 `baseline_posture` 테이블을 지울 수 없다.
- (12/01) DB 버전은 **V3.0**으로 올린다. 세션이 기준 자세를 가리키지 않는 저장 방식 변경이고, FE 요청서도 V3.0으로 적었다.
- (12/01) 021은 칼럼을 지우지 않는다. 021만 먼저 적용해도 V2.9용 API(기준 ID를 넣고 시작할 때 칼럼을 확인)가 그대로 동작해야 하기 때문이다. FK만 지우면 InnoDB가 만든 같은 이름의 자동 인덱스가 남아 새 DB와 달라지므로 인덱스도 지운다. UK-15는 테이블을 지울 때 함께 없앤다.
- 남은 질문: B1·B2 삭제와 `baseline_posture` 테이블 삭제 시점, `baseline_id` 칸 삭제(처리 서비스·추론 서버가 필수로 요구하고 모르는 필드를 거부하므로 받는 쪽 먼저 배포).

## 검증 결과와 남은 한계

DB(2026-12-01, Windows MySQL 8.0.31, 임시 DB 이름으로 만든 뒤 지움):

- DB CI와 같은 비교: `schema_V3_0.sql` + 시드 = `schema_V2_7.sql` + 시드 + 018~021 = `schema_V2_9.sql` + 시드 + 021, 구조·설명·마스터 데이터 449줄 모두 같음. 표·칼럼·UK·FK·CHECK 18·129·12·16·62.
- 무결성 검사 211개 모두 통과(새 DB, 018~021 DB, 같은 DB 다시 실행). FK-27 거부 시험 3개를 빼고 V3.0 시험 9개(기준 칸 없이 세션 시작·NULL, FK-27·자동 인덱스 없음, 세션이 쓴 기준 자세 삭제 가능·세션 행 유지, NULL 허용)를 더했다.
- 데이터가 든 V2.9 DB에 021: 기존 세션 행·값 그대로, V2.9용 API와 같은 INSERT 성공. NULL 행이 없을 때 머리말의 되돌리기를 적용하면 V2.9 새 DB와 455줄 모두 같음.
- 실행하지 않음: 원격 DB CI(PR에서 확인). ERD PNG 2장은 V3.0으로 다시 내보내 DB 커밋에 넣었다.

API(2026-12-01, 같은 로컬 MySQL):

- 구조: `SessionRepository.Stored`에서 기준 칸을 빼고 `baselineId()`를 세션 UUID로 계산(`BaselineIds`). 그래서 Kafka 발행·구간 지문·R1이 같은 값을 쓴다. 좌표는 `LiveSession`에 두고 `openRealtime`·자정 넘김(local·kafka)이 쓴다. 세션 서비스는 `BaselineRepository`를 더 쓰지 않는다(B1·B2 컨트롤러는 그대로). 구간마다 하던 「기준 ID가 세션과 같은가」 검사는 늘 같은 값이 되어 뺐다.
- 시작 검사: `monitor_session.baseline_posture_id`가 있고 NOT NULL이면 시작하지 않는다(칼럼이 없어도 됨 — 022 뒤).
- `backend/gradlew -p backend :api:build :processing:build -Pmysql-integration --rerun-tasks`: api 215개 중 214 통과, 실패 1(`PasswordResetMySqlIntegrationTest.mailedCodeResetsOnceAndEndsLogins` 「reset mail was not sent」 — 변경 전 HEAD `02d637dc`를 별도 worktree에서 돌려도 같은 실패라 이 계획과 무관). processing 76개 통과(따로 다시 실행).
- 새·바꾼 시험: S1이 좌표를 메모리에 두고 INSERT에 기준 칸 없음·재전송 같은 좌표 200/다른 좌표 409·기준 UUID 계산(공유 문서 예시 값과 같음), 자정 넘김 local·kafka 좌표 이어받기, Kafka `session_started`·`features`의 `baseline_id` = 세션 UUID 계산 값, MySQL 통합: 옛 S1 본문 400, 세션 행 기준 칸 NULL·`baseline_posture` 0행, R1 `server.baselineId` = 계산 값.
- Checkstyle: 바꾼 파일에 줄 끝(CRLF, Windows 작업 폴더) 말고 경고 없음. `python tools/dev.py test`(UTF-8) 268개 통과·건너뜀 12, FE `consents.test.ts` 2개 통과.
- 실행하지 않음: 스모크 도구(`io_api_smoke.py`·`ws_realtime_smoke.py`)를 실제 서버에 대고 돌리기, Compose 빈 볼륨 초기화, 실제 카메라.

처리 서비스(2026-12-01):

- `ServiceSchemaVerifier` 기준 판 V2.9 → **V3.0**. V3.0 표시는 「세션 기준 칸이 NULL 허용이거나 없음」이라 DB 조회에 `notNullColumns`를 더했다(`information_schema.COLUMNS`의 `IS_NULLABLE = 'NO'`). 칸이 NOT NULL이면 「V2.9 — migration 021을 적용」, 그 전 판은 020·021 / 018~021을 알린다. 세션 기준 칸은 필수 컬럼에서 뺐다(022 뒤에도 V3.0).
- `JdbcEpisodeStore.sessionView`가 `baseline_posture_id`를 읽지 않는다. 시험용 API(`JdbcReportTestFixtures`)는 기준 자세 행을 만들지 않고 세션 기준 칸을 NULL로 넣는다(응답에서 `baseline_posture_id` 뺌). V2.9 이하 DB에서는 이 INSERT가 실패한다(1364) — 판 확인이 021을 알린다.
- `tools/platform/integration_test.sh`: 저장 결과에 `baseline_posture_id`가 없음을 확인하고, 시험 세션 생성은 `user_account_id`로 확인, J3 준비의 기준 자세 행 수 기대값 1 → 0. `bash -n` 문법만 확인(서버에서 실행 전).
- `backend/gradlew -p backend :processing:build --rerun-tasks`: 77개 통과(V2.9 판 알림·022 뒤 칼럼 없음 시험 2개 추가, 칼럼이 빠지면 문제로 보던 시험은 바꿈). Checkstyle 바꾼 파일 경고 없음(줄 끝 제외).
- 로컬 MySQL에서 바뀐 SQL 3개 직접 실행: V3.0 DB — NOT NULL 목록에 기준 칸 없음, 시험 세션 INSERT 성공, 세션 조회 SELECT 성공. V2.9 DB — NOT NULL 목록에 기준 칸 있음, 시험 세션 INSERT 거부.
