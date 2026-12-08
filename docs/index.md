# 문서 지도

최신 프론트 통합 상태·실제 서버 접속·부서별 후속 작업: [2026-10-29 JWT 인계서](design/frontend-jwt-handoff-2026-10-29.md).

## 현재 상태와 작업

- [계정 메일 디자인과 공용 이메일 인증](plans/completed/0105-account-mail-presentation.md): 가입과 비밀번호 재설정의 5분 인증 코드, HTML 메일, 비밀번호 표시, Windows 패키징.

- [개발자 전용 자세 수집 메뉴·오류 테마 일치](plans/completed/0087-collection-sidebar-and-fallback-theme.md): 왼쪽 자세 수집 → 실제 /dev 진입, CSV 도구 명칭 구분, 앱 로컬 연결 실패 테마 복원 검증.

- [개발자 도구를 설정식 목록으로 정리](plans/completed/0102-developer-tools-settings-list.md): 탭·2열 카드 대신 주제별 카드 7개·한 줄 도구 18개, 계정 메일 흐름은 「계정」으로, 「실제」 표시.
- [개발자 도구 탭·수집 진입·앱 관측 화면 크기 보정](plans/completed/0086-developer-tool-tabs-and-desktop-observation.md): 오류 다섯 상황 재현, /dev 연결, 앱 기본·최소 창 검수와 재패키징 기록.

[/dev 관측 내보내기](../contracts/observation-export.v1.md) · [선택형 스트레칭 사이클](decisions/0044-optional-stretch-cycles.md) · [기준·이탈 판정 먼저](decisions/0045-base-deviation-first.md) · [동작 뒤 기준 측정·랜덤 측정 시간](decisions/0046-base-hold-and-random-hold-length.md) · [ML 연구 계획](ml/rebuild-plan.md) · [jisung 연구 기록](ml/jisung/README.md)


- [이메일 인증·비밀번호 찾기 쉽게 읽는 인수인계](design/email-account-handoff.md)(2026-11-16, [계획 0089](plans/completed/0089-email-recovery-social-link.md)): 가입 코드 인증·찾기/재설정·Discord 충돌 연결 승인 FE/BE 구현, 기본 꺼짐. SMTP·Discord 운영 설정과 실제 발송 검증은 후속이다.
- [Discord 로그인·비밀번호 재설정 인계](design/social-login-password-reset-handoff.md)(2026-11-11, [계획 0088](plans/active/0088-discord-login-and-password-reset.md)): BE·FE 구현(기본 꺼짐), DB 표 제안 V2.7과 DevOps 환경변수. 쉬운 설명: [소셜 로그인 쉽게 이해하기](design/social-login-eli5.md).
- [같은 이메일 계정 연결과 가입 이메일 인증](plans/active/0096-account-email-link-and-verification.md)(계획 0096, 11/17, DB 반영·운영 적용 전, BE 1단계(비밀번호를 `local_credential`로)·2단계(가입 인증 대기를 DB로, 6자리 코드 유지 — 019 고침)는 PR #144, FE는 바꿀 것 없음): 같은 이메일의 Discord·이메일 계정은 기존 계정 확인과 승인 뒤 연결하고(#127), 가입 이메일 인증(6자리 코드)의 대기를 DB 표로 옮긴다. 운영 V2.7에서 migration 018·019(V2.8)로 `password_hash`를 `local_credential`로 옮기고 `email_verification_token`을 더한다.
- [비밀번호 찾기를 메일의 6자리 코드로만](plans/active/0101-password-reset-short-code.md)(계획 0101, 11/29 방향 확정, **11/30 링크 폐기**, DB #152·BE #154·#155 병합, FE `feature/fe-password-reset-code-only` PR): 메일에는 대문자+숫자 6자리(`0 O 1 I L` 제외)만, 링크 없음. 틀린 코드 5번(맞은 확인은 세지 않음), 5분, 재전송 60초, 429 `Retry-After`. 화면은 한 화면에서 이메일 → 코드 → 새 비밀번호로 열린다. 파트별 할 일은 계획의 「누가 무엇을」. FE는 BE 운영 배포 뒤 병합.
- [기준 자세를 DB 대신 측정 동안 API 메모리에](plans/active/0107-baseline-memory-only.md)(계획 0107, 12/01, DB V3.0 migration 021·API·처리 서비스 끝, 12/02 V3.1 migration 022로 기준 자세 테이블 삭제 PR 전, FE 후속·운영 배포 전): 앱은 측정마다 기준을 찍어 S1에 좌표를 싣고(PR #163 후속), 세션 행은 기준 자세를 가리키지 않는다. `baseline_id`는 세션 UUID에서 계산해 Kafka 계약은 그대로. 021(FK-27 삭제·NULL 허용) → API·FE 같은 때 배포 → 022(칼럼 삭제).
- [판정 전 점수 평활](plans/active/0109-judge-score-smoothing.md)(계획 0109, 12/08, **BE 구현·기본 0.5초 임시값으로 켬**, 정식 τ는 평가 뒤): RF 점수가 0.7 근처에서 흔들려 3초 확정이 끊기는 문제. 판정기(처리 서비스·API)가 시간 기반 지수 평활 점수로 판정하고 앱 `observation`에도 그 값을 보낸다(목적 「판정까지」 확정). 추론·Kafka·DB는 그대로. τ는 0.5초 임시값으로 켜 두었고, ML 재생 평가 뒤 ADR 0056에서 정식 값으로 바꾼다.
- [알림 소리 크기를 계정에 저장](plans/active/0110-alert-sound-volume.md)(계획 0110, 12/08, **계획 단계·12/10 발표 뒤 시작**): FE 요구 16. `user_account.alert_sound_volume`(0~100, 기본 60, DB V3.2·migration 023)을 W1·W2 `preferences`로 주고받는다. W1·W2는 한 배포, 023 → API → FE 순서. 세션·처리 서비스·Kafka는 그대로.
- [io-api 패키지 경계 정리](plans/completed/0108-api-package-boundaries.md)(계획 0108, 12/03, **12/07 PR #180 병합·완료**): DevOps 공지(모놀리스 구축 정리) 요청. `workspace`가 계정 저장소·세션 테이블을 직접 쓰지 않게, `policy`에 공개 서비스를 두어 다른 패키지는 저장소 대신 그것을 쓰게. 동작·계약·DB 변경 없음.
- [Kafka·처리 서비스 이름에서 버전 빼기](plans/active/0097-kafka-processing-remove-versions.md)(계획 0097, 11/18, 코드·문서 끝, 서버 전환 전): 토픽 `posture.*.v1` → `posture.*`, 그룹 `judge-v1` → `judge` 등, 처리 서비스 `/api/realtime/features`·`/judge/*`, Kafka 계약 파일 이름. 운영 kafka 모드를 켜기 전에 서버를 함께 바꾼다([infra](../infra/README.md)).

- [기준 자세를 측정할 때마다 등록하고, 가입은 두 단계로](plans/active/0106-baseline-per-measurement.md)(계획 0106, 12/01, FE): 측정마다 그 자리에서 기준을 등록하고 바로 측정, 끝나면 앱이 그 기준을 버린다. 가입 3단계 자세 등록 삭제. 앱은 B1을 부르지 않고 S1 `baseline`에 9점을 싣는다([ADR 0055](decisions/0055-baseline-per-measurement.md)). 서버 쪽은 계획 0107(#165)이고 운영에는 함께 배포한다.
- [실시간 메시지 평탄화](plans/completed/0099-realtime-message-simplification.md)(계획 0099, 완료): FE가 버전 없는 hello와 평탄화 features를 송신하며 서버의 구형 입력 지원을 종료했다.
- [프레임 RF 서비스 추론](plans/completed/0104-frame-rf-service-inference.md)(계획 0104, 완료): RF 브랜치의 추론 설계와 검증 기록.
- [Kafka 실시간 측정에 프레임 RF 연결](plans/completed/0103-kafka-frame-rf-integration.md)(계획 0103, 완료): 공유 단일 프레임 계약, `local` 유지와 추론 앱·이미지 통합.

웹캠 단일 앱, MySQL 이메일·비밀번호 계정, DB V2.6 저장과 API 안의 판정 엔진([ADR 0020](decisions/0020-single-api-decision-engine.md)), Compose·배포 자동화 설정의 코드가 있다.
앱은 관절 좌표를 보내고 판정은 서버가 한다(아키텍처 v5.2, [ADR 0021](decisions/0021-app-sends-information-server-judges.md)). 앱(FE V3, 10/21)은 `/realtime`으로 측정한다([연동 명세](design/fe/api-ws-spec.md), ADR 0021 4절). 서버의 `/v1/realtime`은 develop에 합쳐진 뒤 BE가 정리한다.
현재 DB 스키마와 백엔드의 대응 여부는 [DB 안내](../database/README.md)를 확인한다.
프론트의 계정·세션 API v2 연결과 좌표 WebSocket v2 전환은 아직 구현 전이다. 로컬 `/dev`·`#forecast`의 LSTM 비교와 일반 서비스 연결을 구분한다.
실제 참여자에 대한 모델 정확도·연구 효과·운영 배포 완료는 이 상태 설명에 포함되지 않는다.

- 팀 서비스 요구사항: 기능·역할·수용 기준·협의 항목은 저장소 밖 팀 구글 시트(디스코드 공유)에서 관리한다. [문서 이동 안내](removed-docs.md#3-feklaod-tech-이-pr-작성자가-만든-문서-9개)는 이동 기록이며 요구사항 원문은 아니다. 실제 시트 주소는 저장소에 미기재다.
- [데스크톱 앱에서 재설정 링크 이어 받기](plans/completed/0100-desktop-app-mail-link.md)(0100, FE, 11/29, **11/30 하지 않음**): 메일 링크를 없애기로 해서(계획 0101) 앱으로 넘길 링크가 없다. `posegood://` 처리는 지웠다. 11/29 설치판 시험 기록만 남긴다.
- [kafka 모드에서 끝낸 측정이 「측정 중」으로 남는 문제](plans/active/0098-kafka-measurement-release.md)(0098, BE, 11/19, D-98): 같은 계정의 새 측정이 409로 막히던 것을 고침. 단위 시험 완료, 서버 kafka 모드 통신 시험 전.
- [실시간 판정 Kafka 전환](plans/active/0031-realtime-kafka-transition.md)(0031, 아키텍처 v5.2): API 안 판정을 Kafka 경로로 옮기는 단계·담당·차이 목록. 지운 계획 0022를 대신한다.
- [Spark 배치 J2 → J3 → J1](plans/active/0085-spark-batch-jobs.md)(0085, DevOps/BE, 11/01): 일별 통계 `daily_stat`(J2, 매일 00:10)·탈퇴 최종 삭제(J3, 04:00)·HDFS 적재(J1, 매시간). 실행·cron은 [bigdata/README.md](../bigdata/README.md).
- [FE 예외 처리 모음](design/fe/fe-exception-log.md)(FE, 11/13): 오류·예외 때 띄우는 화면과 문구를 사용자 입장으로 나눔(A 사용자가 해결, B 기다리거나 다시, C 알 수도 고칠 수도 없음, D 규칙 안내), 그 안을 그림 있는 오류 화면과 그림 없는 안내로.
- [백엔드 재작성](plans/active/0026-backend-v2-rebuild.md): DB V2.2·프론트 계약 기준 단일 API. [서비스 DB 전환(V1.1)](removed-docs.md)은 이 계획으로 대체됐다.
- [프론트–API v2 연결](plans/active/0027-frontend-backend-v2-connection.md): 되돌린 프론트를 계정·기준 자세·세션 v2와 DB V2.3에 다시 잇는 수정 목록. FE 설계(실시간 v2·WS 자세 등록)와 다른 곳은 [계획 0029](plans/completed/0029-merge-backend-data-platform.md) D1~D9.
- [백엔드 Java 17·Spring Boot 4·Gradle 전환](plans/active/0028-backend-java17-boot4-gradle.md)([ADR 0020](decisions/0020-single-api-decision-engine.md) 1절): 백엔드·개발 도구 변경과 Docker·CI 팀원 작업 요청.
- [데스크톱 화면 계획](plans/active/0020-desktop-app-redesign.md): [화면과 코드 위치·데스크톱 앱](design/fe/fe-server-proposal.md#21-fe-구조)(FE 제안서 2.1), [시각 규칙](../DESIGN.md).
- [현재 환경 인계와 과거 검증](development-handoff.md). main/develop 직접 push 금지.

## FE 현재 결정과 작업 (2026-10-21, 10/26 최신화, `feature/frontend-features-and-integrationV3`)

- **10/21 V3 서버 전용:** 앱은 항상 서버로 측정하고 판정하지 않는다(로컬 판정·이어하기·v1 서버 코드 삭제, develop에는 남아 있음). 자세 등록은 앱이 관절 9개 3초 평균을 내서 B1로(10/20 전체 회의). 측정은 S1 → `/realtime` 좌표 구간. 로그인·W1 연결은 BE. 다음 할 일은 [FE 제안서](design/fe/fe-server-proposal.md) 1장, 다른 파트에 요청은 0장.

- **결정(2026-10-27 정리, 14개):** 분야별로 묶었다. 합치거나 지운 ADR은 [지운 문서 기록](removed-docs.md) 7절.
  - FE·BE 경계: [ADR 0021 앱은 정보만 보내고 판정은 서버가 한다](decisions/0021-app-sends-information-server-judges.md)(측정·자세 등록 B1·판정 불가 신호 포함), [ADR 0055 기준 자세는 측정할 때마다 등록한다](decisions/0055-baseline-per-measurement.md), [ADR 0024 서버 연결이 끊기면 세션을 끝낸다](decisions/0024-session-ends-on-lost-connection.md), [ADR 0028 절대 시각은 서버가 정한다](decisions/0028-server-time-for-baseline-registration.md), [ADR 0029 측정은 KST 자정에 서버가 끊고, 날짜·시각은 서버 시각](decisions/0029-midnight-cut-and-server-time.md), [ADR 0048 카메라 영상은 항상 4:3](decisions/0048-camera-picture-is-four-by-three.md), [ADR 0050 같은 이메일의 Discord는 승인 뒤 연결, 메일 인증은 서버가 보냄](decisions/0050-account-email-and-discord-link.md), [ADR 0051 측정은 계정당 한 기기](decisions/0051-one-device-measures-per-account.md), [ADR 0031 access·refresh 토큰 로그인](decisions/0031-jwt-access-refresh-login.md)
  - FE: [ADR 0005 점수 방향과 화면 표시](decisions/0005-score-visuals.md), [ADR 0008 단일 앱](decisions/0008-single-app-entry.md), [ADR 0017 데스크톱 앱과 작은 카메라 창](decisions/0017-desktop-app-shell-and-redesign.md), [ADR 0027 오늘 기록](decisions/0027-today-records-from-collected-server-results.md)
  - 계약: [ADR 0049 주소·메시지·계약 파일 이름에 버전 번호를 붙이지 않는다](decisions/0049-no-version-in-names.md)(예외: 동의 문서·DB 스키마·모델·특징 버전, 저장된 파일 형식)
  - BE: [ADR 0020 판정은 API 하나 안에서(구조·시간 정책·특징·계정)](decisions/0020-single-api-decision-engine.md) / 서버 운영: [ADR 0015 Compose·배포](decisions/0015-compose-and-deployment.md)
  - ML: [ADR 0007 추적 모델과 수집](decisions/0007-lite-pose-tracker.md), [ADR 0047 이탈 확률을 서버가 좋음/나쁨으로](decisions/0047-posture-from-deviation-probability.md)(채택 10/30 BE, 10/31 ADR 0045 2클래스에 맞춤), [ADR 0054 프레임 RF 서비스 추론](decisions/0054-frame-rf-service-inference.md) / 공통: [ADR 0001 하네스](decisions/0001-repository-harness.md), [ADR 0009 검증 진입점](decisions/0009-cross-platform-dev-entry.md)
- **기능 명세:** [FE 기능 명세](design/fe/fe-feature-spec.md) — 앱 기능, 시작·종료 상태, 구현 상태.
- **연동 명세:** [앱 ↔ 입출구 서버 연동 명세](design/fe/api-ws-spec.md) — 필드·본문은 [BE API 명세](design/api-spec.md), 이 문서는 앱이 언제 부르고 어떻게 움직이는지(10/22 정리). 로그인·설정·기록·측정 시작(S1, 기준 자세 9점 포함)은 REST, 실시간 판정은 WebSocket `/realtime`.
- **계약:** [WebSocket](../contracts/realtime/realtime-ws.schema.json)·[합성 예시](../contracts/realtime/examples-ws/), [좌표 구간](../contracts/realtime/frames/posture-frame.schema.json).
- **FE 제안서:** [서버 판정 이전과 연동](design/fe/fe-server-proposal.md) — 0장 다른 파트에 요청(12/02 기준 남은 요구 11·13, 12/08 요구 16, 닫은 요구 목록), 1장 FE 할 일과 지금 하지 않는 것, 2장 지금 FE·서버·DB·배포 구조, 3장 FE가 정한 앱 동작, 4장 판정 규칙과 시험 데이터.
- **배포:** [도메인 + Vercel + Cloudflare 터널](design/fe/fe-server-proposal.md)(FE 제안서 2.4, 10/29 공개 연결 끝남, 남은 일은 0·1장) — 화면은 Vercel(`app.`), 서버는 DevOps의 이름 있는 터널(`api.`). 운영 화면은 포크 develop을 Vercel이 배포한다(FE 제안서 2.4). BE와 다른 곳은 [FE 제안서](design/fe/fe-server-proposal.md) 0장.
- **동의:** [FE 기능 명세 회원가입](design/fe/fe-feature-spec.md#회원가입) — 회원가입 2단계(약관 동의 C1~C6 → 계정 정보, 12/01 자세 등록 단계 삭제 — ADR 0055), 보유 기간 탈퇴 후 30일.
- **10/12~14 결정 요약(통계 표시 10/22 보완):** 가입·프로필 입력은 서버와 같게 이름 1~30자(FE·BE·DB 모두), 나이 14~120, 비밀번호 72바이트는 앱이 검사하고 12자 검사는 서버를 붙일 때 켠다(10/14). 판정 불가는 측정이 안 되는 모든 경우를 넓게 하나로(앱이 `valid:false`, DB `UNMEASURABLE`). 세션 판정·사건·요약과 어제까지의 일별 통계는 서버가 계산한다. 방금 끝난 세션은 결과 화면에 따로 표시하고, 오늘 목록·합산·달력·그래프는 로컬에 수집한 서버 결과로 표시한다. 기간 화면은 서버의 과거 통계와 로컬 오늘 값을 함께 사용한다. **11/13 바뀜:** 기록은 오늘 것까지 R1 하나로 보고 이 기기에 모으지 않으며, 판정 불가 프레임은 `valid:false` 없이 `p: null`만 보낸다([연동 명세 4.5](design/fe/api-ws-spec.md#45-기록통계-r1r1bt1), ADR 0027). 카메라는 640×480 고정(팀 결정). 5분 미만 세션도 저장하고 "붕괴까지 걸린 시간" 통계에서만 뺀다(DB V2.3, 10/14 정정). 기록·달력 화면은 lellon0403 담당(10/14 개편). 계정 서버 연결(F12)은 BE 담당(10/14).
- **10/16 탈퇴:** 탈퇴는 되돌릴 수 없다(BE 10/15, 철회 A8 없어짐). 탈퇴한 계정으로 로그인하면(403 `ACCOUNT_CLOSED`) 앱은 탈퇴 안내를 보인다([연동 명세](design/fe/api-ws-spec.md) 2장). 문의처 안내는 [FE 제안서](design/fe/fe-server-proposal.md) 할 일 1.
- **10/15 정리:** BE와 이름이 다르면 BE에 맞춘다(적재된 기록 삭제 거부는 409 `CONFLICT`). 배치 번호는 아키텍처 v5.2(J1 적재, J2 집계 00:00, J3 탈퇴 삭제 04:00). DB 저장 이름·단위는 [연동 명세](design/fe/api-ws-spec.md) 1장, DB 제외 사유는 5.2. 실시간은 `/realtime`으로 확정(BE 답). BE 브랜치의 v1은 서버를 먼저 돌려 보려고 섞인 임시 상태다.
- **실행 계획:** [앱 판정 제거와 서버 결과 전용 화면](plans/active/0023-frontend-server-only.md)(0023).
- **BE 브랜치와 합치기:** [계획 0029](plans/completed/0029-merge-backend-data-platform.md). 10/15 PR #48, 10/21 PR #60으로 FE를 develop에 넣었다. 10/21 FE V3가 BE 브랜치를 받았고, 10/27 BE 브랜치(PR #65)와 V3(PR #69)가 develop에 들어가 끝났다.
- **작은 카메라 창·서버 로그인만:** [계획 0054](plans/active/0054-pip-fix-and-server-only-login.md)(10/22): 자동 PiP가 안 열리는 문제를 먼저 고치고, 그다음 시험 전용 로컬 로그인을 지워 서버 로그인만 남긴다. 10/26: 카메라만으로는 Chrome이 자동 PiP를 열지 않아 웹 작은 창을 지우고 숨은 탭 측정을 고쳤다(ADR 0028). 로그인 정리는 남음.
- **측정 중 WS 줄이기·결과는 API로:** [계획 0059](plans/completed/0059-slim-realtime-results-over-api.md)(10/27 제안, 두 단계, 팀장·BE와 정하기 전. 정한 것: 측정 시계는 앱이 전체 시간으로, 측정 중 `keep_rate` 남김, S1 `policy` 빼기 BE-11): 측정 중에는 점수·판정 불가·`alerting`·`keep_rate`·알림만, 나머지는 끝난 뒤 S4로. 측정 시간은 앱이 더함
- **빠른 점수 전송·지속 이탈 판정:** [계획 0084](plans/active/0084-server-3s-frame-batch-inference.md)(11/02 방향 변경, 구현 전): 추론 결과에서 점수는 빠르게 FE에 전달하고, 판정 서버는 촬영 시각 `t_ms`로 이탈 지속을 별도 판정한다. 기존 구현은 결과를 약 3초 모아 처리한다. 새 메시지 계약·FE 연동과 검증은 남았다.
- **데스크톱 작은 카메라 창:** [계획 0057](plans/active/0057-native-camera-window-and-design-review.md)(lellon0403, develop PR #64, 10/26): 주소 없는 Electron 창, 접기·앱으로 돌아가기. V3의 [계획 0055](plans/active/0055-desktop-camera-window.md)는 10/27 이것으로 바꿈
- **카메라 여러 대:** [내장 + USB 카메라](plans/active/0053-multiple-cameras.md)(0053, 10/16: 측정하기에서 메인 카메라 선택, 기준 자세는 카메라와 상관없이 하나, 쓰던 카메라가 빠지면 측정 종료·저장. 12/01부터 기준 자세는 측정마다 등록해 S1에 싣고(ADR 0055), 앱이 닫힌 측정은 서버가 저장한다. 남은 것: 외장 자동 우선, 꽂으면 알림, 640×480 아니면 시작 안 함).
- **기본 검사:** [품질 기준](quality.md), [과거 실패 분석](plans/active/0030-make-check-failures.md)의 smoke 복구 과제는 삭제 결정으로 대체했다. 빌드는 BE 설정(Gradle Wrapper)을 따른다.
- **명령과 검사:** [개발 흐름](development.md)·[품질 기준](quality.md)·[frontend README](../frontend/README.md)(FE 작업 명령과 검사 문서는 10/30 지움, [지운 문서 기록](removed-docs.md)), 설치할 프로그램 [requirements-front.txt](../requirements-front.txt).
- **수집:** 자세 데이터 수집 CSV는 [v3](research/guided-collection-v2.md). 측정 결과 내보내기([session-export](research/session-export.md))는 10/21 앱에서 지웠다(예전 파일을 읽을 때만).
- **용어:** 「라벨」은 서버·ML이 만드는 판정·학습 정답만 뜻한다. 앱은 라벨을 만들지 않는다.
- **지운 문서:** 끝났거나 다른 문서와 겹친 문서는 지우고 [지운 문서 기록](removed-docs.md)에 이유·간 곳·되살리는 법을 남겼다. 지운 문서를 가리키던 링크는 그 기록으로 바꿨다.

## 질문별 진입점

- [포레스트 테마·KST 날짜별 기록 적용](plans/active/0058-forest-theme-and-kst-day-records.md), [날짜별 보관 결정](decisions/0027-today-records-from-collected-server-results.md): 최종 밝은 정보 영역·고유 자산·자정 관측 분리와 검증.

- [색상·레이아웃 재디자인 판단(2026-10-26)](audits/2026-10-26-visual-design-review.md): 실제 주요 화면 관찰, 브랜드 유지 범위, 배치·상태색 개선안.

- [앱·웹 PiP와 사용자 흐름 검토(2026-10-26)](audits/2026-10-26-pip-design-review.md): Chrome 출처 표시 제약, 현행 작은 창 문제, 정상 경로 조작 수와 재디자인 우선순위.

| 질문 | 기준 문서 |
| --- | --- |
| 무엇을 만드는가? | [제품 범위](product-spec.md), [원래 자료와 출처](references/README.md) |
| 어디에 구현하는가? | [아키텍처](architecture.md), [코드 지도](code-structure.md) |
| 어떻게 작업·실행하는가? | [AGENTS](../AGENTS.md), [개발 흐름](development.md), [프론트](../frontend/README.md), [백엔드](../backend/README.md) |
| 브랜치·커밋 이름은? | [Git 명명 규칙](../CONTRIBUTING.md) |
| 무엇을 검증하는가? | [품질 기준](quality.md) |
| 데이터와 API의 경계는? | [계약](../contracts/README.md), [DB](../database/README.md), [아키텍처 v5.6 스택별 역할](design/architecture_v5.6_stack_roles.md), [Kafka 명세](design/kafka-spec.md)(처리 서비스 층 토픽·메시지·DLQ), [처리 서비스 HTTP API](design/processing-api-spec.md)(운영·확인용) |
| 어떻게 배포·복원하는가? | [infra](../infra/README.md), 빅데이터 플랫폼(서버 PC)은 같은 문서의 "빅데이터 플랫폼" 절과 [아키텍처 v5.6 스택별 역할](design/architecture_v5.6_stack_roles.md) |
| 연구 분할·학습은? | [프로토콜](research/protocol.md), [자료 준비](research/dataset-preparation.md), [개인 실험](research/personal-pilot-training.md), [프레임별 RF 파일럿](../model/analysis/frame_pilot/README.md), [웹캠 모델·규칙 비교](../model/analysis/live_comparison/README.md) |
| 수집은? | [Lite 수집 v2](research/guided-collection-v2.md), [파일럿 CSV](research/pilot-csv.md), [수집 결정](decisions/0007-lite-pose-tracker.md) |
| 시간·특징 정책은? | [ADR 0020](decisions/0020-single-api-decision-engine.md) 2절 시간 정책·3절 특징과 점수 |
| 왜 이렇게 결정했는가? | [결정 이력](decisions/), [지운 문서 기록](removed-docs.md) |
| 현재·다음 작업은? | [활성 계획](plans/active/), [백로그](plans/backlog.md), [계획 양식](plans/template.md) |

## 이력과 근거

- [구간별 UI 검수(2026-10-26)](audits/2026-10-26-section-ui-review.md): 회원가입·측정·중단·종료·기록·설정·오류/작은 창의 배치와 대비 보정.

- [글자·여백 조사와 적용(2026-10-26)](audits/2026-10-26-typography-spacing-review.md): Fluent·Atlassian 공식 기준, 원형 지표의 안쪽 여백, 공통 글자 크기·행간·간격.

[완료 계획 폴더](plans/completed/)는 완료 문서의 보관 위치다. 삭제된 개인 파일럿(0019)·카메라 창(0018)·계정·Compose(0017) 문서의 정리 내역은 [지운 문서 목록](removed-docs.md)에서 확인한다. 이 목록은 원문의 구현 범위·검증 결과를 대신하지 않는다.
지금 DB 기준은 [DB 안내](../database/README.md)(V2.6)다.
과거 백엔드 V2(DB V2.2) 구현 범위·남은 일·문제는 [2026-10-10 현황](audits/2026-10-10-backend-v2-status.md)에 있다.
Mac 통합 점검·lee 브랜치 기록·페르소나 메모는 삭제된 문서이며, [정리 내역](removed-docs.md)을 참고한다.
과거 계획서의 스택·수치와 과거 작업 승인은 현재 작업의 의무나 권한으로 취급하지 않는다.

## 문서의 권위와 유지

사용자의 현재 요청을 기준으로 작업한다. 제품 범위·아키텍처·계약·연구 프로토콜은 각각 자신의 사실과 기준을 관리한다.
행동 변경은 관련 문서와 예제를 함께 갱신하고 중요한 결정은 ADR에 남긴다.
제공 원문은 수정하지 않으며 외부 문헌의 수치·주장은 검토 전까지 검증된 사실로 인용하지 않는다.
