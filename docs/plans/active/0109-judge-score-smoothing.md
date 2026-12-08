# 0109 판정 전 점수 평활

- 상태: in_progress (2단계 BE 구현, 3단계 평가 도구 끝. **12/08 기본 0.5초 임시값으로 켬** — 실제 자료 평가·ADR 0056 전)
- 담당: BE(김유진) 구현, ML τ 평가, FE 화면 확인, DevOps 설정
- 시작일: 2026-12-08
- 브랜치: `feature/repo-judge-score-smoothing`
- 관련: [ADR 0020](../../decisions/0020-single-api-decision-engine.md) 2절 시간 정책, [ADR 0054](../../decisions/0054-frame-rf-service-inference.md) RF 점수, [ADR 0005](../../decisions/0005-score-visuals.md) 화면 평활화, [계획 0103](0103-kafka-frame-rf-integration.md)

## 문제와 완료 기준

판정기는 프레임마다 RF 점수를 정책 `threshold`(기본 0.7)와 바로 비교하고, 반대 상태 구간이 **한 장만** 와도 이탈·복귀 연속 시간을 0으로 돌린다.
같은 자세에서도 RF 점수가 0.7 근처에서 오르내리면 3초 확정이 끊겨 알림이 늦거나 나지 않고, 앱의 good/bad도 자주 바뀐다.
기존 평활화는 모두 화면 표시용이라 판정에는 영향이 없다.

- **목적(2026-12-08 확정): 판정까지 평활.** 평활 점수로 `threshold` 비교·3초 확정·복귀·재알림을 하고, 앱 `observation`의 `posture`·`collapse_probability`도 그 값이다.
- 완료 기준(2단계): 두 판정기(처리 서비스 `SessionJudge`, API `SessionEngine`)가 같은 평활 규칙으로 같은 결과를 내고(공용 `judge-cases.json`),
  기본값(τ = 0)에서는 지금과 결과가 같다. 평활 상태가 Redis 스냅샷으로 이어지고, 예전 스냅샷도 복원된다.
- 완료 기준(전체): τ를 재생 평가로 정해 ADR 0056에 기록하고, 서버에서 켠 뒤 종단 간·앱 화면으로 확인한다.

## 범위와 제외

- 바꿈: 처리 서비스 판정기(`judge/ScoreSmoother`·`SessionJudge`·`JudgeRegistry`·`application.yml`), API 판정 엔진(`engine/ScoreSmoother`·`SessionEngine`,
  `session/SessionService`, `application.properties`), 공용 판정 사례 `contracts/realtime/parity/judge-cases.json`, 서버 compose·`env.example`, 관련 문서.
- 그대로: 추론 서버(`model/inference`, 상태 없이 프레임마다 계산 — 계획 0084 12번), Kafka 토픽·메시지 형식, DB 스키마, 앱 → 서버 메시지, 앱 코드.
  `posture.inference`와 HDFS `features.jsonl`의 점수는 **원점수**로 남는다.
- 제외: τ 결정(3단계, ML 재생 평가), 측정 불가 뒤 사건이 끊겨 새 알림이 다시 나는 문제(ADR 0054 결과와 한계).

## 계산

```text
α = 1 − exp(−Δt / τ)          Δt = end_ms − start_ms (앱 촬영 시각 기준 구간 길이)
s = s_직전 + α × (p − s_직전)   p = 이번 구간 원점수, s = 판정에 쓰는 평활 점수
```

- 과거 값만 쓴다(미래를 쓰는 중앙 이동평균 금지 — [ML 재구성 계획](../../ml/rebuild-plan.md)). 점수가 같으면 프레임 간격과 상관없이 같은 시간 동안 같은 만큼 섞인다.
- 비어 있으면(세션 처음, 비운 뒤) `s = p`. 측정 불가·휴식·자리 비움·누락(`missing`)·순번 끊김(`missing_sequence`)·종료에서 비운다(판정기의 `interrupt`와 같은 곳).
  측정 불가 구간을 정상·이탈 점수로 메우지 않는다.
- `τ = 0`이면 `s = p`라 지금과 같다.
- 늦어지는 시간: 이탈(a → b) `τ·ln((b − a)/(b − T))`, 복귀(b → a) `τ·ln((b − a)/(T − a))`. 0.7에 더 가까운 쪽으로 갈 때가 더 늦다.
  예: τ 1초, 0.2 ↔ 0.9면 이탈 1.25초·복귀 0.34초. 판정이 구간 단위라 최대 한 구간 더 늦다.

## 작업 단계

1. [ ] 공지와 합의: 목적(판정까지, 12/08 확정)·위치·observation 점수 의미 — FE·ML·DevOps. 허용 지연(이탈·복귀) — 팀장·FE
2. [x] BE 구현(이 브랜치) — 아래 「결정과 진행 기록」. 처음엔 기본 꺼짐(τ 0)으로 넣었고 12/08 기본 0.5초 임시값으로 켰다
3. [ ] τ 정하기(ML + BE): 개발 참여자의 참여자 단위 out-of-fold RF 점수로 방향별 튐 길이·점수 수준을 재서 범위를 정하고(아래 한계 `τ ≥ D / ln(|s₀ − q| / |T − q|)`,
   위 한계 `τ ≤ 허용 지연 / max(이탈 식, 복귀 식)`, 0.2~1.5초), 후보를 재생해 조건을 통과하는 가장 작은 τ. 시험 참여자는 고른 뒤 한 번만 확인.
   운영 가중치 `frame-rf-100x`는 전체 자료로 학습해 같은 사람을 채점하면 덜 흔들리므로 쓰지 않는다. 기존 `holdout_100.py`는 코드 해시 검증 때문에 고치지 않고 새 모듈에서 가져다 쓴다.
   - [x] 평가 도구 `model/analysis/frame_pilot/smoothing.py`(`scores`·`evaluate`, 실행법은 [frame_pilot README](../../../model/analysis/frame_pilot/README.md))와 합성 시험 `tests/test_model_frame_smoothing.py` 15건(12/08)
   - [ ] 비공개 v8 카탈로그로 실행(자료가 있는 ML 쪽). 이 PC에는 v8 카탈로그·교차 검증 결과가 없다(바탕 화면의 재생 파일 1개는 `observation-keypoint-replay-v1` 형식이라 이 학습 경로가 읽지 않음)
   - [ ] 허용 지연(`--allowed-delay-ms`)과 뒤집힘 감소 목표(`--min-flip-reduction`)를 팀이 정한 뒤 선택, 시험 참여자 한 번 확인
4. [ ] ADR 0056(τ·근거)으로 임시값 0.5초를 정식 값으로 바꾸기, 격리 Kafka 종단 간 확인
   - [x] `tools/platform/integration_test.sh`가 처리 서비스 `GET /judge/status`의 `smoothingMs`를 읽어, 0이면 기존 시각(8000·68000·78000ms)을 그대로,
     0보다 크면 범위(확정 ≥ 8000·재알림 = 확정 + 60000·복귀 ≥ 78000, 저장은 확정 − 시작 = 3000)로 비교한다(12/08). 평활은 확정·복귀를 늦출 수만 있다
5. [ ] 앱 화면 확인, 운영 원점수(`posture.inference`)로 τ 재점검

## 결정과 진행 기록

| 항목 | 결정 |
| --- | --- |
| 위치 | 판정 단계(두 판정기). 세션 상태·`t_ms` 시간 축·Redis 스냅샷이 이미 있다. 추론 서버는 local HTTP에 세션 상태를 둘 곳이 없고 Kafka 파티션 재배정 때 상태를 잃는다 |
| 앱 점수 | `observation.collapse_probability`·`posture`는 판정에 쓴 평활 점수(필드·형식 그대로, 의미만 바뀜). 화면 good/bad와 알림이 어긋나지 않게 |
| 설정 | 처리 서비스 `judge.smoothing-seconds`(`JUDGE_SMOOTHING_SECONDS`, 초 — 기존 `hold-seconds`와 같은 방식). API `posegood.realtime.score-smoothing`(`POSEGOOD_SCORE_SMOOTHING`, Duration — `max-session-duration`과 같은 방식). 음수는 기동 실패. DB 정책·`session_started.policy`에 넣지 않아 migration·Kafka 계약 변경 없음 |
| 기본값 (12/08 변경) | 처음 커밋은 0(꺼짐). **12/08 사용자 결정으로 0.5초(`0.5`·`500ms`) 임시값으로 켰다.** 근거는 평가 전 가정 점수(0.2 ↔ 0.9)로 이탈 약 +0.63초·복귀 약 +0.17초, 0.8 → 0.5 튐 약 200ms까지 무시. 검증된 값이 아니며 ADR 0056(재생 평가)에서 바꾼다. 0으로 되돌리려면 서버 `.env`에 `JUDGE_SMOOTHING_SECONDS=0`·`POSEGOOD_SCORE_SMOOTHING=0ms`. 개발용 `compose.yaml`의 `api`에도 `POSEGOOD_SCORE_SMOOTHING`을 넘기게 했다 |
| 자정 새 세션 | API는 이전 세션 엔진의 τ를 그대로 쓴다. 새 세션은 평활 상태가 빈 채 시작한다 |
| Redis 스냅샷 | `smoothing_ms`·`smoothed_score`를 **선택 칸**으로 추가, 형식 번호(1)는 그대로(D-39 `excluded`와 같은 방식). 예전 스냅샷은 설정의 기본 τ로 평활 상태가 빈 채 이어가고, 예전 판정기는 모르는 칸을 무시한다. 형식 번호를 올리면 배포 때 측정 중 세션을 복원하지 못한다 |
| 관리 API | 처리 서비스 판정기 조회에 `smoothing_ms`, 상태에 `smoothingMs` |
| 평가 도구 (3단계) | 계획의 「`__main__` 하위 명령」 대신 `holdout`처럼 모듈 자체 명령(`python -m model.analysis.frame_pilot.smoothing`)으로 했다. 점수 변환(0.5 → 0.7)은 학습 환경에 서비스 의존성(pydantic)이 없어 같은 식을 옮기고 시험으로 서비스 함수와 같은지 확인한다. 재생은 촬영 하나를 시간 순서로 이은 흐름으로 보고, 0.5초 넘는 틈·같은 과제 안의 조각 끊김에서 판정기처럼 비운다(과제가 바뀌는 곳은 이어진 것으로 봐서 이탈·복귀 지연을 잴 수 있게) |
| 공용 사례 | `judge-cases.json`에 사례 4개(`smoothing_ms` 칸, 없으면 0): 한 장 튐이 이탈 연속을 끊지 않음(τ 1초, 확정 5200ms)과 같은 입력의 τ 0(튐에서 다시 세어 6100ms), 측정 불가·누락 뒤 원점수로 다시 시작, 길이가 다른 구간(33·50·100·17ms, τ 0.5초) |

- 공용 사례 기대값은 판정 규칙을 따로 옮긴 Python 계산으로 만들었다. 그 계산은 기존 6개 사례의 기대값도 그대로 냈다(저장소에 넣지 않은 일회성 확인).

## 검증 결과와 남은 한계

- `python tools/dev.py check-backend` 통과(2026-12-08): API 시험 223건(MySQL 33건 건너뜀), 처리 서비스 80건, Checkstyle·JAR 빌드.
  새 시험: `ScoreSmootherTest`(공지 예시 값·α 표·같은 점수의 시간 불변성), `SessionEngineTest`의 평활 점수 판정·`live()` 값, 두 동등성 시험의 사례 10개(처리 서비스는 관측마다 스냅샷 복원 포함),
  `JudgeRestoreTest`의 평활 상태 복원·예전 스냅샷 복원. Checkstyle 경고는 Windows 체크아웃의 기존 CRLF·이름 규칙 경고뿐이다.
- `python tools/dev.py test` 통과(2026-12-08, `PYTHONUTF8=1`): unittest 270건(12건 건너뜀), Kafka 추론 pytest 35건. 콘솔 인코딩을 맞추지 않으면
  Windows cp949 콘솔에서 배치 로그 출력이 6건 오류를 내는데, 이번 변경과 무관한 실행 환경 문제다.
- 3단계 도구: `python tools/dev.py test` 통과(2026-12-08, `PYTHONUTF8=1`): unittest 285건(12건 건너뜀, 새 15건 포함), pytest 35건.
  새 시험은 공용 판정 사례 5개(평활 3개 포함)의 사건 시각이 Python 판정 재생과 같은지, out-of-fold 학습에 채점 대상·시험 참여자가 들어가지 않는지, 출력이 저장소 안이면 거부되는지 확인한다.
- 실행하지 않음: FE 검사(앱 코드 변경 없음), MySQL 통합, 격리 Kafka 종단 간, 앱 화면, **실제 참여자 자료로 τ 평가**(자료 없음).
- 기본값 0.5초로 켠 뒤(12/08): 별도 작업 폴더에서 `backend/gradlew build` 통과(API 223건, 처리 서비스 80건 — 단위 시험은 τ를 직접 넘겨 기본값과 무관),
  MySQL 통합 `-Pmysql-integration` 33건(`MySqlIntegrationTest` 16·`AccountMailIntegrationTest` 8·`PasswordResetMySqlIntegrationTest` 9) 통과 — 설정 기본값을 쓰는 실시간 시험 포함.
  unittest 285건(12건 건너뜀) 통과, `docker compose -f compose.yaml config` 통과, `integration_test.sh`는 `bash -n`과 판정 확인 코드를 합성 결과로 두 모드(τ 0·500ms) 확인. 서버 통합 시험 실행은 하지 않았다.
- τ 0.5초는 검증된 값이 아니다(가정 점수 기준). 실제 RF 점수의 흔들림·지연은 3단계 평가 전에는 모른다. 평활 점수도 보정된 확률이 아니다.
