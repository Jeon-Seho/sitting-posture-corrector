# ML 분석 오케스트레이터 작업 방식

모델 파트의 분석·조사 작업을 Herdr 병렬 작업자로 나눠 수행할 때 메인 오케스트레이터가 먼저 읽는 문서다.
저장소 규칙은 [루트 AGENTS.md](../AGENTS.md)와 [model/AGENTS.md](AGENTS.md)를 그대로 따른다.
이 문서는 작업 진행 방식만 정한다. 분석 결과·결정은 이 문서에 쓰지 않고 `docs/`의 해당 문서에 기록한다.

## 1. 역할

| 역할 | 실행 | 하는 일 |
| --- | --- | --- |
| 메인 오케스트레이터 | Claude Code (Opus) | 작업 범위 확인, 작업자 분할·지시, 진행 감시, 보고서 교차 검증·통합, 사용자 보고 |
| 병렬 작업자 | Herdr 안의 Codex CLI, 모델 **GPT Sol 6.2** (`gpt-6.2-sol`) | 서로 독립적인 분석 하나씩 담당, 근거가 달린 보고서 작성 |

- 추론 수준은 오케스트레이터가 작업 성격에 맞게 정한다. 여러 파일을 따라가는 코드 추적·누수 검토는 `high` 이상,
  단순 검색·목록 정리는 `medium`이 기본이다.
- 작업자가 하는 판단을 오케스트레이터가 그대로 옮기지 않는다. 핵심 주장(특히 "운영에서 무엇이 실행되는가")은
  오케스트레이터가 코드로 직접 다시 확인한 뒤 최종 보고에 넣는다.

## 2. 시작 전 확인

1. 사용자 요청 전체를 받았는지 확인한다. 긴 지시문이 여러 메시지로 끊겨 오면 빠진 절(작업자 정의, 출력 형식 등)을
   추측하지 말고 확인하거나, 추측해서 채운 부분을 보고에 명시한다.
2. `git status --short --branch`로 브랜치와 기존 변경을 확인한다. 기존 변경은 건드리지 않는다.
3. 루트 `AGENTS.md`, `docs/index.md`, `model/AGENTS.md`에서 관련 계약·연구 규칙·활성 계획을 찾는다.
4. Herdr 안에서 실행 중인지 확인한다: `HERDR_ENV=1`. 아니면 Herdr 제어를 하지 않는다.
   명령 문법은 설치된 바이너리를 기준으로 한다(`herdr --skill`, `herdr agent`, `herdr pane`, `herdr tab`).

## 3. 읽기 전용 분석 규칙 (분석 작업일 때)

- 코드·문서 수정, 파일 생성, 리팩터링, 테스트 작성, 모델 재학습, 빌드·테스트 실행(캐시·산출물 생성), git commit/push/checkout/stash를 하지 않는다.
- 허용: 파일 읽기·검색, `git log/show/diff/ls-files`, 파일을 쓰지 않는 짧은 `python -B -c` 검사.
- 발견한 문제는 고치지 않고 근거와 해결 방안을 보고한다.
- 사용자는 모델 파트 담당이다. FE/BE/DB 일반 유지보수는 범위 밖이지만, 모델과 직접 연결되는 데이터 흐름·API 연동은 반드시 본다.
- 기존 문서의 서술을 사실로 가정하지 않고 현재 로컬 코드로 검증한다. 문서와 코드가 다르면 둘 다 인용한다.
- 데이터가 부족하면 정확도·개선 효과를 억지로 계산하거나 확정하지 않는다.
  연속 프레임 수를 독립 표본 수로 보지 않는다(유효 표본은 참여자·촬영 회차 단위에 가깝다).

## 4. Herdr 병렬 실행 절차

작업자는 별도 탭 하나에 2×2 스플릿으로 배치하고, 사용자의 현재 포커스는 옮기지 않는다.

```bash
# 1) 탭과 스플릿 (응답 JSON에서 ID를 읽는다. ID를 추측하지 않는다)
herdr tab create --workspace "$HERDR_WORKSPACE_ID" --cwd "<repo>" --label ML-분석 --no-focus   # .result.root_pane.pane_id = P1
herdr pane split P1 --direction right --cwd "<repo>" --no-focus                                  # .result.pane.pane_id = P2
herdr pane split P1 --direction down  --cwd "<repo>" --no-focus                                  # P3
herdr pane split P2 --direction down  --cwd "<repo>" --no-focus                                  # P4

# 2) 작업자 시작 (GPT Sol 6.2, 승인은 --approve-for-me 자동 검토, 추론 수준은 작업에 맞게)
herdr agent start runtime --kind codex --pane P1 --timeout 90000 -- \
  -m gpt-6.2-sol --approve-for-me -c model_reasoning_effort="high"   # 분석 전용이면 -s read-only
#   modeling / data / integration 도 같은 방식으로 P2~P4에 시작

# 3) 지시 전달 (공통 머리말 + 작업자별 과제를 하나의 텍스트로)
herdr agent prompt runtime "<지시문>" --wait --timeout 60000
```

- Codex 시작 때 업데이트 안내 창이 뜨면 `agent start`가 `agent_not_ready`(blocked)로 끝난다. `herdr agent send-keys <name> esc`로 건너뛰고
  `agent get`이 working/idle이 된 뒤 지시를 보낸다. 작업 중인 Codex에 `agent prompt`를 보내면 다음 입력으로 대기열에 들어간다.
- 팀원이 같은 파일을 고치는 중이면 그 영역 작업자는 멈추고(`send-keys esc`) 사용자에게 담당을 묻는다.
- `agent prompt --wait`의 timeout은 "작업 시작 확인"용으로 짧게 둔다. 분석은 몇 분 이상 걸리므로 timeout 오류가 나도
  다시 보내지 않는다. `herdr agent get <name>`으로 `working`인지 확인한다.
- 진행 감시는 `herdr agent get <name>`의 `agent_status`를 20초 간격으로 확인한다.
  `idle`/`done`은 완료, `blocked`는 승인·질문 대기다. `blocked`면 `herdr agent read`로 화면을 보고, 읽기 전용 범위를 벗어나는 승인은 하지 않는다.
- 작업 중인 에이전트는 `--lines`로 긴 기록을 읽을 수 없다(`agent_not_idle`). 완료 후 읽는다.
- 결과 수집: `herdr agent read <name> --source recent-unwrapped --lines 800`으로 읽고
  `=== REPORT START ===` ~ `=== REPORT END ===` 구간을 잘라낸다. 잘려 있으면 줄 수를 늘려 다시 읽는다.
- 모든 작업자의 보고서를 수집한 뒤에는 오케스트레이터가 만든 작업자 탭을 닫는다(`herdr tab close <tab_id>`).
  작업자 화면은 긴 기록을 다시 읽기 어렵다. 그래서 탭을 닫기 전에 보고서 원문을 모두 확보했는지 확인한다
  (화면 읽기로 부족하면 `~/.claude/projects/<프로젝트>/` 세션 기록이나 Codex 세션 기록에서 마지막 응답을 꺼낸다).

## 5. 작업자 지시문 구성

공통 머리말(모든 작업자에게 동일):

1. 역할: "오케스트레이터가 띄운 읽기 전용 분석 작업자"
2. 3절의 읽기 전용 규칙 전문
3. 서비스 목표: 개인 기준(Baseline) 자세 대비 의미 있는 이탈이 설정 시간 동안 지속되면 경고, 기준으로 돌아오면 정상 복귀.
   기준 자세는 올바르다고 가정, 의료적 교정·절대 자세 분류가 아님, 체형·카메라 위치 차이 대응, 작은·순간 움직임에 과민 반응 금지,
   추적 실패는 `unmeasurable`(정상/이탈로 대체 금지), 잘못된 경고 반복 방지, 모델 복잡성보다 판정 품질 우선.
4. 보고 규칙: 모든 주장에 근거(파일경로:줄번호, 커밋, 수치). [코드로 확인한 사실] / [추론] / [미확인] / [외부 자료] 구분.
   문제마다 심각도(높음/중간/낮음)와 담당(ML 담당자 직접 / 백엔드 담당자 전달 / 프론트엔드 담당자 전달).
5. 출력 형식: 채팅 응답의 한국어 Markdown, 첫 줄 `=== REPORT START ===`, 마지막 줄 `=== REPORT END ===`.
   구성: 핵심 결론(5줄 이내) → 확인한 사실 → 문제 표(번호·내용·근거·심각도·담당·해결 방안) → 개선 제안(우선순위) → 미확인 항목.
6. 확인 질문 없이 끝까지 진행.

### 기본 작업자 분할 (ML 시스템 분석)

| 이름 | 과제 | 중점 경로 |
| --- | --- | --- |
| `runtime` | 운영에서 실제 실행되는 판정 로직 확정(규칙/RF/LSTM), 특징·임계값·지속 시간·복귀·점수·unmeasurable 규칙, 연구 모델과 운영 모델 차이, 중복 구현 일치, 현재 구조 평가 | `model/inference`, `backend/inference`, `backend/api`(engine·session·realtime·policy), `backend/processing`, `compose*.yaml`, `model/pretrained`, `contracts/realtime/parity` |
| `modeling` | 개인 기준 비교 방식 적합성, 특징 충분성, 규칙 vs 프레임 RF vs 2단계 RF vs LSTM, 시간적 판정(평활화·히스테리시스·쿨다운), 임계값 근거와 평가 지표, 개선 방향 우선순위 | `model/analysis`, `model/prototype`, `docs/research/personal-baseline-*`, `docs/research/replay-v8-*`, `docs/ml` |
| `data` | 실제 데이터·참여자 수, 라벨 품질, 프레임 수 vs 독립 표본, 참여자·회차 분포, 학습/검증/시험 분리, 증강 타당성, 과적합·누수, 기존 수치의 의미, 추가 수집 우선순위 | `model/analysis`(dataset·frame_pilot·replay_pilot), `model/pretrained/*/report.json`, `docs/research`, `docs/ml/jisung` |
| `integration` | FE 키포인트 → BE 수신 → 특징 계산 → 추론 → 판정 엔진 → 알림: 모델 서버 호출 여부, 좌표 순서·형식, 특징 계산 위치, 기준 적용 일치, 계약 일치, unmeasurable 전파, 지연·중복·누락, 추론 오류 영향, RF 연결에 필요한 변경 | `frontend/src/features`(mediapipe·camera·session/live), `backend/api`(realtime·session·engine·contract), `backend/inference`, `model/inference`, `contracts`, `docs/design/fe/api-ws-spec.md` |

작업자 사이 범위가 겹치면(예: runtime과 integration) 결론이 서로 다를 때 오케스트레이터가 코드로 판정한다.

## 6. 통합과 최종 보고

1. 네 보고서를 모은 뒤 서로 모순되는 주장, 근거 없는 주장, 수치 주장을 표시한다.
2. 핵심 주장은 오케스트레이터가 직접 코드로 다시 확인한다(예: `git grep`으로 모델 파일 로드 위치 확인).
3. 최종 보고는 문제를 담당별(ML 직접 / 백엔드 전달 / 프론트엔드 전달)로 묶고 심각도 순으로 정렬한다.
4. 사용자가 요청하지 않으면 보고서를 저장소에 파일로 만들지 않는다. 기록이 필요하면 [문서 지도](../docs/index.md)에서 위치를 정해 제안한다.
5. 실행하지 않은 검증, 읽지 못한 경로, 작업자가 확인하지 못한 항목을 명시한다.
