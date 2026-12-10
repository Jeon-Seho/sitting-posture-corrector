# database — 자세교정 서비스 DB

MySQL 서비스 스키마의 실행 파일(스키마·시드·마이그레이션)과 ERD를 둔다. DB 명세서, 버전별 「DB-V2.x-변경사항」, 설계 문서(DB-01~04)는 저장소 밖 팀 공유 위치에 있다. 자료별 식별 정보와 문의 대상은 [외부 문서 참조](#외부-문서-참조)를 확인한다.

---

## 1. 적용 순서

빈 MySQL(8.0.16 이상)에 아래 순서대로 적용한다. **순서를 바꾸면 실패한다.**

| 순서 | 파일 | 하는 일 | 앞 단계가 필요한 이유 |
|---|---|---|---|
| 1 | `schema/schema_V3_2.sql` | 데이터베이스 `posture_service`와 테이블 17개 생성 | — |
| 2 | `seed/seed_04_threshold_policy.sql` | 기본 판정 정책 1건 | 테이블이 있어야 한다 |

```bash
# 1) 스키마 (데이터베이스 생성 포함)
mysql -u <계정> -p < database/schema/schema_V3_2.sql

# 2) 시드 — 번호순
for f in database/seed/seed_0*.sql; do mysql -u <계정> -p < "$f"; done
```

새 DB에는 `migrations/`를 적용하지 않는다 (7장).

**적용 후 확인** — 테이블 17개, `threshold_policy` 1행이면 정상이다.

**API와 DB 버전 (2026-12-08, [계획 0110](../docs/plans/active/0110-alert-sound-volume.md))** — V3.2는 `user_account`에 알림 소리 크기(`alert_sound_volume`, 0~100, 기본 60)와 CHECK 1개를 더한다. V3.2용 API(계획 0110)는 이 칼럼을 읽고 쓰므로(W1·W2 `preferences.alert_sound_volume`) V3.1 DB에서는 **시작하지 않는다**. 그 전 API(V3.1용)는 이 칼럼을 쓰지도 확인하지도 않아 V3.2 DB에서도 그대로 동작한다(INSERT에 칼럼이 없어도 기본값 60). 그래서 운영은 **023 적용 → V3.2용 API 배포** 순서로 같은 점검 시간에 한다. 처리 서비스·Spark는 이 칼럼을 쓰지 않아 바꾸지 않았다. Compose·통합 시험은 이 변경부터 `schema_V3_2.sql`을 읽는다.

**V3.1로 만든 DB (2026-12-02 ~ 12-08 운영 DB, 12/08 023 적용으로 운영은 V3.2)** — 지우지 않고 migration 023을 적용하면 V3.2와 같아진다(V3.0 DB는 022 → 023, V2.9 DB는 021 → 022 → 023). 023은 `user_account`의 `sound_alert_enabled` 바로 뒤에 `alert_sound_volume`(`TINYINT UNSIGNED NOT NULL DEFAULT 60`)과 `ck_user_account_alert_sound_volume`(0~100)을 더한다. 기존 행은 모두 60이 되고 다른 칼럼·테이블은 그대로다. CHECK를 더할 때 MySQL이 표를 복사하므로(INSTANT 불가) 적용 전에 백업한다. 적용 전·후 확인 SQL과 되돌리기는 파일 머리말에 있다.

```bash
mysql -u <계정> -p posture_service < database/migrations/023_add_alert_sound_volume.sql
```

**적용 후 확인 (V3.1 → V3.2)** — 테이블 17개, `user_account` 칼럼 10개(`sound_alert_enabled` 바로 뒤에 `alert_sound_volume` tinyint unsigned NOT NULL·기본값 60), `ck_user_account`로 시작하는 CHECK 3개(`_account_status`·`_age`·`_alert_sound_volume`), `SELECT COUNT(*) FROM user_account WHERE alert_sound_volume <> 60`이 0이면 정상이다.

**API와 DB 버전 (2026-12-02, [계획 0107](../docs/plans/active/0107-baseline-memory-only.md)·[계획 0062](../docs/plans/active/0062-remove-unused-apis.md) 4단계)** — V3.1은 쓰는 곳이 없어진 기준 자세 테이블(`baseline_posture`)과 세션의 기준 칸(`monitor_session.baseline_posture_id`)을 지운다. 기준 좌표는 V3.0부터 측정 동안 API 메모리에만 있고, 기준 자세 등록·조회 API(B1·B2)는 2026-12-02에 지웠다. V3.1용 API·처리 서비스·Spark J3(022와 같은 PR)는 V3.0 DB와 V3.1 DB 모두에서 동작한다. 그 전 API(V3.0용)는 시작할 때 `baseline_posture`를 확인하고, 그 전 J3는 이 테이블의 행을 지우는 단계가 있어 022 뒤에는 동작하지 않는다. 그래서 운영은 **V3.1용 API·처리 서비스·J3 배포 → 022 적용** 순서로 한다. Compose·통합 시험은 이 변경부터 `schema_V3_1.sql`을 읽는다(FE 동의 시험 `consents.test.ts`는 동의 종류가 같아 `schema_V3_0.sql`을 그대로 읽는다).

**V3.0으로 만든 DB** — 지우지 않고 migration 022를 적용하면 V3.1과 같아진다(V2.9 DB는 021 → 022, V2.8 DB는 020 → 021 → 022). 022는 `monitor_session.baseline_posture_id` 칼럼과 `baseline_posture` 테이블(UK-15·UK-16·FK-04·CHECK 19개 포함)을 지운다. 다른 테이블의 행은 그대로다. 지운 기준 자세 행은 되살릴 수 없다 — 필요하면 적용 전에 백업한다(앱·API는 이 행을 읽지 않는다). 백업 명령과 구조 되돌리기는 파일 머리말에 있다.

```bash
mysql -u <계정> -p posture_service < database/migrations/022_drop_baseline_posture.sql
```

**적용 후 확인 (V3.0 → V3.1)** — 테이블 17개, `baseline_posture` 테이블과 `monitor_session.baseline_posture_id` 칼럼이 없으면 정상이다.

**API와 DB 버전 (2026-12-01, [계획 0107](../docs/plans/active/0107-baseline-memory-only.md))** — V3.0은 기준 자세를 DB 대신 측정 동안 API 메모리에 두기 위해 세션의 기준 자세 참조(FK-27)를 끊는다. V2.9용 API는 V3.0 DB에서도 그대로 동작한다(세션에 기준 ID를 넣고, 시작할 때 칼럼이 있는지만 본다). V3.0용 API(계획 0107 BE)는 `monitor_session.baseline_posture_id`에 NULL을 넣으므로 이 칼럼이 NOT NULL이면 시작하지 않는다. 그래서 운영은 **021 적용 → V3.0용 API·FE 배포** 순서로 한다. Compose·통합 시험·FE 동의 시험은 계획 0107 BE부터 `schema_V3_0.sql`을 읽는다(그 전까지는 `schema_V2_9.sql`).

**V2.9로 만든 DB** — 지우지 않고 migration 021을 적용하면 V3.0과 같아진다(V2.8 DB는 020 → 021). 021은 `monitor_session`의 FK-27과 그 자동 인덱스를 지우고 `baseline_posture_id`를 NULL 허용으로 바꾼다(설명 2개도 바꿈). 칼럼·기존 행·`baseline_posture` 테이블은 그대로다. 새 API가 NULL 행을 넣기 시작하면 되돌릴 수 없다 — 되돌리기 조건과 SQL은 파일 머리말에 있다.

```bash
mysql -u <계정> -p posture_service < database/migrations/021_drop_session_baseline_reference.sql
```

**적용 후 확인 (V2.9 → V3.0)** — 테이블 18개(022 뒤 17개), `fk_monitor_session_baseline_posture` 이름의 FK·인덱스가 모두 없음, `monitor_session.baseline_posture_id`가 NULL 허용(`IS_NULLABLE = YES`)이면 정상이다. 기존 세션의 `baseline_posture_id` 값은 그대로 남는다.

**API와 DB 버전 (2026-11-29, 계획 0101 `docs/plans/active/0101-password-reset-short-code.md`, PR #149)** — 계획 0101 BE(`feature/backend-password-reset-code`)부터 API는 V2.9용이라 두 칼럼(`code_hash`·`attempt_count`)이 없으면 **시작하지 않는다**. Compose·통합 시험·FE 동의 시험도 `schema_V2_9.sql`을 읽는다(11장). 그 전 API(V2.8용)는 새 칼럼을 쓰지도 확인하지도 않아 V2.9 DB에서도 그대로 동작하므로, 운영은 020을 먼저 적용하고 같은 점검 시간에 V2.9용 API를 배포한다.

**V2.8로 만든 DB (2026-11-24부터 V3.1 전까지 운영 DB)** — 지우지 않고 migration 020을 적용하면 V2.9와 같아진다. 020은 `password_reset_token`에 비밀번호 재설정 6자리 코드의 해시(`code_hash`, NULL 허용)와 틀린 횟수(`attempt_count`, 기본 0) 칼럼과 CHECK 1개를 더한다. 기존 칼럼·행과 다른 테이블은 그대로이고, 기존 행은 `code_hash` NULL로 남아 링크로만 쓰인다. 020만 먼저 적용해도 V2.8용 API는 문제없으므로 **020 적용 → V2.9용 API 배포** 순서로 하고, 둘은 같은 점검 시간에 한다. 적용 전·후 확인 SQL과 되돌리기(먼저 API를 V2.8용으로)는 파일 머리말에 있다.

```bash
mysql -u <계정> -p posture_service < database/migrations/020_add_password_reset_code.sql
```

**적용 후 확인 (V2.8 → V2.9)** — 테이블 18개, `password_reset_token` 칼럼 8개(`token_hash` 바로 뒤에 `code_hash` char(64) NULL 허용·기본값 NULL, `attempt_count` tinyint unsigned NOT NULL·기본값 0), `ck_password_reset_token`으로 시작하는 CHECK 3개(`_hash`·`_expires`·`_code_hash`)면 정상이다.

**API와 DB 버전 (2026-11-17, [계획 0096](../docs/plans/active/0096-account-email-link-and-verification.md))** — PR #144(계획 0096 BE 1·2단계)부터 API는 V2.8용이다. 비밀번호를 `local_credential`에서 읽고 쓰고, 가입 이메일 인증 대기를 `email_verification_token`에 두므로 V2.7 DB에서는 **시작하지 않는다**. Compose·통합 시험·FE 동의 시험도 `schema_V2_8.sql`을 읽는다(11장). 그 전의 API(V2.7용)는 `user_account.password_hash`를 쓰므로 V2.8 DB에서 시작은 하지만(시작 검사가 이 칼럼을 보지 않음) 로그인·가입·비밀번호 변경이 SQL 오류로 실패한다. 그래서 운영은 DB와 API를 함께 바꾼다(아래).

**V2.7로 만든 DB (2026-11-24 전 운영 DB)** — 지우지 않고 migration 018 → 019를 적용하면 V2.8과 같아진다(이어서 020을 적용하면 V2.9). 018은 `user_account.password_hash`를 새 표 `local_credential`로 옮기고 칼럼을 지운다. BCrypt 형식(`$2`로 시작)만 옮기고, Discord로 가입한 계정의 고정값 `'!no-password'`는 행을 만들지 않는다(행이 없으면 비밀번호 없는 계정). 019는 가입 이메일 인증(6자리 코드)의 대기 상태를 두는 `email_verification_token`을 더한다. 다른 테이블·행은 그대로이고, 비밀번호 값도 그대로 옮겨져 사용자는 다시 로그인하지 않아도 된다.

**018을 적용하면 지금 API(V2.7용)는 로그인·가입·비밀번호 변경이 깨진다**(위 「API와 DB 버전」). 그래서 018 → 019 → V2.8용 새 API 배포를 같은 점검 시간에 한다([계획 0096](../docs/plans/active/0096-account-email-link-and-verification.md) 「영향」). 이메일 인증은 019를 적용한 뒤에 켠다. 적용 전·후 확인 SQL과 되돌리기는 파일 머리말에 있다. 운영 Workbench는 안전 업데이트 모드라 머리말의 UPDATE에는 PK 조건을 넣어 두었다.

```bash
mysql -u <계정> -p posture_service < database/migrations/018_move_password_hash_to_local_credential.sql
mysql -u <계정> -p posture_service < database/migrations/019_create_email_verification_token.sql
```

**적용 후 확인 (V2.7 → V2.8)** — 테이블 18개, `user_account`에 `password_hash` 칼럼 없음, `local_credential` 행 수가 적용 전 `SELECT COUNT(*) FROM user_account WHERE password_hash LIKE '$2%'`와 같음, `email_verification_token` 컬럼 9개면 정상이다.

**링크 방식 019를 적용한 개발 DB (2026-11-23 이전)** — 019를 운영 적용 전에 코드 방식으로 고쳤다(칼럼 6개 → 9개, [계획 0096](../docs/plans/active/0096-account-email-link-and-verification.md)). 옛 019를 적용한 로컬·시험 DB는 `DROP TABLE email_verification_token;` 뒤 새 019를 다시 적용한다(다른 표는 그대로). V2.8용 API는 새 칼럼이 없으면 시작하지 않는다(11장).

**V2.6 이하로 만든 DB** — migration으로 올리지 않는다. 운영 DB가 V2.6이어서 2026-11-14에 V2.2~V2.5 스키마와 migration 011~016을, V2.7이 되어 2026-11-17에 `schema_V2_6.sql`과 017을 지웠다(2장). 지금 API도 V2.6 미만 DB에서는 시작하지 않는다(11장). 필요한 데이터를 먼저 백업하고, `posture_service` 데이터베이스를 지운 뒤 1번부터 다시 만든다. 데이터를 꼭 옮겨야 하면 지운 migration을 git 이력에서 꺼내 번호순으로 적용한 뒤 018·019·020을 적용한다(`git log --diff-filter=D -- database/migrations`로 지운 커밋을 찾고 `git show <커밋>^:database/migrations/<파일>`). V2.1·V2.0·V1.x는 V2.2에서 기준 자세 PK와 세션의 기준 자세 참조가 바뀌어 그 방법으로도 옮길 수 없다.

```bash
mysql -u <계정> -p -e "DROP DATABASE IF EXISTS posture_service"
# 이어서 위 1) 2) 실행
```

**다시 처음부터 적용할 때** — `posture_service` 데이터베이스를 지운 뒤 1번부터 다시 한다. 스키마 파일은 이미 있는 테이블 위에 다시 적용하면 실패한다(의도된 동작).

접속 정보는 `.env`로만 관리하고 커밋하지 않는다.

---

## 2. 버전과 환경

| 항목 | 내용 |
|---|---|
| 스키마 파일 | `schema/schema_V3_2.sql` (현재, 새 DB용, 계획 0110). 운영 DB도 V3.2다(2026-12-08 023 적용). `schema/schema_V3_1.sql`은 직전 판이고 12/08 023 적용 전까지 운영 DB 버전이었다. `schema/schema_V3_0.sql`은 그 앞 판이고 FE 동의 시험이 읽는다(1장). `schema/schema_V2_9.sql`은 V3.0용 API 전까지 Compose·통합 시험·FE 동의 시험이 읽는다(1장). `schema/schema_V2_8.sql`은 2026-11-24 ~ V3.1 전 운영 DB 버전이었다. `schema/schema_V2_7.sql`은 `migrations/`(018~)의 출발점(DB CI 기준 스키마)으로 둔다 |
| 대응 명세서 | DB 명세서 V3.2 (2026-12-08, 명세서 반영 전) — V3.1 + T-25 `user_account.alert_sound_volume`(알림 소리 크기 0~100, 기본 60)·CHECK 1개 ([계획 0110](../docs/plans/active/0110-alert-sound-volume.md), FE 요구 16). V3.1(2026-12-02)은 V3.0 + T-30 `baseline_posture`·T-33 `monitor_session.baseline_posture_id` 삭제 (계획 0107 마무리, 기준 자세 등록·조회 API B1·B2 삭제 뒤 — [계획 0062](../docs/plans/active/0062-remove-unused-apis.md) 4단계). V3.0(2026-12-01)은 V2.9 + T-33 `monitor_session`의 FK-27 삭제·`baseline_posture_id` NULL 허용 ([계획 0107](../docs/plans/active/0107-baseline-memory-only.md)). V2.9(2026-11-29)는 V2.8 + T-53 `password_reset_token`에 비밀번호 재설정 6자리 코드 해시 `code_hash`·틀린 횟수 `attempt_count` (계획 0101). V2.8(2026-11-17)은 V2.7 + 비밀번호 로그인 수단 T-54 `local_credential`(`user_account.password_hash`를 옮김), 이메일 인증 토큰 T-55 `email_verification_token` ([계획 0096](../docs/plans/active/0096-account-email-link-and-verification.md)). V2.7(2026-11-11)은 V2.6 + 소셜 로그인 연결 T-52 `social_identity`, 비밀번호 재설정 토큰 T-53 `password_reset_token` ([계획 0088](../docs/plans/active/0088-discord-login-and-password-reset.md)). V2.6은 V2.5 + 로그인 유지 토큰 T-51 `refresh_token` ([ADR 0031](../docs/decisions/0031-jwt-access-refresh-login.md)). V2.5는 V2.4 + 기준 자세 등록 시각을 서버 시각으로, 재전송은 등록 식별자로 구분 ([ADR 0028](../docs/decisions/0028-server-time-for-baseline-registration.md), 「DB-V2.5-변경사항」). V2.4는 V2.3 + 아키텍처 v5.2 결정 반영: `feature_archive.row_count` 삭제, 설명 갱신 (「DB-V2.4-변경사항」). V2.3은 V2.2 + 붕괴까지 걸린 시간 최소·최대, 사용자 동의 (「DB-V2.3-변경사항」). V2.2는 V2.1 + 컬럼 정리·기준 자세 이력 보존 (「DB-V2.2-변경사항」). V2.1은 V2.0 초안 + 추가 수정 (「V2.0 추가 수정사항 정리」 V1.1). CR-04 승인자·회의록 기재 전, 문서(REQ-01, DB-01~04) 반영 전 |
| 데이터베이스 이름 | `posture_service` (가칭, DB-03 D-33) |
| DBMS | MySQL 8.0.16 이상 (CHECK 제약 강제) |
| 문자셋 | `utf8mb4` / `utf8mb4_0900_ai_ci`. 세션 폴더 경로(`feature_archive.file_uri`)만 `utf8mb4_bin`(대소문자 구분) |
| 시간대 | `SPRING_SESSION`(V2.6부터 안 씀)을 뺀 모든 `DATETIME(3)`은 **KST(한국 표준시, +09:00)**로 저장한다. 일별 통계의 날짜 기준(`STAT_TIMEZONE`)도 `Asia/Seoul` (CR-04) |

**스키마 파일 번호** — 명세서 버전과 같아야 한다(작업규칙 1.7). V2.0·V2.1은 테이블을 지운 변경이라, V2.2는 기존 데이터를 옮길 수 없는 변경이라 migration 없이 DB를 새로 만든다(작업규칙 1.4). 이전 스키마 파일(V1.x, V2.0, V2.1)과 migration 001~010은 V2.2 스키마에 흡수하고 지웠다(git 이력에 남음). V2.3은 컬럼·테이블을 더하기만 한 변경이라 운영 중인 DB용 `migrations/` 011·012와 새 DB용 `schema_V2_3.sql`에 함께 반영했고, 두 방법의 결과가 같은지 확인한다(8장). 이후 변경도 같은 방식으로 한다. V2.4는 쓰는 곳이 없는 컬럼 1개(`row_count`)를 지우고 설명을 바꾼 변경이다. 지우는 값은 사라져도 되므로(「DB-V2.4-변경사항」 결정 4) DB를 새로 만들지 않고 migration 013·014로 올린다. V2.5는 컬럼·UK·CHECK를 더하고 UK-14를 바꾼 변경이라 기존 행을 그대로 두고 migration 015로 올린다. V2.6·V2.7은 테이블을 더하기만 한 변경이라 migration 016·017로 올린다. V2.8은 칼럼 하나(`password_hash`)를 새 표로 옮기고 표를 더한 변경이다. 값을 그대로 옮길 수 있으므로 DB를 새로 만들지 않고 migration 018·019로 올린다. V2.9는 기존 표에 칼럼·CHECK를 더하기만 한 변경이라 migration 020으로 올린다. V3.0은 FK 하나를 지우고 칼럼을 NULL 허용으로 바꿔 기존 행을 그대로 두므로 migration 021로 올린다. 세션 저장 방식이 바뀌는 변경이라(세션이 기준 자세를 가리키지 않음) 판을 V3.0으로 올렸다(FE 요청서와 같은 번호). V3.1은 쓰는 곳이 없어진 테이블 하나(`baseline_posture`)와 칼럼 하나를 지운 변경이다. 앱·API가 읽지 않아 값이 사라져도 되므로(V2.4 `row_count`와 같은 이유) DB를 새로 만들지 않고 migration 022로 올린다. V3.2는 기존 표에 칼럼·CHECK를 더하기만 한 변경이라(V2.9와 같은 경우) migration 023으로 올린다.

**지운 이전 버전 (2026-11-14, 2026-11-17)** — 2026-11-14에는 운영 DB가 V2.6이고([아키텍처 변경 안내 v5.4 절](../docs/design/architecture_v5.6_change_notes.md)), API는 V2.6 미만 DB에서 시작하지 않으며, Compose·통합 시험은 최신 스키마로 새 DB를 만들었다. 그래서 더 쓸 곳이 없는 `schema_V2_2.sql`~`schema_V2_5.sql`과 migration 011~016을 지웠다(git 이력에 남음). `schema_V2_3.sql`을 읽던 FE 시험 `consents.test.ts`는 `schema_V2_7.sql`을, 계획 0096 BE 1단계 브랜치부터는 `schema_V2_8.sql`을 읽는다(동의 종류 6개는 같다). 2026-11-17에는 운영 DB가 V2.7(017 적용)이 되었고 다음 migration(018)이 생겨, 같은 기준으로 기준 스키마를 V2.7로 바꾸고 `schema_V2_6.sql`과 017을 지웠다. 운영 DB에 018·019를 적용하고(2026-11-24) API·Compose·시험이 V2.8로 옮겨 가, 다음 migration(020)이 생긴 지금은 기준 스키마를 V2.8로 바꾸고 `schema_V2_7.sql`과 018·019를 지울 수 있다. 다만 계획 0101 범위 밖이라 이번에는 하지 않고, 따로 정해 별도 PR로 한다.

**스키마 파일은 명세서에서 생성했다.** SQL을 직접 고치지 말고, 명세서를 고친 뒤 다시 만든다. 직접 고치면 명세서와 스키마가 어긋난다. V2.4는 「DB-V2.4-변경사항」으로 V2.3에서, V2.5는 ADR 0028로 V2.4에서, `schema_V2_6.sql`은 ADR 0031로 V2.5에서, `schema_V2_7.sql`은 계획 0088 인계 문서로 V2.6에서, `schema_V2_8.sql`은 계획 0096으로 V2.7에서, `schema_V2_9.sql`은 계획 0101로 V2.8에서, `schema_V3_0.sql`은 계획 0107로 V2.9에서, `schema_V3_1.sql`은 계획 0107·0062로 V3.0에서, `schema_V3_2.sql`은 계획 0110으로 V3.1에서(2026-12-08, 명세서 V3.2 확정 전) 만들었다. 명세서 V2.4~V3.2를 고친 뒤 명세서에서 다시 생성해 맞춘다.

### 외부 문서 참조

| 자료 | 식별 정보 | 접근 안내·문의 대상 |
|---|---|---|
| DB 명세서·버전별 변경사항 | 위 "대응 명세서" 행의 판본·문서명 | 저장소 밖 팀 공유 자료. 공유 주소는 미기재이며 DB 담당에 문의 |
| DB-01~04·REQ-01·작업규칙 | 본문의 문서 ID와 절·규칙 번호. 개별 판본이 적히지 않은 인용은 원문 판본 미확인 | DB 담당에 해당 원문과 인용 절 확인. 요구사항 공유 위치는 [문서 이동 안내](../docs/removed-docs.md#3-feklaod-tech-이-pr-작성자가-만든-문서-9개) 참고 |
| DB-05 인덱스 시트 | 5장에 인용한 시트명. 개별 판본·갱신일 미기재 | 공유 주소 미기재. DB 담당에 원문 위치 문의 |

저장소 안에서 실행 구조는 [스키마 파일](schema/), [마이그레이션](migrations/), [ERD](erd/)로 확인한다. 외부 원문과 별개인 로컬 산출물이며, 외부 공유 주소를 확인한 항목은 위 표에 추가한다.

---

## 3. 폴더 구성

```
database/
├── README.md                          ← 이 문서
├── .gitignore                         ← 커밋 금지 대상 (4장)
├── schema/
│   ├── schema_V2_7.sql                ← 이전 버전. migrations의 출발점 (DB CI 기준 스키마)
│   ├── schema_V2_8.sql                ← 이전 버전
│   ├── schema_V2_9.sql                ← 이전 버전
│   ├── schema_V3_0.sql                ← 이전 버전. FE 동의 시험이 읽는다 (1장)
│   ├── schema_V3_1.sql                ← 직전 버전(12/08 023 적용 전까지 운영 DB)
│   └── schema_V3_2.sql                ← 현재. 새 DB는 이 파일로 만든다
├── seed/
│   └── seed_04_threshold_policy.sql   ← 기본 판정 정책 (6장)
├── migrations/                        ← V2.7 → V2.8 → V2.9 → V3.0 → V3.1 → V3.2. 다음 번호 024 (7장)
│   ├── 018_move_password_hash_to_local_credential.sql
│   ├── 019_create_email_verification_token.sql
│   ├── 020_add_password_reset_code.sql
│   ├── 021_drop_session_baseline_reference.sql
│   ├── 022_drop_baseline_posture.sql
│   └── 023_add_alert_sound_volume.sql
├── tests/
│   └── integrity_check.py             ← 무결성 검사 (8장)
└── erd/                               ← V3.2
    ├── posture_erd_V3_2.drawio        ← 원본 (개념·논리 2페이지)
    ├── posture_erd_V3_2-개념 ERD.png   ← draw.io에서 내보낸 그림
    └── posture_erd_V3_2-논리 ERD.png
```

---

## 4. 커밋 금지 규칙 (작업규칙 1.6)

이 프로젝트는 카메라 기반 개인정보를 다루므로 아래는 **저장소에 올리지 않는다.**

| 금지 대상 | 비고 |
|---|---|
| DB 접속 정보·계정·비밀번호 | `.env`, 접속 설정 파일. 예시는 `.env.example`로만 |
| 인증서·키 파일 | 지갑, 인증서, 토큰 |
| 사용자·피험자 데이터 덤프 | 시드는 **마스터 데이터만** 허용 |
| 키포인트 원본 파일 | Parquet/NPZ 등. DB에는 경로 메타만 |
| 영상·이미지 원본 | 계획서 개인정보 방침상 저장 자체가 금지 |
| 피험자 식별 가능 정보 | 익명 코드 외 일체 |

- `.gitignore`에 위 경로를 등록했다 (`database/.gitignore`).
- 시드 파일에 실사용자 계정이 들어가면 안 된다. 테스트 계정은 명시적으로 표기한다.
- 이미 커밋된 경우 파일 삭제로 끝내지 말고 이력에서 제거한 뒤 팀에 공지한다.

---

## 5. 스키마 범위

**17개 테이블, 107개 컬럼.** V2.0(16개)에서 V2.1 추가 수정으로 4개를 지웠고, V2.2에서 컬럼 13개를 지우고 2개를 더했다(12개 테이블, 92개 컬럼). V2.3에서 `daily_stat` 컬럼 2개를 더하고 `user_consent`(5개 컬럼)를 새로 설계해 넣었다(99개 컬럼). V2.4에서 `feature_archive.row_count`를 지웠고(98개), V2.5에서 `baseline_posture.client_registration_uuid`를 더했다(99개). V2.6에서 `refresh_token`(7개 컬럼)을 더했다(106개). V2.7에서 `social_identity`(5개)·`password_reset_token`(6개)을 더했다(117개). V2.8에서 `user_account.password_hash`를 `local_credential`(2개)로 옮기고 `email_verification_token`(9개)을 더했다(127개). V2.9에서 `password_reset_token`에 `code_hash`·`attempt_count`를 더했다(129개). V3.0에서는 FK-27을 지우고 `monitor_session.baseline_posture_id`를 NULL 허용으로 바꿨다(칼럼 수 그대로, FK 17 → 16). V3.1에서 `baseline_posture`(22개 컬럼)와 `monitor_session.baseline_posture_id`를 지웠다(106개 컬럼, PK 18 → 17, UK 12 → 10, FK 16 → 15, CHECK 62 → 43). V3.2에서 `user_account.alert_sound_volume`과 CHECK 1개를 더했다(107개 컬럼, CHECK 44). 키와 제약은 아래와 같다.

| 구분 | 수 | 비고 |
|---|---|---|
| PK | 17 | `correction_alert`는 (`monitor_session_id`, `event_seq`, `attempted_at`) |
| UK | 10 | UK-01·03·05·06·13·17·18·19·20·21. UK-13은 `SPRING_SESSION.SESSION_ID`. 기준 자세의 UK-15·UK-16(V2.5에서 UK-14를 대신함)은 V3.1에서 테이블과 함께 지웠다. UK-17은 `refresh_token.token_hash`(V2.6). UK-18은 `social_identity`(제공자, 제공자 사용자 ID), UK-19는 (계정, 제공자), UK-20은 `password_reset_token.token_hash`(V2.7). UK-21은 `email_verification_token.token_hash`(V2.8) |
| FK | 15 | 삭제 동작은 DB-04 1-1절. FK-27(세션 → 기준 자세, 사용자 일치 복합 FK)은 V3.0에서, FK-04(기준 자세 → 계정)는 V3.1에서 테이블과 함께 지웠다. FK-19는 동의 → 계정 (CASCADE), FK-28은 로그인 유지 토큰 → 계정 (CASCADE, V2.6), FK-29는 소셜 연결 → 계정, FK-30은 재설정 토큰 → 계정 (둘 다 CASCADE, V2.7), FK-31은 비밀번호 → 계정 (CASCADE, V2.8). `email_verification_token`은 가입 전 토큰이라 FK가 없다 |
| CHECK | 44 | 허용값, 범위, 행 간 규칙 (세션 종료, 이벤트 회복, 삭제 요청 등). V3.2에서 알림 소리 크기(0~100) 1개를 더했다. 관절 좌표 18개·등록 식별자 CHECK 19개는 V3.1에서 테이블과 함께 지웠다 |

**V3.2에서 더한 것** ([계획 0110](../docs/plans/active/0110-alert-sound-volume.md), FE 요구 16, migration 023)

| 대상 | 내용 |
|---|---|
| `user_account.alert_sound_volume` | 추가 (023). `TINYINT UNSIGNED NOT NULL DEFAULT 60`, `sound_alert_enabled` 바로 뒤. 자세 경고 소리 크기 0~100(0은 음소거), API W1·W2 `preferences.alert_sound_volume`. 지금까지 브라우저 `localStorage`에만 있어 다른 PC·웹·설치 앱에서 다시 60으로 시작했다. 기존 행은 60 |
| `ck_user_account_alert_sound_volume` | 추가 (023). `alert_sound_volume BETWEEN 0 AND 100`. 0 아래는 UNSIGNED가 막는다 |
| 그대로 둔 것 | `sound_alert_enabled`(켜기·끄기, 크기와 따로)와 다른 칼럼·테이블. `monitor_session`에는 복사하지 않는다(판정·기록과 상관없는 화면 설정) |

**V3.1에서 바꾼 것** ([계획 0107](../docs/plans/active/0107-baseline-memory-only.md) 마무리, [계획 0062](../docs/plans/active/0062-remove-unused-apis.md) 4단계, migration 022)

| 대상 | 내용 |
|---|---|
| `monitor_session.baseline_posture_id` | 삭제 (022). V3.0부터 NULL만 들어갔고 FK도 없었다 |
| T-30 `baseline_posture` | 삭제 (022, UK-15·UK-16·FK-04·CHECK 19개 포함). 앱이 측정마다 기준을 찍어 S1에 싣고(V3.0) 등록·조회 API B1·B2를 지워(2026-12-02) 쓰는 곳이 없다. 기존 행도 지워진다 |
| 그대로 둔 것 | 다른 테이블·행. 탈퇴 최종 삭제(J3)는 기준 자세 단계를 빼고, 022 전 V3.0 DB에 남은 행은 계정 삭제에 연쇄된다(FK-04 CASCADE) |

**V3.0에서 바꾼 것** ([계획 0107](../docs/plans/active/0107-baseline-memory-only.md), migration 021)

| 대상 | 내용 |
|---|---|
| FK-27 `fk_monitor_session_baseline_posture` | 삭제 (021). 앱이 측정할 때마다 기준을 새로 찍고(PR #163) S1에 좌표를 실어 보내며, API는 좌표를 측정 동안 메모리에만 둔다. 세션이 쓴 기준 자세를 지울 수 없던 제한도 없어진다 |
| 같은 이름의 자동 인덱스 (`baseline_posture_id`, `user_account_id`) | 삭제 (021). FK를 지워도 InnoDB가 만든 인덱스는 남아 새 DB와 달라지므로 따로 지운다 |
| `monitor_session.baseline_posture_id` | NULL 허용, 설명 변경 (021). V3.0용 API는 NULL을 넣는다. V2.9용 API는 계속 기준 ID를 넣을 수 있다(값은 이제 검사하지 않음). 새 API가 안정되면 022에서 칼럼을 지운다 |
| `monitor_session.user_account_id` 설명 | FK-27 문구 삭제 (021). 타입·NOT NULL·FK-07은 그대로 |
| 그대로 둔 것 | `baseline_posture` 테이블과 UK-15·UK-16·FK-04·CHECK. 기준 자세 등록 API(B1)가 남아 있는 동안 쓰일 수 있고, B1·B2를 지운 뒤 테이블을 따로 지운다(V3.1, 022). 기존 세션의 `baseline_posture_id` 값도 그대로 |

**V2.9에서 바꾼 것** (계획 0101 `docs/plans/active/0101-password-reset-short-code.md`, migration 020)

| 대상 | 내용 |
|---|---|
| `password_reset_token.code_hash` | 추가 (020). `CHAR(64) NULL`, `token_hash` 바로 뒤. 비밀번호 재설정 메일의 6자리 코드(대문자+숫자 31자 중 6자)를 「`token_hash`:코드」로 묶은 SHA-256(16진수 소문자 64자). 코드 원문은 메일에만 있다. 경우의 수가 약 8.9억이라 행마다 다른 `token_hash`를 섞는다(계산은 API). NULL은 V2.8 API가 만든 행(링크만)이다(2026-11-30 링크를 없앤 뒤로는 쓸 수 없는 행). 찾는 기준은 계정(이메일 → 계정 → 최신 행)이라 UNIQUE를 두지 않았다 |
| `password_reset_token.attempt_count` | 추가 (020). `TINYINT UNSIGNED NOT NULL DEFAULT 0`. 틀린 코드 횟수(칸 설명 「코드 확인 실패 횟수」와 같음). API는 틀렸을 때만 하나 올리고, 5번째로 틀리면 같은 문장에서 그 행의 `consumed_at`을 채워 무효로 만든다(2026-11-30부터, 맞은 확인은 세지 않음 — 처음 BE는 비교 전에 맞은 시도까지 셌다). 기본값이 있어 V2.8 API의 INSERT도 그대로 들어간다 |
| `ck_password_reset_token_code_hash` | 추가 (020). `code_hash IS NULL OR CHAR_LENGTH(code_hash) = 64` |
| 그대로 둔 것 | `password_reset_token`의 기존 칼럼·UK-20·FK-30·CHECK 2개와 표 설명, 다른 테이블. 한 행 = 메일 한 통 = 코드 1개이고 유효 시간은 기존 `expires_at`이다(API 설정, 2026-11-30부터 5분 — 처음 V2.9는 링크 1개 + 코드 1개, 30분). 기존 행 데이터는 옮기지 않는다 |
| 인덱스 | 넣지 않았다(7장 — 인덱스는 다른 파일). 사용자별 최신 행은 FK-30 자동 인덱스로 찾고, 행이 매일 정리되어 적다. DB-05에서 정한다 |

**V2.8에서 바꾼 것** ([계획 0096](../docs/plans/active/0096-account-email-link-and-verification.md), migration 018·019)

| 대상 | 내용 |
|---|---|
| T-54 `local_credential`, FK-31(→ `user_account`, CASCADE) | 추가 (018). 계정의 비밀번호 해시(BCrypt). PK가 FK라 계정 하나에 하나다. 행이 있으면 비밀번호가 있는 계정이고, 없으면 소셜 전용 계정이다 — V2.7의 고정값 `'!no-password'`를 대신한다 |
| `user_account.password_hash` | 삭제 (018). BCrypt 형식(`$2`로 시작) 값만 `local_credential`로 옮긴 뒤 지웠다. `'!no-password'` 행은 옮기지 않는다 |
| T-55 `email_verification_token`, UK-21, CHECK 3개 | 추가 (019). 이메일 가입 전 메일함 소유 확인용 6자리 코드의 대기 상태: 요청 번호의 SHA-256(`token_hash`, UK-21), 「요청 번호:코드」의 SHA-256(`code_hash`), 확인 시도 횟수(`attempt_count`), 확인 시각(`verified_at`), 사용 시각(`consumed_at`). 요청 번호 원문은 브라우저 쿠키에, 코드 원문은 메일에만 있다. 계정이 아직 없어 주인은 `login_email`이고 FK가 없다 — 계정 삭제에 연쇄되지 않고 API가 매일 지운다 |
| 그대로 둔 것 | `user_account`의 나머지 칼럼(`login_email` NOT NULL 포함)과 이름, `social_identity`·`password_reset_token`. 이메일 인증 도입 전에 가입한 계정은 따로 표시하지 않는다(`email_verified_at` 없음, 계획 0096 결정 4) |
| 인덱스 | `email_verification_token`의 (`login_email`, `issued_at`) 보조 인덱스는 넣지 않았다(7장 — 인덱스는 다른 파일). 행이 매일 정리되어 적다. DB-05에서 정한다 |

**V2.7에서 더한 것** ([계획 0088](../docs/plans/active/0088-discord-login-and-password-reset.md), [인계 문서](../docs/design/social-login-password-reset-handoff.md), migration 017 — 2026-11-17 지움, git 이력에 남음)

| 대상 | 내용 |
|---|---|
| T-52 `social_identity`, UK-18·UK-19, FK-29(→ `user_account`, CASCADE), CHECK 1개 | 추가. 계정과 소셜 제공자 사용자 ID(Discord id 등)의 연결. 이메일·이름·제공자 토큰은 저장하지 않는다. 제공자 사용자 하나는 계정 하나에만(UK-18), 계정 하나는 제공자마다 하나만(UK-19) 연결된다. 제공자 허용값은 `DISCORD`·`KAKAO`·`GOOGLE`·`GITHUB`이고 지금 동작은 Discord만 |
| T-53 `password_reset_token`, UK-20, FK-30(→ `user_account`, CASCADE), CHECK 2개 | 추가. 비밀번호 재설정 메일 링크(30분, 일회용) 토큰의 SHA-256과 사용 시각(`consumed_at`). 원문은 메일에만 있다 |
| 기존 테이블 | 바꾸지 않았다. 소셜로 가입한 계정은 `password_hash`에 고정값 `'!no-password'`를 넣는다(V2.8에서 `local_credential` 행 없음으로 바뀜) |
| 인계 문서 제안과 다른 점 | 제안 SQL의 보조 인덱스 `ix_password_reset_token_user_issued`(사용자, 발급 시각)는 넣지 않았다. 인덱스는 다른 파일에 두는 규칙(7장)에 따라, 사용자별 조회는 FK-30 자동 인덱스로 한다. 사용자별 행은 60초에 하나까지만 생기고 만료 행은 매일 지워져 적다. 필요하면 DB-05에서 따로 더한다 |

**V2.6에서 바꾼 것** ([ADR 0031](../docs/decisions/0031-jwt-access-refresh-login.md), migration 016)

| 대상 | 내용 |
|---|---|
| T-51 `refresh_token`, UK-17(토큰 해시), FK-28(→ `user_account`, CASCADE), CHECK 4개 | 추가. 로그인 유지 토큰(refresh, 14일)의 SHA-256과 교체·철회 시각. 원문은 앱의 HttpOnly 쿠키에만 있다. access 토큰(JWT, 30분)은 저장하지 않는다 |
| `SPRING_SESSION`, `SPRING_SESSION_ATTRIBUTES` | API가 더 쓰지 않는다. 테이블은 남겨 둔다(정리는 나중에) |
| `user_account.sound_alert_enabled` 기본값 | 거짓 → **참**(FE 화면 기본값 「알림 켜짐」에 맞춤). 새 계정만 해당, 기존 행은 그대로 (016의 `MODIFY`) |
| `baseline_posture.client_registration_uuid` 설명 | WebSocket 등록(서버 발급)을 지워 "등록은 B1뿐"으로. 값·제약은 그대로 (016의 `MODIFY`) |

**V2.5에서 바꾼 것** ([ADR 0028](../docs/decisions/0028-server-time-for-baseline-registration.md), migration 015)

| 대상 | 내용 |
|---|---|
| `baseline_posture.client_registration_uuid`, UK-16, CHECK `ck_baseline_posture_client_registration_uuid` | 추가. 앱이 등록마다 발급하는 UUID로 재전송 중복을 막는다(WebSocket 등록은 서버가 발급). 기존 행은 `UUID()`로 채운다 |
| UK-14 `ux_baseline_posture_registered` (사용자, 등록 시각) | 삭제. FK-04(사용자) 인덱스 역할은 UK-16이 이어받는다 |
| `baseline_posture.registered_at` 설명 | 서버가 등록을 받은 시각. 앱은 시각을 보내지 않는다 |

**V2.4에서 바꾼 것** (「DB-V2.4-변경사항」, migration 013·014)

| 대상 | 내용 |
|---|---|
| `feature_archive.row_count`, CHECK `ck_feature_archive_row_count` | 삭제 (013). 쓰는 코드·요구사항이 없다 |
| `feature_archive` 설명 | 세션 폴더 1행 기준으로 (013). 경로 `/data/users/{user_account_id}/{세션 시작일(KST)}/{client_session_uuid}/`, 폴더 하나에 파일 3개. Spark J1이 기록하고 J3가 지운다 |
| `user_account.account_status`·`sound_alert_enabled` 설명 | 탈퇴 철회 없음, 알림 켜기·끄기 원본 (014) |
| `monitor_session.good_sec`, `daily_stat` 시간 값 설명 | 0.1초 아래 버림을 세션(최소·최대는 표본)마다 하고 합계는 다시 버리지 않는다. `daily_stat`은 Spark J2만 쓴다 (014) |
| `deletion_request.request_status` 설명 | 입출구 서버는 `REQUESTED`만 넣고 상태는 J3만 바꾼다 (014). 구조(`request_scope`·`DONE`·`data_deleted_at`)는 그대로 — 다음 버전에서 정한다 |

**V2.3에서 더한 것** (「DB-V2.3-변경사항」, migration 011·012)

| 대상 | 내용 |
|---|---|
| `daily_stat.min_until_collapse_sec`·`max_until_collapse_sec` | 추가 (011). 바른 자세에서 붕괴까지 걸린 시간의 하루 최소·최대 (9장 「붕괴까지 걸린 시간」) |
| T-41 `user_consent`, FK-19 | 추가 (012). 보류였던 테이블을 FE 동의 제안서(2026-10-13)로 다시 설계했다. 동의 6종(이용약관·회원 정보·선택 정보·관절 좌표·측정 기록·만 14세 이상)을 항목별로, 동의할 때마다 1행. 학습용 동의는 두지 않는다. PK (`user_account_id`, `consent_type`, `agreed_at`) — 예전 대리키와 UK-08은 없앴다 |

**V2.2에서 바꾼 것** (「DB-V2.2-변경사항」)

| 대상 | 내용 |
|---|---|
| `threshold_policy.policy_name`·`created_by`·`notify_max_per_hour`, UK-12 | 삭제. 기본 정책은 백엔드 설정의 값 4개로 UK-03에서 찾는다. 시간당 알림 상한은 두지 않고 재알림 간격으로만 제한한다 |
| `baseline_posture` | 다시 촬영할 때마다 **새 행**을 넣는다. PK를 `baseline_posture_id`(대리키)로 바꾸고 `calibration_uuid`(UK-04)·`calibration_sec`·`sample_count`를 지웠다. 사용자별로 `baseline_posture_id`가 가장 큰 행이 현재 기준. 재전송 중복은 UK-14(사용자, 등록 시각)가 막는다(V2.5에서 UK-16(사용자, 등록 식별자)으로 바뀜) |
| `monitor_session.calibration_uuid` → `baseline_posture_id` | 값 복사 대신 FK-27로 기준 자세를 가리킨다. 세션이 쓴 기준 자세는 지울 수 없다 |
| `monitor_session.end_reason` | 삭제. 종료 방식(사용자 종료·연결 끊김·오류)은 구분하지 않는다 |
| `excluded_interval.exclusion_reason` | 유지. 우선순위를 자리 비움 → 일시정지 → 입력 누락 → 판정 불가로 바꿨다 (BR-52) |
| `collapse_event.end_reason` | 삭제. 종료 사유는 시각으로 판정한다 — `recovered_at` 있음: 회복 / 세션 `ended_at`과 같음: 세션 종료 / 그 밖: 제외 구간 중단 |
| `correction_alert.correction_alert_id`·`attempt_seq`·`delivered`·`suppress_reason`, UK-07 | 삭제. 알림이 꺼져도 알림 시점을 기록하고, 표시 여부는 세션의 `alert_enabled`로 판단한다. PK는 (`monitor_session_id`, `event_seq`, `attempted_at`) |
| `collapse_type` | 보류 테이블을 명세에서도 뺐다 |

**V2.1에서 지운 것 (V2.0 추가 수정)**

| 대상 | 이유 |
|---|---|
| T-31 `baseline_feature`, T-27 `feature_def`, FK-03·05·06 | 기준 자세에 특징값 대신 **관절 좌표 18개**(코·눈·귀·입 양끝·어깨의 x·y)를 저장한다. 특징값은 판정할 때 좌표에서 계산한다 |
| T-28 `safety_range` | 행이 없었다. 안전 범위 검사는 하지 않는다 (2026-10-10 결정) |
| `baseline_posture.deactivated_at`·`feature_version`·`normalization_scale`·`target_center_x`·`target_center_y`·`target_area_ratio`, UK-10·UK-11 | 정규화 상수와 대상 위치·크기는 좌표에서 계산한다 |
| `monitor_session.frame_width`·`frame_height` | 지정된 카메라 한 대를 같은 해상도(`CAPTURE_RESOLUTION`)로 쓴다 |
| T-50 `client_record`, FK-26 | 기록 화면 응답을 정규화 테이블(`monitor_session`·`collapse_event`·`correction_alert`·`threshold_policy`)로 만든다 |
| `user_account.auth_epoch` | 로그인 끊기는 그 사용자의 `SPRING_SESSION` 행을 지워서 한다. V2.6부터는 `refresh_token` 행 철회로 한다 (9장) |

**V2.0에서 지운 것 (CR-04)**

| 대상 | 이유 |
|---|---|
| T-26 `capture_device`, `monitor_session.capture_device_id` | 장치 정보를 저장하지 않는다 |
| T-32 `model_version`, `monitor_session.model_version_code` | 서비스 DB에는 모델 버전 관리 테이블·세션별 버전 칼럼을 두지 않는다 (팀 회의). 개발·연동·연구의 내부 관리는 별도이며 서비스 화면에는 표시하지 않는다([내부 관리 기준](../contracts/README.md#모델명특징-버전의-내부-관리)) |
| T-42 `deployment`, T-43 `error_log` | 배포는 이미지 태그·CI 기록으로, 오류는 애플리케이션 로그로 남긴다 |
| T-44 `input_result`, T-45 `cep_outbox`, T-46 `confirmed_snapshot`, T-47 `cep_cleanup` | CEP를 쓰지 않는다. 붕괴 확정·회복·재알림 판정은 백엔드가 맡는다 |
| `ck_user_account_identity` | 식별 컬럼 3개(`login_email`, `password_hash`, `display_name`)를 다시 NOT NULL로 했다. 탈퇴 때 비우지 않고 행째 지운다 (9장). V2.8에서 `password_hash`는 `local_credential`로 옮겼다 |

**외부 라이브러리 테이블** — `SPRING_SESSION`, `SPRING_SESSION_ATTRIBUTES`는 Spring Session JDBC 표준 정의를 그대로 쓴다. **V2.6부터 API가 쓰지 않는다**(로그인은 `refresh_token`, ADR 0031). 대문자 이름과 `BIGINT`(밀리초) 시각은 이름 규칙 예외다(건의안 0001 #5).

**보류 — 명세에서 뺀 것** — 팀 결정이 나면 명세서에 다시 넣고 다음 버전 스키마와 `migrations/`에 반영한다.

| 항목 | 이유 |
|---|---|
| T-36 `collapse_type`, `collapse_event.collapse_type_code`, FK-15 | 붕괴 유형 코드 체계(3·2·7종) 미결 |

**인덱스** — 보조 인덱스는 넣지 않았다. 인덱스는 DB-05에서 쿼리 목록을 먼저 만든 뒤 설계하고, 테이블 생성과 다른 파일로 둔다(작업규칙 4.7). 판정 정책 검색(설정 저장·기본 정책 조회)은 UK-03이 인덱스를 겸하므로 따로 만들지 않는다(기준 자세 조회에 쓰던 UK-16은 V3.1에서 테이블과 함께 지웠다).

다만 InnoDB는 FK 컬럼에 쓸 인덱스가 없으면 **자동으로 만든다.** 지금 자동 생성되는 인덱스는 6개다(V3.0에서 FK-27의 `fk_monitor_session_baseline_posture`가 빠짐. V2.6 `refresh_token`, V2.7 `password_reset_token` 포함. `social_identity`의 FK-29는 UK-19를, V2.8 `local_credential`의 FK-31은 PK를 쓰므로 따로 생기지 않고, `email_verification_token`은 FK가 없다). DB-05 인덱스 시트에서 이 6개와 `email_verification_token`의 이메일 조회 인덱스를 포함해 정리하고, `SPRING_SESSION`의 보조 인덱스 2개(`EXPIRY_TIME`, `PRINCIPAL_NAME`)도 이때 둔다.

| 테이블 | 자동 생성 인덱스 (FK 이름과 같음) | 컬럼 |
|---|---|---|
| `user_account` | `fk_user_account_threshold_policy` | threshold_policy_id |
| `monitor_session` | `fk_monitor_session_user_account` | user_account_id |
| `monitor_session` | `fk_monitor_session_threshold_policy` | threshold_policy_id |
| `feature_archive` | `fk_feature_archive_monitor_session` | monitor_session_id |
| `refresh_token` | `fk_refresh_token_user_account` | user_account_id |
| `password_reset_token` | `fk_password_reset_token_user_account` | user_account_id |

---

## 6. 시드 내용

시드는 시스템이 처음부터 갖고 있어야 하는 마스터 데이터다. 사용자 데이터는 넣지 않는다. `seed_03_model_version.sql`은 V2.0에서, `seed_01_feature_def.sql`·`seed_02_safety_range.sql`은 V2.1에서 지웠다(테이블 삭제). 번호는 다시 쓰지 않으므로 새 시드는 `seed_05`부터 매긴다.

| 파일 | 내용 | 없으면 | 상태 |
|---|---|---|---|
| `seed_04_threshold_policy.sql` | 기본 판정 정책 1건 (값 4개) | 개발·시험 DB에서 첫 가입 때 백엔드가 같은 값으로 새로 넣는다 | threshold만 **확정**(0.700), 나머지 3개는 **임시값** |

**기본 판정 정책의 값** — 백엔드 설정의 기본값 4개와 같아야 한다. 백엔드는 이 값으로 UK-03에서 행을 찾는다.

| 컬럼 | 값 | 근거 | 결정 주체 |
|---|---|---|---|
| `threshold` | 0.700 | **확정 (2026-10-10)** — 화면 자세 점수 30점. FE 기본값·「보통」 민감도·서버 판정과 같음 | 모델 |
| `hold_seconds` | 3.0 | 임시 — REQ 10장 #4 초기값 3초 | 모델 + PM |
| `recover_seconds` | 3.0 | 임시 — FE 설정 범위(1~10초) 안. 2026-10-06 2.0→3.0 (ADR 0020 개정, #16) | 모델 + PM |
| `realert_seconds` | 60 | 임시 — FE 설정 범위(15~180초) 안. 2026-10-06 30→60 (#16) | PM + FE |

**값이 확정되면 이 행을 고치지 않는다.** 판정 정책은 한 번 기록하면 바꾸지 않는다(BR-65). 그 사이 세션이 이 행을 가리키고 있을 수 있다. 확정값은 새 값 조합으로 새 행을 넣고, 백엔드 설정의 기본값 4개만 바꾼다. (V2.0·V2.2에서 행을 직접 고친 것은 모든 DB를 새로 만드는 변경이라서다.)

---

## 7. 마이그레이션 규칙 (작업규칙 4.7)

- 파일명은 `<3자리>_<동작>_<대상>.sql`이고, 번호 순서대로 적용한다.
- **이미 적용된 파일은 수정하지 않는다.** 변경은 새 번호 파일로 추가한다.
- 한 파일은 한 목적만 담는다.
- 인덱스는 테이블 생성과 다른 파일에 둔다. 초기 적재 때 인덱스 없이 넣기 위해서다.
- migration과 시드 파일은 `SET NAMES utf8mb4;`로 시작한다. 빠지면 접속 문자셋에 따라 한글이 깨진 채 저장된다.
- 새 DB는 최신 스키마 파일로 만들고, `migrations/`는 이미 만든 DB를 올릴 때만 적용한다.
- 테이블을 지우거나 기존 데이터를 옮길 수 없는 변경은 migration을 만들지 않고 DB를 새로 만든다(작업규칙 1.4). V2.0 → V2.1, V2.1 → V2.2가 이 경우다. V2.4의 컬럼 삭제(`row_count`)와 V3.1의 테이블 삭제(`baseline_posture`)는 값이 사라져도 되는 것이라, V2.8의 `password_hash` 삭제는 값을 새 표로 옮긴 뒤 지우므로 migration으로 한다(2장).
- 파일마다 머리말에 되돌리는 방법(롤백 SQL)을 적는다.
- V1.0 → V1.1용 001~010은 V2.0 스키마에 흡수했고, V2.2 → V2.7용 011~017은 운영 DB가 V2.7이라 지웠다(2장). 번호는 다시 쓰지 않으므로 **다음 파일은 024**부터 매긴다(023은 V3.2).
- 운영 DB가 올라가 더 쓸 곳이 없는 migration과 이전 스키마는 지운다. 기준 스키마(DB CI `BASE_SCHEMA`)는 남은 migration의 출발 버전으로 바꾼다.

| 파일 | 버전 | 내용 | 기존 데이터 |
|---|---|---|---|
| `018_move_password_hash_to_local_credential.sql` | V2.7 → V2.8 (1/2) | T-54 `local_credential`·FK-31 추가, BCrypt 해시 복사, `user_account.password_hash` 삭제 | 비밀번호 값을 그대로 옮겨 다시 로그인하지 않아도 된다. **V2.7용 API는 로그인·가입·비밀번호 변경이 깨진다** — 새 API와 같은 점검 시간에 적용한다(1장). 되돌리기(먼저 API를 V2.7용으로)는 머리말: 칼럼을 다시 더해 `local_credential`에서 복사하고, 행이 없는 계정은 `'!no-password'`로 채운 뒤 NOT NULL로 바꾸고 `DROP TABLE local_credential;` |
| `019_create_email_verification_token.sql` | V2.7 → V2.8 (2/2) | T-55 `email_verification_token`·UK-21·CHECK 3개 추가 (2026-11-23 운영 적용 전에 링크 → 코드 방식으로 고침) | 영향 없음. 되돌리기는 API의 이메일 인증을 끈 뒤 `DROP TABLE email_verification_token;` — 진행 중인 인증은 무효가 되어 코드를 다시 받는다 |
| `020_add_password_reset_code.sql` | V2.8 → V2.9 | T-53 `password_reset_token`에 `code_hash`·`attempt_count`·CHECK 1개 추가 | 영향 없음. 기존 행은 `code_hash` NULL·`attempt_count` 0으로 남아 V2.8용 API에서는 링크로 쓰이고(링크를 없앤 API에서는 쓸 수 없음, 최대 30분 뒤 만료), V2.8용 API도 그대로 동작한다. 되돌리기(먼저 API를 V2.8용으로)는 머리말: `DROP CHECK ck_password_reset_token_code_hash, DROP COLUMN attempt_count, DROP COLUMN code_hash` — 진행 중인 재설정 코드만 무효가 되고 링크는 그대로 |
| `021_drop_session_baseline_reference.sql` | V2.9 → V3.0 | T-33 `monitor_session`의 FK-27·자동 인덱스 삭제, `baseline_posture_id` NULL 허용, 설명 2개 변경 | 영향 없음. 기존 세션 행·값은 그대로이고 V2.9용 API도 그대로 동작한다. **V3.0용 API가 NULL 행을 넣기 시작하면 되돌릴 수 없다.** NULL 행이 없을 때의 되돌리기(먼저 API를 V2.9용으로)는 머리말: 칼럼 2개를 V2.9 정의로 `MODIFY`하고 FK-27을 다시 추가(자동 인덱스도 다시 생김) |
| `022_drop_baseline_posture.sql` | V3.0 → V3.1 | T-33 `monitor_session.baseline_posture_id` 삭제, T-30 `baseline_posture` 삭제(UK-15·UK-16·FK-04·CHECK 19개 포함) | 기준 자세 행과 세션의 기준 ID 값이 지워진다(앱·API는 읽지 않음). 다른 행은 그대로. **V3.1용 API·처리 서비스·J3를 먼저 배포한다** — 그 전 API는 022 뒤 시작하지 않고 그 전 J3는 실패한다(1장). 행은 되살릴 수 없어 필요하면 적용 전에 백업한다. 구조 되돌리기(그 전 API를 쓰기 전에)는 머리말: `schema_V3_0.sql`의 T-30 정의로 테이블을 다시 만들고 칼럼을 `ADD COLUMN … NULL` |

---

## 8. 재현 검증 (작업규칙 4.7)

| 단계 | 내용 | 2026-10-13 결과 (MySQL 8.0.46, V2.3) |
|---|---|---|
| 1 | 빈 DB에 스키마 적용 → 오류 0 | 통과 (경고 0) |
| 2 | 시드 적용 → 오류 0 | 통과 |
| 3 | 애플리케이션 기동 → 연결·기본 조회 성공 | **백엔드 연결 후 확인** — 대신 아래 무결성 검사로 기본 쓰기·조회를 확인 |
| 4 | 롤백(데이터베이스 삭제 후 재적용) 1회 성공 | 통과 |

**V3.2 로컬 확인 (2026-12-08, Windows MySQL 8.0.31, 임시 DB 이름으로 만든 뒤 지움)** — DB CI와 같은 순서로 실행했다. `schema_V3_2.sql` + 시드 → 표·컬럼·PK·UK·FK·CHECK 17·107·17·10·15·44(스키마 끝줄과 같음)·`threshold_policy` 1행, `schema_V2_7.sql` + 시드 + migration 018~023, `schema_V3_1.sql` + 시드 + 023과 구조·설명·마스터 데이터 374줄이 모두 같음(V3.1의 371줄에 칼럼·CHECK·제약 줄 3개가 더해짐). 023은 계정 행이 있는 V3.1 DB에서 그 행을 60으로 채우고, 0·100은 저장되며 101(CHECK)·-1(UNSIGNED)은 거부됨을 확인했다. 무결성 검사 188개는 V3.2 새 DB와 V2.7 + 018~023 DB 둘 다에서 통과했다. 백엔드 `build -Pmysql-integration`(시험 DB를 `schema_V3_2.sql`로 만듦)도 통과했다. ERD 원본은 `posture_erd_V3_2.drawio`로 옮겨 논리 ERD `user_account`에 `alert_sound_volume`(정수) 줄을 더했다(개념 ERD는 속성을 그리지 않아 페이지 이름만 바꿈). PNG 2장은 V3.2로 다시 내보냈다(V3.1 PNG 삭제). 원격 DB CI 결과는 PR에서 확인한다.

**V3.1 로컬 확인 (2026-12-02, Windows MySQL 8.0.31, 임시 DB 이름으로 만든 뒤 지움)** — DB CI와 같은 순서로 실행했다. `schema_V3_1.sql` + 시드 → 표·컬럼·PK·UK·FK·CHECK 17·106·17·10·15·43(DB에서 셈), `schema_V2_7.sql` + 시드 + migration 018~022, `schema_V3_0.sql` + 시드 + 022와 구조·설명·마스터 데이터 371줄이 모두 같음(V3.0의 449줄에서 `baseline_posture`와 세션 기준 칸의 줄이 빠짐). `schema_V2_9.sql` + 시드 + 021·022도 `mysqldump --no-data` 결과가 같다. 022는 데이터가 든 V3.0 DB(계정·기준 자세·그 기준 ID를 가진 세션 각 1행)에서 계정·세션 행이 그대로 남음을 확인했다. 무결성 검사 181개는 V3.1 새 DB와 V2.7 + 018~022 DB 둘 다에서 통과했다(같은 DB에서 다시 실행해도 통과). ERD(`.drawio`·PNG)는 고치지 않았다 — V3.1로 다시 그려 내보내야 한다. 원격 DB CI 결과는 PR에서 확인한다.

**V3.0 로컬 확인 (2026-12-01, Windows MySQL 8.0.31, 임시 DB 이름으로 만든 뒤 지움)** — DB CI와 같은 순서로 실행했다. `schema_V3_0.sql` + 시드 → 표·컬럼·UK·FK·CHECK 18·129·12·16·62(스키마 끝줄과 같음), `schema_V2_7.sql` + 시드 + migration 018~021, `schema_V2_9.sql` + 시드 + 021과 구조·설명·마스터 데이터 449줄이 모두 같음(V2.9의 455줄에서 FK-27의 제약·참조·키 칼럼 2·인덱스 칼럼 2줄이 빠짐). 021은 데이터가 든 V2.9 DB에서 기존 세션 행·`baseline_posture_id` 값이 그대로 남고, V2.9용 API와 같은 INSERT(기준 ID 포함)가 성공함을 확인했다. NULL 행이 없을 때 머리말의 되돌리기를 적용하면 V2.9 새 DB와 455줄 모두 같다. 무결성 검사 211개는 V3.0 새 DB와 V2.7 + 018~021 DB 둘 다에서 통과했다(같은 DB에서 다시 실행해도 통과). ERD는 `posture_erd_V3_0.drawio`와 PNG 2장으로 바꿨다(2026-12-01 내보냄. 논리 ERD의 세션 `baseline_posture_id`를 FK 없이 NULL 허용으로, FK-27 선 삭제, 페이지 이름 V3.0. 개념 ERD는 페이지 이름만). 원격 DB CI 결과는 PR에서 확인한다.

**V2.9 로컬 확인 (2026-11-29, Windows MySQL 8.0.31, 임시 DB 이름으로 만든 뒤 지움)** — DB CI와 같은 순서로 실행했다. `schema_V2_9.sql` + 시드 → 표·컬럼·UK·FK·CHECK 18·129·12·17·62(스키마 끝줄과 같음), `schema_V2_7.sql` + 시드 + migration 018·019·020과 구조·설명·마스터 데이터 455줄이 모두 같음, `schema_V2_8.sql` + 시드 + 020과도 같음. 020은 V2.8 DB에 넣어 둔 행이 `code_hash` NULL·`attempt_count` 0으로 남음, V2.8 API와 같은 INSERT(새 칼럼 없이) 성공, 63자 `code_hash` 거부(3819)·64자 허용, 머리말의 되돌리기 뒤 칼럼 6개·행 그대로를 확인했다. 무결성 검사(항목은 바꾸지 않음)는 2026-11-30에 커밋된 파일로 다시 만든 `schema_V2_9.sql` DB와 `schema_V2_7.sql` + 018·019·020 DB 둘 다에서 205개 모두 통과했다(같은 날 CI 비교 455줄도 다시 일치). ERD는 `posture_erd_V2_9.drawio`와 PNG 2장으로 바꿨다(2026-11-30 내보냄. 논리 ERD의 `password_reset_token`에 칼럼 2개, 페이지·그룹 이름 V2.9, 개념 ERD는 배치만 바뀌고 내용은 그대로). 원격 DB CI 결과는 PR에서 확인한다.

**019 코드 방식 로컬 확인 (2026-11-23, Windows MySQL 8.0.31, 임시 DB 이름으로 만든 뒤 지움)** — DB CI와 같은 순서로 다시 실행했다. `schema_V2_8.sql` + 시드 → 표·컬럼·UK·FK·CHECK 18·127·12·17·61(스키마 끝줄과 같음)·`threshold_policy` 1행, 무결성 검사 205개 모두 통과, `schema_V2_7.sql` + 시드 + migration 018·019와 구조·설명·마스터 데이터 451줄이 모두 같음. ERD 원본(`.drawio`)은 고쳤고 PNG 2장은 다시 내보내기 전이다. 원격 DB CI 결과는 PR에서 확인한다.

**V2.8 로컬 확인 (2026-11-17, Windows MySQL 8.0.31, 임시 DB 이름으로 만든 뒤 지움)** — DB CI와 같은 순서로 실행했다. `schema_V2_8.sql` + 시드 → 테이블 18개·`threshold_policy` 1행, `schema_V2_7.sql` + 시드 + migration 018·019와 구조·설명·마스터 데이터 446줄이 모두 같음(git 이력의 `schema_V2_6.sql` + 017·018·019도 같음). 표·컬럼·UK·FK·CHECK 수(18·124·12·17·60)를 DB에서 세어 스키마 끝줄과 맞췄다. 018은 데이터가 든 V2.7 DB에서 BCrypt 행만 옮기고 `'!no-password'` 행은 옮기지 않음, 계정 삭제 때 함께 삭제(FK-31), 없는 계정 거부를 확인했고, 머리말의 되돌리기를 안전 업데이트 모드(`--safe-updates`)로 실행해 V2.7 정의와 같아짐을 확인했다. 019는 같은 해시·64자가 아닌 해시·발급보다 이른 만료 거부와 한 번만 사용(조건부 UPDATE 0행)을 확인했다. 원격 DB CI 결과는 PR에서 확인한다.

**V2.7 로컬 확인 (2026-11-14, Windows MySQL 8.0.31, 임시 DB 이름으로 만든 뒤 지움)** — DB CI와 같은 순서로 실행했다. `schema_V2_7.sql` + 시드 → 테이블 16개·`threshold_policy` 1행, `schema_V2_6.sql` + 시드 + migration 017과 구조·설명·마스터 데이터 421줄이 모두 같음, 무결성 검사 165개 모두 통과. 위 표의 3·4단계와 지운 migration 011~016(V2.2 → V2.6 경로)은 이번에 다시 실행하지 않았다. 원격 DB CI 결과는 PR에서 확인한다.

**DB CI** (`.github/workflows/db-ci.yml`) — 최신 스키마(지금 `schema_V3_2.sql`, 파일 이름을 버전순(`sort -V`)으로 놓아 가장 뒤의 파일) + 시드로 만든 DB와, 기준 스키마(`schema_V2_7.sql`, 2026-11-17 전에는 `schema_V2_6.sql`, 2026-11-14 전에는 `schema_V2_2.sql`) + 시드 + `migrations/` 전부(지금 018~023)로 만든 DB의 구조·마스터 데이터를 비교한다. 설명(COMMENT)도 비교 대상이다. 두 결과가 같아야 한다(V3.2: 2026-12-08 로컬 재현 374줄 일치, V3.1: 2026-12-02 로컬 재현 371줄 일치, V3.0: 2026-12-01 로컬 재현 449줄 일치, V2.9: 2026-11-29 로컬 재현 455줄 일치, V2.8: 2026-11-17 로컬 재현 446줄 일치, V2.7: 2026-11-14 421줄 일치, V2.3: 2026-10-13 350줄 일치). 테이블 수(17)와 `threshold_policy` 행 수(1)는 1장 「적용 후 확인」 값과 같다. 2026-10-13에는 데이터가 든 V2.2 DB에 011·012를 적용해도 기존 행이 그대로임을 함께 확인했다.

**무결성 검사 (`tests/integrity_check.py`) — V3.2 188개 항목 모두 통과(2026-12-08 로컬, `schema_V3_2.sql` DB와 `schema_V2_7.sql` + 018~023 DB. 알림 소리 크기 기본값 60·0과 100 저장·101·-1·NULL 거부·거부 뒤 값 유지 7개를 더했다. V3.1 181개는 2026-12-02 로컬, `schema_V3_1.sql` DB와 `schema_V2_7.sql` + 018~022 DB. 기준 자세 테이블·칼럼을 지워 등록·재전송(UK-16)·좌표 범위·FK-04·다시 촬영·V3.0 기준 칸·FK-27 시험 30개를 빼고, 기준 자세를 참조하는 FK가 없음을 확인하는 항목을 더했다. V3.0 211개는 2026-12-01 로컬, `schema_V3_0.sql` DB와 `schema_V2_7.sql` + 018~021 DB. V3.0에 맞춰 FK-27 거부 시험 3개를 빼고, 기준 칸 없이 세션 시작·NULL 확인, FK-27·자동 인덱스 없음, 세션이 쓴 기준 자세 삭제 가능·세션 행 유지, NULL 허용 확인 9개를 더했다. V2.9 205개는 2026-11-30 로컬, `schema_V2_9.sql` DB와 `schema_V2_7.sql` + 018·019·020 DB. V2.8 기준 205개는 2026-11-23 로컬 — 019 코드 방식, `schema_V2_8.sql`로 만든 DB. 링크 방식 019의 195개는 2026-11-17 로컬, `schema_V2_8.sql`로 만든 DB와 `schema_V2_7.sql` + 018·019로 만든 DB 둘 다. 같은 DB에서 다시 실행해도 통과. V2.7 기준 165개는 2026-11-14, V2.3 기준 130개는 2026-10-13).** V2.4에 맞춰 철회 검사(S1-1-1)를 지우고 `row_count`를 뺐으며 적재 경로를 세션 폴더 형식으로 바꿨다. V2.5에 맞춰 기준 자세 재전송 검사를 UK-16(등록 식별자)으로 바꾸고, 같은 등록 시각 허용·식별자 길이·UK-14 없음 검사를 더했다. V2.7에 맞춰 소셜 연결(UK-18·19, 제공자 허용값, FK-29, 비밀번호 없는 계정)과 재설정 토큰(UK-20, 해시 길이, 만료, 한 번만 사용, FK-30) 검사와 탈퇴 최종 삭제 때 CASCADE 확인을 더했다. V2.8에 맞춰 계정 행에서 `password_hash`를 빼고 `local_credential`에 넣도록 바꾸고, 비밀번호 표·같은 이메일 연결·이메일 인증 토큰 검사(아래 표)를 더했다. 테스트 계정(`test-*@example.invalid`)과 합성 좌표값으로 확인하고 행을 모두 지운다. DB CI가 새 DB에서 실행한다.

| 분류 | 확인한 것 |
|---|---|
| 키 | 같은 이메일 재가입 거부(대소문자 무시), 같은 클라이언트 세션 식별자·로그인 세션 식별자 재전송 거부, 같은 알림 재전송 거부(PK), 같은 값 조합 정책 중복 거부(UK-03), 없는 이벤트의 알림 거부(FK-16) |
| 식별 컬럼 (CR-04) | `login_email`·`display_name` NULL 거부, 비밀번호 해시(`local_credential.password_hash`, V2.8) NULL 거부 |
| 기본 정책 | 가입 때 값 4개로 기본 정책을 찾아 연결 |
| 세션 | 시작 때 정책·`sound_alert_enabled` → `alert_enabled` 복사. 종료 시각만 있고 바른 자세 시간이 없으면 거부 |
| 기준 자세 없음 (V3.1) | `baseline_posture` 테이블·`monitor_session.baseline_posture_id` 칼럼·기준 자세를 참조하는 FK가 없음 |
| 이벤트·알림 | 종료 시각 없는 회복 시각, 종료 뒤·확정 전 회복 시각 거부. 종료 사유를 시각으로 판정(회복·세션 종료·제외 구간 중단). 첫 알림 = 가장 이른 알림 시각 |
| 행 간 규칙·허용값 | 분자 > 분모 통계, 붕괴까지 걸린 시간의 최소 > 최대·한쪽만 있음·음수, 0.5 단위 위반, 제외 구간 종료 < 시작, 없는 제외 사유·사유 NULL, 나이 범위(1~120)·알림 소리 크기 범위(0~100, NULL, V3.2) — 모두 거부 (제외 사유 4개는 허용) |
| 삭제 차단 | 적재 기록이 남은 세션, 세션이 남은 사용자, 사용 중인 정책, 삭제 요청 행이 남은 사용자 — 모두 삭제 거부 |
| 시나리오 1 (탈퇴, DB-04 V0.2 6-1) | 접수하면 계정 CLOSED와 함께 그 사용자의 로그인 세션·속성이 지워지고 다른 사용자의 로그인 세션은 그대로. 유예 중에는 식별 정보·기록이 그대로이고 같은 이메일 재가입은 거부(철회 없음). 유예 종료 대상은 폐쇄 시각 + 30일로 계산. 최종 삭제는 한 트랜잭션에서 성공하고 제외 구간·이벤트·알림이 연쇄 삭제. 삭제 뒤 같은 이메일로 재가입 가능. 중간에 실패하면 전부 되돌아감 |
| 시나리오 2 (기록 삭제) | 세션을 지워도 일별 통계·동의 기록은 그대로 |
| 세션 없는 계정 삭제 | 일별 통계·동의·비밀번호 연쇄 삭제 (FK-17·19·31) |
| 로그인 세션 | 로그인 세션 삭제 시 속성 연쇄 삭제 |
| 소셜 연결·재설정 토큰 (V2.7) | 같은 제공자 사용자를 두 계정에 연결·한 계정에 같은 제공자 두 번 연결·없는 제공자·없는 사용자 거부, 다른 제공자는 허용. 비밀번호 없는 계정 저장(V2.8: `local_credential` 행 없음). 같은 토큰 해시·64자가 아닌 해시·발급보다 이른 만료·없는 사용자 거부. 한 번 쓴 토큰은 다시 쓸 수 없고(조건부 UPDATE 0행), 만료된 토큰도 쓸 수 없음. 탈퇴 최종 삭제 때 함께 삭제 (FK-29·30) |
| 비밀번호·같은 이메일 연결·이메일 인증 (V2.8) | 비밀번호는 계정 하나에 하나(PK)·없는 사용자 거부(FK-31)·변경은 행 UPDATE·계정 조회 LEFT JOIN으로 있음/없음 판단. 대소문자가 다른 Discord 확인 이메일로 기존 계정을 찾아 연결. 같은 이메일로 새 계정 만들기는 거부(UK-01)되고 기존 Discord 계정에 비밀번호만 추가. 계정 삭제·탈퇴 최종 삭제 때 비밀번호 함께 삭제(FK-31). 인증 요청은 계정 없는 이메일에도 저장(FK 없음)·같은 이메일 재요청 허용·새 요청 때 이전 요청 무효·같은 요청 번호 해시(UK-21)·64자가 아닌 요청 번호·코드 해시·코드 해시 NULL·발급보다 이른 만료·이메일 NULL 거부. 새 요청은 시도 0회·확인 전. 코드 확인 시도는 5회까지 세고 여섯 번째는 0행, 무효·만료·이미 확인한 요청도 0행. 확인 전에는 가입에 쓸 수 없고(0행), 확인 뒤 소비·계정·비밀번호·필수 동의를 한 트랜잭션으로 가입, 두 번째 소비는 0행. 계정을 지워도 인증 행은 남고 매일 정리(만료 하루 뒤)로 지워짐 |
| 사용자 동의 | 가입 동의 6행 저장, 같은 동의 재전송·없는 종류(학습용)·없는 사용자·동의 전 철회 시각 거부. 선택 정보 철회 때 나이·직업 비움. 약관 개정 재동의는 새 행, 현재 상태는 가장 최근 행. 탈퇴 최종 삭제 때 함께 삭제, 기록만 삭제할 때는 남음 |
| 폐기 확인 | 폐기·보류 테이블 6개(V3.1 `baseline_posture` 포함)와 V2.1·V2.2·V2.4·V2.8·V3.1 폐기 컬럼 17개(V2.4 `row_count`, V2.8 `user_account.password_hash`, V3.1 `monitor_session.baseline_posture_id` 포함)가 DB에 없고, V2.3·V2.6~V2.8 추가 컬럼 10개(V2.8 `local_credential.password_hash`, `email_verification_token`의 `code_hash`·`attempt_count`·`verified_at`·`consumed_at` 포함)가 있음 |

---

## 9. 백엔드 구현 시 주의

| 상황 | 해야 할 것 | 근거 |
|---|---|---|
| 모든 시각 | KST로 저장한다. 연결할 때 세션 시간대를 `Asia/Seoul`로 둔다 (`connectionTimeZone=Asia/Seoul`) | CR-04 |
| 가입 | 기본 정책을 설정에 둔 값 4개(threshold·hold·recover·realert)로 찾는다. 없으면 같은 값으로 새로 넣고(중복 오류 1062가 나면 잠금 읽기로 다시 찾음 — 「설정 변경」 행 참고) 사용자가 그 행을 가리키게 한다. 값은 6장 시드와 같아야 한다 | UK-03 |
| 비밀번호 | 백엔드에서 단방향 해시(BCrypt)로 만들어 `local_credential.password_hash`에 넣는다(V2.8 — V2.7까지는 `user_account.password_hash`). 비밀번호 없는 계정(소셜 전용)은 행이 없다. 처음 정할 때(재설정 메일, 기존 Discord 계정에 이메일 가입)는 INSERT, 바꿀 때는 UPDATE한다. 평문은 저장하지도 응답하지도 않는다 | SER-004, FK-31 |
| 로그인 | `account_status`가 ACTIVE인 계정만 통과시킨다. 탈퇴를 접수한 계정(CLOSED)은 유예 중에도 이메일·비밀번호 해시가 남아 있지만, 비밀번호가 맞아도 막는다(403 `ACCOUNT_CLOSED` — 되돌릴 수 없고 30일 뒤 삭제된다고 안내) | D-34, 탈퇴 철회 없음 (2026-10-15) |
| 로그인 끊기의 전제 | 로그인은 access 토큰(JWT, 30분, 저장하지 않음)과 refresh 토큰(14일, `refresh_token`)으로 한다. 로그인 끊기는 그 사용자의 `refresh_token` 행을 철회(`revoked_at`)해서 한다. access 토큰은 철회하지 않아 만료(최대 30분)까지 남는다 — 탈퇴한 계정은 요청마다 계정 상태를 확인하므로 바로 401이다. `SPRING_SESSION`은 쓰지 않는다. 이메일 변경 기능을 넣으면 변경 때 그 사용자의 refresh 토큰도 철회한다 | ADR 0031, V2.6 (V2.1 `auth_epoch` 삭제) |
| 기준 자세 | **DB에 저장하지 않는다(V3.1).** 앱이 측정할 때마다 기준을 찍어 S1에 싣고, API는 측정 동안 메모리에만 둔다. V2.2~V3.0에서 촬영마다 `baseline_posture`에 새 행을 넣던 등록(B1 `POST /baselines`, ADR 0028)은 2026-12-02 B1·B2 삭제와 022로 없어졌다 | 계획 0107, 계획 0062 |
| 기준 자세 좌표 | MediaPipe 정규화 좌표(0~1), 촬영 동안의 평균. 0~1 밖의 값(화면 밖 추정)은 API가 S1에서 거부하므로(400) 보정 실패로 처리한다. 좌표 수집 조건(MediaPipe 모델·`CAPTURE_RESOLUTION`·관절 목록)을 바꾸면 측정마다 새로 찍으므로 다음 측정부터 적용된다 | S1 계약 (V3.0까지 ck_baseline_posture_*) |
| 안전 범위 검사 | 하지 않는다 (2026-10-10 결정). `safety_range` 테이블도 없다 | V2.1, BR-04 |
| 세션 생성 | **V3.0(계획 0107)**: S1 본문에 기준 좌표가 없으면 측정을 시작하지 않는다. 좌표는 측정 동안 API 메모리에만 두고 세션 행에는 넣지 않는다(V3.1에는 기준 칸이 없다. V3.0 DB에서는 칸을 INSERT에서 빼 NULL). `user_account.threshold_policy_id`, `user_account.sound_alert_enabled`(→ `alert_enabled`)를 세션에 넣는다. `alert_enabled`는 측정 중에 바꾸지 않는다. 해상도는 저장하지 않는다(프론트엔드가 실제로 받은 해상도가 다르면 시작하지 않는다). V2.9까지는 그 사용자의 현재 기준(`baseline_posture_id`가 가장 큰 행)이 없으면 시작하지 않고 그 ID를 세션에 넣었다(FK-27) | BR-02, BR-64, 계획 0107 |
| 세션 저장 재전송 | `client_session_uuid` 중복(1062)이면 새 행을 만들지 말고 기존 행을 돌려준다 | BR-62 |
| 세션 종료 | `ended_at`, `good_sec`을 저장 서비스 한 곳에서 한 번에 채운다. 종료 방식은 저장하지 않는다 | ck_monitor_session_end |
| 제외 구간 | 한 시점에 사유 하나만 붙인다. 겹치면 우선순위 **자리 비움(`ABSENCE`) → 일시정지(`PAUSE`) → 입력 누락(`MISSING`) → 판정 불가(`UNMEASURABLE`)**로 고른다. 사유가 바뀌면 새 행으로 나눈다. 구간이 겹치지 않으므로 유효 측정 시간은 세션 길이에서 구간 합을 빼서 구한다 | BR-52, SFR-029 |
| 붕괴 이벤트 종료 | 세션 종료로 끝나면 `ended_at`에 세션 종료 시각을, 제외로 끝나면 제외 구간 시작 시각을 **그대로** 넣는다. 회복으로 끝나면 `recovered_at`도 채운다. 종료 사유는 이 시각으로 판정한다 | SFR-025, ck_collapse_event_recovered |
| 교정 알림 | 알림이 켜져 있든 꺼져 있든 이벤트 확정 때 1회, 이후 `realert_seconds`마다 행을 넣는다. `attempted_at`은 판정기가 메시지에 담은 시각(저장 시각 금지) — 재전송은 PK 중복(1062)으로 막힌다. 표시 여부는 세션 `alert_enabled`로 판단한다. 회복 시간은 첫 알림(가장 이른 시각)부터 잰다 | BR-13, BR-21 |
| 설정 변경 | 같은 값 조합의 정책을 찾고, 없으면 새로 넣는다. 넣다가 중복 오류(1062)가 나면 잠금 읽기(`SELECT … FOR SHARE`)로 다시 찾아 그 행을 쓴다 — 트랜잭션 안의 일반 SELECT는 처음 읽은 시점의 스냅샷(REPEATABLE READ)이라 방금 커밋된 행이 보이지 않는다. 그다음 사용자가 그 정책을 가리키게 한다. 정책 행은 UPDATE하지 않는다 | BR-64, BR-65, UK-03 |
| 일별 통계 | **Spark J2**가 매일 00:10에 어제부터 7일 전까지(KST) 날짜마다 끝난 세션을 사용자별로 다시 집계해, 저장된 행과 달라진 날만 다시 쓴다(D-81 — 늦게 닫힌 세션·지워진 기록 반영, 7일보다 늦으면 날짜를 지정해 직접 실행). 끝나지 않은 세션(`ended_at` NULL)은 넣지 않는다. 입출구 서버는 읽기만 한다 — 둘 다 쓰면 두 번 더해진다. 세션 시작 시각의 KST 날짜로 집계한다. `alerted_event_count`는 `alert_enabled`가 참인 세션에서 알림 행이 있는 이벤트 수 | BR-61, BR-22, CR-04 |
| 붕괴까지 걸린 시간 (최소·최대) | J2가 함께 계산한다. 실행 시간(`started_at` → `ended_at`)이 5분(`STAT_MIN_SESSION_SEC`) 이상인 세션만 쓴다 — 더 짧은 세션은 시험·잘못 시작한 기록으로 보고 뺀다. 세션마다 구간을 나눈다: 세션 시작 또는 직전 붕괴 이벤트의 `ended_at` → 다음 붕괴의 `started_at`, 마지막 구간은 → 세션 `ended_at`(붕괴 없이 끝난 구간도 표본에 넣는다). 각 구간 길이에서 겹친 제외 구간 시간을 뺀다. 그날 모든 표본의 최솟값·최댓값을 넣고, 표본이 없으면 둘 다 NULL. 주·월 값은 일별 최솟값의 최솟값, 최댓값의 최댓값 | BR-20, BR-53, ck_daily_stat_until_collapse |
| 탈퇴 접수 | 삭제 요청(`REQUESTED`, `account_closed_at`)과 계정 CLOSED를 한 트랜잭션으로 처리하고, 그 사용자의 `refresh_token` 행을 모두 철회한다(`revoked_at`, V2.6). 식별 정보와 기록은 지우지 않는다. **되돌릴 수 없다**(철회 없음) | D-34, DB-04 6-1 |
| 탈퇴 철회 | **하지 않는다** (2026-10-15 결정). 접수한 탈퇴는 되돌릴 수 없다. 30일 유예는 남긴다 — Kafka(3일)·DLQ(7일)·Redis 보존 기간이 모두 30일보다 짧아, 유예 뒤에 지우면 서버 어디에도 데이터가 남지 않는다. `deletion_request` 상태를 바꾸는 쪽은 J3뿐이라 철회·삭제가 겹칠 일이 없다 | 「아키텍처 v5.2 전환 영향」 공지 ① |
| 탈퇴 최종 삭제 | **Spark J3**가 매일 04:00에 처리한다(입출구 서버는 접수만). 유예가 끝났고 상태가 `REQUESTED`(재시도면 `FAILED`)인 요청만 `PROCESSING`으로 바꾼 뒤 시작한다. 대상은 `account_closed_at + WITHDRAWAL_GRACE_DAY(30일) ≤ 현재`로 계산한다(삭제 예정일 컬럼 없음). 사용자 폴더를 먼저 지우고 `deleted_at`을 채운 뒤, 적재 기록 → 세션 → 일별 통계 → 삭제 요청 → 계정을 한 트랜잭션으로 지운다(V3.1부터 기준 자세 단계 없음 — 022 전 V3.0 DB에 남은 기준 자세 행은 계정 삭제에 연쇄된다, FK-04). 동의 기록·로그인 유지 토큰·소셜 연결·재설정 토큰·비밀번호(V2.8)는 계정 삭제에 연쇄된다(FK-19·28·29·30·31) — J3를 고치지 않아도 된다. 이메일 인증 토큰은 계정과 연결되지 않아 매일 정리로 지워진다. 완료 안내는 **J3가 직접**, 커밋 뒤에 미리 읽어 둔 연락처로 보낸다. 롤백(`FAILED`)이면 보내지 않고, 발송이 실패해도 삭제는 되돌리지 않으며 로그에는 사용자 ID만 남긴다 | D-34, DB-04 6-1, 아키텍처 v5.2 ⑳ |
| 삭제 배치 공통 | (J3) 파일 먼저, 행은 하위부터, 사용자 한 명 단위 트랜잭션. 실패하면 되돌리고 요청을 FAILED로 둔다. 기록만 삭제할 때는 세션만 지운다(V3.1부터 기준 자세 행 없음) | DB-04 6장, D-39 |
| 비밀번호 변경 | 그 사용자의 `refresh_token` 행을 모두 철회한다(`revoked_at`, V2.6). 열린 실시간 연결도 닫히고, 앱은 다시 로그인한다. 이미 발급된 access 토큰은 만료(최대 30분)까지 남는다 | ADR 0031, `contracts/accounts.md` |
| 가입 동의 | 계정 행과 필수 동의 5행(`TERMS`·`ACCOUNT_INFO`·`POSE_COORDINATES`·`MEASUREMENT_RECORD`·`AGE_14_OVER`)을 한 트랜잭션으로 넣는다. 하나라도 빠지면 가입을 거부한다. 선택 정보(`OPTIONAL_PROFILE`)는 동의했을 때만 넣고, 동의가 없으면 나이·직업을 받지 않는다. 거부는 저장하지 않는다. 만 14세 미만은 가입을 막는다(나이를 입력했는데 14 미만이면 거부 — DB는 검사하지 않는다) | FE 동의 제안서, FK-19 |
| 동의 변경 | 선택 정보 동의를 철회하면 그 행에 `withdrawn_at`을 채우고 `user_account.age`·`occupation`을 같은 트랜잭션에서 비운다. 다시 동의하면 새 행. 약관이 바뀌면 새 `document_version`으로 다시 동의받아 새 행을 넣는다(종류별 가장 최근 행이 현재 상태). 필수 동의 철회는 탈퇴 요청으로 처리하고, 탈퇴 접수 때는 `withdrawn_at`을 채우지 않는다 — 동의 행은 유예가 끝나 계정을 지울 때 함께 지워진다(FK-19) | 동의 제안서 1·4장 |
| 로그인 유지 토큰 | `refresh_token`에는 토큰 원문이 아니라 SHA-256만 넣는다. 쓸 때마다 새 행으로 바꾸고(`rotated_at`), 만료된 지 하루 지난 행은 API가 매일 04:30(KST)에 지운다 | ADR 0031 |
| 소셜 로그인 | `social_identity`에는 제공자의 바뀌지 않는 사용자 ID만 넣는다(이메일·이름·제공자 토큰은 저장하지 않는다). 소셜로 처음 가입한 계정은 비밀번호가 없어 `local_credential` 행을 만들지 않는다(V2.8 — V2.7까지는 `password_hash`에 BCrypt 형식이 아닌 고정값 `'!no-password'`). 비밀번호는 재설정 메일로 정한다. 같은 이메일 계정은 V2.8용 API부터 묶는다 — 이메일 인증을 켰을 때만 Discord가 확인한 이메일과 같은 ACTIVE 계정에 자동 연결하고, 꺼져 있으면 V2.7까지처럼 묶지 않는다(사용자가 비밀번호로 로그인한 뒤 직접 연결, 계획 0096). 제공자 값은 대문자로 넣는다 — 테이블 정렬 규칙(`utf8mb4_0900_ai_ci`)이 대소문자를 구분하지 않아 CHECK가 `discord`도 통과시킨다(UK-18·19도 대소문자를 같은 값으로 본다) | 계획 0088·0096, UK-18·19 |
| 비밀번호 재설정 | `password_reset_token` 한 행이 메일 한 통이다. `token_hash`는 행마다 다른 무작위 값의 SHA-256이고 원문은 어디에도 보내지 않는다(2026-11-30 메일 링크 삭제 — 그 전에는 링크 토큰의 SHA-256, 30분). 같은 행에 6자리 코드의 해시 `code_hash = SHA-256(token_hash + ":" + 코드)`(16진수 소문자)를 넣고, 유효 시간은 API 설정(5분)이다. 코드 확인은 이메일 → 계정 → 그 계정의 살아 있는 최신 행을 찾아 해시를 비교한다. 틀렸을 때만 `UPDATE … SET consumed_at=IF(attempt_count+1>=5, ?, consumed_at), attempt_count=attempt_count+1 WHERE password_reset_token_id=? AND attempt_count<5 AND consumed_at IS NULL AND expires_at>?`로 한 번 센다 — MySQL은 SET을 왼쪽부터 계산하므로 `consumed_at`을 먼저 써야 올리기 전 값 기준이 되고, 5번째 틀림에서 같은 문장으로 그 행을 무효로 한다(동시에 틀려도 `attempt_count<5`가 5를 넘지 않게 막음, 맞은 확인은 세지 않음). 사용은 `UPDATE … SET consumed_at=? WHERE password_reset_token_id=? AND consumed_at IS NULL AND expires_at>?`로 하고 영향 행이 1일 때만 진행한다(두 번 쓰기 방지). 새 발급·비밀번호 변경·탈퇴 때 그 사용자의 남은 행에 `consumed_at`을 채운다. 재설정을 마치면 그 사용자의 `refresh_token`을 모두 철회한다. 만료된 지 하루 지난 행은 API가 매일 04:40(KST)에 지운다. `code_hash`가 NULL인 행(V2.8 API가 만든 링크 행)은 쓸 수 없다 | 계획 0088·0101, UK-20 |
| 이메일 인증 (V2.8) | 가입 전에 메일함 주인인지 6자리 코드로 확인한다(5분 — 2026-12-01 15분에서 바꿈, 같은 이메일 재요청은 60초 뒤. 둘 다 API 설정값이고 DB는 그대로). `email_verification_token`에는 정규화한 이메일(앞뒤 공백 제거·소문자)과 요청 번호·「요청 번호:코드」의 SHA-256만 넣는다. 새 요청은 **메일을 보내기 전에** 저장한다: 같은 이메일을 DB 이름 잠금(`GET_LOCK`, 이메일 해시 이름)으로 줄 세우고, READ COMMITTED 트랜잭션에서 「재발송 간격 확인 → 그 이메일의 남은 요청에 `consumed_at` → 새 행」을 한 뒤 커밋하고 잠금을 푼다. 메일 발송이 실패하면 그 행에 `consumed_at`을 채운다. REPEATABLE READ에서는 이메일 칼럼에 인덱스가 없어 표 전체에 간격 잠금이 걸려, 빈 표에 동시에 들어온 첫 요청이 교착(1213)했다(PR #144 리뷰, 로컬 재현) — 매일 정리도 READ COMMITTED로 한다. 코드 확인은 API가 해시를 먼저 비교하고, **틀렸을 때만** `UPDATE … SET consumed_at=IF(attempt_count+1>=5,?,consumed_at), attempt_count=attempt_count+1 WHERE … AND attempt_count<5 AND verified_at IS NULL AND consumed_at IS NULL AND expires_at>?` 한 문장으로 세어 5번째 틀림에 그 요청을 끝낸다(2026-12-01, 비밀번호 재설정 T-53과 같은 방식 — 전에는 비교 전에 맞든 틀리든 셌다). 맞으면 `verified_at`을 채운다. 그래서 `attempt_count`는 틀린 횟수다(019의 칼럼 설명 「코드 확인 시도 횟수」는 다음 migration에서 고친다). 가입은 `UPDATE … SET consumed_at=? WHERE … AND verified_at IS NOT NULL AND consumed_at IS NULL AND expires_at>?`의 영향 행이 1일 때만 같은 트랜잭션에서 계정·`local_credential`·동의를 넣는다 — 가입이 실패하면 소비도 되돌린다. 계정 FK가 없어 탈퇴 삭제에 연쇄되지 않으므로 만료된 지 하루 지난 행을 API가 매일 04:45(KST)에 지운다 | 계획 0096, UK-21 |

---

## 10. 작업규칙과 다른 점

| CR-ID | 내용 | 상태 |
|---|---|---|
| CR-01 | 시드 목록 변경 — 작업규칙의 `seed_03_posture_state_code`·`seed_05_capture_protocol` 삭제. 이 폴더의 시드는 `seed_04`뿐이다 (`seed_01`·`seed_02`는 V2.1에서 삭제) | 발행 대기 (DB-03 7-2절), 팀장·PM 승인 |
| CR-02 | 실행 폴더 이름 `db/` → `database/` | 작업규칙 V1.2에 반영 |
| CR-03 | 스키마 V1.0 확정과 DB 건의안 0001 반영(V1.1) | V2.0에 통합 (CR-04) |
| CR-04 | V2.0 — 테이블 8개·컬럼 2개 삭제, 식별 컬럼 NOT NULL, 탈퇴 30일 유예 후 삭제, 기본 정책 값 변경, KST 저장. V2.1 — 관절 좌표 저장, 테이블 4개 삭제, `auth_epoch`·세션 해상도 삭제. V2.2 — 컬럼 정리, 기준 자세 이력 보존(V2.1의 덮어쓰기 대체). V2.3 — 붕괴까지 걸린 시간 최소·최대, 사용자 동의. 이 폴더와 명세서 V2.3에 반영했다 | 승인 대기 (팀장·PM 승인 필요). 문서(REQ-01, DB-01~04) 반영 대기 |

저장소의 `database/AGENTS.md`는 이 README와 별개로 그대로 둔다.

---

## 11. 백엔드 코드와의 관계

DB를 쓰는 백엔드는 두 곳이다. PR #144(계획 0096 BE 1·2단계)부터 둘 다 **V2.8**로 확인한다. 입출구 서버는 비밀번호를 `local_credential`에서 읽고 쓰므로 V2.7 DB에서는 시작하지 않는다 — 운영 DB에 018·019를 적용하는 점검 시간에 함께 배포한다(1장). 그 전의 입출구 서버는 V2.7용이라 V2.8 DB에서 시작은 하지만 비밀번호를 쓰는 기능이 실패한다. 둘 다 테이블을 만들거나 고치지 않는다. 스키마와 시드는 1장 절차로만 적용한다.

V3.2(계획 0110, 2026-12-08): 입출구 서버는 **V3.2**만 받는다. 알림 소리 크기(`user_account.alert_sound_volume`)를 W1·W2에서 읽고 쓰므로 V3.1 DB에서는 시작하지 않는다 — 운영은 023 적용 → 배포 순서를 지킨다(1장). 그 전 입출구 서버(V3.1용)는 V3.2 DB에서도 그대로 동작한다. 처리 서비스는 이 칼럼을 쓰지 않아 V3.0 이상이면 그대로 동작한다. 목표 판은 V3.2이고(표시 `user_account.alert_sound_volume`, 필수 칼럼 아님), V3.1 DB는 「migration 023을 적용」, V3.0 DB는 「migration 022·023을 적용」 경고를 낸다(문제는 아님, DevOps D-131~133 뒤 12/08 올림). 다시 만들 때 안내하는 파일은 `schema_V3_2.sql`이다.

V3.1(계획 0107·0062, 2026-12-02): 두 곳 모두 **V3.0 이상**이면 동작한다. 기준 자세 테이블을 쓰지 않으므로 확인하지 않고, 세션의 기준 칸은 있으면 NULL 허용인지만 본다. 처리 서비스는 V3.1을 목표 판으로 보고 V3.0이면 「migration 022를 적용」 경고를 낸다(문제는 아님). 그 전 입출구 서버(V3.0용)는 `baseline_posture`가 없으면 시작하지 않으므로 운영은 **이 백엔드·J3 배포 → 022** 순서를 지킨다(1장).

V3.0(계획 0107, 2026-12-01): 두 곳 모두 **V3.0**으로 확인한다. 입출구 서버는 세션 행의 기준 칸(`monitor_session.baseline_posture_id`)에 NULL을 넣으므로 그 칸이 NOT NULL인 V2.9 DB에서는 시작하지 않는다 — 운영은 021 적용 → 배포 순서를 지킨다(1장). 처리 서비스는 이 칸을 읽지 않고, 시험용 API의 시험 행은 기준 자세 행 없이 기준 칸을 NULL로 넣는다. 칸이 NOT NULL이면 「V2.9 — migration 021을 적용」으로 알리고, 칼럼이 없어도(022 뒤) V3.0으로 본다. V2.9용 두 백엔드는 V3.0 DB에서도 그대로 동작한다.

V2.9(계획 0101 BE, 2026-11-30): 두 곳 모두 **V2.9**로 확인한다. 입출구 서버는 비밀번호 재설정 6자리 코드를 `password_reset_token.code_hash`·`attempt_count`에 두므로 V2.8 DB에서는 시작하지 않는다 — 운영은 020 적용 → 배포 순서를 지킨다(1장). 그 전 입출구 서버(V2.8용)는 V2.9 DB에서도 그대로 동작한다. Compose·통합 시험·FE 동의 시험은 `schema_V2_9.sql`을 읽는다.

| 구성 | 위치 | 시작할 때 DB 확인 | 맞지 않으면 |
|---|---|---|---|
| 입출구 서버 (계정·설정·세션·기록) | `backend/api` — `SchemaVerifier` | 테이블 15개(`SPRING_SESSION` 2개·V3.1에서 지운 `baseline_posture`는 확인하지 않음, `refresh_token`·`social_identity`·`password_reset_token`·`local_credential`·`email_verification_token` 포함), V2.0·V2.1에서 지운 테이블 12개가 남아 있지 않은지, 필수 컬럼 17개(`sound_alert_enabled`, `alert_sound_volume`(V3.2), 붕괴까지 걸린 시간 최소·최대, `user_consent.document_version`, `correction_alert.attempted_at`, `refresh_token`의 토큰 해시·교체·철회 시각, `social_identity.provider_subject`, `password_reset_token`의 `consumed_at`·`code_hash`·`attempt_count`, `local_credential.password_hash`, `email_verification_token`의 `code_hash`·`attempt_count`·`verified_at`), 세션의 `baseline_posture_id`가 있으면 NULL 허용인지(V3.0), V2.4에서 지운 컬럼(`feature_archive.row_count`)이 남아 있지 않은지. V2.7~V2.9 표·칼럼은 V2.9에 늘 있으므로 기능을 켰는지와 관계없이 확인한다(2026-11-23부터 `email_verification_token` 포함 — 링크 방식 019를 적용한 개발 DB는 1장대로 다시 적용) | **시작하지 않는다** — V3.1 DB는 023을, V3.0 DB는 022·023을, V2.9 DB는 021~023을, V2.8 DB는 020~023을, V2.7 DB는 018~023을 적용하고, V2.6 이하 DB는 1장대로 다시 만든다 |
| 처리 서비스 (판정 결과 저장) | `backend/processing` — `ServiceSchemaVerifier` | 테이블 15개, 지운 테이블, 저장에 쓸 컬럼, 판 표시(V2.3 컬럼 ~ V2.8 `local_credential`·`email_verification_token`과 그 `code_hash` — 없으면 「옛 링크 방식 019」로 알림 ~ V2.9 `password_reset_token`의 `code_hash`·`attempt_count` ~ V3.0 `monitor_session.baseline_posture_id`가 NULL 허용이거나 없음 ~ V3.1 `baseline_posture` 테이블과 그 칸이 모두 없음 ~ V3.2 `user_account.alert_sound_volume`. V2.5 표시 `baseline_posture.client_registration_uuid`는 테이블이 있을 때만 본다), 접속 계정의 SELECT·INSERT·UPDATE·DELETE 권한. 시험용 API의 시험 계정은 `local_credential` 없이 넣는다 | 시작은 한다. 시작 로그와 `GET /store/service-db`로 알린다(V3.1이면 경고 「migration 023을 적용」, V3.0이면 경고 「migration 022·023을 적용」, V2.9면 「migration 021·022·023을 적용」, V2.8이면 「migration 020·021·022·023을 적용」, V2.7이면 「migration 018·019·020·021·022·023을 적용」) |

**설정**

| 항목 | 값 |
|---|---|
| 접속 시간대 | `connectionTimeZone=Asia/Seoul` — `backend/api` `application.properties`, `compose.yaml` |
| 기본 판정 정책 | `posegood.default-policy.threshold`·`hold-seconds`·`recover-seconds`·`realert-seconds` (기본 0.7·3·3·60). 6장 시드와 같아야 한다. 가입 때 이 값으로 UK-03에서 찾고, 없으면 넣는다 |
| Compose `db` | **빈 볼륨에서만** `infra/mysql/initdb/10-posegood-schema.sh`가 `schema_V2_9.sql` → 시드를 실행한다(계획 0101 BE부터. 계획 0096 BE 1단계부터 그 전까지는 `schema_V2_8.sql`). `POSEGOOD_DB_INIT_SCHEMA=false`면 건너뛴다. V2.7로 만든 볼륨은 V2.8용 API로 바꿀 때 migration 018·019를 적용하고, V2.8로 만든 볼륨은 V2.9용 API로 바꿀 때 020을 적용한다. V2.6 이하로 만든 볼륨은 지운 뒤 다시 만든다(1장). |

**아키텍처 v5.2 역할 분담과 구현 상태** — 배치 일은 입출구 서버에서 빠졌고, Spark 배치(`bigdata/jobs/`, [bigdata/README.md](../bigdata/README.md), 계획 0085)가 맡는다. 실시간 판정 결과 저장은 [계획 0031](../docs/plans/active/0031-realtime-kafka-transition.md)로 처리 서비스에 옮긴다.

| 일 | 담당 | 상태 (2026-11-09) |
|---|---|---|
| 실시간 판정 결과 저장 (`collapse_event`·`correction_alert`·`excluded_interval`·세션 종료 값) | 지금 입출구 서버(API 안 판정) → 계획 0031 2단계 뒤 처리 서비스만 | 입출구 서버가 쓰는 중. 둘이 함께 쓰지 않도록 전환 시점을 맞춘다 |
| 탈퇴 접수 | 입출구 서버 `auth` | 구현됨. 철회 없음 |
| 탈퇴 최종 삭제·완료 안내 | Spark J3 (매일 04:00) | 구현됨 — 서버 확인·cron 등록(2026-11-01, D-49, PR #93) |
| `daily_stat` 집계 | Spark J2 (매일 00:10, 최근 7일 다시 계산) | 구현됨 — 서버 확인·cron 등록(2026-11-01, D-05, PR #93), 최근 7일 다시 계산(2026-11-08, D-81, PR #100). cron 전 날짜(10/29·10/30)는 11/04에 채움 |
| `feature_archive` 기록 | Spark J1 (매시간 20분) | 구현됨 — 서버 확인·cron 등록(2026-11-01, D-33, PR #93). Kafka 토픽을 읽으므로 실제 사용자 세션은 앱 측정이 Kafka 경로로 바뀐 뒤(D-57)부터 쌓인다. 세션 폴더 하나를 1행으로 기록한다(2026-10-15, 5장) |

- 실시간 판정을 Kafka 경로로 옮기는 단계와 남은 한계는 [계획 0031](../docs/plans/active/0031-realtime-kafka-transition.md)에 둔다.
