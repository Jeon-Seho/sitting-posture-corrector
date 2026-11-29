# 0100 Kafka 실시간 측정에 프레임 RF 연결

- 상태: in_progress (RF 가져오기와 공통 추론 입력 연결, 담당자 협의·통합 검증 대기)
- 담당: BE 연동·검증, ML 추론 정책, 빅데이터·DevOps 적재·배포 협의
- 시작일: 2026-11-23
- 브랜치: `feature/repo-frame-rf-integration`, 평탄화 브랜치 `feature/repo-realtime-message-simplification`의 `6ee13f2b`에서 분기
- 관련: [RF PR #140](https://github.com/Jeon-Seho/sitting-posture-corrector/pull/140), [실시간 평탄화 계획 0099](0099-realtime-message-simplification.md), [Kafka 전환 계획 0031의 D-34](0031-realtime-kafka-transition.md#작업-단계), [이름·버전 ADR 0049](../../decisions/0049-no-version-in-names.md)

## 문제와 완료 기준

Java API는 Kafka에 기준 대비 변화량 3개를 보내고, 기존 워커는 규칙 점수를 낸다. RF PR은 좌표 입력과 학습된 2단계 RF를 구현했지만, Java 송신부가 아직 기존 형식이고 RF 수신부는 `frames` 배열을 읽는다. 두 경계를 단일 프레임 계약으로 맞춘다.

- 일반 서비스의 `WebSocket → API → posture.features → RF → posture.inference → 판정 → API`에서 프레임별 RF 관측을 받는다.
- 기존 지속 이탈·복귀·재알림과 종료·저장·재측정이 동작한다. 정상적인 측정 불가는 미채점 관측으로 처리한다.
- HDFS에서 추론 요청의 프레임과 기준 자세를 확인할 수 있다. `local`의 목업 HTTP 호출도 같은 좌표 형식으로 동작한다.

## 범위와 제외

- **API·Kafka 입력:** `posture.features`의 `features` 본문에 `sequence`, `start_ms`, `end_ms`, `phase`와 `baseline_id`, 기준 자세 9점의 평균 `[x, y]`를 넣는다. 기준 ID는 세션에 고정하고, WebSocket 연결 때 DB에서 읽은 좌표를 프레임마다 재사용한다.
- **단일 프레임:** [평탄화 프레임 규칙](../../../contracts/realtime/frames/posture-frame.schema.json)을 따른다. `running`은 `t_ms`와 `p` 9점(`[x, y, visibility]`), `unmeasurable`은 `p: null`과 관측 시각이 있는 경우에만 `t_ms`, `rest`·`away`는 `t_ms`·`p`를 생략한다. 구형 WS도 기존처럼 마지막 한 장으로 정규화한다. 구간 내 프레임 배열·평균을 두지 않는다.
- **RF 추론·관측:** Python에서 특징 6개를 계산하고 PR #140의 두 모델과 점수 변환을 재사용한다(RF 원점수 0.5 → 서비스 점수 0.7). `unmeasurable` 입력에는 RF를 실행하지 않고 기존 판정기에 `running`·`valid: false` 관측을 보낸다. 세션 시작·종료 및 `rest`·`away`의 처리 의미와 판정 정책을 유지한다.
- **적재:** J1의 `posture.features` → `features.jsonl` 경로를 재사용한다. 별도 `posture.keypoints` 발행과 `keypoints.jsonl` 적재는 사용처와 좌표 보관 조건을 확인한 뒤 통합한다.
- **local:** 목업 `POST /infer`와 규칙 점수를 유지한다. HTTP와 Kafka는 같은 단일 프레임 좌표를 사용하고, Python에서 특징을 계산한다. 개발 기본값 변경과 local 제거는 별도 범위다.
- FE·DB에 필요한 9점 데이터가 이미 있다. 기준 등록 품질 강화, 가시성·신뢰도 컬럼 추가, DB 이관은 제외한다. 모델 입력에 새 데이터가 필요해지면 FE·DB 담당자에게 요청한다.
- 새 평탄화 본문에 `schema_version`을 붙이지 않는다. 공통 Kafka 봉투와 다른 계약의 버전 일괄 제거는 별도 범위다. 모델·특징 식별자는 내부 관리 기준을 따른다.

## 작업 단계

1. [x] 평탄화 브랜치 원격 게시, 통합 브랜치 로컬 개설. RF PR과 Java·적재·등록 경계를 비교했다.
2. [x] [RF 브랜치](https://github.com/Jeon-Seho/sitting-posture-corrector/tree/feature/repo-frame-rf-inference)의 추론 워커·스키마·README·테스트 충돌 5개를 정리했다. 병합 커밋은 검토 후 진행한다.
3. [x] Java·Python과 계약·합성 예시·Kafka 시험용 입구·재생 도구를 평탄화 입력에 맞췄다. 목업 HTTP와 Kafka RF의 공통 입력을 관련 시험에서 확인했다.
4. [ ] ML과 합의한 프레임 제외 기준을 반영한다. 빅데이터·DevOps와 확인한 보관 범위를 기준으로 J1·적재 시험과 DLQ 처리를 확정한다.
5. [ ] Kafka 환경에서 이미지 빌드와 합성 종단 간 기능을 검증한다. 확인 결과를 계약·Kafka 명세·개발 상태에 반영하고 실제 신형 FE 연동은 FE 담당자와 확인한다.
6. [ ] 평탄화 PR이 `develop`에 병합되면 통합 브랜치를 동기화한다. RF PR #140의 수신부와 Java 송신부를 같은 통합 PR에서 검토·병합하고 함께 배포한다. 개발 환경은 새 Kafka 계약으로 전환하고 기준 자세를 다시 등록한다.
7. [ ] 기능 연동 확인 후 배포 대상 장비에서 동시 세션 부하 시험을 수행한다.

## 결정과 진행 기록

| 항목 | 결정 또는 남은 확인 |
| --- | --- |
| 전환 범위 | 새 Kafka 입력으로 한 번에 전환한다. 개발 데이터 이관과 구형 Kafka 본문 동시 지원은 제외한다. 계획 0099의 구형·신형 WebSocket 호환은 유지한다. |
| ML 품질 정책 | FE가 `running`으로 보낸 프레임에 RF의 9점 visibility 하한과 고개 돌림 제외를 적용할지 각각 ML 담당자와 논의한다. 이 결정은 단일 프레임 계약과 분리한다. |
| HDFS 통합 | 같은 요청을 `features.jsonl`에 보관한다. `keypoints.jsonl`을 읽는 작업과 기존 적재 스위치의 보관 조건을 빅데이터·DevOps 담당자와 확인한다. 통합할 수 있으면 중복 발행·적재를 정리한다. |
| DLQ 예외 정책 | 실패 입력의 좌표 원문을 남길지, 오류 사유와 토픽·파티션·오프셋만 남길지 담당자와 논의한다. 정상 `unmeasurable` 입력은 DLQ 대상에서 제외한다. |
| 모델 메타데이터 | RF 연동 후 기록 조회의 모델 식별자를 확인한다. 현재 조회는 API 설정의 목업 모델명을 사용한다. 세션별 모델 버전 컬럼 추가나 기존 기록 보정으로 범위를 확대하지 않는다. |

## 검증 결과와 남은 한계

- RF 브랜치 `6b321562`를 가져와 공통 추론 계약으로 맞췄다. RF 브랜치의 프레임 검사와 DLQ 동작은 협의 전까지 유지한다.
- JDK 21의 `:api:build :processing:build` 통과(API 기본 시험 148건·MySQL 19건 건너뜀, 처리 67건, Checkstyle·JAR 빌드). HTTP·계약·WS 관련 Python unittest 42건과 Kafka 워커 pytest 31건이 통과했다.
- Docker 엔진에 연결할 수 없어 이미지 빌드와 실제 Kafka·MySQL·HDFS 종단 간 검증은 미수행이다.
- 구현 후 관련 Java·Python·계약 시험을 먼저 실행한다. [품질 기준](../../quality.md)에 따라 통합 검증에서 Kafka 이미지, 판정·DB 종료 저장, J1의 좌표 보관, 기존 목업 HTTP를 확인한다.
- 합성 입력으로 9점 순서·기준 자세 재사용, 측정 불가(관측 시각 유무)·휴식·자리 비움, 잘못된 본문의 오류 처리, 종료 후 재측정·기록 조회를 확인한다.
- 부하 시험은 실제 사용할 FE의 전송률을 기준으로 동시 세션 수를 늘려 관측 수신 지연 p95와 Kafka 대기량을 본다. RF PR의 모델 계산·HTTP 성능 수치는 Kafka 종단 간 성능과 구분한다.
