# io-api 패키지 경계 정리 (동작 변경 없음)

- 상태: completed (2026-12-07, PR #180 develop 병합 `9b35e578`)
- 담당: DB·BE(Kimyoujin)
- 시작일: 2026-12-03
- 브랜치: `refactor/backend-api-package-boundaries`(develop `c1dbe4ee`에서 만듦)
- 관련: DevOps/BE 공지 「지금 우리 구조는 어떤 아키텍처인가 — 모놀리스 구축 정리」(2026-12-03, 저장소 밖) 5장 DB/BE 요청, 아키텍처 v5 원칙 「패키지끼리는 공개 인터페이스로만」([v5.6 변경 기록](../../design/architecture_v5.6_change_notes.md) v5 줄)

## 문제와 완료 기준

io-api(`backend/api`)는 `account`·`workspace`·`policy`·`session`·`realtime`·`engine` 패키지로 나뉘어 있다(모듈러 모놀리스).
아키텍처 v5 원칙은 「패키지끼리는 공개 인터페이스(서비스)로만 부르고, 다른 패키지의 DAO·테이블은 쓰지 않는다」인데, 2026-12-03 develop(`c1dbe4ee`)에서 아래 세 곳이 어긋난다.

1. `workspace` → `account` 저장소: `WorkspaceService`가 `AccountRepository`·`ConsentRepository`를 바로 쓴다(설정 조회의 선택 동의, 설정 저장).
2. `workspace` → `session` 테이블: `ClosedSessions`가 `monitor_session`·`collapse_event`·`correction_alert`·`excluded_interval`을 SQL로 직접 읽는다(R1 기록 목록, S4 끝난 세션 조회).
3. `policy`에 서비스가 없다: `ThresholdPolicyRepository` 하나뿐이라 `AccountService`·`WorkspaceService`·`SessionService`는 저장소 빈을, `RecordRebuild`·`ClosedSessions`·`SessionRepository`는 저장소 안의 `Values` 타입을 쓴다.

완료 기준:

- `account`·`policy`·`session` 밖에서는 그 패키지의 저장소 클래스(`*Repository`)를 import하지 않는다. `grep`으로 확인한다(아래 검증).
- `session` 밖의 코드 SQL에는 세션 테이블 이름이 없다. `session`의 SQL에는 `threshold_policy`가 없다(아래 결정 2).
- API 응답·DB 쓰기·오류 코드가 그대로다. 기본 시험·MySQL 통합 시험이 시험 코드의 기대값을 바꾸지 않고 통과한다(생성자·타입 이름만 바꾼다).
- 계약(`contracts/`)·DB(`database/`)·FE·처리 서비스(`backend/processing`)는 바꾸지 않는다.

## 범위와 제외

| 구분 | 바꾸는 것 |
|---|---|
| ③ `policy` | 새 `PolicyValues`(공개 record, `ThresholdPolicyRepository.Values`를 그대로 옮김), 새 `ThresholdPolicyService`(공개: `defaultId`·`read`·`resolve`, 기본값 설정 검사도 여기로). `ThresholdPolicyRepository`는 package-private |
| ① `account` | `AccountService`에 공개 메서드 2개: `optionalProfileConsent(owner)`, `updateSettings(owner, profile, rules, alerts)`(사용자 잠금 + 트랜잭션 + 활성 확인 + 프로필·동의 검사 + 정책 찾기/추가 + 저장, 지금과 같은 순서). `AccountRepository.Account`를 `account/Account.java`로 옮김(`requireActive`가 저장소 타입을 밖으로 내보내지 않게) |
| ② `session` | 새 `session/ClosedSessionRows`(공개 조회 컴포넌트): 끝난 세션·사건·알림·제외 구간을 읽어 **세션 경과 ms** 값으로 준다. `workspace/ClosedSessions`는 SQL을 지우고 이걸 불러 `RecordRebuild.view`로 다시 만드는 일만 한다. `RecordRebuild`는 자기 `Episode`·`Span` 대신 `ClosedSessionRows.Episode`·`Span`을 쓴다(같은 모양이라 중복 삭제) |
| `workspace` | `WorkspaceService` 의존: `Json`·`AccountService`·`ThresholdPolicyService`·`RecordHistory`만. `AccountRepository`·`ConsentRepository`·`UserLocks`·`TransactionTemplate` 뺌 |
| 문서 | [개발 상태](../../backend-status.md) 줄(43·50줄 `ClosedSessions` 설명)·변경 이력, `backend/README.md` 패키지 트리(`policy/`·`workspace/`·`session/` 설명 줄) |
| 제외 | `system/SchemaVerifier`(시작할 때 모든 테이블을 검사하는 공통 기능이라 예외로 둠), 처리 서비스, `account` 패키지 안에서 자기 저장소를 쓰는 곳, `EndedSessionViews` 방향(아래 결정 3) |

## 바뀌는 파일

| 파일 | 변경 |
|---|---|
| `policy/PolicyValues.java` | **새로**. `ThresholdPolicyRepository.Values` 내용 그대로(`of`·`ofSeconds`·`policy`, 범위 검사) |
| `policy/ThresholdPolicyService.java` | **새로**. `@Value` 기본 정책과 시작 검사, `defaultId()`·`read(id)`·`resolve(values)`는 저장소에 넘김 |
| `policy/ThresholdPolicyRepository.java` | `public` 빼기, `Values`·기본값 빼기. SQL은 그대로 |
| `account/Account.java` | **새로**. `AccountRepository.Account` record를 옮김 |
| `account/AccountRepository.java` | `Account` 정의를 빼고 새 타입 사용 |
| `account/AccountService.java` | `ThresholdPolicyRepository` → `ThresholdPolicyService`, 공개 메서드 2개 추가 |
| `account/AccountAuthenticationProvider`·`AuthController`·`PasswordResetService`·`SocialLoginService` | `AccountRepository.Account` → `Account`(이름만) |
| `workspace/WorkspaceService.java` | 저장소 4개 대신 `AccountService`·`ThresholdPolicyService` 사용 |
| `workspace/ClosedSessions.java` | SQL 삭제, `ClosedSessionRows` 결과로 `RecordRebuild.view` 호출. `JdbcTemplate` 의존 삭제 |
| `workspace/RecordRebuild.java` | `ThresholdPolicyRepository.Values` → `PolicyValues`, 자기 `Episode`·`Span` 삭제하고 `ClosedSessionRows`의 것 사용 |
| `session/ClosedSessionRows.java` | **새로**. `ClosedSessions.load`의 SQL 4개를 그대로 옮김(정책 JOIN만 빼고 `threshold_policy_id`로 `ThresholdPolicyService.read`) |
| `session/SessionRepository.java` | `SESSION` SQL의 `threshold_policy` JOIN 빼고 `ThresholdPolicyService.read`로 정책 채우기(결정 2) |
| `session/SessionService.java` | `ThresholdPolicyRepository` → `ThresholdPolicyService`, `Values` → `PolicyValues` |
| 시험 `PolicyValuesTest`·`SessionServiceTest`·`RecordRebuildTest`·`PasswordResetServiceTest`·`SocialLoginServiceTest`·`it/MySqlIntegrationTest` | 타입·생성자 이름만. 기대값은 바꾸지 않음 |

## 작업 단계

- [x] 공지 요청과 현재 코드 확인(2026-12-03, develop `c1dbe4ee`)
- [x] 1단계 `policy`: `PolicyValues`·`ThresholdPolicyService` 만들고 모든 사용처 옮기기, 저장소 package-private. `make check-backend`
- [x] 2단계 `account`: `Account` 옮기기, `AccountService` 공개 메서드 2개, `WorkspaceService` 정리. `make check-backend`
- [x] 3단계 `session`: `ClosedSessionRows`로 SQL 옮기기, `SessionRepository` 정책 JOIN 빼기. `make check-backend` + MySQL 통합 시험(R1·S4·기록 재계산이 이 경로를 탐)
- [x] 경계 확인 grep(아래), checkstyle
- [x] `docs/backend-status.md`·`backend/README.md` 갱신
- [x] PR 병합 뒤 계획 completed로(2026-12-07, PR #180)

단계마다 커밋을 나눠(정책 → 계정 → 세션) 리뷰와 되돌리기를 쉽게 한다. PR은 하나.

## 결정과 진행 기록

1. **2026-12-03 범위**: 공지의 세 항목을 모두 한다(사용자 결정). 동작은 바꾸지 않는다 — 12월은 신규 개발 없음.
2. **세션 SQL의 `threshold_policy` JOIN도 뺀다(2026-12-03 사용자 확정, 공지 목록에는 없음)**: 원칙의 「다른 패키지의 테이블은 쓰지 않는다」에 걸린다. 정책 행은 한 번 쓰면 고치지 않으므로 따로 읽어도 값이 같다. 대가는 쿼리 수: 세션 하나 찾을 때 +1, 기록 목록은 +(서로 다른 정책 수, 보통 1~3개, 호출 안에서 기억). 3단계에서 한다.
3. **`EndedSessionViews`는 그대로 둔다**: `session`(S4)이 끝난 세션 결과를 `workspace`의 재계산에 맡기는 인터페이스다. 이번 변경으로 `workspace → session`은 공개 조회(`ClosedSessionRows`)만, `session → workspace`는 이 인터페이스만 쓴다. 재계산(`RecordRebuild.view`)을 `session`으로 옮기면 인터페이스가 없어지지만 범위가 커져서 하지 않는다.
4. **`ClosedSessionRows`는 `SessionService`와 다른 빈**: `SessionService → EndedSessionViews(ClosedSessions)`라서 `ClosedSessions`가 `SessionService`를 주입받으면 생성자 순환이 된다. 그래서 조회만 하는 공개 컴포넌트를 따로 둔다.
5. **다른 저장소의 공개 범위는 바꾸지 않는다**: 컴파일러로 막는 건 `ThresholdPolicyRepository`만 한다(요청 항목 3). 나머지 저장소 7개(`account` 6개, `session`의 `SessionRepository`)는 public 그대로이고, 다른 패키지에서 쓰지 않는 것은 grep 1번으로 확인한다. 그중 4개(`AccountRepository`·`EmailVerificationRepository`·`PasswordResetRepository`·`SocialIdentityRepository`)는 `it` 패키지의 MySQL 통합 시험이 시험 데이터를 만들려고 직접 쓴다. 2026-12-03에 나머지 3개(`ConsentRepository`·`RefreshTokenRepository`·`SessionRepository`)도 package-private으로 바꾸는 안을 검토했지만, 공지 요청 범위를 넘어서 하지 않기로 했다(사용자 결정).

## 검증 계획

- `make check-backend`(Windows: `python tools/dev.py check` 중 BE), `.\backend\gradlew.bat -p backend :api:checkstyleMain`
- MySQL 통합 시험 `-Pmysql-integration`(설정 저장·정책 동시 추가·R1·S4 포함)
- 경계 grep(결과 0줄이어야 함):
  - `grep -rn "account\.\(AccountRepository\|ConsentRepository\)\|policy\.ThresholdPolicyRepository" backend/api/src/main --include=*.java | grep -v "/account/\|/policy/"`
  - `grep -rnE "(FROM|JOIN|INTO|UPDATE) +(monitor_session|collapse_event|correction_alert|excluded_interval)" backend/api/src/main --include=*.java | grep -v "/session/\|SchemaVerifier"`
  - `grep -rnE "(FROM|JOIN|INTO|UPDATE) +threshold_policy\b" backend/api/src/main/java/org/posegood/api/session`
  - (테이블 이름만 찾으면 주석과 `monitor_session.threshold_policy_id` 칸 이름이 걸려서 SQL 모양으로 찾는다.)

## 검증 결과와 남은 한계

- 2026-12-03 1단계(`policy`): `PolicyValues`·`ThresholdPolicyService` 추가, 저장소 package-private, 사용처(본 코드 6개·시험 4개 파일)를 옮김. 기본값 시작 검사 시험은 `ThresholdPolicyService` 생성자로.
  `python tools/dev.py check-backend` — BUILD SUCCESSFUL, 시험 336개 중 실패 0·건너뜀 33(MySQL 통합 등 조건부). checkstyle은 기존과 같은 경고만(줄바꿈 CRLF·기존 파일의 줄 길이), 새로 바꾼 줄의 경고 없음. MySQL 통합 시험(`policyResolveFindsARowAnotherTransactionCommittedFirst` 포함)은 3단계 끝에 함께 돌린다.
- 2026-12-03 2단계(`account`): `AccountRepository.Account` → `account/Account.java`(본 4·시험 3개 파일 이름만), `AccountService.optionalProfileConsent`·`updateSettings` 추가(잠금 → 트랜잭션 → 활성 확인 → 프로필·동의 검사 → 정책 찾기/추가 → 계정 행 변경, 옮기기 전과 같은 순서). `WorkspaceService` 의존은 `Json`·`AccountService`·`ThresholdPolicyService`·`RecordHistory`만.
  경계 grep 1번 0줄. `python tools/dev.py check-backend` — BUILD SUCCESSFUL, 시험 336개 중 실패 0·건너뜀 33. 바꾼 파일의 checkstyle 경고는 `SessionServiceTest`의 기존 줄(84·165 줄 길이, 426·444·459 메서드 이름)뿐. 설정 저장(`PUT /workspace`) 경로의 MySQL 통합 시험은 3단계 끝에 함께.
- 2026-12-03 3단계(`session`): `session/ClosedSessionRows` 추가(옛 `ClosedSessions.load`의 SQL 4개 그대로, 정책 JOIN만 빼고 `threshold_policy_id` → `ThresholdPolicyService.read`, 호출 안에서 ID마다 한 번). `ClosedSessions`는 재계산만, 기준 UUID 계산(`BaselineIds`)은 그대로 여기. `SessionRepository.find`는 JOIN 대신 세션 행을 읽은 뒤 정책을 서비스로 읽음(행을 다 읽은 뒤라 결과 집합 안에서 다른 쿼리를 열지 않음). 계획과 달리 `RecordRebuild.Episode`·`Span`은 지우고 `ClosedSessionRows`의 같은 모양 record를 씀.
  경계 grep 3개 모두 0줄. `python tools/dev.py check-backend` — BUILD SUCCESSFUL, 시험 336개 중 실패 0·건너뜀 33. 바꾼 파일의 새 checkstyle 경고 없음(`RecordRebuildTest` 77줄 길이 초과는 줄을 나눠 고침).
  MySQL 통합 시험 `POSEGOOD_TEST_MYSQL_PASSWORD=… backend/gradlew -p backend :api:test -Pmysql-integration` — `MySqlIntegrationTest` 16·`PasswordResetMySqlIntegrationTest` 9·`AccountMailIntegrationTest` 8, 모두 통과(건너뜀 0). 설정 조회·저장(`accountSettingsAndLoginRemoval`), 정책 동시 추가, 기록 재계산 R1(`measurementWritesTheV2TablesAndRecordsAreRebuilt`), DB에서 S4(`sessionViewAnswersFromTheDatabaseWhenMemoryNeverJudged`), 측정 경로를 지난다.
- 2026-12-03 전체 다시 확인(커밋 `090bb04f`): `python tools/dev.py check` — Python 270개 통과(건너뜀 12, Windows에서는 `PYTHONUTF8=1` 필요 — 없으면 J3 배치 로그의 `—`가 cp949로 안 써져 6개 오류), 추론 pytest 35개 통과, FE vitest 1061개 중 1개 실패(`recordTimezone.test.tsx` — Node 24.14/ICU 78.2가 `ko-KR` 시각을 「AM 12:30」으로 써서 「오전」 기대와 다름. 이 브랜치는 `frontend/`를 바꾸지 않아 develop에서도 같음)로 검사가 멈춤. 그래서 BE는 따로 `backend/gradlew -p backend clean build -Pmysql-integration` — BUILD SUCCESSFUL, api 215·engine 43·processing 78 모두 통과(건너뜀 0, MySQL 통합 포함).
- 2026-12-07 PR #180으로 develop에 병합(`9b35e578`), 계획을 completed로 옮김.
- 남은 한계: 시작 스키마 검사 `system/SchemaVerifier`는 모든 테이블을 읽는다(공통 시작 검사라 예외). 저장소 7개는 public이지만 다른 패키지에서 쓰는 곳은 없다(grep 확인, 결정 5). 그중 4개는 MySQL 통합 시험이 직접 쓴다. 운영 Kafka 경로·실제 서버에서는 확인하지 않았다(동작 변경 없는 리팩터링이라 배포 때 함께 확인).
