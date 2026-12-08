# 0110 알림 소리 크기를 계정에 저장

- 상태: in-progress (12/08 BE 코드부터 시작)
- 담당: DB·BE(김유진) 칼럼·API, FE(klaod-tech) 화면 연결
- 시작일: 2026-12-08
- 브랜치: `feature/repo-alert-sound-volume`
- 관련: FE 제안서 요구 16(`docs/design/fe/fe-server-proposal.md`, FE 브랜치 push 전), FE 요청서(2026-12-08 「알림 소리 크기를 계정에 저장」),
  [API 명세 W1·W2](../../design/api-spec.md#w2), [계정 계약](../../../contracts/accounts.md), [DB README](../../../database/README.md)

## 문제와 완료 기준

12/08 FE가 자세 경고 소리의 크기(0~100, 기본 60)를 사용자가 정하게 했다. 지금은 브라우저 `localStorage`에만 있어서
다른 PC나 웹·설치 앱(저장소가 따로)에서는 다시 60으로 시작한다. 소리 켜기·끄기는 이미 계정에 있다
(`user_account.sound_alert_enabled` ↔ W1·W2 `preferences.alerts_on`). 크기도 같은 길로 둔다.

- 완료 기준(서버): 운영 DB가 V3.2(migration 023)이고, W1(설정 조회)이 `preferences.alert_sound_volume`을 돌려주며,
  W2(설정 저장)가 이 칸을 선택으로 받는다. MySQL 통합 시험 세 가지(저장 뒤 같은 값, 칸을 빼면 그대로, 범위 밖이면 400)가 통과한다.
- 완료 기준(전체): FE 배포 뒤 다른 기기·웹과 설치 앱에서 같은 크기로 시작한다(FE 확인).

## 범위와 제외

- 바꿈: DB(`user_account` 칸 하나, 명세서 V3.2, `schema_V3_2.sql`, migration 023, ERD), io-api(`workspace`·`account`·`system`),
  W1·W2 명세와 계정 계약, 시험 DB·Compose가 읽는 스키마 파일 경로.
- 그대로: 측정 세션(`monitor_session`에 복사하지 않음 — 기록·판정과 상관없는 화면 설정), 처리 서비스 판정, Kafka, 앱 → 서버 실시간 메시지.
- 제외: 소리 종류 고르기와 내 소리 올리기(12/08 FE 결정, 기본 소리 하나만). FE 코드(서버 준비 뒤 FE가 한다).

## 작업 단계

표시: **[직접]** 김유진이 직접 한다(저장소 밖이거나 커밋·운영 작업). 나머지는 이 브랜치에서 Claude와 같이 한다.

1. [ ] 준비
   - [x] 운영 DB 판 확인: V3.1(022까지 적용, 12/08) → 023을 바로 이어 적용한다
   - [ ] **[직접]** FE에 답장(아래 결정 1~4). 초안 12/08 작성
   - [ ] FE 브랜치(요구 16) develop 병합 확인 → 관련 링크를 요청서에서 제안서로 바꾼다
2. [ ] DB (V3.1 → V3.2)
   - [ ] **[직접]** DB 명세서 V3.2(저장소 밖): `user_account.alert_sound_volume TINYINT UNSIGNED NOT NULL DEFAULT 60`,
     `CHECK (alert_sound_volume BETWEEN 0 AND 100)`, 설명 「알림 소리 크기 0~100, 0은 음소거. `sound_alert_enabled`와 따로, 세션에 복사하지 않음」
   - [x] `schema_V3_2.sql`을 명세서에서 생성(SQL 직접 수정 금지, `schema_V3_1.sql`은 남김)
     — 12/08 명세서 확정 전에 사용자 요청으로 V3.1에서 먼저 만듦(머리말에 「명세서 반영 전」). 명세서 V3.2를 고친 뒤 다시 맞춘다
   - [x] `migrations/023_add_alert_sound_volume.sql`: 칼럼·CHECK 추가(기존 행은 60). 머리말에 적용 전·후 확인 SQL,
     되돌리기(먼저 API를 V3.1용으로 → CHECK·칼럼 삭제), 「023만 먼저 적용해도 V3.1용 API는 문제없음」
   - [x] 스키마 파일 경로 V3_1 → V3_2: `DisposableDatabase.java`, `infra/mysql/initdb/10-posegood-schema.sh`, `tools/test_mysql.py`,
     안내 문구(`SchemaVerifier`, 처리 서비스 `ServiceSchemaVerifier`). `db-ci.yml`은 최신 `schema_V*.sql`을 스스로 고르므로 그대로
   - [x] `database/README.md`: 운영 판 표기(지금 「V2.8, 2026-11-24부터」) → V3.1로 바로잡고 V3.2 적용 절·버전 표·번호 설명·생성 출처·`user_account` 설명
   - [x] ERD drawio V3_2 — `posture_erd_V3_1.drawio`를 `posture_erd_V3_2.drawio`로 옮기고(git mv) 논리 ERD `user_account`에 한 줄
   - [x] **[직접]** PNG 2장 V3_2로 다시 내보내고 V3_1 PNG 지우기(12/08)
   - [x] `database/tests/integrity_check.py`: 기본값 60, 101·-1 거절
3. [ ] BE (io-api)
   - [x] `RecordValidator.preferences`: 선택 칸 `alert_sound_volume`, 있으면 정수이고 0~100(결정 2) + `RecordValidatorTest`
   - [x] `AccountRepository`·`Account`: 칼럼 읽기, `updateSettings`는 값이 없으면 바꾸지 않음(`COALESCE(?, alert_sound_volume)`)
   - [x] `WorkspaceService`: W1 응답에 넣기, W2에서 있으면 읽기
   - [x] `SchemaVerifier` 확인 목록에 `user_account.alert_sound_volume`(→ 023이 API보다 먼저)
   - [x] `MySqlIntegrationTest`: 새 계정 60 → 30 저장 뒤 30 / 칸을 빼고 저장하면 30 그대로 / 101이면 400 `INVALID_CONTRACT`·DB 값 그대로
4. [x] 문서·계약
   - [x] `docs/design/api-spec.md` W1 예시, W2 요청 표(`int`·선택·0~100·빠지면 그대로)·예시, 변경 이력
   - [x] `contracts/accounts.md`, `backend/README.md`, 선택: `tools/platform/io_api_smoke.py`에 W1 칸 확인
5. [ ] 검증·PR
   - [ ] BE 단위 시험·Checkstyle, MySQL 통합 시험, DB 재현 검증(V3.1 + 023 = V3.2), `integrity_check.py` → 아래 검증 결과에 적기
   - [ ] DB·BE·문서를 한 PR로(결정 4). **[직접]** 커밋·push(메시지 초안은 Claude)
6. [ ] 운영 적용
   - [ ] **[직접]** 운영 DB(V3.1) 백업 → 023 적용 → 확인 SQL(모든 행 60, CHECK 있음)
   - [ ] **[직접]** API 배포 → W1에 `alert_sound_volume: 60`, 지금 앱으로 판정 기준 저장(W2)이 되는지 확인
   - [ ] **[직접]** FE에 「서버 준비됨」 알림 → FE 배포 → 다른 기기에서 같은 크기 확인(FE)
7. [ ] 마무리: 이 계획을 `completed/`로, `docs/index.md` 한 줄 갱신

## 결정과 진행 기록

| 항목 | 결정 |
| --- | --- |
| 1. 오류 코드 | 형식이 틀리면 400 `INVALID_CONTRACT`(W2가 지금 쓰는 `ApiError.badRequest`). FE 요청서의 `VALIDATION_FAILED`는 쓰지 않는다 |
| 2. 값 | 0~100 정수만. JSON 정수가 아니면(`60.0`, `60.5`, `"60"`, `null`) 400. 0은 음소거이고, 켜기·끄기(`alerts_on`)와 따로라 화면 알림은 그대로 나온다 |
| 3. W2 선택 칸 | W2는 지금처럼 `profile`·`rules`·`preferences` 전체와 `alerts_on`이 필수다. `alert_sound_volume`만 선택이며, 빠지면 저장된 값을 그대로 둔다(W2의 첫 선택 칸). 크기만 바꿀 때도 앱은 W1을 읽고 크기만 바꿔 보낸다 |
| 4. 배포 단위 | W1 출력과 W2 입력은 한 PR·한 배포. 지금 앱 `serverWorkspace.ts`의 `saveWorkspaceRules`가 W1의 `preferences`를 W2로 그대로 돌려보내므로, W1에만 칸이 생기면 판정 기준 저장이 400이 된다 |
| 5. 배포 순서 | 023 → API → FE. 새 API는 시작할 때 칼럼을 확인해 없으면 뜨지 않는다. V3.1용 API는 023 뒤에도 그대로 동작한다(칼럼에 기본값). 옛 서버에서는 W1에 칸이 없어 FE가 이 기기 값만 쓰고 W2로 보내지 않는다 |
| 6. DB 판 | 칼럼·CHECK만 더하는 변경이라 V3.2, migration 023(V2.9·020과 같은 방식) |
| 7. 세션 | `monitor_session`에 복사하지 않는다. 처리 서비스·Kafka는 바꾸지 않는다 |

## 검증 결과와 남은 한계

- 12/08 BE(3단계): `.\backend\gradlew.bat -p backend :api:test :api:checkstyleMain :api:checkstyleTest` 통과.
  api 시험 225개 중 실패 0, 건너뜀 34(MySQL 통합 — `-Pmysql-integration`으로 따로). 새 `RecordValidatorTest.alertSoundVolumeIsAnOptionalWholeNumber`
  (0·60·100·칸 없음 통과, -1·101·`60.0`·`60.5`·`"60"`·`null`·2^32+60·`alerts_on` 없음·모르는 칸 거절)가 돌았다.
  Checkstyle은 Windows 줄바꿈(CRLF) 경고 말고는 새 경고 없음(남은 경고는 손대지 않은 기존 줄).
- `MySqlIntegrationTest.alertSoundVolumeIsSavedOnTheAccount`는 써 두었지만 아직 못 돌렸다. 새 `SchemaVerifier`가 칼럼을 요구해
  `schema_V3_1.sql`로 만든 시험 DB에서는 API가 뜨지 않으므로, 2단계(`schema_V3_2.sql`·시험 DB 경로) 뒤에 돌린다.
- `SchemaVerifier` 안내 문구는 이미 023·`schema_V3_2.sql`을 가리킨다(같은 PR에서 파일이 생김).
- 12/08 문서(4단계): `api-spec.md` W1·W2 예시·W2 요청 표·변경 이력, `contracts/accounts.md`, `backend/README.md`.
  `io_api_smoke.py` W1 점검이 `alert_sound_volume`(0~100 정수)도 본다 — **이 API 배포 전 서버에 돌리면 W1이 실패로 나온다**(배포 확인용).
  `.venv` `unittest tests.test_smoke_fixed_account` 10개 통과, 새 확인 함수는 0·60·100 통과, 칸 없음·`true`·`60.0`·101 거절을 직접 확인.
- 12/08 DB(2단계 일부): `schema_V3_2.sql`(V3.1 + `alert_sound_volume`·`ck_user_account_alert_sound_volume`, 명세서 반영 전)과
  migration 023. 로컬 Windows MySQL 8.0.31에서 DB CI와 같은 스냅샷 비교(임시 DB 이름으로 만든 뒤 지움):
  `schema_V3_2.sql` + 시드 → 표·컬럼·PK·UK·FK·CHECK 17·107·17·10·15·44(스키마 끝줄과 같음)·`threshold_policy` 1행.
  `schema_V2_7.sql` + 시드 + 018~023, `schema_V3_1.sql` + 시드 + 023과 구조·설명·마스터 데이터 374줄이 모두 같음.
  V3.1 DB에 계정 행 하나를 넣고 023 적용 → 그 행 60, 0·100 저장 가능, 101은 CHECK(3819), -1은 UNSIGNED 범위(1264)로 거절.
  (README·`integrity_check.py`는 아래 12/08 항목)
- 12/08 경로 V3_1 → V3_2(`DisposableDatabase.java`, `initdb/10-posegood-schema.sh`, `tools/test_mysql.py`, `backend/README.md`,
  처리 서비스 `ServiceSchemaVerifier` 다시 만들기 안내 문구와 그 시험) 뒤
  `backend\gradlew.bat -p backend build -Pmysql-integration --rerun-tasks`(로컬 MySQL 8.0.31): **통과.** api 225개(건너뜀 0,
  `MySqlIntegrationTest` 17개 — 새 `alertSoundVolumeIsSavedOnTheAccount` 포함), processing 80개, 실패 0. Checkstyle 새 경고 없음.
- 12/08 `integrity_check.py`에 알림 소리 크기 7개(기본값 60, 0·100 저장, 101·-1·NULL 거부, 거부 뒤 값 유지)를 더함.
  로컬 MySQL에서 V3.2 새 DB와 `schema_V2_7.sql` + 018~023 DB 모두 **188 / 188 PASS**(V3.1 181개 + 7).
  `database/README.md`: 1장 V3.2 적용 절(023, 적용 후 확인), 운영 판 표기를 V3.1(2026-12-08 확인)로 바로잡음, 2장 스키마 파일·대응 명세서·
  번호·생성 출처, 3장 폴더, 5장 칼럼·CHECK 수와 「V3.2에서 더한 것」, 7장 다음 번호 024, 8장 로컬 확인·DB CI·무결성 검사, 11장 백엔드 확인.
- 12/08 ERD: `posture_erd_V3_2.drawio`(V3.1에서 이름 바꿈). 논리 ERD `user_account`(n9)에 `sound_alert_enabled` 다음 줄 `alert_sound_volume`(정수)을
  더하고 높이 195 → 213(칼럼 10개 표 `daily_stat`과 같은 높이), 그래서 FK-30(`password_reset_token`) 선이 수평이 되도록 `exitY` 0.6436 → 0.5892.
  다른 FK 선은 비율 위치라 몇 px만 내려간다. 페이지 이름 V3.1 → V3.2(개념 ERD는 속성을 그리지 않음). 확인: XML 읽기. draw.io가 이 PC에 없어
  그림으로는 못 봄 — 유진이 PNG 2장을 V3.2로 다시 내보냈다(V3.1 PNG 삭제).
- 처리 서비스 `ServiceSchemaVerifier`의 판 표시(`SPEC_VERSION`)는 V3.1 그대로다. 처리 서비스는 이 칼럼을 쓰지 않아 V3.2 DB에서도
  V3.1로 보고한다(동작 영향 없음). 판 표시까지 올릴지는 따로 정한다.
  → 12/08 운영 023 적용 뒤 DevOps 공유(D-131~133: `/store/service-db`·통합 테스트 6단계가 「V3.1」)로 올림
  (`fix/repo-service-db-version-display`): 목표 판 V3.2(표시 `user_account.alert_sound_volume`), V3.1은 「023 적용」,
  V3.0은 「022·023 적용」 경고와 함께 통과, 그 전 판의 migration 안내에 023을 더함. 필수 칼럼에는 넣지 않음(처리 서비스는 안 씀).
  통합 테스트 문구·아키텍처 v5.6 문서·DB README 11장도 V3.2로.

- 남은 한계: 두 기기에서 거의 동시에 저장하면 나중 저장이 이긴다(W2가 전체를 덮어쓰는 지금 `alerts_on`·판정 기준과 같다).
