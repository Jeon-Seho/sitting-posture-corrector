> 2026-11-19 ML 시스템 읽기 전용 분석, develop `ed726158` 기준. Herdr 병렬 작업자(Claude Opus high) 원문 보고서. 개인 열람용.
> 종합 결론은 [README](README.md). 수치는 저장소 문서·report.json 인용이며 새로 계산하지 않았다.

# WORKER 4: 모델 연동 분석 보고서 (develop 로컬 소스 기준, 읽기 전용)

## 1) 핵심 결론
1. **[코드로 확인한 사실]** 운영 기본 경로는 `local`입니다. FE가 9개 관절을 보내면 API(Java `FrameFeatures`)가 특징 3개를 계산합니다. 이어서 `model/inference` `POST /v2/infer` 규칙 점수(`reference-feature-rule-v1`)를 거쳐 API 안의 `SessionEngine`이 판정합니다. 학습된 RF는 서비스 경로 어디에도 연결되어 있지 않습니다. 「서비스는 규칙 기반, RF는 연구용」이라는 문서 서술은 코드와 일치합니다.
2. **[코드로 확인한 사실]** Kafka 경로(`KafkaPipeline` → `backend/inference` → `backend/processing` judge)는 코드가 있지만 기본값은 꺼져 있습니다. 규칙 점수는 Python 2곳에 중복 구현되어 있고, 두 구현이 같은 결과를 내는지는 패리티(parity) 시험으로 확인합니다.
3. **[코드로 확인한 사실]** 다음 항목은 FE·BE·연구 코드가 서로 일치합니다.
   - 관절 인덱스, 미러링하지 않은 좌표, 640×480 기준 정규화
   - 기준 대비 앞쪽 3개 특징의 계산식
   - local 경로의 측정 불가 처리: 정상이나 이탈로 바뀌는 경로가 없습니다.
4. **[코드로 확인한 사실 + 추론]** 판정 품질의 가장 큰 위험은 모델보다 판정 계층에 있습니다.
   - 판정이 프레임 단위(약 10~16Hz)이고 평활·히스테리시스가 없습니다.
   - 측정 불가·누락이 1장만 섞여도 진행 중인 사건이 닫히고, 3초 뒤 다시 확정되면서 경고가 반복됩니다.
   - 어깨 기울기 기준폭 0.03은 ADR 스스로 정자세 흔들림과 같은 크기라고 적어 둔 값입니다.
5. **[코드로 확인한 사실]** RF를 연결하려면 새 추론 계약(v3), 6개 특징 계산, 9점 visibility를 확인한 기준 등록, sklearn과 가중치 배포 방식, 지연 예산이 필요합니다. 그런데 계획 0084는 되돌려진 v3 구현을 `[x]` 완료로 표시하고 있어 계획 수립에 혼선을 줄 수 있습니다.

## 2) 확인한 사실 (근거)

### 2-1. 실제 호출 경로 [코드로 확인한 사실]
- **경로 선택:** `application.properties:95` `posegood.realtime.pipeline=${POSEGOOD_REALTIME_PIPELINE:local}`. `RealtimePipelineConfiguration.java:58-75`에서 `local`이면 `LocalPipeline`, `kafka`이면 `KafkaPipeline`을 쓰고, 그 밖의 값이면 기동을 실패시킵니다.
- **compose 설정:**
  - `compose.yaml:34-50,65`: `inference` 이미지는 `infra/docker/inference.Dockerfile`로 만들고 `model.inference.app:app`을 8092번 포트에서 실행합니다. API에는 `POSEGOOD_INFERENCE_URL: http://inference:8092`이 설정됩니다.
  - `compose.yaml`에는 Kafka 서비스가 없습니다.
  - `infra/compose/bigdata.yaml:425`: io-api의 기본값도 `POSEGOOD_REALTIME_PIPELINE:-local`입니다.
- **local 호출 사슬:**
  1. `RealtimeHandlerV2.java:288` `pipeline.frames`
  2. `SessionService.java:182` `FrameFeatures.interval`
  3. `SessionService.java:189-200` 요청 v2 구성
  4. `SessionService.java:305` `inference.infer(request)`
  5. `InferenceClient.java:55` `POST /v2/infer`
  6. `SessionService.java:306` `engine.accept`
- **응답 검증:** `InferenceClient.java:67-88`에서 응답을 요청과 대조합니다.
  - 확인 항목: 순번·구간·phase, `model_version`이 `application.properties:65`의 `reference-feature-rule-v1`과 같은지, 0~1 범위
  - 품질이 낮은데 `valid:true`이면 거부합니다.
  - `valid:false`인데 점수가 0이 아니거나 `deviation_type`이 `none`이 아니면 거부합니다.
- **Kafka 경로:**
  - `KafkaPipeline.java:124-164`: API가 같은 `FrameFeatures`로 특징을 계산해 `posture.features.v1`에 보냅니다.
  - `backend/inference/app/realtime.py:50-87`: 같은 규칙 점수를 계산합니다.
  - `backend/processing/.../V1SessionJudge.java:272-335`: 판정합니다.
- **추론 서버 상태:** `model/inference/routes.py:12-14`의 health 응답이 `"learned": False`입니다. `service.py`는 규칙 계산만 하며 sklearn·joblib을 쓰지 않습니다.
- **RF는 연구 경로에만 있습니다.** `model/pretrained/frame-rf-100x/README.md`에 「서비스 추론 경로에는 아직 연결되지 않았다」고 적혀 있습니다. 실행 방법은 `python -m model.analysis.live_comparison.server --artifacts-dir ...` 뿐입니다.

### 2-2. 입력 좌표·형식 [코드로 확인한 사실]
- **관절 선택:** `frontend/src/features/session/realtime/frames.ts:25` `FRAME_JOINTS = [0,2,5,7,8,9,10,11,12]`, `FrameInterval.java:35` `JOINTS = 9`, `BaselineRepository.java:25-26`의 컬럼 순서가 모두 일치합니다.
- **미러링:** 화면만 반전합니다(`useCameraWindow.ts:9` `scaleX(-1)`). 좌표는 MediaPipe 원본을 그대로 씁니다(`frames.ts` 머리말 주석).
  - 좌우 부호 해석은 `service.py:71-75`와 `realtime.py:57-59`가 같습니다. 양수 오프셋 = 사용자 왼쪽입니다.
- **좌표 보정과 판정 불가 프레임:**
  - `frames.ts:65-73`: x·y는 −1~2, visibility는 0~1로 자르고 소수 5자리·2자리로 반올림합니다.
  - `frames.ts:99-112`: 관절이 빠지거나 어깨가 안 보이면 `p:null`로 보냅니다. `valid:false`는 더 이상 보내지 않습니다.
- **4:3 강제:** `camera/devices.ts:4-55`. BE는 640×480으로 고정합니다(`FrameFeatures.java:19-20`).
  - FE `measurable`은 실제 영상 크기를 쓰지만(`frameLoop.ts:117`), 어깨 폭 검사가 화면 폭 대비 비율이라 4:3일 때는 BE와 같은 결과가 나옵니다.
- **전송 단위:** 메시지 하나에 프레임 1장(구간 1개)입니다. 새 프레임이 0.5초 동안 없으면 빈 구간으로 닫습니다(`frames.ts:23,114-119`). 3초 묶음은 현재 코드에 없습니다(2-6 참고).

### 2-3. 특징 계산 위치와 중복 [코드로 확인한 사실]
- **운영:** API Java `FrameFeatures.java:54-93`. FE는 자세 수치를 계산하지 않습니다(`model/prototype/pose.ts:1-6`).
- **같은 식의 다른 구현:** 연구 `model/analysis/replay_pilot/replay.py:178-196` `geometry`. 앞 3개 특징은 다음 식으로 Java와 완전히 같습니다.
  - `(cy−nose_y)·480/span`, `(ear_mid_x−cx)·640/span`, `(Ly−Ry)·480/span`
  - 함께 일치하는 값: 품질 = 코·어깨 visibility 최솟값, 고개 돌림 0.15, 어깨 폭 64px(=640×0.1), 가장자리 0.02
- **규칙 점수 2벌:** `model/inference/service.py:63-77`, `backend/inference/app/realtime.py:50-60`. 동등성 시험은 `backend/inference/tests/test_parity.py`와 `contracts/realtime/parity/inference-cases.v1.json`(100건 이상)입니다.

### 2-4. 기준(B1) 등록 대비 측정 [코드로 확인한 사실]
- **등록:** FE가 3초 동안 20장 이상 모은 9관절 x·y의 **좌표 평균**을 B1으로 보냅니다(`baseline/landmarkCapture.ts:52-79`). 이때 들어가는 프레임 조건은 `measurable`입니다(`useServerBaseline.ts:78`). 이 조건은 코·양어깨 visibility ≥0.65만 보고 귀는 좌표만 확인합니다(`pose.ts:18-41`).
- **서버:** 저장된 좌표에 visibility를 1로 채운 뒤 같은 `features()`를 적용합니다(`FrameFeatures.java:112-119`). 따라서 `baseline_quality`는 항상 1이고, 추론 서버의 baseline 품질 검사(`service.py:87`)는 실질적으로 동작하지 않습니다.
- **측정:** 프레임마다 `features()`를 계산하고, 구간 안의 유효 프레임 특징을 평균한 뒤 기준을 뺍니다(`FrameFeatures.java:126-162`). 기준은 「좌표 평균의 특징」, 측정은 「프레임 특징」이라 정의가 미세하게 다릅니다. 연구 코드도 같은 방식이라(`replay.py:198-228`) 연구와 운영 사이에서는 일관됩니다.

### 2-5. 측정 불가 처리 [코드로 확인한 사실]
- **local:** 다음 흐름으로 처리되며, 정상·이탈 시간에 들어가지 않습니다.
  1. `p:null` → `tracked()=false` (`FrameInterval.java:145`)
  2. 쓸 프레임이 없음 → `invalidReason=unmeasurable/head_turn` (`FrameFeatures.java:143-147`)
  3. `measurement_quality=poor`, `features=null` (`SessionService.java:197-200`)
  4. 추론 결과 `valid:false`, 점수 0, `none` (`service.py:82-91`)
  5. 엔진이 제외 구간과 `interrupt`로 처리 (`SessionEngine.java:101-106`)
  6. WS에는 `posture:null`, `collapse_probability:null`로 보냄 (`SessionEngine.java:245-247`, `Observation.java:325-327`)
- **추론 실패(502·503):** 해당 구간을 버리고 `stalled`를 보냅니다(`RealtimeHandlerV2.java:297-299`). 다음 구간과의 빈 시간은 `missing`으로 제외됩니다(`SessionEngine.java:92-94`).
- **Kafka judge:** 측정 불가는 local과 같은 규칙으로 처리합니다(`V1SessionJudge.java:288-302`). 다만 응답 검증은 local보다 약합니다(문제 #6).

### 2-6. 연구 코드 대비 운영 코드 [코드로 확인한 사실]
- RF는 6개 특징을 씁니다(`replay.py:231-237`): 앞 3개 + 얼굴 높이 + 어깨 높이 + 어깨 폭 비율. 2단계 구조(보정기 입력 7개 → 분류기 입력 6개)입니다(`frame_pilot/inference.py:30-48`).
- RF는 **9점 전부** visibility ≥0.65와 0~1 범위를 요구합니다(`frame_pilot/frames.py:25-38`). 기준 자세도 `quality_verified=True`를 요구합니다(`frames.py:50-67`).
- 운영 `/v2/infer`는 `extra="forbid"`라서 6개 특징을 받을 수 없습니다(`model/inference/schemas.py:37-63`).

## 3) 문제 목록

| # | 내용 | 근거 | 심각도 | 담당 | 해결 방안 |
|---|---|---|---|---|---|
| 1 | **측정 불가·누락이 1장만 섞여도 진행 중인 사건이 닫힘** → 이탈이 계속되면 3초 뒤 새 `collapse_confirmed`와 `alert`가 나감. 60초 재알림 정책을 우회해 경고가 반복됨. 프레임 단위 구간이라 순간 가림 1장, 추론 실패(502) 1회로도 발생함 [코드 확인 / 실사용 빈도는 미확인] | `SessionEngine.java:92-106`, `EpisodeLedger.java:70-75`, `RealtimeHandlerV2.java:485-490`(확정마다 alert), `V1SessionJudge.java:288-302`, 계획 0084 「짧은 가림 유지 규칙 BE 검토 중」 | 높음 | ML 직접(규칙 설계) → 백엔드 전달(구현) | 짧은 측정 불가(예: 1~2초 미만, 값은 검증 후 확정)에는 사건을 유지하고 hold·recovery를 멈춤(누적도 초기화도 하지 않음). 같은 사건이 다시 확정되면 쿨다운 동안 alert 억제. 합성 경계 사례 시험 추가 |
| 2 | **프레임 단위 판정에 평활·히스테리시스가 없음.** 임계값 근처 노이즈 1장이 hold를 0으로 되돌림(미검출) / recovery를 0으로 되돌림(회복 지연). 어깨 기울기 기준폭 0.03은 약 1.7° 변화(어깨 폭 200px 기준 6px)만으로 점수 0.7에 도달 [계산 추론]. ADR이 「정자세 흔들림(최대 약 0.03)과 거의 같아 오경고 가능」이라고 직접 적음 | `Timeline.java:28-45`, `DecisionRules.java:23-25`, `service.py:22`, `realtime.py:41`, `docs/decisions/0020…md:47-48` | 높음 | ML 직접 | 진입·해제 이중 임계값, 또는 0.5~1초 중앙값 창을 판정 입력에 사용. 0.03은 참여자 분할 기준 자세 흔들림 분포로 재검증. 시험 참여자 데이터로 튜닝 금지 |
| 3 | **기준 등록 품질이 RF 요구를 충족하지 못함.** 등록 프레임은 코·어깨 visibility만 검사하고 눈·입·귀는 검사하지 않음. 서버는 visibility를 저장하지 않음. 현재 규칙에서도 좌우 치우침이 **귀 좌표**에 의존하는데 귀 visibility 검사가 없음 | `pose.ts:18-41`, `useServerBaseline.ts:78`, `FrameFeatures.java:77-84,108-119`, `frame_pilot/frames.py:25-38,50-67` | 중간 | ML 직접(기준 정의), 프론트엔드 전달(등록 조건), 백엔드 전달(저장 형식) | 등록 시 RF가 쓰는 9점 visibility ≥ 하한을 FE에서 강제하고, 등록 품질(최소 visibility 등)을 B1에 기록하는 계약을 버전업. 측정 쪽 귀 visibility 정책도 결정 |
| 4 | **추론을 프레임마다 동기 HTTP로, 세션 잠금 안에서 호출**(connect 2초 / read 3초). 지연이 쌓이면 판정과 알림이 늦어짐. 실패한 구간은 누락되어 #1로 이어짐. 실제 지연 측정치 없음 [미확인] | `InferenceClient.java:38-39,52-64`, `SessionService.java:184-203,305`, `RealtimeHandlerV2.java:297-299` | 중간 | 백엔드 전달, ML 직접(지연 예산) | 프레임당 추론 지연 p95 목표(예: 프레임 간격 이하)를 정하고 실측. RF 단일 샘플 `predict_proba` 시간을 측정(120+80 트리, depth 8). 실패 시 1회 재시도 규칙(계획 0084 16번)을 재검토 |
| 5 | **RF 미연결과 배포 준비 부족.** v2 계약은 특징 3개만 받음. 추론 이미지는 Python 3.12에 sklearn·joblib이 없음. 모델은 Python 3.9.6 / sklearn 1.6.1에서 생성됨. 로더·버전 표시가 없음 | `schemas.py:37-63`, `infra/docker/inference.Dockerfile:5-8`, `pretrained/frame-rf-100x/README.md` | 중간 | ML 직접 | 4장 개선 제안 1~5 참고 |
| 6 | **Kafka 판정기의 응답 검증이 약함:** `model_version` 미검사, `valid:true`인데 `collapse_probability`가 없으면 0.0(=정상)으로 처리, `valid:false`일 때 0·none 검사 없음. `backend/inference`는 `feature_version`·body 스키마를 검사하지 않음. 형식이 틀린 메시지 하나가 정상 판정이 될 수 있는 유일한 경로 | `V1Observation.java:21-22`, `realtime.py:104-116` | 중간 (기본 꺼짐) | 백엔드 전달 | `InferenceClient.require`와 같은 검증을 judge에 적용. 점수가 없으면 DLQ로 보냄. `feature_version`·`model_version` 허용 목록 검사 |
| 7 | **같은 식이 4벌 존재:** 특징(Java·연구 Python), 규칙 점수(Python 2곳). RF 도입이나 식 변경 때 어긋날 위험. 패리티 시험이 있지만 규칙 점수 부분만 다룸 | `FrameFeatures.java`, `replay.py:178-237`, `service.py`, `realtime.py`, `test_parity.py` | 중간 | ML 직접 | 특징 계산을 한 곳(추론 서버)으로 모으거나, `reference-rule-cases.json`을 Java·Python 공통 기준으로 CI에서 대조 |
| 8 | **문서와 코드 불일치:**<br>① 계획 0084:141,146이 `/v3/infer`·`frames.py`·`kafka_worker.py`를 `[x]` 완료로 표시하지만 파일이 없음(11/02 되돌림)<br>② 0084:134 「v2·`FrameFeatures.interval`은 실시간에서 쓰지 않는다」 → 실제로는 사용 중(`SessionService.java:182,189-200`)<br>③ `docs/design/kafka-spec.md:65` 「0.5초 구간」 ↔ 실제는 프레임마다 구간(`KafkaPipeline.java:39`)<br>④ `bigdata.yaml:342` 「LSTM」, `:388` 「쓰는 코드가 없다」 ↔ `KafkaPipeline` 존재 | 왼쪽 인용 | 중간 | 백엔드 전달(0084·kafka-spec·compose), ML 직접(RF 계획에 반영) | 0084 체크박스를 되돌림 상태로 고치고, 각 서술을 현재 코드에 맞춤 |
| 9 | **모델 가중치가 저장소에 커밋됨**(joblib 2개, 약 6.3MB, `254f50b7`). 루트 규칙 「모델 가중치…저장소에 추가하지 않는다」, `model/AGENTS.md` 「가중치…외부에 보관」과 충돌. joblib은 pickle이라 불러올 때 코드 실행 위험이 있음(README도 인정) | `git ls-files model/pretrained`, `AGENTS.md` 불변 기준, `model/AGENTS.md` | 중간 | ML 직접 | 팀 결정으로 예외를 ADR에 기록하거나, 외부 저장소로 옮기고 SHA-256(`report.json`에 이미 있음)만 남김 |
| 10 | **`collapse_probability` 이름과 설명이 실제 값과 다름:** WS 계약은 「Probability of bad posture」라고 하지만 실제 값은 규칙 점수이고 RF의 `predict_proba`도 보정되지 않은 값 | `realtime-ws.v2.schema.json:227`, `model/BACKEND_DATA_FLOW.md` 1-3 | 낮음 | ML 직접 | 계약 설명을 「보정되지 않은 이탈 점수」로 통일. 이름 변경은 다음 버전에서 |
| 11 | **`posture-observation.v2` 스키마에 「valid:false이면 점수 0·none」 조건이 없음.** Java만 강제함 | `contracts/posture-observation.v2.schema.json`, `InferenceClient.java:83-85` | 낮음 | ML 직접(계약) | `if/then`으로 조건을 스키마에 명시 |
| 12 | **기준 정의 차이:** 기준은 「좌표 평균의 특징」, 측정은 「프레임 특징」이라 비선형(span으로 나눔) 때문에 작은 편향이 생길 수 있음 [추론, 크기는 미측정] | `FrameFeatures.java:112-119,169-185`, `landmarkCapture.ts:69-79` | 낮음 | ML 직접 | 합성 데이터로 편향 크기 확인. 필요하면 등록 시 특징 평균을 함께 저장 |
| 13 | **`t_ms`는 렌더 타이머 시각, MediaPipe는 영상 시각**을 씀. GPU 비동기 추론에서 수십 ms 차이 가능 [추론] | `frameLoop.ts:99-133`, `frames.ts:91` | 낮음 | 프론트엔드 전달 | `t_ms`를 영상 프레임 시각 기준으로 맞출지 결정 |
| 14 | **순서 역전·중복 처리가 경로마다 다름:** local은 409 → `closed(bad_message)`로 측정 종료, Kafka judge는 건너뛰기만 함 | `RealtimeHandlerV2.java:305-306`, `SessionService.java:295-297`, `V1SessionJudge.java:278-284` | 낮음 | 백엔드 전달 | 두 경로의 동작을 통일(계획 0031 T-15 비교 항목에 추가) |
| 15 | `service.py:72` 주석은 「nose toward larger x」라고 하지만 실제 특징은 귀 중점 기준 | `service.py:72-73` vs `FrameFeatures.java:85-88` | 낮음 | ML 직접 | 주석 수정 |

## 4) 개선 제안 (우선순위)
1. **(P1, ML 주도) 판정 입력 안정화:** 문제 #1·#2를 먼저 처리합니다. 모델을 바꿔도 이 계층이 그대로면 오경고와 반복 경고가 남습니다. 규칙(짧은 가림 유지, 이중 임계값 또는 짧은 중앙값 창, 재확정 쿨다운)을 ML이 문서로 정하고, BE에 local·Kafka 두 judge 모두 구현을 요청합니다. 확인은 합성 시퀀스(순간 가림, 임계값 근처 진동, 추론 실패 1회, 순서 역전)로 합니다.
2. **(P1) RF 연결을 위한 결정 사항:**
   - **입력 특징 위치:** 추론 서버에서 9점 좌표와 기준 9점으로 6개 특징을 계산하는 v3 계약을 권장합니다(계획 0084 12·13번 방향). 그러면 Java 중복을 줄일 수 있습니다. 기준 어깨 폭(보정기 7번째 입력)은 기준 좌표에서 계산합니다.
   - **기준 품질:** 문제 #3을 해결해 `reference_from_points(quality_verified=True)`의 전제를 실제로 보장합니다.
   - **응답 계약:** `collapse_probability = RF p(이탈)`, `model_version = frame-rf-100x-<sha 앞자리>`, `deviation_type`은 `unspecified`(2클래스 모델은 방향을 예측하지 않음). API의 `posegood.model-version` 일치 검사와 함께 바꿉니다.
   - **임계값:** RF 0.5와 규칙 0.7은 의미가 다릅니다. 세션 정책 기본값을 모델별로 분리하고, 시험 참여자 데이터로 튜닝하지 않습니다.
   - **배포:** 이미지에 고정 버전의 numpy·sklearn을 넣고, 가중치는 이미지 밖에서 읽기 전용으로 마운트합니다. 시작할 때 SHA-256을 검증하고, `/health`에 `learned:true`와 버전을 노출합니다.
   - **지연 예산과 폴백:** 프레임당 추론 지연 목표를 정하고 실측합니다. 모델을 불러오지 못하거나 시간이 초과되면 규칙 모델로 몰래 바꾸지 않습니다. `stalled` 처리를 하고 해당 구간은 누락으로 둡니다(이 경우 #1 규칙 적용).
3. **(P2) 공통 기준값 시험:** 특징과 점수 합성 사례를 Java·Python·연구 코드 모두에 CI로 연결합니다(문제 #7).
4. **(P2) 문서 정합성:** 계획 0084 체크박스, kafka-spec, bigdata.yaml 주석을 고칩니다(문제 #8). 가중치 보관 정책도 결정합니다(문제 #9).
5. **(P3)** Kafka judge 검증 강화(#6), 계약 설명 정리(#10·#11), `t_ms` 기준 시각 정리(#13).

## 5) 미확인·추가 확인 필요
- 실제 서버(PC·io 프로필)에서 `POSEGOOD_REALTIME_PIPELINE` 실제 값과 프레임당 추론 지연(p50·p95), 알림 지연 실측값. 저장소에는 측정 결과가 없습니다.
- 실사용 중 순간 측정 불가(visibility 저하) 빈도. 이 값을 알아야 #1의 실제 영향 크기를 정할 수 있습니다.
- RF 단일 샘플 추론 시간, Python 3.12 / 최신 sklearn에서 joblib 로드 호환성. 학습·실행 금지 조건 때문에 확인하지 않았습니다.
- FE에서 `requestFourByThreeCamera` 이후 「영상 재생 뒤 다시 확인」하는 코드 경로가 실제로 4:3이 아닌 영상을 차단하는지(이번에 끝까지 추적하지 않았습니다).
- 좌우 부호 해석(`left_lean`·`right_lean`)의 실측 검증. 코드 주석상 2026-10-08에 확인했다고 되어 있지만, 근거 데이터는 저장소에 없습니다.
- RF 성능 수치(균형 정확도 90.38%)는 README에 적힌 내용으로, 독립 시험이 없는 후보 모델입니다. 이번 분석에서는 재검증하지 않았습니다.
- 수행 범위: 파일 읽기·검색, git log/show/ls-files, `python -B -c`로 JSON 읽기만 했습니다. 빌드·테스트·학습은 실행하지 않았습니다.
