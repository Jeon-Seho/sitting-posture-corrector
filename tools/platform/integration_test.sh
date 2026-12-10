#!/usr/bin/env bash
# =====================================================================
# 빅데이터 플랫폼 통합 테스트 (ToDo T-12)
#
# 서버 PC에서 실행한다. 어디서 실행해도 저장소 루트로 옮겨 가서 돈다(D-50).
# compose 파일은 infra/compose/bigdata.yaml(프로젝트 이름 platform), 비밀값은 infra/compose/.env.
#   tools/platform/integration_test.sh            # 전체 (약 2~3분)
#   tools/platform/integration_test.sh --quick    # Spark 작업(왕복·적재 확인) 생략 (약 1분)
#   tools/platform/integration_test.sh --no-e2e   # 구성요소 점검만 (데이터 재생 없음)
#   tools/platform/integration_test.sh --restart  # 9단계(D-37)까지: 재생 도중 api-server를 재시작해 판정 상태 복원 확인 (약 1분 추가)
#   tools/platform/integration_test.sh --kafka    # (D-57) 12~14단계를 kafka 경로로: io-api를 POSEGOOD_REALTIME_PIPELINE=kafka로
#                                                 # 다시 띄워 직접·화면(web)·터널(gateway)
#                                                 # WebSocket 왕복 → 컨슈머 lag 0·DLQ 그대로 →
#                                                 # 끝나면(중간에 멈춰도) .env 값(local)으로 되돌림. 그동안 실제 앱 측정도 kafka 경로를 탐
#   EXPECT_PROJECT=platform tools/platform/integration_test.sh   # compose 프로젝트 이름까지 확인할 때
#
# 점검 순서
#   0. 사전 확인   : docker, python3+requests, .env 형식·필수 값·주소/포트·이미지 태그(D-24)·허용 출처(D-71), compose 해석,
#                    JWT 서명 키 파일(D-71), 프로젝트·Kafka 볼륨(정보)
#   1. 컨테이너    : 7개 실행·healthy
#   2. Kafka       : 브로커, 토픽·파티션, 임시 토픽 produce→consume 왕복
#   3. Redis       : PING, SET/GET/TTL/DEL
#   4. HDFS        : DataNode 수, safemode, 파일 put→cat→rm
#   5. Spark       : Spark↔HDFS Parquet 왕복 (tests/hdfs_parquet_roundtrip.py, D-64)
#   6. 서비스      : api-server liveness/readiness(DB·Redis), inference /health, 확정 서비스 DB V3.2 준비(V3.0·V3.1은 경고)(D-32·D-51·D-65·D-89·D-103·D-115·D-119)
#   7. (없음)      : 옛 posture.summary 경로 종단 시험(T-10)·posture-sink HDFS 적재는 옛 경로와 함께 지웠다(D-38, 10/21).
#                    단계 번호는 문서·기록과 맞추려고 그대로 둔다. 종단 판정은 8단계(Kafka 판정)·11단계(저장)·12단계(WebSocket)
#   8. Kafka 계약  : 시험용 입구 → posture.features → 추론 → posture.inference → 판정(D-22)
#                    → 확정·재알림·복귀(73.0s)·종료, posture.episodes 발행, lag 0, DLQ(D-36)
#   9. 판정 상태 복원 : (--restart일 때만) 같은 세션을 앞 60건 → api-server 재시작 → 나머지로 나눠 보내고
#                    8단계와 같은 사건·요약(누락 0)인지, Redis posture:judge:<id> 저장·삭제 확인(D-37)
#  10. 입출구 서버 : (io-api 컨테이너가 있을 때만 — compose --profile io) io-api·inference healthy·KST,
#                    REST 점검 tools/platform/io_api_smoke.py(가입·로그인·토큰 갱신 → 기준 → 세션 생성·구간·종료·조회 → 기록 → 삭제
#                    → 로그아웃 → 탈퇴, D-48·D-69 — 토큰 로그인 ADR 0031)
#                    합성 시험 계정(test-it-*@example.invalid)은 탈퇴 접수 상태로 남고 J3가 30일 뒤 지운다.
#  11. 결과 저장    : (REPORT_TEST_FIXTURES_ENABLED=true일 때) 시험 계정·세션 행(기준 칸 없음) → 실시간 재생 → posture_service(V3.2)에
#                    세션 종료·이벤트·알림 저장 확인, 같은 decision 다시 넣기(멱등), 알림 토픽 2건(D-54), 시험 행 삭제(D-30·D-51). KEEP_D30=1이면 남김
#  12. WebSocket   : (io-api가 있을 때) tools/platform/ws_realtime_smoke.py — 앱처럼 /realtime 왕복(D-57 3단계).
#                    io-api의 POSEGOOD_REALTIME_PIPELINE(local·kafka)로 돌고, 13·14단계도 같은 값. --kafka면 12단계 앞에서 kafka로
#                    바꾸고 14단계 뒤에 Kafka 그룹 lag 0·posture.dlq 증가 0을 본 뒤 되돌린다
#  13. FE ↔ BE    : (web이 있을 때) FE 화면 컨테이너(nginx)가 화면을 내고, 그 /api로 REST 점검·WebSocket 왕복(T-13)
#  14. 공개 입구   : (D-43) 처리 서비스·추론 포트가 127.0.0.1에만, gateway(API 전용 nginx, 호스트 포트 없음)가 /api만 중계하고 /는 404,
#                    cloudflared(--profile edge)가 터널에 붙었는지, PUBLIC_API_URL이 있으면 밖(https)에서 /health·404·CORS·REST·wss 왕복
#  15. Spark J2    : (시험 고정값이 켜져 있을 때) 시험 세션 2개 → 일별 통계 daily_stat 값·재실행 변경 없음·--days·삭제 뒤 CASCADE (D-05·D-81)
#  16. Spark J3    : 시험 계정을 탈퇴 상태로(tests/batch_testkit.py) → 30일 지난 계정만 DB 행·HDFS 폴더 전부 삭제 (D-49)
#  17. Spark J1    : 시험 세션을 Kafka로 재생(좌표 본문) → Kafka 받기 → HDFS 세션 폴더 파일 3개·feature_archive → J3로 정리 (D-33)
#                    + 12단계 kafka WebSocket 왕복 세션(앱 경로)도 J1 --session으로 적재·확인 → 그 적재분만 삭제 (D-116)
#
# 결과: tools/platform/it-results/<시각>/ 에 단계별 로그와 summary.txt. FAIL이 하나라도 있으면 종료 코드 1.
# 이 스크립트는 운영 데이터를 지우지 않는다. 만드는 것은 임시 토픽·HDFS 임시 파일·Redis 임시 키뿐이고
# 끝나면 지운다. 11단계 시험 행은 끝에서 지운다(KEEP_D30=1이면 남김), 10·12단계 합성 계정은 탈퇴 접수 상태로 남는다.
# 15~17단계는 시험 계정(test-*@example.invalid)의 행·HDFS 폴더만 만들고 지운다. 17단계 J1은 Kafka 읽은 위치(체크포인트)를 운영과 같이 쓴다.
# =====================================================================
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# (D-50) 저장소 루트에서 돈다. compose·비밀값·도구 경로는 아래 변수로만 쓴다.
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
cd "$ROOT" || exit 1
COMPOSE_FILE_PATH="infra/compose/bigdata.yaml"
DC="docker compose -f $COMPOSE_FILE_PATH"
ENV_FILE="infra/compose/.env"
export IT_ENV_FILE="$ENV_FILE"
TOOLS="tools/platform"

QUICK=0; E2E=1; RESTART=0; KAFKA_MODE=0
for a in "$@"; do
  case "$a" in
    --quick) QUICK=1 ;;
    --kafka) KAFKA_MODE=1 ;;
    --no-e2e) E2E=0 ;;
    --restart) RESTART=1 ;;
    -h|--help) sed -n "2,$(grep -n '^# =====' "$0" | sed -n 2p | cut -d: -f1)p" "$0"; exit 0 ;;
    *) echo "알 수 없는 옵션: $a (--help 참고)"; exit 2 ;;
  esac
done

# (D-24) .env 값 읽기 — 마지막 줄이 이긴다(compose와 같음). 따옴표는 벗긴다. 없으면 빈 값.
envval() {
  [ -f "$ENV_FILE" ] || return 0
  grep -E "^$1=" "$ENV_FILE" | tail -n1 | cut -d= -f2- | sed -e 's/[[:space:]]*$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"
}
envor() { local v; v="$(envval "$1")"; echo "${v:-$2}"; }
# (D-108) 가입 이메일 인증(6자리 코드)이 켜진 서버는 점검 도구가 매회 가입할 수 없다 → 고정 시험 계정으로 로그인하고 탈퇴하지 않는다.
# 계정 파일은 JSON {"email": …, "password": …}(권한 600, Git 제외 secrets/ — 컨테이너에는 마운트하지 않음). 꺼져 있으면 지금처럼 매회 합성 가입.
IT_ACCOUNT_FILE="infra/compose/secrets/it-test-account.json"
ACCOPT=""
[ "$(envval POSEGOOD_EMAIL_VERIFICATION_ENABLED)" = "true" ] && ACCOPT="--account-file $IT_ACCOUNT_FILE"
API="${API_URL:-http://localhost:$(envor API_SERVER_HOST_PORT 8080)}"
INFER="${INFERENCE_URL:-http://localhost:$(envor INFERENCE_HOST_PORT 8000)}"
# (D-31) 추론 위치 — local: 이 서버의 inference-service 컨테이너 / remote: 모델 서버(GPU_PC_IP, WSL)가 Kafka 9094로 소비.
# remote이면 1단계 컨테이너·시간대와 6단계 /health 대신 컨슈머 그룹 inference-service의 멤버 HOST를 본다.
INFER_LOC="$(envor INFERENCE_LOCATION local)"
MODEL_IP="$(envval GPU_PC_IP)"
CORE_CS="kafka redis hdfs-namenode hdfs-datanode spark api-server"
[ "$INFER_LOC" = "remote" ] || CORE_CS="$CORE_CS inference-service"
# 기대 프로젝트 이름: 환경변수로 줄 때만 비교한다(없으면 정보로만 출력).
EXPECTED_PROJECT="${EXPECT_PROJECT:-}"
TS="$(date +%Y%m%d-%H%M%S)"
TS_EPOCH="$(date +%s)"
OUT="$TOOLS/it-results/$TS"
mkdir -p "$OUT"
KT="docker exec kafka /opt/kafka/bin"
BS="--bootstrap-server localhost:9092"

PASS=0; FAIL=0; SKIP=0
RESULTS=()
log()  { echo "$*" | tee -a "$OUT/run.log"; }
pass() { PASS=$((PASS+1)); RESULTS+=("PASS  $1"); log "  ✅ PASS  $1"; }
fail() { FAIL=$((FAIL+1)); RESULTS+=("FAIL  $1${2:+ — $2}"); log "  ❌ FAIL  $1${2:+ — $2}"; }
skip() { SKIP=$((SKIP+1)); RESULTS+=("SKIP  $1${2:+ — $2}"); log "  ⏭  SKIP  $1${2:+ — $2}"; }
step() { log ""; log "== $* =="; }
# check "이름" 명령...  : 명령이 성공하면 PASS
check() { local name="$1"; shift; if "$@" >>"$OUT/run.log" 2>&1; then pass "$name"; else fail "$name"; fi; }

log "통합 테스트 시작: $TS (quick=$QUICK, e2e=$E2E, restart=$RESTART)"

# ---------------------------------------------------------------------
step "0. 사전 확인"
if ! command -v docker >/dev/null; then fail "docker 명령"; echo "docker가 없습니다."; exit 1; fi
pass "docker 명령"
if python3 -c "import requests" 2>/dev/null; then pass "python3 + requests"
else fail "python3 + requests" "pip install -r $TOOLS/requirements.txt"; fi

# (D-62) 비밀값 파일이 저장소에 커밋돼 있지 않은지 — .env 사본(2.env 등)이 실제 비밀번호와 함께 올라간 일이 있었다(10/16)
if command -v git >/dev/null && git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  TRACKED="$(git ls-files | grep -E '(^|/)([^/]*\.env|\.env\.[^/]*|hadoop\.env)$' | grep -vE '(^|/)(\.env\.example|env\.example|hadoop\.env\.example)$' | tr '\n' ' ')"
  if [ -n "$TRACKED" ]; then fail "저장소에 비밀값 파일 없음" "커밋된 파일: $TRACKED — git rm 하고 비밀번호를 바꾼다"
  else pass "저장소에 비밀값 파일 없음 (.env·사본)"; fi
fi

# .env 형식 점검: 숫자여야 하는 값(…_SECONDS/_SIZE/_CONCURRENCY/_PORT, 정수. JUDGE_SMOOTHING_SECONDS만 소수 허용)에 다른 글자가 붙어 있지 않은지,
# 파일 끝 줄바꿈이 있는지(없으면 echo >> 로 덧붙인 줄이 앞 줄에 붙음 — 2026-10-07 실제 장애 원인)
if [ -f "$ENV_FILE" ]; then
  # (D-133) JUDGE_SMOOTHING_SECONDS(판정 전 점수 평활, 계획 0109)는 소수 초(기본 0.5)라 정수 검사에서 빼고 소수까지 허용
  BAD="$(grep -E '^[A-Z0-9_]+(_SECONDS|_SIZE|_CONCURRENCY|_PORT)=' "$ENV_FILE" | grep -v '^JUDGE_SMOOTHING_SECONDS=' | grep -vE '^[A-Z0-9_]+=[0-9]+[[:space:]]*$' | cut -d= -f1 | tr '\n' ' ')"
  BAD="$BAD$(grep -E '^JUDGE_SMOOTHING_SECONDS=' "$ENV_FILE" | grep -vE '^[A-Z0-9_]+=[0-9]+(\.[0-9]+)?[[:space:]]*$' | cut -d= -f1 | tr '\n' ' ')"
  if [ -n "$BAD" ]; then fail ".env 숫자 값 형식" "숫자가 아닌 값: $BAD"; else pass ".env 숫자 값 형식"; fi
  # (D-109) 같은 키가 두 번 있으면 마지막 줄이 쓰인다 — 앞 줄을 고쳐도 반영되지 않고, 정리하다 다른 값을 남기기 쉽다(11/24 서버 4개)
  DUP="$(grep -oE '^[A-Z_][A-Z0-9_]*=' "$ENV_FILE" | tr -d = | sort | uniq -d | tr '\n' ' ')"
  if [ -z "$DUP" ]; then pass ".env 키 중복 없음"; else fail ".env 키 중복" "${DUP}— 마지막 줄이 쓰인다. 쓰는 값만 한 줄 남기기"; fi
  # (D-109) 지운 기능의 옛 키 — cep 판정기(D-38·D-53 → JUDGE_*), posture_app 접속(D-38 → SERVICE_DB_SCHEMA)
  #   (D-114) #153이 좌표 적재 토픽·스위치를 없앰 → POSEGOOD_ARCHIVE_KEYPOINTS(좌표는 posture.features 본문으로 항상 J1에)
  OLD="$(grep -oE '^(CEP_[A-Z0-9_]+|DB_NAME|POSEGOOD_ARCHIVE_KEYPOINTS)=' "$ENV_FILE" | tr -d = | tr '\n' ' ')"
  if [ -z "$OLD" ]; then pass ".env 옛 키 없음 (CEP_*·DB_NAME·POSEGOOD_ARCHIVE_KEYPOINTS)"; else fail ".env 옛 키" "${OLD}— 더 읽지 않는 값. 지우기(JUDGE_*·SERVICE_DB_SCHEMA를 쓴다, 좌표 적재 스위치는 #153에서 없어짐)"; fi
  if [ -n "$(tail -c1 "$ENV_FILE")" ]; then fail ".env 마지막 줄바꿈" "파일 끝에 줄바꿈이 없음 — echo >> .env 로 추가하면 앞 줄에 붙는다"; else pass ".env 마지막 줄바꿈"; fi
  # (D-24) 필수 값 — 실행 환경마다 다른 값(env.example 1·2장). 하나라도 없으면 compose도 시작하지 않는다(SERVER_LAN_IP·SERVICE_DB_SCHEMA)
  MISSING=""
  # (D-38) DB_NAME(옛 posture_app)은 쓰지 않는다 — 처리 서비스 연결 풀의 기본 DB는 SERVICE_DB_SCHEMA
  for k in SERVER_LAN_IP DB_HOST DB_PORT DB_USER DB_PASSWORD SERVICE_DB_SCHEMA; do
    [ -n "$(envval "$k")" ] || MISSING="$MISSING $k"
  done
  if [ -n "$MISSING" ]; then fail ".env 필수 값" "없음:$MISSING (infra/compose/env.example 1·2장)"; else pass ".env 필수 값 (서버 주소·DB)"; fi
  case "$INFER_LOC" in
    local) pass "추론 위치 local (이 서버 inference-service)" ;;
    remote) if [ -n "$MODEL_IP" ]; then pass "추론 위치 remote (모델 서버 $MODEL_IP, D-31)"; else fail "추론 위치 remote" ".env GPU_PC_IP(모델 서버 IP) 없음"; fi ;;
    *) fail "추론 위치" "INFERENCE_LOCATION=$INFER_LOC — local 또는 remote" ;;
  esac
  # (D-111) 고정 시험 계정(이메일 인증이 켜진 서버)의 시험 세션은 J1이 적재하지 않는다 — 계정 번호가 .env와 spark 컨테이너에 같게
  TIDS="$(envval POSEGOOD_TEST_ACCOUNT_IDS)"
  SPARK_TIDS="$(docker exec spark printenv POSEGOOD_TEST_ACCOUNT_IDS 2>/dev/null || true)"
  if [ -n "$TIDS" ] && ! echo "$TIDS" | grep -qE '^[0-9]+(,[0-9]+)*$'; then
    fail ".env POSEGOOD_TEST_ACCOUNT_IDS 형식" "계정 번호를 쉼표로(공백 없이)"
  elif [ -n "$ACCOPT" ] && [ -z "$TIDS" ]; then
    fail ".env POSEGOOD_TEST_ACCOUNT_IDS" "고정 시험 계정을 쓰는데(이메일 인증 켜짐) 계정 번호가 없음 — 시험 세션이 매시간 J1로 HDFS에 쌓인다(D-111, env.example 6장)"
  elif [ -n "$TIDS" ] && docker inspect spark >/dev/null 2>&1 && [ "$SPARK_TIDS" != "$TIDS" ]; then
    fail "spark POSEGOOD_TEST_ACCOUNT_IDS" ".env와 spark 컨테이너 값이 다름 — $DC up -d --no-deps --no-build --force-recreate spark (매시 20분·00:10·04:00 배치 시각은 피해서)"
  elif [ -n "$TIDS" ]; then pass "J1 시험 계정 제외 (POSEGOOD_TEST_ACCOUNT_IDS, .env = spark, D-111)"
  else pass "J1 시험 계정 제외 — 해당 없음 (이메일 인증 꺼짐, 매회 합성 계정)"; fi
  # IP·바인딩 주소 형식(IPv4)과 포트 범위
  BADV=""
  for k in SERVER_LAN_IP GPU_PC_IP API_SERVER_BIND INFERENCE_BIND IO_API_BIND; do
    v="$(envval "$k")"
    [ -z "$v" ] && continue
    echo "$v" | grep -qE '^([0-9]{1,3}\.){3}[0-9]{1,3}$' || BADV="$BADV $k=$v"
  done
  for k in $(grep -oE '^[A-Z0-9_]+_PORT=' "$ENV_FILE" | tr -d = | sort -u); do
    v="$(envval "$k")"
    [ -z "$v" ] && continue
    { [ "$v" -ge 1 ] && [ "$v" -le 65535 ]; } 2>/dev/null || BADV="$BADV $k=$v"
  done
  if [ -n "$BADV" ]; then fail ".env 주소·포트 형식" "$BADV"; else pass ".env 주소·포트 형식"; fi
  # 이미지 태그 고정(latest 금지, CLAUDE.md 고정 결정)
  LATEST="$(grep -E '^[A-Z0-9_]+_IMAGE=' "$ENV_FILE" | grep -E ':latest[[:space:]]*$|=[^:]*$' | cut -d= -f1 | tr '\n' ' ')"
  if [ -n "$LATEST" ]; then fail ".env 이미지 태그" "latest이거나 태그 없음: $LATEST"; else pass ".env 이미지 태그 고정"; fi
  # (D-71) 다른 출처 화면 허용 출처 — 브라우저 Origin과 글자 그대로 비교하므로 끝 /·경로·*가 있으면 모든 요청이 거절된다
  BADO=""
  for k in POSEGOOD_CORS_ALLOWED_ORIGINS POSEGOOD_REALTIME_ALLOWED_ORIGINS; do
    v="$(envval "$k")"
    [ -z "$v" ] && continue
    for o in $(echo "$v" | tr ',' ' '); do
      echo "$o" | grep -qE '^https?://[^/*[:space:]]+$' || BADO="$BADO $k=$o"
    done
  done
  if [ -n "$BADO" ]; then fail ".env 허용 출처 형식" "https://호스트 형식(끝 /·경로·* 없이)이 아님:$BADO"
  else pass ".env 허용 출처 형식 (비었거나 끝 / 없음)"; fi
  # (D-71) 서명 키는 secrets 파일 하나에만 — .env에도 있으면 어느 값이 쓰이는지 헷갈린다
  if [ -n "$(envval POSEGOOD_JWT_SECRET)" ]; then
    fail ".env에 POSEGOOD_JWT_SECRET 없음" "서명 키는 infra/compose/secrets/posegood.auth.jwt-secret 파일로 — .env 줄을 지운다(값은 파일로 옮김)"
  fi
  # (D-87) Discord Client Secret·SMTP 비밀번호도 파일로만(값은 출력하지 않는다)
  for k in POSEGOOD_DISCORD_CLIENT_SECRET POSEGOOD_MAIL_PASSWORD; do
    if [ -n "$(envval "$k")" ]; then
      fail ".env에 $k 없음" "비밀값은 infra/compose/secrets/ 파일로 — .env 줄을 지운다(infra/README.md 입출구 서버)"
    fi
  done
  # (D-87) Discord 로그인을 켰으면(Client ID 있음) Redirect 주소는 https://…/api/auth/social/discord/callback(주소에 버전 없음, 2026-11-09)
  if [ -n "$(envval POSEGOOD_DISCORD_CLIENT_ID)" ]; then
    RU="$(envval POSEGOOD_DISCORD_REDIRECT_URI)"
    if echo "$RU" | grep -qE '^https://[^[:space:]]+/api/auth/social/discord/callback$' && [ -n "$(envval POSEGOOD_APP_URL)" ]
    then pass ".env Discord 로그인 설정 (Client ID·Redirect https·APP_URL, 값은 출력 안 함)"
    else fail ".env Discord 로그인 설정" "POSEGOOD_DISCORD_REDIRECT_URI가 https://…/api/auth/social/discord/callback 이 아니거나 POSEGOOD_APP_URL 없음"; fi
  fi
  # (D-103) 메일은 비밀번호 재설정(링크라 APP_URL도)과 가입 이메일 인증(#144, 6자리 코드) 둘 다 쓴다
  RESET_ON="$(envval POSEGOOD_PASSWORD_RESET_ENABLED)"; VERIFY_ON="$(envval POSEGOOD_EMAIL_VERIFICATION_ENABLED)"
  if [ "$RESET_ON" = "true" ] || [ "$VERIFY_ON" = "true" ]; then
    MISS=""
    for k in POSEGOOD_MAIL_HOST POSEGOOD_MAIL_USERNAME POSEGOOD_MAIL_FROM; do
      [ -z "$(envval "$k")" ] && MISS="$MISS $k"
    done
    [ "$RESET_ON" = "true" ] && [ -z "$(envval POSEGOOD_APP_URL)" ] && MISS="$MISS POSEGOOD_APP_URL"
    if [ -z "$MISS" ]; then pass ".env 메일 설정 (재설정 ${RESET_ON:-false} · 가입 인증 ${VERIFY_ON:-false})"
    else fail ".env 메일 설정 (재설정 ${RESET_ON:-false} · 가입 인증 ${VERIFY_ON:-false})" "비어 있음:$MISS"; fi
  fi
  # (D-108) 가입 인증이 켜지면 10·12·13·14단계 점검 도구는 고정 시험 계정으로 로그인한다(가입·탈퇴 검사는 SKIP)
  if [ "$VERIFY_ON" = "true" ]; then
    if python3 -c "import json,sys;d=json.load(open(sys.argv[1]));sys.exit(0 if isinstance(d,dict) and d.get('email') and d.get('password') else 1)" \
        "$IT_ACCOUNT_FILE" 2>/dev/null; then
      pass "고정 시험 계정 파일 (가입 인증 켜짐 — 점검 도구는 로그인, 값은 출력 안 함)"
    else
      fail "고정 시험 계정 파일" "$IT_ACCOUNT_FILE 없음·형식 다름 — {\"email\": …, \"password\": …} JSON, chmod 600 (D-108)"
    fi
  fi
  if $DC config --quiet >>"$OUT/run.log" 2>&1; then pass "compose 설정 해석 (.env 값 치환)"
  else fail "compose 설정 해석" "$DC config 실패 — $OUT/run.log"; fi
else
  fail ".env 파일" "$ENV_FILE 없음 — cp infra/compose/env.example infra/compose/.env 후 값 채우기"
fi
# (D-71) 로그인 토큰 서명 키(ADR 0031) — io-api가 /run/secrets/에서 읽는다(configtree). 파일 없이 io-api를 띄우면
# docker가 그 자리에 빈 폴더를 만들고 API는 시작할 때마다 새 키를 써서, 다시 시작할 때마다 모든 사용자가 로그아웃된다.
JWT_FILE="infra/compose/secrets/posegood.auth.jwt-secret"
if [ -d "$JWT_FILE" ]; then
  fail "JWT 서명 키 파일" "$JWT_FILE 이 폴더임(파일 없이 io-api를 띄움) — rmdir 뒤 파일로 만들고 io-api 다시 만들기(infra/README.md 입출구 서버)"
elif [ -f "$JWT_FILE" ]; then
  n="$(wc -c <"$JWT_FILE" | tr -d ' ')"; nl="$(grep -c '' "$JWT_FILE")"
  if [ "$n" -ge 32 ] && [ "$nl" -le 1 ]; then pass "JWT 서명 키 파일 (32바이트 이상·한 줄, 값은 출력 안 함)"
  else fail "JWT 서명 키 파일" "${n}바이트·${nl}줄 — 32바이트 이상 한 줄이어야 함"; fi
elif docker inspect io-api >/dev/null 2>&1; then
  fail "JWT 서명 키 파일" "$JWT_FILE 없음 — infra/README.md 입출구 서버 절로 만든 뒤 io-api 다시 만들기"
else
  skip "JWT 서명 키 파일" "io-api 없음(compose --profile io를 쓰지 않음)"
fi
# (D-87) Discord Client Secret·SMTP 비밀번호 파일 — 기능을 꺼도 파일은 있어야 한다(빈 파일 가능, 없이 띄우면 폴더가 생김).
# 켠 기능의 파일은 비어 있으면 안 된다(Client ID 있음 → client-secret, 재설정·가입 인증 true → spring.mail.password).
# (D-103) 메일 비밀번호는 재설정이나 가입 이메일 인증 중 하나라도 켜면 필요하다.
for pair in "posegood.auth.discord.client-secret:POSEGOOD_DISCORD_CLIENT_ID" "spring.mail.password:POSEGOOD_PASSWORD_RESET_ENABLED"; do
  name="${pair%%:*}"; key="${pair##*:}"; SF="infra/compose/secrets/$name"
  on="$(envval "$key" 2>/dev/null || true)"; what="$key"
  if [ "$key" = POSEGOOD_PASSWORD_RESET_ENABLED ]; then
    what="POSEGOOD_PASSWORD_RESET_ENABLED 또는 POSEGOOD_EMAIL_VERIFICATION_ENABLED"
    if [ "$on" = "true" ] || [ "$(envval POSEGOOD_EMAIL_VERIFICATION_ENABLED 2>/dev/null || true)" = "true" ]; then on="true"; else on=""; fi
  fi
  if [ -d "$SF" ]; then
    fail "비밀값 파일 $name" "$SF 이 폴더임(파일 없이 io-api를 띄움) — rmdir 뒤 파일로 만들고 io-api 다시 만들기(infra/README.md 입출구 서버)"
  elif [ -f "$SF" ]; then
    n="$(wc -c <"$SF" | tr -d ' ')"
    if [ -n "$on" ] && [ "$n" -eq 0 ]; then fail "비밀값 파일 $name" "기능을 켰는데($what) 파일이 비어 있음"
    elif [ -n "$on" ]; then pass "비밀값 파일 $name (기능 켬, ${n}바이트, 값은 출력 안 함)"
    # (D-95) Secret은 넣었는데 .env Client ID가 빠지면 Discord 로그인이 소리 없이 꺼진다(11/16 서버에서 겪음)
    elif [ "$key" = POSEGOOD_DISCORD_CLIENT_ID ] && [ "$n" -gt 0 ]; then
      fail "비밀값 파일 $name" "파일에 Secret이 있는데 .env POSEGOOD_DISCORD_CLIENT_ID가 비어 Discord 로그인이 꺼져 있음 — Client ID를 넣고 io-api 다시 만들기(끌 생각이면 파일을 비운다)"
    else pass "비밀값 파일 $name (기능 꺼짐 — 파일만 확인)"; fi
  elif docker inspect io-api >/dev/null 2>&1; then
    fail "비밀값 파일 $name" "$SF 없음 — 빈 파일이라도 만든 뒤 io-api 다시 만들기(infra/README.md 입출구 서버)"
  else
    skip "비밀값 파일 $name" "io-api 없음(compose --profile io를 쓰지 않음)"
  fi
done
# (D-110) 메일을 쓰면(재설정·가입 인증) io-api와 같은 값으로 SMTP 로그인만 시험한다 — 메일은 보내지 않고 값은 출력하지 않는다.
# 11/25 운영 메일 실패(Gmail 앱 비밀번호가 아닌 값)는 위 「파일 있음·비어 있지 않음」만으로는 못 잡았다.
# 틀린 값으로 자주 로그인하면 메일 서버가 잠시 막을 수 있어, 값을 고치는 중에는 IT_SKIP_SMTP=1로 건너뛴다.
if [ "$(envval POSEGOOD_PASSWORD_RESET_ENABLED 2>/dev/null || true)" = "true" ] \
    || [ "$(envval POSEGOOD_EMAIL_VERIFICATION_ENABLED 2>/dev/null || true)" = "true" ]; then
  if [ "${IT_SKIP_SMTP:-0}" = "1" ]; then
    skip "SMTP 로그인 (메일 켜짐)" "IT_SKIP_SMTP=1"
  elif [ -s infra/compose/secrets/spring.mail.password ]; then
    if SMTP_MSG="$(python3 -I tools/platform/smtp_login_check.py --env-file "$ENV_FILE" 2>&1)"; then
      pass "SMTP 로그인 (메일 켜짐 — $SMTP_MSG)"
    else
      fail "SMTP 로그인 (메일 켜짐)" "$SMTP_MSG — 재설정·가입 인증 메일이 나가지 않음. 값을 고치고 io-api 다시 만들기(infra/README.md 입출구 서버)"
    fi
  fi  # 파일이 비었거나 없으면 바로 위 「비밀값 파일」이 이미 FAIL
fi
PROJ="$(docker inspect kafka --format '{{index .Config.Labels "com.docker.compose.project"}}' 2>/dev/null || true)"
log "  compose 프로젝트: ${PROJ:-?} ($DC ps/down은 이 프로젝트 이름으로 동작)"
if [ -n "$EXPECTED_PROJECT" ]; then
  if [ "$PROJ" = "$EXPECTED_PROJECT" ]; then pass "compose 프로젝트 이름 = $PROJ"
  else fail "compose 프로젝트 이름" "실제='$PROJ', 기대='$EXPECTED_PROJECT'"; fi
fi
VOL="$(docker inspect kafka --format '{{range .Mounts}}{{if eq .Destination "/var/lib/kafka/data"}}{{.Name}}{{end}}{{end}}' 2>/dev/null || true)"
log "  Kafka 볼륨: ${VOL:-?}"
STRAY="$(docker volume ls --format '{{.Name}}' | grep -E '_(kafka-data|redis-data|hdfs-namenode-data|hdfs-datanode-data)$' | grep -v "^${PROJ:-__none__}_" | tr '\n' ' ')"
[ -n "$STRAY" ] && log "  참고: 쓰이지 않는 볼륨 후보: $STRAY (확인 후 docker volume rm으로 정리 가능)"

# ---------------------------------------------------------------------
step "1. 컨테이너 상태"
for c in $CORE_CS; do
  st="$(docker inspect "$c" --format '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}-{{end}}' 2>/dev/null || echo "없음 -")"
  run="${st%% *}"; health="${st##* }"
  if [ "$run" = "running" ] && { [ "$health" = "healthy" ] || [ "$health" = "-" ]; }; then pass "$c ($st)"
  else fail "$c" "상태=$st"; fi
done
# (D-20) 컨테이너 시간대 = 한국 시각(+0900)
TZ_BAD=""
for c in $CORE_CS; do
  z="$(docker exec "$c" date +%z 2>/dev/null || echo '?')"
  [ "$z" = "+0900" ] || TZ_BAD="$TZ_BAD $c($z)"
done
if [ "$INFER_LOC" = "remote" ]; then
  ST_LOCAL="$(docker inspect inference-service --format '{{.State.Status}}' 2>/dev/null || echo 없음)"
  if [ "$ST_LOCAL" = "running" ]; then fail "메인 서버 inference-service" "추론 위치 remote인데 이 서버 추론도 running — 모델 서버와 파티션을 나눠 받음(docker stop inference-service, infra/model-server/README.md 6장)"
  else pass "메인 서버 inference-service 정지 (추론 위치 remote — $ST_LOCAL)"; fi
fi
if [ -z "$TZ_BAD" ]; then pass "컨테이너 시간대 KST(+0900) $(echo $CORE_CS | wc -w)개 (D-20)"
else fail "컨테이너 시간대" "KST 아님:$TZ_BAD — $DC up -d --force-recreate 필요(D-20)"; fi

# ---------------------------------------------------------------------
step "2. Kafka"
check "브로커 응답" $KT/kafka-broker-api-versions.sh $BS
TOPICS="$($KT/kafka-topics.sh $BS --list 2>/dev/null)"
echo "$TOPICS" >>"$OUT/run.log"
# (D-38) 옛 경로 토픽·컨슈머 그룹이 서버에 남아 있으면 안내만 한다 — 지우는 법은 infra/README.md "옛 경로 정리".
# 옛 D-38 이름 posture.inference·inference-service는 2026-11-18부터 지금 이름이라 여기서는 보지 않는다.
OLD_T="$(echo "$TOPICS" | grep -xE 'posture\.summary' | tr '\n' ' ')"
[ -n "$OLD_T" ] && log "  (안내) 옛 경로 토픽이 남아 있음: $OLD_T— 쓰는 서비스 없음(D-38), infra/README.md 절차로 지운다"
OLD_G="$($KT/kafka-consumer-groups.sh $BS --list 2>/dev/null | grep -xE 'api-server-cep' | tr '\n' ' ')"
[ -n "$OLD_G" ] && log "  (안내) 옛 경로 컨슈머 그룹이 남아 있음: $OLD_G— infra/README.md 절차로 지운다"
# (2026-11-18) 버전 붙은 옛 이름(posture.*.v1, *-v1 그룹)이 남아 있으면 안내만 한다 — infra/README.md "Kafka 이름에서 버전 빼기"
OLD_V1T="$(echo "$TOPICS" | grep -xE 'posture\.[a-z]+\.v1' | tr '\n' ' ')"
[ -n "$OLD_V1T" ] && log "  (안내) 버전 붙은 옛 토픽이 남아 있음: $OLD_V1T— 안 읽은 메시지(LAG) 0 확인 뒤 infra/README.md 절차로 지운다"
OLD_V1G="$($KT/kafka-consumer-groups.sh $BS --list 2>/dev/null | grep -xE 'judge-v1|report-store-v1|inference-service-v1' | tr '\n' ' ')"
[ -n "$OLD_V1G" ] && log "  (안내) 버전 붙은 옛 컨슈머 그룹이 남아 있음: $OLD_V1G— infra/README.md 절차로 지운다"
# (D-21) Kafka 계약 토픽 — api-server가 시작할 때 만든다(파티션 3)
# (D-54) 알림 토픽 posture.alerts도 같은 방식(파티션 3, 보존 3일)
for t in posture.features posture.inference posture.episodes posture.alerts posture.dlq; do
  PC="$($KT/kafka-topics.sh $BS --describe --topic "$t" 2>/dev/null | grep -oE 'PartitionCount: *[0-9]+' | grep -oE '[0-9]+')"
  if [ -z "$PC" ]; then fail "토픽 $t" "없음 — D-21 적용 후 api-server 재빌드·재생성 필요"
  elif [ "$PC" -ge 3 ] || { [ "$t" = posture.dlq ] && [ "$PC" -ge 1 ]; }; then pass "토픽 $t (파티션 $PC개)"
  else fail "토픽 $t 파티션" "$PC개 (3개 필요)"; fi
done
# (D-82) 보존 주기 — 실시간 토픽 3일·DLQ 7일, 세그먼트 1일(토픽에 직접 설정된 값만 본다)
for t in posture.features posture.inference posture.episodes posture.alerts posture.stored posture.dlq; do
  WANT=259200000; [ "$t" = posture.dlq ] && WANT=604800000
  CFG="$($KT/kafka-configs.sh $BS --describe --entity-type topics --entity-name "$t" 2>/dev/null)"
  RET="$(echo "$CFG" | grep -oE 'retention.ms=[0-9]+' | head -1 | cut -d= -f2)"
  SEG="$(echo "$CFG" | grep -oE 'segment.ms=[0-9]+' | head -1 | cut -d= -f2)"
  if [ "$RET" = "$WANT" ] && [ "$SEG" = 86400000 ]; then pass "토픽 $t 보존 $((WANT / 86400000))일·세그먼트 1일 (D-82)"
  else fail "토픽 $t 보존·세그먼트" "retention.ms=${RET:-기본값} segment.ms=${SEG:-기본값} (기대 $WANT·86400000 — infra/README 「Kafka 토픽 보존 설정」의 --alter)"; fi
done
IT_TOPIC="it.smoke.$TS"
MSG="it-$TS-$RANDOM"
if $KT/kafka-topics.sh $BS --create --topic "$IT_TOPIC" --partitions 1 --replication-factor 1 >>"$OUT/run.log" 2>&1 \
   && echo "$MSG" | docker exec -i kafka /opt/kafka/bin/kafka-console-producer.sh $BS --topic "$IT_TOPIC" >>"$OUT/run.log" 2>&1; then
  GOT="$($KT/kafka-console-consumer.sh $BS --topic "$IT_TOPIC" --from-beginning --max-messages 1 --timeout-ms 15000 2>>"$OUT/run.log")"
  if [ "$GOT" = "$MSG" ]; then pass "임시 토픽 produce→consume 왕복"; else fail "임시 토픽 왕복" "받은 값='$GOT'"; fi
else
  fail "임시 토픽 생성/발행"
fi
$KT/kafka-topics.sh $BS --delete --topic "$IT_TOPIC" >>"$OUT/run.log" 2>&1 || true

# ---------------------------------------------------------------------
step "3. Redis"
R="docker exec redis redis-cli"
if [ "$($R PING 2>/dev/null)" = "PONG" ]; then pass "PING"; else fail "PING"; fi
K="it:smoke:$TS"
$R SET "$K" ok EX 60 >/dev/null 2>&1
V="$($R GET "$K" 2>/dev/null)"; TTL="$($R TTL "$K" 2>/dev/null)"
if [ "$V" = "ok" ] && [ "${TTL:-0}" -gt 0 ] 2>/dev/null; then pass "SET/GET/TTL"; else fail "SET/GET/TTL" "값='$V' TTL='$TTL'"; fi
$R DEL "$K" >/dev/null 2>&1 || true

# ---------------------------------------------------------------------
step "4. HDFS"
H="docker exec hdfs-namenode"
REPORT="$($H hdfs dfsadmin -report 2>/dev/null)"
echo "$REPORT" | head -20 >>"$OUT/run.log"
LIVE="$(echo "$REPORT" | grep -oE 'Live datanodes \([0-9]+\)' | grep -oE '[0-9]+')"
if [ "${LIVE:-0}" -ge 1 ]; then pass "DataNode ${LIVE}개 연결"; else fail "DataNode 연결" "Live datanodes=${LIVE:-?}"; fi
SM="$($H hdfs dfsadmin -safemode get 2>/dev/null)"
if echo "$SM" | grep -q "OFF"; then pass "safemode OFF"; else fail "safemode" "$SM"; fi
HP="/tmp/it-smoke-$TS.txt"
if $H bash -c "echo '$MSG' > /tmp/it.txt && hdfs dfs -mkdir -p /tmp && hdfs dfs -put -f /tmp/it.txt $HP" >>"$OUT/run.log" 2>&1 \
   && [ "$($H hdfs dfs -cat "$HP" 2>/dev/null)" = "$MSG" ]; then pass "파일 put→cat"
else fail "파일 put→cat"; fi
$H hdfs dfs -rm -skipTrash "$HP" >>"$OUT/run.log" 2>&1 || true
# (D-61) 단일 DataNode라 복제 수는 1이어야 한다 — 3으로 쓴 파일이 있으면 복제 부족 블록으로 남는다
UNDER="$(echo "$REPORT" | grep -m1 -oE 'Under replicated blocks: [0-9]+' | grep -oE '[0-9]+$')"
if [ "${UNDER:-0}" = "0" ]; then pass "복제 부족 블록 0"
else fail "복제 부족 블록" "${UNDER}개 — Spark가 복제 3으로 쓴 파일: docker exec hdfs-namenode hdfs dfs -setrep -R 1 / (infra/README.md D-61)"; fi

# ---------------------------------------------------------------------
step "5. Spark ↔ HDFS"
if [ "$QUICK" = 1 ]; then skip "Parquet 왕복" "--quick"
elif [ ! -f tests/hdfs_parquet_roundtrip.py ]; then skip "Parquet 왕복" "tests/hdfs_parquet_roundtrip.py 없음"
else
  docker cp tests/hdfs_parquet_roundtrip.py spark:/opt/spark/it_roundtrip.py >>"$OUT/run.log" 2>&1
  timeout 300 docker exec spark /opt/spark/bin/spark-submit --master 'local[2]' /opt/spark/it_roundtrip.py >"$OUT/spark-roundtrip.log" 2>&1
  if grep -q "왕복 테스트 성공" "$OUT/spark-roundtrip.log"; then pass "Parquet 쓰기→읽기 (spark-submit)"
  else fail "Parquet 왕복" "$OUT/spark-roundtrip.log 확인"; fi
  # (D-61) Spark가 쓴 파일의 복제 수 — spark-defaults.conf(spark.hadoop.dfs.replication 1)가 적용됐는지
  REPS="$($H hdfs dfs -ls -R /posture/features/roundtrip-test 2>/dev/null | awk '$1 ~ /^-/ {print $2}' | sort -u | tr '\n' ' ')"
  if [ "$REPS" = "1 " ]; then pass "Spark 쓰기 복제 수 1"
  else fail "Spark 쓰기 복제 수" "복제 수 ${REPS:-없음} — infra/compose/spark-defaults.conf 마운트 확인(spark 컨테이너 다시 만들기)"; fi
fi

# ---------------------------------------------------------------------
step "6. 서비스"
LV="$(curl -s -m 5 "$API/actuator/health/liveness")"
if echo "$LV" | grep -q '"status":"UP"'; then pass "api-server liveness"; else fail "api-server liveness" "${LV:-응답 없음}"; fi
RD="$(curl -s -m 10 "$API/actuator/health/readiness")"
echo "$RD" >>"$OUT/run.log"
for comp in db redis; do
  if echo "$RD" | python3 -c "import json,sys;d=json.load(sys.stdin);sys.exit(0 if d['components']['$comp']['status']=='UP' else 1)" 2>/dev/null
  then pass "readiness: $comp UP"; else fail "readiness: $comp" "$RD"; fi
done
# (D-32·D-51·D-65) 확정 서비스 DB(posture_service V3.2, #190. V3.1이면 023, V3.0이면 022·023 적용 경고와 함께 PASS) — 판(V2.9면 적용할 migration 021·022·023)·필요한 테이블·판정 결과 컬럼·지운 컬럼 없음·
# 기본 정책(값 4개)·계정 권한
SDB="$(curl -s -m 15 "$API/store/service-db")"
echo "서비스 DB: ${SDB:-응답 없음}" >>"$OUT/run.log"
if [ -z "$SDB" ] || ! echo "$SDB" | python3 -c "import json,sys;json.load(sys.stdin)" 2>/dev/null; then
  fail "서비스 DB (D-32·D-51)" "GET /store/service-db 응답 없음 — api-server 재빌드 확인"
elif echo "$SDB" | python3 -c "import json,sys;sys.exit(0 if json.load(sys.stdin).get('enabled') is False else 1)"; then
  skip "서비스 DB (D-32·D-51)" "SERVICE_DB_ENABLED=false"
elif echo "$SDB" | python3 -c "import json,sys;sys.exit(0 if json.load(sys.stdin).get('ok') else 1)"; then
  pass "서비스 DB 준비 (D-32·D-51: $(echo "$SDB" | python3 -c "import json,sys;d=json.load(sys.stdin);w=d.get('warnings') or [];print(d['schema'],d.get('specVersion'),'테이블',d.get('tableCount'),'· 기본 정책 id',d.get('defaultPolicyId'),('· 경고: '+'; '.join(w)) if w else '')"))"
else
  fail "서비스 DB (D-32·D-51)" "$(echo "$SDB" | python3 -c "import json,sys;print('; '.join(json.load(sys.stdin).get('problems',[])))")"
fi
if [ "$INFER_LOC" = "remote" ]; then
  # (D-31) 모델 서버 추론 — /health는 모델 서버 안(127.0.0.1)에서만 열려 있어 그룹 멤버로 확인한다
  MEMB="$($KT/kafka-consumer-groups.sh $BS --describe --group inference-service --members 2>/dev/null | awk 'NR>1 && $3 ~ /^\// {print $3}' | sort -u | tr '\n' ' ')"
  if [ -z "$MODEL_IP" ]; then fail "원격 추론 (모델 서버)" ".env GPU_PC_IP(모델 서버 IP)가 비어 있음"
  elif [ "$MEMB" = "/$MODEL_IP " ]; then pass "원격 추론 — 그룹 inference-service 멤버 $MODEL_IP 만 (모델 서버)"
  elif [ -z "$MEMB" ]; then fail "원격 추론 (모델 서버)" "그룹 inference-service에 활성 멤버 없음 — 모델 서버 REALTIME_ENABLED=true·setup_wsl.sh status 확인"
  else fail "원격 추론 (모델 서버)" "그룹 멤버 HOST: $MEMB(기대 /$MODEL_IP 하나)"; fi
else
  IH="$(curl -s -m 5 -o /dev/null -w '%{http_code}' "$INFER/health")"
  if [ "$IH" = "200" ]; then pass "inference-service /health"; else fail "inference-service /health" "HTTP $IH"; fi
fi
GRP="$($KT/kafka-consumer-groups.sh $BS --describe --group judge 2>/dev/null)"
echo "$GRP" >>"$OUT/run.log"
NC="$(echo "$GRP" | awk '$2=="posture.inference" && $7 ~ /consumer/ {print $7}' | sort -u | wc -l)"
if [ "$NC" -ge 1 ]; then pass "판정 컨슈머 그룹 judge 참여 (${NC}개 스레드)"; else skip "판정 컨슈머 그룹" "아직 할당 없음(처음 기동 직후일 수 있음)"; fi

# ---------------------------------------------------------------------
# (D-38) 7단계(옛 posture.summary 경로 T-10·posture-sink HDFS 적재)는 옛 경로와 함께 지웠다.
if ! echo "$RD" | python3 -c "import json,sys;sys.exit(0 if json.load(sys.stdin)['components']['db']['status']=='UP' else 1)" 2>/dev/null; then
  log "  주의: readiness db가 DOWN — 11단계 판정 결과 저장이 DB 대기로 멈출 수 있다. docker logs api-server 의 'Caused by' 확인"
fi

# ---------------------------------------------------------------------
step "8. 실시간 Kafka 계약 (D-21·D-22·D-36)"
# (계획 0109) 판정 전 점수 평활 시정수. 0이면 아래 시각 기대값(T-10: 확정 8000·재알림 68000·복귀 78000)을 그대로 비교하고,
# 0보다 크면 평활이 확정·복귀를 늦출 수만 있으므로 「확정 ≥ 8000, 재알림 = 확정 + 60000, 복귀 ≥ 78000」 범위로 비교한다.
SMOOTH_MS="$(curl -s -m 5 "$API/judge/status" | python3 -c "import json,sys;print(int(json.load(sys.stdin).get('smoothingMs') or 0))" 2>/dev/null || echo 0)"
export SMOOTH_MS
SMOOTH_NOTE=""
[ "$SMOOTH_MS" = 0 ] || SMOOTH_NOTE=" — 평활 ${SMOOTH_MS}ms라 시각은 범위로 확인(확정 ≥8.0s·재알림 확정+60s·복귀 ≥78.0s)"
log "  판정 전 점수 평활 시정수: ${SMOOTH_MS}ms (0 = 꺼짐)"
# 판정기 결과(GET /judge/sessions/<id>)가 T-10 기대값인지 — 8단계·9단계 공통 (누락 구간 0까지 확인)
judge_expected() {
  python3 -c "
import json,os,sys
v=json.load(sys.stdin); ev=v['events']; s=v['summary']
k=[e['kind'] for e in ev]; t=[e['timestamp_ms'] for e in ev]
common=(k==['collapse_confirmed','reminder','recovery_confirmed','session_ended']
    and [e['event_id'] for e in ev]==[1,2,3,4]
    and s['collapse_count']==1 and s['alert_count']==2 and s['valid_ms']==85000
    and s['missing_ms']==0 and v['last_sequence']==169)
if int(os.environ.get('SMOOTH_MS') or 0)==0:
    ok=(common and t[:3]==[8000,68000,78000] and ev[2]['timestamp_ms']-ev[2]['onset_ms']==73000
        and s['mean_recovery_ms']==70000)
else:  # (계획 0109) 평활은 확정·복귀를 늦추기만 한다. 재알림은 확정 뒤 정확히 60초
    ok=(common and t[0]>=8000 and t[1]-t[0]==60000 and t[2]>=78000)
sys.exit(0 if ok else 1)"
}
if [ "$E2E" = 0 ]; then skip "종단 시험" "--no-e2e"
elif [ ! -f $TOOLS/replay_realtime.py ]; then skip "종단 시험" "$TOOLS/replay_realtime.py 없음"
else
  RT_USER="IT-RT-$TS"
  python3 $TOOLS/replay_realtime.py --api "$API/api/realtime/features" --user-id "$RT_USER" --dump "$OUT/realtime-messages.jsonl" >"$OUT/realtime-replay.log" 2>&1
  RT_SID="$(grep -oE 'session_id = [0-9a-f-]+' "$OUT/realtime-replay.log" | awk '{print $3}')"
  if grep -qE '성공\(202\) 172 / 실패 0' "$OUT/realtime-replay.log"; then pass "실시간 재생 172건 전송 (시작 1 + 0.5초 구간 170 + 종료 1, HTTP 202)"
  else fail "실시간 재생 전송" "$OUT/realtime-replay.log 확인 (404면 REALTIME_TEST_ENTRY_ENABLED·재빌드 확인)"; fi

  # (D-22) 판정기 결과 — 세션이 끝나면(session_ended) 최근 종료 목록에서 조회된다
  RT_VIEW=""
  if [ -n "$RT_SID" ]; then
    for _ in $(seq 1 30); do
      RT_VIEW="$(curl -s -m 5 "$API/judge/sessions/$RT_SID")"
      echo "$RT_VIEW" | python3 -c "import json,sys;sys.exit(0 if json.load(sys.stdin).get('ended') else 1)" 2>/dev/null && break
      RT_VIEW=""; sleep 2
    done
  fi
  echo "판정: ${RT_VIEW:-없음}" >>"$OUT/run.log"
  if [ -z "$RT_VIEW" ]; then fail "판정 결과" "60초 안에 session_id=${RT_SID:-?} 종료 안 됨 (curl $API/judge/sessions/<id>, docker logs inference-service / api-server)"
  elif echo "$RT_VIEW" | judge_expected; then
    if [ "$SMOOTH_MS" = 0 ]; then pass "판정: 확정(8.0s) → 재알림(68.0s) → 복귀(78.0s, 지속 73.0s) → 세션 종료, event_id 1~4, 요약 일치"
    else pass "판정(평활 ${SMOOTH_MS}ms): 확정(≥8.0s) → 재알림(확정+60s) → 복귀(≥78.0s) → 세션 종료, event_id 1~4, 요약 일치"; fi
  else fail "판정 결과" "$(echo "$RT_VIEW" | head -c 600) (기대: 확정 8000·재알림 68000·복귀 78000·종료, 붕괴 1·알림 2)"; fi

  # (D-105) 판정기 정책 — session_started 없이 관측부터 받은 세션은 서비스 DB의 세션 정책으로(못 읽으면 기본 정책 + 횟수).
  # 정상 흐름(시작 메시지 먼저)에서는 둘 다 늘지 않는다. 값은 api-server가 켜진 뒤 누적
  JS="$(curl -s -m 5 "$API/judge/status")"
  if echo "$JS" | grep -q '"policyFallbacks"'; then
    pass "판정기 정책 계수 (D-105: DB $(echo "$JS" | grep -o '"policiesFromDb":[0-9]*' | cut -d: -f2) · 기본 정책으로 대체 $(echo "$JS" | grep -o '"policyFallbacks":[0-9]*' | cut -d: -f2))"
  else fail "판정기 정책 계수" "/judge/status에 policyFallbacks 없음 — api-server가 D-105 전 판인지 확인"; fi

  # (D-37) 세션이 끝나면 Redis의 판정 상태 키를 지운다
  if [ -n "$RT_SID" ]; then
    RK1="$(docker exec redis redis-cli EXISTS "posture:judge:$RT_SID" 2>/dev/null)"
    if [ "$RK1" = "0" ]; then pass "판정 상태 키 정리 (종료 후 삭제, D-37)"
    else fail "판정 상태 키 정리" "posture:judge:$RT_SID EXISTS=${RK1:-?}"; fi
  fi

  # (D-22) posture.episodes 발행 — 이 세션의 decision 4건, progress 1건 이상
  timeout 40 $KT/kafka-console-consumer.sh $BS --topic posture.episodes --from-beginning --timeout-ms 15000 \
    2>/dev/null | grep -F "$RT_SID" >"$OUT/realtime-episodes.jsonl" || true
  ND="$(grep -c '"kind":"decision"' "$OUT/realtime-episodes.jsonl" 2>/dev/null || true)"
  NP="$(grep -c '"kind":"progress"' "$OUT/realtime-episodes.jsonl" 2>/dev/null || true)"
  if [ "${ND:-0}" = "4" ] && [ "${NP:-0}" -ge 1 ]; then pass "posture.episodes 발행: decision ${ND}건, progress ${NP}건"
  else fail "posture.episodes 발행" "decision ${ND:-0}건(기대 4), progress ${NP:-0}건 — $OUT/realtime-episodes.jsonl"; fi

  sleep 3
  for g in inference-service judge; do
    L="$($KT/kafka-consumer-groups.sh $BS --describe --group "$g" 2>/dev/null | awk '$6 ~ /^[0-9]+$/ {s+=$6; n++} END{if(n) print s+0}')"
    if [ "$L" = "0" ]; then pass "실시간 컨슈머 $g lag 0"
    elif [ -z "$L" ]; then fail "실시간 컨슈머 $g" "그룹 없음 — 서비스 재빌드·재생성 확인"
    else fail "실시간 컨슈머 $g lag" "$L"; fi
  done
  # (D-53) 옛 판정 그룹 이름(api-server-cep-v1)이 남아 있으면 안내만 한다 — 지우는 법은 infra/README.md
  if $KT/kafka-consumer-groups.sh $BS --list 2>/dev/null | grep -qx api-server-cep-v1; then
    log "  (안내) 옛 컨슈머 그룹 api-server-cep-v1이 남아 있음 — 판정 그룹은 judge(D-53), infra/README.md 절차로 지운다"
  fi

  # (D-36) DLQ — 깨진 메시지를 features에 직접 넣으면 추론이 posture.dlq로 넘기고 계속 처리해야 한다
  DLQ_BEFORE_SEND="$($KT/kafka-get-offsets.sh $BS --topic posture.features)"
  printf '%s\n' 'synthetic-invalid-json' | docker exec -i kafka /opt/kafka/bin/kafka-console-producer.sh $BS --topic posture.features >>"$OUT/run.log" 2>&1
  DLQ_AFTER_SEND="$($KT/kafka-get-offsets.sh $BS --topic posture.features)"
  DLQ_SOURCE="$(python3 - "$DLQ_BEFORE_SEND" "$DLQ_AFTER_SEND" <<'PYDLQ'
import sys
def offsets(snapshot):
    return {int(part): int(end) for _, part, end in (line.split(":") for line in snapshot.splitlines())}
before, after = map(offsets, sys.argv[1:])
added = [(part, start, after.get(part)) for part, start in before.items() if after.get(part) != start]
if len(added) == 1 and added[0][2] == added[0][1] + 1:
    print(*added[0][:2])
PYDLQ
)"
  GOTDLQ=""
  if [ -n "$DLQ_SOURCE" ]; then
    for _ in $(seq 1 10); do
      GOTDLQ="$(timeout 30 $KT/kafka-console-consumer.sh $BS --topic posture.dlq --from-beginning --timeout-ms 5000 2>/dev/null | python3 -c '
import json, sys
partition, offset = map(int, sys.argv[1].split())
expected = {"reason": "JSON 파싱 실패", "source_topic": "posture.features",
            "source_partition": partition, "source_offset": offset}
for line in sys.stdin:
    if line.startswith("{") and json.loads(line) == expected:
        print("ok")
        break
' "$DLQ_SOURCE")"
      [ "$GOTDLQ" = ok ] && break; sleep 2
    done
  fi
  if [ "$GOTDLQ" = ok ]; then pass "DLQ: 깨진 메시지의 오류 사유와 원본 위치 확인 (D-36)"
  else fail "DLQ" "대응하는 네 필드 메시지 없음 — docker logs inference-service 확인"; fi
fi

# ---------------------------------------------------------------------
step "9. 판정 상태 복원 (D-37)"
if [ "$RESTART" = 0 ]; then skip "재시작 복원" "--restart 옵션으로 실행(api-server를 재시작함)"
elif [ "$E2E" = 0 ]; then skip "재시작 복원" "--no-e2e"
elif [ ! -f $TOOLS/replay_realtime.py ]; then skip "재시작 복원" "$TOOLS/replay_realtime.py 없음"
else
  R_SID="$(python3 -c 'import uuid;print(uuid.uuid4())')"
  R_USER="IT-V1R-$TS"
  RP="python3 $TOOLS/replay_realtime.py --api $API/api/realtime/features --user-id $R_USER --session-id $R_SID"
  $RP --range 0:60 >"$OUT/realtime-restart-1.log" 2>&1
  if grep -qE '성공\(202\) 60 / 실패 0' "$OUT/realtime-restart-1.log"; then pass "재시작 전 전송 60건 (시작 1 + 구간 sequence 0~58)"
  else fail "재시작 전 전송" "$OUT/realtime-restart-1.log"; fi

  # 판정기가 sequence 58까지 반영하고 사건(확정 8.0s)이 진행 중이어야 한다
  R1=""
  for _ in $(seq 1 30); do
    R1="$(curl -s -m 5 "$API/judge/sessions/$R_SID")"
    echo "$R1" | python3 -c "import json,sys;d=json.load(sys.stdin);sys.exit(0 if d.get('last_sequence')==58 and d.get('active') else 1)" 2>/dev/null && break
    R1=""; sleep 2
  done
  echo "재시작 전 판정: ${R1:-없음}" >>"$OUT/run.log"
  if [ -n "$R1" ]; then pass "재시작 전: 사건 진행 중(확정 8.0s), last_sequence 58"
  else fail "재시작 전 판정" "60초 안에 last_sequence 58·active 안 됨 (curl $API/judge/sessions/$R_SID)"; fi
  RK2="$(docker exec redis redis-cli EXISTS "posture:judge:$R_SID" 2>/dev/null)"
  if [ "$RK2" = "1" ]; then pass "Redis에 판정 상태 저장 (posture:judge:<session_id>)"
  else fail "Redis 판정 상태 저장" "EXISTS=${RK2:-?}"; fi

  RESTART_AT="$(date +%s)"
  $DC restart api-server >>"$OUT/run.log" 2>&1
  UP=0
  for _ in $(seq 1 60); do
    if curl -s -m 3 "$API/actuator/health/readiness" | python3 -c "import json,sys;sys.exit(0 if json.load(sys.stdin).get('status')=='UP' else 1)" 2>/dev/null; then UP=1; break; fi
    sleep 2
  done
  if [ "$UP" = 1 ]; then pass "api-server 재시작 → readiness UP"; else fail "api-server 재시작" "120초 안에 readiness UP 안 됨"; fi

  $RP --range 60: >"$OUT/realtime-restart-2.log" 2>&1
  if grep -qE '성공\(202\) 112 / 실패 0' "$OUT/realtime-restart-2.log"; then pass "재시작 후 전송 112건 (구간 sequence 59~169 + 종료)"
  else fail "재시작 후 전송" "$OUT/realtime-restart-2.log"; fi

  R2=""
  for _ in $(seq 1 45); do
    R2="$(curl -s -m 5 "$API/judge/sessions/$R_SID")"
    echo "$R2" | python3 -c "import json,sys;sys.exit(0 if json.load(sys.stdin).get('ended') else 1)" 2>/dev/null && break
    R2=""; sleep 2
  done
  echo "재시작 후 판정: ${R2:-없음}" >>"$OUT/run.log"
  if [ -z "$R2" ]; then fail "재시작 후 판정" "90초 안에 종료 안 됨 (docker logs api-server)"
  elif echo "$R2" | judge_expected; then pass "재시작을 넘어 같은 결과: 확정 8.0s → 재알림 68.0s → 복귀 78.0s → 종료, event_id 1~4, 누락 0${SMOOTH_NOTE}"
  else fail "재시작 후 판정" "$(echo "$R2" | head -c 600) (복원 안 됐으면 event_id가 1부터 다시·missing_ms 30000)"; fi

  if docker logs --since "$RESTART_AT" api-server 2>&1 | grep -q "판정 상태 복원 (sessionId=$R_SID"; then pass "api-server 로그: 판정 상태 복원"
  else fail "판정 상태 복원 로그" "docker logs api-server | grep '판정 상태 복원'"; fi
  RK3="$(docker exec redis redis-cli EXISTS "posture:judge:$R_SID" 2>/dev/null)"
  if [ "$RK3" = "0" ]; then pass "종료 후 판정 상태 키 삭제"; else fail "종료 후 판정 상태 키" "EXISTS=${RK3:-?}"; fi
fi

# ---------------------------------------------------------------------
step "10. 입출구 서버 (io-api, D-48)"
IO_API="${IO_API_URL:-http://127.0.0.1:$(envor IO_API_HOST_PORT 8090)}"
if ! docker inspect io-api >/dev/null 2>&1; then
  skip "입출구 서버" "io-api 컨테이너 없음 — $DC --profile io up -d --build (infra/README.md)"
else
  for c in inference io-api; do
    name="$c"; [ "$c" = inference ] && name="io-inference"
    st="$(docker inspect "$name" --format '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}-{{end}}' 2>/dev/null || echo "없음 -")"
    if [ "$st" = "running healthy" ]; then pass "$name ($st)"; else fail "$name" "상태=$st (docker logs $name)"; fi
    z="$(docker exec "$name" date +%z 2>/dev/null || echo '?')"
    if [ "$z" = "+0900" ]; then pass "$name 시간대 KST"; else fail "$name 시간대" "$z"; fi
  done
  if python3 "$TOOLS/io_api_smoke.py" --base "$IO_API" $ACCOPT >"$OUT/io-api.log" 2>&1; then
    pass "io-api REST 점검 ($(tail -1 "$OUT/io-api.log"))"
  else
    fail "io-api REST 점검" "$(grep -m3 '^FAIL' "$OUT/io-api.log" | tr '\n' ' ')(상세 $OUT/io-api.log)"
  fi
  if docker logs --since "$TS_EPOCH" io-api 2>&1 | grep -qE ' ERROR |Exception'; then
    log "  참고: io-api 로그에 ERROR/Exception — docker logs io-api 확인"
  fi
fi

# ---------------------------------------------------------------------
step "11. 판정 결과 저장 (D-30·D-51·D-39·D-54)"
# 저장 결과(GET /report/sessions/<id>)가 T-10 기대값인지 — 세션 시작 기준 ms. V2.3은 종료 사유 컬럼이 없어
# 이벤트 종료 방식은 시각으로 판정한 end_kind(RECOVERED·SESSION_END·EXCLUDED), 알림은 시각만(표시 여부 = 세션 alert_enabled).
d30_expected() {
  python3 -c "
import json,os,sys
v=json.load(sys.stdin); ev=v.get('events') or []; al=v.get('alerts') or []
e=ev[0] if len(ev)==1 else {}
if int(os.environ.get('SMOOTH_MS') or 0)==0:
    ok=(v.get('ended_ms')==85000 and float(v.get('good_sec') or -1)==15.0 and 'baseline_posture_id' not in v
        and e.get('event_seq')==1 and e.get('started_ms')==5000 and e.get('confirmed_ms')==8000
        and e.get('ended_ms')==78000 and e.get('end_kind')=='RECOVERED' and e.get('recovered_ms')==78000
        and [(a['event_seq'],a['attempted_ms'],bool(a['displayed'])) for a in al]==[(1,8000,True),(1,68000,True)])
else:  # (계획 0109) 평활: 확정·복귀는 늦어질 수만 있고, 바른 시간(good_sec)은 이탈 시작·복귀 지연만큼 바뀐다
    c=e.get('confirmed_ms') or 0
    ok=(v.get('ended_ms')==85000 and float(v.get('good_sec') or -1)>0 and 'baseline_posture_id' not in v
        and e.get('event_seq')==1 and e.get('started_ms',0)>=5000 and c>=8000 and c-e.get('started_ms',0)==3000
        and e.get('ended_ms',0)>=78000 and e.get('end_kind')=='RECOVERED' and e.get('recovered_ms')==e.get('ended_ms')
        and [(a['event_seq'],a['attempted_ms'],bool(a['displayed'])) for a in al]==[(1,c,True),(1,c+60000,True)])
sys.exit(0 if ok else 1)"
}
STORE="$(curl -s -m 5 "$API/report/store")"
echo "report/store: ${STORE:-없음}" >>"$OUT/run.log"
if [ "$E2E" = 0 ]; then skip "판정 결과 저장" "--no-e2e"
elif ! echo "$STORE" | python3 -c "import json,sys;json.load(sys.stdin)" 2>/dev/null; then
  fail "판정 결과 저장 (D-30)" "GET /report/store 응답 없음 — api-server 재빌드 확인"
elif ! echo "$STORE" | python3 -c "import json,sys;sys.exit(0 if json.load(sys.stdin).get('testFixturesEnabled') else 1)"; then
  skip "판정 결과 저장 (D-30)" "REPORT_TEST_FIXTURES_ENABLED=false — 시험 서버 .env에 true로 켜면 시험 계정·세션 행을 만들어 확인"
elif [ ! -f $TOOLS/replay_realtime.py ]; then skip "판정 결과 저장 (D-30)" "$TOOLS/replay_realtime.py 없음"
else
  D_SID="$(python3 -c 'import uuid;print(uuid.uuid4())')"
  CR="$(curl -s -m 10 -X POST "$API/report/test/sessions/$D_SID")"
  echo "시험 세션 생성: $CR" >>"$OUT/run.log"
  if echo "$CR" | grep -q '"user_account_id"'; then pass "시험 계정·세션 행 생성 (DB-6, 기준 자세는 DB에 없음 — 계획 0107, $D_SID)"
  else fail "시험 계정·세션 행 생성" "$(echo "$CR" | head -c 300)"; fi

  python3 $TOOLS/replay_realtime.py --api "$API/api/realtime/features" --user-id "IT-D30-$TS" --session-id "$D_SID" \
    >"$OUT/d30-replay.log" 2>&1
  DV=""
  for _ in $(seq 1 30); do
    DV="$(curl -s -m 5 "$API/report/sessions/$D_SID")"
    echo "$DV" | python3 -c "import json,sys;sys.exit(0 if json.load(sys.stdin).get('ended_ms') is not None else 1)" 2>/dev/null && break
    DV=""; sleep 2
  done
  echo "저장 결과: ${DV:-없음}" >>"$OUT/run.log"
  if [ -z "$DV" ]; then fail "판정 결과 저장" "60초 안에 세션 종료가 저장되지 않음 (curl $API/report/store, docker logs api-server | grep 판정 결과 저장)"
  elif echo "$DV" | d30_expected; then pass "저장: 세션 종료(85.0s, good_sec 15.0) · 붕괴 1(시작 5.0s → 확정 8.0s → 회복 78.0s) · 알림 2(8.0s·68.0s, 표시)${SMOOTH_NOTE}"
  else fail "판정 결과 저장" "$(echo "$DV" | head -c 700) (기대: 이벤트 1·알림 2·종료 85.0s)"; fi

  # 재전송 시험(C-3) — 같은 decision을 다시 넣어도 행·순번이 그대로여야 한다
  timeout 40 $KT/kafka-console-consumer.sh $BS --topic posture.episodes --from-beginning --timeout-ms 15000 \
    2>/dev/null | grep -F "$D_SID" | grep -F '"kind":"decision"' >"$OUT/d30-decisions.jsonl" || true
  NDD="$(wc -l <"$OUT/d30-decisions.jsonl" | tr -d ' ')"
  AP="$(curl -s -m 20 -X POST -H 'Content-Type: text/plain' --data-binary @"$OUT/d30-decisions.jsonl" "$API/report/test/apply")"
  echo "다시 넣기: $AP" >>"$OUT/run.log"
  DV2="$(curl -s -m 5 "$API/report/sessions/$D_SID")"
  SAME="$(python3 - "$DV" "$DV2" "$AP" <<'PYD'
import json,sys
a,b,ap=(json.loads(x) for x in sys.argv[1:4])
keys=('events','alerts','ended_ms','good_sec')
print('same' if all(a.get(k)==b.get(k) for k in keys) and not ap.get('errors') and ap.get('applied',0)>0 else 'diff')
PYD
)"
  if [ "$NDD" = "4" ] && [ "$SAME" = "same" ]; then pass "재전송 멱등: decision 4건을 다시 넣어도 행·순번 그대로 (C-3)"
  else fail "재전송 멱등" "decision ${NDD}건(기대 4), 결과 $SAME — $OUT/run.log"; fi

  # (D-54) 알림 토픽 — 알림 켜진 시험 세션: 확정·재알림 2건만, 위의 다시 넣기(재전송)는 다시 내지 않는다
  timeout 40 $KT/kafka-console-consumer.sh $BS --topic posture.alerts --from-beginning --timeout-ms 10000 \
    2>/dev/null | grep -F "$D_SID" >"$OUT/d54-alerts.jsonl" || true
  ALERTS="$(python3 - "$OUT/d54-alerts.jsonl" "$D_SID" <<'PYA'
import json,sys
rows=[json.loads(l) for l in open(sys.argv[1]) if l.strip()]
ok=all(r.get('schema_version')=='1.0' and r.get('kind')=='alert' and r.get('session_id')==sys.argv[2]
       and set(r.get('body',{}))=={'event_id','kind','deviation_type','timestamp_ms','onset_ms'} for r in rows)
print(('ok ' if ok else 'bad ')+' '.join(f"{r['body']['kind']}@{r['body']['timestamp_ms']}" for r in rows if 'body' in r))
PYA
)"
  echo "알림 토픽: $ALERTS" >>"$OUT/run.log"
  ALERTS_SMOOTHED="$(echo "$ALERTS" | python3 -c "
import re,sys
m=re.fullmatch(r'ok collapse_confirmed@(\d+) reminder@(\d+)', sys.stdin.read().strip())
print('ok' if m and int(m[1])>=8000 and int(m[2])-int(m[1])==60000 else 'bad')")"
  if [ "$ALERTS" = "ok collapse_confirmed@8000 reminder@68000" ]; then pass "알림 토픽 posture.alerts: 확정 8.0s·재알림 68.0s 2건, 재전송은 다시 안 냄 (D-54)"
  elif [ "$SMOOTH_MS" != 0 ] && [ "$ALERTS_SMOOTHED" = ok ]; then pass "알림 토픽 posture.alerts(평활 ${SMOOTH_MS}ms): 확정(≥8.0s)·재알림(확정+60s) 2건, 재전송은 다시 안 냄 (D-54) — $ALERTS"
  else fail "알림 토픽 posture.alerts" "${ALERTS:-없음} (기대: collapse_confirmed@8000 reminder@68000 — $OUT/d54-alerts.jsonl, GET /report/store alertsPublished)"; fi

  sleep 2
  L="$($KT/kafka-consumer-groups.sh $BS --describe --group report-store 2>/dev/null | awk '$6 ~ /^[0-9]+$/ {s+=$6; n++} END{if(n) print s+0}')"
  if [ "$L" = "0" ]; then pass "저장 컨슈머 report-store lag 0"
  elif [ -z "$L" ]; then fail "저장 컨슈머 report-store" "그룹 없음 — REPORT_STORE_ENABLED·재빌드 확인"
  else fail "저장 컨슈머 report-store lag" "$L"; fi

  # (D-39) 제외 구간: 정상 2s → 휴식 2.5s → 정상 2s, 마지막 구간 뒤 1.5s 공백으로 종료
  #   기대 excluded_interval = PAUSE [2000, 4500) · MISSING [6500, 8000), 세션 종료 8000, good_sec 4.0
  X_SID="$(python3 -c 'import uuid;print(uuid.uuid4())')"
  XC="$(curl -s -m 10 -X POST "$API/report/test/sessions/$X_SID")"
  echo "제외 구간 시험 세션: $XC" >>"$OUT/run.log"
  python3 $TOOLS/replay_realtime.py --api "$API/api/realtime/features" --user-id "IT-D39-$TS" --session-id "$X_SID" \
    --normal-sec 2 --rest-sec 2.5 --bad-sec 0 --recover-sec 2 --end-gap-ms 1500 >"$OUT/d39-replay.log" 2>&1
  XV=""
  for _ in $(seq 1 30); do
    XV="$(curl -s -m 5 "$API/report/sessions/$X_SID")"
    echo "$XV" | python3 -c "import json,sys;sys.exit(0 if json.load(sys.stdin).get('ended_ms') is not None else 1)" 2>/dev/null && break
    XV=""; sleep 2
  done
  echo "제외 구간 저장 결과: ${XV:-없음}" >>"$OUT/run.log"
  if [ -z "$XV" ]; then fail "제외 구간 저장 (D-39)" "60초 안에 세션 종료가 저장되지 않음 — $OUT/d39-replay.log"
  elif echo "$XV" | python3 -c "
import json,sys
v=json.load(sys.stdin)
x=[(r['started_ms'],r['ended_ms'],r['exclusion_reason']) for r in v.get('excluded') or []]
sys.exit(0 if x==[(2000,4500,'PAUSE'),(6500,8000,'MISSING')] and v.get('ended_ms')==8000 and float(v.get('good_sec') or -1)==4.0 else 1)"
  then pass "제외 구간 저장: PAUSE 2.0~4.5s · MISSING 6.5~8.0s, 종료 8.0s·good_sec 4.0 (D-39)"
  else fail "제외 구간 저장 (D-39)" "$(echo "$XV" | head -c 500) (기대: PAUSE 2000~4500·MISSING 6500~8000)"; fi

  if [ "${KEEP_D30:-0}" = 1 ]; then skip "시험 세션 삭제" "KEEP_D30=1 — $D_SID·$X_SID 남겨 둠"
  else
    DEL="$(curl -s -m 10 -X DELETE "$API/report/test/sessions/$D_SID")"
    DEL2="$(curl -s -m 10 -X DELETE "$API/report/test/sessions/$X_SID")"
    if echo "$DEL" | grep -q '"deletedSessions": *1' && echo "$DEL2" | grep -q '"deletedSessions": *1'; then
      pass "시험 세션·계정 삭제 2개 (이벤트·알림·제외 구간은 CASCADE)"
    else fail "시험 세션 삭제" "$DEL / $DEL2"; fi
  fi
fi

# ---------------------------------------------------------------------
step "12. 실시간 WebSocket 왕복 (D-57 3단계)"
# 앱처럼 io-api /realtime에 좌표 167구간을 보내고 decision·alert·closed와 DB 기록(처리 서비스 /report/sessions)을 확인한다.
# 판정 경로(io-api POSEGOOD_REALTIME_PIPELINE)가 local이든 kafka든 같은 결과여야 한다 — 두 값으로 한 번씩 돌려 비교(계획 0031).
# (D-57) --kafka: io-api만 kafka 경로로 다시 띄운다. 끝나면(중간에 멈춰도) .env 값으로 되돌린다.
KAFKA_SWITCHED=0
WS_SID=""  # (D-116) kafka 경로 WebSocket 왕복 세션 — 17단계 J1 앱 경로 적재 확인
io_api_pipeline() { docker exec io-api printenv POSEGOOD_REALTIME_PIPELINE 2>/dev/null || true; }
io_api_up() { # $1 = kafka 이면 그 값으로, 비우면 .env 값으로 io-api를 다시 만든다
  if [ -n "${1:-}" ]; then POSEGOOD_REALTIME_PIPELINE="$1" \
    $DC --profile io --profile edge up -d --no-deps --no-build --force-recreate io-api
  else $DC --profile io --profile edge up -d --no-deps --no-build --force-recreate io-api; fi >>"$OUT/run.log" 2>&1
  for _ in $(seq 1 45); do
    [ "$(docker inspect io-api --format '{{if .State.Health}}{{.State.Health.Status}}{{end}}' 2>/dev/null)" = healthy ] && return 0
    sleep 2
  done
  return 1
}
restore_io_api() {
  if [ "$KAFKA_SWITCHED" = 1 ]; then KAFKA_SWITCHED=0; io_api_up || true; fi
}
dlq_end() { $KT/kafka-get-offsets.sh $BS --topic posture.dlq 2>/dev/null | awk -F: '{s+=$3} END {print s+0}'; }
if [ "$KAFKA_MODE" = 1 ] && [ "$E2E" = 1 ] && docker inspect io-api >/dev/null 2>&1; then
  trap restore_io_api EXIT
  DLQ_BEFORE="$(dlq_end)"
  KAFKA_SWITCHED=1
  if io_api_up kafka && [ "$(io_api_pipeline)" = kafka ]; then pass "io-api를 kafka 경로로 다시 띄움 (POSEGOOD_REALTIME_PIPELINE=kafka, healthy)"
  else fail "io-api kafka 전환" "healthy가 안 됨 또는 값이 kafka가 아님 — docker logs io-api"; fi
fi
if [ "$E2E" = 0 ]; then skip "실시간 WebSocket 왕복" "--no-e2e"
elif ! docker inspect io-api >/dev/null 2>&1; then skip "실시간 WebSocket 왕복" "io-api 컨테이너 없음"
elif [ ! -f "$TOOLS/ws_realtime_smoke.py" ]; then skip "실시간 WebSocket 왕복" "$TOOLS/ws_realtime_smoke.py 없음"
else
  PIPE="$(docker exec io-api printenv POSEGOOD_REALTIME_PIPELINE 2>/dev/null || true)"
  PIPE="${PIPE:-local}"
  if python3 "$TOOLS/ws_realtime_smoke.py" --base "$IO_API" --report "$API" --pipeline "$PIPE" $ACCOPT >"$OUT/ws-realtime.log" 2>&1; then
    pass "WebSocket 왕복 [$PIPE] — 확정 8.0s·재알림 68.0s·회복 78.0s·종료 85.0s, 알림 2, closed(ended), DB 제외 구간 2 ($(tail -1 "$OUT/ws-realtime.log"))"
    # (D-116) kafka 경로면 이 앱 경로 세션을 17단계에서 J1 --session으로 적재해 본다
    [ "$PIPE" = kafka ] && WS_SID="$(sed -n 's/^  세션: \([0-9a-f-]\{36\}\)$/\1/p' "$OUT/ws-realtime.log" | head -1)"
  else
    fail "WebSocket 왕복 [$PIPE]" "$(grep -m3 '^FAIL' "$OUT/ws-realtime.log" | tr '\n' ' ')(상세 $OUT/ws-realtime.log)"
  fi
fi

# ---------------------------------------------------------------------
step "13. FE ↔ BE 연동 — 화면 nginx(web) 경유 (T-13)"
# (T-13 1단계) 서버 PC 안에서 FE 화면 컨테이너(팀 frontend.Dockerfile = 화면 + infra/nginx/default.conf)와 io-api를 함께 띄우고,
#   브라우저가 쓰는 같은 경로(/api/…, /api/realtime)로 REST 점검·WebSocket 왕복이 io-api 직접(10·12단계)과 같은지 본다.
WEB="http://127.0.0.1:$(envor WEB_HOST_PORT 8088)"
if ! docker inspect web >/dev/null 2>&1; then
  skip "FE ↔ BE 연동" "web 컨테이너 없음 — $DC --profile io up -d --build web"
else
  st="$(docker inspect web --format '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}-{{end}}' 2>/dev/null)"
  if [ "$st" = "running healthy" ]; then pass "web (FE 화면 + nginx, $st)"; else fail "web" "상태=$st (docker logs web)"; fi
  b="$(docker port web 2>/dev/null | awk '{print $3}' | grep -vE '^127\.0\.0\.1:' | tr '\n' ' ')"
  if [ -z "$b" ]; then pass "web 포트는 서버 PC 안(127.0.0.1)에만"; else fail "web 포트" "$b — .env WEB_BIND=127.0.0.1"; fi
  if curl -s -m 10 "$WEB/" | grep -qi '<div id="root"'; then pass "화면 $WEB/ (index.html)"
  else fail "화면 $WEB/" "index.html이 아님 (docker logs web)"; fi
  if python3 "$TOOLS/io_api_smoke.py" --base "$WEB/api" $ACCOPT >"$OUT/web-rest.log" 2>&1; then
    pass "화면 경유 REST 점검 $WEB/api ($(tail -1 "$OUT/web-rest.log"))"
  else
    fail "화면 경유 REST 점검" "$(grep -m3 '^FAIL' "$OUT/web-rest.log" | tr '\n' ' ')(상세 $OUT/web-rest.log)"
  fi
  if [ "$E2E" = 1 ]; then
    if python3 "$TOOLS/ws_realtime_smoke.py" --base "$WEB/api" --report "$API" --pipeline "${PIPE:-local}" $ACCOPT \
      >"$OUT/web-ws.log" 2>&1; then
      pass "화면 경유 WebSocket 왕복 /api/realtime ($(tail -1 "$OUT/web-ws.log"))"
    else
      fail "화면 경유 WebSocket 왕복" "$(grep -m3 '^FAIL' "$OUT/web-ws.log" | tr '\n' ' ')(상세 $OUT/web-ws.log)"
    fi
  fi
fi

# ---------------------------------------------------------------------
step "14. 인터넷 공개 입구 — gateway·Cloudflare 터널 (D-43)"
# 화면은 Vercel, 서버는 API 전용 gateway만 터널로 공개한다. 인증 없는 처리 서비스·추론 포트는 서버 PC 안에서만.
for pair in api-server:API_SERVER_BIND inference-service:INFERENCE_BIND; do
  c="${pair%%:*}"; var="${pair#*:}"
  docker inspect "$c" >/dev/null 2>&1 || continue
  b="$(docker port "$c" 2>/dev/null | awk '{print $3}' | grep -vE '^127\.0\.0\.1:' | tr '\n' ' ')"
  if [ -z "$b" ]; then pass "$c 포트는 서버 PC 안(127.0.0.1)에만"
  else fail "$c 포트" "$b — .env $var=127.0.0.1 뒤 $DC up -d --no-build $c (env.example 3장)"; fi
done
if ! docker inspect gateway >/dev/null 2>&1; then
  skip "gateway (API 전용 nginx)" "gateway 컨테이너 없음 — $DC --profile io up -d --no-build gateway"
else
  st="$(docker inspect gateway --format '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}-{{end}}' 2>/dev/null)"
  if [ "$st" = "running healthy" ]; then pass "gateway ($st)"; else fail "gateway" "상태=$st (docker logs gateway)"; fi
  if [ -z "$(docker port gateway 2>/dev/null)" ]; then pass "gateway 호스트 포트 없음 (cloudflared만 같은 망에서)"
  else fail "gateway 포트" "$(docker port gateway | tr '\n' ' ') — gateway는 포트를 열지 않는다"; fi
  if docker exec gateway wget -q -O - http://127.0.0.1/api/health 2>>"$OUT/run.log" | grep -q '"status":"ok"'; then
    pass "gateway → io-api /api/health"
  else fail "gateway → io-api" "/api/health 실패 — io-api 별칭 api·app-network (docker logs gateway)"; fi
  for path in / /actuator/health /index.html; do
    if docker exec gateway wget -q -S -O /dev/null "http://127.0.0.1$path" 2>&1 | grep -q ' 404'; then pass "gateway $path 는 404 (화면·운영 경로 없음)"
    else fail "gateway $path" "404가 아님 — infra/nginx/gateway.conf"; fi
  done
fi
if docker inspect cloudflared >/dev/null 2>&1; then
  st="$(docker inspect cloudflared --format '{{.State.Status}}' 2>/dev/null)"
  if [ "$st" = "running" ] && docker logs cloudflared 2>&1 | grep -q 'Registered tunnel connection'; then
    pass "cloudflared 터널 연결 (Registered tunnel connection)"
  else fail "cloudflared" "상태=$st, 터널 연결 기록 없음 — docker logs cloudflared(토큰 값은 출력하지 않는다)"; fi
  TOKF="infra/compose/secrets/cloudflared.env"
  if [ -f "$TOKF" ] && [ "$(stat -c %a "$TOKF")" = "600" ] && [ -s "$TOKF" ]; then pass "터널 토큰 파일 (비어 있지 않음·600, 값은 출력 안 함)"
  else fail "터널 토큰 파일" "$TOKF 가 없거나 비었거나 권한이 600이 아님"; fi
else
  skip "Cloudflare 터널" "cloudflared 없음 — 공개할 때만 $DC --profile io --profile edge up -d --no-build cloudflared"
fi
PUB="$(envval PUBLIC_API_URL)"; PUB="${PUB%/}"
if [ -z "$PUB" ] || ! docker inspect cloudflared >/dev/null 2>&1; then
  skip "터널 경유 확인" "PUBLIC_API_URL이 비었거나 cloudflared 없음"
else
  if curl -s -m 15 "$PUB/health" | grep -q '"status":"ok"'; then pass "터널 경유 $PUB/health"
  else fail "터널 경유 $PUB/health" "530이면 cloudflared 미연결, 502면 gateway 연결(config.yml)"; fi
  for path in / /actuator/health; do
    code="$(curl -s -o /dev/null -w '%{http_code}' -m 15 "$PUB$path")"
    if [ "$code" = "404" ]; then pass "터널 경유 $path 는 404"; else fail "터널 경유 $path" "HTTP $code (기대 404)"; fi
  done
  ORIG="$(envval POSEGOOD_CORS_ALLOWED_ORIGINS | cut -d, -f1)"
  if [ -z "$ORIG" ]; then skip "CORS 사전 확인" "POSEGOOD_CORS_ALLOWED_ORIGINS 비어 있음"
  else
    HDR="$(curl -s -m 15 -o /dev/null -D - -X OPTIONS "$PUB/api/auth/login" -H "Origin: $ORIG" \
      -H "Access-Control-Request-Method: POST" -H "Access-Control-Request-Headers: content-type" | tr -d '\r')"
    if echo "$HDR" | grep -qi "^access-control-allow-origin: $ORIG\$" && echo "$HDR" | grep -qi '^access-control-allow-credentials: true'; then
      pass "CORS 사전 확인 OPTIONS /api/auth/login (Origin $ORIG, credentials)"
    else fail "CORS 사전 확인" "허용 헤더 없음 — 끝 /·오타, docker exec io-api printenv POSEGOOD_CORS_ALLOWED_ORIGINS"; fi
  fi
  if python3 "$TOOLS/io_api_smoke.py" --base "$PUB/api" $ACCOPT >"$OUT/public-rest.log" 2>&1; then
    pass "터널 경유 REST 점검 $PUB/api ($(tail -1 "$OUT/public-rest.log"))"
  else fail "터널 경유 REST 점검" "$(grep -m3 '^FAIL' "$OUT/public-rest.log" | tr '\n' ' ')(상세 $OUT/public-rest.log — 403이면 Cloudflare 봇 차단·요청 제한 규칙)"; fi
  if [ "$E2E" = 1 ]; then
    WSO="$(envval POSEGOOD_REALTIME_ALLOWED_ORIGINS | cut -d, -f1)"
    if python3 "$TOOLS/ws_realtime_smoke.py" --base "$PUB/api" --report "$API" ${WSO:+--origin "$WSO"} $ACCOPT \
      --pipeline "${PIPE:-local}" >"$OUT/public-ws.log" 2>&1; then
      pass "터널 경유 wss 왕복 /api/realtime (Origin ${WSO:-같은 출처}, $(tail -1 "$OUT/public-ws.log"))"
    else fail "터널 경유 wss 왕복" "$(grep -m3 '^FAIL' "$OUT/public-ws.log" | tr '\n' ' ')(상세 $OUT/public-ws.log)"; fi
  fi
fi

# ---------------------------------------------------------------------
# (D-57) --kafka 마무리: 처리 서비스와 입출구 결과 구독이 다 읽었는지(lag 0), 처리 못 한 메시지가 없는지 보고 local로 되돌린다.
if [ "$KAFKA_SWITCHED" = 1 ]; then
  LAG=""
  for _ in $(seq 1 10); do
    LAG="$($KT/kafka-consumer-groups.sh $BS --describe --group inference-service --group judge --group report-store \
      --group io-ws-io-api 2>/dev/null | awk '$2 !~ /\.v[0-9]+$/ && $6 ~ /^[0-9]+$/ && $6 != "0" {print $1"/"$2"/"$3"="$6}' | tr '\n' ' ')"   # 옛 이름 토픽(.v1)의 남은 읽은 위치는 빼고(io-ws-io-api는 그룹 이름이 그대로라 남음, D-94)
    [ -z "$LAG" ] && break
    sleep 2
  done
  if [ -z "$LAG" ]; then pass "kafka 경로 컨슈머 lag 0 (추론·판정·저장·입출구 결과 구독 io-ws-io-api)"
  else fail "kafka 경로 컨슈머 lag" "$LAG"; fi
  DLQ_AFTER="$(dlq_end)"
  if [ "$DLQ_AFTER" = "$DLQ_BEFORE" ]; then pass "posture.dlq 증가 0 (kafka 경로 왕복 동안)"
  else fail "posture.dlq" "$DLQ_BEFORE → $DLQ_AFTER — docker exec kafka … --topic posture.dlq"; fi
  restore_io_api
  if [ "$(io_api_pipeline)" = "$(envor POSEGOOD_REALTIME_PIPELINE local)" ]; then
    pass "io-api를 .env 값($(io_api_pipeline))으로 되돌림"
  else fail "io-api 되돌리기" "지금 $(io_api_pipeline) — $DC --profile io --profile edge up -d --no-deps --no-build --force-recreate io-api"; fi
fi

step "15. Spark 배치 J2 — 일별 통계 daily_stat (D-05)"
# 오늘(KST) 시험 세션 2개를 만들어(11단계와 같은 재생) J2를 오늘 날짜·그 시험 계정만으로 돌리고, 저장된 행을 확인한다
# (운영 cron은 어제 날짜, 실제 사용자 행은 건드리지 않음).
#   A: T-10 기본 재생 85.0s · good 15.0 · 붕괴 1(알림 있음)  /  B: D-39 재생 8.0s · good 4.0 · PAUSE 2.5s + MISSING 1.5s
# 시험 세션을 지우면 시험 계정과 daily_stat 행도 함께 지워진다(FK CASCADE). 처음 실행은 MySQL JDBC 드라이버를 받는다.
if [ "$E2E" = 0 ]; then skip "J2 일별 통계" "--no-e2e"
elif [ ! -x $TOOLS/batch.sh ]; then skip "J2 일별 통계" "$TOOLS/batch.sh 없음"
elif ! docker exec spark test -f /opt/jobs/j2_daily_stat.py 2>/dev/null; then
  fail "J2 잡 코드" "spark 컨테이너에 /opt/jobs/j2_daily_stat.py 없음 — $DC up -d --no-build spark (bigdata/jobs 마운트)"
elif ! curl -s -m 5 "$API/report/store" | python3 -c "import json,sys;sys.exit(0 if json.load(sys.stdin).get('testFixturesEnabled') else 1)" 2>/dev/null; then
  skip "J2 일별 통계" "REPORT_TEST_FIXTURES_ENABLED=false — 시험 세션을 만들 수 없음"
else
  JDAY="$(TZ=Asia/Seoul date +%F)"
  J_A="$(python3 -c 'import uuid;print(uuid.uuid4())')"; J_B="$(python3 -c 'import uuid;print(uuid.uuid4())')"
  UA="$(curl -s -m 10 -X POST "$API/report/test/sessions/$J_A" | python3 -c "import json,sys;print(json.load(sys.stdin).get('user_account_id',''))" 2>/dev/null)"
  UB="$(curl -s -m 10 -X POST "$API/report/test/sessions/$J_B" | python3 -c "import json,sys;print(json.load(sys.stdin).get('user_account_id',''))" 2>/dev/null)"
  if [ -z "$UA" ] || [ -z "$UB" ]; then fail "J2 시험 세션 생성" "user_account_id 없음 — $OUT/run.log"
  else
    python3 $TOOLS/replay_realtime.py --api "$API/api/realtime/features" --user-id "IT-J2A-$TS" --session-id "$J_A" >"$OUT/j2-replay-a.log" 2>&1
    python3 $TOOLS/replay_realtime.py --api "$API/api/realtime/features" --user-id "IT-J2B-$TS" --session-id "$J_B" \
      --normal-sec 2 --rest-sec 2.5 --bad-sec 0 --recover-sec 2 --end-gap-ms 1500 >"$OUT/j2-replay-b.log" 2>&1
    VA=""; VB=""
    for _ in $(seq 1 30); do
      VA="$(curl -s -m 5 "$API/report/sessions/$J_A")"; VB="$(curl -s -m 5 "$API/report/sessions/$J_B")"
      python3 -c "import json,sys;sys.exit(0 if all(json.loads(a).get('ended_ms') is not None for a in sys.argv[1:]) else 1)" "$VA" "$VB" 2>/dev/null && break
      sleep 2
    done
    echo "J2 시험 세션: A=$VA B=$VB" >>"$OUT/run.log"
    # 기대값: 저장 결과(report/sessions)에서 계산 — 유효 = 세션 길이 − 제외 구간 합(0.1초 아래 버림)
    EXP="$(python3 - "$VA" "$VB" "$UA" "$UB" <<'PYJ'
import json,sys
out=[]
for raw,uid in zip(sys.argv[1:3],sys.argv[3:5]):
    v=json.loads(raw); end=v['ended_ms']
    ex=sum(max(0,min(x['ended_ms'] if x['ended_ms'] is not None else end,end)-max(x['started_ms'],0)) for x in v.get('excluded') or [])
    ds=(end-ex)//100; ev=v.get('events') or []
    out.append({'user_account_id':int(uid),'valid_sec':f"{ds//10}.{ds%10}",'good_sec':f"{float(v['good_sec']):.1f}",
                'session_count':1,'event_count':len(ev),
                'alerted_event_count':len({a['event_seq'] for a in v.get('alerts') or [] if a.get('displayed')}),
                'min_until_collapse_sec':None,'max_until_collapse_sec':None})
print(json.dumps(sorted(out,key=lambda r:r['user_account_id'])))
PYJ
)"
    echo "J2 기대값: $EXP" >>"$OUT/run.log"
    j2_show() { $TOOLS/batch.sh j2 --date "$JDAY" --user "$UA,$UB" --show 2>>"$OUT/run.log" | grep -m1 '^{' ; }
    if timeout 600 $TOOLS/batch.sh j2 --date "$JDAY" --user "$UA,$UB" >"$OUT/j2-run1.log" 2>&1; then pass "J2 실행 (spark-submit, $JDAY, 시험 계정 2명)"
    else fail "J2 실행" "$(tail -3 "$OUT/j2-run1.log" | tr '\n' ' ') — tools/platform/batch-logs/ 확인"; fi
    S1="$(j2_show)"; echo "J2 저장 행: $S1" >>"$OUT/run.log"
    if python3 -c "import json,sys;sys.exit(0 if json.loads(sys.argv[1])['stored']==json.loads(sys.argv[2]) else 1)" "$S1" "$EXP" 2>/dev/null; then
      pass "daily_stat 2행 — A 유효·good 15.0·붕괴 1·알림 이벤트 1, B 유효 4.0·good 4.0, 5분 미만이라 붕괴까지 시간 NULL"
    else fail "daily_stat 값" "저장 ${S1:-없음} / 기대 $EXP"; fi
    timeout 600 $TOOLS/batch.sh j2 --date "$JDAY" --user "$UA,$UB" >"$OUT/j2-run2.log" 2>&1
    S2="$(j2_show)"
    if [ -n "$S1" ] && [ "$S1" = "$S2" ] && grep -q "OK $JDAY 변경 없음" "$OUT/j2-run2.log"; then
      pass "J2 다시 실행 — 계산 결과가 저장된 행과 같아 쓰지 않음 (변경 없음, 멱등)"
    else fail "J2 재실행" "1차 $S1 / 2차 ${S2:-없음} / 로그 $(grep -m1 -oE 'OK [0-9-]+ [^—]*' "$OUT/j2-run2.log")"; fi
    # (D-81) --days: 끝 날짜부터 N일 — 날짜마다 한 줄, 오늘은 변경 없음
    J2D="$(timeout 600 $TOOLS/batch.sh j2 --date "$JDAY" --days 2 --user "$UA,$UB" --dry-run 2>>"$OUT/run.log" | grep '^{')"
    echo "J2 --days 2: $J2D" >>"$OUT/run.log"
    if python3 -c "
import json,sys
r=[json.loads(l) for l in sys.argv[1].splitlines()]
sys.exit(0 if len(r)==2 and r[1]['stat_date']==sys.argv[2] and r[1]['changed'] is False and r[0]['stat_date']<r[1]['stat_date'] else 1)" "$J2D" "$JDAY" 2>/dev/null
    then pass "J2 --days 2 (dry-run) — 이틀을 오래된 날부터, 오늘은 변경 없음 (D-81)"
    else fail "J2 --days" "결과 ${J2D:-없음}"; fi
    if [ "${KEEP_J2:-0}" = 1 ]; then skip "J2 시험 세션 삭제" "KEEP_J2=1 — $J_A·$J_B 남겨 둠"
    else
      curl -s -m 10 -X DELETE "$API/report/test/sessions/$J_A" >>"$OUT/run.log"; curl -s -m 10 -X DELETE "$API/report/test/sessions/$J_B" >>"$OUT/run.log"
      S3="$(j2_show)"
      if python3 -c "import json,sys;sys.exit(0 if json.loads(sys.argv[1])['stored']==[] else 1)" "$S3" 2>/dev/null; then
        pass "시험 세션·계정 삭제 → daily_stat 행도 사라짐 (FK CASCADE)"
      else fail "J2 시험 행 정리" "남은 행 ${S3:-확인 실패}"; fi
    fi
  fi
fi

step "16. Spark 배치 J3 — 탈퇴 최종 삭제 (D-49)"
# 시험 계정 2개(C·D)를 탈퇴 상태로 만든다(tests/batch_testkit.py — 시험 계정만 건드림):
#   C: 세션(재생으로 종료) + J2 일별 통계 + HDFS 세션 폴더·feature_archive, 폐쇄 31일 전 → J3 기본(30일)이 지움
#   D: 세션만, 폐쇄 29일 전 → 기본 실행에서는 남고, --grace-days 0 --user D 로 지움(정리 겸 유예 옵션 확인)
# 운영 cron은 --user 없이 돈다. 여기서는 --user로 시험 계정만 대상으로 한다.
j3_kit() { docker exec spark /opt/spark/bin/spark-submit --master 'local[1]' \
  --packages "${MYSQL_JDBC_PACKAGE:-com.mysql:mysql-connector-j:8.4.0}" --conf spark.jars.ivy=/opt/spark-ivy \
  --conf spark.driver.extraJavaOptions=-Duser.timezone=Asia/Seoul /tmp/batch_testkit.py "$@" 2>>"$OUT/j3-kit.log" | grep -m1 '^[[{]' ; }
if [ "$E2E" = 0 ]; then skip "J3 탈퇴 삭제" "--no-e2e"
elif ! docker exec spark test -f /opt/jobs/j3_withdrawal_delete.py 2>/dev/null; then
  fail "J3 잡 코드" "spark 컨테이너에 /opt/jobs/j3_withdrawal_delete.py 없음 — $DC up -d --no-build spark (bigdata/jobs 마운트)"
elif ! curl -s -m 5 "$API/report/store" | python3 -c "import json,sys;sys.exit(0 if json.load(sys.stdin).get('testFixturesEnabled') else 1)" 2>/dev/null; then
  skip "J3 탈퇴 삭제" "REPORT_TEST_FIXTURES_ENABLED=false — 시험 계정을 만들 수 없음"
elif ! docker cp tests/batch_testkit.py spark:/tmp/batch_testkit.py >/dev/null 2>&1; then
  fail "J3 시험 도구" "tests/batch_testkit.py를 spark 컨테이너에 복사 못 함 (저장소 루트에서 실행)"
else
  JDAY="$(TZ=Asia/Seoul date +%F)"
  J_C="$(python3 -c 'import uuid;print(uuid.uuid4())')"; J_D="$(python3 -c 'import uuid;print(uuid.uuid4())')"
  UC="$(curl -s -m 10 -X POST "$API/report/test/sessions/$J_C" | python3 -c "import json,sys;print(json.load(sys.stdin).get('user_account_id',''))" 2>/dev/null)"
  UD="$(curl -s -m 10 -X POST "$API/report/test/sessions/$J_D" | python3 -c "import json,sys;print(json.load(sys.stdin).get('user_account_id',''))" 2>/dev/null)"
  if [ -z "$UC" ] || [ -z "$UD" ]; then fail "J3 시험 계정 생성" "user_account_id 없음 — $OUT/run.log"
  else
    python3 $TOOLS/replay_realtime.py --api "$API/api/realtime/features" --user-id "IT-J3C-$TS" --session-id "$J_C" \
      --normal-sec 2 --rest-sec 2.5 --bad-sec 0 --recover-sec 2 --end-gap-ms 1500 >"$OUT/j3-replay-c.log" 2>&1
    for _ in $(seq 1 30); do
      curl -s -m 5 "$API/report/sessions/$J_C" | python3 -c "import json,sys;sys.exit(0 if json.load(sys.stdin).get('ended_ms') is not None else 1)" 2>/dev/null && break
      sleep 2
    done
    timeout 600 $TOOLS/batch.sh j2 --date "$JDAY" --user "$UC" >"$OUT/j3-j2.log" 2>&1
    PC="$(j3_kit prepare --user "$UC" --closed-days 31 --session "$J_C")"
    PD="$(j3_kit prepare --user "$UD" --closed-days 29)"
    echo "J3 준비: C=$PC D=$PD" >>"$OUT/run.log"
    B0="$(j3_kit status --user "$UC,$UD")"; echo "J3 전: $B0" >>"$OUT/run.log"
    if python3 - "$B0" <<'PYK'
import json,sys
c,d=json.loads(sys.argv[1])
ok=(c['user_account']==1 and c['monitor_session']==1 and c['daily_stat']==1
    and c['feature_archive']==1 and c['request_status']=='REQUESTED' and c['hdfs_user_folder']
    and d['user_account']==1 and d['request_status']=='REQUESTED')
sys.exit(0 if ok else 1)
PYK
    then pass "J3 준비: C 탈퇴 31일(세션·일별 통계·적재 기록·HDFS 폴더, 기준 자세는 DB에 없음 — 계획 0107), D 탈퇴 29일"
    else fail "J3 준비" "${B0:-확인 실패} — $OUT/j3-kit.log"; fi
    DRY="$($TOOLS/batch.sh j3 --user "$UC,$UD" --dry-run 2>>"$OUT/run.log" | grep -m1 '^{')"
    if python3 -c "import json,sys;t=[x['user_account_id'] for x in json.loads(sys.argv[1])['targets']];sys.exit(0 if t==[int(sys.argv[2])] else 1)" "$DRY" "$UC" 2>/dev/null; then
      pass "J3 dry-run 대상은 C만 (D는 유예 29일 — 아직)"
    else fail "J3 dry-run 대상" "${DRY:-없음} (기대 C=$UC만)"; fi
    if timeout 600 $TOOLS/batch.sh j3 --user "$UC,$UD" >"$OUT/j3-run1.log" 2>&1; then pass "J3 실행 (spark-submit, 기본 유예 30일)"
    else fail "J3 실행" "$(tail -3 "$OUT/j3-run1.log" | tr '\n' ' ') — tools/platform/batch-logs/ 확인"; fi
    B1="$(j3_kit status --user "$UC,$UD")"; echo "J3 뒤: $B1" >>"$OUT/run.log"
    if python3 - "$B1" <<'PYK'
import json,sys
c,d=json.loads(sys.argv[1])
gone=all(c[k]==0 for k in ('user_account','monitor_session','daily_stat','feature_archive','deletion_request')) and not c['hdfs_user_folder']
kept=d['user_account']==1 and d['monitor_session']==1 and d['request_status']=='REQUESTED'
sys.exit(0 if gone and kept else 1)
PYK
    then pass "C 전부 삭제 — 계정·세션·일별 통계·적재 기록·삭제 요청 행, HDFS 사용자 폴더 / D는 그대로"
    else fail "J3 삭제 결과" "${B1:-확인 실패}"; fi
    R2="$($TOOLS/batch.sh j3 --user "$UC" 2>>"$OUT/run.log" | grep -m1 '^{')"
    if python3 -c "import json,sys;r=json.loads(sys.argv[1]);sys.exit(0 if r['deleted']==[] and r['failed']==[] else 1)" "$R2" 2>/dev/null; then
      pass "J3 다시 실행 — 지운 사용자는 대상 아님 (삭제 0·실패 0)"
    else fail "J3 재실행" "${R2:-없음}"; fi
    timeout 600 $TOOLS/batch.sh j3 --user "$UD" --grace-days 0 >"$OUT/j3-run2.log" 2>&1
    B2="$(j3_kit status --user "$UD")"
    if python3 -c "import json,sys;d=json.loads(sys.argv[1])[0];sys.exit(0 if d['user_account']==0 and d['monitor_session']==0 and d['deletion_request']==0 else 1)" "$B2" 2>/dev/null; then
      pass "D 정리 — --grace-days 0 --user 로 삭제 (시험 계정 남기지 않음)"
    else fail "J3 시험 계정 D 정리" "${B2:-확인 실패} — $OUT/j3-run2.log"; fi
  fi
fi

step "17. Spark 배치 J1 — Kafka → HDFS 세션 폴더 + feature_archive (D-33)"
# 시험 계정 세션 E를 Kafka 경로로 재생(8단계와 같은 172건)해 DB에 저장시킨 뒤, J1을 그 세션만으로(--settle-sec 0) 돌려
# /data/users/{E}/{날짜}/{세션}/ 파일 3개와 feature_archive 1행을 확인한다. 정리는 J3(탈퇴 상태로 만든 뒤 --grace-days 0)로 —
# J1이 쓴 폴더·행을 J3가 지우는 것까지 확인. 처음 실행은 Kafka 소스 패키지를 받고, 토픽에 남은 메시지를 처음부터 임시 폴더에 담는다.
if [ "$E2E" = 0 ]; then skip "J1 HDFS 적재" "--no-e2e"
elif ! docker exec spark test -f /opt/jobs/j1_hdfs_archive.py 2>/dev/null; then
  fail "J1 잡 코드" "spark 컨테이너에 /opt/jobs/j1_hdfs_archive.py 없음 — $DC up -d --no-build spark (bigdata/jobs 마운트)"
elif ! curl -s -m 5 "$API/report/store" | python3 -c "import json,sys;sys.exit(0 if json.load(sys.stdin).get('testFixturesEnabled') else 1)" 2>/dev/null; then
  skip "J1 HDFS 적재" "REPORT_TEST_FIXTURES_ENABLED=false — 시험 세션을 만들 수 없음"
elif ! docker cp tests/batch_testkit.py spark:/tmp/batch_testkit.py >/dev/null 2>&1; then
  fail "J1 시험 도구" "tests/batch_testkit.py를 spark 컨테이너에 복사 못 함 (저장소 루트에서 실행)"
else
  J_E="$(python3 -c 'import uuid;print(uuid.uuid4())')"; T_E0="$(date +%s)"
  UE="$(curl -s -m 10 -X POST "$API/report/test/sessions/$J_E" | python3 -c "import json,sys;print(json.load(sys.stdin).get('user_account_id',''))" 2>/dev/null)"
  if [ -z "$UE" ]; then fail "J1 시험 세션 생성" "user_account_id 없음 — $OUT/run.log"
  else
    python3 $TOOLS/replay_realtime.py --api "$API/api/realtime/features" --user-id "IT-J1E-$TS" --session-id "$J_E" >"$OUT/j1-replay-e.log" 2>&1
    for _ in $(seq 1 30); do
      curl -s -m 5 "$API/report/sessions/$J_E" | python3 -c "import json,sys;sys.exit(0 if json.load(sys.stdin).get('ended_ms') is not None else 1)" 2>/dev/null && break
      sleep 2
    done
    # 저장되는 종료 시각은 세션 시작 + 85.0s(재생 시간축)라 재생(약 1초)보다 늦다. J1은 ended_at ≤ 지금인 세션만 고르므로
    # 시작(시험 세션 생성) 뒤 90초가 지날 때까지 기다린다(마지막 progress가 토픽에 들어갈 시간도 겸함)
    WAIT_E=$(( T_E0 + 90 - $(date +%s) )); [ "$WAIT_E" -gt 0 ] && sleep "$WAIT_E"
    if timeout 900 $TOOLS/batch.sh j1 --session "$J_E" --settle-sec 0 >"$OUT/j1-run1.log" 2>&1; then pass "J1 실행 (Kafka 받기 → 임시 폴더 → 세션 정리)"
    else fail "J1 실행" "$(tail -3 "$OUT/j1-run1.log" | tr '\n' ' ') — tools/platform/batch-logs/ 확인"; fi
    AI="$(j3_kit archive-info --session "$J_E")"; echo "J1 적재: $AI" >>"$OUT/run.log"
    if python3 - "$AI" "$UE" "$J_E" <<'PYA'
import json,sys
a=json.loads(sys.argv[1]); uid,sid=sys.argv[2],sys.argv[3]
f=a.get('files') or {}
ok=(a['rows']==1 and a['file_uri']==f"/data/users/{uid}/{a['started_at'][:10]}/{sid}/"
    and f.get('features.jsonl')=={'session_started':1,'features':170,'session_ended':1}
    and f.get('inference.jsonl')=={'session_started':1,'observation':170,'session_ended':1}
    and (f.get('episodes.jsonl') or {}).get('decision')==4 and (f.get('episodes.jsonl') or {}).get('progress',0)>0
    and f.get('keypoints.jsonl') is None and a.get('coordinate_features')==170
    and a['started_at']<=a['range_start_at']<a['range_end_at'])
sys.exit(0 if ok else 1)
PYA
    then pass "세션 폴더 파일 3개 — 좌표 포함 features 172·inference 172·episodes decision 4 + progress, feature_archive 1행(경로·구간 시각)"
    else fail "J1 적재 결과" "${AI:-확인 실패} — $OUT/j1-run1.log"; fi
    R2="$($TOOLS/batch.sh j1 --session "$J_E" --settle-sec 0 2>>"$OUT/run.log" | grep -m1 '^{')"
    if python3 -c "import json,sys;r=json.loads(sys.argv[1]);sys.exit(0 if r['archived']==[] and r['ingested']==0 else 1)" "$R2" 2>/dev/null; then
      pass "J1 다시 실행 — 새 메시지 0·적재 0 (읽은 위치 이어 읽기, 적재된 세션 건너뜀)"
    else fail "J1 재실행" "${R2:-없음}"; fi
    # (D-116) 앱 경로(WS → io-api → Kafka) 세션도 J1이 같은 형식으로 적재하는지 — 12단계 kafka 왕복 세션(고정 시험 계정이면 cron은
    #   건너뛰지만 --session은 예외, D-111). 확인한 뒤 그 세션의 적재분(HDFS 세션 폴더·feature_archive)만 지운다. 세션·계정 행은 그대로.
    #   구간 167개(달리기 162 + 휴식 5) — ws_realtime_smoke.py plan(). 판정 사건은 확정·재알림·회복·종료 + 제외 구간 사건이 더해진다.
    if [ -z "$WS_SID" ]; then skip "J1 앱 경로 세션 적재 (D-116)" "12단계가 kafka 경로 WebSocket 왕복을 하지 않음(local 경로 또는 --no-e2e)"
    else
      if timeout 900 $TOOLS/batch.sh j1 --session "$WS_SID" --settle-sec 0 >"$OUT/j1-ws.log" 2>&1; then
        AW="$(j3_kit archive-info --session "$WS_SID")"; echo "J1 앱 경로 적재: $AW" >>"$OUT/run.log"
        if python3 - "$AW" "$WS_SID" <<'PYW'
import json,sys
a=json.loads(sys.argv[1]); sid=sys.argv[2]
f=a.get('files') or {}; fe=f.get('features.jsonl') or {}; inf=f.get('inference.jsonl') or {}; ep=f.get('episodes.jsonl') or {}
ok=(a['rows']==1 and a['file_uri']==f"/data/users/{a.get('user_account_id')}/{a['started_at'][:10]}/{sid}/"
    and fe=={'session_started':1,'features':167,'session_ended':1}
    and inf.get('session_started')==1 and inf.get('observation')==167 and inf.get('session_ended')==1
    and ep.get('decision',0)>=4 and ep.get('progress',0)>0
    and f.get('keypoints.jsonl') is None and a.get('coordinate_features')==162
    and a['started_at']<=a['range_start_at']<a['range_end_at'])
print(f"features {fe.get('features')} · observation {inf.get('observation')} · decision {ep.get('decision')} · 좌표 {a.get('coordinate_features')}")
sys.exit(0 if ok else 1)
PYW
        then pass "J1 앱 경로 세션 적재 (D-116) — WS 왕복 세션이 사용자 폴더에 파일 3개(features 167·좌표 162, inference 167, episodes decision·progress) + feature_archive 1행"
        else fail "J1 앱 경로 세션 적재 (D-116)" "${AW:-확인 실패} — $OUT/j1-ws.log"; fi
      else fail "J1 앱 경로 세션 적재 (D-116)" "$(tail -3 "$OUT/j1-ws.log" | tr '\n' ' ') — tools/platform/batch-logs/ 확인"; fi
      DW="$(j3_kit archive-drop --session "$WS_SID")"; echo "J1 앱 경로 적재분 삭제: $DW" >>"$OUT/run.log"
      if python3 -c "import json,sys;d=json.loads(sys.argv[1]);sys.exit(0 if d.get('left_rows',0)==0 and not d.get('folder_exists') else 1)" "$DW" 2>/dev/null; then
        pass "J1 앱 경로 세션 적재분만 삭제 (D-116) — HDFS 세션 폴더·feature_archive, 세션 행은 그대로"
      else fail "J1 앱 경로 적재분 삭제 (D-116)" "${DW:-확인 실패} — $OUT/j3-kit.log"; fi
    fi
    if [ "${KEEP_J1:-0}" = 1 ]; then skip "J1 시험 세션 정리" "KEEP_J1=1 — 세션 $J_E·user $UE 남겨 둠"
    else
      j3_kit prepare --user "$UE" --closed-days 0 >>"$OUT/run.log"
      timeout 600 $TOOLS/batch.sh j3 --user "$UE" --grace-days 0 >"$OUT/j1-cleanup.log" 2>&1
      BE="$(j3_kit status --user "$UE")"
      if python3 -c "import json,sys;d=json.loads(sys.argv[1])[0];sys.exit(0 if d['user_account']==0 and d['feature_archive']==0 and not d['hdfs_user_folder'] else 1)" "$BE" 2>/dev/null; then
        pass "정리 — J3가 J1이 쓴 세션 폴더·feature_archive·계정 삭제"
      else fail "J1 시험 정리" "${BE:-확인 실패} — $OUT/j1-cleanup.log"; fi
    fi
  fi
fi

# ---------------------------------------------------------------------
{
  echo "통합 테스트 결과: $TS"
  echo "PASS $PASS / FAIL $FAIL / SKIP $SKIP"
  echo
  printf '%s\n' "${RESULTS[@]}"
} > "$OUT/summary.txt"
log ""
log "== 요약 =="
cat "$OUT/summary.txt" | tee -a "$OUT/run.log" >/dev/null
echo "PASS $PASS / FAIL $FAIL / SKIP $SKIP   (상세: $OUT/)"
[ "$FAIL" -eq 0 ]
