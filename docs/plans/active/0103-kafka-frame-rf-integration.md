# 0103 Kafka 실시간 측정에 프레임 RF 연결

- 상태: in_progress (정책 반영·추론 서버 단일화·합성 종단 간 검증 완료, 신형 FE 공동 확인 대기)
- 담당: BE 연동·검증, ML 추론 정책, 빅데이터·DevOps 적재·배포 협의
- 시작일: 2026-11-23
- 브랜치: `feature/repo-frame-rf-integration`, 평탄화 브랜치 `feature/repo-realtime-message-simplification`의 `6ee13f2b`에서 분기
- 관련: [RF PR #140](https://github.com/Jeon-Seho/sitting-posture-corrector/pull/140), [실시간 평탄화 계획 0099](0099-realtime-message-simplification.md), [Kafka 전환 계획 0031의 D-34](0031-realtime-kafka-transition.md#작업-단계), [이름·버전 ADR 0049](../../decisions/0049-no-version-in-names.md)
  [RF 설계 기록 0104](0104-frame-rf-service-inference.md) · [RF 결정 ADR 0054](../../decisions/0054-frame-rf-service-inference.md)

## 문제와 완료 기준

통합 전 Java API는 Kafka에 기준 대비 변화량 3개를 보내고 워커는 규칙 점수를 냈다. RF PR은 좌표 배열을 받아 학습된 2단계 RF 점수를 낸다. 통합 브랜치에서 Java 송신부와 RF 수신부를 현재 프레임 한 장과 기준 자세를 전달하는 공통 계약으로 맞췄다.

- 일반 서비스의 `WebSocket → API → posture.features → RF → posture.inference → 판정 → API`에서 FE가 보낸 계산 가능한 `running` 프레임마다 RF 관측을 받는다.
- 기존 지속 이탈·복귀·재알림과 종료·저장·재측정이 동작한다. 정상적인 측정 불가는 미채점 관측으로 처리한다.
- HDFS에서 추론 요청의 프레임과 기준 자세를 확인할 수 있다. 같은 추론 이미지로 `local`의 HTTP 추론과 Kafka RF 추론을 각각 실행할 수 있다.

## 범위와 제외

- **API·Kafka 입력:** `posture.features`의 `features` 본문에 `sequence`, `start_ms`, `end_ms`, `phase`와 `baseline_id`, 기준 자세 9점의 평균 `[x, y]`를 넣는다. 기준 ID는 세션에 고정하고, WebSocket 연결 때 DB에서 읽은 좌표를 프레임마다 재사용한다.
- **단일 프레임:** [평탄화 프레임 규칙](../../../contracts/realtime/frames/posture-frame.schema.json)을 따른다. `running`은 `t_ms`와 `p` 9점(`[x, y, visibility]`), `unmeasurable`은 `p: null`과 관측 시각이 있는 경우에만 `t_ms`, `rest`·`away`는 `t_ms`·`p`를 생략한다. 구형 WS도 기존처럼 마지막 한 장으로 정규화한다. 구간 내 프레임 배열·평균을 두지 않는다.
- **RF 추론·관측:** Python에서 특징 6개를 계산하고 PR #140의 두 모델과 점수 변환을 재사용한다(RF 원점수 0.5 → 서비스 점수 0.7). `unmeasurable` 입력에는 RF를 실행하지 않고 기존 판정기에 `running`·`valid: false` 관측을 보낸다. 세션 시작·종료 및 `rest`·`away`의 처리 의미와 판정 정책을 유지한다.
- **적재:** J1은 `posture.features` 원문을 `features.jsonl`에 기록한다. 같은 요청의 현재 프레임과 기준 자세 좌표가 함께 보관된다.
- **단일 추론 서버·이미지:** Kafka 구독·결과 발행·DLQ 코드와 관련 시험을 `model/inference` 쪽으로 이관한다. `model.inference.app:app`의 HTTP 라우트와 Kafka 소비자가 같은 추론 구현을 사용한다. 기존 [추론 Dockerfile](../../../infra/docker/inference.Dockerfile) 하나로 의존성·RF 가중치를 포함해 빌드한다.
- **기동 설정:** Java API의 `posegood.realtime.pipeline`(환경 변수 `POSEGOOD_REALTIME_PIPELINE`)은 `local` 또는 `kafka`를 선택한다. Python이 읽는 환경 변수는 실행 환경에서 별도로 맞춘다. `local`은 `REALTIME_ENABLED=false`, `POSEGOOD_INFERENCE_MODEL=rule`로 기존 내부 HTTP 인증·점수·API 내부 판정 흐름을 유지한다. Kafka 배포는 `REALTIME_ENABLED=true`, `POSEGOOD_INFERENCE_MODEL=frame-rf-100x`로 실행하고 `KAFKA_BOOTSTRAP_SERVERS`를 서버 PC의 브로커 주소로 지정한다. 설정은 기동 시 적용하며 개발 기본값은 `local`이다.
- FE·DB에 필요한 9점 데이터가 이미 있다. 기준 등록 품질 강화, 가시성·신뢰도 컬럼 추가, DB 이관은 제외한다. 모델 입력에 새 데이터가 필요해지면 FE·DB 담당자에게 요청한다.
- 새 평탄화 본문에 `schema_version`을 붙이지 않는다. 공통 Kafka 봉투와 다른 계약의 버전 일괄 제거는 별도 범위다. 모델·특징 식별자는 내부 관리 기준을 따른다.

## 작업 단계

1. [x] 평탄화 브랜치 원격 게시, 통합 브랜치 로컬 개설. RF PR과 Java·적재·등록 경계를 비교했다.
2. [x] [RF 브랜치](https://github.com/Jeon-Seho/sitting-posture-corrector/tree/feature/repo-frame-rf-inference)의 추론 워커·스키마·README·테스트 충돌 5개를 정리하고 `2a6195c6`으로 병합했다.
3. [x] Java·Python과 계약·합성 예시·Kafka 시험용 입구·재생 도구를 평탄화 입력에 맞췄다. 목업 HTTP와 Kafka RF의 공통 입력을 관련 시험에서 확인했다.
4. [x] 평탄화 PR #143이 반영된 `develop` `baa61afd`를 동기화했다(`2db6376a`). 요청 검증 시험은 평탄화된 좌표를 사용한다. 이후 `c15bd848`(#150 Kafka 자정 전환·정책 복구, #152 DB V2.9)을 병합했다.
5. [x] RF 전처리와 추론 워커 DLQ에 합의한 정책을 반영한다. `keypoints.jsonl` 및 `posture.keypoints` 사용처를 확인하고, 필요한 사용처를 전환한 뒤 별도 발행·적재 경로를 제거한다.
6. [x] Kafka 소비자 시작·종료와 상태 검사를 공통 FastAPI 앱에 연결한다. 두 Compose와 빌드·시험 참조를 공통 코드와 이미지로 전환하고, 옮긴 경로의 회귀 확인 후 기존 `backend/inference` 디렉터리를 제거한다.
7. [ ] 격리 Kafka 환경의 합성 종단 간 검증과 문서 반영을 마쳤다. 신형 FE 연동은 FE 담당자와 확인한다.
8. [ ] RF PR #140의 수신부와 Java 송신부를 같은 통합 PR에서 검토·병합하고 함께 배포한다. Kafka 검증 환경을 새 Kafka 계약으로 전환하고 기준 자세를 다시 등록한다.
9. [ ] 기능 연동 확인 후 배포 대상 장비에서 동시 세션 부하 시험을 수행한다.

## 결정과 진행 기록

| 항목 | 결정 또는 남은 확인 |
| --- | --- |
| 전환 범위 | 새 Kafka 입력으로 한 번에 전환한다. 개발 데이터 이관과 구형 Kafka 본문 동시 지원은 제외한다. 계획 0099의 구형·신형 WebSocket 호환은 유지한다. |
| ML 품질 정책 | visibility 하한, 고개 돌림 제외, 코·어깨의 화면 가장자리 제한, 최소 어깨 간격 검사를 RF 전처리에서 제거한다. FE가 품질을 판정한다. 서버는 좌표 형식·유한성과 특징 계산 가능성을 확인하고 계산 가능한 `running` 프레임을 그대로 채점한다. |
| HDFS 통합 | 특징 변화량을 보내던 시기에 원본 좌표 보관용으로 만든 `posture.keypoints`·`keypoints.jsonl`은 추론 요청 자체에 좌표가 들어가면서 중복된다. 저장소에서 J1과 점검 도구를 확인해 `features.jsonl`로 전환했다. 이전 세션 파일을 보존하며 이전 임시 파일에는 기존 보존 일수를 적용한다. |
| DLQ 예외 정책 | 추론 워커의 처리 실패에는 `reason`, `source_topic`, `source_partition`, `source_offset`만 남긴다. 정상 `unmeasurable`은 미채점 관측으로 보낸다. |
| 모델 메타데이터 | Kafka 모드의 기록 조회에 `POSEGOOD_KAFKA_RECORD_MODEL_VERSION`을 설정한다(기본 `frame-rf-100x-v1`). local은 기존 HTTP 모델명을 사용한다. 저장된 행별 모델명은 기록하지 않는다. |

## 검증 결과와 남은 한계

- RF 브랜치 `6b321562`를 가져와 공통 추론 계약으로 맞췄다. 서비스 RF 필터·별도 좌표 발행을 제거하고 워커 DLQ를 메타데이터 네 필드로 바꿨다.
- JDK 21의 `:api:build :processing:build` 통과(API 기본 시험 148건·MySQL 19건 건너뜀, 처리 67건, Checkstyle·JAR 빌드). HTTP·계약·WS 관련 Python unittest 42건과 Kafka 워커 pytest 31건이 통과했다.
- `develop` 동기화 후 관련 Java 시험 29건과 Python 실시간 계약 시험 12건이 통과했다.
- `python tools/dev.py check` 통과. Python unittest 256건(12건 건너뜀)·Kafka pytest 32건, FE 시험 1,059건과 타입 검사·빌드, Java API 154건(별도 MySQL 23건 건너뜀)·처리 70건과 JAR 빌드를 확인했다. Windows 체크아웃의 기존 CRLF Checkstyle 경고가 남아 있다.
- 공용 이미지(Python 3.12) 빌드 후 격리 환경에서 내부 토큰을 사용한 local HTTP와 Kafka RF를 확인했다. 실제 Kafka에서 정상 RF 관측·측정 불가·시작/종료·DLQ 네 필드 왕복, 로컬 Spark에서 J1 원문 적재·중복 제거를 확인했다. 신형 FE와 별도 추론 PC에서의 검증은 남아 있다.
- 격리 Docker에서 Kafka RF와 local HTTP 각각 WebSocket 167구간·관측 167건, 8초 확정·68초 재알림·78초 복귀, 종료 후 MySQL 저장·재측정·R1 모델명을 확인했다. J1은 Kafka 원문 169줄(시작·종료 포함)을 `features.jsonl`에 그대로 옮겼고, HDFS 세션 파일 3개와 `feature_archive` 1행을 확인했다. Spark J1 시험 9건과 별도 MySQL `MySqlIntegrationTest` 16건도 통과했다.
- 추가 점검에서 추론·재생 pytest 35건과 계약·과거 규칙 회귀 11건이 통과했다. 격리 Kafka에서 플랫폼 스크립트의 DLQ 구간을 실행했고, 정수 변환·중첩 한계 오류를 메타데이터 DLQ로 보낸 뒤 다음 정상 RF 관측이 발행되는지 확인했다.
- `c15bd848` 동기화 후 자정 전환·판정 정책 복구·추론 계약 관련 Java 시험 81건과 Python 시험 61건이 통과했다. 플랫폼 스크립트 문법도 확인했다. MySQL·HDFS 합성 종단 간 확인은 이전 동기화 기준이며, 이번에는 최신 병합과 맞닿는 회귀를 확인했다.
- 최초 기동 직후 API의 `/health`가 200이어도 Java 결과 구독 그룹에 아직 파티션이 할당되지 않을 수 있다. 커밋된 오프셋이 없는 그룹(`latest`)이 이 구간의 관측을 건너뛰는 현상을 재현했다. 이번 종단 간 시험은 결과 그룹이 준비된 뒤 시작하며 API 준비 상태의 변경은 후속으로 분리한다.
- 같은 이미지에서 브로커와 Redis 없이 `local`의 `/health`·`/infer`(내부 인증·규칙 모델 식별자 포함)가 동작하는지 확인한다. 별도 추론 PC에서는 Kafka 소비자를 켜고, 가중치 로딩과 브로커 연결 상태 및 `posture.features` → `posture.inference`의 합성 요청·RF 관측 왕복을 확인한다.
- 합성 입력으로 낮은 visibility·고개 돌림·화면 가장자리·좁은 어깨 간격이어도 계산 가능한 `running` 프레임을 채점하는지 확인한다. 9점 순서·기준 자세 재사용, 측정 불가(관측 시각 유무)·휴식·자리 비움, 종료 후 재측정·기록 조회도 확인한다.
- J1에서 추론 요청의 현재 프레임과 기준 자세를 `features.jsonl`에 원문 그대로 저장하고 별도 좌표 발행·적재가 사라졌는지 확인한다. 처리 실패 DLQ의 네 필드와 정상 측정 불가의 미채점 응답을 검증한다.
- 부하 시험은 실제 사용할 FE의 전송률을 기준으로 동시 세션 수를 늘려 관측 수신 지연 p95와 Kafka 대기량을 본다. RF PR의 모델 계산·HTTP 성능 수치는 Kafka 종단 간 성능과 구분한다.
