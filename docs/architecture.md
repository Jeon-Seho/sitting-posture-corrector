# 아키텍처와 경계

2026-10-31부터 `/dev` 사이클은 [ADR 0046](decisions/0046-base-hold-and-random-hold-length.md)(동작 뒤 기준 측정, 8~15초 랜덤 측정)을, 사이클 선택은 [ADR 0044](decisions/0044-optional-stretch-cycles.md)를 따른다. 기존 이탈·스트레칭 고정 순서 설명보다 우선한다.

서비스 `/`와 로컬 관측 `/dev`는 동일한 Heavy 카메라에서 33점의 원본 프레임을 받는다. 서비스는 기준 자세와 판정을 서버에서 관리하며, `/dev`는 자체 기준과 측정 자료를 탭 메모리에서 관리하고 사용자가 명시적으로 내려받는다. 새 서비스 기준 등록은 이전 IndexedDB 기록을 만들지 않는다. 과거 저장 자료는 [이전 기준 자료 결정](decisions/0022-local-baseline-archive.md)에 남아 있다.

상태: 논리적 경계를 정의했고, [현재 계획서](references/current-proposal-review.md)의 배치 방향을 추가로 참고한다.
구체적인 전송 방식과 실행 환경은 프로토타입 후 ADR로 결정한다.

지금 앱(FE V3, 2026-10-21~)은 DB V2.6·HTTP 계정 v2(토큰 로그인)에 연결하고, 기준 자세는 앱이 측정마다 낸 관절 평균을 측정 시작(S1)에 실으며(2026-12-01 계획 0107, 등록 B1은 2026-12-02 삭제), 측정 중에는 `/realtime`으로 관절 좌표만 보낸다([ADR 0021](decisions/0021-app-sends-information-server-judges.md)). 특징값·점수·판정은 서버가 한다. Kafka 경로는 [계획 0031](plans/active/0031-realtime-kafka-transition.md)이다.

현재 체험용 구현의 초기 선택은 옛 ADR 0002(지금 [ADR 0007](decisions/0007-lite-pose-tracker.md) 1절)에 따라 `frontend/`와 `model/prototype/`를
같은 브라우저에서 실행한다. 영상은 서버에 보내지 않는다. 서비스에는 9점 좌표를 전송한다.
[API 판정 엔진·FastAPI 경계](decisions/0020-single-api-decision-engine.md)에 계정 앱의 서버 판정 모드를 연결했다.
그때는 옛 ADR 0013에 따라 세 특징의 현재−시작 기준 변화량과 품질만 전송했다(지금은 아래 결정 변경).

> **결정 변경(2026-10-11)**: [ADR 0021](decisions/0021-app-sends-information-server-judges.md)에 따라 앱은 관절 좌표(`posture.frames`)만 보내고
> 판정 가능 검사·특징값·점수·시간 판정은 모두 서버가 한다. 로컬 모드와 브라우저 특징 변화량 전송은 [계획 0023](plans/active/0023-frontend-server-only.md)에서 없앤다.
> 이 문서의 "원본 좌표를 보내지 않는다", "로컬 모드", "`serverFeatures.ts`가 변화량을 만든다"는 그 전까지의 현재 동작이다.
> 판정은 DevOps Kafka 경로(추론 → 판정기)가 한다. 앱은 BE가 만드는 입출구 서버(`auth`·`api`·`ws`, 아키텍처 v5) 하나와 통신한다([FE 제안서](design/fe/fe-server-proposal.md) 2장).

```text
카메라 → 랜드마크 → 측정 품질 → 정규화 → 개인 기준 변화량 → 시계열 추론
                         ↓                                  ↓
                    측정 불가                         버전 있는 출력 계약
                                                            ↓
                                                상태 표시 / 지속시간 알림
                                                            ↓
                                                  세션 통계 API → 저장
```

| 디렉터리 | 소유 책임 | 경계 |
| --- | --- | --- |
| `model/` | 포즈 어댑터, 품질, 특징, 보정, 추론, 연구 평가 | 화면·DB에 직접 의존하지 않음 |
| `frontend/` | 카메라 UI, 등록 흐름, 상태 표시, 알림 전달, 대시보드 | AI 내부 특징을 재해석해 자체 분류하지 않음 |
| `backend/` | 계정·설정·세션·기록 API, 시간 사건 판정·유효 시간 집계, 추론 연결 | 분류·개인 보정 로직을 중복 구현하지 않음. 시간 임계값 비교는 `engine/DecisionRules`에만 있음 |
| `database/` | 스키마, 마이그레이션, 보존/삭제 규칙 | 앱이나 모델 코드를 호출하지 않음 |
| `contracts/` | 경계를 넘는 데이터 구조와 합성 예제 | 어떤 프레임워크에도 의존하지 않음 |

`model/`은 코드의 책임 경계이며 반드시 서버에서 실행한다는 뜻은 아니다.
현재 계획은 React/TypeScript 클라이언트에서 MediaPipe 키포인트를 추출하고 필요한 특징을 추론 서비스에 전송하며,
Spring Boot는 사용자·세션·기록 서비스를 담당하는 방향이다. Python/LSTM 추론 서비스와 사용자 관리 서비스는 분리한다.
앱(FE V3, 2026-10-21)은 관절 9개 좌표를 `/realtime`에 보내고(10/21 0.5초 구간, 2026-10-27부터 프레임마다), 특징값·점수·판정은 서버가 한다([ADR 0021](decisions/0021-app-sends-information-server-judges.md)).
기준 자세는 앱이 측정할 때마다 관절 9개 3초 평균을 내서 S1에 싣고, 서버는 측정 동안 메모리에만 둔다([ADR 0021](decisions/0021-app-sends-information-server-judges.md), [ADR 0055](decisions/0055-baseline-per-measurement.md), [계획 0107](plans/active/0107-baseline-memory-only.md)). 예전(v1) 개발 흐름의 브라우저 특징 변화량(`model/prototype/serverFeatures.ts`)과 앱의 머리·고개 돌림 판정은 2026-10-22 지웠다.
학습 모델·배포 런타임과 품질/정확도 검증은 후속 결정이다.
원본 영상은 가능한 한 기기 안에서 처리한다. 추론 위치를 정할 때 기기 성능·지연·데이터 이동을 함께 검토한다.
새 서버 흐름의 지속시간·회복·재알림 판정은 API의 판정 엔진 한 곳에서 수행한다. Spring Boot API는
검증·전달·저장·조회, FastAPI는 현재 추론 점수를 담당한다. [관측/사건/조회 계약](../contracts/README.md)을 사용한다.
서비스 `/`는 서버로 측정하고(`frontend/src/features/session/live/`) 서버가 보낸 사건·요약만 표시한다. 로컬 시간 엔진은 없다(2026-10-21).
`/api` 개발 프록시는 loopback으로만 연결한다. Compose는 Nginx가 내부 API로 proxy하고(실시간 채널은 WebSocket) DB·추론은 host port를 열지 않는다.
현재 FastAPI는 규칙 기반 특징 점수이고 학습 모델이 아니다. [실행·검증·한계](../backend/README.md)를 따른다.

시간 정책의 현재 합의는 [ADR 0020](decisions/0020-single-api-decision-engine.md)를 따른다.
기본 최초 알림 3초·복귀 3초·같은 사건 재알림 60초, 중단 후 새 사건과 제외 시간,
세션 시작 시 설정 고정/다음 새 세션 적용을 서버 구현에 유지한다(앱은 설정값을 S1 `policy`로 보낸다).
개발용 특징·관측 구간 계약은 ADR 0020 3절(옛 0013)이며 실제 품질 임계값·카메라 시점·장치 성능은 검증 전이다.

## 의존성과 변경 원칙

- 소비자는 공개 계약을 통해 연결하고 다른 컴포넌트의 내부 파일을 직접 가져오지 않는다.
- 계약 변경 → 예제/검증 갱신 → 생산자·소비자 수정 순으로 진행한다.
- 연구·학습 경로와 실시간 추론 경로를 분리한다. 노트북을 서비스 실행 진입점으로 사용하지 않는다.
- 실제 코드가 생기면 언어에 맞는 import/lint 경계 검증을 추가한다. 현재 하네스는 의존성 경계를 정적으로 검사하지 않는다.
- 팀 공통 문서에는 결정과 근거를 기록하고, 일시적인 도구 출력이나 긴 작업 대화는 넣지 않는다.

## 기존 프론트 통합 예외

[옛 ADR 0003](removed-docs.md)의 예외(`frontend/src/lib/engine.ts`가 로컬 모드 시간 정책을 실행)는 2026-10-21 [ADR 0021](decisions/0021-app-sends-information-server-judges.md)로 끝났다. `lib/engine.ts`에는 기록·설정 타입만 남았다. 기존 연구용 특징 계산은 `model/prototype/legacyPose.ts`에 격리하며 서비스 판정에 사용하지 않는다.

## 파일럿 파일 수집

공통 카메라의 `modelLoader.ts`는 Heavy 모델을 GPU 우선으로 불러오고 실패 시 CPU로 전환한다. `frameLoop.ts`는 Pose 0~32번의 image/world 원본 좌표와 측정 가능 여부를 전달한다. 서비스는 9점만 서버에 보내며 `/dev`는 전체 좌표를 로컬 내보내기에 사용한다. [기존 MediaPipe 연구 모듈](../frontend/src/features/mediapipe/README.md)은 실험 코드에 남아 있다.
`useCollection`은 명시적 시작 후 준비 시간을 제외한 관측만 최대 10Hz로 버퍼링한다.
안내 과제·실제 자세·재석 상태를 분리하고 촬영 후 자기 보고 검토를 거쳐 v3 CSV로 내보낸다. 앱 판정·특징·품질 판정 열은 없으며 품질은 ML 자료 준비에서 좌표로 확인한다.
전용 수집 화면(사용자 표시명 `자세 데이터 수집`, 코드상 `CollectionPage`)은 교정 알림을 실행하지 않는다. `자세 등록`은 별도 기준 등록 탭이다. 영상·음성 저장/업로드는 없다.

기존 연구 자료 준비는 `model/analysis/dataset/`에서 v1/v2 CSV의 hash·소유권·기준 등록을 검증한다. 특징·규칙 열을 뺀 현재 v3는 아직 이 도구의 입력으로 지원하지 않는다.
명시적 참여자 분할을 먼저 만들고 실제 시각의 연속 구간별로 시간 창을 생성한다.
기준 등록 자료는 개인 보정용으로 별도 출력하며 평가 창이나 전역 학습 자료에 합치지 않는다.
저품질·미검토·전이·누락 경계 양쪽을 연결하거나 보간하지 않는다. 실제 자료와 manifest는 Git 제외/외부 위치에 둔다.
도구는 변환기를 맞추거나 모델을 학습하지 않는다.

사용자가 선택한 [본인 자세 실험](research/personal-pilot-training.md)은 `model/analysis/personal/`의 별도 오프라인 학습 경로다.
한 사람의 촬영 회차를 나눈 뒤 delta 특징의 시간 요약·학습 전용 증강·softmax 분류를 실행한다.
다른 참여자의 성능을 평가하는 준비 도구/프로토콜과 구분하며 개인 실험의 가중치를 서비스에 자동 연결하지 않는다.
스케일러·증강 통계는 원본 학습 자료만, 모델 선택은 검증 촬영만 사용하고 확인용 촬영은 선택 뒤 평가한다.
원본·실제 분할 manifest·가중치는 Git 제외 경로에 둔다.

## MySQL 영구 모드

[계정 API](removed-docs.md)와 [MySQL 결정](decisions/0020-single-api-decision-engine.md)을 따른다.
인증은 access·refresh 토큰([ADR 0031](decisions/0031-jwt-access-refresh-login.md), 2026-10-27)이고 소유자는 서버 인증 주체에서 얻는다.([ADR 0020](decisions/0020-single-api-decision-engine.md)).
진행 중 판정 상태는 API 메모리에 있고, 확정된 사건은 처리 직후, 종료 요약·제외 구간은 종료 때 짧은 트랜잭션으로 저장한다.
일별 통계(`daily_stat`)는 API가 읽기만 하고 Spark J2가 매일 00:00에 전날(KST)을 집계하도록 설계했다.
탈퇴는 API가 접수만 하고(철회 없음), 30일 유예 뒤 최종 삭제는 Spark J3가 매일 04:00에 하도록 설계했다.
배치의 구현 상태는 [DB 안내](../database/README.md)의 11장을 참고한다.
API를 재시작하면 진행 중 세션은 복구하지 않고 `SESSION_LOST`로 알린다. 그래서 API는 한 인스턴스로 실행한다.

앱의 가입·로그인은 2026-10-22부터 항상 BE `/auth`다(스위치 없음, [프론트 안내](../frontend/README.md)). 아래는 계정 API의 서버 쪽 경계다.
기록은 오늘 것까지 서버 R1 하나로 보고, 앱은 R1 값을 메모리에만 두며 측정 결과를 이 기기에 남기지 않는다. 서버 확인 없이 끝난 측정은 앱이 켜진 동안 R1·S4로 확인한다([ADR 0027](decisions/0027-today-records-from-collected-server-results.md), [연동 명세 4.5](design/fe/api-ws-spec.md#45-기록통계-r1r1bt1)). 서버 통계(T1)는 아직 없다.
로그아웃/인증 변경은 카메라와 처리/UI를 중단하고 다른 계정으로 요청을 전송하지 않는다.
탭을 닫은 뒤 기기 간 활성 측정 찾기와 실제 카메라 기준 복원은 후속 제품 설계 대상이다.
앱이 붙을 서버는 BE 입출구 서버(REST `/auth`·`/workspace`·`/sessions`·`/records`, WebSocket `/realtime`, DB V2.6)이고 앱 쪽 규칙은 [연동 명세](design/fe/api-ws-spec.md)다.

마이그레이션은 [database](../database/README.md), 실행/내부 토큰/배포는 [infra](../infra/README.md),
연구 export와 분석 시스템은 [아키텍처 v5.6 스택별 역할](design/architecture_v5.6_stack_roles.md)(DevOps)이 소유한다.
실시간 채널(`/realtime`, [WebSocket](../contracts/realtime/realtime-ws.schema.json))은 서비스 전달용이며 Kafka 분석용 export가 아니다.
FE V3는 2026-10-21 v2로 넘어갔고, 서버의 `/v1/realtime`은 2026-10-26 지웠다. Kafka 경로는 [계획 0031](plans/active/0031-realtime-kafka-transition.md)이다.

## 프론트 진입과 로컬 저장

앱은 시간을 세거나 날짜를 나누지 않는다. 오늘이 며칠인지는 서버 시각으로 정하고, 자정에 측정을 나누는 것은 서버다([ADR 0029](decisions/0029-midnight-cut-and-server-time.md)). 기록·달력은 R1 기록을 시작 시각의 KST 날짜로 묶는다.

프론트 앱 조립은 `frontend/src/app/ServiceApp.tsx` 하나다. 별도 연구 앱(`?research=1`)은 [ADR 0008](decisions/0008-single-app-entry.md)에 따라 통합했다.
로컬 `/#collection`은 개발자 계정 로그인 후에만 열리는 CSV 수집 진입점이며 계정 API 인증을 우회하지 않는다.
[ADR 0017](decisions/0017-desktop-app-shell-and-redesign.md)에 따라 카메라는 일반 화면 이동에도 유지하고
Electron 앱은 frame 없는 always-on-top 자식 창에 React portal로 기존 스트림을 미리보기한다. 브라우저 PiP API는 사용하지 않고, 웹은 작은 창과 PiP를 제공하지 않는다(2026-10-26). 명시적 종료·로그아웃·인증 변경은 해제한다. 결정은 [ADR 0017](decisions/0017-desktop-app-shell-and-redesign.md), 구현은 [계획 0057](plans/active/0057-native-camera-window-and-design-review.md)(lellon0403, develop PR #64). 웹은 다른 탭에 가도 측정이 이어진다(프레임 타이머를 Worker로).
CPU 추론은 지원 환경에서 별도 classic Worker로 옮겨 메인 스레드의 화면 처리를 유지한다. Worker 초기화 실패 시 로그를 남기고 기존 CPU 경로를 사용한다. 영상 프레임은 기기 안에서 ImageBitmap으로 전달하고 처리·취소 후 해제한다.
미리보기 유지와 수집은 구분하며 탭/수집 화면 이동의 촬영 중단 규칙을 유지한다.
프로필·세션 저장/복구·측정 화면·기록 조회·저장 검증은 `frontend/src/features/`로 나눴다.
API는 account/session/engine/workspace/realtime 경계로 구현한다.
Python 추론은 app/schemas/service/routes, 개발 도구는 CLI/작업/런타임/시험 프로세스 책임으로 구분한다.
구조와 수정 경로는 [코드 지도](code-structure.md)를 따른다. 이 분리는 기존 UI·계약·시간 정책을 바꾸지 않는다.
프로필·판정 기준·측정·기록은 서버가 기준이다(W1·W2·S1·R1). 기준 자세는 측정할 때마다 찍어 S1에 싣고 서버는 측정 동안만 둔다(계획 0107). 브라우저 localStorage에는 테마·카메라·추적 속도 같은 화면 설정, 예시 기록 표시 여부, 프로필 사본만 둔다. 시험 전용 로컬 로그인이 쓰는 계정·설정 키(`features/storage/types.ts`의 `posegood.*`, 11/18 전 `posegood.v2.*`)는 [FE 제안서](design/fe/fe-server-proposal.md) 할 일 3에서 지운다.
[수집 v3 규격](research/guided-collection-v2.md)을 따른다. 스켈레톤 평활화는 UI 전용이다.

`serviceStore`는 읽기/쓰기 전에 요약·사건·전체 Machine의 수치와 구조를 검사한다.
읽기 실패 시 원본을 유지하고 UI는 변경을 차단한다. Web Locks의 `posegood.writer`를 가진 탭만
프로필·설정·측정 요약을 변경하며 다른 탭은 조회한다. 잠금 미지원 환경은 변경을 허용하지 않는다.
중간 저장의 선택 필드 `savedAt`은 복구 가능한 마지막 벽시계 시각이고, 종료 기록의 선택 필드 `rules`는
실제 적용 규칙이다. 기존 완전한 기록과 중간 저장은 호환된다. 서버 중간 기록에는 고정 기준·장치/영상 크기,
서버 확인 snapshot과 미확인 요청 하나를 저장하며 재전송 후 정리한다. 영상·원본 좌표는 저장하지 않는다.
완료 기록의 선택 필드 `server`에는 모델/기준 ID·종료 확인 여부와 원래 사건/통계 snapshot을 보관한다.
표시용 투영과 원래 snapshot이 일치하는지도 검사한다. 서버 유실 시 종료 성공으로 만들지 않고 명시적 요약 보관을 제공한다.
기준은 연결 내 임시 수집이 완료된 때 교체하고 취소 시 기존 기준을 유지한다. 영구 기준 버전은 미구현이다.

기록 상세는 로컬 요약과 원래 서버 사건/통계를 읽어 표시한다. 서버 종료 미확인 자료의 열린 사건을 실제 복귀/종료로 바꾸지 않는다.
예전 처음/최근 비교의 조건 표시는 구간별 기록의 출처·설정·모델·기준과 누락 정보를 사용했다. 해당 비교 칸은 2026-10-14에 제거됐다([프론트 안내](../frontend/README.md)). 2026-10-22 결정에 따라 모델명·모델 버전·특징 버전은 내부 관리용으로 유지하고 실제 서비스 화면에는 표시하지 않는다([내부 관리 기준](../contracts/README.md#모델명특징-버전의-내부-관리)). 내부 정보 보관과 화면 비표시는 기존 합산/제외 정책을 바꾸지 않는다.

탈퇴·서버 미확인 요약 보관은 공통 native dialog를 사용한다. 취소에 초기 초점을 두고 배경 조작을 막으며,
키보드 이동을 창 안에 유지한다. DOM 변경 후 실행 버튼 또는 새 화면의 주영역으로 초점을 돌린다.

## 합성 브라우저 검증 경계

구형 종합 브라우저 검사는 2026-10-29 제거했다. 테마·JWT·자정 수동 브라우저 점검의 직접 명령은 [품질 기준](quality.md#명시적으로-실행하는-검증)을 따른다. 자정 점검은 준비된 시험 API·DB와 Vite에 연결해 날짜별 보관·기록 조회·화면 표시를 확인한다. 카메라 입력과 측정 경과 시간은 합성이며 서버가 보낸 시작 시각을 기준으로 날짜를 나눈다. 기본 `make check`에는 브라우저 실행이 없다.
`browser-smoke` 개발 serve 모드에서만 앱의 카메라 hook을 `features/testing/`의 합성 입력으로 연결한다.
앱의 저장·복구·화면·서버 컨트롤러는 실제 구현을 사용한다. 일반 개발·preview·프로덕션 빌드에서는
합성 카메라를 선택하지 않으며 테스트 입력은 실제 영상·랜드마크나 카메라 권한을 사용하지 않는다.

구형 서버 benchmark도 같은 정리에서 제거했다. 기존 측정 기록은 당시 환경의 기록이며 현재 카메라 FPS·배포 성능 검증을 뜻하지 않는다.

## 로컬 관측과 연구 경계

별도 [웹캠 모델·규칙 비교](../model/analysis/live_comparison/README.md)는 비공개 파일럿 가중치와
로컬 Pose 관측으로 연구용 창 점수를 비교한다. 서버 서비스·알림 엔진과 분리된 loopback 도구이며,
영상은 브라우저에서 처리하고 9개 2D 점은 로컬 비교 세션의 휘발성 메모리에서만 사용한다.

2026-10-26의 [개발 경로 통일](decisions/0042-unified-dev-observation-route.md) 이후 `/dev`는
`ObservationLab`만 조립한다. 아래 기존 예측 실험실·수집·모델 비교 관련 설명은 보존된 연구 모듈의
경계이며 현재 `/dev` 진입에서 실행하지 않는다. 관측의 현재 수집/리플레이 경계는 이 문서 끝을 따른다.

`#forecast`와 `/dev`는 서버 없이 예측·기준 거리/시간 규칙을 비교하는 별도 연구 화면이다.
코어는 `model/prototype/forecast.ts`, UI 연결은 `features/forecast/`에 두며 기존 서비스·CEP 출력에 영향을 주지 않는다.
Panoptic→MediaPipe 근사 입력 대응의 한계와 실험 설정은 [ADR 0025](decisions/0025-local-forecast-experiment.md),
내부 출력은 [실험 계약](../contracts/forecast-experiment.v1.md)을 따른다.

`/dev`는 `features/developer/`에서 독립 다크/라이트 테마·큰 카메라·구도 안내/자동 기준 등록·수치 집계·현재 탭의 실험 기록을
제공한다. 기본 단순 예측은 가중치 없이 작동하고 LSTM만 실제 모델을 요구한다.
`model/prototype/developerGuidance.ts`의 연구용 구도 기하를 별도로 소비하며, live/reference 가이드
좌표는 표시용 메모리에만 둔다. 일반 서비스는 개발자 모듈을 가져오지 않고 공통 카메라 관측만 재사용한다.
명시적 합성 데모는 같은 코어를 사용하되 실제 관측과 출처를 분리한다. 원본 영상·좌표를
저장/전송하지 않으며 [개발자 실험실](design/developer-lab.md)의 메모리·다운로드 경계를 따른다.

### `/dev` 정상 구간 수집과 관측 기반 알림 (2026-10-14)

[최신 ML 계획](ml/current-plan.md)과 [ADR 0028](decisions/0028-normal-only-developer-model.md)에 따라
정상 구간 수집을 일반 서비스 및 진단 내보내기와 분리한다. 명시적으로 수집한 좌표를 사용자 확인 후
별도 JSON으로 내보내며, 자동 저장/업로드는 없다. 개인 정상 범위 fitting은 `model/prototype/normalPosture.ts`,
수집·표시는 개발자 모듈이 담당한다. 학습한 정상 중심과 허용 폭을 고정한다. 같은 추출기의 새 등록 중앙값을 비교해 정상 범위 밖 후보는 등록하지 않는다.
정상 범위 또는 기본 거리와 지속시간이 기본 알림 경로이고 LSTM은 보조 비교다.
새 관측 모드는 예측 시간축과 실제 관측을 분리하여 예측 준비가 유효한 룰 알림을 차단하지 않는다.
표시 평활화는 원본 수집·등록·판정 입력을 바꾸지 않는다. 실제 사람에 대한 정상성·정확도 검증은 후속이다.

[ADR 0029](decisions/0029-automatic-normal-labels-and-forecast-display.md)에 따라 `/dev`는 등록 기준 거리 선택 기준 이하(기본 6%, 0.5/3/6% 선택)의
새 실측을 최대 10Hz로 자동 수집한다. `정상자세(자동)`은 규칙이 붙인 임시 라벨이며 수동 30초의
`정상자세(수동)`·자기 보고 확인과 분리한다. 자동 자료의 원본 좌표·등록 기준·구간 경계는 별도 메모리 버퍼와
수집 내보내기에만 둔다. 자동 자료를 개인 프로파일에 적용하거나 서비스 서버로 전송하지 않는다.
실제 예측 13점과 입력 좌표는 표시용 상태로만 제공하며 진단 내보내기에서 제외한다.
카메라 보정 없는 world→영상 직접 투영 대신, 정규화 모델 좌표의 전면·측면 도식으로 예측 방향을 보여준다.

### MediaPipe 재학습 연결

수집 JSON은 [별도 로컬 학습 도구](ml/mediapipe-training.md)에서 검증하고 참여자 단위로 분할한 후 시간 창을 만든다.
연구용 PyTorch LSTM 출력 `forecast-weights-v2`는 `/dev`가 실제 카메라 추출기 ID를 확인한 뒤 소비한다.
기존 Panoptic v1 경로와 일반 서비스는 그대로 유지한다. 자세 판정 성능과 의료적 정상 여부는 이 연결로 검증되지 않는다.

### /dev 얼굴 전용 비교

`features/developer/face/`는 별도 Face Worker와 현재 탭의10초 비교 집계를 소유한다.
공식 얼굴 모델·WASM과 번들 Worker는 준비 스크립트가 Git 제외 로컬 자산으로 생성한다.
같은 카메라 스트림의 프레임 한 장만 동시에 복사하며 Worker에서 얼굴을 추출한다.
Face의 상대 깊이를 Pose world좌표에 섞지 않는다. 기존 알림·정상 수집·LSTM39D는Pose 원본이며
Face 좌표/영상/비교 표를 서비스 API·진단 export로 보내지 않는다.
[얼굴 추적 결정](decisions/0037-developer-face-landmarker.md)과 [자료 적용 경계](ml/face-and-public-data.md)를 따른다.

### 관측 비교의 기준 등록과 수집 구간

`/dev`는 카메라 연결 후 사용자의 시작 확인을 받아 기준 8초를 진행한다. 기준 엔진의
시간 옵션은 이 소비자만 8초로 지정하며 다른 경로의 기본 2초를 유지한다. 자동/수동 안내와
측정 구간만 수집하는 CSV v3는 [ADR 0040](decisions/0040-observation-guide-modes.md)을 따른다.

사용자 요청으로 별도 [키포인트 리플레이](decisions/0041-observation-keypoint-replay.md)를 제공한다.
관측 화면의 유한 메모리와 명시적인 JSON 다운로드/불러오기만 사용한다. 모든 안내 단계의 Pose
33점 image/world와 시각·품질 결측·단계 문맥을 보존하며 영상·자동 저장/업로드는 없다.
리플레이는 실제 카메라·관측 엔진·CSV·서비스·학습 파이프라인을 호출하지 않는다.
