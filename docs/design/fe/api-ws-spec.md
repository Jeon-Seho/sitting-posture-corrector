# 앱 ↔ 입출구 서버 연동 명세 (FE)

> 작성자: klaod-tech(FE) · 작성: 2026-10-13
> **이 문서의 역할:** FE의 API 명세다. **앱이 언제 무엇을 부르고, 응답·메시지마다 어떻게 움직이는지**를 적고, API별 표는 3장, 요청·처리·응답은 7장에 둔다. 필드 규칙이 어긋나면 [BE API 명세](../api-spec.md)(이 저장소 `docs/design/api-spec.md`)가 기준이다.
> 결정의 근거는 ADR([0021](../../decisions/0021-app-sends-information-server-judges.md) 앱은 판정하지 않음·항상 서버로 측정·자세 등록(12/01부터 S1에 실음, [ADR 0055](../../decisions/0055-baseline-per-measurement.md))·판정 불가 신호, [0024](../../decisions/0024-session-ends-on-lost-connection.md) 끊기면 세션 종료, [0027](../../decisions/0027-today-records-from-collected-server-results.md) 오늘 기록은 모은 서버 결과), 할 일과 지금 상태는 [FE 제안서](fe-server-proposal.md)다.
> **코드 읽는 법:** A1·S1처럼 글자+숫자는 BE 명세의 API 번호이고 3장 표에 경로와 부르는 때가 있다. 남은 요구와 BE 요청(BE-n)은 [FE 제안서](fe-server-proposal.md) 0장, 지금 구조는 2장. 회원가입 동의 항목 C1~C6([FE 기능 명세 회원가입](fe-feature-spec.md#회원가입))은 API C1과 다른 번호다.
> 계약: [WebSocket](../../../contracts/realtime/realtime-ws.schema.json), 좌표 구간 — 앱이 보내는 평탄화 형식 [posture-frame](../../../contracts/realtime/frames/posture-frame.schema.json)(팀장 PR #143, ADR 0053), [합성 예시](../../../contracts/realtime/examples-ws). 앱 코드: `frontend/src/features/session/live/`(측정), `features/baseline/`(등록), `features/platform/api.ts`(요청 공통).

## 1. 공통 규칙

| 항목 | 규칙 (BE 명세 1장) | 앱이 하는 일 |
|---|---|---|
| 주소 | 앱은 `/api/…`(예: `/api/auth/login`), WS는 `/api/realtime`. 주소에 버전이 없다(2026-11-09, [FE 제안서](fe-server-proposal.md) 요구 3). 중계(nginx·Vite)가 `/api`를 뗀다 | 화면을 다른 곳(Vercel)에서 내면 `VITE_API_BASE_URL` 앞에 붙인다([FE 제안서](fe-server-proposal.md) 2.4). WS 주소는 그 주소나 페이지 주소로 만든다(`https:`면 `wss:`) |
| 로그인 | access 토큰(JWT, 30분) + refresh 토큰(14일, HttpOnly 쿠키 `posegood_refresh`, SameSite=Lax, Path `/`)([BE ADR 0031](../../decisions/0031-jwt-access-refresh-login.md)). 측정은 연결 때 인증했으므로 만료돼도 끝까지 간다 | access 토큰을 **메모리에만** 두고 보호 요청에 `Authorization: Bearer`, `credentials: 'include'`는 refresh 쿠키 때문에 유지(`features/auth/accountClient.ts`, `features/platform/api.ts`). 로그아웃·비밀번호 변경 뒤에는 들고 있던 access 토큰을 버린다(서버는 access 토큰을 철회하지 않아 최대 30분 통함) |
| 로그인 유지(A8) | `POST /auth/refresh`(본문 없음, refresh 쿠키가 실림) → `{user_id, access_token, token_type, expires_in, today}` + 새 refresh 쿠키. refresh 토큰은 쓸 때마다 바뀌고, 바뀐 뒤 30초 안의 재사용(여러 탭 동시 갱신)은 한 번 더 새 토큰을 준다. 그 뒤 재사용은 탈취로 보고 그 사용자의 refresh 토큰을 모두 철회한다. 실패하면 401 + 쿠키 삭제. A2·A3 응답에도 `access_token`·`token_type`·`expires_in`이 붙는다. 로그아웃은 이 기기, 비밀번호 변경·탈퇴는 모든 기기의 refresh 토큰을 철회하고 열린 WS를 `closed(unauthorized)`로 닫는다. WS는 `hello`에서만 인증하므로 측정 중에는 갱신이 필요 없다 | **미리 갱신:** `expires_in` 기준 만료 1~2분 전에 A8. **예비:** 보호 요청이 401이면 A8을 한 번 하고 원래 요청을 다시 보낸다(숨은 탭·절전으로 타이머가 늦을 때). 갱신은 동시에 하나만(다른 요청은 그 결과를 기다림), 탭 사이에는 새 토큰을 나눈다(`BroadcastChannel`). A8이 401이면 로그인 화면, 네트워크 오류·5xx면 로그아웃하지 않고 다시 시도. **앱 시작:** 메모리에 토큰이 없으므로 A8로 토큰을 받고(실패하면 로그인 화면) A4. WS 연결 직전에 만료가 가까우면 먼저 갱신 |
| 계정 헤더 | 보호 요청에 `X-PoseGood-User-Id` | 로그인·A4 응답의 `user_id`. 409 `AUTH_CHANGED`면 A4로 다시 받는다. 앱에서는 로그인 코드가 `setServerAuth({ userId, accessToken })`로 넘긴다(`features/platform/serverAuth.ts`) |
| 시각 | 응답은 UTC ISO-8601, 측정 안 시간은 세션 시작 기준 ms | 화면에 보일 때만 KST로. **화면의 날짜·시각은 서버 시각을 따르고 앱은 시간을 세지 않는다**([ADR 0029](../../decisions/0029-midnight-cut-and-server-time.md)): 기록 시작·종료 = `ready.started_at`·`closed.ended_at`, 오늘 = 가장 최근에 받은 서버 날짜(A4 `today` — 앱 시작·창으로 돌아올 때·기록·달력을 열 때, R1·T1 `today`, 그리고 `ready`·`closed` 시각의 KST 날짜). 날짜는 서버가 KST `YYYY-MM-DD`로 정해 주고 앱은 계산하지 않는다(앱은 시각이 필요 없어 A4 `server_time`은 요청하지 않는다). 측정 안 시간축(`t_ms`)과 자세 등록 3초는 앱 시계. 서버 시각이 오기 전에는 PC 시계를 KST로 고정해 대신 쓴다 |
| 자정 | KST 00:00에 서버가 **세션만** 나눈다: 자정 전 세션을 저장하고, 같은 연결에서 **서버가 만든 새 세션**으로 잇는다. 사용자의 측정은 끊기지 않는다(설정 `midnight-rollover`, 운영은 꺼짐 — BE api-spec 11.3) | `session_rollover`를 받으면 측정을 멈추지 않는다. `ended`(이전 세션)를 기록으로 닫고 새 `session_id`·`started_at`(= 자정)으로 이어 간다. 카메라·연결·화면은 그대로다. S1·`hello`는 다시 하지 않고 시간·순번은 연결 기준으로 계속 보낸다(서버가 바꿔 씀). 실패 사유 `closed(day_changed)`면 저장된 것으로 마친다. 하나의 측정은 하루 안에 있다 |
| 판정 규칙 단위 | API·WS는 ms(`hold_ms`·`recovery_ms`·`reminder_ms`, 500의 배수, `reminder_ms` 1000 이상), `/workspace` `rules`는 초 | 판정 기준은 서버 계정에만 둔다. 앱은 로그인 뒤와 측정하기·설정 화면을 열 때 W1 `rules`를 받고, 설정을 바꾸면 W2로 저장한다. 이 기기에는 남기지 않는다. S1 `policy`는 W1 `rules`의 초에 1000을 곱한 값이다. 서버는 계정 값과 다르면 409 `CONFLICT`로 거절하므로, 다른 기기에서 바꾼 직후라면 측정하기 화면을 다시 열어 W1을 받는다. S1에서 `policy`를 빼는 안은 앱이 W1의 계정 값을 보내 서버 값과 같아져 접었다. 3초·60초 규칙을 세는 것은 그 뒤에도 서버다(구간 시간으로) |
| 자세 방향 | `deviation_type`은 WS로만 온다. DB에 칸이 없다 | 측정 중 화면에서만 보인다 |
| 세션 시작 시각 | 서버가 S1을 받은 시각 = 앱 `t_ms` 0. S1 응답(200 `SessionView`)에는 `started_at`이 없다 | 기록 시작은 `ready.started_at` |
| 5분 미만 세션 | 저장하고 기록 목록·일별 통계에 넣는다. 「붕괴까지 걸린 시간」 최소·최대에서만 뺀다(DB V2.3) | 다른 기록과 같게 보인다 |
| 영상 크기 | 640×480 고정(DB V2.3 `CAPTURE_RESOLUTION`). 서버는 해상도를 받지 않는다 | 640×480을 희망값으로 요청한다. 4:3이 아니게 열리면 같은 카메라를 4:3 필수로 다시 열어 브라우저가 잘라 주게 하고, 그래도 4:3이 아니면 카메라를 쓰지 않는다([ADR 0048](../../decisions/0048-camera-picture-is-four-by-three.md)). 측정 중 크기가 바뀌면 `end`로 끝낸다 |
| 오늘 기록 | — | 결과 화면에는 방금 끝난 세션만. 목록·합산·달력·그래프는 R1로 받은 기록을 앱이 집계한다. T1을 붙이면 어제까지의 통계에 쓴다(ADR 0027, 4.5) |
| 모델명·버전 | `model_version`·`feature_version` 등은 개발·연동용 내부 정보다([내부 관리 기준](../../../contracts/README.md#모델명특징-버전의-내부-관리)) | 서비스 화면에 보이지 않는다. API·WS 필드와 검증은 그대로 |
| 입력 검사 | 이름 1~30자, 나이 14~120, 비밀번호 12자 이상·72바이트 이하 | 보내기 전에 앱이 같은 규칙으로 검사한다 |
| 값이 없는 필드 | 빠진 필드는 400 | 빼지 않고 `null`로 보낸다 |
| 응답의 모르는 것 | — | 모르는 필드·`type`·`event.kind`는 무시한다 |

### 1.1 앱의 시간 규칙

| 상황 | 앱이 기다리는 시간 | 넘으면 |
|---|---|---|
| 502·503 재시도 | 1·2·4초 간격, 최대 3번(같은 본문) | 오류 안내 |
| 요청 응답 | 5초 | 「서버에 연결하지 못했어요」. S1만 같은 본문으로 502·503과 같은 간격으로 다시 보낸다(같은 요청이면 같은 결과) |
| `hello` → `ready` | 5초 | 연결을 닫고 「지금은 측정을 시작할 수 없어요」 화면([FE 예외 처리 모음](fe-exception-log.md) 4번). 그 세션은 끝난 것으로 보고 **다시 쓰지 않는다.** 다시 할 때는 **새 `session_id`로 S1부터**. 버려진 빈 세션 행은 서버에 열린 채 남지만 기록(R1)·통계에는 나오지 않는다(서버가 닫게 하는 요청은 하지 않기로 함, [FE 제안서](fe-server-proposal.md) 0장, 11/16) |
| `features` | **프레임마다 구간 1개**(5.1). `t_ms` 0(S1 응답)부터 구간을 만들고, `ready` 전에 만든 구간은 `ready` 뒤 순번대로 1개씩 연달아 보낸다. 쉬는 중·카메라 영상 멈춤 중에도 빈 구간을 계속 보낸다 | — |
| 카메라 영상 | 프레임이 1초 넘게 없으면 `away` | 카메라가 돌아와야 「측정 재개」 |
| 측정 `end` → `closed(ended)` | 5초 (local은 1초 미만, kafka는 정상 1~3초) | S4로 결과(실패하면 마지막 `progress`로 종료 화면, 404면 「서버에서 이번 측정을 찾지 못했어요」 화면, 이 기기에는 남기지 않음). kafka 모드에서 `end` 뒤 `stalled`(3초)가 오면 5초를 기다리지 않고 바로 S4. 이 동안 카메라 칸 안에 돌아가는 표시와 「측정 결과를 저장하고 있어요」를 띄우고 카메라 칸 안 버튼만 막는다(`EndingNotice`, 나머지 화면은 그대로). 결과가 오면 바로 닫는다. 창 닫기는 측정 중부터 `beforeunload`로 막는다. 데스크톱 앱에서는 앱 본체가 같은 역할의 「측정 중이에요. 정말 닫을까요?」를 묻는다 |
| 자세 등록 촬영 | 끊기지 않은 3초, 판정 가능 프레임 20장 이상. 추적 속도가 낮으면 20장까지 이어 찍는다 | 15초가 지나면 실패 안내 |

## 2. 오류 코드별 앱 동작

| HTTP | code | 앱 화면·동작 |
|---|---|---|
| 400 | `INVALID_CONTRACT` | 「요청을 보내지 못했어요」. 앱 버그로 기록 |
| 400 | `INVALID_PASSWORD` | 비밀번호 칸 아래 안내 |
| 400 | `CONSENT_REQUIRED` | 가입 1단계(약관 동의)로 |
| 400 | `PASSWORD_REUSED` | 비밀번호 찾기(A10)에서 기존 비밀번호와 같음. 「기존 비밀번호와 다른 새 비밀번호를 입력해 주세요.」 |
| 401 | `UNAUTHENTICATED` | 로그인 화면 |
| 401 | `INVALID_CREDENTIALS` | 「이메일이나 비밀번호가 맞지 않아요」 |
| 403 | `ACCESS_DENIED` | 접근 거부. 일반 오류로 안내(토큰 로그인 뒤 CSRF는 없다) |
| 403 | `ACCOUNT_CLOSED` | 탈퇴했고 최종 삭제 전인 계정(비밀번호가 맞을 때만 온다). 「탈퇴한 계정입니다. 되돌릴 수 없고 탈퇴 30일 뒤 삭제됩니다.」 |
| 404 | `SESSION_NOT_FOUND`·`SESSION_LOST` | 측정 종료 뒤 S4면 「서버에서 이번 측정을 찾지 못했어요」 화면(500 그림). 이 기기에는 아무것도 남기지 않는다 |
| 409 | `AUTH_CHANGED` | A4로 계정을 다시 받고 화면을 새로 그린다 |
| 409 | `ACCOUNT_EXISTS` | 가입 2단계 이메일 칸 아래 안내 |
| 409 | `CONFLICT` | S1이면 판정 기준(설정)이 바뀐 것이라 「설정이 바뀌었어요」. W1을 다시 받고 사용자가 다시 시작(기준은 측정하기에서 새로 등록) |
| 409 | `MEASUREMENT_IN_PROGRESS` | S1(또는 `hello`)에서 같은 계정이 다른 기기에서 측정 중(그 기기의 측정 연결이 열려 있거나 그 기기 S1 뒤 30초 안). 「다른 기기에서 측정 중이에요. 그 기기에서 측정을 끝낸 뒤 다시 시작해 주세요.」 로그인은 여러 기기에서 그대로 된다 |
| 410 | `EMAIL_VERIFICATION_REQUIRED` | 가입 이메일 인증을 켰을 때: 인증 안 함·만료·이메일 바꿈(A2), 코드 틀림·만료·5번 초과(A19). 메일 화면으로 보내 다시 인증 |
| 429 | `LIMIT_REACHED` | S1이면 서버가 받을 수 있는 측정 수(진행 중 512개)를 넘은 것. 측정 실패 화면 「사람이 몰려 지금은 측정을 시작할 수 없어요…」와 「다시 시도」(바로 새 측정). 측정 중 시간 상한은 `closed(limit_reached)`로 온다 |
| 502·503 | `STORAGE_UNAVAILABLE`·`ACCOUNT_BUSY`·`SESSION_BUSY` | 1.1 재시도 |

**탈퇴는 되돌릴 수 없다**(철회 API 없음). 30일 뒤 최종 삭제는 Spark J3(매일 04:00).

| 경우 | 서버 | 앱 |
|---|---|---|
| A7 탈퇴 | 본문 없음, 204 | 확인 창 「정말 삭제하시겠습니까?」에서 「탈퇴」를 누르면 본문 없이 보낸다. 비밀번호는 받지 않는다(FE 제안서 요구 1). 서버는 옛 앱이 보내는 `{password}` 본문을 무시한다(BE #131) |
| 탈퇴한 계정으로 로그인 | 비밀번호가 맞으면 403 `ACCOUNT_CLOSED`, 틀리면 401 | 403이면 위 탈퇴 안내, 401은 보통의 로그인 실패(탈퇴 여부가 드러나지 않음) |
| 최종 삭제 전 같은 이메일로 가입 | 409 `ACCOUNT_EXISTS` | 이메일 칸 안내 |

## 3. API 목록

경로는 서버 기준이다. 앱은 앞에 `/api`를 붙여 부른다(1장). 기능명은 [FE 기능 명세](fe-feature-spec.md)와 같고, 요청과 응답은 [7장](#7-api-상세)에 있다. **앱 사용**은 2026-11-16 develop 코드 기준이다. `사용`, `안 씀`(서버에는 있음), `서버 없음`(구현 전)으로 적는다.

### auth | 인증

| ID | 메서드 | API 이름 | URI | Query Params | 기능명 | 앱이 부르는 때 | 앱 사용 |
|---|---|---|---|---|---|---|---|
| [A2](#api-a2) | POST | 회원가입 | `/auth/register` | | 회원가입 | 회원가입 2단계(계정 정보) 「다음」 | 사용 |
| [A3](#api-a3) | POST | 로그인 | `/auth/login` | | 로그인 | 로그인 | 사용 |
| [A4](#api-a4) | GET | 내 정보 조회 | `/auth/me` | | 로그인 유지 | 앱 시작(A8로 토큰을 받은 다음), `AUTH_CHANGED` 뒤. 서버 시각용으로도: 창·탭으로 돌아올 때, 기록·달력을 열 때(1분에 한 번까지, 로그인 상태는 바꾸지 않음, ADR 0029) | 사용 |
| [A5](#api-a5) | POST | 로그아웃 | `/auth/logout` | | 로그아웃 | 계정 메뉴 「로그아웃」 | 사용 |
| [A7](#api-a7) | DELETE | 탈퇴 접수 | `/auth/account` | | 회원탈퇴 | 프로필 › 탈퇴 | 사용 |
| [A8](#api-a8) | POST | 로그인 유지 | `/auth/refresh` | | 로그인 유지 | 만료 1분 30초 전, 401 뒤 한 번, 앱 시작 때(1장 「로그인 유지」) | 사용 |

### auth | 메일(비밀번호 찾기·가입 이메일 인증)·Discord

BE 명세에 번호가 없어 FE가 A9~A24를 붙였다. 요청과 응답은 [계정 계약](../../../contracts/accounts.md#discord-로그인비밀번호-재설정-2026-11-11-기본-꺼짐)이 기준이다. 서버는 세 기능(Discord, 비밀번호 재설정, 가입 이메일 인증)을 각각 설정으로 켜고 끄며, 꺼져 있으면 404(`SOCIAL_DISABLED`·`PASSWORD_RESET_DISABLED` 등)다. 앱은 빌드 변수(`VITE_DISCORD_LOGIN_ENABLED`·`VITE_PASSWORD_RESET_ENABLED`·`VITE_EMAIL_VERIFICATION_ENABLED`)가 `true`일 때만 부르고, Discord는 데스크톱 앱에서 숨긴다(`app://` 화면은 Discord에서 돌아오는 주소를 받지 못함). 운영은 Discord만 켜져 있다. 가입 코드·Discord 가입·연결 대기는 모두 서버(io-api) 메모리에 있어 서버가 다시 켜지면 처음부터 다시 한다.

| ID | 메서드 | API 이름 | URI | Query Params | 기능명 | 앱이 부르는 때 | 앱 사용 |
|---|---|---|---|---|---|---|---|
| A9 | POST | 재설정 메일 요청 | `/auth/password-reset/requests` | | 비밀번호 찾기 | 로그인 › 「비밀번호 찾기」에서 이메일 칸 옆 「코드 받기」·「재전송」. 6자리 코드 메일(5분, 11/30 BE 변경 뒤), 429면 `Retry-After`만큼 막음 | 사용(빌드 변수) |
| A20 | POST | 재설정 코드 확인 | `/auth/password-reset/validate` | | 비밀번호 찾기 | 「코드 확인」. 본문 `{email, code}`(메일 링크·`{token}`은 11/30부터 안 씀). 코드를 쓰지 않고 맞는지만 본다. 410은 이유 구분 없음, 틀린 횟수는 화면이 센다 | 사용(빌드 변수) |
| A10 | POST | 비밀번호 재설정 | `/auth/password-reset/confirm` | | 비밀번호 찾기 | 새 비밀번호 두 번 입력 뒤 「새 비밀번호 저장」. 본문 `{email, code, new_password}`. 기존 비밀번호와 같으면 400 `PASSWORD_REUSED` | 사용(빌드 변수) |
| A18 | POST | 가입 인증 코드 요청 | `/auth/email-verification/requests` | | 회원가입 | 가입 2단계에서 인증하지 않은 이메일이면 주 버튼이 「이메일 인증하기」, 누른 뒤 이메일 칸 옆 「코드 받기」. 메일 코드(대문자+숫자 6자리, 비밀번호 찾기와 같은 모양, 5분), 인증 쿠키 | 사용(빌드 변수, 기본 꺼짐) |
| A19 | POST | 가입 인증 코드 확인 | `/auth/email-verification/confirm` | | 회원가입 | 「인증 코드 확인」. 성공하면 가입 2단계로 돌아가 A2 | 사용(빌드 변수, 기본 꺼짐) |
| A11 | POST | Discord 로그인 시작 | `/auth/social/{provider}/login` | | Discord 로그인 | 로그인 화면 Discord 버튼. 받은 `authorize_url`로 이동한다 | 사용(빌드 변수) |
| A12 | POST | Discord 연결 시작 | `/auth/social/{provider}/link` | | Discord 연결·해제 | 프로필 설정 「Discord 연결」 | 사용(빌드 변수) |
| A13 | GET | Discord에서 돌아오기 | `/auth/social/{provider}/callback` | `code`, `state`, `error` | Discord 로그인 | 부르지 않는다. Discord가 브라우저를 보내고, 서버가 `#social-result?status=`, `#social-signup`, 같은 이메일 계정이 있으면 `#social-link`(연결 대기 쿠키 10분)로 앱에 돌려보낸다. 로그인됐으면 A8 → A4로 이어진다 | 안 씀(브라우저 이동) |
| A14 | GET | Discord 가입 정보 | `/auth/social/signup` | | Discord 로그인 | `#social-signup`으로 돌아왔을 때 이메일·추천 이름을 받는다. 가입 대기를 못 찾으면 410이다(가입 쿠키가 안 실림, 15분 지남, 서버 Discord 꺼짐, 대기는 서버 메모리라 그 사이 io-api가 다시 켜짐). 앱은 「가입 확인 시간이 지났어요」 | 사용(빌드 변수) |
| A15 | POST | Discord 가입 | `/auth/social/signup` | | Discord 로그인 | Discord 가입의 약관 동의·프로필 입력을 마쳤을 때(비밀번호 없음) | 사용(빌드 변수) |
| A16 | GET | 로그인 방법 조회 | `/auth/social` | | Discord 연결·해제 | 프로필 설정을 열 때, 연결 해제 뒤 | 사용(빌드 변수) |
| A17 | DELETE | Discord 연결 해제 | `/auth/social/{provider}` | | Discord 연결·해제 | 프로필 설정 「연결 해제」. 비밀번호도 다른 연결도 없으면 409 `LAST_LOGIN_METHOD` | 사용(빌드 변수) |
| A21 | GET | 연결 대기 조회 | `/auth/social/pending-link` | | Discord 로그인 | `#social-link`로 돌아왔을 때 「Discord 계정을 연결할까요?」 화면을 열며 Discord 이메일을 받는다. 대기가 없거나 만료면 410 | 사용(빌드 변수) |
| A22 | POST | 기존 계정 확인 | `/auth/social/pending-link/verify` | | Discord 로그인 | 기존 계정 비밀번호를 넣고 「기존 계정 인증하기」. 아직 연결하지 않는다. 틀리면 400, 대기당 5번 초과 429 | 사용(빌드 변수) |
| A23 | POST | 연결 승인 | `/auth/social/pending-link/confirm` | | Discord 로그인 | 「연결 승인하고 로그인」. 연결하고 로그인 응답·refresh 쿠키를 받는다. 확인 전 403, 이미 연결 409, 만료·사용됨 410(확인 뒤 비밀번호가 바뀌어도 거절) | 사용(빌드 변수) |
| A24 | DELETE | 연결 대기 취소 | `/auth/social/pending-link` | | Discord 로그인 | 「로그인으로 돌아가기」. 아무것도 연결하지 않는다 | 사용(빌드 변수) |

`{provider}`는 앱에서 `discord`만 쓴다. 카카오·Google·GitHub 버튼은 흐리게 두고 누르면 「준비 중이에요」를 띄운다.

### workspace | 동의·설정

| ID | 메서드 | API 이름 | URI | Query Params | 기능명 | 앱이 부르는 때 | 앱 사용 |
|---|---|---|---|---|---|---|---|
| [W1](#api-w1) | GET | 설정 조회 | `/workspace` | | 프로필 수정, 판정 기준 설정 | 로그인 뒤, 측정하기·설정·프로필 화면을 열 때, W2 저장 직전 | 사용 |
| [W2](#api-w2) | PUT | 설정 저장 | `/workspace` | | 프로필 수정, 판정 기준 설정 | 프로필 저장, 설정 화면에서 판정 기준을 바꿀 때 | 사용 |

### baselines | 기준 자세

| ID | 메서드 | API 이름 | URI | Query Params | 기능명 | 앱이 부르는 때 | 앱 사용 |
|---|---|---|---|---|---|---|---|

### sessions | 측정 세션

| ID | 메서드 | API 이름 | URI | Query Params | 기능명 | 앱이 부르는 때 | 앱 사용 |
|---|---|---|---|---|---|---|---|
| [S1](#api-s1) | PUT | 세션 생성 | `/sessions/{id}` | | 측정 시작 | 「측정 시작」 | 사용 |
| [S4](#api-s4) | GET | 세션 상태 조회 | `/sessions/{id}` | | 측정 종료, 측정 결과 확인 | `end` 뒤 5초 안에 `closed`가 없을 때, `end` 뒤 `stalled`가 왔을 때, `end` 뒤 WS가 먼저 닫혔을 때. 서버 확인 없이 끝난 측정이 R1에 안 나오면 측정 중이 아닐 때 15초마다(4.5). 메모리의 끝난 결과 → DB의 끝난 값 → 메모리의 진행 중 상태 순으로 답한다(D-85) | 사용 |

S3(세션 종료 `POST /sessions/{id}/end`)·R3(기록 삭제 `DELETE /records/{id}`)은 쓰지 않아 지웠다(D-88). 세션은 WS로만 끝나고, 기록은 지우지 않는다.

### realtime | 실시간

| ID | 메서드 | API 이름 | URI | Query Params | 기능명 | 앱이 부르는 때 | 앱 사용 |
|---|---|---|---|---|---|---|---|
| [WS](#api-ws) | WS | 실시간 측정 | `/realtime` | | 실시간 판정 수신 | 측정 시작 뒤 연결(`purpose: "measure"`만) | 사용 |

### records | 기록·통계

| ID | 메서드 | API 이름 | URI | Query Params | 기능명 | 앱이 부르는 때 | 앱 사용 |
|---|---|---|---|---|---|---|---|
| [R1](#api-r1) | GET | 기록 목록 조회 | `/records` | | 측정 결과 확인, 기록 조회 | 로그인·계정이 바뀔 때, 측정이 끝난 뒤, 측정 중이 아닐 때 15초마다(기기가 오프라인이면 건너뛰고 인터넷이 돌아오면 바로, 12/07), 기록 화면 오류의 「다시 시도」 | 사용 |
| [R1b](#api-r1b) | GET | 기록 하나 조회 | `/records/{id}` | | 기록 조회 | 서버에 없음(BE-2) | 서버 없음 |
| [T1](#api-t1) | GET | 일별 통계 조회 | `/stats/daily` | `from`, `to` | 기간 통계 | 서버에 없음, 형식만 확정(BE-2) | 서버 없음 |

### system | 시스템

| ID | 메서드 | API 이름 | URI | Query Params | 기능명 | 앱이 부르는 때 | 앱 사용 |
|---|---|---|---|---|---|---|---|
| [H1](#api-h1) | GET | 상태 확인 | `/health` | | 없음(배포 점검) | 부르지 않는다 | 안 씀 |

없는 API: A1·A6·B1·B2·C1·S2·S3·S5·S6·R2·R3([계획 0062](../../plans/active/0062-remove-unused-apis.md), D-88). B1·B2(기준 자세 등록·조회)는 12/01부터 앱이 부르지 않고 서버에서 12/02에 지웠다(develop PR #174). 7장의 B1·B2 상세는 기록으로 남긴다. A6(비밀번호 변경 `PUT /auth/password`)은 11/30부터 앱이 메일 코드 재설정(A9·A20·A10)으로 바꿔 부르지 않아 12/01에 지웠다. C1(선택 정보 동의·철회)은 앱이 부르지 않아 지웠다([FE 제안서](fe-server-proposal.md) 요구 11). 선택 정보 동의는 가입(A2·A15) 때만 받는다. R1b·T1은 BE 명세에 ID가 없어 FE가 붙인 이름이다.

## 4. REST에서 앱이 지키는 것

요청과 응답은 7장이다.

- **A2 가입:** 회원가입은 2단계다(① 약관 동의 ② 계정 정보, 여기서 A2). 자세 등록 단계는 12/01에 없앴다(ADR 0055). 필수 동의 5종(`AGE_14_OVER`·`TERMS`·`ACCOUNT_INFO`·`POSE_COORDINATES`·`MEASUREMENT_RECORD`, `document_version` `service-v2`)은 항상 보낸다. 선택 정보(`OPTIONAL_PROFILE`)에 동의했으면 목록에 더하고 `age`·`occupation`을 채우고, 비동의면 둘 다 `null`. 목록은 `features/auth/consents.ts`의 `consentPayload()`. 200이면 로그인된 상태라 홈(측정하기)으로 간다.
- **A3·A4 로그인:** A3 200의 `access_token`을 메모리에 두고 홈으로 간다. R1을 받는다(기준 자세는 받지 않는다). 앱 시작 때는 A8 200 → A4로 로그인 화면을 건너뛴다. 측정 중 비밀번호 변경·탈퇴를 하면 서버가 WS를 `closed(unauthorized)`로 닫는다. `hello`에는 `access_token`이 필수다.
- **W1·W2:** 프로필 화면은 저장 직전에 W1을 다시 받아 다른 화면에서 바뀌지 않았는지 확인하고, `profile`만 바꿔 W2로 보낸다. 설정 화면은 판정 기준을 바꿀 때마다 W1으로 최신 `profile`·`preferences`를 받아 그대로 두고 `rules`만 바꿔 W2로 보낸다(`features/storage/serverWorkspace.ts`). 연달아 바꾸면 마지막 요청의 결과만 쓴다. 저장에 실패하면 W1을 다시 받아 화면 값을 서버 값으로 되돌린다. 자세 알림(`alerts_on`)은 설정 화면에서 바꾸지 않는다. 알림 소리 크기(`alert_sound_volume`, FE 제안서 요구 16)는 W1을 받을 때마다 서버 값으로 이 기기 값을 맞추고, 설정에서 바꾸면 같은 방식(W1을 다시 받아 크기만 바꿈)으로 W2에 보낸다. W1에 이 칸이 없는 옛 서버에는 보내지 않는다(400이 나므로). W2는 `{profile, rules, preferences}` 세 개를 모두 보내고 다음 측정부터 적용된다. W1 응답에는 `records`가 없다(12/02 서버에서 뺌, 기록은 R1).
- **자세 등록:** 5.4. B1·B2는 12/01부터 부르지 않고, 서버에서도 12/02에 지웠다(ADR 0055, develop PR #174).
- **S1:** `{policy, baseline}`(2026-12-01 [계획 0107](../../plans/active/0107-baseline-memory-only.md) — 그 전에는 `{policy, baseline_id}`). `policy`는 W1에서 받은 판정 기준을 ms로(1장), `baseline`은 이번 측정 직전에 앱이 낸 관절 9개 평균(`{nose:{x,y}, …}`, B1 `landmarks`와 같은 모양, 5.4). 서버는 이 좌표를 그 측정 동안만 메모리에 둔다(ADR 0055). 응답을 받은 순간이 `t_ms` 0이다. 알림 여부는 서버가 계정 값을 세션에 고정해 `alert` 전송으로 정한다. 응답을 못 받으면 같은 UUID·같은 본문으로 다시 보낸다.
- **S4:** 측정 중 WS가 끊기면 서버가 마지막으로 받은 구간 끝에서 세션을 끝내고(BE `RealtimeHandler.afterConnectionClosed`), `ready` 5초를 넘기면 서버가 끝낸다. 세션은 WS로만 끝난다(REST 종료 S3는 지웠다, D-88). 남는 틈: S1은 됐는데 WS가 열리지 않았거나 `hello` 전에 끊기면 서버가 그 세션을 모른 채 열어 둔다(메모리에서만 6시간 뒤 빼고 DB 행은 `ended_at` NULL, `LiveSessions.evict`). 닫는 규칙은 아키텍처 v5.6에 BE 일(끝나지 않은 세션 행)로 남아 있지만, FE는 드문 경우라 요청하지 않기로 했다(11/16, 앱은 시작 실패를 오류 화면으로 처리). S4는 `end` 뒤 5초 안에 `closed`가 없을 때, 또는 `end` 뒤 WS가 먼저 닫혔을 때 바로 한 번.
- **R1·R1b·T1:** 아래 4.5.

### 4.5 기록·통계 R1·R1b·T1

**응답 형식:** R1은 배열이 아니라 `{ "today": "YYYY-MM-DD", "records": [RecordItem…] }`(최신순)이고, 앱은 `records`를 읽고 `today`로 「오늘」을 갱신한다. T1(구현 전, 형식 확정)은 `{ today, from, to, days }`이고 `to`는 어제까지로 잘린다. `days`의 필드는 DB `daily_stat` 칸 이름 그대로(`stat_date`·`valid_sec`·`good_sec`·`session_count`·`event_count`·`alerted_event_count`·`min_`·`max_until_collapse_sec`·`computed_at`), 빈 날은 0으로 채우고 min·max·`computed_at`은 null. J2가 돌기 전에는 0만 온다. 앱은 R1을 부르고(`features/storage/serverRecords.ts`), T1은 서버에 없어 부르지 않는다. R1의 `RecordItem`은 앱 기록 형식(camelCase, `server.view` = `SessionView`) 그대로다. 5분 미만 세션도 들어 있다. T1의 최소·최대 간격 = `min_`·`max_until_collapse_sec`. 기록·달력 화면 담당은 lellon0403. 서버에 R1b·T1은 아직 없다(BE-2).

**오늘과 과거의 데이터 출처([ADR 0027](../../decisions/0027-today-records-from-collected-server-results.md)):** 측정은 끝날 때 서버에 저장되고 R1이 오늘 세션까지 돌려주므로 기록은 R1 하나로 본다. R1 값은 메모리에만 두고 앱을 열 때마다 다시 받는다. 측정 결과는 이 기기에 남기지 않는다(11/13). 서버가 종료를 확인해 주지 않은 측정은 앱이 켜진 동안 세션 ID만 메모리에 두고 R1·S4로 확인한다(`features/storage/serverRecords.ts` `settleUnconfirmed`).

| 표시 대상 | 출처·처리 |
|---|---|
| 측정 종료 결과 | 방금 끝난 세션의 서버 결과만. 앞선 세션과 합치지 않는다 |
| 오늘 세션 목록·요약 | R1 기록 중 오늘 세션. 유지율 = 바른 자세 시간 합 / 유효 측정 시간 합 |
| 달력·잔디, 날짜 상세 | R1 기록을 KST 날짜로 나눠 집계(`features/history/recordsSource.ts`) |
| 최근 7일·30일 등 기간 화면 | 지금은 R1 기록을 집계한다. T1을 붙이면 어제까지는 T1, 오늘은 R1로 하고 같은 날짜를 겹쳐 더하지 않는다 |
| 서버 확인 없이 끝난 측정 | R1에 나오거나 S4가 `ended: true`면 끝. S4 404면 「사용자 잘못이 아니에요. 서버 문제로 지난 측정이 기록에 남지 않았어요.」 |

**T1 데이터가 생기는 시각:** T1의 `daily_stat`은 Spark J2가 **매일 00:10**(KST)에 어제부터 7일 전까지를 다시 계산해 바뀐 날만 쓴다(D-81, 계획 0085). 00:00~00:10에는 앱의 「오늘」이 이미 바뀌었는데 T1은 어제를 0으로 준다. 어떻게 보일지(그 10분만 어제를 로컬 기록으로 보이기 — 위 「더하지 않는다」의 예외로 적어야 함 — 또는 「집계 중」 표시 뒤 다시 부르기)는 T1을 붙일 때 정한다. 「아직 집계 전」을 구별할 값이 필요한지도 그때 BE와 정한다(지금 T1 형식에는 없다). J2는 그 시각에 끝난 세션만 세므로, 서버 자정 넘김이 꺼져 있으면 자정을 넘긴 측정은 끝난 다음 날의 J2가 시작 날짜에 넣을 때까지 T1에 없다. 7일보다 늦게 닫힌 세션은 자동으로 들어가지 않는다(운영 자정 넘김은 11/26부터 켜져 있다).

오늘·어제는 서버 통계와 같은 KST 날짜로 나눈다. 측정은 자정에 서버가 끊으므로 세션의 시작 날짜 = 끝난 날짜이고, 기록은 시작 시각(`ready.started_at`)의 KST 날짜에 넣는다. 오늘이 며칠인지는 가장 최근에 받은 서버 시각으로 정한다(ADR 0029). 같은 세션 UUID는 덮어써 중복으로 쌓지 않는다. 서버가 보낸 결과를 모아 보이는 것이며 앱이 자세를 다시 판정하지 않는다.

## 5. WebSocket `/realtime`

순서(BE 명세 11.1): `hello` → `ready` → `features` × N → `end` → `decision(session_ended)` → `closed(ended)`. 연결 하나가 측정 한 번이고 재연결은 없다(ADR 0024).

### 5.1 좌표 구간 (`features`)

**프레임마다 구간 1개**. 구간 `[start_ms, end_ms)`에는 프레임이 많아야 1장 들어 있고 다음 프레임이 찍힐 때 끝난다(보통 약 0.1초, 초당 약 10개, 하나에 약 0.5KB). 0.5초 동안 새 프레임이 없으면 그때 구간을 닫아 시간이 끊기지 않게 한다(빈 구간 포함). **구간 필드와 프레임 한 장을 메시지 최상위에 둔다**(`sequence`·`start_ms`·`end_ms`·`phase`·`t_ms`·`p`, `items[]`·`frames[]`·`schema_version`·`feature_version`·`valid` 없음 — 팀장 계약안 11/18, [ADR 0052](../../decisions/0052-flat-realtime-features.md)). [계획 0099](../../plans/completed/0099-realtime-message-simplification.md)에서 평탄화 형식으로 전환했다. 서버는 구형 버전 필드나 배열을 받으면 `bad_message`로 닫는다. 운영(kafka 경로, 12/01)에서 서버는 구간마다 `posture.features`로 넘기고, 결과가 오는 대로 `observation`(구간마다)·`decision`·`alert`·`progress`(약 1초마다)를 보낸다. 순서는 정해져 있지 않다(아래 「시스템 처리」 3). 판정 시간은 구간 `start_ms`·`end_ms`로 센다(`t_ms`는 서버가 형식만 검사한다, BE 명세 11.2). 필드와 예시는 BE 명세 11.2와 계약.

- **관절:** 9개 `[x, y, visibility]` — 코·왼눈·오른눈·왼귀·오른귀·입 왼쪽·입 오른쪽·왼어깨·오른어깨(MediaPipe 0·2·5·7·8·9·10·11·12). 사람이 없으면 `phase: "unmeasurable"`, `p: null`이다.
- **좌표:** MediaPipe 원본. x, y는 영상 크기에 대한 비율(소수 5자리), visibility는 소수 2자리. y는 아래로 커진다. 영상은 반전하지 않아 사용자 왼어깨가 화면 오른쪽(큰 x)에 있다.
- **범위:** 서버는 x·y가 -1~2, visibility가 0~1을 벗어난 관절이 하나라도 있으면 그 구간을 거절하고 `closed(bad_message)`로 측정을 끝낸다(BE `FrameInterval`). 그래서 앱이 범위 안으로 자르고, 추적기가 주지 않았거나 숫자가 아닌 관절이 있는 프레임은 좌표 없이 `unmeasurable`로 보낸다(채운 값이 실제 위치로 판정·학습에 들어가지 않게). 부분 좌표를 채워 `running`으로 보내는 경우는 없다.
- **가려진 관절도 좌표는 온다.** MediaPipe가 위치를 추정해 준다. 어깨가 화면 안에 있고 9개 관절 값이 모두 있으면 좌표를 보내고, **고개 돌림은 거르지 않는다**: 서버가 채점하고 ML이 판별한다(11/19 팀장 확인). 얼굴 점의 visibility가 낮아도 어깨가 보이면 `running`이다.
- **프레임 간격은 일정하지 않다.** 보통 초당 약 10~16장, 느린 PC는 6~10장이라 구간 길이도 그만큼 달라진다. 시간은 개수가 아니라 `t_ms`로 센다. 시각은 앱 시계(`t_ms`·`start_ms`·`end_ms`) 기준이다. 서버는 3초 확정·회복·다시 알림을 구간 시간으로 센다(서버 현재 시각을 쓰지 않음 — 도착 시각이 아니라 찍은 시각이라 네트워크 지연이 섞이지 않는다).
- **측정 불가(`unmeasurable`):** 앱이 사용자 위치를 판별하지 못한 프레임(양 어깨 중 하나라도 안 보임 — visibility 0.65 미만 또는 화면 가장자리 2% 안, 2026-10-22부터 유예 없이 바로), 사람이 없는 프레임, 추적기가 관절을 주지 않은 프레임은 `phase: "unmeasurable"`, `t_ms`, `p: null`로 보낸다(관절이 빠진 프레임은 판정에도 학습에도 쓸 수 없고 채운 좌표는 가짜 데이터로 남음, [ADR 0021](../../decisions/0021-app-sends-information-server-judges.md)). 새 프레임이 없이 0.5초가 지난 구간은 `t_ms` 없이 `phase: "unmeasurable"`, `p: null`이다.
- **한 구간에 한 장:** 같은 시각에 프레임이 두 장 오면 나중 것을 보낸다. 추적이 늦어 이미 닫힌 구간보다 앞선 시각의 프레임이 오면 버린다(그 시간은 이미 보냄).
- **왜 프레임마다 보내나:** 여러 장을 묶으면 서버가 쓸 수 있는 장을 평균해 판정했는데(#143 전 BE `FrameFeatures.interval`. #143 뒤에는 구형 묶음도 평균하지 않고 마지막 한 장만 쓴다), 고개를 돌린 장·손에 가려진 장이 섞이면 평균이 판정을 흐린다. 프레임마다 보내면 장마다 따로 판정되고, 판별 가능 시간(`valid_ms`)도 프레임 단위로 정확해진다. 서버 부담(추론·저장이 초당 약 10번)은 감수하기로 했다.

### 5.2 쉬기·자리 비움·판정 불가·종료

일시정지·카메라 영상 멈춤·종료는 판단이 아니라 사실이라 앱이 알린다(메시지가 안 오는 것만으로는 네트워크 끊김과 구별할 수 없다). 처리는 세 가지뿐이다.

| 처리 | 원인 | 앱이 보내는 것 | DB 제외 사유 |
|---|---|---|---|
| ① 계속 측정, 그 프레임만 판정 불가 | 어깨가 안 보임, 관절을 못 찾음, 사람이 없음, 새 프레임 없이 0.5초 | `phase: "unmeasurable"`, `p: null`(프레임이 있으면 `t_ms`) | `UNMEASURABLE` |
| ② 일시정지, 「측정 재개」로 이어 감 | 사용자 「잠시 쉬기」 | `phase: "rest"`(`t_ms`·`p` 없음) | `PAUSE` |
| | 카메라 영상이 1초 넘게 안 들어옴(연결은 그대로, 예: 다른 USB를 꽂음). 안내 「인식 중입니다. 3초 후에 측정 재개 버튼을 눌러주세요.」 | `phase: "away"`(`t_ms`·`p` 없음) | `ABSENCE` |
| ③ 측정 종료, 그때까지 저장 | 사용자 「측정 종료」, 작은 카메라 창 X(데스크톱 앱), 쓰던 카메라가 빠짐, 측정 중 영상 크기가 바뀜 | `end {end_ms}` | — |
| | 앱을 닫거나 새로 고침, 네트워크 끊김 | (연결이 끊김) 서버가 마지막 구간 끝에서 끝내고 저장. 앱은 다시 연결하지 않는다 | — |
| | 쉬기가 오래 이어짐 | **아직 아무도 하지 않음** — 판정 불가 30분과 같은 방식으로 서버가 쉬기 30분에 끝내는 안이 있다(FE 제안서 「지금 하지 않는 것」, BE-13). 앱에는 타이머가 없다 | — |
| | KST 00:00(팀 회의, ADR 0029) | 서버가 자기 시계로 이전 세션을 저장하고 같은 연결을 서버가 만든 새 세션으로 잇는다(`decision(session_ended)` → `session_rollover`, BE-6 ① B안). 새 세션을 못 만들면 `closed(day_changed)` | — |
| | 서버가 닫음: `limit_reached`, `unauthorized`, `session_lost`, `server_shutdown` | 5.3 | — |

DB 규칙(V2.3)에 맞춰 앱이 지킬 것:

- 제외 사유는 하나만 붙는다(우선순위 `ABSENCE` → `PAUSE` → `MISSING` → `UNMEASURABLE`). 앱은 `rest`와 `away`를 겹쳐 보내지 않는다. 쉬는 중 카메라 영상이 멈추면 우선순위대로 `away`로 바꾼다.
- 제외 구간의 시작·끝은 서버가 0.5초 경계에 맞춘다. 앱은 `rest`·`away`로 바뀐 시각을 `t_ms` 그대로 보낸다(그 시각에 구간을 닫는다).
- 앱은 `MISSING`을 보내지 않는다. 서버가 구간이 빠진 것을 찾으면(`event.reason` `missing`·`missing_sequence`) 서버가 저장한다.
- 판정 불가 시간을 빼는 규칙은 서버가 정한다. 앱은 받은 대로 보인다. 짧은 끊김을 같은 사건으로 잇는 처리는 요청하지 않는다.
- `summary.valid_ms`는 판정한 구간 길이만 더한다. 구간이 프레임 1장이라 판별 가능한 프레임 시간과 같다(BE-5 ② 닫음). 프레임 하나는 찍힌 시각부터 다음 프레임까지 최대 0.5초다. 앱은 측정 시간을 `summary`로 보이고, 프레임 `t_ms`를 촬영 시각 그대로 보내면 된다. `observation` 4.0에는 `valid_ms`가 없다.

### 5.3 서버 → 앱

| `type` | 앱이 하는 일 |
|---|---|
| `ready` | `features`를 보내기 시작한다(밀린 구간부터). `started_at`(서버가 S1을 받은 시각)을 기록의 시작 시각·오늘 날짜로 |
| `ack` | 읽지 않는다(모르는 메시지로 버림). 서버는 PR #143부터 보내지 않는다([FE 제안서](fe-server-proposal.md) 요구 4). 그 전 서버가 보내도 앱 동작은 같다 |
| `observation` | **4.0**: `sequence`·`valid`·`posture`·`collapse_probability`·`hold_ms`·`recovery_ms`·`invalid_reason`. 구간마다 바로 온다(프레임 속도만큼). 판정 불가면 `posture`·`collapse_probability`는 `null`, `hold_ms`·`recovery_ms`는 0. 경고 중 good이면 회복 상자 「좋아요, 그대로 있어 주세요」와 게이지(`recovery_ms` ÷ 정책 회복 시간, 열린 사건에서만 값이 있음). 앱은 `sequence`가 화면에 있는 결과보다 작거나 같으면 버린다. `hold_ms`(서버가 3초 확정에 쓰는 이탈 연속 시간)는 주의 상자의 게이지(÷ 정책 hold 시간)로 그대로 그린다 — 앱은 시간을 세지 않는다. 3.0도 읽는다(`valid`·`collapse_probability`·`invalid_reason`만 필수, 3.0이면 주의·게이지 없음. 운영 서버는 11/10부터 4.0). 상태 알약과 점수. 점수 = `100 × (1 − collapse_probability)`(`valid`일 때만, 표시용 변환). `posture: 'bad'`(서버가 `threshold`를 적용한 순간 판정)이면 확정 전이라도 주의 「자세가 흐트러지고 있어요」 — 소리·팝업 없음, 3초 확정은 `decision`. `valid`는 서버만 아는 판정 불가를 위해서만 본다 — 앱이 정한 판정 불가(어깨 안 보임·관절 빠짐·사람 없음)는 서버를 기다리지 않고 바로 표시. 서버의 `valid: false`는 PR #143 뒤에는 측정 불가·`rest`·`away`·특징 계산 불가(예: 어깨 폭 0)뿐이고(고개 돌림·visibility만으로는 거짓이 되지 않음), 그 전 서버는 고개 돌림·코·어깨 정확도 0.65 미만·화면 가장자리·어깨 폭 10% 미만도 거짓으로 보낸다. `valid: true`인 `bad`도 유효한 측정이다(`valid`는 바른 자세 여부가 아님). 문구는 사유(`invalid_reason`)와 상관없이 「얼굴과 어깨가 보이지 않아요」(고개 돌림 전용 문구는 11/19 뺌). 기록에 모델 버전을 저장하지 않는다(4.0에 없음, 예전 기록의 `modelVersion`은 그대로 읽음) |
| `progress` | 측정 시간·유지율·알림 수(`summary`). `paused_reason` |
| `decision` | 사건 표와 숫자. `collapse_confirmed`·`reminder`면 「자세가 흐트러졌어요」, `recovery_confirmed`·`interrupted`·`session_ended`면 해제 |
| `alert` | 토스트·소리·데스크톱 팝업. 다만 그 사건이 이미 닫힌 뒤(`event_id`가 마지막 `recovery_confirmed`·`interrupted`·`session_ended`의 `event_id`보다 작음)나 「측정 종료」 뒤에 온 것은 울리지 않는다. kafka 모드에서는 `alert`가 저장 서비스를 거쳐 다른 토픽으로 와서 늦게 도착할 수 있다 |
| `stalled` | 측정 화면의 카메라 칸 가운데에 겹친 띠(화면 배치는 그대로)와 「연결 상태」 칸에 「서버에 문제가 생겨 잠시 분석을 멈췄어요. 측정은 계속돼요」. 점수와 마지막 자세 표시는 그대로 두고 확정·회복 게이지만 숨긴다(멈춰 보이지 않게, 회색 화면은 쓰지 않음). 「측정 종료」 뒤에 오는 것(kafka 모드에서 저장이 3초 넘게 걸릴 때)은 문구로 보이지 않고, 앱이 바로 S4를 읽어 결과 화면으로 넘어가는 신호로 쓴다(아래 S4). 연결은 유지되고 다음 `observation`·`progress`가 오면 지운다. 추론 호출이 실패하면(502·503) 그 구간은 누락으로 하고 온다. kafka 모드에서는 구간을 Kafka에 못 쓸 때(그 구간 누락)와, 구간을 받은 뒤 5초 넘게 판정 결과가 없을 때도 온다(결과가 다시 오기 전까지 한 번만, `RealtimeHandler.checkStalled`) 12/07부터: `stalled` 뒤에도 서버 메시지가 5초 더 없으면 측정 자리를 「서버 응답을 기다리고 있어요」로 덮고, 마지막 메시지에서 30초가 지나면 측정을 끝낸다(`stalled`는 한 번만 오므로 앱은 메시지가 없는 시간으로 판단, ADR 0024 결정 5). |
| `closed` | 아래 표 |

| `closed.reason` | 앱 |
|---|---|
| `ended` | 종료 화면. `ended_at`(= `started_at` + `total_ms`)을 기록의 종료 시각·오늘 날짜로. 다른 사유에서 `ended_at`이 null이면(끝나기 전에 닫힘) 기록은 「종료 미확인」, 종료 시각은 서버 시작 + 마지막 `progress`의 `total_ms`로 둔다 |
| `day_changed` | 자정에 이전 세션은 저장됐지만 서버가 새 세션을 만들지 못함(BE 11.3 — 정상 자정은 `session_rollover`). 기록을 남기고 「자정이 지나 측정을 마쳤어요. 자정 전까지 저장됐어요. 새 측정을 시작해 주세요.」(자동으로 새 S1을 하지 않는다 — 자리 없음·DB 장애라 바로 다시 해도 실패하기 쉬움) |
| `limit_reached` | 종료 화면 + 「한 번에 측정할 수 있는 시간을 넘어 측정을 마쳤어요」 |
| `unmeasurable_timeout` | 판별 불가·자리 비움이 30분(서버 기본, `POSEGOOD_UNMEASURABLE_TIMEOUT`) 이어져 서버가 저장하고 끝냄. 종료 화면 + 「자세를 확인할 수 없는 상태가 30분 이어져 측정을 마쳤어요. 그때까지 저장됐어요.」 |
| `session_lost`·`server_shutdown` | 측정 중(`ready` 뒤)이면 종료 화면(끊기기 전까지 저장됨 안내). `ready` 전 `session_lost`(kafka 모드에서 서버가 Kafka에 시작을 못 씀)는 측정이 없으므로 「지금은 측정을 시작할 수 없어요」 화면 |
| `unauthorized` | 측정 중(`ready` 뒤)이면 서버가 그때까지 저장하므로 「저장됨」(`lost`)으로 기록을 남기고 「비밀번호 변경이나 탈퇴로 로그인이 끝나 측정을 마쳤어요. 그때까지 저장됐어요」. `ready` 전이면 「로그인이 만료됐어요」, 로그인 화면 |
| `not_owner`·`bad_message` | 「측정을 이어갈 수 없어요」, 앱 버그로 기록. `bad_message`가 측정 중(`ready` 뒤)이면 서버가 그때까지 저장하므로 기록을 「저장됨」(`lost`)으로 남긴다. 모르는 사유도 `bad_message`로 본다. 계약에 남은 `no_baseline`은 서버가 보내지 않아(기준은 S1로 받음) 앱도 따로 다루지 않는다 |

측정 화면의 상태(`features/session/live/LiveSessionPage.tsx`): 확정·회복까지의 게이지는 서버 값(`hold_ms`·`recovery_ms`)으로 그린다.

| 화면 상태 | 알약 문구 | 오는 것 |
|---|---|---|
| 연결 중 | 서버에 연결하고 있어요 | S1 응답 전·`ready` 전 |
| 첫 판정 전 | 자세를 똑바로 해주세요 | 사람이 잡혔고 `observation`이 아직 없음 |
| 바른 자세 | 바른 자세예요 | `observation.valid: true`, 열린 사건 없음 |
| 흐트러지기 시작 | 자세가 흐트러지고 있어요(주의 색, 소리 없음). 주의 상자에 게이지(`hold_ms` ÷ 정책 hold 시간) | `observation.posture: 'bad'`, 열린 사건 없음(확정 전, 4.0 서버만) |
| 자세가 흐트러짐 | 자세가 흐트러졌어요(카메라 테두리 강조) | `decision(collapse_confirmed·reminder)` 뒤 해제 전 |
| 회복 중 | 자세가 흐트러졌어요(확정 전까지 유지). 회복 상자에 게이지(`recovery_ms` ÷ 정책 회복 시간) | 위 상태 + `observation.posture: 'good'` |
| 판정 불가 | 자세를 확인할 수 없어요 | 앱이 정한 판정 불가(어깨가 안 보임·사람 없음 — `phase: "unmeasurable"`, `p: null`)는 서버를 기다리지 않고 바로(`LiveState.placeable`). 서버만 아는 판정 불가는 `observation.valid: false`. 서버 PR #143(ADR 0053) 뒤에는 특징을 계산할 수 없을 때(예: 어깨 폭 0)뿐이고, 그 전 서버는 고개 돌림·정확도·가장자리·거리로도 보낸다. 사유(`invalid_reason`, #143 전 서버는 `head_turn`도 보냄)와 상관없이 같은 문구 |
| 쉬는 중 | 쉬는 중 | 앱의 `rest` |
| 영상 기다림 | 카메라 영상을 기다리고 있어요 | 앱의 `away` |
| 분석 멈춤 | 연결 상태 칸에 안내 | `stalled` |
| 마무리 | 측정을 마무리하고 있어요 | `end` 뒤 `closed` 전 |

### 5.4 자세 등록

**3초 동안의 자세 평균은 앱(FE)이 내서 측정 시작(S1)에 싣는다.** B1·WS 등록은 쓰지 않는다. **측정할 때마다** 측정하기에서 등록하고 바로 측정한다. 측정이 끝나면(카메라를 끄거나 다시 열 때도) 앱은 그 기준을 버린다. 서버도 그 측정 동안만 메모리에 두고 MySQL에 저장하지 않는다(12/01, [ADR 0055](../../decisions/0055-baseline-per-measurement.md), [계획 0107](../../plans/active/0107-baseline-memory-only.md)). 회원가입·설정에서는 등록하지 않는다.

| 단계 | 앱 | 서버 |
|---|---|---|
| 1 | 얼굴·어깨가 보이면 3·2·1 뒤 촬영. 판정 가능 프레임(코·양 어깨 visibility 0.65 이상, 화면 2% 안쪽, 어깨 폭이 화면 너비 10% 이상, 양 귀 좌표 있음)만 쓰고, 쓸 수 없는 프레임이나 1초 넘는 빈틈이 있으면 처음부터 다시 센다 | — |
| 2 | 3초가 지나고 20장 이상이면 관절 9개 x·y를 **쓴 프레임 수로 나눈 단순 평균**(소수 5자리). 평균이 0~1 밖이면 보내지 않고 「화면 안으로」 안내 | — |
| 3 | 평균을 앱 메모리에 두고 바로 S1(6.1, 본문은 [S1](#api-s1)) | 좌표를 그 측정 동안 메모리에 보관, MySQL 저장 없음(서버 쪽 방법은 BE가 정함) |
| 4 | 측정이 끝나면(종료·끊김·실패), 카메라를 끄거나 다시 열면 앱은 이 기준을 버리고 다음 측정은 1부터 한다 | 세션이 끝나면 메모리에서 사라짐. 측정에 쓴 9점은 HDFS `features.jsonl`에 남음 |

기준 특징값은 저장하지 않고 판정 때 서버가 좌표에서 계산한다. 이 PC에는 기준을 저장하지 않는다.

## 6. 흐름

### 6.1 측정 한 번

| 단계 | 앱 | 서버 |
|---|---|---|
| 1 | 측정하기에서 자세 등록(5.4, 앱 안에서 끝남) | — |
| 2 | 등록이 끝나면 바로 S1 `PUT /sessions/{id}` `{policy, baseline}`([S1](#api-s1)) | 200 `SessionView` (= `t_ms` 0) |
| 3 | WS 연결 → `hello {purpose:"measure", session_id}` | `ready` (5초 안) |
| 4 | 프레임마다 `features {sequence, start_ms, end_ms, phase, t_ms, p}`(밀린 구간부터) | 구간마다 `observation` → (사건이 있으면 `decision` → `alert`) → `progress` |
| 5 | 「측정 종료」 → `end {end_ms}` | `decision(session_ended)` → `closed(ended)` (5초 안) |
| 6 | 5초 안에 `closed`가 없으면 S4 | 저장된 결과 |

```mermaid
sequenceDiagram
  participant A as 앱
  participant S as 입출구 서버(api·ws)
  A->>S: S1 PUT /sessions/{id} {policy, baseline}
  S-->>A: 200 SessionView (t_ms 0)
  A->>S: WS 연결, hello {purpose:"measure", session_id}
  S-->>A: ready
  loop 프레임마다
    A->>S: features {sequence, start_ms, end_ms, phase, t_ms, p}
    S-->>A: observation
    S-->>A: decision · alert (사건이 있을 때)
    S-->>A: progress
  end
  A->>S: end {end_ms}
  S-->>A: decision(session_ended) → closed(ended)
```

### 6.2 가입·로그인

| 단계 | 앱 | 서버 |
|---|---|---|
| 1 | 가입: A2(4장) / 로그인: A3 | 200 사용자 + access 토큰(본문)·refresh 쿠키 / 409 `ACCOUNT_EXISTS` / 401 / 403 `ACCOUNT_CLOSED` |
| 2 | W1, R1 | 판정 기준, 기록 |
| 3 | 가입·로그인 모두 홈(측정하기). 자세는 측정할 때 등록(5.4) | — |

### 6.3 측정 중 끊김

| 단계 | 앱 | 서버 |
|---|---|---|
| 1 | WS가 끊김. 재연결하지 않고 측정을 끝낸다(결과 화면에 「서버 연결이 끊겨 측정을 마쳤어요. 저장이 확인되면 기록에 나와요」, ADR 0024. 화면을 막는 팝업은 12/07에 없앰). 소켓이 열린 채 서버 메시지만 없으면 5초부터 측정 자리를 「서버 응답을 기다리고 있어요」(기기 `offline`이면 바로 「인터넷 연결을 확인해 주세요」)로 덮고, 30초가 되면 앱이 연결을 닫아 같은 방식으로 끝낸다 | 마지막으로 받은 구간 끝에서 세션 종료·저장(BE 명세 11.3) |
| 2 | 마지막 `progress`로 종료 화면 | — |

## 7. API 상세

API마다 요구사항, Request, 시스템 처리, Response 순서로 적는다. 최종 편집: 2026-11-10. 완성도 체크는 「구현됨」(앱과 서버 모두), 「서버만」(앱이 부르지 않음), 「구현 전」(서버에 없음)이다. JSON 예시는 [BE API 명세](../api-spec.md)의 실제 실행 값(2026-10-29, 합성 계정)에서 가져왔고, 그와 다른 것은 표시했다. 필드 규칙이 바뀌면 BE API 명세가 기준이다.

### 7.0 공통 형식

**Headers**

| 헤더 | 값 | 붙이는 API |
|---|---|---|
| `Content-Type` | `application/json` | 본문이 있는 요청 |
| `Authorization` | `Bearer <access_token>` | 로그인이 필요한 요청 |
| `X-PoseGood-User-Id` | 로그인 응답의 `user_id` | 「계정 헤더」로 표시한 요청 |

refresh 쿠키가 실리도록 앱은 `credentials: 'include'`로 보낸다.

**성공 응답**은 값을 그대로 본문에 담는다. `statusCode`·`data` 같은 공통 봉투는 없다. 본문이 없으면 204다.

**오류 응답**은 모두 아래 형식이다. `code`로 구분하고 앱 동작은 [2장](#2-오류-코드별-앱-동작)을 따른다. 아래 표에는 API별로 올 수 있는 `code`만 적는다.

```json
{
  "code": "CONFLICT",
  "message": "conflicting session end",
  "error": "conflicting session end"
}
```

<a id="api-a2"></a>

### A2 · /auth/register

- **API 이름:** 회원가입
- **기능명:** 회원가입
- **메서드:** POST
- **완성도 체크:** 구현됨
- **인증:** 공개

#### 요구사항

사용자가 이메일, 비밀번호, 이름, 동의 내역으로 계정을 만들고 바로 로그인한다. 필수 동의 5개는 항상 보내고, 선택 정보에 동의한 경우만 나이·직업을 보낸다.

#### Request

**Body**

| 필드 | 타입 | 필수 | 규칙 |
|---|---|---|---|
| `email` | string | 필수 | 이메일 형식, 254자 이하 |
| `password` | string | 필수 | 12자 이상, UTF-8 72바이트 이하 |
| `profile.name` | string | 필수 | 1~30자 |
| `profile.age` | int \| null | 선택 | 14~120, 선택 정보 동의가 있을 때만 |
| `profile.occupation` | string \| null | 선택 | 1~80자, 선택 정보 동의가 있을 때만 |
| `consents[].type` | enum | 필수 | `TERMS`·`ACCOUNT_INFO`·`POSE_COORDINATES`·`MEASUREMENT_RECORD`·`AGE_14_OVER` 모두, 선택 `OPTIONAL_PROFILE` |
| `consents[].document_version` | string | 필수 | 고정 `service-v2` |

```json
{
  "email": "demo-c6904326@example.invalid",
  "password": "synthetic-password-1",
  "profile": { "name": "합성 사용자", "age": null, "occupation": null },
  "consents": [
    { "type": "TERMS", "document_version": "service-v2" },
    { "type": "ACCOUNT_INFO", "document_version": "service-v2" },
    { "type": "POSE_COORDINATES", "document_version": "service-v2" },
    { "type": "MEASUREMENT_RECORD", "document_version": "service-v2" },
    { "type": "AGE_14_OVER", "document_version": "service-v2" }
  ]
}
```

#### 시스템 처리

1. 본문 형식과 필드 규칙을 검증한다.
2. 이메일의 앞뒤 공백을 지우고 소문자로 바꾼다.
3. 비밀번호를 BCrypt(강도 12)로 해싱한다.
4. 이미 쓰는 이메일이면 중단한다. 탈퇴 접수 뒤 최종 삭제 전인 계정도 포함한다.
5. 계정과 동의를 한 트랜잭션으로 저장하고 기본 판정 정책(3초, 3초, 60초, 0.7)을 연결한다.
6. access 토큰을 본문으로, refresh 토큰을 쿠키로 발급한다.

#### Response

`200 OK` + `Set-Cookie: posegood_refresh=…; Path=/; Max-Age=1209600; HttpOnly; SameSite=Lax; Secure`. `Secure`는 운영 서버(`POSEGOOD_COOKIE_SECURE=true`)에서 붙고, 로컬 http 개발 서버에서는 없다.

```json
{
  "user_id": "1",
  "email": "demo-c6904326@example.invalid",
  "profile": { "name": "합성 사용자", "age": null, "occupation": null },
  "today": "2026-10-29",
  "access_token": "eyJhbGciOiJIUzI1NiJ9.…",
  "token_type": "Bearer",
  "expires_in": 1800
}
```

| HTTP | code | 의미 |
|---|---|---|
| 400 | `INVALID_CONTRACT` | 형식·범위 위반 |
| 400 | `INVALID_PASSWORD` | 비밀번호 규칙 위반 |
| 400 | `CONSENT_REQUIRED` | 필수 동의 누락·중복, 다른 문서 버전, 선택 동의 없이 나이·직업 입력 |
| 409 | `ACCOUNT_EXISTS` | 이미 쓰는 이메일 |

<a id="api-a3"></a>

### A3 · /auth/login

- **API 이름:** 로그인
- **기능명:** 로그인
- **메서드:** POST
- **완성도 체크:** 구현됨
- **인증:** 공개

#### 요구사항

사용자가 이메일과 비밀번호로 로그인하고 토큰을 받는다.

#### Request

**Body**

```json
{
  "email": "demo-c6904326@example.invalid",
  "password": "synthetic-password-1"
}
```

#### 시스템 처리

1. 본문 형식을 검증한다.
2. 비밀번호를 비교한다. 없는 이메일도 더미 해시와 비교해 응답 시간으로 계정 유무를 알 수 없게 한다.
3. 탈퇴 접수한 계정이면 비밀번호가 맞을 때만 403으로 알린다.
4. access 토큰을 본문으로, 새 refresh 토큰을 쿠키로 발급한다.

#### Response

`200 OK` + refresh 쿠키. 본문은 [A2](#api-a2)와 같다.

| HTTP | code | 의미 |
|---|---|---|
| 400 | `INVALID_CONTRACT` | 형식·범위 위반 |
| 401 | `INVALID_CREDENTIALS` | 이메일·비밀번호 불일치 |
| 403 | `ACCOUNT_CLOSED` | 탈퇴 접수한 계정 |

<a id="api-a4"></a>

### A4 · /auth/me

- **API 이름:** 내 정보 조회
- **기능명:** 로그인 유지
- **메서드:** GET
- **완성도 체크:** 구현됨
- **인증:** 로그인 필요

#### 요구사항

앱 시작 때 로그인한 사용자를 확인하고, 서버 기준 오늘 날짜를 받는다.

#### Request

본문 없음.

#### 시스템 처리

1. access 토큰으로 사용자를 확인한다.
2. 계정이 활성인지 확인한다.
3. 계정 정보와 KST 오늘 날짜를 돌려준다.

#### Response

`200 OK`

```json
{
  "user_id": "1",
  "email": "demo-c6904326@example.invalid",
  "profile": { "name": "합성 사용자", "age": null, "occupation": null },
  "today": "2026-10-29"
}
```

| HTTP | code | 의미 |
|---|---|---|
| 401 | `UNAUTHENTICATED` | 로그인 없음 또는 만료 |

<a id="api-a5"></a>

### A5 · /auth/logout

- **API 이름:** 로그아웃
- **기능명:** 로그아웃
- **메서드:** POST
- **완성도 체크:** 구현됨
- **인증:** 공개, refresh 쿠키

#### 요구사항

이 기기의 로그인을 끝낸다. 다른 기기의 로그인은 유지한다.

#### Request

본문 없음.

#### 시스템 처리

1. 쿠키의 refresh 토큰을 철회한다. 쿠키가 없거나 모르는 토큰이어도 성공으로 답한다.
2. 쿠키를 지운다.
3. access 토큰은 철회하지 않는다. 앱이 버리며, 서버에서는 만료까지 최대 30분 통한다.

#### Response

`204 No Content` + `Set-Cookie: posegood_refresh=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure`. `Secure`는 운영 서버(`POSEGOOD_COOKIE_SECURE=true`)에서 붙고, 로컬 http 개발 서버에서는 없다.

<a id="api-a6"></a>

### A6 · ~~/auth/password~~ — 삭제 (2026-12-01)

로그인한 사용자가 현재 비밀번호로 비밀번호를 바꾸던 서버 API다. 프로필 설정의 비밀번호 변경은 11/30부터 비밀번호 찾기와 같은 메일 코드 API(A9·A20·A10)를 써서 부르는 곳이 없어 지웠다([계획 0062](../../plans/active/0062-remove-unused-apis.md) 3단계).

<a id="api-a7"></a>

### A7 · /auth/account

- **API 이름:** 탈퇴 접수
- **기능명:** 회원탈퇴
- **메서드:** DELETE
- **완성도 체크:** 구현됨
- **인증:** 로그인 필요, 계정 헤더

#### 요구사항

로그인한 계정의 탈퇴를 접수한다. 되돌릴 수 없고, 서버 자료는 30일 보관한 뒤 삭제한다. 최종 삭제 전까지 같은 이메일로 다시 가입할 수 없다.

#### Request

**Body:** 없음. 앱은 확인 창에서 「탈퇴」를 누르면 본문 없이 보낸다(11/17, FE 제안서 요구 1).

서버는 본문을 읽지 않는다. 옛 앱이 보내는 `{"password": "…"}`는 틀린 값이어도 무시하고 204다(BE #131, 11/17). 비밀번호 없는 Discord 가입 계정도 탈퇴할 수 있다.

#### 시스템 처리

1. `deletion_request`(REQUESTED)를 추가하고 계정을 CLOSED로 바꾼다.
3. refresh 토큰을 모두 철회하고, 진행 중 세션을 메모리에서 뺀다.
4. 유예 30일 뒤 Spark J3(매일 04:00)가 HDFS 사용자 폴더와 DB 행을 지운다. API는 삭제하지 않는다.

#### Response

`204 No Content` + 쿠키 삭제

| HTTP | code | 의미 |
|---|---|---|
| 401 | `UNAUTHENTICATED` | 로그인 없음 또는 만료 |
| 409 | `AUTH_CHANGED` | 계정 헤더가 로그인 계정과 다름 |
| 503 | `ACCOUNT_BUSY` | 같은 계정 작업이 진행 중 |

<a id="api-a8"></a>

### A8 · /auth/refresh

- **API 이름:** 로그인 유지
- **기능명:** 로그인 유지
- **메서드:** POST
- **완성도 체크:** 구현됨
- **인증:** 공개, refresh 쿠키

#### 요구사항

refresh 쿠키로 새 access 토큰과 새 refresh 토큰을 받아 로그인을 이어 간다.

#### Request

본문 없음.

#### 시스템 처리

1. 쿠키의 refresh 토큰을 확인한다.
2. 새 access·refresh 토큰을 발급하고 옛 토큰은 바뀐 것으로 표시한다.
3. 바뀐 토큰을 30초 안에 다시 쓰면 한 번 더 새 토큰을 준다(여러 탭 동시 갱신).
4. 그 뒤 재사용은 탈취로 보고 그 사용자의 refresh 토큰을 모두 철회한 뒤 401로 답한다.
5. 실패하면 쿠키를 지운다.

#### Response

`200 OK` + 새 refresh 쿠키

```json
{
  "user_id": "1",
  "access_token": "eyJhbGciOiJIUzI1NiJ9.…",
  "token_type": "Bearer",
  "expires_in": 1800,
  "today": "2026-10-29"
}
```

| HTTP | code | 의미 |
|---|---|---|
| 401 | `UNAUTHENTICATED` | 쿠키 없음, 모르는 토큰, 만료(14일), 철회, 유예 뒤 재사용, 탈퇴한 계정 |

<a id="api-w1"></a>

### W1 · /workspace (GET)

- **API 이름:** 설정 조회
- **기능명:** 프로필 수정, 판정 기준 설정
- **메서드:** GET
- **완성도 체크:** 구현됨
- **인증:** 로그인 필요, 계정 헤더

#### 요구사항

프로필, 판정 기준, 알림 설정, 선택 동의 상태를 한 번에 받는다.

#### Request

본문 없음.

#### 시스템 처리

1. 계정의 프로필, 판정 정책, 알림 설정, 동의 상태를 읽는다.
2. 기록 목록(`records`)은 12/02부터 담지 않는다(FE 제안서 옛 요구 11). 기록은 [R1](#api-r1)로 받는다.

#### Response

`200 OK`. `rules`는 초 단위이고 필드는 camelCase다.

```json
{
  "schema_version": "2.0",
  "profile": { "name": "합성 사용자", "age": null, "occupation": null },
  "rules": {
    "holdSeconds": 3,
    "recoverSeconds": 3,
    "realertSeconds": 60,
    "threshold": 0.7
  },
  "preferences": { "alerts_on": true, "alert_sound_volume": 60 },
  "consents": { "optional_profile": false }
}
```

| HTTP | code | 의미 |
|---|---|---|
| 401 | `UNAUTHENTICATED` | 로그인 없음 또는 만료 |
| 409 | `AUTH_CHANGED` | 계정 헤더가 로그인 계정과 다름 |

<a id="api-w2"></a>

### W2 · /workspace (PUT)

- **API 이름:** 설정 저장
- **기능명:** 프로필 수정, 판정 기준 설정
- **메서드:** PUT
- **완성도 체크:** 구현됨
- **인증:** 로그인 필요, 계정 헤더

#### 요구사항

프로필, 판정 기준, 알림 설정을 저장한다. 바꾼 판정 기준은 다음 세션부터 적용한다.

#### Request

**Body** — 세 개를 모두 보낸다.

| 필드 | 타입 | 필수 | 규칙 |
|---|---|---|---|
| `profile` | object | 필수 | A2의 `profile`과 같은 규칙 |
| `rules.holdSeconds` | number | 필수 | 0 초과 10 이하, 0.5초 단위 |
| `rules.recoverSeconds` | number | 필수 | 0 초과 10 이하, 0.5초 단위 |
| `rules.realertSeconds` | int | 필수 | 1~180초 |
| `rules.threshold` | number | 필수 | 0 초과 1 이하, 소수 셋째 자리까지 |
| `preferences.alerts_on` | boolean | 필수 | 자세 알림 켜기 |
| `preferences.alert_sound_volume` | int | 선택 | 알림 소리 크기 0~100 JSON 정수(`60.0`·`"60"`·`null`은 400 `INVALID_CONTRACT`). 빠지면 그대로. W1은 항상 준다(기본 60, DB V3.2) |

```json
{
  "profile": { "name": "합성 사용자", "age": 30, "occupation": "합성 시험" },
  "rules": {
    "holdSeconds": 3,
    "recoverSeconds": 3,
    "realertSeconds": 60,
    "threshold": 0.7
  },
  "preferences": { "alerts_on": true, "alert_sound_volume": 60 }
}
```

#### 시스템 처리

1. 본문과 선택 정보 동의를 검증한다.
2. 정책 행은 고치지 않고, 같은 값의 행을 찾거나 새로 추가해 계정에 연결한다.
3. 프로필과 알림 설정을 저장한다. 동의와 기록은 바뀌지 않는다.

#### Response

`200 OK`. 본문은 [W1](#api-w1)과 같다.

| HTTP | code | 의미 |
|---|---|---|
| 400 | `INVALID_CONTRACT` | 형식·범위 위반 |
| 400 | `CONSENT_REQUIRED` | 선택 동의 없이 나이·직업 입력 |
| 409 | `AUTH_CHANGED` | 계정 헤더가 로그인 계정과 다름 |
| 503 | `ACCOUNT_BUSY` | 같은 계정 작업이 진행 중 |

<a id="api-b1"></a>

### B1 · /baselines

> **서버에서 지움(12/02, develop PR #174).** 앱은 12/01부터 부르지 않는다(ADR 0055). 아래는 기록으로 남긴 옛 형식이다.

- **API 이름:** 기준 자세 등록
- **기능명:** 기준 자세 등록
- **메서드:** POST
- **완성도 체크:** 구현됨
- **인증:** 로그인 필요, 계정 헤더

#### 요구사항

**12/01부터 앱은 부르지 않는다**(9점은 S1에 실음, [ADR 0055](../../decisions/0055-baseline-per-measurement.md)). 서버 API 정리는 BE 몫이다. 아래는 그 전의 설명이다.

앱이 3초 동안 판정 가능 프레임으로 낸 관절 9개 평균을 기준 자세로 저장한다. 앱 쪽 절차는 [5.4](#54-자세-등록)다.

#### Request

**Body**

| 필드 | 타입 | 필수 | 규칙 |
|---|---|---|---|
| `registration_id` | UUID | 필수 | 촬영마다 앱이 한 번 만든다. 재시도 때 같은 값 |
| `calibration_ms` | long | 필수 | 3,000~999,900(검증만) |
| `sample_count` | int | 필수 | 20~100,000(검증만) |
| `landmarks.{관절}` | `{x, y}` | 필수 | 관절 9개, 각 0~1 |

```json
{
  "registration_id": "7cc9f623-03be-4303-8a88-8da7e86b8a24",
  "calibration_ms": 3000,
  "sample_count": 20,
  "landmarks": {
    "nose": { "x": 0.5, "y": 0.4 },
    "left_eye": { "x": 0.52, "y": 0.37 },
    "right_eye": { "x": 0.48, "y": 0.37 },
    "left_ear": { "x": 0.56, "y": 0.38 },
    "right_ear": { "x": 0.44, "y": 0.38 },
    "mouth_left": { "x": 0.515, "y": 0.45 },
    "mouth_right": { "x": 0.485, "y": 0.45 },
    "left_shoulder": { "x": 0.65, "y": 0.62 },
    "right_shoulder": { "x": 0.35, "y": 0.62 }
  }
}
```

#### 시스템 처리

1. 본문을 검증한다. `registered_at`을 보내면 400이다.
2. 같은 `registration_id`와 같은 좌표면 기존 행을 돌려주고, 다른 좌표면 409로 답한다.
3. 좌표를 소수 다섯째 자리로 반올림해 새 행으로 저장한다. 과거 행은 고치지 않는다.
4. 서버가 받은 시각을 `registered_at`으로 돌려준다.

#### Response

`200 OK`

```json
{
  "schema_version": "2.0",
  "baseline_id": "6a455fa8-04c6-3fec-bcfb-023f759553cb",
  "registered_at": "2026-10-28T16:05:05.485Z",
  "landmarks": {
    "nose": { "x": 0.5, "y": 0.4 },
    "left_eye": { "x": 0.52, "y": 0.37 },
    "right_eye": { "x": 0.48, "y": 0.37 },
    "left_ear": { "x": 0.56, "y": 0.38 },
    "right_ear": { "x": 0.44, "y": 0.38 },
    "mouth_left": { "x": 0.515, "y": 0.45 },
    "mouth_right": { "x": 0.485, "y": 0.45 },
    "left_shoulder": { "x": 0.65, "y": 0.62 },
    "right_shoulder": { "x": 0.35, "y": 0.62 }
  }
}
```

| HTTP | code | 의미 |
|---|---|---|
| 400 | `INVALID_CONTRACT` | 형식·범위 위반 |
| 409 | `CONFLICT` | 같은 `registration_id`에 다른 좌표 |
| 503 | `ACCOUNT_BUSY` | 같은 계정 작업이 진행 중 |

<a id="api-b2"></a>

### B2 · /baselines/current

> **서버에서 지움(12/02, develop PR #174).** 앱은 12/01부터 부르지 않는다(ADR 0055). 아래는 기록으로 남긴 옛 형식이다.

- **API 이름:** 현재 기준 자세 조회
- **기능명:** 기준 자세 등록
- **메서드:** GET
- **완성도 체크:** 구현됨(서버). **앱은 12/01부터 부르지 않는다**([ADR 0055](../../decisions/0055-baseline-per-measurement.md): 측정마다 새로 등록)
- **인증:** 로그인 필요, 계정 헤더

#### 요구사항

사용자의 가장 최근 기준 자세를 돌려준다. 앱은 쓰지 않으며, 서버 API는 그대로 둔다(정리는 서버 몫).

#### Request

본문 없음.

#### 시스템 처리

1. 계정이 활성인지 확인한다.
2. 그 사용자의 가장 최근 기준 자세를 돌려준다.

#### Response

`200 OK`. 본문은 [B1](#api-b1)과 같다.

| HTTP | code | 의미 |
|---|---|---|
| 404 | `BASELINE_NOT_FOUND` | 등록된 기준 자세 없음 |

<a id="api-s1"></a>

### S1 · /sessions/{id} (PUT)

- **API 이름:** 세션 생성
- **기능명:** 측정 시작
- **메서드:** PUT
- **완성도 체크:** 구현됨
- **인증:** 로그인 필요, 계정 헤더

#### 요구사항

앱이 만든 UUID로 측정 세션을 만든다. 서버가 S1을 받은 시각이 세션 시작이고, 앱은 응답을 받은 순간을 `t_ms` 0으로 삼는다.

#### Request

**Body**

| 필드 | 타입 | 필수 | 규칙 |
|---|---|---|---|
| `policy.hold_ms` | long | 필수 | 500ms 단위 |
| `policy.recovery_ms` | long | 필수 | 500ms 단위 |
| `policy.reminder_ms` | long | 필수 | 1,000ms 단위 |
| `policy.threshold` | number | 필수 | 0 초과 1 이하 |
| `baseline.<관절>.x`·`.y` | number | 필수 | 이 측정 직전에 찍은 관절 9곳(`nose`·`left_eye`·`right_eye`·`left_ear`·`right_ear`·`mouth_left`·`mouth_right`·`left_shoulder`·`right_shoulder`) 평균, 각 0..1(앱은 소수 5자리). B1 `landmarks`와 같은 모양 |

```json
{
  "policy": {
    "hold_ms": 3000,
    "recovery_ms": 3000,
    "reminder_ms": 60000,
    "threshold": 0.7
  },
  "baseline": {
    "nose": {"x": 0.5, "y": 0.4}, "left_eye": {"x": 0.52, "y": 0.37}, "right_eye": {"x": 0.48, "y": 0.37},
    "left_ear": {"x": 0.56, "y": 0.38}, "right_ear": {"x": 0.44, "y": 0.38},
    "mouth_left": {"x": 0.515, "y": 0.45}, "mouth_right": {"x": 0.485, "y": 0.45},
    "left_shoulder": {"x": 0.65, "y": 0.62}, "right_shoulder": {"x": 0.35, "y": 0.62}
  }
}
```

#### 시스템 처리

1. `policy`가 계정의 현재 값과 같은지 확인한다. 다르면 409다. `baseline`이 없거나 0..1 밖이면 400이다(옛 본문 `{policy, baseline_id}`도 400).
2. `monitor_session`에 정책·알림 설정을 고정하고(기준 칸은 NULL) 메모리에 판정 엔진과 기준 좌표를 둔다. 좌표는 DB에 저장하지 않는다(2026-12-01 [계획 0107](../../plans/active/0107-baseline-memory-only.md)).
3. 같은 UUID·같은 본문 재시도는 같은 세션을 돌려준다. 좌표가 다르면 409다.
4. 기록(R1)의 `server.baselineId`는 세션 UUID에서 계산한 UUID다(판정에는 쓰지 않는다).

#### Response

`200 OK`. 응답에 `started_at`은 없다. 시작 시각은 WS `ready.started_at`으로 받는다.

```json
{
  "schema_version": "1.0",
  "session_id": "41878c98-8d18-4c9c-a0c6-651d43064c8f",
  "policy": {
    "hold_ms": 3000,
    "recovery_ms": 3000,
    "reminder_ms": 60000,
    "threshold": 0.7
  },
  "timer_policy": "legacy-interrupt-v1",
  "ended": false,
  "last_sequence": -1,
  "summary": {
    "total_ms": 0,
    "valid_ms": 0,
    "normal_ms": 0,
    "deviation_ms": 0,
    "rest_ms": 0,
    "away_ms": 0,
    "unknown_ms": 0,
    "missing_ms": 0,
    "collapse_count": 0,
    "alert_count": 0,
    "interval_count": 0,
    "keep_rate": null,
    "events_per_hour": null,
    "mean_interval_ms": null,
    "mean_recovery_ms": null
  },
  "events": []
}
```

| HTTP | code | 의미 |
|---|---|---|
| 400 | `INVALID_CONTRACT` | 형식·범위 위반 |
| 404 | `SESSION_LOST` | DB 행은 있지만 서버 재시작으로 판정 상태가 사라짐 |
| 409 | `CONFLICT` | 재시도 본문 불일치, 설정 변경 |
| 409 | `MEASUREMENT_IN_PROGRESS` | 같은 계정이 다른 기기에서 측정 중(그 기기의 측정 연결이 열려 있거나 그 기기 S1 뒤 30초 안). `hello`도 같은 이유로 거절되고, 다른 기기가 먼저 연결했으면 `closed(session_lost)` |
| 429 | `LIMIT_REACHED` | 진행 중 세션 512개 초과 |
| 503 | `ACCOUNT_BUSY` | 같은 계정 작업이 진행 중 |

<a id="api-s4"></a>

### S4 · /sessions/{id} (GET)

- **API 이름:** 세션 상태 조회
- **기능명:** 측정 종료
- **메서드:** GET
- **완성도 체크:** 구현됨
- **인증:** 로그인 필요, 계정 헤더

#### 요구사항

`end` 뒤 `closed`가 오지 않았을 때 측정 결과를 받는다.

#### Request

본문 없음.

#### 시스템 처리

1. 메모리에 끝난 결과가 있으면 그대로 돌려준다(local 모드, 끝난 뒤 30분 보관).
2. 없으면 DB에 끝난 값(`ended_at`)이 있는지 본다. 있으면 R1 `server.view`와 같은 방식으로 다시 만든 값이다: `ended: true`, `events` 끝에 `session_ended`, `summary.total_ms`는 저장된 값, `last_sequence` -1, 사건의 `deviation_type`은 `unspecified`(develop 반영, PR #119 11/12). 서버가 재시작했거나 30분이 지나도 끝난 세션을 받을 수 있다. 앱은 사건 종류를 화면에 보이지 않아(기록에만 저장, R1도 같은 값) 영향이 없다. D-57이 합쳐지면 1번은 local 모드에서만 쓴다(BE·DevOps 11/12 합의).
3. 그것도 없으면 메모리의 진행 중 상태다. kafka 모드에서는 이 서버가 판정하지 않으므로 `ws`가 받은 마지막 `progress`·`decision`으로 요약·사건·순번을 채우고, 종료 사건과 저장 완료를 다 받았을 때만 `ended: true`다(D-57, 운영은 12/01부터 kafka). kafka 모드의 `closed`는 DB 저장 뒤에 오므로(D-67), 5초 뒤 부르는 S4는 대개 이 값이다.
4. 셋 다 없으면 404 `SESSION_LOST`.

앱 처리: S4는 `end` 뒤 5초 안에 `closed`가 없을 때, `end` 뒤 `stalled`가 왔을 때(kafka 3초), `end` 뒤 WS가 먼저 닫혔을 때 한 번만 읽는다. `summary.total_ms`가 화면보다 작으면 응답을 버리고 마지막 `progress`로 끝낸다. `ended: true` 응답(서버 확정본)은 사건까지 그대로 쓰고, `ended: false`(진행 중 메모리 값)이면서 `events`가 화면보다 적으면 화면에서 받은 `decision`을 그대로 둔다. 404면 「서버에서 이번 측정을 찾지 못했어요 — 사용자 잘못이 아니에요. 서버 문제로 이번 측정은 기록에 남지 않았어요」 오류 화면(500 그림)를 보이고, 이 기기에는 아무것도 남기지 않는다. 서버에 없는 것은 서버 고장이라 드물어야 하고, 서버가 받은 만큼은 열린 세션 행으로 남고, 서버가 닫지 않으므로 R1에는 나오지 않는다(드문 경우라 요청하지 않기로 함, [FE 제안서](fe-server-proposal.md) 0장, 11/16).

`closed` 없이 넘어왔고(5초 또는 `stalled`) 서버가 종료를 확인해 주지 않았으면(`session_ended` 없음) 결과 화면 맨 위에 「서버 응답이 늦어 결과를 먼저 보여 드려요 — 사용자 잘못이 아니에요. 측정 기록은 서버에 저장되고 있고, 저장이 확인되면 기록에 자동으로 반영돼요」를 띄운다(`LiveSessionPage` `lateResult`). 앱은 측정 중이 아닐 때 15초마다 R1을 다시 읽고, 거기 없으면 S4로 그 측정을 확인한다.

`last_sequence`로 비교하지 않는 것은 DB에서 다시 만든 응답(R1과 같은 방식)이 `last_sequence`를 -1로 주기 때문이다. 응답에 `session_ended` 사건이 없으면 R1·S4로 저장을 확인한다(앱이 켜진 동안, 메모리).

#### Response

`200 OK`

```json
{
  "schema_version": "1.0",
  "session_id": "41878c98-8d18-4c9c-a0c6-651d43064c8f",
  "policy": {
    "hold_ms": 3000,
    "recovery_ms": 3000,
    "reminder_ms": 60000,
    "threshold": 0.7
  },
  "timer_policy": "legacy-interrupt-v1",
  "ended": false,
  "last_sequence": 8,
  "summary": {
    "total_ms": 4500,
    "valid_ms": 4500,
    "normal_ms": 1500,
    "deviation_ms": 3000,
    "rest_ms": 0,
    "away_ms": 0,
    "unknown_ms": 0,
    "missing_ms": 0,
    "collapse_count": 1,
    "alert_count": 1,
    "interval_count": 0,
    "keep_rate": 0.3333333333333333,
    "events_per_hour": 800.0,
    "mean_interval_ms": null,
    "mean_recovery_ms": null
  },
  "events": [
    {
      "schema_version": "1.0",
      "session_id": "41878c98-8d18-4c9c-a0c6-651d43064c8f",
      "event_id": 1,
      "kind": "collapse_confirmed",
      "timestamp_ms": 3000,
      "onset_ms": 0,
      "onset_valid_ms": 0,
      "deviation_type": "left_lean",
      "reason": null
    }
  ]
}
```

| HTTP | code | 의미 |
|---|---|---|
| 404 | `SESSION_NOT_FOUND` | 세션이 없거나 다른 사용자의 것 |
| 404 | `SESSION_LOST` | 판정 상태가 사라짐 |

<a id="api-ws"></a>

### WS · /realtime

- **API 이름:** 실시간 측정
- **기능명:** 실시간 판정 수신, 측정 중 상태 표시, 자세 경고 알림
- **메서드:** WebSocket
- **완성도 체크:** 구현됨
- **인증:** `hello`의 `access_token`으로 연결 때 한 번

#### 요구사항

앱이 좌표를 보내고, 서버의 판정 결과를 같은 연결로 받는다. 연결 하나가 측정 한 번이고 재연결은 없다. 서버 안쪽을 Kafka로 전환해도([계획 0031](../../plans/active/0031-realtime-kafka-transition.md)) 앱의 연결과 메시지 형식은 바뀌지 않는다.

#### Request

연결 뒤 10초 안에 `hello`를 보낸다. 메시지 하나는 64KB 이하이고, 120초 동안 메시지가 없으면 연결이 끊긴다.

**`hello`**

```json
{
  "type": "hello",
  "purpose": "measure",
  "session_id": "41878c98-8d18-4c9c-a0c6-651d43064c8f",
  "access_token": "<access_token>"
}
```

**`features`** — `ready` 뒤에 프레임마다 구간 1개를 보낸다. `p`는 관절 9개의 `[x, y, visibility]`이다. 구간 필드와 프레임을 최상위에 둔다(5.1).

```json
{
  "type": "features",
  "sequence": 5,
  "start_ms": 2500,
  "end_ms": 2625,
  "phase": "running",
  "t_ms": 2500,
  "p": [[0.59, 0.4, 0.95], [0.61, 0.37, 0.95], [0.57, 0.37, 0.95], [0.65, 0.38, 0.95], [0.53, 0.38, 0.95], [0.605, 0.45, 0.95], [0.575, 0.45, 0.95], [0.65, 0.62, 0.95], [0.35, 0.62, 0.95]]
}
```

측정 불가 프레임은 좌표 없이, 새 프레임이 없던 구간은 `t_ms`도 없이 보낸다. 쉬기·자리 비움은 `t_ms`·`p`가 없다.

```json
{ "type": "features", "sequence": 6, "start_ms": 2625, "end_ms": 2700, "phase": "unmeasurable", "t_ms": 2625, "p": null }
{ "type": "features", "sequence": 7, "start_ms": 2700, "end_ms": 3200, "phase": "unmeasurable", "p": null }
{ "type": "features", "sequence": 8, "start_ms": 3200, "end_ms": 3700, "phase": "rest" }
```

**`end`**

```json
{ "type": "end", "end_ms": 9000 }
```

#### 시스템 처리

1. `hello`에서 토큰, 세션 주인, 진행 중 여부, 기준 자세를 확인하고 `ready`를 보낸다.
2. **운영(kafka 경로, 12/01부터, D-99)**: `ws`가 구간마다 프레임 좌표와 측정 동안 메모리에 둔 기준 좌표(S1에 실어 보낸 값)를 `posture.features`로 보낸다. 모델 서버(.117)의 RF 모델이 특징을 계산해 추론하고, 처리 서비스가 판정·저장한다(아키텍처 v5.6). local 경로(io-api 안에서 `POST /infer`로 추론하고 판정 엔진에 넣음, 코드 기본값)는 지우지 않고 대조·비상용으로 남겼다. 두 경로 모두 #143 뒤에는 구간의 프레임 한 장으로 계산하고(평균 없음), 서버의 품질·위치·고개 돌림 거르기는 없다(앱의 양 어깨 기준만).
3. 새 사건을 DB에 쓴 뒤 `observation` → `decision` → `alert` → `progress` 순서로 보낸다. 사건이 없으면 `decision`과 `alert`는 없다. `ack`는 서버 PR #143부터 보내지 않는다(FE 제안서 요구 4). 그 전 서버는 `alert` 뒤에 `ack`를 보내고, 앱은 읽지 않고 버린다. kafka 모드에서는 `progress`가 약 1초마다, `alert`는 `decision` 앞뒤 어디든 올 수 있다. 앱은 이 순서에 기대지 않는다.
4. 추론·DB 일시 장애는 `stalled`만 보내고 연결을 유지한다.
5. `end`면 저장한 뒤 `decision(session_ended)` → `closed(ended)`를 보낸다.
6. 연결이 끊기면 마지막으로 받은 구간 끝에서 세션을 끝내 저장한다.

#### Response

메시지별 앱 동작과 `closed.reason`은 [5.3](#53-서버--앱)이다.

**`ready`**

```json
{
  "type": "ready",
  "purpose": "measure",
  "session_id": "41878c98-8d18-4c9c-a0c6-651d43064c8f",
  "started_at": "2026-10-28T16:05:05.551Z"
}
```

**`observation`** — 4.0. 아래 값은 BE 명세가 3.0 실행 값을 4.0 형식으로 옮긴 것이다.

```json
{
  "type": "observation",
  "observation": {
    "schema_version": "4.0",
    "sequence": 5,
    "valid": true,
    "posture": "bad",
    "collapse_probability": 1.0,
    "hold_ms": 3000,
    "recovery_ms": 0,
    "invalid_reason": null
  }
}
```

**`alert`**

```json
{ "type": "alert", "event_id": 1, "kind": "collapse_confirmed", "deviation_type": "left_lean" }
```

**`decision`** — `summary`는 S1·S4의 `summary`와 같은 형식이다. `progress`는 `event` 대신 `last_sequence`, `paused_reason`을 담는다.

```json
{
  "type": "decision",
  "event": {
    "event_id": 1,
    "kind": "collapse_confirmed",
    "timestamp_ms": 3000,
    "onset_ms": 0,
    "onset_valid_ms": 0,
    "deviation_type": "left_lean",
    "reason": null
  },
  "summary": {
    "total_ms": 3000,
    "valid_ms": 3000,
    "normal_ms": 0,
    "deviation_ms": 3000,
    "rest_ms": 0,
    "away_ms": 0,
    "unknown_ms": 0,
    "missing_ms": 0,
    "collapse_count": 1,
    "alert_count": 1,
    "interval_count": 0,
    "keep_rate": 0.0,
    "events_per_hour": 1200.0,
    "mean_interval_ms": null,
    "mean_recovery_ms": null
  }
}
```

**`closed`**

```json
{ "type": "closed", "reason": "ended", "ended_at": "2026-10-28T16:05:14.551Z" }
```

`stalled`와 `session_rollover`는 [계약 예시](../../../contracts/realtime/examples-ws)를 본다.

<a id="api-r1"></a>

### R1 · /records

- **API 이름:** 기록 목록 조회
- **기능명:** 측정 결과 확인, 기록 조회
- **메서드:** GET
- **완성도 체크:** 구현됨
- **인증:** 로그인 필요, 계정 헤더

#### 요구사항

저장된 측정 기록과 서버 기준 오늘 날짜를 받는다.

#### Request

본문 없음.

#### 시스템 처리

1. 그 사용자의 닫힌 세션을 최신순으로 읽는다. 5분 미만 세션도 포함한다.
2. DB에서 기록 형식(`RecordItem`)을 다시 만든다. 자세 방향은 DB에 없어 `unspecified`가 된다.

#### Response

`200 OK`. 시간 값은 초 단위이고 필드는 camelCase다. `server.view`는 다시 만든 `SessionView`이며 아래에서는 줄였다.

```json
{
  "today": "2026-10-29",
  "records": [
    {
      "id": "41878c98-8d18-4c9c-a0c6-651d43064c8f",
      "startedAt": "2026-10-28T16:05:05.551Z",
      "endedAt": "2026-10-28T16:05:14.551Z",
      "mode": "camera",
      "valid": 6.0,
      "good": 3.0,
      "total": 9.0,
      "events": [
        {
          "id": 1,
          "type": "referenceChange",
          "startAt": 0.0,
          "validStartAt": 0.0,
          "confirmedAt": 3.0,
          "endAt": 6.0,
          "durationSec": 6.0,
          "alerts": 1,
          "firstAlertAt": 3.0,
          "recovered": true,
          "recoverySec": 3.0,
          "endedBySession": false,
          "endReason": null,
          "blockId": 0
        }
      ],
      "rules": {
        "holdSeconds": 3,
        "recoverSeconds": 3,
        "realertSeconds": 60,
        "threshold": 0.7
      },
      "server": {
        "baselineId": "6a455fa8-04c6-3fec-bcfb-023f759553cb",
        "modelVersion": "reference-feature-rule-v1",
        "confirmed": true,
        "view": { "ended": true, "last_sequence": -1 }
      }
    }
  ]
}
```

| HTTP | code | 의미 |
|---|---|---|
| 401 | `UNAUTHENTICATED` | 로그인 없음 또는 만료 |

<a id="api-r1b"></a>

### R1b · /records/{id} (GET)

- **API 이름:** 기록 하나 조회
- **기능명:** 기록 조회
- **메서드:** GET
- **완성도 체크:** 구현 전(서버 없음)

#### 요구사항

기록 하나를 조회한다. 형식이 정해지면 Request와 Response를 적는다.

<a id="api-t1"></a>

### T1 · /stats/daily

- **API 이름:** 일별 통계 조회
- **기능명:** 기간 통계
- **메서드:** GET
- **완성도 체크:** 구현 전(서버 없음, 형식 확정)
- **인증:** 로그인 필요, 계정 헤더

#### 요구사항

어제까지의 일별 통계를 날짜순으로 받는다.

#### Request

**Query Params**

| 이름 | 타입 | 필수 | 규칙 |
|---|---|---|---|
| `from` | `YYYY-MM-DD` | 필수 | 시작 날짜(KST) |
| `to` | `YYYY-MM-DD` | 필수 | 끝 날짜(KST, 포함). 오늘 이후면 어제로 자른다 |

#### 시스템 처리

1. `to`가 오늘(KST) 이후면 어제로 자른다. 자른 뒤 `from`보다 앞이면 `days`는 빈 배열이다.
2. `daily_stat`을 읽고, 행이 없는 날은 0으로 채운다.

#### Response

`200 OK` (설계 예시, 코드 없음)

```json
{
  "today": "2026-10-26",
  "from": "2026-10-24",
  "to": "2026-10-25",
  "days": [
    {
      "stat_date": "2026-10-24",
      "valid_sec": 3600.0,
      "good_sec": 2950.5,
      "session_count": 3,
      "event_count": 5,
      "alerted_event_count": 4,
      "min_until_collapse_sec": 120.0,
      "max_until_collapse_sec": 900.0,
      "computed_at": "2026-10-24T15:00:03.120Z"
    }
  ]
}
```

<a id="api-h1"></a>

### H1 · /health

- **API 이름:** 상태 확인
- **기능명:** 없음(배포 점검)
- **메서드:** GET
- **완성도 체크:** 서버만(앱은 쓰지 않음)
- **인증:** 공개

#### 요구사항

서버와 DB 연결 상태를 확인한다. 앱은 부르지 않는다.

#### Request

본문 없음.

#### 시스템 처리

1. DB에 `SELECT 1`을 보낸다.

#### Response

`200 OK`

```json
{
  "status": "ok",
  "storage": "mysql"
}
```

| HTTP | code | 의미 |
|---|---|---|
| 503 | `STORAGE_UNAVAILABLE` | DB 일시 장애 |
