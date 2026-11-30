# 비밀번호 재설정 메일에 6자리 코드 (대문자+숫자)

- 상태: planned (2026-11-29 방향 확정, 구현 전)
- 담당: DB → BE → FE 순서(아래 「누가 무엇을」). 계획 작성 FE
- 시작일: 2026-11-29
- 관련: [ADR 0050](../../decisions/0050-account-email-and-discord-link.md)(계정 메일), [ADR 0017](../../decisions/0017-desktop-app-shell-and-redesign.md) 결정 10,
  [계획 0100](0100-desktop-app-mail-link.md)(데스크톱 앱 재설정 링크, PR #148), [계정 계약](../../../contracts/accounts.md), [계획 0096](0096-account-email-link-and-verification.md)(가입 6자리 코드)

## 한눈에 보기 (모든 파트 먼저 읽기)

**지금:** 비밀번호 찾기 메일에 링크와 「인증 코드」가 있는데, 이 코드는 링크의 토큰(43자)을 그대로 붙인 것이다. 사람이 입력할 수 없어 복사·붙여넣기만 된다.
데스크톱 앱 사용자는 이 때문에 브라우저로 넘어가야 했다.

**바꾼 뒤:** 메일에 **링크는 그대로** 두고, 그 아래 「인증 코드」를 **대문자+숫자 6자리**(예: `K7M-4QX`)로 바꾼다.
사용자는 비밀번호 찾기 화면에 **이메일 + 6자리**를 넣으면 된다(앱·웹 어디서든).

```
메일
  ├─ 링크  https://app.posegood.site/#password-reset?token=<43자>   ← 지금과 같음(웹에서 한 번 누르기)
  └─ 코드  K7M-4QX                                                 ← 새로 바뀜(앱·웹에서 직접 입력)

화면(비밀번호 찾기)
  이메일 입력 → 「메일 받기」 → [이메일 + 6자리 코드] → 「확인」 → 새 비밀번호 두 번 → 「저장」
```

**세 파트가 같이 봐야 하는 약속(이것만 맞으면 따로 해도 꼬이지 않는다):**

| 약속 | 값 |
|---|---|
| 코드 글자 | `23456789ABCDEFGHJKMNPQRSTUVWXYZ` 31자(헷갈리는 `0 O 1 I L` 뺌) |
| 코드 길이 | 6자. 메일에는 `XXX-XXX`로 보이고, 저장·비교는 6자 |
| 입력 정리 | 대문자로 바꾸고 공백·`-`를 뺀 뒤 비교(서버가 한다. 화면도 같은 정리를 해서 보낸다) |
| 틀린 횟수 | 메일 하나(행 하나)에 **5번**. 5번째 틀리면 그 코드와 링크 모두 무효 → 새 메일 |
| 유효 시간 | 링크와 같음: 30분(`posegood.auth.password-reset.lifetime`), 새 메일을 받으면 이전 것 무효 |
| API 본문 | 링크: `{token}` (지금과 같음) / 코드: `{email, code}`. 둘 다 있거나 둘 다 없으면 400 `INVALID_CONTRACT` |
| 틀렸을 때 응답 | 지금과 같은 **410 `RESET_TOKEN_INVALID`**. 없는 이메일·틀린 코드·만료·5번 초과를 구분하지 않는다(가입 여부 노출 방지) |
| DB | `password_reset_token`에 `code_hash`, `attempt_count` 두 칸 추가(migration 020, V2.9) |
| 가입 인증 | 바꾸지 않는다(숫자 6자리 그대로) |

## 문제와 완료 기준

- 비밀번호 찾기 메일에 링크와 **6자리 대문자+숫자 코드**가 함께 온다. 긴 토큰 문자열은 메일 본문에 따로 보이지 않는다(링크 안에만).
- 화면에서 **이메일 + 6자리**로 새 비밀번호를 저장할 수 있다. 소문자·공백·`-`를 섞어 입력해도 된다.
- 같은 메일의 코드를 5번 틀리면 링크·코드 모두 410이고, 새 메일을 받아야 한다.
- 링크로 들어오는 흐름(웹, 데스크톱 앱 `posegood://`)은 지금과 똑같이 동작한다.
- 이 변경 전에 보낸 메일(30분 안)의 긴 코드도 붙여 넣으면 동작한다(배포 전후 30분 동안).

## 범위와 제외

| 파트 | 바꾸는 곳 |
|---|---|
| DB | `database/migrations/020_add_password_reset_code.sql`(새), `database/schema/schema_V2_9.sql`(새), ERD, `database/README.md` |
| BE | `PasswordResetService`, `PasswordResetRepository`, `PasswordResetController`·`AccountContracts`, `PasswordResetMailer`, 시험 |
| FE | `features/auth/mailApi.ts`, `MailAccessPage.tsx`, `AccountFlowPreview.tsx`(개발자 도구), 시험 |
| 문서 | `contracts/accounts.md`, ADR 0050(결정 추가), FE 예외 처리 모음, 인계 문서 |

**제외:** 가입 인증 코드(숫자 6자리 유지), 링크 형식·주소, 데스크톱 앱 `posegood://` 처리(계획 0100 그대로), 출처별 요청 제한 수치.

## 누가 무엇을 (순서대로, 앞 단계가 끝나야 다음 단계를 배포)

순서가 중요하다: **DB(020 적용) → BE 배포 → FE 배포.** BE는 020 칼럼이 없으면 시작하지 못하고, FE는 BE가 `{email, code}`를 받기 전에 배포하면 코드 입력이 400이 된다.
개발은 동시에 해도 된다(위 약속 표만 지키면 된다).

### 1. DB 담당

1. 브랜치: `feature/db-password-reset-code` (develop에서).
2. `database/migrations/020_add_password_reset_code.sql` — 019처럼 머리말(무엇을·왜·되돌리기)을 쓰고:

   ```sql
   SET NAMES utf8mb4;
   ALTER TABLE password_reset_token
     ADD COLUMN code_hash CHAR(64) NULL
       COMMENT '「token_hash:6자리 코드」의 SHA-256(16진수 소문자 64자). 코드 원문은 메일에만 있다. NULL: V2.8 API가 만든 행(링크만)'
       AFTER token_hash,
     ADD COLUMN attempt_count TINYINT UNSIGNED NOT NULL DEFAULT 0
       COMMENT '코드 확인 실패 횟수. API가 한도(5회)에 닿으면 그 행을 무효(consumed_at)로 만든다'
       AFTER code_hash,
     ADD CONSTRAINT ck_password_reset_token_code_hash CHECK (code_hash IS NULL OR CHAR_LENGTH(code_hash) = 64);
   ```

   - 되돌리기(머리말에): API를 V2.8 코드로 되돌린 뒤 `ALTER TABLE password_reset_token DROP CHECK ck_password_reset_token_code_hash, DROP COLUMN attempt_count, DROP COLUMN code_hash;`
   - 기존 행은 `code_hash = NULL`로 남고 링크로만 쓸 수 있다(최대 30분, 다음 날 정리됨). 데이터 이전은 없다.
   - 인덱스는 추가하지 않는다(이메일 → 계정 → 그 계정의 최신 행을 찾는다. 행이 적고 매일 정리됨).
3. `database/schema/schema_V2_9.sql`: V2.8 복사 후 위 두 칸·CHECK를 표에 반영, 머리말 버전 V2.9.
4. ERD(개념·논리) T-53에 두 칸 추가, `database/README.md`의 현재 버전·변경 이력.
5. 검증: 빈 MySQL에 `schema_V2_8.sql` → `020` 적용 결과가 `schema_V2_9.sql`과 같은지(칼럼·CHECK 비교). README에 「V2.8 → V2.9 적용 후 확인」을 018·019처럼 적는다.
   `schema_V2_8.sql`을 읽는 곳을 V2.9로 바꾸는 것은 BE가 한다(아래 BE 7).
6. 운영 적용은 **BE 배포와 같은 점검 시간에**(020만 먼저 적용해도 V2.8 API는 새 칸을 쓰지 않아 문제없음 — 먼저 적용 가능).

### 2. BE 담당

1. 브랜치: `feature/backend-password-reset-code` (develop에서). DB의 020 파일이 develop에 들어온 뒤 통합 시험을 돌린다.
2. 코드 만들기(`PasswordResetService.issue`): 토큰과 함께 코드 6자를 `SecureRandom`으로 31자 글자에서 뽑는다.
   - 저장: `code_hash = sha256(token_hash + ":" + code)` — 행마다 다른 `token_hash`를 섞어 같은 코드라도 해시가 다르게.
   - 링크 토큰·`lastIssued`·`consumeAll`·재발송 60초는 지금과 같다.
3. 메일(`PasswordResetMailer.sendReset`): 마지막 두 줄을 바꾼다.

   ```
   링크를 열 수 없다면 비밀번호 찾기 화면에 이메일과 아래 코드를 입력해 주세요(30분, 5번까지).
   K7M-4QX
   ```

   - 링크에서 토큰을 잘라 붙이던 줄(`link.substring(...)`)은 지운다. 메서드 인자에 `code`를 더한다.
4. API(`/auth/password-reset/validate`, `/confirm`): 본문을 둘 중 하나로 받는다.
   - `{token}` / `{token, new_password}` — 지금과 같은 처리.
   - `{email, code}` / `{email, code, new_password}` — 새 처리:
     1. `code` 정리: 대문자, 공백·`-` 제거. 31자 글자 6자가 아니면 410(시도로 세지 않음).
     2. `email` 정리(`AccountService.normalize`) → 계정 → 그 계정의 **아직 쓰지 않았고 만료 전인 가장 최근 행**. 없으면 410.
     3. 시도 세기(가입 인증의 `EmailVerificationRepository.attempt`와 같은 방식, 한 문장으로 원자적으로):
        `UPDATE password_reset_token SET attempt_count=attempt_count+1 WHERE password_reset_token_id=? AND attempt_count<5 AND consumed_at IS NULL AND expires_at>?`
        → 0행이면 410.
     4. `MessageDigest.isEqual`로 `code_hash` 비교. 틀리면 410, 이때 `attempt_count`가 5가 됐으면 `consumed_at`을 채워 링크까지 무효로 한다.
     5. 맞으면: validate는 204(소비하지 않음 — 지금 링크와 같음), confirm은 지금의 링크 완료와 같은 경로(`consume` → 비밀번호 저장 → `consumeAll` → 로그인 끊기).
     - 맞은 시도도 1회로 센다(validate 1 + confirm 1 = 2). 5회 안에 충분하다.
   - 둘 다 있거나 둘 다 없거나 `code`만 있고 `email`이 없으면 400 `INVALID_CONTRACT`(`ApiError.badRequest`).
   - 본문 레코드(`AccountContracts`): `MailToken`·`PasswordResetConfirm`의 `token`에서 `@NotBlank`를 빼고(`@Size(max = 128)`만),
     `email`(`@Email @Size(max = 254)`, 없어도 됨)·`code`(`@Size(max = 16)`, 없어도 됨)를 더한다. 둘 중 하나만 있는지는 서비스에서 확인한다.
   - 응답 코드·`RESET_TOKEN_INVALID`·`PASSWORD_REUSED`·`INVALID_PASSWORD`는 지금과 같다. 410 이유는 구분하지 않는다.
   - 비밀번호 재사용(400)일 때 링크와 같이 소비를 되돌려 다시 시도할 수 있게 한다(지금 동작 유지). 시도 횟수는 되돌리지 않는다.
5. 시험(`AccountMailIntegrationTest` 등, 메일은 지금처럼 가짜):
   - 코드로 validate·confirm 성공 / 소문자·공백·`-` 섞어도 성공
   - 틀린 코드 5번 → 6번째는 맞는 코드도 410, 같은 메일의 링크도 410
   - 없는 이메일·다른 계정 이메일 + 맞는 코드 → 410
   - 새 메일 요청 뒤 이전 코드 410
   - 본문 `{token, email, code}`·`{}`·`{code}` → 400
   - V2.8 행(`code_hash` NULL)은 링크로 되고 코드로는 410
   - 메일 본문에 43자 토큰이 링크 밖에 따로 나오지 않음
6. `contracts/accounts.md`의 재설정 세 줄(50·51·70행 근처)을 위 본문·규칙으로 고친다.
7. `schema_V2_8.sql`을 읽는 곳을 `schema_V2_9.sql`로 바꾼다(2026-11-29 기준 `git grep -l schema_V2_8`):
   `backend/api/.../system/SchemaVerifier.java`(필수 칼럼에 `password_reset_token.code_hash`·`attempt_count` 추가, 문구 V2.9),
   `backend/api/src/test/.../it/DisposableDatabase.java`, `backend/processing/.../ServiceSchemaVerifier.java`(+ 시험),
   `infra/mysql/initdb/10-posegood-schema.sh`, `tools/test_mysql.py`, `frontend/src/features/auth/consents.test.ts`, `backend/README.md`.
   이 API는 V2.8 DB에서 시작하지 않으므로 운영은 **020 적용 → 배포** 순서를 지킨다.
8. 운영: 설정값 추가 없음.

### 3. FE 담당 (2026-11-29 PR #148에 합침)

1. 브랜치: `feature/frontend-desktop-app-link`(PR #148). 처음에는 `feature/frontend-password-reset-code`로 따로 만들었다가 한 PR로 합쳤다(아래 결정 기록).
2. `mailApi.ts`: `validate`·`reset`이 `{token}` 또는 `{email, code}`를 받게 한다(본문 그대로 보냄). 410 문구를
   「코드가 맞지 않거나 만료됐어요. 5번 틀리면 새 메일을 받아야 해요.」로(링크는 지금 문구 유지).
3. `MailAccessPage.tsx` 재설정 「코드」 단계:
   - 칸 이름 「메일의 6자리 코드」, `maxLength`는 128 그대로(옛 메일의 긴 코드 붙여넣기 대비), `autoCapitalize="characters"`, `inputMode="text"`, 입력하면서 대문자로 보이게.
   - 이메일이 비어 있으면(「이미 받은 링크·인증 코드 입력」으로 바로 온 경우) 같은 단계에 이메일 칸을 함께 보인다. 요청 단계에서 왔으면 그 이메일을 쓴다.
   - 보낼 때: 정리한 값이 6자면 `{email, code}`, 16자 이상 base64url이면 옛 메일의 긴 코드로 보고 `{token}`(배포 전후 30분 대비). 그 밖은 서버에 보내지 않고 「메일의 6자리 코드를 입력해 주세요.」
   - 링크로 들어온 흐름(`#password-reset?token=`)·데스크톱 앱 버튼은 바꾸지 않는다.
4. 요청 뒤 안내: 「…메일의 링크를 열거나, 이 화면에 메일의 6자리 코드를 입력해 주세요. 메일이 보이지 않으면 스팸함도 확인해 주세요.」
5. 개발자 도구 `AccountFlowPreview`: 합성 코드 `K7M4QX`, 「5번 틀림」 확인.
6. 시험: 코드 정리(소문자·`-`·공백), 이메일 칸 보이기, 긴 코드 → `{token}`, 410 문구.
7. 문서: FE 예외 처리 모음 A-2 문구, [이메일 인증 인계](../../design/email-account-handoff.md) 3절, ADR 0017 결정 10에 「앱 사용자는 코드로도」 한 줄.

## 작업 단계

- [x] 방향 결정(2026-11-29): 링크 유지 + 대문자·숫자 6자리 코드, 헷갈리는 글자 제외, 5번 제한
- [x] 현재 구현 확인(`PasswordResetService`·`Repository`·`Mailer`, 가입 인증의 시도 세기)
- [x] DB: 020·V2.9·ERD (PR #152)
- [x] BE: 코드 발급·메일·API·시험·계약 (PR #154). 11/30 후속 — 링크 삭제·틀린 코드만 세기·5분·429 `Retry-After`(`feature/backend-password-reset-code-only`)
- [x] FE: 화면·시험·문서 — **PR #148에 합침**(`feature/frontend-desktop-app-link`). **BE 운영 배포 전에는 PR #148을 병합하지 않는다**(develop 병합 = Vercel 배포, 코드 입력이 400이 됨)
- [x] ADR 0050에 결정 추가(BE PR에서, 11/30 링크 삭제로 결정 5 고침)
- [ ] 운영: 020 적용 → BE 배포 → FE(Vercel) 배포 → 실제 메일로 확인
- [ ] 결과 기록 뒤 `completed/`로

## 결정과 진행 기록

- **2026-11-29 링크는 유지하고 사람이 입력하는 코드만 짧게.** 웹은 링크 한 번이 가장 쉽고, 앱 사용자는 코드를 직접 입력하면 브라우저를 거치지 않는다.
  계획 0100의 `posegood://` 넘기기는 그대로 둔다(링크를 누른 앱 사용자용).
- **숫자 대신 대문자+숫자.** 재설정은 남의 이메일로 시도할 수 있어(가입 코드는 요청한 브라우저에 묶임) 경우의 수가 중요하다.
  틀린 횟수 5번·재발송 60초에서 한 계정을 하루 내내 노리면 최대 1,440통 × 5번 = 7,200번이다.
  숫자 6자리(100만)는 약 0.7%, 31자 6자리(약 8.9억)는 약 0.0008%. 8자리는 입력만 불편해져 6자리로 정했다.
- **헷갈리는 글자 제외**(`0 O 1 I L`): 메일을 보고 옮겨 적을 때 틀리지 않게.
- **이메일 + 코드**(쿠키에 묶지 않음): 휴대폰으로 메일을 보고 PC 앱에 입력해도 되게. 묶지 않는 대신 5번 제한과 410 이유 미구분으로 막는다.
- **410 이유를 나누지 않음**: 「없는 이메일」과 「틀린 코드」가 같아야 가입 여부가 드러나지 않는다.
- 가입 인증 코드(숫자 6자리, 요청한 브라우저 쿠키에 묶임)는 그대로 둔다. 맞출지는 나중에 팀이 정한다.
- **2026-11-30 BE 후속(FE 동욱 요청서 「비밀번호 찾기: 메일 링크 삭제 · 틀린 코드만 세기 · 5분 · Retry-After」).**
  - 메일은 코드만 담는다(링크·토큰 없음). `token_hash`는 칼럼이 NOT NULL·UNIQUE이고 코드 해시의 행별 키라 계속 만들되 원문은 보내지 않는다. 재설정은 `posegood.auth.app-url`이 필요 없다(설정 자체는 Discord가 씀).
  - 링크 확인·완료 경로를 지우고 본문은 `{email, code}`만 받는다. `{token}`은 모르는 키라 400 `INVALID_CONTRACT`. 오류 코드 `RESET_TOKEN_INVALID`는 FE·계약이 쓰므로 이름을 두고 메시지만 「code」로.
  - 틀린 코드만 센다: 비교를 먼저 하고, 틀렸을 때만 `miss()` 한 문장(`SET consumed_at=IF(attempt_count+1>=5, …), attempt_count=attempt_count+1 … WHERE attempt_count<5 …`)으로 세고 5번째에 소비. MySQL은 SET을 왼쪽부터 계산해 `consumed_at`을 먼저 써야 한다. 행마다 틀릴 수 있는 횟수는 여전히 5번이라 추측 한도는 같다. DB 칼럼 설명이 이미 「실패 횟수」라 migration 없음.
  - 유효 시간 30분 → 5분(`application.properties`·기본값). 가입 인증 15분은 팀 협의 중이라 그대로.
  - 429에 `Retry-After`: `RequestLimiter.admit()`이 남은 시간을 돌려주고(이름 `wait`는 `Object.wait`와 헷갈려 피함), `ApiError.rateLimited`·`ErrorHandler`가 헤더로 싣는다. 가입 인증 같은 주소 60초는 `EmailVerificationRepository.lastIssued`로 남은 초, 잠금 경합(BUSY)이면 60초. CORS `Expose-Headers: Retry-After`. 재설정의 계정별 재발송 60초는 가입 여부를 드러내지 않게 그대로 조용히 202.
  - 배포: BE 먼저(지금 운영 웹은 링크·코드 둘 다 받으니 BE를 먼저 바꿔도 코드 입력은 된다), 그다음 FE `feature/fe-password-reset-code-only`.

## 검증 결과와 남은 한계

계획 단계라 실행한 검증은 없다. 각 파트의 검증은 위 「누가 무엇을」의 시험 목록이 완료 기준이다.

남은 질문(구현 전에 정하면 좋음, 정하지 않으면 위 기본값으로 진행):
- 코드 확인에 출처(IP)별 제한을 더 둘지 — 기본값: 두지 않음(행마다 5번 + 재발송 60초로 충분).
- 유효 시간을 30분에서 15분으로 줄일지 — 기본값: 링크와 같은 30분.
- **2026-11-29 FE 구현(BE 배포 전).** `mailApi`에 `ResetProof`(`{token}` | `{email, code}`)·`resetProof()`·`normalizeResetCode()`를 두고 validate·confirm이 본문을 그대로 보낸다.
  화면은 「메일의 6자리 코드」 칸(최대 128자, 보이는 글자만 대문자), 이메일을 모르면 이메일 칸을 함께 보인다. 6자리도 옛 긴 코드(16~128자 base64url)도 아니면 서버에 보내지 않아 5번을 아낀다.
  틀린 코드의 410은 「코드가 맞지 않거나 만료됐어요. 5번 틀리면 새 메일을 받아야 해요.」, 링크는 이전 문구. 개발자 도구 합성 코드 `K7M-4QX`, 5번 틀리면 맞는 코드도 거절.
  확인: vitest 전체 1061개 중 1060 통과(실패 1개 `recordTimezone`은 이 변경 전에도 실패 — 이 PC에서 날짜가 「오전」 대신 「AM」으로 나옴), `tsc -b`·`vite build`·eslint 통과, 개발 서버에서 소문자 입력이 대문자로 보이고 이메일 없이 확인하면 안내가 뜨는 것을 봤다.
  남은 것: 실제 서버와 맞춰 보기는 BE 배포 뒤.
- **2026-11-29 FE를 PR #148에 합침(FE 결정).** 따로 두면 #148(앱 링크·문구)은 먼저 나갈 수 있었지만, 같은 화면(`MailAccessPage`)을 두 번 리뷰·배포하지 않으려고 한 PR로 묶었다.
  대가: **PR #148 병합(= Vercel 배포)은 020 적용과 BE 운영 배포 뒤**로 미뤄진다. 그 전에 병합하면 코드 입력이 400이 된다(링크·앱 넘기기는 정상).
- **2026-11-30 BE 후속 검증**(`feature/backend-password-reset-code-only`): `python tools/dev.py check-backend` 통과(Java 시험 280개, 실패 0·MySQL 통합 32개 건너뜀, 바꾼 파일 Checkstyle 경고 없음).
  로컬 MySQL 8로 `backend/gradlew -p backend build -Pmysql-integration` 통과(api 204개·processing 76개, 건너뜀·실패 0). 그중 `PasswordResetMySqlIntegrationTest` 9개: 메일에 링크·43자 토큰 없음, 수명 5분, `miss()` 4번째까지 소비 안 함·5번째 소비, 동시 틀림 12번에 5번만 셈, 4번 틀린 뒤 맞는 확인·완료 성공, `{token}` 400, 출처 한도 429 `Retry-After`.
  `AccountMailIntegrationTest` 7개: 맞은 확인·재사용 400 뒤 `attempt_count` 0, `{token}` 본문 400, HTTP 429에 `Retry-After` 1~900.
  남은 것: 운영 배포 뒤 실제 메일 본문 확인, FE와 맞춰 보기(Vercel 웹에서 `Retry-After` 읽기 포함).
