# 계정·기준 자세·저장 API v2

현재 MySQL [DB V2.6](../database/README.md) 계정 앱의 계약이다. 프론트 `/api/…`는 API `/…`로 전달된다(주소에 버전 없음, 2026-11-09).
v1의 가입·workspace·세션 생성 형식과 호환되지 않아 별도 경로를 쓴다. 기존 v1 계정 경로는 제공하지 않는다.
측정은 WebSocket([계약](realtime/README.md), [ADR 0021](../docs/decisions/0021-app-sends-information-server-judges.md))로 한다. WebSocket v1은 서버에서 지웠다. HTTP 특징 요청(S2 `POST /sessions/{id}/features`)·기록 저장(R2 `POST /records`)·세션 메타데이터(S5)·세션 삭제(S6)는 앱이 쓰지 않아 2026-10-28 지웠다([계획 0062](../docs/plans/active/0062-remove-unused-apis.md)).

## 인증

로그인은 access 토큰(JWT, 30분)과 refresh 토큰(14일)이다(2026-10-27, [ADR 0031](../docs/decisions/0031-jwt-access-refresh-login.md)).
access 토큰은 가입·로그인·갱신 응답의 `access_token`으로 받고 `Authorization: Bearer`로 보낸다. 서버는 저장하지 않는다.
refresh 토큰은 HttpOnly·SameSite=Lax 쿠키 `posegood_refresh`로만 오고, `POST /auth/refresh`로 새 토큰을 받는다(쓸 때마다 바뀜).
HTTPS에서는 `POSEGOOD_COOKIE_SECURE=true`. CSRF 토큰은 없다(`GET /auth/csrf` 삭제).
보호 요청은 로그인으로 확인한 10진 문자열 `user_id`를 `X-PoseGood-User-Id`에 붙인다.
다른 탭의 계정 변경은 `409 AUTH_CHANGED`, 미인증·만료 401, 타인 세션 404다.
이 헤더는 인증 수단이 아니다. 응답에 비밀번호·토큰·SQL·입력 자료를 노출하지 않는다.
`503 ACCOUNT_BUSY`, `SESSION_BUSY`, `STORAGE_UNAVAILABLE`은 같은 본문으로 재시도한다.
메일 요청의 `429 RATE_LIMITED`(재설정 출처 한도, 가입 인증 출처 한도·같은 주소 60초)는 `Retry-After`(다시 요청할 수 있기까지 남은 초, 1 이상)를 함께 준다.
다른 출처 화면도 읽을 수 있게 CORS `Access-Control-Expose-Headers: Retry-After`를 둔다(2026-11-30, [계획 0101](../docs/plans/active/0101-password-reset-short-code.md)).

## 계정과 동의

| 경로 | 요청과 결과 |
| --- | --- |
| `POST /auth/register` | `{email,password,profile,consents}` → `{user_id,email,profile,today,access_token,token_type,expires_in}` + refresh 쿠키 |
| `POST /auth/login` | `{email,password}` → 가입과 같은 응답 + refresh 쿠키. 탈퇴 대기 계정은 `403 ACCOUNT_CLOSED` |
| `POST /auth/refresh` | refresh 쿠키 → `{user_id,access_token,token_type,expires_in,today}` + 새 refresh 쿠키. 실패 401(쿠키 지움) |
| `GET /auth/me` | 사용자 |
| `POST /auth/logout` | refresh 쿠키 철회·삭제 → 204. access 토큰은 만료까지 남음 |
| `DELETE /auth/account` | 본문 없음 → 204, 탈퇴 접수. 비밀번호를 확인하지 않는다(2026-11-17, BE-25 — 로그인 상태만으로 받고 실수는 앱 확인 창이 막음). 옛 앱의 `{password}` 본문은 무시한다 |

비밀번호 변경은 메일 코드 재설정(아래 `/auth/password-reset/*`)으로 한다. 현재 비밀번호로 바꾸던 `PUT /auth/password`는 앱이 부르지 않아 2026-12-01에 지웠다.

사용자 응답의 `today`는 서버 기준 오늘 날짜(KST `YYYY-MM-DD`)다(2026-10-27, BE-6).
`profile`은 `{name,age,occupation}`. 이름 1..30자 필수, 나이 `null` 또는 정수 14..120,
직업 `null` 또는 공백이 아닌 1..80자다. 나이·직업은 선택 동의가 있어야 입력할 수 있다.
새 비밀번호는 최소 12자·최대 UTF-8 72바이트. 이메일은 검증 후 공백 제거·소문자로 정규화한다.

`consents`는 `{type,document_version}` 배열. 문서 버전은 [service-v2](consent-documents.md).
필수 `TERMS`, `ACCOUNT_INFO`, `POSE_COORDINATES`, `MEASUREMENT_RECORD`, `AGE_14_OVER`를 모두 명시한다.
`OPTIONAL_PROFILE`은 선택이며 미동의 항목은 보내지 않는다. 누락·중복·알 수 없는 종류·다른 버전은 400.
계정과 동의 행은 하나의 트랜잭션이다. 동의 시각은 서버 KST다.
선택 철회는 기존 동의의 `withdrawn_at`과 계정의 `age=NULL,occupation=NULL`을 같은 트랜잭션으로 처리한다.
재동의는 새 행이며, 동일 상태의 반복 요청은 행을 추가하지 않는다. 필수 철회는 탈퇴로 처리한다.
V2.2 기존 계정의 과거 동의 시각은 만들어 넣지 않는다. 개정 약관의 일괄 재동의 화면은 후속 범위다.

## Discord 로그인·비밀번호 재설정 (2026-11-11, 기본 꺼짐)

둘 다 서버 설정 전에는 `404 SOCIAL_DISABLED`·`404 PASSWORD_RESET_DISABLED`다. 설정·표는 [인계](../docs/design/social-login-password-reset-handoff.md)를 따른다.
비밀번호를 메일로 보내거나 임시 비밀번호를 만들지 않는다. 소셜 콜백 주소에는 로그인 토큰을 싣지 않는다. 재설정 메일에는 링크 없이 6자리 코드만 담는다(2026-11-30).

| 경로 | 요청과 결과 |
| --- | --- |
| `POST /auth/password-reset/requests` | `{email}` → 202(가입 여부와 관계없이 같음). 형식 오류 400, 출처 한도(15분에 5번) 429 + `Retry-After`. 가입된 정상 계정이면 5분짜리 6자리 코드(`XXX-XXX`)만 담은 메일(링크 없음). 계정별 재발송 간격 60초 안의 요청도 같은 202이고 메일은 없다. 새 발급 시 이전 코드 무효 |
| `POST /auth/password-reset/confirm` | `{email,code,new_password}` → 204. 그 사용자의 refresh 토큰 모두 철회, 실시간 연결 닫음, 자동 로그인 없음. 비밀번호 규칙 400 `INVALID_PASSWORD`(코드를 확인하기 전에 봄), 기존 비밀번호 재사용 400 `PASSWORD_REUSED`(소비는 되돌려 다시 시도 가능), 무효·만료·사용됨·코드 틀림·5번 틀림 410 `RESET_TOKEN_INVALID`(이유 구분 없음). `email`·`code`가 없거나 비었거나 `token` 등 모르는 키가 있으면 400 `INVALID_CONTRACT` |
| `POST /auth/social/{provider}/login` | `{provider}`는 `discord`·`kakao`·`google`·`github`(지금 켜지는 것은 discord, 나머지는 404 `SOCIAL_DISABLED`). 로그인 없음 → `{authorize_url}` + 대기 쿠키 `posegood_social`(10분). 앱은 그 Discord 주소로 이동 |
| `POST /auth/social/{provider}/link` | Bearer → 가입과 같음(연결용). 이미 연결 409 `SOCIAL_ALREADY_LINKED` |
| `GET /auth/social/{provider}/callback` | 제공자가 돌려보냄(시작한 제공자와 경로가 다르면 `expired`) → 302 `<app>#social-result?status=` 또는 `<app>#social-signup`, 기존 이메일 충돌이면 `<app>#social-link` + `posegood_social_link` HttpOnly 쿠키(10분). `signed-in`이면 refresh 쿠키를 준다. 그 밖의 상태: `linked`·`link-required`(같은 이메일 계정 있음, 자동 연결 안 함)·`email-required`·`in-use`·`closed`·`cancelled`·`expired`·`failed` |
| `GET /auth/social/signup` | 가입 대기 쿠키 `posegood_social_signup`(15분) → `{provider,email,suggested_name}`. 만료 410 `SOCIAL_SIGNUP_EXPIRED` |
| `POST /auth/social/signup` | `{profile,consents}`(이메일·비밀번호 없음, 동의 규칙은 가입과 같음) → 가입과 같은 응답 + refresh 쿠키. 비밀번호 없는 계정이 된다 |
| `GET /auth/social` | Bearer → `{password_set,providers:[{provider,available,linked,linked_at}]}` — 네 제공자를 화면 순서(discord·kakao·google·github)로 항상 돌려준다. 준비 중은 `available=false` |
| `DELETE /auth/social/{provider}` | Bearer → 204. 비밀번호도 다른 연결도 없으면 409 `LAST_LOGIN_METHOD`, 연결 없음 404 `SOCIAL_NOT_LINKED` |

**재설정 6자리 코드 (2026-11-30, [계획 0101](../docs/plans/active/0101-password-reset-short-code.md), DB V2.9)** — 웹·데스크톱 앱 모두 「이메일 + 6자리 코드」 하나로 재설정한다. 처음(#154)에는 메일 링크와 코드를 함께 보냈으나 같은 날 링크를 없앴다(FE 요청).

- 본문은 `{email, code}`다(`/validate`·`/confirm` 공통, `/confirm`은 `new_password`도). 둘 중 하나라도 없거나 비었으면(공백만 포함) 400 `INVALID_CONTRACT`. 없앤 링크의 `token`을 포함해 모르는 키, 문자열이 아닌 값도 400이다.
- 코드 글자는 `23456789ABCDEFGHJKMNPQRSTUVWXYZ` 31자(`0 O 1 I L` 없음) 중 6자다. 서버는 대문자로 바꾸고 공백·`-`를 모두 뺀 뒤 비교한다(`code`는 16자까지 받음). 정리한 값이 31자 글자 6자가 아니면 410이고 틀린 횟수로 세지 않는다.
- 가입과 재설정은 같은 코드 규칙(`MailCode`)을 쓰고, 유효 시간은 각자 설정값(`posegood.auth.password-reset.lifetime`·`posegood.auth.email-verification.lifetime`, 둘 다 5분)이다.
- 이메일로 계정을 찾고, 그 계정의 아직 쓰지 않은 최신 메일 하나와만 비교한다. **틀린 코드만** 세며 메일 하나에 5번까지다. 5번째로 틀리면 그 메일의 코드는 무효가 된다. 맞은 확인(`/validate`·`/confirm`)과 비밀번호 재사용(400)으로 롤백된 완료는 세지 않는다. 그래서 4번 틀린 뒤 맞히면 확인과 저장이 모두 된다.
- 실패는 없는 이메일·틀린 코드·만료·5번 틀림·이미 사용을 구분하지 않고 410 `RESET_TOKEN_INVALID`다(「5번 초과」를 따로 알리면 가입 여부가 드러나므로 남은 횟수는 화면이 센다). 다른 사람이 내 이메일로 5번 틀리면 내 메일의 코드도 무효가 되어 새 메일을 요청해야 한다(알고 받아들임, IP별 제한은 두지 않음).

### 가입 이메일 인증·충돌 계정 연결 (2026-11-16, 선택 활성화)

서버 `POSEGOOD_EMAIL_VERIFICATION_ENABLED=true`일 때 일반 가입은 해당 브라우저의 이메일 인증 증명이 필요하다.
기본 꺼짐 상태의 기존 가입·로그인 계약은 유지한다. 프론트와 서버의 활성화·전환 순서는 [이메일 인계](../docs/design/email-account-handoff.md)를 따른다.

| 경로 | 요청과 결과 |
| --- | --- |
| `POST /auth/email-verification/requests` | `{email}` → 202 + HttpOnly `posegood_email_verification`. 서버가 6자리 코드(재설정과 같은 31자 글자, 메일에는 `K7M-4QX`처럼 표시)를 생성해 SMTP로 발송. 5분(찾기와 같음, 2026-12-01 15분에서 바꿈 — 코드와 확인 증명·쿠키가 같은 수명이라 받은 때부터 5분 안에 가입까지 끝내야 한다. 넘기면 가입 410 `EMAIL_VERIFICATION_REQUIRED`), 주소당 60초 재발송(같은 주소 동시 요청도 하나만 발송), 출처당 15분 5회. 발송 요청 실패 503(그 코드는 무효, 재발송 간격에는 들어감), 제한 429 + `Retry-After`(같은 주소면 남은 재발송 시간, 출처 한도면 가장 오래된 요청이 15분 창을 벗어날 때까지) |
| `POST /auth/email-verification/confirm` | 같은 쿠키 + `{token}` → 204. `token`은 재설정 코드와 같이 대문자로 바꾸고 공백·`-`를 뺀 뒤 비교한다. 정리한 값이 31자 글자 6자가 아니면 410이고 횟수로 세지 않는다(2026-11-30, 숫자 6자리에서 바꿈). **틀린 코드만** 세며 요청 하나에 5번까지다. 5번째로 틀리면 그 요청의 코드는 무효가 된다(맞는 코드도 410). 맞은 확인은 세지 않아 4번 틀린 뒤 맞히면 통과한다(2026-12-01 찾기와 같게, 전에는 맞은 확인도 셌다). 잘못된 코드/만료/대기 없음/이미 확인함은 410 `EMAIL_VERIFICATION_REQUIRED` |
| `POST /auth/register` | 기능이 켜졌으면 같은 이메일의 인증 쿠키를 검사하고 가입 성공 때 한 번 소비(가입이 실패하면 소비하지 않아 같은 쿠키로 다시 시도). 미인증·이메일 변경·소비됨·만료는 410 `EMAIL_VERIFICATION_REQUIRED` |
| `POST /auth/password-reset/validate` | `{email,code}` → 204. 코드와 활성 계정 확인만 하며 최종 저장 전에는 소비하지 않음(맞으면 틀린 횟수도 쓰지 않음). 무효 410 `RESET_TOKEN_INVALID`, 본문이 틀리면 400 `INVALID_CONTRACT`(위 「재설정 6자리 코드」) |
| `GET /auth/social/pending-link` | 충돌 대기 쿠키 → `{provider,email,verified}`. 확인된 OAuth 대기가 없거나 만료되면 410 |
| `POST /auth/social/pending-link/verify` | 같은 쿠키 + `{password}` → 204. 기존 계정 비밀번호를 서버에서 확인. 실패 400, 대기당 5회 초과 429. 이 단계에서는 연결·로그인하지 않음 |
| `POST /auth/social/pending-link/confirm` | 같은 쿠키 → 가입·로그인과 같은 응답 및 refresh 쿠키. 기존 인증과 최종 승인이 있어야 연결. 미인증 403, 중복 연결 409, 만료/취소/사용됨 410 |
| `DELETE /auth/social/pending-link` | 연결 대기와 쿠키 삭제 → 204. 계정을 연결하지 않음 |

가입 코드 대기는 DB `email_verification_token`(V2.8, 요청 번호·코드는 SHA-256만)에 두어 서버 재시작·배포에도 이어진다(2026-11-23,
계획 0096). 소셜 충돌 대기는 단일 API 메모리에 둔다. 서버 재시작 시 다시 시작한다. 소셜 연결 승인은
확인한 계정의 비밀번호가 이후 변경되면 거절한다. 계정 행·이메일은 유지하고 제공자 ID를 `social_identity`에 연결한다.
메일·연결 응답은 캐시하지 않는다. 재설정 메일은 링크가 없어 주소에 토큰이 실리지 않는다(2026-11-30).

비밀번호 없는 계정(소셜 전용)은 이메일·비밀번호 로그인에 `401 INVALID_CREDENTIALS`(다른 실패와 구분하지 않음)이다. 비밀번호 재설정을 제공하지 않는다: 재설정 요청은 같은 202지만 메일을 보내지 않고, 코드 확인(`/auth/password-reset/validate`)·완료는 `410 RESET_TOKEN_INVALID`다(2026-11-17, 계획 0096). 소셜 전용 계정은 비밀번호 없이 로그인·탈퇴한다(BE-25).

## 설정

`GET /workspace`:

```json
{
  "schema_version": "2.0",
  "profile": {"name": "합성 예제", "age": null, "occupation": null},
  "rules": {"holdSeconds": 3, "recoverSeconds": 3, "realertSeconds": 60, "threshold": 0.7},
  "preferences": {"alerts_on": true},
  "consents": {"optional_profile": false}
}
```

측정 기록은 싣지 않는다. 기록은 `GET /records`(R1)로 받는다(2026-12-02 `records` 칸 뺌, 계획 0062 4단계).
`PUT /workspace`는 `{profile,rules,preferences}` 전체를 받고 위와 같은 형식으로 답한다. 동의·기록은 이 요청으로 변경하지 않는다.
정책 행은 불변이며 네 값으로 찾거나 추가한다. 기본값은 기존 3초/3초/60초/0.7을 설정으로 지정한다.
`holdSeconds`·`recoverSeconds`는 0.5초 단위, `realertSeconds`는 정수, `threshold`는 소수 셋째 자리까지다.
`alerts_on`은 DB가 세션 알림 원본으로 정한 `user_account.sound_alert_enabled`에 대응한다(기본 true — 2026-10-27 FE 화면 기본값에 맞춤, DB V2.6).
기기의 소리 재생 허용과 데모 표시는 DB에 저장하지 않는다.

## 기준 자세

2026-12-01([계획 0107](../docs/plans/active/0107-baseline-memory-only.md))부터 앱은 측정할 때마다 기준을 찍어 S1 본문에 좌표를 싣고
B1·B2를 부르지 않는다. 서버는 그 좌표를 측정 동안 메모리에만 두고 DB에 저장하지 않는다. B1·B2는 지울 때까지 아래대로 남아 있다.

`POST /baselines`는 `{registration_id,calibration_ms,sample_count,landmarks}`를 받는다(2026-10-26 ADR 0028).
`registration_id`는 앱이 촬영 한 번마다 한 번 만드는 UUID이며 재시도에 그대로 쓴다. 앱은 시각을 보내지 않는다 —
예전 `registered_at` 필드를 보내면 모르는 필드라 `400 INVALID_CONTRACT`다.
연속 촬영 3,000..999,900ms, 유효 좌표 표본 20..100,000개를 확인한다. 두 수치는 검증만 하며 DB에 저장하지 않는다.
`landmarks`는 `nose,left_eye,right_eye,left_ear,right_ear,mouth_left,mouth_right,left_shoulder,right_shoulder`의
`{x,y}` 평균 좌표(각 0..1)다. 영상·개별 프레임·장치 ID를 저장하지 않는다. 좌표는 소수 다섯째 자리로 반올림한다.

응답은 `{schema_version:"2.0",baseline_id,registered_at,landmarks}`이며 저장된 정밀도의 좌표를 돌려준다.
`registered_at`은 서버가 등록을 받은 시각(UTC ISO)이다.
동일 사용자·`registration_id`·정규화 좌표의 재전송은 같은 행을 반환한다. 같은 `registration_id`의 다른 좌표는 409다.
새 등록은 INSERT하며 과거 행을 수정하지 않는다. `GET /baselines/current`는 사용자별 가장 큰 DB ID의 행,
없으면 `404 BASELINE_NOT_FOUND`다.
공개 `baseline_id`는 `UUID.nameUUIDFromBytes(UTF8("posegood:baseline:"+userId+":"+baselinePostureId))`다.
DB 키에서 안정적으로 만들고, 모든 접근은 별도로 소유권을 확인한다.

프론트는 저장 응답의 평균 좌표로 기준 특징을 다시 구성하고, 조회 후에도 같은 계산을 쓴다.
현재 영상의 종횡비를 사용한다. 카메라가 꺼진 조회 화면의 임시 640×480 계산은 연결 후 실제 크기로 갱신한다.
복원 시 visibility=1은 이미 등록을 통과한 기준이라는 표시이며 새 측정의 신뢰도가 아니다.
프론트는 측정할 때마다 기준을 새로 내고 측정이 끝나면 버린다(12/01, [ADR 0055](../docs/decisions/0055-baseline-per-measurement.md)). 12/01 합의로 프론트는 B1·B2를 부르지 않고 S1 `baseline`에 9점을 싣는다(서버 쪽은 계획 0107).

## 측정과 기록

`PUT /sessions/{UUID}`는 `{policy,baseline}`. `policy`는 계정의 현재 정책과 같아야 하며 다르면 409다. 정책은 ms 단위다.
`baseline`은 이 측정 직전에 찍은 기준 좌표로 B1 `landmarks`와 같은 모양(9곳 `{x,y}`, 각 0..1)이다. 없거나 범위 밖이면
`400 INVALID_CONTRACT`다 — 옛 본문 `{policy,baseline_id}`도 400이다(2026-12-01 계획 0107, 앱과 같은 때 배포).
서버는 좌표를 진행 중 세션 메모리에만 두고 DB에 저장하지 않는다(세션 행의 기준 칸은 NULL). 측정이 끝나거나 서버가 재시작하면 사라진다.
Kafka·추론 요청과 기록 `server.baselineId`의 기준 UUID는 세션 UUID에서 계산한다:
`UUID.nameUUIDFromBytes(UTF8("posegood:baseline:"+sessionUuid))`. 판정에는 쓰지 않고 계약 칸을 채우는 값이다.
로그인은 여러 기기에서 동시에 유지되지만 측정은 계정당 한 기기만 한다. 같은 계정의 다른 세션이 측정 중이면
`409 MEASUREMENT_IN_PROGRESS`다(실시간 연결이 열려 있거나 S1 뒤 연결 전 30초 안). 그 세션이 `end`·연결 끊김으로 끝나면 바로 시작할 수 있다.
S1과 hello 사이에 다른 기기가 먼저 연결했으면 hello는 `closed(session_lost)`다. 세션은 계정 정책 FK·알림 설정과 (메모리의) 기준 좌표를 고정한다.
같은 UUID·같은 정책·같은 좌표로 재시도하면 같은 세션이다(좌표는 받은 값 그대로 비교). 다른 본문은 409다.
KST 자정 넘김으로 생긴 새 세션은 이전 세션의 기준 좌표를 이어받는다.
`GET /sessions/{UUID}`는 조회 형식(session-view)이다. 세션은 WebSocket `end`·연결 끊김으로 끝난다(REST 종료 `POST .../end`는 2026-11-12 삭제).
WebSocket은 `/realtime`([WebSocket](realtime/realtime-ws.schema.json))이다. `/v1/realtime`은 2026-10-26 지웠다.

`GET /records`는 [RecordItem](../frontend/src/features/storage/types.ts)을 돌려준다. 기록 삭제 `DELETE /records/{id}`와 선택 정보 동의·철회 `PUT /consents/optional-profile`은 2026-11-12 지웠다(앱이 부르지 않음, 계획 0062 2단계).
`GET /records`는 2026-10-27부터 배열이 아니라 `{today, records: RecordItem[]}` 객체다(BE-6).
GET은 DB 테이블에서 재구성한다. 사건 방향은 저장하지 않으므로 `unspecified`, 순번은 -1,
바른 자세 시간은 `good_sec`의 0.1초 정밀도다. `recovered_at`이 있으면 회복, 그 외 세션 종료와 같은 시각이면
종료 중단, 나머지는 제외 중단으로 복원한다. 알림은 시도 시각으로 정렬한다.
DB에 종료 원인이 없으므로 v2 기록의 `confirmed:true`는 서버에 종료·요약이 저장됐음을 뜻한다.
원래 브라우저가 종료 응답을 받았는지는 DB에서 복원하지 않는다.

서버 연동 뒤의 화면은 어제까지의 일별 통계를 T1으로 제공·표시하고, 오늘 목록·집계는 앱이 로컬에 수집한 서버 세션 결과를 사용한다(2026-10-22 결정). T1 형식은 [API 명세 T1](../docs/design/api-spec.md#t1)(구현 전). 서버의 기록 조회·저장과 별개인 표시용 보관이며, 같은 날짜·세션을 중복 합산하지 않는다. 구체적인 출처는 [FE 연동 명세 4.5](../docs/design/fe/api-ws-spec.md#45-기록통계-r1r1bt1)를 따른다.

판정 상태는 API 메모리이며 재시작 후 `404 SESSION_LOST`다. 그 세션 행을 닫던 기록 저장(R2)은 2026-10-28 지웠고,
지금은 닫는 경로가 없어 열린 채 남는다(계획 0062 남은 일). 예전에 R2로 닫힌 행(전체가 MISSING)은
`confirmed:false,view:null`, 수치 합계 0으로 표시해 정상/이탈 시간을 만들어내지 않는다.
기록 삭제는 세션과 하위 행을 지우며 일별 통계는 유지한다. 적재 파일이 연결된 세션은 409다.

종료 집계는 한 트랜잭션으로 한 번만 반영한다. 일별 붕괴까지 시간 min/max는 5분 이상 세션의
시작/직전 붕괴 종료→다음 붕괴 시작 및 마지막 무붕괴 구간에서 제외 시간을 뺀 표본을 쓴다.
표본이 없으면 NULL이며 세션 시작 KST 날짜에 누적한다.

탈퇴 접수는 CLOSED와 삭제 요청을 저장하고 그 사용자의 refresh 토큰을 모두 철회한다.
만료 후 적재 파일 삭제 확인→세션→일별 통계→기준→삭제 요청→계정 순서로 지우며 동의는 FK CASCADE다.
HDFS 파일 삭제와 완료 메일은 아직 구현하지 않았다. 실제 영상·학습 자료는 이 API의 저장 대상이 아니다.
