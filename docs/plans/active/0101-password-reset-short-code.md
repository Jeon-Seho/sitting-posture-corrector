# 비밀번호 찾기를 메일의 6자리 코드로만 (대문자+숫자)

- 상태: in progress (2026-11-29 방향 확정, **2026-11-30 링크 폐기로 변경**. DB 끝(#152), BE 끝(#154·#155 병합), FE 구현 끝 — 운영 배포 전)
- 담당: DB(유진, sunshine-yj) → BE(유진, Kimyoujin 브랜치) → FE(우진 lellon0403·동욱 klaod-tech). 11/30 변경 결정 동욱
- 시작일: 2026-11-29
- 관련: [ADR 0050](../../decisions/0050-account-email-and-discord-link.md)(계정 메일), [ADR 0017](../../decisions/0017-desktop-app-shell-and-redesign.md) 결정 10(11/30 폐기),
  [계획 0100](../completed/0100-desktop-app-mail-link.md)(데스크톱 앱 재설정 링크, 11/30 하지 않음), [계정 계약](../../../contracts/accounts.md), [계획 0096](0096-account-email-link-and-verification.md)(가입 6자리 코드)

## 한눈에 보기 (모든 파트 먼저 읽기)

**11/29 계획:** 메일에 링크를 그대로 두고, 사람이 입력할 6자리 코드를 함께 보낸다.

**11/30 변경(지금 기준):** **링크를 없애고 6자리 코드만** 보낸다. 웹·데스크톱 앱 모두 비밀번호 찾기 화면에 **이메일 + 6자리**를 넣는다.
입력 형식이 하나라 화면·서버·메일이 단순해지고, 데스크톱 앱 사용자를 브라우저로 넘기는 일(계획 0100)도 필요 없다.

```
메일
  └─ 코드  K7M-4QX   (5분, 틀린 코드 5번까지)

화면(비밀번호 찾기, 한 화면에서 아래로 열림)
  이메일 [          ] [코드 받기]
                 ↓
  메일의 6자리 코드 [          ] [재전송 38초]   4:52
                 ↓ 코드가 맞으면 위 두 줄이 「✓ 이메일 확인됨」 한 줄로 접힘
  새 비밀번호 / 새 비밀번호 확인
  [ 새 비밀번호 저장 ]
```

**세 파트가 같이 봐야 하는 약속:**

| 약속 | 값 |
|---|---|
| 메일 내용 | **6자리 코드만**(링크 없음). 메일에는 `XXX-XXX`로 보임 |
| 코드 글자 | `23456789ABCDEFGHJKMNPQRSTUVWXYZ` 31자(헷갈리는 `0 O 1 I L` 뺌) |
| 입력 정리 | 대문자로 바꾸고 공백·`-`를 뺀 뒤 비교(서버가 한다. 화면도 같은 정리를 해서 보낸다) |
| 시도 횟수 | 메일 하나(행 하나)에 **틀린 코드 5번**. 맞은 확인은 세지 않는다. 5번째 틀리면 그 메일의 코드 무효 → 새 메일 |
| 유효 시간 | **5분**(`posegood.auth.password-reset.lifetime`). 새 메일을 받으면 이전 코드 무효 |
| 다시 요청 | 계정마다 60초(지금과 같음). 화면은 버튼에 남은 초를 보인다 |
| API 본문 | **`{email, code}`** / `{email, code, new_password}`만. `{token}`은 받지 않음(400 `INVALID_CONTRACT`) |
| 틀렸을 때 응답 | **410 `RESET_TOKEN_INVALID`** 하나. 없는 이메일·틀린 코드·만료·5번 초과·사용됨을 구분하지 않는다(가입 여부 노출 방지). 5번째 실패는 화면이 직접 센다 |
| 429 | 응답에 `Retry-After`(초). 화면은 그만큼 「코드 받기」를 막고 남은 초를 보인다 |
| DB | `password_reset_token`의 `code_hash`, `attempt_count`(migration 020, V2.9, **develop 병합됨 #152**). `attempt_count` = 틀린 횟수 |
| 가입 인증 | 원래 코드만 썼다(15분). 화면은 같은 부품으로 바뀜. **11/30 코드 글자도 찾기와 같은 대문자+숫자 6자리로 맞춤, 12/01 유효 시간도 찾기와 같은 5분**(아래 결정 기록) |

## 문제와 완료 기준

- 비밀번호 찾기 메일에 **6자리 대문자+숫자 코드만** 온다. 링크·긴 토큰은 메일에 없다.
- 화면에서 **이메일 + 6자리**로 새 비밀번호를 저장할 수 있다. 소문자·공백·`-`를 섞어 입력해도 된다.
- 같은 메일의 코드를 5번 틀리면 410이고, 새 메일을 받아야 한다. 맞은 확인(validate 1번 + confirm 1번)은 횟수를 쓰지 않는다.
- 코드는 5분 뒤 만료된다.
- 옛 메일의 링크(`#password-reset?token=`)로 들어와도 아무 화면도 열지 않고 주소에서 토큰만 지운다. 데스크톱 앱은 `posegood://`를 등록하지 않는다.

## 범위와 제외

| 파트 | 바꾸는 곳 |
|---|---|
| DB | migration 020·`schema_V2_9.sql`·ERD (끝, #152). 11/30 변경으로 칼럼은 그대로, README 메모 한 줄만 |
| BE | `PasswordResetService`, `PasswordResetRepository`, `PasswordResetController`·`AccountContracts`, `PasswordResetMailer`, 요청 제한 응답, 시험 |
| FE | `features/auth/mailApi.ts`, `MailAccessPage.tsx`, `AccountFlowPreview.tsx`, `app/LocalServiceApp.tsx`, `styles/login.css`, Electron 링크 처리 삭제, 시험 |
| 문서 | `contracts/accounts.md`, ADR 0050 결정 5, ADR 0017 결정 10, 계획 0100, FE 예외 처리 모음·기능 명세·제안서·시나리오 확인표, 인계 문서 |

**제외:** 출처별 요청 제한 수치(15분에 5번). 가입 코드의 글자·길이는 11/30, 유효 시간은 12/01 찾기와 같게 맞췄다(결정 기록).

## 누가 무엇을 (순서대로, 앞 단계가 끝나야 다음 단계를 배포)

순서: **DB(020 적용) → BE 배포 → FE 배포.** FE는 BE가 `{email, code}`를 받기 전에 배포하면 코드 입력이 400이 된다.

### 1. DB — 유진 (끝, #152·#155 병합)

1. migration 020·`schema_V2_9.sql`·ERD·README: develop에 병합됨(11/30, PR #152).
2. 11/30 변경으로 할 일 하나: `database/README.md`의 「칼럼 설명은 실패 횟수지만 API는 시도를 센다」 메모(BE 브랜치 `1fe2392b`)를 지운다. 이제 API도 틀린 횟수만 센다.
3. `token_hash`는 남긴다. 코드 해시가 `SHA-256(token_hash + ":" + 코드)`라 행마다 다른 키 역할을 한다. 링크가 없어져 이 값을 메일에 내보내지 않을 뿐이다. 칼럼을 없앨지는 BE와 정한다(없애면 migration 021).
4. 운영 적용은 BE 배포와 같은 점검 시간에.

### 2. BE — 유진 (끝, #154·#155 병합)

11/29 계획대로 만든 부분(코드 발급·저장, `{email, code}` 확인, V2.9 확인)은 그대로 두고 아래를 바꾼다.

1. **메일에서 링크를 지운다**(`PasswordResetMailer.sendReset`). 본문은 코드와 유효 시간만:

   ```
   PoseGood 비밀번호 찾기 화면에 아래 코드를 입력해 주세요(5분, 5번까지).
   K7M-4QX
   ```

   - `UriComponentsBuilder`로 링크를 만드는 부분과 `POSEGOOD_APP_URL` 의존은 재설정에서 뺀다(다른 곳에서 쓰는지 확인).
2. **`{token}` 본문을 받지 않는다.** `/password-reset/validate`, `/confirm`은 `{email, code}`(+ `new_password`)만. `token`이 있으면 400 `INVALID_CONTRACT`.
3. **틀렸을 때만 센다.** 지금은 비교 전에 `attempt`로 먼저 센다(`PasswordResetRepository.attempt`, 「맞든 틀리든 한 번」). 코드가 맞으면 세지 않도록 바꾼다.
   - 동시에 같은 행으로 여러 요청이 와도 틀린 횟수가 5를 넘지 않게(한 문장 `UPDATE … WHERE attempt_count < 5`로 틀린 경우에만 올림).
   - 5번째 틀리면 `consumed_at`을 채워 그 메일을 무효로 한다(지금과 같음).
4. **유효 시간 5분**: `posegood.auth.password-reset.lifetime` 30m → 5m.
5. **429에 `Retry-After`(초)**: 출처 한도(15분에 5번)에 걸리면 남은 시간을 헤더로 준다. 가입 인증 요청도 같은 `RequestLimiter`라 함께.
6. 410 이유는 지금처럼 나누지 않는다. 5번째 실패는 화면이 센다.
7. 시험:
   - 코드로 validate·confirm 성공, 맞은 확인 뒤 `attempt_count`가 0 그대로
   - 틀린 코드 5번 → 6번째는 맞는 코드도 410
   - `{token}`·`{token, email, code}`·`{}`·`{code}` → 400
   - 5분 지난 코드 410, 새 메일 요청 뒤 이전 코드 410
   - 메일 본문에 링크·43자 토큰이 없음
   - 429 응답에 `Retry-After`
8. 문서: `contracts/accounts.md`(재설정 세 줄, 429 헤더), ADR 0050 결정 5(링크 유지 → 링크 폐기, 틀린 시도만, 5분), `docs/backend-status.md`.

배포 때 이미 보낸 링크 메일은 바로 쓸 수 없게 된다. 유효 시간이 짧아 따로 대비하지 않는다.

### 3. FE — 끝 (`feature/fe-password-reset-code-only`)

PR #148(우진)의 메일 화면 위에서 11/30 변경을 반영했다. #148 병합 뒤 따로 PR로 올린다.

- **링크 잔재 삭제:** `mailRoute`와 `#password-reset?token=`·`#verify-email?token=` 처리, 옛 긴 코드를 `{token}`으로 보내던 부분, 「PoseGood 앱에서 열기」(`features/desktop/appLink.ts`), 로그인 중 링크 안내, Electron `posegood://` 등록·처리(`electron/deep-link.cjs`, `main.cjs`, `scripts/deep-link.test.cjs`).
  옛 링크로 들어오면 화면은 열지 않고 `isOldMailLink`로 주소에서 토큰만 지운다. 설치판 점검(`smoke-packaged-ui.mjs`)도 「옛 링크 → 로그인 화면, 토큰 지워짐」으로 바꿨다.
- **한 화면에서 아래로 열기**(`MailAccessPage`): 이메일 칸 옆 「코드 받기」 → 코드 칸과 남은 시간 → (찾기) 이메일·코드 줄을 「✓ 확인됨」으로 접고 새 비밀번호. 제목은 바뀌지 않아 폼을 다시 그리지 않는다.
  열릴 때는 `motion.css`의 `view-in`(260ms). 움직임 줄이기면 바로 나타난다. 가입 이메일 인증도 같은 부품(코드 확인에서 끝).
- **시간과 횟수:** 「코드 받기」는 보낸 뒤 「재전송 N초」, 60초 뒤 「재전송」. 찾기는 코드 칸 옆에 남은 시간(5:00부터). 가입 코드(15분)는 시간을 보이지 않고 지나면 막기만 한다(11/30 동욱: 15분은 길어 표시가 필요 없음, 가입 유효 시간은 팀 협의 중이라 그대로). 틀린 410마다 「남은 횟수 N번」, 5번이면 코드 칸을 막고 「이 코드는 더 쓸 수 없어요. 재전송을 눌러 새 코드를 받아 주세요.」
  화면을 나갔다 와도 이어지게 이 창 안에서만 기억한다(저장소에 쓰지 않음).
- **오류:** 400을 이메일 형식·비밀번호 규칙·재사용·그 밖(「처음부터 다시」)으로 나눔. 429는 `Retry-After`만큼, 503(메일 발송 실패·메일 꺼짐)은 60초 동안 「코드 받기」를 막고 코드 칸을 열지 않음. 6자리 모양이 아니면 서버에 보내지 않음.
- 개발자 도구 `AccountFlowPreview`: 합성 코드 찾기 `K7M-4QX`·가입 `P3W-9KD`, 「만료 응답」·「발송 실패 응답」·「요청 많음 응답(90초)」.

## 작업 단계

- [x] 방향 결정(2026-11-29): 링크 유지 + 대문자·숫자 6자리 코드, 헷갈리는 글자 제외, 5번 제한
- [x] **방향 변경(2026-11-30): 링크 폐기, 틀린 시도만 5번, 5분, 한 화면 구성**
- [x] 현재 구현 확인(`PasswordResetService`·`Repository`·`Mailer`, 가입 인증의 시도 세기)
- [x] DB: 020·V2.9·ERD (#152 병합), README 메모(#155)
- [x] BE: 11/29 부분(코드 발급·`{email, code}`) — #154 병합
- [x] BE: 11/30 변경(링크 삭제, `{token}` 거절, 틀린 것만, 5분, `Retry-After`) — #155 병합
- [x] ADR 0050 결정 5 고침(#155)
- [x] FE: 11/30 변경 — `feature/fe-password-reset-code-only`
- [ ] 운영: 020 적용 → BE 배포 → FE(Vercel)·새 EXE 배포 → 실제 메일로 확인
- [ ] 결과 기록 뒤 `completed/`로

## 결정과 진행 기록

- **2026-11-29 링크는 유지하고 사람이 입력하는 코드만 짧게.** 웹은 링크 한 번이 가장 쉽고, 앱 사용자는 코드를 직접 입력하면 브라우저를 거치지 않는다. (11/30에 바꿈)
- **숫자 대신 대문자+숫자.** 재설정은 남의 이메일로 시도할 수 있어(가입 코드는 요청한 브라우저에 묶임) 경우의 수가 중요하다.
  틀린 횟수 5번·재발송 60초에서 한 계정을 하루 내내 노리면 최대 1,440통 × 5번 = 7,200번이다.
  숫자 6자리(100만)는 약 0.7%, 31자 6자리(약 8.9억)는 약 0.0008%. 8자리는 입력만 불편해져 6자리로 정했다.
- **헷갈리는 글자 제외**(`0 O 1 I L`): 메일을 보고 옮겨 적을 때 틀리지 않게.
- **이메일 + 코드**(쿠키에 묶지 않음): 휴대폰으로 메일을 보고 PC 앱에 입력해도 되게. 묶지 않는 대신 5번 제한과 410 이유 미구분으로 막는다.
- **410 이유를 나누지 않음**: 「없는 이메일」과 「틀린 코드」가 같아야 가입 여부가 드러나지 않는다.
- 가입 인증 코드(숫자 6자리, 요청한 브라우저 쿠키에 묶임)는 그대로 둔다. 맞출지는 나중에 팀이 정한다. (11/30 맞추기로 함 — 아래)
- **2026-11-29 FE를 PR #148에 합침(우진).** 같은 화면을 두 번 리뷰·배포하지 않으려고 한 PR로 묶었다. 대가: PR #148 병합(= Vercel 배포)은 020 적용과 BE 운영 배포 뒤.
- **2026-11-30 링크 폐기(동욱).** 입력 형식이 「이메일 + 6자리」 하나여야 화면·메일·서버가 맞는다. 링크가 남으면 웹은 링크, 앱은 코드로 갈라지고, 앱으로 넘기는 `posegood://`(계획 0100)·로그인 중 링크 안내 같은 예외가 계속 생긴다. 계획 0100은 하지 않는다.
- **2026-11-30 맞은 확인은 세지 않음(동욱).** 사용자는 「5번 틀리면」으로 이해한다. 맞은 확인까지 세면 실제로 틀릴 수 있는 횟수가 3번이 되어 안내와 어긋난다.
- **2026-11-30 유효 시간 5분(동욱).** 코드를 바로 입력하는 흐름이라 5분이면 충분하다. 노출 시간이 짧을수록 안전하다.
- **2026-11-30 5번째 실패는 화면이 센다.** 서버가 「5번 초과」를 따로 알려 주면 그 이메일이 가입돼 있음이 드러난다. 서버는 410 하나만 주고, 화면이 이 창에서 받은 410을 센다. 서버도 5번째에 그 메일을 무효로 하므로 결과가 같다.
- **2026-11-30 다시 요청 간격은 60초 그대로.** 화면만 30초로 줄이면 서버가 60초 안의 요청을 202로 받고 메일은 보내지 않아, 「보냈어요」와 실제가 어긋난다. 바꾸려면 BE 설정(`resend-interval`)과 함께 바꾼다.
- **2026-11-30 오류마다 다르게(동욱).** 429는 서버가 정한 시간만큼 막고 남은 초를 보인다(지금은 15분 한도에도 60초만 세서 다시 눌러도 429였다). 400은 원인별 문구(전에는 410과 같은 「코드가 맞지 않거나」로 보였다). 503은 「보냈어요」로 넘어간 것처럼 보이지 않게 막는다.
- **2026-11-30 한 화면에서 아래로 열기(동욱).** 해외 대형 서비스(Google·Microsoft·Slack·Notion)는 단계마다 화면을 넘기지만, 그 이유는 계정마다 다음 화면이 갈라지기 때문(회사 로그인·여러 확인 수단)이다. 우리는 확인 수단이 이메일 코드 하나라 갈림길이 없다.
  한 화면에 두면 5분·60초 표시를 함께 볼 수 있고, 다음 할 일이 바로 아래에 나타난다. 확인이 끝난 줄은 접어 높이를 아끼고 「끝났다」를 보인다(앱 최소 창 1180×760에서 스크롤 없음). 덮는 카드는 쓰지 않는다.
- **2026-11-30 BE 후속(유진, #155. FE 동욱 요청서 「비밀번호 찾기: 메일 링크 삭제 · 틀린 코드만 세기 · 5분 · Retry-After」).**
  - 메일은 코드만 담는다(링크·토큰 없음). `token_hash`는 칼럼이 NOT NULL·UNIQUE이고 코드 해시의 행별 키라 계속 만들되 원문은 보내지 않는다. 재설정은 `posegood.auth.app-url`이 필요 없다(설정 자체는 Discord가 씀).
  - 링크 확인·완료 경로를 지우고 본문은 `{email, code}`만 받는다. `{token}`은 모르는 키라 400 `INVALID_CONTRACT`. 오류 코드 `RESET_TOKEN_INVALID`는 FE·계약이 쓰므로 이름을 두고 메시지만 「code」로.
  - 틀린 코드만 센다: 비교를 먼저 하고, 틀렸을 때만 `miss()` 한 문장(`SET consumed_at=IF(attempt_count+1>=5, …), attempt_count=attempt_count+1 … WHERE attempt_count<5 …`)으로 세고 5번째에 소비. MySQL은 SET을 왼쪽부터 계산해 `consumed_at`을 먼저 써야 한다. 행마다 틀릴 수 있는 횟수는 여전히 5번이라 추측 한도는 같다. DB 칼럼 설명이 이미 「실패 횟수」라 migration 없음.
  - 유효 시간 30분 → 5분(`application.properties`·기본값). 가입 인증 15분은 팀 협의 중이라 그대로.
  - 429에 `Retry-After`: `RequestLimiter.admit()`이 남은 시간을 돌려주고(이름 `wait`는 `Object.wait`와 헷갈려 피함), `ApiError.rateLimited`·`ErrorHandler`가 헤더로 싣는다. 가입 인증 같은 주소 60초는 `EmailVerificationRepository.lastIssued`로 남은 초, 잠금 경합(BUSY)이면 60초. CORS `Expose-Headers: Retry-After`. 재설정의 계정별 재발송 60초는 가입 여부를 드러내지 않게 그대로 조용히 202.
  - 배포: BE 먼저(지금 운영 웹은 링크·코드 둘 다 받으니 BE를 먼저 바꿔도 코드 입력은 된다), 그다음 FE `feature/fe-password-reset-code-only`.
- **2026-11-30 가입 인증 코드도 찾기 코드와 같은 대문자+숫자 6자리(FE 요청, 유진 반영, `feature/repo-signup-code-alphanumeric`).** 위 「맞출지는 나중에」를 맞추기로 정했다. 한 화면 부품에서 두 코드의 모양·입력칸·안내가 갈라지지 않고, 경우의 수도 100만에서 약 8.9억으로 늘어난다.
  - BE: `EmailVerificationService`가 `PasswordResetService.newCode()`로 만들고, 확인 때 `normalizeCode()`로 정리(대문자, 공백·`-` 빼기)한다. 정리한 값이 31자 글자 6자가 아니면 410이고 시도로 세지 않는다(찾기와 같음. 전에는 형식이 틀려도 셌다). 메일에는 `K7M-4QX`처럼 가운데 `-`. 저장은 해시뿐이라 DB·migration은 바꾸지 않는다. 유효 시간 15분·5번·재발송 60초는 그대로.
  - FE: `mailCode()`가 두 용도 모두 같은 규칙(`MAIL_CODE_ALPHABET`, `normalizeMailCode`로 이름 바꿈). 가입 코드 칸도 `input-code`·최대 12자·`inputMode="text"`·예시 `K7M-4QX`, 안내는 「메일의 6자리 코드를 확인해 주세요.」 하나. 개발자 도구 합성 가입 코드는 `P3W-9KD`.
  - 배포: 새 BE와 옛 FE는 영문이 섞인 코드를 화면이 보내지 않고, 옛 BE와 새 FE는 0·1이 든 숫자 코드를 화면이 거른다. **운영에서 가입 인증을 켠 상태라면 BE·FE를 같은 때 배포한다**(꺼져 있으면 순서 무관). 배포 순간 이미 받은 숫자 코드는 0·1이 있으면 거절되니 재전송하면 된다.
- **2026-12-01 가입 인증 규칙을 찾기에 맞추기(FE 동욱 요청서 「가입 인증을 비밀번호 찾기에 맞추기」, 유진, `feature/repo-mail-code-rules`).** 두 서비스는 그대로 둔다 — 누구의 코드인지(쿠키 요청 번호 / 이메일 계정)와 맞힌 뒤 할 일(가입 증명 / 비밀번호 변경)이 근본적으로 달라 합치면 분기만 는다. 같아야 하는 규칙만 한곳에 모은다.
  - 코드 규칙을 `MailCode` 한 클래스로(요청 1): 글자 31자·길이 6·틀릴 수 있는 5번·만들기·입력 정리·메일 표시(`K7M-4QX`)·해시 `SHA-256(키 + ":" + 코드)`. 전에는 가입 서비스가 `PasswordResetService`의 static 함수를 빌려 써 한쪽만 고치면 다른 쪽이 모르게 바뀌었다. 해시 식은 옮기기 전과 같고 키도 그대로(찾기 `token_hash`, 가입 요청 번호)라 배포 전에 보낸 코드도 맞는다. 메일 클래스 이름(`PasswordResetMailer` → `AccountMailer`)은 동작이 같고 바뀌는 파일만 늘어 미룬다.
  - 가입 유효 시간 15분 → 5분, 설정값으로(요청 2, FE 의견 (가)): `posegood.auth.email-verification.lifetime=5m`·`resend-interval=60s`(찾기와 같은 생성자 `@Value`). `expires_at` 하나가 코드와 확인 증명의 수명을 함께 정하고 쿠키도 같다 — 받은 때부터 5분 안에 가입까지 끝내야 한다. 증명만 길게 두는 (나)는 고를 곳(`verify()`에서 `expires_at` 늘리기, 쿠키 수명 따로)만 늘고, FE가 코드가 맞으면 바로 가입 요청을 보내 5분을 넘기는 경우는 「먼저 인증하고 정보를 천천히 쓰는」 때뿐이며 그때도 410 → 인증 화면으로 돌아간다(FE 처리됨). 환경변수는 찾기처럼 두지 않는다.
  - 가입도 틀린 코드만 센다(요청 3): 전에는 비교 **전에** 맞든 틀리든 `attempt_count`를 올리고 5에서 조건으로만 막았다(행은 그대로). 이제 찾기처럼 비교 뒤 틀렸을 때만 `miss()` 한 문장으로 세고 5번째에 `consumed_at`을 채운다. 사용자 결과(5번 틀리면 끝, 4번 틀린 뒤 맞히면 통과)는 같다. 얻는 것: `attempt_count`가 두 표에서 같은 「틀린 횟수」, 5번 틀린 요청이 DB에서도 끝난 것으로 보임, 계약 문장이 찾기와 같음. `consumed_at`은 원래 「가입에 씀」이지만 발송 실패 `revoke()`가 이미 무효 표시로 쓰므로 같은 칼럼을 쓴다(가입 `consume()`은 `verified_at IS NOT NULL`을 보므로 섞이지 않음). `miss()`에 `verified_at IS NULL`을 둬 인증을 마친 뒤 들어온 틀린 코드가 확인 증명을 없애지 않게 했다.
  - 대가(받아들임): 비교 뒤에 세므로 한꺼번에 몰아 보낸 확인 요청은 5번보다 많이 비교될 수 있다(전에는 비교 전에 세어 정확히 5번). `/confirm`에는 출처 제한이 없다. 찾기도 이미 같은 구조이고, 경우의 수가 31⁶ ≈ 8.9억이라 몰아 보낸 1,000번도 맞힐 확률은 약 100만분의 1이다. 5번 틀림이 기록된 뒤에는 `consumed_at`이라 정답도 `verify()`가 막는다.

## 검증 결과와 남은 한계

**2026-12-01 가입 인증을 찾기에 맞추기(`feature/repo-mail-code-rules`, Windows, 유진):**
- BE: 로컬 MySQL 8로 `backend/gradlew -p backend build -Pmysql-integration` 통과(api 212개·processing 76개, 건너뜀·실패 0, 바꾼 파일 Checkstyle 경고 없음). `MailCodeTest` 4개(옮긴 규칙 시험 + 표시·해시 식), `EmailVerificationServiceTest` 20개(확인 증명이 코드와 함께 5분에 만료, 맞음은 안 셈, 4번 틀린 뒤 통과, 인증 뒤 틀린 입력은 증명 유지, 5번째 틀림에 끝남), `AccountMailIntegrationTest` 8개(수명 300초·쿠키 `Max-Age=300`, 틀림 1 + 맞음 1 → `attempt_count` 1, 실제 SQL로 5번째 틀림에 `consumed_at`), `PasswordResetServiceTest` 17개 그대로 통과.
== 'reset' &&`) — BE와 같은 때 배포. FE 문서(`fe-feature-spec`·`fe-exception-log`)의 가입 15분도 FE가 고친다. 019의=- FE의 가입 5분·가입 화면 남은 시간 표시·FE 문서는 [계획 0105](../completed/0105-account-mail-presentation.md)에서 반영했다 — BE와 같은 때 배포. 남은 것: 019의=== 'reset' &&`) — BE와 같은 때 배포. FE 문서(`fe-feature-spec`·`fe-exception-log`)의 가입 15분도 FE가 고친다. 019의 `attempt_count` 칼럼 설명(「코드 확인 시도 횟수」)은 다음 migration 때 「틀린 횟수」로.

**2026-11-30 가입 코드 대문자+숫자(`feature/repo-signup-code-alphanumeric`, Windows, 유진):**
- BE: 로컬 MySQL 8로 `backend/gradlew -p backend build -Pmysql-integration` 통과(api 206개·processing 76개, 건너뜀·실패 0, Checkstyle 경고 없음). `EmailVerificationServiceTest` 16개(새로: 형식이 틀린 입력 6가지는 410이지만 시도 0, 소문자·공백·`-` 섞인 입력 통과, 틀린 시도는 형식이 맞는 코드로), `AccountMailIntegrationTest` 7개(틀린 코드를 `222222`로 — 형식이 맞아야 시도로 셈).
- FE: `npx vitest run` 1063개 중 1062개 통과(실패 1개 `recordTimezone`은 이 변경 전부터 — 이 PC에서 「AM」), `tsc -b`·`npm run lint`·`vite build` 통과. 가입 화면에서 `123456`은 보내지 않고 안내, `k7m-4qx`는 `K7M4QX`로 보냄.
- 브라우저(`tools/browser/account-mail.mjs`, 가입 합성 코드 `P3W9KD`·틀린 코드 `222222`로 고침, Vite + Chrome): 4개 모두 PASS(가입 인증 「남은 횟수 4번」 뒤 `p3w-9kd`로 통과, 찾기, Discord, 390·690·1360px 라이트·다크).
- 남은 것: 실제 SMTP 메일 본문(`K7M-4QX` 모양) 확인은 운영 배포 뒤. 운영에서 가입 인증이 켜져 있는지 확인하고, 켜져 있으면 BE·FE를 같은 때 배포.

**2026-11-30 FE(`feature/fe-password-reset-code-only`, Windows):**
- `npx vitest run` 133개 파일 1063개 통과, `tsc -b`·`npm run lint`·`vite build` 통과, `node --test` 스크립트 시험 8개 통과, `smoke-packaged-ui.mjs` 문법 확인.
- 새 시험: 한 화면 흐름(이메일 → 코드 → 접힘 → 새 비밀번호), 이메일 형식 먼저 확인·Enter로 받기, 6자리 모양이 아니면 보내지 않음, 남은 횟수와 5번째 잠금, 60초 뒤 재전송, 5분 만료, 화면을 다시 열어도 남은 시간 이어짐, 429 `Retry-After`·503 막기, 저장 직전 만료, 가입 인증 15분, 400 종류 구분, 옛 링크는 열지 않고 토큰만 지움(로그인 전·로그인 중).
- 브라우저(`tools/browser/account-mail.mjs`를 새 흐름으로 고침, 메일 기능을 켠 Vite + Chrome, 합성 응답): 가입 인증(틀린 코드 「남은 횟수 4번」 뒤 통과), 옛 링크는 로그인 화면만·토큰 지움, 이메일 + `k7m-4qx`로 확인 → 접힘 → 비밀번호 불일치·재사용 거절 → 완료, Discord 연결, 390·690·1360px 라이트·다크에서 넘침 없음 — 4개 모두 PASS. 1360px 라이트·690px 다크 캡처에서 이메일 칸 옆 「재전송 60초」, 코드 줄 오른쪽 5:00을 눈으로 확인했다.
- 시험 중 찾은 것: 렌더 중에 모듈의 Map을 바로 읽으면 남은 시간이 갱신되지 않았다. 화면 값은 상태로 두고 Map은 다시 열 때 이어 받는 데만 쓴다.

- **2026-11-29 FE 구현(BE 배포 전).** `mailApi`에 `ResetProof`(`{token}` | `{email, code}`)·`resetProof()`·`normalizeResetCode()`를 두고 validate·confirm이 본문을 그대로 보낸다.
  화면은 「메일의 6자리 코드」 칸(최대 128자, 보이는 글자만 대문자), 이메일을 모르면 이메일 칸을 함께 보인다. 6자리도 옛 긴 코드(16~128자 base64url)도 아니면 서버에 보내지 않아 5번을 아낀다.
  틀린 코드의 410은 「코드가 맞지 않거나 만료됐어요. 5번 틀리면 새 메일을 받아야 해요.」, 링크는 이전 문구. 개발자 도구 합성 코드 `K7M-4QX`, 5번 틀리면 맞는 코드도 거절.
  확인: vitest 전체 1061개 중 1060 통과(실패 1개 `recordTimezone`은 이 변경 전에도 실패 — 이 PC에서 날짜가 「오전」 대신 「AM」으로 나옴), `tsc -b`·`vite build`·eslint 통과, 개발 서버에서 소문자 입력이 대문자로 보이고 이메일 없이 확인하면 안내가 뜨는 것을 봤다.
  남은 것: 실제 서버와 맞춰 보기는 BE 배포 뒤.
- **2026-11-30 BE 후속 검증(#155, 유진)**(`feature/backend-password-reset-code-only`): `python tools/dev.py check-backend` 통과(Java 시험 280개, 실패 0·MySQL 통합 32개 건너뜀, 바꾼 파일 Checkstyle 경고 없음).
  로컬 MySQL 8로 `backend/gradlew -p backend build -Pmysql-integration` 통과(api 204개·processing 76개, 건너뜀·실패 0). 그중 `PasswordResetMySqlIntegrationTest` 9개: 메일에 링크·43자 토큰 없음, 수명 5분, `miss()` 4번째까지 소비 안 함·5번째 소비, 동시 틀림 12번에 5번만 셈, 4번 틀린 뒤 맞는 확인·완료 성공, `{token}` 400, 출처 한도 429 `Retry-After`.
  `AccountMailIntegrationTest` 7개: 맞은 확인·재사용 400 뒤 `attempt_count` 0, `{token}` 본문 400, HTTP 429에 `Retry-After` 1~900.
  남은 것: 운영 배포 뒤 실제 메일 본문 확인, FE와 맞춰 보기(Vercel 웹에서 `Retry-After` 읽기 포함).

남은 것:
- 실제 서버와 맞춰 보기: #155(BE)가 develop에 병합됐다(11/30). 운영 BE 배포 뒤 Vercel 웹·EXE에서 코드 받기 → 확인 → 저장과 429 `Retry-After` 읽기를 확인한다.
- 실제 SMTP 메일은 운영 배포 뒤.
- 설치판 점검(`npm run test:developer-page`, `smoke-packaged-ui.mjs`)은 EXE가 필요해 돌리지 않았다.
- ~~가입 인증 유효 시간(15분)을 바꿀지는 팀과 이야기 중이다.~~ → 12/01 5분으로 정함(결정 기록). FE 화면의 가입 5분·남은 시간 표시는 [계정 메일 디자인과 공용 이메일 인증](../completed/0105-account-mail-presentation.md)에서 반영했고, BE와 같은 때 배포한다.
