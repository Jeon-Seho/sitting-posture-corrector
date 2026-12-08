# 아키텍처 v5.6 스택별 역할

> 최종 갱신: 2026-12-08 · DevOps/BE (v5.6 — 운영 판정 경로 kafka D-99, 모델 서버 .117 RF 추론 D-31·#153, DB V3.0 기준 자세 메모리 보관 #165, CD 구성 #168 · 12/03 보완: DB V3.1·B1·B2 삭제·구조 이름 · 12/08 보완: DB V3.2 알림 소리 크기) · 연결 번호(①~㉙)는 [아키텍처 v5.6 외부 원본](https://claude.ai/artifact/ToNH9pTwBDWbjTsg3iZpVX)의 연결표와 같습니다.
> 바꾼 점은 [변경 안내](architecture_v5.6_change_notes.md), 저장소 밖 원문은 [외부 원본 참조](architecture_v5.6_change_notes.md#외부-원본-참조)를 확인합니다. 지금 동작은 저장소 코드와 [Kafka 명세](kafka-spec.md)·[실시간 계약](../../contracts/realtime/README.md), 배포는 [infra/deploy](../../infra/deploy/README.md)이고, `ws_구축가이드_PM.md`는 설계 참고용입니다. 이 파일은 `architecture_v5.5_stack_roles.md`(11/22판)를 대신합니다(12/02).

바깥(앱·팀원 PC)과는 API로만, 서버 안 서비스끼리는 Kafka로만 주고받습니다. 각 서비스는 자기 담당 테이블만 DAO로 씁니다. 적재·분석은 cron이 Spark 배치(J1·J2·J3)를 실행해 HDFS 사용자별 폴더에 둡니다.
**구조 이름(12/03)**: 지금 구조는 **서비스 기반 아키텍처** — 입출구 서버(io-api)는 **모듈러 모놀리스**, 판정·저장(api-server)과 추론(모델 서버)은 Kafka로 나눈 처리 서비스이고, 모두 DB(`posture_service`) 하나를 함께 씁니다. MSA(서비스별 DB·독립 배포)와 K8s는 이번 학기 범위가 아닌 **발전 과제**입니다(D-83 보류, 11/24 MSA 분리 폐기).
실시간 판정은 **상태머신**으로 합니다. CEP(Esper 등 복합 이벤트 처리 엔진)는 쓰지 않습니다.
사용자는 인터넷으로 들어옵니다. 화면은 Vercel, API는 Cloudflare 터널 → 서버의 API 전용 `gateway` → 입출구 서버입니다. 이름에는 버전을 붙이지 않습니다(#138).
**운영 판정 경로는 kafka입니다(12/01, D-99).** 앱 → `ws` → `posture.features` → 모델 서버(.117) 추론(RF) → 판정 → 저장 → 저장 완료 → `ws` → 앱. local 경로(입출구 서버 안 판정, io-inference)는 코드·컨테이너를 그대로 두는 대조·비상용입니다(12/02, D-106 폐기).
**서버는 두 대입니다.** 메인 서버 192.168.0.104(입출구·처리 서비스·Kafka·Redis·HDFS·Spark)와 모델 서버 192.168.0.117(Windows WSL2 우분투, Kafka 추론). DB는 .107입니다.

## 한눈에 (스택 17개)

| 층 | 스택 | 한 줄 역할 | 상태 (12/02) |
|---|---|---|---|
| 입출구 | 공개 입구 (`cloudflared` + `gateway` nginx) | 인터넷 → 터널 → API 경로만 io-api로 | 동작 · DN-66 |
| 입출구 | 입출구 서버 (팀 `backend/api`, `auth`·`api`·`ws`) | 바깥 입구 하나 — 계정·가입 인증·Discord·재설정·설정·세션·기록(`/api/…`), 실시간(`/api/realtime`) | 동작 · **판정 경로 kafka** · DB V3.2(S1에 기준 좌표, 메모리 보관) · 자정 넘김 켬 |
| 입출구 | 화면 컨테이너 `web` (nginx) | 서버 안 시험용 화면 + 같은 API(127.0.0.1:8088) | 동작 · DN-58·62 |
| 입출구 (대조·비상용) | io-inference (공용 추론 이미지, 규칙 모델) | local 경로의 점수 계산(`/infer`) | 떠 있음 · 운영 경로 아님 |
| 처리 서비스 | 추론 서비스 (모델 서버 .117) | 0.5초 구간 좌표 → 특징 → 붕괴 확률(RF `frame-rf-100x-v1`) | 동작(11/30) · D-31 · #153 |
| 처리 서비스 | 판정 서비스 (`judge`) | 확률 흐름 → 붕괴 확정·재알림·복귀·제외 구간 사건, 세션 정책은 DB에서 | 동작 · DN-39~41·50·55 · D-105 |
| 처리 서비스 | 판정 결과 저장 (`report`) | 사건·알림·제외 구간·세션 종료를 DB에, 표시할 알림·저장 완료 발행 | 동작 · DN-46·47·50·56·57 · V3.2 확인 |
| 실시간 | Kafka | 서비스 간 메시지 통로·버퍼 (보존 3일) | 동작 · 토픽 5개 + DLQ · 9094는 모델 서버 전용 |
| 실시간 | Redis | 판정 상태 | 동작 · `posture:judge:{session_id}` |
| 적재·분석 | cron (메인 서버) | Spark 잡·CD 이미지 받기를 정해진 시각에 | 동작 · `batch.sh` · 이미지 받기 03:00은 첫 `main` 배포 뒤 등록 |
| 적재·분석 | Spark 배치 (J1·J2·J3) | J1 적재 매시간 20분 · J2 일별 통계 00:10(최근 7일) · J3 탈퇴 삭제 04:00 | 동작 · **J1 실제 세션 적재(12/01, D-77)** · 시험 계정 제외(D-111) |
| 적재·분석 | HDFS | 판정 과정(좌표 포함)을 사용자별 폴더에 보관 | 동작 · 복제 1 |
| 외부 | 화면 (Vercel) · Cloudflare | 사용자 화면 · HTTPS·요청 제한·터널 | 동작 · FE 관리 · 지금은 FE 포크 배포, 첫 `main` 배포부터 Actions |
| 외부 | MySQL | 계정·결과·통계·파일 위치 | **V3.2(17 테이블)** — 기준 자세는 DB에 두지 않음(022, 12/03), 계정 알림 소리 크기(023, 12/08) |
| 외부 | 학습 환경 | CSV로 수동 학습 → 모델 파일 | ML · 모델 파일은 저장소 `model/pretrained` |
| 운영 | Docker Compose | 서버 컨테이너 배치·설정(메인 `bigdata.yaml`, 모델 `model-server.yaml`) | 동작 · 이미지 값이 비면 서버에서 빌드 |
| 운영 | 운영 API · 통합 테스트 · 통신 시험 도구 · CD | 시험용 입구·판정·저장 확인 · 앱 없이 처음부터 끝까지 · 배포 | 동작 · 12/02 `--quick` PASS 111 / 0 · CD 구성 병합(#168), 첫 `main` 배포 대기 |

## 입출구 층 (앱과 직접 통신)

| 스택 | 역할 | 입력 | 출력 | 왜 필요한가 |
|---|---|---|---|---|
| 공개 입구 — `cloudflared`(프로필 `edge`) + `gateway`(nginx, 프로필 `io`, 호스트 포트 없음) | `cloudflared`가 터널(`api.posegood.site`)을 서버에서 바깥으로 연결해 `http://gateway:80`으로. `gateway`는 `/api/`(REST)·`/api/realtime`(WebSocket)만 io-api로 넘기고(`/api` 뗌), 그 밖은 404. 실제 사용자 IP 전달, 내부 토큰 헤더는 지움 | 인터넷 요청(①②의 앞 구간) | io-api로 넘긴 요청·WebSocket | 서버 포트를 열지 않고 인터넷에 내보냄. 열린 것을 API 경로 하나로 줄임. 터널 토큰은 서버 파일(600)에만 |
| 입출구 서버 (팀 `backend/api`, 컨테이너 `io-api` `127.0.0.1:8090`) | `auth`: 가입(이메일 코드 인증 — 코드 `XXX-XXX`, 5분, 틀린 코드만 5번)·로그인(access·refresh 토큰)·Discord 로그인·토큰 갱신·로그아웃·비밀번호 재설정(메일 코드)·탈퇴 접수(비밀번호 없이 — 삭제는 J3). 메일은 HTML 양식, 프로젝트 Gmail SMTP / `api`: 설정(`/workspace`)·세션 시작(S1 — **본문에 측정 직전 찍은 기준 좌표 `baseline`**, 측정 동안 메모리에만, 세션 행에 기준 칸 없음)·S4·기록(`/records`). 설정 W1에는 기록이 없음. B1·B2(`/baselines`)는 12/03 삭제(#174) / `ws`: 좌표 받기·결과·알림 전달·자정 넘김(`/realtime`). 계정당 한 측정(409 `MEASUREMENT_IN_PROGRESS`) | 앱 HTTP(①), WebSocket `hello`·`features`(메시지마다 구간 1개)·`end`(②), Kafka `posture.episodes`·`posture.alerts`·`posture.stored`(⑤⑥) | MySQL(③), Kafka `posture.features`에 `session_started`·`features`(프레임 좌표 + 기준 좌표)·`session_ended`(④, `ws`만), 앱에 `ready`·`observation`·`progress`·`decision`·`alert`·`stalled`·`session_rollover`·`closed` | 앱이 주소 하나만 알면 됨. 세션 메시지를 `ws` 한 곳에서만 내 순서가 지켜짐. 측정 중 끊기면 세션 종료(재연결 없음, ADR 0024). 기준 자세를 측정마다 찍어 카메라 거리 차이로 생기는 오판(D-117)을 줄임 |
| 화면 컨테이너 `web` (`127.0.0.1:8088`) | 서버 안 시험용 — 화면 파일과 `/api` → io-api 중계를 같은 출처로 | 팀원 브라우저(SSH `-L 8088`) | io-api로 넘긴 요청·WebSocket | 공개 입구와 별도로 서버 안에서 화면까지 시험(통합 테스트 13단계) |

- **운영(kafka, `POSEGOOD_REALTIME_PIPELINE=kafka`, 12/01)**: `KafkaPipeline`이 구간마다 `posture.features`(프레임 좌표와 메모리의 기준 좌표, `baseline_id`는 세션 UUID에서 계산한 값)를 내고, `KafkaResults`(그룹 `io-ws-io-api`)가 결과를 받아 앱 메시지로 바꿉니다. 종료 사건은 `posture.stored`가 온 뒤 보냅니다. 자정 넘김(`POSEGOOD_MIDNIGHT_ROLLOVER=true`)은 KST 00:00에 이전 세션을 끝내고 같은 연결로 새 세션을 엽니다(D-104).
- **local(대조·비상용)**: `ws` → io-inference(`/infer`, 규칙 모델) → `SessionEngine` → 결과 테이블 직접 쓰기(ADR 0020). `.env` 값을 `local`로 바꾸고 io-api를 다시 만들면 돌아갑니다. `SessionEngine`은 kafka 경로에서도 세션 정책·화면 응답·자정 넘김에 쓰입니다.
- 분담: API·계약은 DB/BE(명세 `docs/design/api-spec.md`가 확정본), 배포·공개 입구·점검·`ws` Kafka 연결·compose 변수는 DevOps/BE.

## 처리 서비스 층 (Kafka 비동기)

| 스택 | 역할 | 입력 | 출력 | 왜 필요한가 |
|---|---|---|---|---|
| 추론 서비스 (**모델 서버 .117**, 팀 `model/inference`, 공용 이미지 `infra/docker/inference.Dockerfile`, 컨테이너 `inference-service`, 포트 127.0.0.1:8000→8092) | 0.5초 구간마다 프레임 좌표·기준 좌표에서 특징을 계산하고 RF(`frame-rf-100x-v1`, 모델 파일 `model/pretrained`)로 붕괴 확률(그룹 `inference-service`). WSL2 우분투 24.04 + Docker Engine, systemd·KST, `setup_wsl.sh`로 설치·점검 | `posture.features` (⑦, Kafka 9094) | `posture.inference`: 확률·`valid` (⑧), 처리 못 한 메시지는 `posture.dlq` | 모델 계산을 떼어 다른 PC에서 돌림. 모델이 바뀌어도 판정·서버는 그대로. RF는 CPU로 충분. 모델 서버가 꺼지면 메인 서버 `inference-service`(㉓)로 대체(`INFERENCE_LOCATION=local`) |
| 판정 서비스 (`backend/processing` `posture.judge`, 컨테이너 `api-server` 127.0.0.1:8080) | 확률 흐름을 시간 규칙(3초 확정·3초 복귀·60초 재알림)으로 묶어 사건 5종과 제외 구간 사건, 구간마다 관측을 만듦(그룹 `judge`). 세션 정책은 DB에서 읽음(D-105). CEP 엔진을 쓰지 않음 | `posture.inference` (⑨), Redis 판정 상태(⑪) | `posture.episodes`: 관측·사건·`progress`·세션 요약 (⑩), DLQ (⑲) | 이어지는 상태를 봐야 알림이 끝없이 울리지 않음. DB에 쓰지 않아 DB가 느려도 판정 계속 |
| 판정 결과 저장 (`backend/processing` `report`·`store`) | 사건·알림 시도·제외 구간·세션 종료를 DB에(그룹 `report-store`), 알림 표시 판단, 종료 값 저장 뒤 `posture.stored`. 서비스 DB V3.2 확인(`/store/service-db`, V3.0·V3.1은 경고) | `posture.episodes` (⑫), `monitor_session` | `collapse_event`·`correction_alert`·`excluded_interval`·세션 종료 값 (⑬), `posture.alerts` (㉙), `posture.stored`(⑤), DLQ (⑲) | 판정과 DB를 나눠 DB 장애 때 이 그룹만 기다림. 운영에서 결과 테이블은 여기만 씀(C-1) |

## 빅데이터 플랫폼 · 실시간

| 스택 | 역할 | 입력 | 출력 | 왜 필요한가 |
|---|---|---|---|---|
| Kafka (`apache/kafka`, 브로커 1대, KRaft) | 키 `session_id`, 파티션 3, 메시지 1건 = 앱 구간 1개. 9094(EXTERNAL)는 모델 서버만 | `posture.features`·`posture.inference`·`posture.episodes`·`posture.alerts`·`posture.stored`·`posture.dlq` | 같은 메시지를 여러 소비자에게(예: `posture.episodes` → 저장·적재·입출구 서버) | 서비스끼리 주소를 몰라도 됨. 추론이 느려도 입력이 쌓였다 이어서 처리. 보존 3일(DLQ 7일, 세그먼트 1일) — 사용자별로 지울 수 없어 30일보다 짧게. `posture.keypoints`는 12/01 삭제(좌표는 features 본문) |
| Redis (127.0.0.1) | 판정 상태(TTL 1시간) | 판정 상태(⑪) | 재시작 때 판정 상태 복원 | 메모리에만 두면 재시작에 사라지는 상태를 지킴 |

## 빅데이터 플랫폼 · 적재·분석

이 층은 실시간 경로에 들어가지 않아 멈추거나 느려도 판정과 알림은 그대로입니다. 잡 코드는 저장소 `bigdata/jobs/`이고 spark 컨테이너 `/opt/jobs`에 읽기 전용으로 마운트됩니다.

| 스택 | 역할 | 입력 | 출력 | 왜 필요한가 |
|---|---|---|---|---|
| cron (메인 서버) + `tools/platform/batch.sh` | J1 `20 * * * *`, J2 `10 0 * * * … --days 7`, J3 `0 4 * * *`(KST). 잠금·로그 30일·끝 코드. CD 뒤에는 `server_deploy.sh main pull`(03:00, 받기만)도 | 시간표 | 잡 실행 (㉘) | Spark가 상주하지 않음. 배치끼리 겹치지 않게 시각을 나눔 |
| Spark J1 적재 (`j1_hdfs_archive.py`) | 토픽 3개를 `availableNow`로 쌓인 만큼 읽고 끝남(체크포인트 `j1-realtime`) → 임시 폴더 `/data/staging/realtime`(Parquet) → 끝난 지 10분 지난 세션을 사용자별 폴더에 파일 3개. **좌표는 `features.jsonl` 안에**(항상 적재, 가입 필수 동의 `POSE_COORDINATES`). `.env` `POSEGOOD_TEST_ACCOUNT_IDS` 계정은 건너뜀(`--session` 예외) | `posture.features`·`posture.inference`·`posture.episodes` (⑭), 대상 세션(DB) | HDFS `/data/users/{user_account_id}/{시작일}/{client_session_uuid}/` (⑮), `feature_archive` 1행 (⑯) | 판정을 재현·분석할 원본. 실패해도 보존 3일 안에 이어 감. 12/01부터 실제 사용자 세션이 매시간 들어옴(D-77) |
| Spark J2 집계 (`j2_daily_stat.py`) | 매일 00:10 어제~7일 전(KST) 끝난 세션을 사용자별 일별 통계로 다시 계산해 바뀐 날만 다시 씀 | 결과 테이블 (⑰) | `daily_stat` (⑰) | 서버 통계(T1)는 어제까지 |
| Spark J3 삭제 (`j3_withdrawal_delete.py`) | 탈퇴 30일 뒤 그 사용자의 폴더와 행을 지움. 실패하면 되돌리고 `FAILED` | `deletion_request` | 사용자 폴더 → `deleted_at` → 행 (⑳) | 개인정보를 정해진 순서로 빠짐없이 |
| HDFS (NameNode·DataNode 1개) | 판정 과정(좌표 포함)을 사용자별 폴더에(세션 파일 JSON Lines, 임시 폴더 Parquet). 복제 1 | J1 (⑮) | J3이 지울 폴더 (⑳) | 시계열은 파일 저장소가 맞음. 학습 환경과는 연결하지 않음 |

## 외부

| 스택 | 역할 | 입력 | 출력 | 왜 필요한가 |
|---|---|---|---|---|
| 화면 (Vercel `https://app.posegood.site`) · Cloudflare | 사용자 화면 · 인터넷 입구 | 사용자 브라우저 | API 요청 → 터널 → 서버 `cloudflared` | 서버에 화면을 두지 않음. 지금은 FE 포크 Git 연동, 첫 `main` 배포부터 팀 저장소 Actions(Vercel CLI, `main` push → 운영) |
| MySQL 8.0 (.107, `posture_service` **V3.2**) | 계정·동의·설정·refresh 토큰·소셜 연결·비밀번호·이메일 인증·재설정, 세션·사건·알림·제외 구간, 파일 위치, 일별 통계(17 테이블). 기준 자세 테이블은 022로 삭제(12/03, V3.1), 알림 소리 크기 칼럼은 023으로 추가(12/08, V3.2) | 입출구 서버(③)·판정 결과 저장(⑬)·J1(⑯)·J2(⑰)·J3(⑳)·운영 API(㉗) | 기록·통계 조회 | 관계형 데이터는 DB가 맞음. DB PC가 꺼지면 io-api가 뜨지 않음(시험 등으로 끌 때는 디스코드 사전 공유) |
| 학습 환경 (ML) | 참가자 CSV로 수동 학습 | 앱에서 내보낸 CSV (㉑) | 모델 파일 → 저장소 `model/pretrained` → 추론 이미지 (㉒) | 라벨링이 필요해 수동이 맞음. 참가자 CSV는 저장소에 올리지 않음 |

## 운영

운영 스택은 바깥에 열지 않습니다(SSH 22만). 처리 서비스(8080)·io-api(8090)·web(8088)·Redis·Kafka(9092)는 127.0.0.1, 9094는 모델 서버 전용입니다. 모델 서버 추론 `/health`도 모델 서버 안 127.0.0.1만.

| 스택 | 역할 | 입력 | 출력 | 왜 필요한가 |
|---|---|---|---|---|
| Docker Compose | 메인 서버 `infra/compose/bigdata.yaml`(api-server·Kafka·Redis·HDFS·Spark, 프로필 `io`의 io-api·io-inference·web·gateway, 프로필 `edge`의 cloudflared — 원래 저장소에서만, `up --no-build`) · 모델 서버 `infra/compose/model-server.yaml`(inference-service만) | `.env`·`model-server.env`(주소·DB·포트·이미지 값·판정 경로·추론 위치·시험 계정 번호), `secrets/`(JWT·터널·Discord·SMTP·시험 계정·내부 토큰) | 컨테이너·포트·볼륨·KST | 같은 구성 재현. 이미지 값이 비면 서버에서 빌드, CD 뒤에는 Docker Hub `sha-` 태그 |
| CD (`.github/workflows/deploy.yml`·`vercel-deploy.yml`, `infra/deploy/server_deploy.sh`) | `main` push → harness → Docker Hub 이미지 3개 / 서버마다 `pull`(03:00, 받기만)·`deploy`(사람, 모델 → 메인, 실패 시 이전 태그로 되돌림·디스코드 알림) / 화면은 `main` push에 Vercel CLI | `main` 병합, 배포 PR 확인표(`?template=deploy.md`) | 이미지·서버 교체·웹 배포 | 학교 내부망이라 Actions가 서버에 들어가지 않음 — 서버가 받아 감. DB migration은 자동으로 하지 않음. **첫 `main` 배포 대기** |
| 운영 API (api-server) | 시험용 입구(`POST /api/realtime/features`), `/judge/*`·`/store/service-db`·`/report/*` | SSH 터널(㉔), 통합 테스트(㉕) | `posture.features` 발행(㉖), MySQL 조회·시험 행(㉗) | 앱 없이 단계별 검증 |
| 통합 테스트 (`tools/platform/integration_test.sh`) | 0~17단계 + `--kafka`. 0단계 SMTP 로그인·시험 계정 제외 값, 원격 추론(그룹 멤버 = 모델 서버), REST·WebSocket(직접·화면·터널), J1~J3. 가입 인증이 켜져 **고정 시험 계정**으로 로그인만(사람이 측정에 쓰지 않음) | 재생 도구·`io_api_smoke.py`·`ws_realtime_smoke.py` | 단계별 PASS/FAIL, `tools/platform/it-results/` | "Done = 서버에서 확인"의 근거. 12/02 `--quick` PASS 111 / FAIL 0 / SKIP 2, 12/01 `--kafka` 116 / 0 / 1 |
| 통신 시험 도구 (`tools/platform/comm_test_guided.py`) | 사용자 흐름 순서로 `gateway`를 거쳐 통신과 Kafka 신호를 확인 | 시험 계정 | 결과 파일 | FE와 같은 흐름을 서버에서 재현 |

나중에 더할 것(보류): 통합 모니터링(D-113 — Prometheus·Grafana·Loki·Alertmanager→디스코드), K8s 서버마다 단일 노드(D-83 — MSA와 함께 발전 과제), 모델 폴더 정리 때 CD 경로(D-120).
