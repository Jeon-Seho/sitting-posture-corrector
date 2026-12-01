# PoseGood API 명세서

> 2026-11-16 계정 추가: 가입 이메일 코드 인증, 비밀번호 찾기 링크 확인·재사용 거절, Discord 충돌 연결 승인은
> [계정 계약](../../contracts/accounts.md#가입-이메일-인증충돌-계정-연결-2026-11-16-선택-활성화)과 [이메일 인계](email-account-handoff.md)를 따른다.


> 자세교정 서비스 · 백엔드 API

Spring Boot API가 제공하는 REST 15개와 WebSocket 1개(`/realtime`)의 요청·응답·오류를 정리했다. 코드 기준은 `develop` `6cae21f`(PR #100 병합, 2026-11-08, DB 스키마 V2.6)다. API 코드는 `fe5058b`(PR #93·#98·#99)와 같다.

| 항목 | 내용 |
|---|---|
| 서버 | Java 17 · Spring Boot 4.0.8 · Gradle · Jackson 3 |
| 추론 | FastAPI `POST /infer` |
| DB | MySQL 8.4 · 스키마 V2.6 |
| 코드 기준 | `develop` `6cae21f` (PR #100 병합, 2026-11-08. API 코드는 `fe5058b`와 같음) |
| 개정 | 2026-11-12 (처음 2026-10-13) — [변경 이력](#변경-이력) |

> [!NOTE]
> 이 문서는 **지금 코드**를 그대로 적은 것이고, 코드와 다른 계약이 생기면 이 문서와 코드를 함께 고친다.
> **세션 생성(S1) 응답은 이 문서가 기준이다(10/15 결정)** — 200 `SessionView`이고, 「FE ↔ BE API 명세 (입출구 서버)」의 201 새 응답 형식은 쓰지 않는다.
> **주소에 버전이 없다(2026-11-09, 소셜 로그인·비밀번호 재설정은 2026-11-12).** `/v2/auth/login` → `/auth/login`, `/v2/auth/social/…` → `/auth/social/…`, `/v2/realtime` → `/realtime`, 추론 `/v2/infer` → `/infer`처럼 `/v2`만 뺐고 본문·메시지 형식은 그대로다(메시지 계약 이름 `realtime-ws`·`schema_version` 등은 아직 남아 있고 [ADR 0049](../decisions/0049-no-version-in-names.md)에 따라 다음 단계에서 뺀다). 옛 주소는 받지 않는다. 이 날 전에 쓴 계획·결정·점검 문서의 `/v2/…`는 버전을 뺀 같은 주소로 읽는다.
> 실시간은 `/realtime`(좌표 프레임, [11장](#11-websocket-realtime))만 쓴다. `/v1/realtime`은 2026-10-26 삭제했다([10장](#10-websocket-v1realtime)). 앱 기능이 없던 구간 입력(S2)·세션 메타데이터(S5)·세션 삭제(S6)·기록 저장(R2)은 2026-10-28, 앱이 부르지 않던 세션 종료(S3)·기록 삭제(R3)·선택 정보 동의·철회(C1)는 2026-11-12 삭제했다([계획 0062](../plans/active/0062-remove-unused-apis.md)). 번호는 다른 문서의 참조를 지키려고 비워 둔다.
> 일별 통계 조회 [T1](#t1)(`GET /stats/daily`)은 형식만 확정했고 기록 하나 조회 R1b(`GET /records/{id}`)와 함께 아직 구현 전이다(FE 요청 BE-2·BE-5 ③).

## 목차

1. [공통 규칙](#1-공통-규칙)
2. [오류 코드](#2-오류-코드)
3. [엔드포인트 목록](#3-엔드포인트-목록)
4. [계정](#4-계정)
5. [동의·설정](#5-동의설정)
6. [기준 자세](#6-기준-자세)
7. [측정 세션](#7-측정-세션)
8. [기록·시스템](#8-기록시스템)
9. [공통 응답 객체](#9-공통-응답-객체)
10. [WebSocket `/v1/realtime`](#10-websocket-v1realtime) (삭제)
11. [WebSocket `/realtime`](#11-websocket-realtime)
- [변경 이력](#변경-이력)

## 1. 공통 규칙

앱은 모든 경로 앞에 `/api`를 붙여 호출한다(예: `/api/auth/login`). Nginx와 Vite 개발 서버가 접두사를 떼고 API로 넘긴다.

| 항목 | 규칙 |
|---|---|
| 인증 | **access 토큰(JWT HS256, 30분)**을 `Authorization: Bearer <token>`으로 보낸다. 가입·로그인 응답 본문으로 받는다. 서버는 로그인 상태를 저장하지 않는다(세션·CSRF 없음, ADR 0031). 만료 뒤 인증이 필요한 요청은 `401 UNAUTHENTICATED`. |
| 로그인 유지 | **refresh 토큰(14일)**은 HttpOnly 쿠키 `posegood_refresh`(SameSite=Lax, Path `/`, HTTPS 배포에서 `POSEGOOD_COOKIE_SECURE=true`로 Secure)로만 준다. 앱은 access 토큰 만료 전(`expires_in` 기준 1~2분 전)에 [A8](#a8) `POST /auth/refresh`로 새 토큰을 받는다. refresh 토큰은 쓸 때마다 바뀐다. |
| 계정 확인 헤더 | 로그인이 필요한 경로 대부분(아래 "계정 헤더" 표시)에 `X-PoseGood-User-Id: <user_id>`를 붙인다. 로그인 계정과 다르면 `409 AUTH_CHANGED`. 다른 탭에서 계정이 바뀐 화면의 쓰기를 막는 용도이며 인증 수단이 아니다. |
| 본문 형식 | JSON, 필드는 snake_case. 알 수 없는 필드, 중복 키, 문자열→숫자 같은 타입 강제 변환, 문자열 자리의 객체·배열은 모두 `400 INVALID_CONTRACT`. 단 `/workspace`의 `rules`와 `/records` 본문은 앱 형식(camelCase)을 그대로 쓴다. |
| 요청·응답 값과 고정값 | **(실제)**가 붙은 JSON은 실제 서버가 주고받은 값이다(아래 「값을 받은 실행」). 토큰만 앞부분을 남기고 `…`로 줄였고, 배열이 긴 곳은 `"… N개 더"`로 줄였다. ID·시각·`user_id`는 호출마다 다르다. 값의 규칙은 "요청 필드" 표에 있고, 표에 **고정**이 붙은 값(`schema_version`, `feature_version`, `document_version`)은 적힌 그대로 보낸다. 아직 코드가 없는 T1만 설계 예시다. |
| 시각 | 응답은 UTC ISO-8601(`2026-10-13T08:00:00.123Z`). DB는 KST `DATETIME(3)`. 세션 안의 시각(`*_ms`)은 세션 시작부터의 경과 밀리초. |
| 멱등성 | 세션 생성(같은 정책·기준), 기준 등록(같은 `registration_id`·좌표)은 다시 보내도 같은 결과를 돌려준다. 본문이 다르면 409. 실시간 구간은 다시 보내지 않는다(같은 순번은 `closed(bad_message)`, 11.2). |
| 재시도 | 502·503은 같은 요청을 그대로 다시 보낸다. 판정 상태는 이미 반영돼 있어 남은 DB 쓰기만 이어서 한다. |
| 배치 (API 밖) | API는 탈퇴를 **접수만** 하고 `daily_stat`에는 **쓰지 않는다**. 탈퇴 최종 삭제는 Spark **J3**(cron 매일 04:00, 30일 유예 뒤), 일별 통계는 Spark **J2**(cron 매일 00:10, 어제부터 7일 전까지 KST 날짜마다 다시 계산해 바뀐 날만 씀 — D-81)가 한다(아키텍처 v5.2, [bigdata/README.md](../../bigdata/README.md)). 00:00이 아니라 00:10인 것은 자정 직전·자정 넘김(`session_rollover`)으로 끝난 세션이 저장될 시간을 두려는 것이다. 오늘 세션은 다음 날 일별 집계에 들어가고, J2가 지나간 뒤 닫힌 세션도 7일 안이면 다음 J2에 반영된다. 서버 연동 뒤에도 T1은 어제까지 제공·표시하고, 오늘 목록·요약·달력·그래프는 앱이 로컬에 수집한 서버 결과를 사용한다(10/22 결정, [FE 연동 명세 4.5](fe/api-ws-spec.md#45-기록통계-r1r1bt1)). |
| 오류 본문 | `{"error": "...", "code": "...", "message": "..."}`. 입력값·SQL·토큰은 응답에 넣지 않는다. |
| 다른 출처 화면 (CORS) | 화면과 API가 다른 주소(Vercel `https://app.<도메인>` → `https://api.<도메인>`)일 때는 `POSEGOOD_CORS_ALLOWED_ORIGINS`(쉼표 구분, 실제 주소만, `*` 불가)에 적힌 출처만 허용한다. 확인 요청(OPTIONS)은 로그인 없이 답한다. 허용: 메서드 GET·POST·PUT·DELETE, 헤더 `Authorization`·`Content-Type`·`X-PoseGood-User-Id`, 쿠키(refresh) 포함. 다른 출처는 403. 비우면 CORS 없음(같은 출처 화면만 — Nginx·Vite). 실시간 연결의 출처는 별도 설정(11장) |

**값을 받은 실행 (2026-10-29)**: 브랜치 `fix/repo-backend-followup`에서 API·추론 서버(FastAPI)·빈 MySQL(V2.6)을 띄우고, 합성 계정(`@example.invalid`)과 합성 좌표로 한 번에 호출했다(B1 예시만 10/29 되돌린 평균 형식으로 바꿈 — 좌표는 같은 값). 순서는 H1 → A2 → A4 → A3 → A8 → W1 → C1 → W2 → B1 → B2 → S1 → `/realtime` 측정 → S4 → S3 → R1 → R3 → A6 → A3 → A5 → A7이다. 측정은 0.5초 구간 16개(관절 4프레임씩)로 이렇게 보냈다.

| 시간 | 보낸 것 | 서버 판정 |
|---|---|---|
| 0 ~ 3초 | 머리(코·눈·귀·입)를 오른쪽 화면으로 0.09 옮긴 좌표 | 3초에 붕괴 확정(`left_lean`), 알림 |
| 3 ~ 6초 | 기준과 같은 좌표 | 6초에 회복 확정 |
| 6 ~ 7초 | `phase: rest`(쉬기) | 휴식 1초 |
| 7 ~ 8초 | 사람 없음(`p: null`) | 판정 불가 1초 |
| 8 ~ 9초 | 보내지 않음, 9초에 `end` | 누락 1초, 세션 종료 |

로그인 방식은 2026-10-27 쿠키 세션 + 로그인 고정 30분에서 access·refresh 토큰으로 바꿨다([ADR 0031](../decisions/0031-jwt-access-refresh-login.md)).
- access 토큰은 철회하지 않는다. 로그아웃·비밀번호 변경·탈퇴 뒤에도 남은 시간(최대 30분)은 통하고, refresh 토큰은 바로 막힌다. 열린 실시간 연결은 비밀번호 변경·탈퇴 때 바로 `closed(unauthorized)`로 닫힌다.
- 바꾼 refresh 토큰을 30초(유예) 안에 다시 쓰면(여러 탭이 동시에 갱신) 한 번 더 새 토큰을 준다. 그 뒤에 다시 쓰면 탈취로 보고 그 사용자의 refresh 토큰을 모두 철회한다.
- 실시간 연결은 `hello`의 `access_token`으로 한 번만 확인한다. 측정 중에 토큰이 만료돼도 연결은 끝까지 간다(11장).
- 설정: `POSEGOOD_JWT_SECRET`(서명 키, 32바이트 이상, 배포에서 필수), `POSEGOOD_ACCESS_TOKEN_LIFETIME`(30m), `POSEGOOD_REFRESH_TOKEN_LIFETIME`(14d).

`model_version`·`feature_version` 등 모델명·버전명은 개발·연동용 내부 정보이며 서비스 화면에는 표시하지 않는다(2026-10-22 결정). 이 명세의 요청·응답 필드와 고정값 검증은 유지하며, 같은 이름이 계산 조건의 동일성까지 보장하지는 않는다([내부 관리 기준](../../contracts/README.md#모델명특징-버전의-내부-관리)).

## 2. 오류 코드

HTTP 상태만으로 구분이 안 되는 경우가 많아서 앱은 `code` 값으로 분기한다.

| HTTP | code | 의미 | 앱 처리 |
|---|---|---|---|
| 400 | `INVALID_CONTRACT` | 형식·범위 위반, 정책 값을 DB에 담을 수 없음 | 입력 수정 후 다시 요청 |
| 400 | `INVALID_PASSWORD` | 비밀번호 규칙(12자 이상, UTF-8 72바이트 이하) 위반 또는 현재 비밀번호 불일치 | 입력 안내 |
| 400 | `CONSENT_REQUIRED` | 필수 동의 누락·중복·다른 문서 버전, 선택 동의 없이 나이·직업 입력 | 동의 화면으로 |
| 401 | `UNAUTHENTICATED` | 로그인 없음 또는 만료 | 로그인 화면으로 |
| 401 | `INVALID_CREDENTIALS` | 이메일·비밀번호 불일치 | 입력 안내 |
| 403 | `ACCESS_DENIED` | 접근 거부 | — |
| 403 | `ACCOUNT_CLOSED` | 탈퇴 접수한 계정으로 로그인 (철회 불가, 30일 뒤 삭제) | "탈퇴 처리 중, 30일 뒤 삭제" 안내 |
| 404 | `SESSION_NOT_FOUND` | 세션이 없거나 다른 사용자의 것 | 측정 종료 |
| 404 | `SESSION_LOST` | DB 행은 있지만 API 재시작으로 판정 상태가 사라짐 | 측정 종료(마지막으로 받은 요약을 앱에 남김) |
| 404 | `BASELINE_NOT_FOUND` | 등록된 기준 자세 없음 | 기준 등록 화면으로 |
| 409 | `CONFLICT` | 재시도 본문 불일치, 설정·기준 변경 | 설정 다시 불러오기 |
| 409 | `AUTH_CHANGED` | X-PoseGood-User-Id가 로그인 계정과 다름 | 계정 정보 다시 불러오기 |
| 409 | `ACCOUNT_EXISTS` | 이미 쓰는 이메일(탈퇴 접수 뒤 최종 삭제 전 계정 포함) | 입력 안내 |
| 409 | `BASELINE_REQUIRED` | 기준 자세 없이 세션 생성 | 기준 등록 화면으로 |
| 409 | `MEASUREMENT_IN_PROGRESS` | 같은 계정이 다른 기기에서 측정 중(로그인은 막지 않음) | 「다른 기기에서 측정 중」 안내, 그 기기에서 끝낸 뒤 다시 시작 |
| 429 | `LIMIT_REACHED` | 세션 최대 측정 시간(기본 24시간 = 계약의 시각 상한) 초과, 진행 중 세션 512개 초과 | 새 세션으로 |
| 503 | `STORAGE_UNAVAILABLE` | DB 일시 장애 | 같은 요청 재시도 |
| 503 | `ACCOUNT_BUSY` | 같은 계정 작업이 진행 중(2초 대기 초과) | 같은 요청 재시도 |
| 503 | `SESSION_BUSY` | 같은 세션 요청이 진행 중(10초 대기 초과) | 같은 요청 재시도 |

`SESSION_ENDED`(끝난 세션에 입력)·`INFERENCE_FAILED`(추론 실패)는 HTTP 특징 입력 S2와 함께 REST에서 없어졌다(2026-10-28). 실시간 연결에서는 각각 `closed(ended)`·`stalled`로 알린다(11.3·11.5).

## 3. 엔드포인트 목록

| No | Method | 경로 | 로그인 | 설명 | 성공 |
|---|---|---|---|---|---|
| [A2](#a2) | POST | `/auth/register` | - | 회원가입 | 200 |
| [A3](#a3) | POST | `/auth/login` | - | 로그인 | 200 |
| [A4](#a4) | GET | `/auth/me` | 필요 | 내 정보 | 200 |
| [A5](#a5) | POST | `/auth/logout` | 쿠키 | 로그아웃 | 204 |
| [A6](#a6) | PUT | `/auth/password` | 필요 | 비밀번호 변경 | 204 |
| [A7](#a7) | DELETE | `/auth/account` | 필요 | 탈퇴 접수 | 204 |
| [A8](#a8) | POST | `/auth/refresh` | 쿠키 | 로그인 유지(새 access·refresh 토큰) | 200 |
| [W1](#w1) | GET | `/workspace` | 필요 | 설정 + 기록 조회 | 200 |
| [W2](#w2) | PUT | `/workspace` | 필요 | 설정 저장 | 200 |
| [B1](#b1) | POST | `/baselines` | 필요 | 기준 자세 등록 | 200 |
| [B2](#b2) | GET | `/baselines/current` | 필요 | 현재 기준 자세 | 200 |
| [S1](#s1) | PUT | `/sessions/{id}` | 필요 | 세션 생성 | 200 |
| [S4](#s4) | GET | `/sessions/{id}` | 필요 | 세션 상태 조회 | 200 |
| [R1](#r1) | GET | `/records` | 필요 | 기록 목록 | 200 |
| [H1](#h1) | GET | `/health` | - | 상태 확인 | 200 |
| [WS2](#websocket-v2-연결) | WS | `/realtime` | hello 토큰 | 좌표 프레임 측정, 판정 push | 101 |

## 4. 계정

가입·로그인·로그인 유지·로그아웃·비밀번호·탈퇴 접수. 탈퇴는 철회할 수 없다. 비밀번호는 BCrypt(강도 12)로 저장한다. 토큰 규칙은 [1장](#1-공통-규칙)과 [ADR 0031](../decisions/0031-jwt-access-refresh-login.md).

<a id="a1"></a>

### A1 · ~~`GET /v2/auth/csrf`~~ — 삭제 (2026-10-27)

토큰 로그인으로 바꿔 CSRF 토큰이 필요 없어졌다(ADR 0031). 로그인 유지는 [A8](#a8).

<a id="a2"></a>

### A2 · `POST /auth/register` — 회원가입

공개

- 계정 행과 동의 행을 한 트랜잭션으로 저장하고 기본 판정 정책(3초/3초/60초/0.7)을 연결한다.
- 성공하면 바로 로그인 상태가 된다: 본문에 access 토큰, `Set-Cookie`로 refresh 토큰(로그인 A3와 같음).
- 이메일은 앞뒤 공백을 지우고 소문자로 바꿔 저장한다.

**요청 필드**

| 필드 | 타입 | 필수 | 규칙 |
|---|---|---|---|
| `email` | `string` | 필수 | 이메일 형식, 254자 이하 |
| `password` | `string` | 필수 | 12자 이상, UTF-8 72바이트 이하 |
| `profile.name` | `string` | 필수 | 1~30자 |
| `profile.age` | `int \| null` | 선택 | 14~120. OPTIONAL_PROFILE 동의가 있을 때만 |
| `profile.occupation` | `string \| null` | 선택 | 1~80자. OPTIONAL_PROFILE 동의가 있을 때만 |
| `consents[].type` | `enum` | 필수 | TERMS, ACCOUNT_INFO, POSE_COORDINATES, MEASUREMENT_RECORD, AGE_14_OVER 모두 + 선택 OPTIONAL_PROFILE |
| `consents[].document_version` | `string` | 필수 | **고정** `service-v2` |

**요청 본문 (실제)**

```json
{
  "email": "demo-c6904326@example.invalid",
  "password": "synthetic-password-1",
  "profile": {
    "name": "합성 사용자",
    "age": null,
    "occupation": null
  },
  "consents": [
    {
      "type": "TERMS",
      "document_version": "service-v2"
    },
    {
      "type": "ACCOUNT_INFO",
      "document_version": "service-v2"
    },
    {
      "type": "POSE_COORDINATES",
      "document_version": "service-v2"
    },
    {
      "type": "MEASUREMENT_RECORD",
      "document_version": "service-v2"
    },
    {
      "type": "AGE_14_OVER",
      "document_version": "service-v2"
    }
  ]
}
```

**응답 200 (실제)** + `Set-Cookie: posegood_refresh=…; Path=/; Max-Age=1209600; Expires=Wed, 11 Nov 2026 16:05:04 GMT; HttpOnly; SameSite=Lax`

```json
{
  "user_id": "1",
  "email": "demo-c6904326@example.invalid",
  "profile": {
    "name": "합성 사용자",
    "age": null,
    "occupation": null
  },
  "today": "2026-10-29",
  "access_token": "eyJhbGciOiJIUzI1NiJ9.…",
  "token_type": "Bearer",
  "expires_in": 1800
}
```

**오류**

| HTTP | code | 의미 |
|---|---|---|
| 400 | `INVALID_CONTRACT` | 형식·범위 위반, 정책 값을 DB에 담을 수 없음 |
| 400 | `INVALID_PASSWORD` | 비밀번호 규칙(12자 이상, UTF-8 72바이트 이하) 위반 또는 현재 비밀번호 불일치 |
| 400 | `CONSENT_REQUIRED` | 필수 동의 누락·중복·다른 문서 버전, 선택 동의 없이 나이·직업 입력 |
| 409 | `ACCOUNT_EXISTS` | 이미 쓰는 이메일(탈퇴 접수 뒤 최종 삭제 전 계정 포함) |

<a id="a3"></a>

### A3 · `POST /auth/login` — 로그인

공개

- 성공하면 access 토큰(본문)과 새 refresh 토큰(`Set-Cookie`)을 발급한다. `expires_in`은 access 토큰의 남은 초다.
- 없는 이메일도 더미 해시와 비교해서 응답 시간으로 계정 유무를 알 수 없게 한다.
- 탈퇴 접수한(CLOSED) 계정은 로그인할 수 없다. 비밀번호가 맞으면 403 ACCOUNT_CLOSED로 따로 알려 앱이 "탈퇴 처리 중, 30일 뒤 삭제"를 안내하게 한다.

**요청 본문 (실제)**

```json
{
  "email": "demo-c6904326@example.invalid",
  "password": "synthetic-password-1"
}
```

**응답 200 (실제)** + `Set-Cookie: posegood_refresh=…; Path=/; Max-Age=1209600; Expires=Wed, 11 Nov 2026 16:05:05 GMT; HttpOnly; SameSite=Lax`

```json
{
  "user_id": "1",
  "email": "demo-c6904326@example.invalid",
  "profile": {
    "name": "합성 사용자",
    "age": null,
    "occupation": null
  },
  "today": "2026-10-29",
  "access_token": "eyJhbGciOiJIUzI1NiJ9.…",
  "token_type": "Bearer",
  "expires_in": 1800
}
```

**오류**

| HTTP | code | 의미 |
|---|---|---|
| 401 | `INVALID_CREDENTIALS` | 이메일·비밀번호 불일치 |
| 403 | `ACCOUNT_CLOSED` | 탈퇴 접수한 계정으로 로그인 (철회 불가, 30일 뒤 삭제) |
| 400 | `INVALID_CONTRACT` | 형식·범위 위반, 정책 값을 DB에 담을 수 없음 |

<a id="a4"></a>

### A4 · `GET /auth/me` — 내 정보

로그인 필요

- 앱 시작 시 로그인 상태와 user_id를 확인할 때 쓴다. 받은 user_id를 이후 X-PoseGood-User-Id에 넣는다.
- `today`는 서버 기준 오늘 날짜(KST `YYYY-MM-DD`)다. 앱은 「오늘」을 이 값으로 정한다(BE-6, FE ADR 0029). 가입(A2)·로그인(A3) 응답에도 같은 필드가 있다.

**요청 본문**: 없음

**응답 200 (실제)**

```json
{
  "user_id": "1",
  "email": "demo-c6904326@example.invalid",
  "profile": {
    "name": "합성 사용자",
    "age": null,
    "occupation": null
  },
  "today": "2026-10-29"
}
```

**오류**

| HTTP | code | 의미 |
|---|---|---|
| 401 | `UNAUTHENTICATED` | 로그인 없음 또는 만료 |

<a id="a5"></a>

### A5 · `POST /auth/logout` — 로그아웃

공개 · refresh 쿠키

- 이 기기의 refresh 토큰을 철회하고 쿠키를 지운다(`Max-Age=0`). 다른 기기의 로그인은 유지된다.
- access 토큰은 철회하지 않는다. 앱이 버린다(만료까지 최대 30분 남음). 쿠키가 없거나 모르는 토큰이어도 204.

**요청 본문**: 없음

**응답 204 (실제)**: 본문 없음 + `Set-Cookie: posegood_refresh=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax`

<a id="a6"></a>

### A6 · `PUT /auth/password` — 비밀번호 변경

로그인 필요 · 계정 헤더

- 그 계정의 refresh 토큰을 모두 철회해 모든 기기에서 로그인 유지를 끊는다. 이 기기의 쿠키도 지운다.
- 열린 WebSocket은 closed: unauthorized로 닫는다. 이미 발급된 access 토큰은 만료(최대 30분)까지 남는다. 새 비밀번호로 다시 로그인해야 한다.

**요청 필드**

| 필드 | 타입 | 필수 | 규칙 |
|---|---|---|---|
| `current_password` | `string` | 필수 | 현재 비밀번호 |
| `new_password` | `string` | 필수 | 12자 이상, UTF-8 72바이트 이하 |

**요청 본문 (실제)**

```json
{
  "current_password": "synthetic-password-1",
  "new_password": "synthetic-password-2"
}
```

**응답 204 (실제)**: 본문 없음 + `Set-Cookie: posegood_refresh=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax`

**오류**

| HTTP | code | 의미 |
|---|---|---|
| 400 | `INVALID_PASSWORD` | 비밀번호 규칙(12자 이상, UTF-8 72바이트 이하) 위반 또는 현재 비밀번호 불일치 |
| 401 | `UNAUTHENTICATED` | 로그인 없음 또는 만료 |
| 503 | `ACCOUNT_BUSY` | 같은 계정 작업이 진행 중(2초 대기 초과) |
| 409 | `AUTH_CHANGED` | X-PoseGood-User-Id가 로그인 계정과 다름 |

<a id="a7"></a>

### A7 · `DELETE /auth/account` — 탈퇴 접수

로그인 필요 · 계정 헤더

- deletion_request(REQUESTED)를 추가하고 계정을 CLOSED로 바꾼다. refresh 토큰을 모두 철회하고 진행 중 세션을 메모리에서 뺀다. CLOSED 계정은 남은 access 토큰으로도 401이다.
- 되돌릴 수 없다(철회 없음). 유예 30일 동안 계정·기록은 그대로 두고, 유예가 끝나면 Spark J3(cron 매일 04:00)가 HDFS 사용자 폴더와 DB 행을 지운다. API는 삭제하지 않는다.
- 최종 삭제 전까지 같은 이메일로 다시 가입할 수 없다(ACCOUNT_EXISTS).
- **비밀번호를 묻지 않는다**(2026-11-17, BE-25·FE 제안서 요구 1). 로그인 상태만으로 받고, 실수는 앱의 확인 창이 막는다. 비밀번호 없는 Discord 가입 계정도 탈퇴할 수 있다. 알고 받아들인 위험: 로그인된 채 자리를 비운 기기에서 다른 사람이 확인 창만 눌러 탈퇴시킬 수 있다.

**요청 본문**: 없음. 본문은 읽지 않는다. 옛 앱이 보내는 `{"password": ...}`는 틀린 값이어도 무시하고 받는다(앱 배포 전까지의 호환).

**응답 204 (실제)**: 본문 없음 + `Set-Cookie: posegood_refresh=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax` (이 기기의 쿠키도 지운다)

탈퇴한 계정으로 다시 로그인하면(비밀번호가 맞을 때) 실제로 이렇게 답한다.

```json
{
  "code": "ACCOUNT_CLOSED",
  "message": "account is closed and will be deleted 30 days after withdrawal",
  "error": "account is closed and will be deleted 30 days after withdrawal"
}
```

**오류**

| HTTP | code | 의미 |
|---|---|---|
| 401 | `UNAUTHENTICATED` | 로그인 없음 또는 만료 |
| 503 | `ACCOUNT_BUSY` | 같은 계정 작업이 진행 중(2초 대기 초과) |
| 409 | `AUTH_CHANGED` | X-PoseGood-User-Id가 로그인 계정과 다름 |

<a id="a8"></a>

### A8 · `POST /auth/refresh` — 로그인 유지

공개 · refresh 쿠키 (2026-10-27, ADR 0031)

- 쿠키 `posegood_refresh`로 새 access 토큰과 새 refresh 토큰을 받는다. 옛 refresh 토큰은 바뀐 것으로 표시된다.
- 앱은 access 토큰 만료 전(`expires_in` 기준 1~2분 전)에 부른다. 동시에 나가는 요청은 갱신 한 번을 같이 기다리게 한다(FE 공통 처리).
- 바꾼 토큰을 30초 안에 다시 쓰면 한 번 더 새 토큰을 준다(여러 탭). 그 뒤 재사용은 탈취로 보고 그 사용자의 refresh 토큰을 모두 철회한 뒤 401.
- 실패(401)하면 쿠키를 지운다. 앱은 로그인 화면으로 보낸다. 네트워크 오류·5xx는 로그아웃하지 말고 다시 시도한다.

**요청 본문**: 없음

**응답 200 (실제)** + `Set-Cookie: posegood_refresh=…; Path=/; Max-Age=1209600; Expires=Wed, 11 Nov 2026 16:05:05 GMT; HttpOnly; SameSite=Lax` (새 토큰)

```json
{
  "user_id": "1",
  "access_token": "eyJhbGciOiJIUzI1NiJ9.…",
  "token_type": "Bearer",
  "expires_in": 1800,
  "today": "2026-10-29"
}
```

**오류**

| HTTP | code | 의미 |
|---|---|---|
| 401 | `UNAUTHENTICATED` | 쿠키 없음, 모르는 토큰, 만료(14일), 철회(로그아웃·비밀번호 변경·탈퇴), 유예 뒤 재사용, 탈퇴한 계정 |

## 5. 동의·설정

판정 기준과 자세 알림은 user_account가 가리키는 threshold_policy 행과 sound_alert_enabled에 저장된다. 정책 행은 고치지 않고, 같은 값의 행을 찾거나 새로 추가한다.

<a id="c1"></a>

### C1 · ~~`PUT /v2/consents/optional-profile`~~ — 삭제 (2026-11-12)

앱에 선택 정보 동의·철회 화면이 없어 부르지 않던 경로다([계획 0062](../plans/active/0062-remove-unused-apis.md) 2단계). 선택 정보 동의(`OPTIONAL_PROFILE`)는 가입(A2) 때만 받고, W1 응답 `consents.optional_profile`로 읽는다. 동의하지 않은 계정은 W2에서 나이·직업을 저장할 수 없다(`CONSENT_REQUIRED`). 동의를 거두는 길은 지금 탈퇴(A7)뿐이다.

<a id="w1"></a>

### W1 · `GET /workspace` — 설정 + 기록 조회

로그인 필요 · 계정 헤더

- 앱 시작 시 한 번에 프로필·판정 기준·알림 설정·선택 동의 상태·기록 목록을 받는다.
- records는 R1과 같은 배열이다.

**요청 본문**: 없음

**응답 200 (실제)** — 가입 직후(기록 없음, 새 계정 기본값)

```json
{
  "schema_version": "2.0",
  "profile": {
    "name": "합성 사용자",
    "age": null,
    "occupation": null
  },
  "rules": {
    "holdSeconds": 3,
    "recoverSeconds": 3,
    "realertSeconds": 60,
    "threshold": 0.7
  },
  "preferences": {
    "alerts_on": true
  },
  "consents": {
    "optional_profile": false
  },
  "records": []
}
```

**오류**

| HTTP | code | 의미 |
|---|---|---|
| 401 | `UNAUTHENTICATED` | 로그인 없음 또는 만료 |
| 409 | `AUTH_CHANGED` | X-PoseGood-User-Id가 로그인 계정과 다름 |

<a id="w2"></a>

### W2 · `PUT /workspace` — 설정 저장

로그인 필요 · 계정 헤더

- profile, rules, preferences 세 개를 모두 보낸다. 동의와 기록은 이 요청으로 바뀌지 않는다.
- 바꾼 판정 기준은 다음 세션부터 적용된다.

**요청 필드**

| 필드 | 타입 | 필수 | 규칙 |
|---|---|---|---|
| `profile` | `object` | 필수 | A2의 profile과 같은 규칙 |
| `rules.holdSeconds` | `number` | 필수 | 붕괴 확정 시간. 0 초과 10 이하, 0.5초 단위 |
| `rules.recoverSeconds` | `number` | 필수 | 회복 확정 시간. 0 초과 10 이하, 0.5초 단위 |
| `rules.realertSeconds` | `int` | 필수 | 재알림 간격. 1~180초 |
| `rules.threshold` | `number` | 필수 | 붕괴 확률 임계값. 0 초과 1 이하, 소수 셋째 자리까지 |
| `preferences.alerts_on` | `boolean` | 필수 | 자세 알림 켜기(sound_alert_enabled) |

**요청 본문 (실제)** — 가입 때 선택 정보에 동의한 계정

```json
{
  "profile": {
    "name": "합성 사용자",
    "age": 30,
    "occupation": "합성 시험"
  },
  "rules": {
    "holdSeconds": 3,
    "recoverSeconds": 3,
    "realertSeconds": 60,
    "threshold": 0.7
  },
  "preferences": {
    "alerts_on": true
  }
}
```

**응답 200 (실제)** W1과 같은 형식

```json
{
  "schema_version": "2.0",
  "profile": {
    "name": "합성 사용자",
    "age": 30,
    "occupation": "합성 시험"
  },
  "rules": {
    "holdSeconds": 3,
    "recoverSeconds": 3,
    "realertSeconds": 60,
    "threshold": 0.7
  },
  "preferences": {
    "alerts_on": true
  },
  "consents": {
    "optional_profile": true
  },
  "records": []
}
```

**오류**

| HTTP | code | 의미 |
|---|---|---|
| 400 | `INVALID_CONTRACT` | 형식·범위 위반, 정책 값을 DB에 담을 수 없음 |
| 400 | `CONSENT_REQUIRED` | 필수 동의 누락·중복·다른 문서 버전, 선택 동의 없이 나이·직업 입력 |
| 503 | `ACCOUNT_BUSY` | 같은 계정 작업이 진행 중(2초 대기 초과) |
| 409 | `AUTH_CHANGED` | X-PoseGood-User-Id가 로그인 계정과 다름 |

## 6. 기준 자세

카메라 보정 동안 모은 9개 관절의 평균 좌표를 저장한다. 영상, 개별 프레임, 장치 ID는 저장하지 않는다.
자세 등록은 B1 하나뿐이다. 앱이 3초 동안 판정 가능 프레임의 평균을 내서 보낸다. `/realtime` 자세 등록(`purpose: calibration`)은 2026-10-27 삭제했다([11.4](#114-자세-등록)).

<a id="b1"></a>

### B1 · `POST /baselines` — 기준 자세 등록

로그인 필요 · 계정 헤더

> **2026-12-01(계획 0107)부터 앱은 B1·B2를 부르지 않는다.** 기준 좌표는 [S1](#s1) 본문에 싣는다. B1·B2는 지울 때까지 아래대로 동작한다.

- 항상 새 행을 추가하고 과거 행은 고치지 않는다.
- 같은 `registration_id`와 같은 좌표로 다시 보내면 기존 행을 돌려준다. 같은 `registration_id`에 다른 좌표면 409.
- `registered_at`은 서버가 등록을 받은 시각이다. 앱은 시각을 보내지 않는다(2026-10-26 [ADR 0028](../decisions/0028-server-time-for-baseline-registration.md)).
- 좌표는 소수 다섯째 자리로 반올림해 저장하고, 저장된 값을 응답한다.
- baseline_id는 DB 키로 만든 이름 기반 UUID다.

**요청 필드**

| 필드 | 타입 | 필수 | 규칙 |
|---|---|---|---|
| `registration_id` | `UUID` | 필수 | 촬영 한 번마다 앱이 한 번 만든다. 재시도 때 같은 값. (예전 `registered_at`은 보내면 400) |
| `calibration_ms` | `long` | 필수 | 3,000~999,900 (검증만 하고 저장하지 않음) |
| `sample_count` | `int` | 필수 | 20~100,000 (검증만 하고 저장하지 않음) |
| `landmarks.{관절}` | `{x, y}` | 필수 | nose, left_eye, right_eye, left_ear, right_ear, mouth_left, mouth_right, left_shoulder, right_shoulder. 각 0~1 |

**요청 본문 (합성 평균 예시 — 삭제된 `tools/service_smoke.py`의 당시 요청 형식)**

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

**응답 200 (실제)**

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

**오류**

| HTTP | code | 의미 |
|---|---|---|
| 400 | `INVALID_CONTRACT` | 형식·범위 위반, 정책 값을 DB에 담을 수 없음 |
| 409 | `CONFLICT` | 재시도 본문 불일치, 설정·기준 변경 |
| 503 | `ACCOUNT_BUSY` | 같은 계정 작업이 진행 중(2초 대기 초과) |

<a id="b2"></a>

### B2 · `GET /baselines/current` — 현재 기준 자세

로그인 필요 · 계정 헤더

- 사용자의 가장 최근(DB ID가 가장 큰) 기준 자세를 돌려준다. 세션 생성 때 이 baseline_id를 쓴다.

**요청 본문**: 없음

**응답 200 (실제)** — B1 직후라 B1 응답과 같다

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

**오류**

| HTTP | code | 의미 |
|---|---|---|
| 404 | `BASELINE_NOT_FOUND` | 등록된 기준 자세 없음 |

## 7. 측정 세션

세션 ID는 앱이 만든 UUID다. 진행 중 판정 상태는 API 메모리에 있으므로 API를 재시작하면 진행 중 세션은 404 SESSION_LOST가 된다.

<a id="s1"></a>

### S1 · `PUT /sessions/{id}` — 세션 생성

로그인 필요 · 계정 헤더

- policy는 계정의 현재 정책과 같아야 한다(설정 화면에서 받은 값을 그대로 보냄).
- baseline은 이 측정 직전에 찍은 기준 좌표다(B1 `landmarks`와 같은 모양). 서버는 측정 동안 메모리에만 두고 DB에 저장하지 않는다(2026-12-01 [계획 0107](../plans/active/0107-baseline-memory-only.md)). 측정이 끝나거나 서버가 재시작하면 사라지고, 자정 넘김의 새 세션은 이어받는다.
- monitor_session에 정책·알림 설정을 고정하고(기준 칸은 NULL) 메모리에 판정 엔진과 기준 좌표를 둔다.
- 같은 UUID·같은 본문 재시도는 같은 세션을 돌려준다. 좌표는 받은 값 그대로 비교하고, 다르면 409다.
- 옛 본문 `{policy, baseline_id}`는 baseline이 없어 400이다(앱과 같은 때 배포).
- 응답은 처음·재시도 모두 200 SessionView(빈 요약, ended:false)다. started_at·baseline·alert_enabled는 응답에 없다 — 시작 시각은 WS `ready.started_at`, 알림 여부는 W1의 preferences.alerts_on이다. 기록의 `server.baselineId`는 세션 UUID에서 계산한 값이다.

**요청 필드**

| 필드 | 타입 | 필수 | 규칙 |
|---|---|---|---|
| `policy.hold_ms` | `long` | 필수 | 500ms 단위 |
| `policy.recovery_ms` | `long` | 필수 | 500ms 단위 |
| `policy.reminder_ms` | `long` | 필수 | 1,000ms 단위 |
| `policy.threshold` | `number` | 필수 | 0 초과 1 이하 |
| `baseline.<관절>.x`·`.y` | `number` | 필수 | 관절 9곳(`nose`·`left_eye`·`right_eye`·`left_ear`·`right_ear`·`mouth_left`·`mouth_right`·`left_shoulder`·`right_shoulder`), 각 0..1 |

**요청 본문 (실제)**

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

**응답 200 (실제)**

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

**오류**

| HTTP | code | 의미 |
|---|---|---|
| 409 | `CONFLICT` | 재시도 본문 불일치, 설정·기준 변경 |
| 409 | `BASELINE_REQUIRED` | 기준 자세 없이 세션 생성 |
| 409 | `MEASUREMENT_IN_PROGRESS` | 같은 계정이 다른 기기에서 측정 중(로그인은 막지 않음) |
| 404 | `SESSION_LOST` | DB 행은 있지만 API 재시작으로 판정 상태가 사라짐 |
| 429 | `LIMIT_REACHED` | 세션 최대 측정 시간(기본 24시간 = 계약의 시각 상한) 초과, 진행 중 세션 512개 초과 |
| 400 | `INVALID_CONTRACT` | 형식·범위 위반, 정책 값을 DB에 담을 수 없음 |
| 503 | `ACCOUNT_BUSY` | 같은 계정 작업이 진행 중(2초 대기 초과) |

<a id="s2"></a>

### S2 · ~~`POST /v2/sessions/{id}/features`~~ — 삭제 (2026-10-28)

앱은 `/realtime`으로만 측정한다(ADR 0021). HTTP 특징 입력과 응답 계약 [특징 응답 v1](../removed-docs.md)의 API 쪽은 [계획 0062](../plans/active/0062-remove-unused-apis.md)로 지웠다. 판정 규칙(구간 순서, 빈 시간은 MISSING, 새 사건은 응답 전에 DB 기록)은 [11.3](#113-측정--서버가-하는-일)에 있다.

<a id="s3"></a>

### S3 · ~~`POST /v2/sessions/{id}/end`~~ — 삭제 (2026-11-12)

앱은 측정을 WebSocket `end`로 끝내고, 연결이 끊기면 서버가 마지막 구간 끝에서 끝낸다(11.3, ADR 0024). 끝난 결과는 S4로 읽는다. 그래서 앱이 부르지 않던 REST 종료를 지웠다([계획 0062](../plans/active/0062-remove-unused-apis.md) 2단계).
S1은 됐지만 WebSocket이 열리지 않은 세션과 종료 저장이 DB 오류로 실패한 세션을 닫을 길은 아직 없다([백엔드 상태](../backend-status.md) 4장).

<a id="s4"></a>

### S4 · `GET /sessions/{id}` — 세션 상태 조회

로그인 필요 · 계정 헤더

- 답하는 순서(BE-11, 2026-11-11 · 11/12 DevOps와 합칠 순서 합의):
  1. 메모리 엔진이 직접 판정해 **끝난** 결과가 있으면 그것(끝난 뒤 30분 보관). local 모드만 해당한다 — kafka 모드는 io-api
     엔진이 판정하지 않으므로 D-57 병합 때 이 단계를 local일 때만 쓰도록 막는다.
  2. 없으면 DB에 끝난 값(`monitor_session.ended_at`)이 있을 때 DB로 다시 만든 결과. [R1](#r1) `server.view`와 같은 값이다:
     `ended: true`, `last_sequence: -1`, `events` 마지막에 `session_ended`, 사건의 `deviation_type`은 `unspecified`,
     `summary.total_ms`는 저장된 측정 시간. 메모리에서 빠진 세션(재시작·보관 시간 지남)과 kafka 모드(io-api 메모리는
     판정하지 않아 비어 있음, 계획 0031 11번)의 끝난 세션이 이 경로로 답한다.
  3. 그것도 없으면 메모리의 진행 중 상태. kafka 모드에서는 D-57 ⑧이 실시간 연결이 받은 마지막 `progress`·`decision`
     값(요약·사건·`last_sequence`)으로 채우고, `ended`는 종료 사건과 저장 완료(`posture.stored`)를 다 받았을 때만
     `true`다. D-57 병합 전 develop에서는 빈 상태(`last_sequence: -1`)다.
  4. 셋 다 없으면 404 `SESSION_LOST`.
- 종료 저장이 실패한 세션(R1 `status: "error"`)은 2번에서 빠진다.

**요청 본문**: 없음

**응답 200 (실제)** — 측정 4.5초(구간 9개) 시점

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

**오류**

| HTTP | code | 의미 |
|---|---|---|
| 404 | `SESSION_NOT_FOUND` | 세션이 없거나 다른 사용자의 것 |
| 404 | `SESSION_LOST` | DB 행은 있지만 끝난 기록으로 다시 만들 수 없고(종료 전이거나 종료 저장 실패), API 재시작 등으로 판정 상태도 사라짐 |

<a id="s5"></a>

### S5 · ~~`GET /v2/sessions/{id}/metadata`~~ — 삭제 (2026-10-28)

쓰는 화면이 없었다. 시작·종료 시각은 WS `ready.started_at`·`closed.ended_at`, 기준 자세는 B2, 저장된 세션은 R1로 본다([계획 0062](../plans/active/0062-remove-unused-apis.md)).

<a id="s6"></a>

### S6 · ~~`DELETE /v2/sessions/{id}`~~ — 삭제 (2026-10-28)

R3 `DELETE /records/{id}`(기록 삭제, 2026-11-12 삭제)와 같은 일을 해서 지웠다(기록 = 세션, [계획 0062](../plans/active/0062-remove-unused-apis.md)).

## 8. 기록·시스템

앱 기록 원문은 받지 않는다. 측정은 서버가 종료 때 저장하고(기록 저장 R2는 2026-10-28 삭제), 조회는 세션 테이블에서 다시 만든다.

<a id="r1"></a>

### R1 · `GET /records` — 기록 목록

로그인 필요 · 계정 헤더

- 닫힌 세션을 최신순으로 RecordItem 목록(`records`)으로 돌려준다. 서버 기준 오늘 날짜 `today`(KST `YYYY-MM-DD`)를 함께 준다.
- **2026-10-27부터 배열 대신 객체 `{today, records}`다(BE-6). 예전처럼 배열로 읽으면 깨진다.**
- 자세 방향은 DB에 저장 칸이 없다. 그래서 측정 중에는 `left_lean`이던 사건도 R1에서는 `server.view`의 `deviation_type`이 `unspecified`, 기록 사건 `type`이 `referenceChange`다(아래 실제 응답). 바른 자세 시간은 0.1초 정밀도다.
- 시간 값(`valid`·`good`·`total`, 사건의 `startAt`·`confirmedAt` 등)은 초 단위 소수(`6.0`)다. `server.view`는 문자열이 아니라 SessionView 객체이고, 다시 만든 것이라 `last_sequence`는 -1이다.

**요청 본문**: 없음

**응답 200 (실제)**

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
        "view": {
          "schema_version": "1.0",
          "session_id": "41878c98-8d18-4c9c-a0c6-651d43064c8f",
          "policy": {
            "hold_ms": 3000,
            "recovery_ms": 3000,
            "reminder_ms": 60000,
            "threshold": 0.7
          },
          "timer_policy": "legacy-interrupt-v1",
          "ended": true,
          "last_sequence": -1,
          "summary": {
            "total_ms": 9000,
            "valid_ms": 6000,
            "normal_ms": 3000,
            "deviation_ms": 3000,
            "rest_ms": 1000,
            "away_ms": 0,
            "unknown_ms": 1000,
            "missing_ms": 1000,
            "collapse_count": 1,
            "alert_count": 1,
            "interval_count": 0,
            "keep_rate": 0.5,
            "events_per_hour": 600.0,
            "mean_interval_ms": null,
            "mean_recovery_ms": 3000.0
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
              "deviation_type": "unspecified",
              "reason": null
            },
            {
              "schema_version": "1.0",
              "session_id": "41878c98-8d18-4c9c-a0c6-651d43064c8f",
              "event_id": 2,
              "kind": "recovery_confirmed",
              "timestamp_ms": 6000,
              "onset_ms": 0,
              "onset_valid_ms": 0,
              "deviation_type": "unspecified",
              "reason": null
            },
            {
              "schema_version": "1.0",
              "session_id": "41878c98-8d18-4c9c-a0c6-651d43064c8f",
              "event_id": 3,
              "kind": "session_ended",
              "timestamp_ms": 9000,
              "onset_ms": 9000,
              "onset_valid_ms": 6000,
              "deviation_type": "none",
              "reason": "ended"
            }
          ]
        }
      }
    }
  ]
}
```

**오류**

| HTTP | code | 의미 |
|---|---|---|
| 401 | `UNAUTHENTICATED` | 로그인 없음 또는 만료 |

<a id="r2"></a>

### R2 · ~~`POST /v2/records`~~ — 삭제 (2026-10-28)

앱 기록을 서버 판정과 대조해 세션을 닫던 경로다. 측정은 서버가 종료(`end`·연결 끊김) 때 직접 저장하므로 앱이 보내지 않는다([계획 0062](../plans/active/0062-remove-unused-apis.md)).
API 재시작으로 판정 상태를 잃은 세션 행(`SESSION_LOST`)을 닫던 일도 이 경로가 했다. 지금은 그 행이 열린 채 남고 R1에 나오지 않는다(계획 0062 남은 일).

<a id="r3"></a>

### R3 · ~~`DELETE /v2/records/{id}`~~ — 삭제 (2026-11-12)

앱에 기록 삭제 화면이 없어 부르지 않던 경로다([계획 0062](../plans/active/0062-remove-unused-apis.md) 2단계). 세션 행은 탈퇴 최종 삭제(Spark J3) 때 함께 지워진다.

<a id="t1"></a>

### T1 · `GET /stats/daily` — 일별 통계 (설계 확정, 구현 전)

로그인 필요 · 계정 헤더

> [!NOTE]
> 2026-10-26 형식 확정, 아직 코드 없음(FE 요청 BE-2·BE-5 ③, 이름 T1은 FE가 붙임). 데이터 `daily_stat`은 Spark J2가 쓰고 API는 읽기만 한다(J2는 2026-11-01 서버 cron에 등록됨, PR #93). J2가 아직 집계하지 않은 날은 0으로 채워진다. J2는 매일 어제부터 7일 전까지 다시 계산하므로(D-81, PR #100) **최근 7일 값은 늦게 닫힌 세션 때문에 바뀔 수 있다** — 앱이 T1 결과를 오래 저장해 두면 최근 7일은 다시 받아야 한다.

- 로그인한 사용자 본인의 `daily_stat`을 날짜순으로 돌려준다.
- **어제까지만** 준다. `to`가 서버 기준 오늘(KST) 이후면 어제로 자른다. 오늘 화면은 앱이 로컬에 모은 서버 결과를 쓴다(10/22 결정, [FE 연동 명세 4.5](fe/api-ws-spec.md#45-기록통계-r1r1bt1)).
- **행이 없는 날은 0으로 채운다.** `from`~`to`(자른 뒤)의 모든 날짜가 `days`에 한 번씩 들어간다.
  `valid_sec`·`good_sec`은 0.0, 횟수는 0, `min_until_collapse_sec`·`max_until_collapse_sec`·`computed_at`은 null(DB에서도 「표본 없음」은 NULL이다).
- **객체로 감싼다.** 날짜 목록은 `days`에 넣고, 서버 기준 오늘 날짜 `today`(KST `YYYY-MM-DD`)를 함께 준다.
- **필드 이름은 DB `daily_stat` 컬럼 이름 그대로**(snake_case)다. 초 단위 값은 0.1초 정밀도다.

**요청 쿼리**

| 이름 | 타입 | 필수 | 규칙 |
|---|---|---|---|
| `from` | `YYYY-MM-DD` | 필수 | 시작 날짜(KST) |
| `to` | `YYYY-MM-DD` | 필수 | 끝 날짜(KST, 포함). 오늘 이후면 어제로 자름. 자른 뒤 `from`보다 앞이면 `days`는 빈 배열 |

**응답 200 (설계 예시, 코드 없음)** — 10/26에 10/24~10/30을 요청한 경우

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
    },
    {
      "stat_date": "2026-10-25",
      "valid_sec": 0.0,
      "good_sec": 0.0,
      "session_count": 0,
      "event_count": 0,
      "alerted_event_count": 0,
      "min_until_collapse_sec": null,
      "max_until_collapse_sec": null,
      "computed_at": null
    }
  ]
}
```

| 필드 | 뜻 (DB `daily_stat` 설명) |
|---|---|
| `stat_date` | 집계 날짜. KST, 세션 시작 날짜 기준 |
| `valid_sec` | 유효 측정 시간 합(유지율의 분모) |
| `good_sec` | 바른 자세 시간 합(분자) |
| `session_count` | 세션 수 |
| `event_count` | 붕괴 사건 수 |
| `alerted_event_count` | 알림이 표시된 사건 수 |
| `min_until_collapse_sec`·`max_until_collapse_sec` | 바른 자세에서 붕괴까지 걸린 시간의 최솟값·최댓값(5분 이상 세션만). 표본이 없으면 null |
| `computed_at` | J2가 그날 행을 마지막으로 쓴 시각(UTC). 다시 계산해도 값이 같으면 쓰지 않아 그대로다(D-81). 0으로 채운 날은 null |

<a id="h1"></a>

### H1 · `GET /health` — 상태 확인

공개

- DB에 SELECT 1을 보내 연결을 확인한다. 배포 헬스 체크용.

**요청 본문**: 없음

**응답 200 (실제)**

```json
{
  "status": "ok",
  "storage": "mysql"
}
```

**오류**

| HTTP | code | 의미 |
|---|---|---|
| 503 | `STORAGE_UNAVAILABLE` | DB 일시 장애 |

## 9. 공통 응답 객체

### SessionView — 세션 조회 (schema 1.0)

S1·S4 응답과 WebSocket `decision`·`progress`가 이 구조(또는 그 `summary`)를 쓴다. 실제 값은 [S1](#s1)(빈 세션), [S4](#s4)(측정 4.5초, 진행 중)에 있다.

실제 실행에서 확인한 것: 붕괴 사건은 `recovery_confirmed`에도 붕괴 때의 `onset_ms`·`deviation_type`이 그대로 붙는다. `session_ended`는 `onset_ms` = 종료 시각, `deviation_type: "none"`, `reason: "ended"`다. `keep_rate`·`events_per_hour`는 유효 시간이 생긴 첫 구간부터 숫자(0.0)다.

| 필드 | 타입 | 설명 |
|---|---|---|
| `policy` | object | 세션 생성 때 고정된 정책(ms). 이후 설정을 바꿔도 이 세션은 그대로다. |
| `timer_policy` | string | `legacy-interrupt-v1`. 중단되면 연속 누적 시간을 0으로 되돌린다(일시정지 후 재개가 아님). |
| `last_sequence` | long | 마지막으로 받은 구간 순번. 아직 없으면 -1. |
| `summary.*_ms` | long | 전체·유효·바른 자세·이탈·휴식·자리 비움·판정 불가·누락 시간. |
| `summary.keep_rate` | double \| null | 바른 자세 시간 ÷ 유효 시간. 유효 시간이 0이면 null. |
| `summary.events_per_hour` | double \| null | 유효 시간 1시간당 붕괴 횟수. |
| `summary.mean_interval_ms` | double \| null | 붕괴 시작 사이 평균 간격(유효 시간 축). 붕괴가 2번 미만이면 null. |
| `summary.mean_recovery_ms` | double \| null | 첫 알림부터 회복 확정까지 평균 시간. |
| `events[].kind` | enum | `collapse_confirmed`(최초 알림) · `reminder` · `recovery_confirmed` · `interrupted` · `session_ended` |
| `events[].reason` | string \| null | `interrupted`일 때 `missing` · `missing_sequence` · `unmeasurable` · `rest` · `away` · `ended` |
| `events[].timestamp_ms` | long | 사건이 확정된 시각(세션 시간 축, S1 응답 시각이 0). `collapse_confirmed`·`reminder`·`recovery_confirmed`는 판정을 낸 구간의 `end_ms`. `interrupted`는 끊긴 곳 — 누락(`missing`·`missing_sequence`)과 종료(`ended`)는 마지막으로 받은 구간의 `end_ms`, 판정 불가·쉬기·자리 비움은 그 구간의 `start_ms`. `session_ended`는 종료 시각. |
| `events[].onset_ms` | long | 이탈이 실제로 시작된 시각(세션 시간 축). 붕괴를 확정시킨 연속 이탈 구간 중 첫 구간의 `start_ms`이고, 같은 사건의 `reminder`·`recovery_confirmed`·`interrupted`에도 같은 값이 붙는다. `session_ended`는 `timestamp_ms`와 같다. `timestamp_ms − onset_ms`가 이탈 시작부터 확정까지 걸린 시간이다. |
| `events[].onset_valid_ms` | long | `onset_ms`를 유효 시간 축(판정한 구간 길이만 더한 축)으로 나타낸 값. 이탈이 시작되기 전까지 쌓인 `valid_ms`. 붕괴 사이 평균 간격(`mean_interval_ms`)을 이 축으로 잰다. `session_ended`는 종료 때의 `valid_ms`. |

### Observation — 추론 결과 (schema 2.0)

local의 FastAPI `POST /infer`와 Kafka 워커는 같은 [평탄화 키포인트 입력](../../contracts/inference-request.schema.json)을 사용한다. 추론의 [합성 응답](../../contracts/examples/inference/synthetic-inference-response.json)은 앱 관측과 구분된다.

| 필드 | 타입 | 설명 |
|---|---|---|
| `sequence` · `start_ms` · `end_ms` · `phase` | - | 순번과 구간은 요청과 같다. 요청의 `unmeasurable`은 관측에서 `running`으로 정규화한다. |
| `valid` | boolean | 판정에 쓸 수 있는 구간인지. 측정 불가, 휴식, 자리 비움은 false. |
| `collapse_probability` | 0 ~ 1 | 붕괴 확률. 정책의 `threshold` 이상이면 이탈 후보. `valid=false`이면 0. |
| `deviation_type` | enum | `none` · `forward_slouch` · `left_lean` · `right_lean` · `unspecified` |
| `model_version` | string | API 설정값(`reference-feature-rule-v1`)과 같아야 한다. |

### Observation 4.0 — 실시간 v2 관측

`/realtime`의 `observation` 메시지에 담긴다. 구간을 판정하자마자 하나씩 보낸다. 추론 응답(2.0)을 API가 바꿔 보낸다.
4.0(2026-11-03, [계획 0084](../plans/active/0084-server-3s-frame-batch-inference.md))은 측정 화면이 쓰는 것만 남겼다 — 3.0의 `start_ms`·`end_ms`·`phase`·`valid_ms`·`deviation_type`·`model_version`은 뺐고, `posture`·`hold_ms`·`recovery_ms`를 더했으며, 판정 불가 점수를 0에서 null로 바꿨다(**호환성 깨짐**). 서버(PR #96·#98)와 FE 4.0 대응(PR #99 — `validObservation`이 판정 불가 점수 null·`recovery_ms`를 받음, `frontend/src/features/session/live/messages.ts`)이 모두 develop에 들어갔다. 멈춘 이유는 `progress.paused_reason`, 누적 시간은 `summary`, 이탈 종류는 `decision`에 있다.

**예시** — 이탈 쪽 구간(순번 5 = 2.5~3초, 정책 `threshold` 0.7, 점수 1.0). 0초부터 이탈이 이어져 `hold_ms`가 정책 `hold_ms`(3000)에 닿았고, 같은 구간에서 `decision(collapse_confirmed)`이 온다.

```json
{
  "schema_version": "4.0",
  "sequence": 5,
  "valid": true,
  "posture": "bad",
  "collapse_probability": 1.0,
  "hold_ms": 3000,
  "recovery_ms": 0,
  "invalid_reason": null
}
```

**예시** — 사람이 없는 구간(모든 프레임 `p: null`). 쉬기(`rest`)·자리 비움(`away`) 구간도 같은 모양이고, 멈춘 이유는 `progress.paused_reason`이 알린다.

```json
{
  "schema_version": "4.0",
  "sequence": 14,
  "valid": false,
  "posture": null,
  "collapse_probability": null,
  "hold_ms": 0,
  "recovery_ms": 0,
  "invalid_reason": "unmeasurable"
}
```

| 필드 | 타입 | 설명 |
|---|---|---|
| `sequence` | long | 이 결과가 어느 구간의 것인지. 앱이 보낸 순번 그대로(연결 기준, 자정 넘김 뒤에도 앱 번호). 앱은 이미 보인 것보다 작은 순번을 버리고, 보낸 시각과 비교해 점수 지연을 잴 수 있다. |
| `valid` | boolean | 이 구간을 판정할 수 있었는지. |
| `posture` | `good` \| `bad` \| null | 이 구간 점수에 세션 정책 `threshold`를 적용한 그 순간의 판정(점수 ≥ `threshold`면 `bad`, 이탈 후보와 같은 비교). 3초 확정·알림은 계속 `decision`·`alert`다. `valid`가 아니면 null. |
| `collapse_probability` | number 0~1 \| null | 이탈 점수. 앱 점수 = 100 × (1 − 값). `valid`가 아니면 **null**(점수가 아님). `valid`인 0은 기준과 차이가 없다는 실제 점수다. 학습 모델 전까지 규칙 점수이고 보정된 확률이 아니다. |
| `hold_ms` | long | 이 구간 끝까지 이탈 후보(`bad`)가 이어진 시간(이어진 구간들의 `end_ms − start_ms` 합. 구간 = 프레임 1장이라 프레임 간격의 합과 같다). 판정 엔진이 정책 `hold_ms`와 비교해 붕괴를 확정하는 바로 그 값이다. `good` 구간·판정 불가·쉬기·자리 비움·누락으로 끊기면 0. 확정 뒤에도 `bad`가 이어지면 계속 는다. |
| `recovery_ms` | long | 열린 사건(`collapse_confirmed` 뒤)에서 이 구간 끝까지 `good`이 이어진 시간(`hold_ms`처럼 구간 길이의 합). 판정 엔진이 정책 `recovery_ms`와 비교해 회복을 확정하는 바로 그 값이다. 열린 사건이 없으면(첫 확정 전, `recovery_confirmed`·`interrupted` 뒤) 0이고, `bad` 구간이 오면 0부터 다시 센다. 정책 값에 닿은 구간은 같은 구간의 `decision(recovery_confirmed)`로 사건이 닫혀 0이다. 판정 불가·쉬기·자리 비움·누락은 사건을 `interrupted`로 끝내므로 역시 0. 앱은 `recovery_ms / 정책 recovery_ms`로 복귀 확인 진행을 보일 수 있다. |
| `invalid_reason` | enum \| null | `valid`면 null. 아니면 `unmeasurable`(판정 가능 프레임 없음, 휴식·자리 비움 포함) · `head_turn`(구형 서버 응답 호환용, 현재 서버는 보내지 않음) · `settling`(아직 보내지 않음). |

### RecordItem — 앱 기록 (camelCase)

R1 응답(`records[]`)과 W1 응답(`records`)에 쓰는 앱 형식이다. 실제 값은 [R1](#r1)에 있다. 시간은 모두 초 단위 소수다.

| 필드 | 설명 |
|---|---|
| `id`·`startedAt`·`endedAt` | 세션 UUID, DB 시작·종료 시각(UTC) |
| `mode` | 항상 `camera` |
| `valid`·`good`·`total` | 다시 만든 요약의 유효·바른 자세(`normal_ms`)·전체 시간(초). `server.view`가 null이면 모두 0 |
| `events[].type` | 자세 방향이 DB에 없어 지금은 항상 `referenceChange`(`forward_slouch`이면 `forwardHead`, 좌우면 `tilt`로 바꾸는 코드는 있음) |
| `events[].startAt`·`validStartAt`·`confirmedAt`·`endAt` | 이탈 시작(전체·유효 시간 축), 붕괴 확정, 끝난 시각(초) |
| `events[].durationSec`·`alerts`·`firstAlertAt` | `endAt − startAt`, 알림 횟수(최초 + 재알림), 첫 알림 시각 |
| `events[].recovered`·`recoverySec` | 회복 확정이면 true와 `endAt − firstAlertAt`, 아니면 false와 null |
| `events[].endedBySession`·`endReason` | 세션 종료로 끊긴 사건이면 true·`ended`. 쉬기는 `paused`, 그 밖의 중단은 `unknown`, 회복이면 null |
| `events[].blockId` | 회복 없이 끊길 때마다 1씩 늘어나는 묶음 번호 |
| `rules` | 세션에 고정된 판정 기준(W1 `rules`와 같은 형식) |
| `server.baselineId`·`modelVersion`·`confirmed` | 세션 기준 자세, 모델 이름(`server.view`가 null이거나 측정 시간이 0이면 `unmeasured`), 서버에 종료·요약이 저장된 세션이면 true |
| `server.view` | DB에서 다시 만든 SessionView(종료). 판정 불가로 전체가 누락인 세션은 null |

## 10. WebSocket `/v1/realtime`

<a id="websocket-연결"></a>

> [!NOTE]
> **2026-10-26 삭제.** 앱이 [`/realtime`](#11-websocket-realtime)으로 넘어가 서버 경로·계약(`realtime-ws.v1`)·예시를 지웠다. 이 경로로 연결하면 실패한다.
> 장 번호는 다른 문서의 참조(11.3 등)를 지키려고 남긴다. 예전 내용은 git 기록에 있다.

## 11. WebSocket `/realtime`

<a id="websocket-v2-연결"></a>

연결 하나가 **측정 한 번**(`purpose: "measure"`)이다. 자세 등록은 B1으로 한다(WebSocket 등록은 2026-10-27 삭제). 앱은 관절 9개 좌표를 프레임마다 구간 하나로 보내고(2026-10-27부터, 그 전에는 0.5초 구간), API는 한 프레임과 기준 자세를 HTTP 또는 Kafka로 추론에 보낸다. 추론 서비스가 기준 대비 특징을 계산하고 관측을 판정 흐름에 전달한다. 결과는 같은 연결로 push한다.

계약: [`realtime-ws.schema.json`](../../contracts/realtime/realtime-ws.schema.json), 구간 형식 [`posture-frames`](../../contracts/realtime/frames/posture-frames.schema.json), 예시 [`examples-ws/`](../../contracts/realtime/examples-ws/).

| 항목 | 규칙 |
|---|---|
| 인증 | `hello`의 `access_token`(로그인 access 토큰)으로 연결 때 **한 번만** 확인한다(ADR 0031). 측정 중에는 다시 확인하지 않아 토큰이 만료돼도 연결은 끝까지 가고, 비밀번호 변경·탈퇴 때만 `closed(unauthorized)`로 바로 닫는다. HTTP 단계는 열려 있고, 토큰이 없거나 틀리면 `hello`에 `closed(unauthorized)`로 답한다. 같은 출처 페이지만 허용한다(`POSEGOOD_REALTIME_ALLOWED_ORIGINS`로 추가). |
| 재연결 | 없다([ADR 0024](../decisions/0024-session-ends-on-lost-connection.md)). 연결이 끊기면 그 측정은 끝난다. 다시 하려면 새 `session_id`로 S1부터. |
| 메시지 크기 | 64KB 이하. 넘으면 `closed(bad_message)`. 120초 동안 메시지가 없으면 연결이 끊긴다. |
| 메시지 범위 | 연결 하나가 세션 하나라 `hello`·`ready`만 ID를 담는다. 나머지 메시지에는 `session_id`가 없다. 예외: 자정 넘김(11.3)을 켜면 연결 하나가 세션 둘을 가질 수 있고, 바뀌는 순간을 `session_rollover`가 이전·새 세션 ID와 함께 알린다. |
| 서버 설정 | `posegood.realtime.hello-timeout`(10초), `ready-timeout`(5초), `max-session-duration`(기본 24시간, `POSEGOOD_MAX_SESSION_DURATION`), `unmeasurable-timeout`(기본 30분, 0 = 끔, `POSEGOOD_UNMEASURABLE_TIMEOUT`), `midnight-rollover`(자정 넘김, 기본 꺼짐, `POSEGOOD_MIDNIGHT_ROLLOVER`) |

### 11.1 순서

```
측정:  S1 PUT /sessions/{id} → WS 연결 → hello(measure) → ready
       → features × N (프레임마다 구간 1개) → observation · decision · alert · progress
       → end → decision(session_ended) → closed(ended)
자정:  (자정을 넘는 구간 또는 00:00:30) → decision(session_ended) → session_rollover
       → features × N (앱 값 그대로, 서버가 새 세션 값으로 바꿈) → … → end → closed(ended)
```

1. 연결 뒤 **10초 안에** 첫 메시지로 `hello`를 보낸다. 없거나 `hello` 전에 다른 메시지가 오면 `closed(bad_message)`.
2. 서버는 확인이 끝나면 `ready`를 보낸다. 앱은 5초 기다린다. 서버 준비가 5초를 넘으면 서버는 그 세션을 끝내고 `closed(session_lost)`를 보낸다.
3. `features`는 `ready` 뒤에만 보낸다.

### 11.2 앱 → 서버

현재 계약은 `contracts/realtime/realtime-ws.schema.json`이다. 기존 v2 입력도 전환 기간에 받는다.
신형 hello는 `{type: "hello", purpose: "measure", session_id, access_token}`이며 버전 필드가 없다.
features는 items가 있으면 아래 구형 배열, 없으면 평탄화 형식으로 파싱한다. 두 모양을 섞거나 알 수 없는 필드가 있으면 거절한다.

**신형 features**

| 필드 | 규칙 |
|---|---|
| type | features |
| sequence | 0 이상의 순번, 기존 순서 규칙 적용 |
| start_ms·end_ms | 연결 기준 `[start_ms,end_ms)`, 길이 1~1500ms, 기존 시각 상한 적용 |
| phase | running·unmeasurable·rest·away |
| t_ms | running에 필수, 촬영된 unmeasurable에 포함, 관측 없는 구간·rest·away에는 생략 |
| p | running은 기존 순서의 관절 9개, unmeasurable은 null, rest·away에는 생략 |

촬영 시각은 `start_ms <= t_ms < end_ms`여야 한다. 신형에는 items·frames·valid·schema_version·feature_version을 넣지 않는다.
FE가 어깨 가시성을 확인하며 얼굴 점의 낮은 visibility는 허용한다. 9점 중 좌표 자체가 빠지면 측정 불가다.
같은 시각의 관측은 마지막 한 장을 쓰고, 이미 닫힌 구간의 늦은 관측은 FE가 버린다.
서버는 품질 하한·위치·고개 돌림을 다시 판정하지 않고 입력 형식·범위·계산 가능 여부를 확인한다.
관측 없는 짧은 공백도 unmeasurable이다. 기존 away는 입력이 1초 넘게 끊겨 일시정지한 뒤 사용자가 재개하는 상태다.
구형 입력은 t_ms의 기존 허용 범위를 유지한다. 출력 observation과 REST 응답의 버전 필드는 이번에 삭제하지 않는다.

**호환 기간의 구형 입력**

| type | 필드 | 설명 |
|---|---|---|
| `hello` | schema_version **고정** "2.0", purpose **고정** "measure", session_id, **access_token** | S1이 성공한 세션. access_token은 지금 가진 access 토큰(만료가 가까우면 A8로 먼저 갱신). `purpose: "calibration"`은 삭제돼 `closed(bad_message)`. |
| `features` | items[**정확히 1개**] | 좌표 구간 하나(아래 표). 2개 이상이면 `closed(bad_message)`. |
| `end` | end_ms | 사용자가 측정을 끝냄. |

**구간(`items[0]`) 필드**

| 필드 | 규칙 |
|---|---|
| `schema_version` | **고정** "3.0" |
| `feature_version` | **고정** "keypoints-9-v1" |
| `sequence` | 0 이상, 구간마다 1씩 증가. 같은 값·작은 값이면 `closed(bad_message)`(다시 보내기 없음). |
| `start_ms` · `end_ms` | `[start_ms, end_ms)`, 길이 1~1500ms, 앞 구간과 겹치면 안 됨. S1 응답 시각이 0. |
| `phase` | `running` · `rest`(일시정지) · `away`(카메라 끊김). 그 밖의 값(예전 등록 `calibration`)은 `closed(bad_message)`. `rest`·`away`는 `frames: []`. |
| `frames[]` | 최대 30개. `t_ms`, `p`, 선택 `valid` |
| `frames[].t_ms` | 프레임을 찍은 시각(정수 ms, 0 이상). 구간 시간과 같은 축이다(S1 응답 시각이 0). 서버는 형식만 검사하고 판정·시간 계산에는 쓰지 않는다 — 시간은 구간 `start_ms`·`end_ms`로 센다. 구간 안에 있는지도 검사하지 않는다. 자정 넘김 뒤에도 앱이 보낸 값 그대로 둔다. |
| `frames[].p` | 관절 9개 `[x, y, visibility]`(코·왼눈·오른눈·왼귀·오른귀·입 왼쪽·입 오른쪽·왼어깨·오른어깨 = MediaPipe 0·2·5·7·8·9·10·11·12). x·y는 -1~2(화면 비율, 소수 5자리), visibility 0~1. 사람이 없으면 `null`. |
| `frames[].valid` | `false`만 허용. 앱이 위치를 판별하지 못한 프레임에만 붙이고, 서버는 그 프레임을 판정에서 뺀다. 없으면 생략한다. |

**앱 → 서버 (실제)** — 측정 시작(`access_token`은 줄임)

```json
{"type": "hello", "schema_version": "2.0", "purpose": "measure", "session_id": "41878c98-8d18-4c9c-a0c6-651d43064c8f", "access_token": "<access_token>"}
```

**실제** — 순번 5(2.5~3초). 이 시험은 0.5초 구간에 프레임 4장(125ms 간격)으로 보냈다. 지금 앱은 구간 하나에 프레임 1장을 보낸다. 머리 쪽 관절 x를 기준보다 0.09 옮긴 좌표

```json
{
  "type": "features",
  "items": [
    {
      "schema_version": "3.0",
      "feature_version": "keypoints-9-v1",
      "sequence": 5,
      "start_ms": 2500,
      "end_ms": 3000,
      "phase": "running",
      "frames": [
        {"t_ms": 2500, "p": [[0.59, 0.4, 0.95], [0.61, 0.37, 0.95], [0.57, 0.37, 0.95], [0.65, 0.38, 0.95], [0.53, 0.38, 0.95], [0.605, 0.45, 0.95], [0.575, 0.45, 0.95], [0.65, 0.62, 0.95], [0.35, 0.62, 0.95]]},
        {"t_ms": 2625, "p": [[0.59, 0.4, 0.95], [0.61, 0.37, 0.95], [0.57, 0.37, 0.95], [0.65, 0.38, 0.95], [0.53, 0.38, 0.95], [0.605, 0.45, 0.95], [0.575, 0.45, 0.95], [0.65, 0.62, 0.95], [0.35, 0.62, 0.95]]},
        {"t_ms": 2750, "p": [[0.59, 0.4, 0.95], [0.61, 0.37, 0.95], [0.57, 0.37, 0.95], [0.65, 0.38, 0.95], [0.53, 0.38, 0.95], [0.605, 0.45, 0.95], [0.575, 0.45, 0.95], [0.65, 0.62, 0.95], [0.35, 0.62, 0.95]]},
        {"t_ms": 2875, "p": [[0.59, 0.4, 0.95], [0.61, 0.37, 0.95], [0.57, 0.37, 0.95], [0.65, 0.38, 0.95], [0.53, 0.38, 0.95], [0.605, 0.45, 0.95], [0.575, 0.45, 0.95], [0.65, 0.62, 0.95], [0.35, 0.62, 0.95]]}
      ]
    }
  ]
}
```

**실제** — 쉬기(순번 12)와 사람 없음(순번 14) 구간의 `items[0]`

```json
{"schema_version": "3.0", "feature_version": "keypoints-9-v1", "sequence": 12, "start_ms": 6000, "end_ms": 6500, "phase": "rest", "frames": []}
{"schema_version": "3.0", "feature_version": "keypoints-9-v1", "sequence": 14, "start_ms": 7000, "end_ms": 7500, "phase": "running", "frames": [{"t_ms": 7000, "p": null}, {"t_ms": 7125, "p": null}, {"t_ms": 7250, "p": null}, {"t_ms": 7375, "p": null}]}
```

**실제** — 측정 종료

```json
{"type": "end", "end_ms": 9000}
```

### 11.3 측정 — 서버가 하는 일

| 단계 | 내용 |
|---|---|
| `hello` 확인 | 로그인 사용자가 세션 주인인지, 세션이 아직 진행 중인지, 세션의 기준 자세로 특징을 계산할 수 있는지 확인한다. 같은 세션에 이미 연결이 있으면 `closed(bad_message)`. |
| 특징 계산 | 한 프레임의 특징에서 기준을 뺀다. 구형 배열에 여러 장이 있으면 마지막 한 장을 사용한다. 마지막이 측정 불가면 앞의 좌표를 재사용하지 않는다. 특징 평균과 목업 품질·위치·고개 돌림 제외를 제거했다. |
| 판정 불가 | FE 측정 불가·빈 관측은 추론에 `phase: unmeasurable`·`p: null`로 전달한다. 관측은 `running`·`valid: false`로 변환한다. 특징을 계산할 수 없는 프레임도 미채점 처리한다. |
| 추론·판정 | 추론(`POST /infer`) → 판정 엔진 → DB 기록. 세션 잠금 안에서 순서대로 처리하고, 구간 사이 빈 시간은 MISSING으로 제외한다. local의 사건 발행과 저장 순서는 기존 경로를 따른다. Kafka는 저장 완료를 받은 뒤 종료를 전달한다. |
| 응답 | 구간마다 `observation` → 새 사건마다 `decision`(알림 대상이면 `alert`) → `progress`. |
| 일시 장애 | 추론·DB 일시 장애(502·503)는 `stalled`만 보내고 **연결을 유지**한다. 그 구간은 다시 받지 않으므로 다음 구간과의 빈 시간은 누락(MISSING)이 된다. |
| 시간 한도 | 제품 한도는 없다(2026-10-26 결정). 계약의 시각 상한(`*_ms` ≤ 86,400,000 = 24시간)을 넘는 구간이 오면 마지막으로 받은 구간 끝에서 세션을 끝내고 `decision(session_ended)` → `closed(limit_reached)`. 서버는 최근 120개 구간만 기억해 측정 시간이 길어도 메모리가 늘지 않는다. |
| 측정불가 시간 초과 | 판정 불가(`running`인데 유효하지 않음)와 자리 비움(`away`) 구간이 이어진 시간이 `unmeasurable-timeout`(기본 30분)에 닿으면, 그 구간 끝에서 세션을 끝내고 저장한 뒤 `decision(session_ended)` → `closed(unmeasurable_timeout)`. 유효한 측정 구간이나 사용자가 누른 쉬기(`rest`)가 오면 0부터 다시 센다. 구간 사이 빈 시간(누락)은 더하지 않는다. 앱은 이 사유를 저장된 정상 종료로 처리한다(10/27). |
| 자정 넘김 | `midnight-rollover`를 켜면(기본 꺼짐 — 앱이 `session_rollover`를 처리한 뒤 켠다) KST 자정에 같은 연결에서 세션을 바꾼다(BE-6 ① B안, 2026-10-28). 자정을 넘는 구간(`started_at + end_ms` ≥ 자정)이 오거나, 00:00:30까지 구간이 없으면(쉬기 중 등): ① 이전 세션을 **마지막으로 받은 구간 끝에서** 끝내 저장한다 — 종료 시각은 자정 전이라 시작 날짜 = 종료 날짜. 진행 중이던 사건은 `interrupted`로 끝난다. ② 서버가 새 세션을 만든다 — ID는 서버가 만들고, `started_at` = 자정, 기준 자세·임계값 설정·알림 설정은 이전 세션 것(S1의 계정 확인은 다시 하지 않는다). ③ `decision(session_ended)` → `session_rollover`를 보낸다. **앱은 시간·순번을 연결 기준으로 계속 보낸다.** 서버가 자정 위치(`at_ms`)와 순번 기준(넘길 때의 마지막 순번 + 1)을 빼서 새 세션 값으로 바꾼다. `progress`·`stalled`의 순번은 앱이 보낸 번호 그대로이고, 그 뒤 `summary`·사건 시각은 새 세션 기준(자정 = 0)이다. 자정에 걸친 구간과 넘긴 뒤 늦게 온 자정 전 구간은 어느 세션에도 넣지 않고 버린다. 새 세션을 만들지 못하면(자리 없음·DB 장애) `closed(day_changed)`로 닫는다 — 이전 세션은 저장됐고 앱은 새 S1부터 다시 시작한다. 연결의 시간축 상한은 그대로 24시간(`*_ms` ≤ 86,400,000)이라 한 연결에서 넘김은 한 번까지다. |
| `end` | `decision(session_ended)` → `closed(ended)`. `end_ms`가 마지막 구간 끝보다 앞서면 마지막 구간 끝에서 끝낸다. 자정 넘김을 켰는데 넘기기 전에 `end_ms`가 자정을 지났으면 자정 1ms 전에서 끝낸다. S3로 끝내도 같은 메시지를 보낸다. |
| 끊김 | 측정 중 연결이 끊기면 마지막으로 받은 구간 끝에서 세션을 끝낸다. 끝난 세션으로 다시 `hello`하면 `closed(session_lost)`. |

<a id="114-자세-등록"></a>

### 11.4 자세 등록 (삭제)

2026-10-27 삭제했다. 기준 좌표는 앱이 3초 동안 등록 조건을 통과한 프레임의 관절 평균을 내서 [S1](#s1) `baseline`으로 보낸다(2026-12-01 계획 0107 — 그 전에는 [B1](#b1) `POST /baselines`). `hello`의 `purpose: "calibration"`, `ready`의 등록 형식, `calibration_result`는 없다. 장 번호는 다른 문서의 참조를 지키려고 남긴다.

### 11.5 서버 → 앱

| type | 필드 | 설명 |
|---|---|---|
| `ready` | purpose, session_id, started_at | `hello`를 받아들였다. `features`를 보내기 시작한다. 측정이면 `started_at` = 서버의 세션 시작 시각(S1을 받은 시각, UTC). 앱은 오늘 기록의 시각·날짜를 이 값으로 정한다(ADR 0028). |
| `observation` | observation | 구간마다 [Observation 4.0](#observation-40--실시간-v2-관측). 점수 = 100 × (1 − collapse_probability). |
| `progress` | last_sequence, summary, paused_reason | 누적 요약. `paused_reason`: 마지막 구간이 휴식이면 `rest`, 카메라 끊김이면 `away`, 판정 불가면 `unmeasurable`, 측정 중이면 null. |
| `decision` | event, summary | 새 판정 사건과 그 시점 요약. 그 사건을 포함한 `progress`보다 먼저 온다. `event`에는 `schema_version`·`session_id`가 없다. |
| `alert` | event_id, kind, deviation_type | collapse_confirmed·reminder이고 세션의 알림이 켜져 있을 때만. 앱은 거르지 않는다. |
| `stalled` | since_last_sequence | 추론·DB 일시 장애. 연결은 유지된다. kafka 경로: 측정 중 결과가 5초 없을 때(결과 지연), `end` 뒤 종료가 3초 오지 않을 때(저장 지연, D-57 ⑧). |
| `session_rollover` | ended{session_id, ended_at, summary}, session_id, started_at, at_ms | 자정 넘김(11.3). `ended` = 끝난 이전 세션(종료 시각은 DB `ended_at`과 같음, 최종 요약). `session_id`·`started_at`(= KST 자정, UTC) = 이 연결이 이어지는 새 세션. `at_ms` = 새 세션이 시작하는 자리를 앱이 보내는 시간축(연결 기준)으로 적은 값. 앱은 여기서 기록을 나누고 이후 S3·기록 저장에는 새 `session_id`를 쓴다. 예시 [`ws-session-rollover.json`](../../contracts/realtime/examples-ws/ws-session-rollover.json) |
| `closed` | reason, ended_at | 서버가 연결을 닫기 직전(아래 표). `ended_at` = 이 연결에서 측정 세션이 끝났으면 서버의 세션 종료 시각(DB `ended_at`과 같음, UTC), 끝나기 전에 닫혔으면 `null`(ADR 0028). |

| `closed.reason` | 언제 |
|---|---|
| `ended` | 측정 종료(`end`) |
| `unauthorized` | 로그인 없음·탈퇴 계정, 비밀번호 변경·탈퇴로 로그인이 지워짐 |
| `not_owner` | 다른 사용자의 세션 또는 없는 세션 |
| `session_lost` | 서버에 판정 상태가 없음(재시작·정리됨·삭제), 이미 끝난 세션, `ready` 준비 시간 초과 |
| `no_baseline` | 판정에 쓸 기준 자세가 없음 |
| `bad_message` | 형식 오류, `hello` 순서·10초 제한 위반, 구간 1개가 아님, 목적과 맞지 않는 `phase`, 64KB 초과, 중복·역순 순번, 같은 세션의 두 번째 연결 |
| `server_shutdown` | 서버 종료. 측정 중이던 세션은 끊김과 같이 끝난다. |
| `limit_reached` | 최대 측정 시간 초과(11.3) |
| `unmeasurable_timeout` | 측정불가(판정 불가·자리 비움)가 정해진 시간(기본 30분) 이어져 서버가 끝내고 저장함(11.3). `ended_at`이 있다 |
| `day_changed` | 자정 넘김에서 이전 세션은 끝내 저장했지만 새 세션을 만들지 못함(11.3). `ended_at`(자정 전)이 있다. 앱은 새 S1부터 다시 시작한다 |

2026-11-19부터 `ack`는 보내지 않는다. Kafka 내부 접수 시각과 브로커 저장 확인은 유지한다.

**서버 → 앱 (과거 실행 기록)** — 아래는 「값을 받은 실행」([1장](#1-공통-규칙))에서 받은 값이다.
당시 수신한 `ack`도 이 기록에는 보존하며 현재 메시지 목록은 위 표를 따른다.

연결 확인

```json
{"type": "ready", "purpose": "measure", "session_id": "41878c98-8d18-4c9c-a0c6-651d43064c8f", "started_at": "2026-10-28T16:05:05.551Z"}
```

순번 5(2.5~3초)를 보낸 뒤 받은 메시지 전부, 받은 순서대로. 3초 이탈이 쌓여 붕괴가 확정되고 알림이 켜진 세션이라 `alert`가 온다. `observation`은 같은 실행에서 받은 3.0 값을 4.0 형식으로 옮긴 것이다(2026-11-03, 다시 실행하지 않음. `hold_ms`는 그 실행의 `decision`(`onset_ms` 0, `timestamp_ms` 3000)에서 계산).

```json
{"type": "observation", "observation": {"schema_version": "4.0", "sequence": 5, "valid": true, "posture": "bad", "collapse_probability": 1.0, "hold_ms": 3000, "recovery_ms": 0, "invalid_reason": null}}
{"type": "decision", "event": {"event_id": 1, "kind": "collapse_confirmed", "timestamp_ms": 3000, "onset_ms": 0, "onset_valid_ms": 0, "deviation_type": "left_lean", "reason": null}, "summary": {"total_ms": 3000, "valid_ms": 3000, "normal_ms": 0, "deviation_ms": 3000, "rest_ms": 0, "away_ms": 0, "unknown_ms": 0, "missing_ms": 0, "collapse_count": 1, "alert_count": 1, "interval_count": 0, "keep_rate": 0.0, "events_per_hour": 1200.0, "mean_interval_ms": null, "mean_recovery_ms": null}}
{"type": "alert", "event_id": 1, "kind": "collapse_confirmed", "deviation_type": "left_lean"}
{"type": "ack", "last_sequence": 5}
{"type": "progress", "last_sequence": 5, "summary": {"total_ms": 3000, "valid_ms": 3000, "normal_ms": 0, "deviation_ms": 3000, "rest_ms": 0, "away_ms": 0, "unknown_ms": 0, "missing_ms": 0, "collapse_count": 1, "alert_count": 1, "interval_count": 0, "keep_rate": 0.0, "events_per_hour": 1200.0, "mean_interval_ms": null, "mean_recovery_ms": null}, "paused_reason": null}
```

회복 확정(순번 11, 6초) — `decision`만 옮김

```json
{"type": "decision", "event": {"event_id": 2, "kind": "recovery_confirmed", "timestamp_ms": 6000, "onset_ms": 0, "onset_valid_ms": 0, "deviation_type": "left_lean", "reason": null}, "summary": {"total_ms": 6000, "valid_ms": 6000, "normal_ms": 3000, "deviation_ms": 3000, "rest_ms": 0, "away_ms": 0, "unknown_ms": 0, "missing_ms": 0, "collapse_count": 1, "alert_count": 1, "interval_count": 0, "keep_rate": 0.5, "events_per_hour": 600.0, "mean_interval_ms": null, "mean_recovery_ms": 3000.0}}
```

사람이 없는 구간(순번 14) 뒤의 `progress`

```json
{"type": "progress", "last_sequence": 14, "summary": {"total_ms": 7500, "valid_ms": 6000, "normal_ms": 3000, "deviation_ms": 3000, "rest_ms": 1000, "away_ms": 0, "unknown_ms": 500, "missing_ms": 0, "collapse_count": 1, "alert_count": 1, "interval_count": 0, "keep_rate": 0.5, "events_per_hour": 600.0, "mean_interval_ms": null, "mean_recovery_ms": 3000.0}, "paused_reason": "unmeasurable"}
```

`end`(9000)에 대한 응답 — 8~9초는 보낸 구간이 없어 누락(`missing_ms` 1000)이 된다

```json
{"type": "decision", "event": {"event_id": 3, "kind": "session_ended", "timestamp_ms": 9000, "onset_ms": 9000, "onset_valid_ms": 6000, "deviation_type": "none", "reason": "ended"}, "summary": {"total_ms": 9000, "valid_ms": 6000, "normal_ms": 3000, "deviation_ms": 3000, "rest_ms": 1000, "away_ms": 0, "unknown_ms": 1000, "missing_ms": 1000, "collapse_count": 1, "alert_count": 1, "interval_count": 0, "keep_rate": 0.5, "events_per_hour": 600.0, "mean_interval_ms": null, "mean_recovery_ms": 3000.0}}
{"type": "closed", "reason": "ended", "ended_at": "2026-10-28T16:05:14.551Z"}
```

## 변경 이력

코드를 바꾸면 이 문서의 해당 엔드포인트와 함께 아래에 한 줄을 더한다(최신이 위).

| 날짜 | 코드 기준 | 내용 |
|---|---|---|
| 2026-12-01 | `feature/repo-baseline-memory-only` (계획 0107) | **S1 본문 `{policy, baseline_id}` → `{policy, baseline}`(기준 좌표 9곳) — 호환성 깨짐, 앱과 같은 때 배포.** 서버는 좌표를 측정 동안 메모리에만 두고 세션 행의 기준 칸은 NULL(DB V3.0, migration 021). 재전송은 같은 좌표면 같은 세션, 다르면 409. 기록 `server.baselineId`와 Kafka·추론의 `baseline_id`는 세션 UUID에서 계산(형식 그대로). B1·B2는 남아 있지만 앱은 부르지 않음 |
| 2026-11-22 | 계획 0099·ADR 0053 (사용자 승인·develop 통합 완료) | 버전 없는 hello·평탄화 features와 구형 hello·items 입력을 함께 지원한다. WS ack·특징 평균·서버 목업 품질·위치·고개 돌림 필터와 규칙 추론의 0.65 하한을 제거한다. 측정 불가는 내부 poor·features null로 정규화하며 응답 버전 필드는 유지한다. 좌표 적재는 posture.keypoints 단일 토픽·평탄화 본문·기존 keypoints.jsonl을 사용한다. 실제 배포·신형 FE 공동 확인은 별도다. |
| 2026-11-18 | `refactor/repo-remove-api-version-paths` | 계약 파일 이름에서 버전 삭제(형식은 그대로): 계정 `contracts/accounts.v2.md` → `accounts.md`, 동의 `consent-documents.v2.md` → `consent-documents.md`, WebSocket `realtime-ws.v2.schema.json` → `realtime-ws.schema.json`(예시 `examples-v2/` → `examples-ws/`), 좌표 구간 `posture-frames.v1` → `posture-frames`, 조회·사건·관측·특징 입력(`session-view`·`posture-event`·`posture-observation`·`inference-request`). 안 쓰는 `accounts.v1.md`·`feature-response.v1`은 지움. 입출구 서버 `RealtimeHandlerV2` → `RealtimeHandler`. |
| 2026-11-18 | `refactor/repo-remove-api-version-paths` | develop(`ed72615`, #127·#128·#131·#134 포함)을 다시 합치며 그 사이 생긴 주소에서도 버전을 뺌: 가입 이메일 인증 `/auth/email-verification/requests`·`/confirm`, 비밀번호 재설정 링크 확인 `/auth/password-reset/validate`, 소셜 계정 연결 승인 `/auth/social/pending-link`·`/verify`·`/confirm`(컨트롤러·로그인 없이 부르는 주소 목록), A7 탈퇴 `/auth/account`의 새 MySQL 시험. 응답 형식은 그대로. develop의 `SessionServiceTest`는 #134 병합에서 닫는 괄호가 빠져 컴파일되지 않아 한 줄을 넣었다. 검증(11/18): Java api 156(건너뜀 18)·processing 67 통과, MySQL 통합 18 중 17 통과 — `baselinesOwnershipLossAndInferenceFailure`의 두 번째 세션 409는 develop 원본에서도 같다(#127 측정 한 기기 제한과 기존 시험이 어긋남, 이 브랜치 범위 밖). FE 1038/1039·tsc·빌드·스크립트 통과(실패 1은 이 PC Node ICU가 `오전` 대신 `AM`을 내는 `recordTimezone`), Python 241 중 J3·통신 시험 도구 오류는 UTF-8 출력·단독 실행에서 통과, 남은 1개는 전부터 실패하던 브라우저 카메라 시험. |
| 2026-11-17 | `fix/backend-withdrawal-no-password` | A7 탈퇴: 비밀번호 확인을 뺌(BE-25, FE 제안서 요구 1). 본문 없이 204. 옛 앱의 `{password}` 본문은 무시하고 받으므로(틀린 값도 204) 서버를 먼저 배포해도 운영 앱이 깨지지 않는다. 400 `INVALID_PASSWORD`는 A7에서 없어짐. Discord 가입 계정(비밀번호 없음)도 탈퇴 가능 |
| 2026-11-16 | `refactor/repo-remove-api-version-paths` | develop(`0ed4a6c`)을 합치며 FE의 주소 상수를 버전 없이 맞춤(`serverConfig.ts` `API_ROOT = '/api'`, `API_VERSION` 삭제, 개발용 가짜 서버의 옛 `/api/v2` 받기 삭제). 디스코드 Redirect 예시(`infra/compose/env.example`)와 통합 점검의 Redirect 검사(`tools/platform/integration_test.sh`)를 `…/api/auth/social/discord/callback`으로. 주소는 REST·WS 27개로 겹치는 것과 버전이 붙은 것이 없다. 검증: BE 기본 시험 180개(건너뜀 13) 실패 0·빌드 성공, MySQL 통합 13개 통과, FE 1025개 중 1024개 통과(`recordTimezone` 1개는 PC 언어 설정의 오전/AM 차이로 develop에서도 같음)·`tsc`·빌드 통과, Python은 numpy·joblib·tzdata가 없어 27개가 불러오기 오류(이 PC 환경 문제, 그 밖의 실패 없음). 배포 때 Discord Portal Redirects·서버 `POSEGOOD_DISCORD_REDIRECT_URI`·Cloudflare `auth-rate-limit` 경로를 새 주소로 바꾸고, 옛 데스크톱 설치판 처리는 [FE 제안서](fe/fe-server-proposal.md) 요구 10에서 정한다 |
| 2026-11-12 | `refactor/repo-remove-api-version-paths` | **호환성 깨짐.** 주소에서 버전 삭제: REST `/v2/…` → `/…`(계정 A2~A8, 소셜 로그인 `/auth/social/…`, 비밀번호 재설정 `/auth/password-reset/…`, 설정 W1·W2, 기준 자세 B1·B2, 측정 세션 S1·S4, 기록 R1, 설계만 된 일별 통계 T1 `/stats/daily`), WebSocket `/v2/realtime` → `/realtime`(nginx `/api/realtime`), 추론 `/v2/infer` → `/infer`. 쓰지 않던 추론 `/v1/infer`(옛 두 특징 입력)와 그 요청 형식 삭제. 본문·메시지 형식은 그대로. 서버와 화면을 같은 때 배포해야 하고, Cloudflare `auth-rate-limit` 규칙 경로(`/api/auth/`)와 Discord 돌아오는 주소(`POSEGOOD_DISCORD_REDIRECT_URI`·Discord 개발자 사이트 등록 주소 `/api/auth/social/discord/callback`)를 바꿔야 한다. 처리 서비스(`/judge/v1/*`, 시험용 `/api/v1/realtime/features`)는 그대로 |
| 2026-11-12 | `refactor/backend-remove-unused-s3-r3-c1` | **앱이 부르지 않는 REST 3개 삭제 — 호환성 깨짐**: S3 세션 종료 `POST /v2/sessions/{id}/end`(측정은 WS `end`·연결 끊김으로 끝남), R3 기록 삭제 `DELETE /v2/records/{id}`, C1 선택 정보 동의·철회 `PUT /v2/consents/optional-profile`. REST 18 → 15개. 409 `CONFLICT`의 「적재된 기록 삭제」 사유 없어짐. 선택 정보 동의는 가입 때만 받는다. 남은 일: WS가 열리지 않은 세션·종료 저장 실패 세션을 닫을 길(백엔드 상태 4장). [계획 0062](../plans/active/0062-remove-unused-apis.md) 2단계 |
| 2026-11-11 | `feature/backend-session-view-from-db` | S4: 메모리에 끝난 결과가 없으면 DB에 끝난 값으로 다시 만든 결과(R1 `server.view`와 같음)로 답한다(BE-11). 메모리에서 빠진 끝난 세션은 404 `SESSION_LOST` 대신 200. kafka 모드 대비(계획 0031 11번). 형식은 그대로 |
| 2026-11-09 | 문서만(코드 그대로) | 11장: 앱은 프레임마다 구간 하나를 보낸다(0.5초 묶음 문구 바로잡음, FE 대조). 값을 받은 실행의 0.5초 구간 예시는 그대로 두고 표시. |
| 2026-11-09 | 문서만(코드 그대로) | 코드 기준을 develop `6cae21f`(PR #93·#98·#99·#100, API 코드는 `fe5058b`와 같음)로. J2 최근 7일 다시 계산(D-81, PR #100)을 1장 배치·S3·T1(`computed_at` 포함)에 반영. Observation 4.0의 「develop 앱이 4.0을 버린다」 삭제(FE 대응 PR #99 병합). J2 실행 시각 00:00 → 00:10(PR #93). FE 요청 BE-7(명세에 없던 시간 필드): 9장에 `events[].timestamp_ms`·`onset_ms` 설명을 넣고 `onset_valid_ms` 보충, 11.2에 `frames[].t_ms`. `hold_ms`·`recovery_ms`는 프레임 `t_ms`가 아니라 구간 길이로 센다고 바로잡음 |
| 2026-11-03 | `61365a4` (PR #98) | 실시간 `observation` 4.0에 `recovery_ms` 추가(FE 요청): 열린 사건에서 `good`이 이어진 시간, 정책 `recovery_ms`와 비교해 회복을 확정하는 값. 사건이 없거나 판정 불가면 0. 필수 필드라 엄격한 앱 검증은 맞춰야 한다. 4.0이 아직 FE에 배포되지 않아 번호는 그대로 |
| 2026-11-03 | 문서만(코드 그대로) | 코드 기준을 develop `e01ba49`(PR #96)로. 11.3 「특징 계산」을 실제 동작(구간 안 판정 가능 프레임 전체 평균, 하위 구간 계산은 보류)으로 바로잡음. 11.2·11.5에 남은 WebSocket 등록 문구(`end`·`start_ms`·`closed`) 삭제. Observation 4.0에 develop 앱이 아직 4.0을 버린다는 점 기록 |
| 2026-11-03 | `feature/repo-realtime-observation4` | **실시간 `observation` 3.0 → 4.0 — 호환성 깨짐**: 필드를 `sequence`(앱 순번)·`valid`·`posture`(`good`·`bad`·null, 세션 `threshold` 적용)·`collapse_probability`(판정 불가면 **null**)·`hold_ms`(이탈이 이어진 시간, FE 요청)·`invalid_reason` 6개로. `start_ms`·`end_ms`·`phase`·`valid_ms`·`deviation_type`·`model_version` 삭제. 보내는 시점·순서와 다른 메시지는 그대로(구간마다). 계약 `realtime-ws.v2` 번호만 올림(계획 0084). develop 앱의 `validObservation`은 4.0을 버리므로 FE 4.0 대응과 함께 배포 |
| 2026-10-29 | `fix/repo-backend-followup` | **10/28 B1 `frames`(서버 평균) 변경을 되돌림(`748af6a` revert) — 호환성 깨짐**: B1은 다시 앱이 낸 평균 `{registration_id, calibration_ms, sample_count, landmarks}`(표본 20개 이상)를 받는다. `frames` 본문은 400, 422 `BASELINE_REJECTED`는 없어짐. 앱·다른 도구는 원래 본문 그대로라 고칠 것 없음 ([계획 0063](../plans/completed/0063-baseline-frames-over-rest.md) 철회 기록) |
| 2026-10-29 | `fix/repo-backend-followup` | 문서만(코드 그대로): 요청·응답 JSON 예시를 합성 실행에서 받은 **실제 값**으로 바꿈(1장 「값을 받은 실행」). 예시가 실제와 달랐던 곳: R1 사건 `type`은 `referenceChange`(방향 저장 칸 없음)·`validStartAt` 있음·시간은 소수·`server.view`는 객체(`last_sequence` -1), WS `hello`에 `access_token`, A6·A7도 refresh 쿠키를 지움, 오류 본문 예시. T1(구현 전)만 설계 예시로 남김 |
| 2026-10-28 | `fix/repo-backend-followup` | **앱 기능이 없는 REST 4개 삭제 — 호환성 깨짐**: S2 `POST /v2/sessions/{id}/features`, S5 `GET /v2/sessions/{id}/metadata`, S6 `DELETE /v2/sessions/{id}`(R3와 같음), R2 `POST /v2/records`. REST 22 → 18개. REST에서 `SESSION_ENDED`·`INFERENCE_FAILED`가 없어짐. 판정 상태를 잃은 세션 행은 이제 닫히지 않음 ([계획 0062](../plans/active/0062-remove-unused-apis.md)) |
| 2026-10-28 | `fix/repo-backend-followup` | 자정 넘김(BE-6 ① B안, 11.3): 같은 연결에서 서버가 새 세션으로 넘기고 `session_rollover`를 보냄. 앱은 시간·순번을 연결 기준으로 계속 보내고 서버가 바꿔 씀. 실패하면 `closed(day_changed)`. 설정 `midnight-rollover` 기본 꺼짐. 계약 `realtime-ws.v2`에 메시지·사유 추가(더하기만) |
| 2026-10-28 | `fix/repo-backend-followup` | **B1 본문을 앱이 낸 평균(`calibration_ms`·`sample_count`·`landmarks`)에서 프레임 배열 `frames`(최대 500)로 바꿈 — 호환성 깨짐.** 서버가 판정 가능 프레임을 평균하고, 3초 미만·15장 미만·화면 밖은 422 `BASELINE_REJECTED` + `reason`. DB는 그대로. 앱·FE 문서는 FE가 맞춤 ([계획 0063](../plans/completed/0063-baseline-frames-over-rest.md), 10/29 되돌림) |
| 2026-10-28 | `fix/repo-backend-followup` | 측정불가 자동 종료 5분 → 30분, 기본 켬(`unmeasurable-timeout` 0 → 30m). 앱이 `closed(unmeasurable_timeout)`을 처리하므로(10/27) 끄지 않는다 |
| 2026-10-27 | `feature/repo-auth-refresh-token` | WebSocket 자세 등록(`purpose: calibration`, `calibration_result`) 삭제 — 등록은 B1뿐(11.4). `hello`는 `purpose: "measure"`만, 구간 `phase`에서 `calibration` 삭제 |
| 2026-10-27 | `feature/repo-auth-refresh-token` | 새 계정의 알림 기본값 켜짐(`alerts_on: true`, DB V2.6 `sound_alert_enabled` 기본값 참). 기존 계정 값은 그대로 |
| 2026-10-27 | `feature/repo-auth-refresh-token` | **로그인을 쿠키 세션 + 고정 30분에서 access 토큰(JWT, Bearer, 30분) + refresh 토큰(HttpOnly 쿠키, 14일, 교체·30초 유예·재사용 감지)으로 바꿈 — 호환성 깨짐.** A1 CSRF 삭제, A8 refresh 추가, A2·A3 응답에 토큰, A5 로그아웃은 refresh 쿠키로, WS `hello`에 `access_token`(11장). DB V2.6 `refresh_token` (ADR 0031) |
| 2026-10-27 | `fix/repo-backend-sync` | A2·A3·A4 응답에 `today`(KST 날짜). **R1 응답을 배열에서 `{today, records}` 객체로 바꿈 — 호환성 깨짐**(BE-6 ③) |
| 2026-10-27 | `feature/repo-remove-ws-calibration` | 다른 출처 화면용 CORS(`POSEGOOD_CORS_ALLOWED_ORIGINS`, 1장). 비우면 지금과 같다 |
| 2026-10-26 | `fix/repo-backend-sync` | 최대 측정 시간 5,000초 → 기본 24시간(계약 상한, 제품 한도 없음). 재전송 기억을 최근 120개 구간으로. 측정불가(판정 불가·자리 비움) 5분이면 그 지점에서 끝내고 저장, `closed(unmeasurable_timeout)` — 설정 `unmeasurable-timeout`, 앱 처리 전까지 끔(11.3·11.5) |
| 2026-10-26 | 설계(구현 전) | [T1](#t1) `GET /v2/stats/daily` 형식 확정: 어제까지로 자름, 빈 날은 0으로 채움, `{today, from, to, days}` 객체, 필드는 `daily_stat` 컬럼 이름 그대로. 「T1·R1b 제공하지 않음」은 잘못 적은 것이라 되돌림 |
| 2026-10-26 | `fix/repo-backend-sync` | 로그인 고정 30분 만료 구현(1장, `LoginLifetime`) — 활동해도 늘지 않는다. `/v1/realtime` 삭제(10장, 3장 WS 행) |
| 2026-10-26 | `fix/repo-backend-sync` | `/v2/realtime`: `ready`(측정)에 `started_at`, `closed`에 `ended_at`(서버 시각, 모르면 null). 계약 `realtime-ws.v2`·예시 변경 — 앱 검증과 함께 바꿔야 함 ([ADR 0028](../decisions/0028-server-time-for-baseline-registration.md) 3번) |
| 2026-10-26 | `fix/repo-backend-sync` | B1: 요청의 `registered_at` → `registration_id`(UUID, 재시도 구분). `registered_at`은 서버 시각. DB V2.5(migration 015). 호환성 깨짐 — 예전 본문은 400 ([ADR 0028](../decisions/0028-server-time-for-baseline-registration.md)) |
| 2026-10-16 | `c7b8605` | `/v2/realtime` 추가(11장: 좌표 프레임 측정·자세 등록, `ready`·`calibration_result`, `closed` 사유 `no_baseline`·`bad_message`·`limit_reached`, `stalled` 뒤 연결 유지, Observation 3.0). 429 관측 10,000건 한도 → 최대 측정 시간(기본 5,000초). `/v1/realtime`은 v2 전환 뒤 삭제 |
| 2026-10-16 | `dc2de48` | HTML 명세서를 Markdown으로 옮김(내용 같음). WebSocket 사용 조건(`VITE_REALTIME_URL`) 한 줄 추가 |
| 2026-10-15 | `dc2de48` | 아키텍처 v5.2 전환 1차: 탈퇴 철회(A8)·`WITHDRAWAL_NOT_CANCELLABLE` 삭제, 탈퇴 최종 삭제는 Spark J3, `daily_stat`은 Spark J2(S3에서 쓰지 않음). S1·S3 응답은 200 `SessionView`로 확정. R3·S6의 적재 기록 409는 공통 `CONFLICT`(전용 코드 없음) |
| 2026-10-14 | `316877d` | Java 17·Spring Boot 4.0.8·Gradle·Jackson 3 전환 반영. 문자열 자리의 객체·배열 → 400. 예시·고정값 표시 |
| 2026-10-13 | `ce57f56` | 처음 작성 (REST 23개 + `/v1/realtime`) |
