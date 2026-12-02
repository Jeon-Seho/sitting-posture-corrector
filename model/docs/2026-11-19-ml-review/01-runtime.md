> 2026-11-19 ML 시스템 읽기 전용 분석, develop `ed726158` 기준. Herdr 병렬 작업자(Claude Opus high) 원문 보고서. 개인 열람용.
> 종합 결론은 [README](README.md). 수치는 저장소 문서·report.json 인용이며 새로 계산하지 않았다.

# WORKER 1 보고서: 운영 판정 모델 검증과 구조 평가

## 1) 핵심 결론

1. **[코드로 확인한 사실]** 운영 기본값에서 판정은 학습 모델 없이 규칙 하나로만 이루어집니다. Java `FrameFeatures`가 3개 특징을 계산하고, Python `model/inference`가 규칙 점수(`reference-feature-rule-v1`)를 내고, Java `SessionEngine`이 3초·3초·60초 시간 규칙을 적용합니다. RF(`frame-rf-100x/*.joblib`)와 LSTM은 운영 경로에서 불러오거나 호출하는 곳이 없습니다.
2. **[코드로 확인한 사실]** 판정은 프레임 1장 단위로 이루어지고 평활화와 히스테리시스가 없습니다. 이탈 진입과 복귀에 같은 임계값 0.7을 쓰고, 기준 아래 프레임이 하나만 와도 이탈 누적 시간이 0이 됩니다. 어깨 기울기 기준폭 0.03은 ADR 스스로 "정자세 흔들림과 거의 같다"고 적은 값입니다.
3. **[코드로 확인한 사실]** 판정 불가 프레임이나 고개 돌림 프레임이 하나만 와도 열린 사건이 `interrupted`로 닫힙니다. 그래서 이탈이 계속되는 중에 잠깐 고개를 돌리면 60초 재알림 간격과 상관없이 3초 뒤 **새 사건과 새 알림**이 생깁니다. 이를 막는 "짧은 가림 유지 규칙"은 2026-10-29 사용자 결정으로 정해졌지만 아직 구현되지 않았습니다.
4. **[코드로 확인한 사실]** 같은 규칙이 여러 곳에 중복 구현되어 있습니다(Python 2곳, Java 판정기 2곳, 연구 코드 1곳). 공용 parity 픽스처는 있지만, develop 대상 PR CI는 컴파일과 Checkstyle만 실행합니다. 이 테스트들은 main·release 배포 때나 로컬 `make check`에서만 돕니다.
5. **[추론]** 규칙 성능 근거(balanced accuracy 0.852)는 1초 중앙값 창으로 계산한 값이라 실제 서비스의 프레임 단위 판정과 다릅니다. 운영 경로 그대로 오알림률이나 지연을 측정한 결과는 저장소에 없습니다.

---

## 2) 확인한 사실

### 2.1 운영 호출 그래프 (운영 기본값)

```
[FE] frameLoop(MediaPipe Pose, GPU 최대 30fps / CPU 최대 20fps)
  └ FrameBatcher: 구간 1개 = 프레임 1장 (새 프레임이 없으면 최대 500ms에서 닫음)      frontend/src/features/session/realtime/frames.ts:6-10, 23
     └ WS /v2/realtime  → RealtimeHandlerV2
        └ MeasurementPipeline = LocalPipeline (기본 local)                            RealtimePipelineConfiguration.java:137-153, application.properties:95
           └ SessionService.frames()                                                  SessionService.java:181-205
              ├ FrameFeatures.interval(interval, baseline)  → 특징 3개 변화량 또는 사유(unmeasurable/head_turn)
              ├ InferenceClient.infer() → POST http://inference:8092/v2/infer        InferenceClient.java:55, compose.yaml:65
              │    └ model.inference.service.predict_feature_observation (규칙)       model/inference/service.py:80-103
              ├ InferenceClient.require(): 응답 계약·model_version 확인                InferenceClient.java:67-88
              └ SessionEngine.accept() → DecisionRules / Timeline / EpisodeLedger     SessionEngine.java:73-122
                 └ collapse_confirmed·reminder → WS alert                            RealtimeHandlerV2.java:487-488
```

- 추론 컨테이너는 `model/inference`만 복사해 `uvicorn model.inference.app:app`으로 실행합니다(`infra/docker/inference.Dockerfile:11,14`). scikit-learn, joblib, torch는 설치하지 않습니다(같은 파일 5-8행이 `-r model/analysis/...` 줄을 제외함).
- `compose.yaml`은 `POSEGOOD_REALTIME_PIPELINE`을 지정하지 않으므로 기본값 `local`이 적용됩니다(`application.properties:95`). `infra/compose/bigdata.yaml:425`도 기본값이 `local`입니다.
- 저장소 전체를 검색한 결과, `joblib`, `frame-rf-100x`, `torch`를 참조하는 운영 코드는 없습니다. RF README도 "서비스 추론 경로에는 아직 연결되지 않았다"고 적고 있습니다(`model/pretrained/frame-rf-100x/README.md:5`).
- Kafka 경로(`POSEGOOD_REALTIME_PIPELINE=kafka`)도 같은 규칙을 씁니다. `backend/inference/app/realtime.py:37-60`의 Python 규칙 복제본이 점수를 내고 `backend/processing`의 `V1SessionJudge`가 판정합니다. 운영 기본값에서는 쓰이지 않습니다.
- **문서 검증:** "서비스는 규칙 기반, RF는 연구용"이라는 서술(`model/BACKEND_DATA_FLOW.md:5`, ADR 0047 3행)은 코드와 일치합니다.

### 2.2 특징 정의 (`FrameFeatures.java`, 640×480 고정 해석)

| 항목 | 정의·값 | 근거 |
|---|---|---|
| 판정 가능 조건 | 코·양 어깨 visibility 0.65~1, 좌표 0.02~0.98, 어깨 폭 ≥ 64px(화면 너비의 10%) | `FrameFeatures.java:21-23, 54-73` |
| 귀 | 좌표가 유한하기만 하면 사용하고 **visibility는 검사하지 않음** | `FrameFeatures.java:52, 77-84`, 픽스처 `ears_low_visibility_still_used` |
| head_gap | (어깨 중점 y − 코 y)·480 / span | `:86-87` |
| lateral_offset | (귀 중점 x − 어깨 중점 x)·640 / span | `:88` |
| shoulder_tilt | (왼어깨 y − 오른어깨 y)·480 / span (부호 있음) | `:89` |
| 고개 돌림 | \|(코 x − 귀 중점 x)/span − 기준\| > 0.15이면 해당 프레임을 판정에서 제외 | `:25, 164-166` |
| 구간 처리 | 쓸 수 있는 프레임의 단순 평균 − 기준. 쓸 프레임이 없으면 `head_turn` 또는 `unmeasurable` | `:126-148` |
| 기준 | DB에 저장된 9점 x·y 평균, visibility는 1로 둠. 따라서 baseline_quality 검사는 항상 통과함 | `:112-119` |

- 기준 등록은 앱이 3초 이상, 20샘플 이상을 모아 x·y를 평균합니다. 1초를 넘는 공백이 생기면 처음부터 다시 모으고, **움직임이나 안정성 검사는 없습니다**(`landmarkCapture.ts:24-25, 52-60`, `useServerBaseline.ts:78`).
- 서버는 등록할 때 기하 조건(가장자리, 어깨 폭)을 검사하지 않고 그대로 저장합니다(`BaselineRepository.register`). 기준을 쓸 수 없으면 측정을 시작할 때에야 409 `BASELINE_REQUIRED`가 납니다(`SessionService.java:161-165`).

### 2.3 점수·임계값·시간 규칙 (정확한 값)

- **점수:** `min(1, max(|Δhead|/0.22, |Δlateral|/0.20, |Δtilt|/0.03) × 0.7)`(`model/inference/service.py:19-23, 63-77`).
  - 기본 임계값이 0.7이므로, 이탈 후보 조건은 **|Δhead| ≥ 0.22, |Δlateral| ≥ 0.20, |Δtilt| ≥ 0.03(어깨 폭 단위) 중 하나라도 만족**하는 것과 같습니다.
  - [추론] 정규화된 어깨 폭이 200px이면 어깨 기울기 0.03은 양 어깨의 세로 차이 6px입니다.
- **유효 조건:** `phase=running`, 품질 good, 특징 있음, current·baseline 품질 ≥ 0.65. 조건을 못 채우면 `valid=false`, 점수 0, 유형 `none`입니다.
- **유형(deviation_type):** 좌우 변화가 엄격히 가장 클 때만 `left_lean`(Δ>0) 또는 `right_lean`입니다. 나머지는 모두 `unspecified`이고, `forward_slouch`는 v2에서 나오지 않습니다.
- **정책 기본값:** threshold 0.7, hold 3초, recover 3초, realert 60초(`application.properties:66-69`, `ThresholdPolicyRepository.java:27-34`, `seed_04_threshold_policy.sql`). 시드 주석은 hold, recover, realert를 "임시"로 표시합니다.
- **사용자 민감도 설정(FE):** 느긋하게 0.80 / 보통 0.70 / 꼼꼼하게 0.60이고, 세밀 조정 슬라이더 범위는 0.50~0.95입니다(`SettingsPage.tsx:35-39, 51, 330-336`).
- **판정 규칙:** `DecisionRules.java:23-45`
  - 이탈 후보: 점수 ≥ 임계값.
  - 이탈 확정: 열린 사건이 없고 이탈 후보가 연속 hold 시간 이상 이어짐.
  - 복귀: 열린 사건이 있고 정상이 연속 recover 시간 이상 이어짐.
  - 재알림: 열린 사건이 있고 마지막 알림 뒤 realert 시간 이상 지남.
- **누적과 초기화:** 정상 구간이 하나라도 오면 이탈 누적 hold=0, 이탈 후보 구간이 오면 복귀 누적=0입니다(`Timeline.java:28-45`). 진입과 복귀 임계값이 같아 **히스테리시스가 없습니다.**
- **판정 불가 처리:** 무효 구간이나 running이 아닌 구간이 오면 `interrupt()`가 열린 사건을 `interrupted`로 닫고 연속 누적을 초기화합니다. 그 시간은 unknown·rest·away로 따로 셉니다(`SessionEngine.java:101-106, 291-295`, `EpisodeLedger.java:70-75`). 판정 불가가 30분 이어지면 세션을 자동 종료합니다(`application.properties:85`).
- **화면 점수:** `100 × (1 − 점수)`(`frontend/src/lib/postureScore.ts`).

### 2.4 연구 모델과 운영 모델 비교

| 구분 | 운영 규칙 | frame_pilot 2단계 RF (100x) | replay_pilot 1초 창 2단계 RF | personal | LSTM 계열 (/dev) |
|---|---|---|---|---|---|
| 입력 특징 | 3개(head_gap, lateral, tilt Δ) | 6개 = 3개 + 얼굴 길이Δ, 어깨 중심 y Δ, 어깨 폭 비율−1 (`replay.py:178-195, 231-237`) | 같은 6개 | 3개 Δ의 평균·표준편차·기울기 (`personal/classifier.py:9-22`) | 13점 좌표 시퀀스 |
| 정규화 | 현재 어깨 폭 | 현재 어깨 폭, 일부는 기준 어깨 폭 | 동일 | 동일(Δ 입력) | 어깨 폭 단위 |
| 기준 적용 | 현재 − 기준 | 현재 − 기준, 세로 이동 보정 RF 후 분류 | 동일 | 동일 | 개인 정상 범위(/dev) |
| 품질 검사 | 코·어깨만 0.65 | **9점 모두** 0.65 (`frames.py:25-38`) | 서버와 같은 규칙 + 9점 좌표 필수 | — | — |
| 시간 처리 | 프레임 1장, 서버 3/3/60초 | 프레임 1장, 3초 규칙은 서버 몫 | 최근 1초 중앙값(≥5표본, 500ms 간격) | 창 통계 | 3초 입력으로 0.3초 뒤 좌표 예측 |
| 출력 | 0~1 규칙 점수 | 이탈 점수, 임계 0.5(검증 전) | 동일 | softmax | 좌표 예측(판정 아님) |
| 학습·튜닝 근거 | 없음(수작업 상수, 0.03은 개인 결정) | 9명·27촬영, leave-one-participant-out 프레임 BA 0.898 (원본 기준, 100x와 25x 차이는 탐색 수준), **전체 학습본은 독립 시험 없음**, 신원 미확인 (`report.json`) | 6명 탐색: RF 0.911 / 규칙 0.852 (`replay-v8-trees.md:11-16`) | 미확인 | 실제 판정 성능 미검증 (`DeveloperLab.tsx:167`) |
| 운영 연결 | 연결됨 | 없음 | 없음 | 없음 | 없음(/dev 전용) |

- 3초 연속 이탈 재생에서 감지된 이탈 시도는 71개 중 규칙 41개, RF 56개였고, 기준 구간 오검출은 둘 다 56개 중 7개였습니다(`replay-v8-trees.md:19-21`). 안내 구간만 재생한 탐색 결과이고 실생활 오알림률이 아닙니다.
- **[코드로 확인한 사실]** /dev 실험 판정에는 이미 히스테리시스(0.7배 진입, 약 0.47배 복귀)와 200ms 평활화가 있습니다(`docs/ml/current-plan.md:19-24`). 운영 엔진에는 둘 다 없습니다.

### 2.5 중복 구현과 일치 여부

| 로직 | 구현 위치 | parity 근거 | 실행 경로 |
|---|---|---|---|
| 규칙 점수 | `model/inference/service.py` ↔ `backend/inference/app/realtime.py` ↔ `replay.py:240-241` | `inference-cases.v1.json` 160건: `tests/test_realtime_parity.py`, `backend/inference/tests/test_parity.py` | 앞의 것은 `make check`(unittest)에 포함. **backend/inference의 pytest는 `make check`에 없음** (`tools/dev_tasks.py:31-32`) |
| 시간 판정 | `SessionEngine` ↔ `V1SessionJudge` | `judge-cases.v1.json` 6건: `SessionEngineParityTest`, `V1SessionJudgeParityTest` | gradle build(`make check`)에 포함 |
| 특징 계산 | Java `FrameFeatures` ↔ Python `replay.geometry` | Python만 `reference-rule-cases.json`과 대조(`tests/test_replay_pilot.py:63-87`). Java는 별도의 하드코딩 테스트(`FrameFeaturesTest`) | 공용 픽스처로 Java↔Python을 대조하는 테스트 없음 |
| CI | — | `backend-ci.yml:44-51`은 compile·Checkstyle만. `harness.yml`(make check)은 `deploy.yml:3-5,16`의 main·release push에서만 실행 | develop PR에서 parity 미실행 |

- 운영 FE는 판정하지 않습니다(`model/prototype/pose.ts:2-5`). FE에 있는 판정 로직은 /dev 실험용뿐입니다.
- 이번 작업은 읽기 전용이라 테스트를 실행하지 않았습니다. parity 테스트가 실제로 통과하는지는 확인하지 못했습니다.

---

## 3) 문제 목록

| # | 내용 | 근거 | 심각도 | 담당 | 해결 방안 |
|---|---|---|---|---|---|
| 1 | 판정 불가나 고개 돌림 프레임 하나가 열린 사건을 닫음. 이탈이 이어지는 중 잠깐 고개를 돌리면 3초 뒤 새 사건과 새 알림이 생겨 60초 재알림 제한을 우회함. 사건과 사건 사이의 알림 냉각 시간도 없음 | `SessionEngine.java:101-106, 291-295`, `EpisodeLedger.java:40-50, 70-75`, `RealtimeHandlerV2.java:487-488`, 미구현 결정 `rebuild-plan.md:232-246`, ADR 0047:44, `V1SessionJudge.java:21` | **높음** | ML 담당자 직접(규칙 명세·파라미터) + 백엔드 담당자에게 전달(두 판정기) | 얼굴만 판정 불가인 구간(head_turn·face_occluded)은 2초 동안 누적을 멈추고 사건을 유지하는 규칙을 `SessionEngine`과 `V1SessionJudge`에 똑같이 구현. 중단 직후 같은 이탈이 다시 확정되면 알림을 억제하거나 같은 사건으로 잇는 규칙 추가. `judge-cases`에 해당 시나리오 추가 |
| 2 | 프레임 단위 판정에 평활화와 히스테리시스가 없음. 기준 아래 프레임 1장만 와도 hold가 0이 되어 경계 부근에서 알림이 늦어지거나 빠지고, 어깨 기울기 0.03은 정자세 흔들림 수준이라 경계 부근 진동이 잦을 수 있음 [추론] | `frames.ts:6-10`, `Timeline.java:28-45`, `DecisionRules.java:23-25`, ADR 0020:48, `service.py:22` | **높음** | ML 담당자 직접 + 백엔드 담당자에게 전달 | 세션 상태가 있는 API 엔진에서 유효 프레임 0.5~1초 중앙값이나 EMA, 또는 진입·복귀 이중 임계를 적용(/dev에서 쓴 0.7과 0.47 방식 참고). 추론 서버는 상태가 없으므로 평활화 위치를 계약으로 명시. 기울기 기준폭은 학습·검증 참여자의 기준 구간 흔들림 분포로 다시 정함 |
| 3 | 규칙 성능 근거가 운영 경로와 다름. 연구는 1초 중앙값 창으로 평가했지만 서비스는 프레임 단위이고 중단 정책도 다름. 서비스 그대로의 오알림·지연 측정이 없음 | `replay-v8-pilot.md:43-45`, `replay-v8-trees.md:11-21` | 중간 | ML 담당자 직접 | v8 리플레이를 서비스와 똑같이 재생하는 평가기 작성(프레임 단위, `FrameFeatures` 규칙, 3/3/60초, interrupt). 기준 구간의 시간당 알림 수, 감지 지연, 반복 알림 수를 참여자 단위로 보고(시험 참여자로 튜닝 금지) |
| 4 | 규칙 특징에 거리·전방 기울기 단서(어깨 폭 비율)와 얼굴 길이가 없음. 화면 쪽으로 다가가는 전방 구부림을 놓칠 수 있음 [추론]. 규칙 감지 41/71 vs RF 56/71이 이를 뒷받침 | `FrameFeatures.java:86-91`, `replay.py:231-237`, `replay-v8-trees.md:19-21` | 중간 | ML 담당자 직접 | RF로 바꾸기 전 단기 대안으로 어깨 폭 비율 Δ를 규칙에 추가할지 검토. 장기적으로는 6특징 모델 계약(v3) 정의 |
| 5 | parity 테스트가 develop PR CI에서 돌지 않음. backend/inference의 pytest는 `make check`에도 없음. Java `FrameFeatures`는 공용 픽스처와 대조되지 않음 | `backend-ci.yml:44-51`, `harness.yml:3-5`, `deploy.yml:3-5`, `tools/dev_tasks.py:31-46` | 중간 | ML 담당자 직접 + 백엔드 담당자에게 전달 | `model/**`와 `backend/**` PR에서 gradle test와 Python 테스트 실행. `FrameFeaturesTest`가 `reference-rule-cases.json`을 읽게 변경. backend/inference pytest를 `make check`에 연결 |
| 6 | 실참여자 9명 자료로 학습한 RF 가중치(.joblib, 약 6.3MB)가 저장소에 커밋됨. joblib은 불러올 때 코드 실행 위험이 있음 | 커밋 `254f50b7`, `AGENTS.md` 불변 기준("모델 가중치 … 추가하지 않는다"), `model/AGENTS.md:10`, `.gitignore`에 joblib 규칙 없음 | 중간 | ML 담당자 직접 | 외부 비공개 저장소로 옮기고 해시만 기록. `*.joblib`을 ignore에 추가. 이력 정리는 팀 결정 사항. 운영 연결 시 ONNX 같은 안전한 형식 검토 |
| 7 | 문서와 코드 불일치. ① ADR 0020은 "귀가 없으면 코"라고 하지만 코드는 귀 좌표가 반드시 있어야 하고 대체값이 없음. ② ADR 0047은 "추론 응답 v3, 9점 x·y, 판정 가능 검사를 추론 서버로 옮김"이라고 하지만 코드는 v2, 3개 Δ, 검사는 Java에 있음(11/02 되돌림). ③ FE 기준 규칙의 `return_settle_ms 3000`, `turn_settle_ms 1000`이 서버에 없음 | ADR 0020:45-46 vs `FrameFeatures.java:77-84`; ADR 0047:17,28 vs `InferenceClient.java:55`, `schemas.py`; `reference-rule-cases.json` constants, Java에서 `settle` 검색 결과 없음 | 중간 | ML 담당자 직접(문서) + 백엔드 담당자에게 전달 | 현재 코드 기준으로 ADR 수정. settle 규칙은 1번 규칙과 합쳐 채택 여부를 결정하고 기록 |
| 8 | 세션에 model_version과 feature_version이 저장되지 않음(T-32 폐기). threshold 0.7은 모델과 묶이지 않은 정책 값이라 RF로 바꾸면 같은 0.7의 의미가 조용히 바뀌고 과거 세션을 재현할 수 없음 | `schema_V2_8.sql:30`, `application.properties:65`, ADR 0047:32-35 | 중간 | 백엔드 담당자에게 전달(DB 포함) + ML | 모델을 바꾸기 전에 세션에 모델·특징 버전을 기록. 정책에 모델 버전을 붙이거나 모델별 기본 임계값 매핑 |
| 9 | 귀 visibility를 검사하지 않아 귀가 가려졌을 때(머리카락·헤드폰) 추정된 귀 좌표가 좌우 치우침과 고개 돌림 판단에 쓰임. 거짓 이탈이나 거짓 head_turn 중단이 생길 수 있음 [추론] | `FrameFeatures.java:52, 77-84`, 픽스처 `ears_low_visibility_still_used` | 낮음~중간 | ML 담당자 직접 | 리플레이로 귀 visibility 분포와 오판 관계를 확인한 뒤 하한을 둘지 결정 |
| 10 | 기준 등록 품질 검증이 약함. 안정성·분산 검사가 없고, visibility를 저장하지 않으며, 서버는 등록 시 기하 조건을 검사하지 않음. 움직이면서 등록한 기준이 모든 판정을 흔듦 | `landmarkCapture.ts:52-60`, `BaselineRepository.register`, `FrameFeatures.java:112-119` | 중간 | 프론트엔드 담당자에게 전달 + 백엔드 담당자에게 전달 (ML이 기준 수치 제공) | 등록 구간의 특징 표준편차 상한 검사 추가(초과 시 다시 찍기). 등록할 때 서버에서 `FrameFeatures.baseline` 유효성 검사 |
| 11 | `/health`가 v1의 `baseline-feature-rule-v1`을 보고하지만 실제 v2 응답은 `reference-feature-rule-v1`. 레거시 `/v1/infer`가 여전히 노출됨 | `routes.py:12-14, 17-19`, `service.py:15-16` | 낮음 | ML 담당자 직접 | health에 실제 v2 모델 버전 표시, /v1 제거 |
| 12 | 좌우 매핑 설명이 서로 다름: "원본은 반전되지 않음"(model) vs "거울 화면의 왼쪽"(backend/inference). 값의 매핑은 같고 설명만 다름. 실기기 좌우 검증은 2026-10-08에 한 번 기록됨 | `service.py:72-74`, `backend/inference/app/realtime.py:58` | 낮음 | ML 담당자 직접 | 설명 통일, 여러 카메라·OS에서 재확인 |

---

## 4) 개선 제안 (우선순위)

1. **P1: 반복 알림 차단.** 짧은 가림 유지 규칙(문제 1)을 두 판정기에 구현하고 parity 케이스를 추가합니다. 서비스 목표인 "잘못된 경고 반복 방지"에 가장 직접적으로 효과가 있습니다.
2. **P1: 운영 경로 그대로 평가하기(문제 3).** 기존 v8 리플레이를 서비스와 같은 조건(프레임 단위, 3/3/60, interrupt)으로 재생해 기준 구간 시간당 알림 수, 감지 지연, 반복 알림을 참여자 단위로 측정합니다. 이 결과를 근거로 2번과 4번의 효과를 비교합니다(데이터 부족 시 확정하지 않음).
3. **P1: 시간 평활화나 히스테리시스 도입(문제 2).** 위치는 상태를 가진 API 엔진입니다. 기울기 기준폭 0.03은 학습·검증 참여자의 기준 흔들림 분포로 다시 정합니다.
4. **P2: CI 정비(문제 5).** PR에서 parity와 단위 테스트를 실행하고, Java `FrameFeatures`를 공용 픽스처와 대조합니다.
5. **P2: 모델 교체 준비(문제 8).** 세션에 모델·특징 버전을 저장하고, 임계값을 모델별로 관리합니다.
6. **P2: 가중치를 저장소 밖으로 이전(문제 6)하고 문서를 동기화(문제 7)합니다.**
7. **P3: RF 운영 연결 설계.**
   - 6특징이나 9점 입력의 v3 계약
   - 기준 등록 9점 품질 검증(문제 10)
   - 지연·FPS 측정
   - joblib 대체 형식
   - 임계값 재선정(시험 참여자 제외)

## 5) 미확인·추가 확인 필요 항목

- **[미확인]** 실제 서버의 `.env`나 환경변수 덮어쓰기(`POSEGOOD_REALTIME_PIPELINE`, `POSEGOOD_DEFAULT_*`)는 확인하지 않았습니다. 이 보고서는 저장소 기본값 기준입니다.
- **[미확인]** 실기기의 실제 프레임 간격. 구간 길이가 hold 누적 속도와 진동에 영향을 줍니다. 코드상 상한은 GPU 30fps, CPU 20fps, 추론 시간×2입니다.
- **[미확인]** 실제 사용자의 오알림·놓침·반복 알림 빈도. 데이터가 없어 계산하지 않았습니다.
- **[미확인]** 모든 클라이언트가 4:3(640×480 해석)을 보장하는지(ADR 0048 관련).
- **[미확인]** parity와 단위 테스트의 현재 통과 여부. 읽기 전용 제약으로 실행하지 않았습니다.
- **[미확인]** `replay_pilot/TWO_STAGE.md`, `personal/run.py` 세부와 Kafka 경로 `KafkaResults`의 unmeasurable 처리 세부는 정독하지 않았습니다. 판정 규칙은 parity 픽스처로 같다고 간주했습니다.
- **[미확인]** RF 보고서의 신원 미확인(`identity_reviewed: false`)과 안내 라벨이 실제 수행과 일치하는지. 수치는 탐색용으로만 해석해야 합니다.
