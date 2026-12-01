#!/usr/bin/env bash
# (D-09) 서버 교체 — Docker Hub의 main 이미지(sha- 태그)를 받아 컨테이너를 바꾼다. 실패하면 이전 태그로 되돌린다.
#
# 사용(저장소 루트에서, 서버마다):
#   bash infra/deploy/server_deploy.sh main            # 메인 서버(.104): io-api·api-server, 끝나면 웹(Vercel) 배포 요청
#   bash infra/deploy/server_deploy.sh model           # 모델 서버(.117 WSL): inference-service
#   ... --sha <7자리>   main 최신 대신 그 커밋 이미지(되돌리기·급한 배포)
#   ... --dry-run       무엇을 바꿀지만 보여 줌(아무것도 바꾸지 않음)
# 주 1회 cron(월 — 모델 03:30, 메인 03:35 KST)과 손 실행이 같은 스크립트다. infra/deploy/README.md.
#
# 하지 않는 것: DB migration(배포 확인표에 적고 DB 담당이 그 주 안에 미리 적용), .env 새 값,
#   compose의 다른 서비스(Kafka·HDFS·Spark·gateway) — 바뀌면 확인표대로 사람이 한다.
# 출력·알림에 비밀값을 넣지 않는다(웹후크 주소·토큰은 파일에서 읽기만).
set -euo pipefail

ROLE="${1:-}"; shift || true
SHA=""; DRY=0
while [ $# -gt 0 ]; do
  case "$1" in
    --sha) SHA="${2:-}"; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    *) echo "모르는 인자: $1" >&2; exit 2 ;;
  esac
done
case "$ROLE" in main|model) ;; *) sed -n '2,11p' "$0"; exit 2 ;; esac
if [ -n "$SHA" ] && ! echo "$SHA" | grep -qE '^[0-9a-f]{7}$'; then echo "--sha는 커밋 7자리" >&2; exit 2; fi

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
SECRETS="$ROOT/infra/compose/secrets"
LOGDIR="$ROOT/tools/platform/batch-logs"; mkdir -p "$LOGDIR"
LOG="$LOGDIR/deploy-$ROLE-$(date +%Y%m%d-%H%M%S).log"
exec > >(tee -a "$LOG") 2>&1
exec 9>"/tmp/posegood-deploy-$ROLE.lock"
flock -n 9 || { echo "다른 배포가 진행 중"; exit 1; }
find "$LOGDIR" -name 'deploy-*.log' -mtime +60 -delete 2>/dev/null || true

if [ "$ROLE" = main ]; then
  ENV_FILE="$ROOT/infra/compose/.env"
  DC=(docker compose -f "$ROOT/infra/compose/bigdata.yaml" --profile io --profile edge)
  SERVICES=(io-api api-server); CONTAINERS=(io-api api-server)
  KEYS=(POSEGOOD_API_IMAGE POSEGOOD_PROCESSING_IMAGE); REPOS=(posegood-io-api posegood-processing)
else
  ENV_FILE="$ROOT/infra/compose/model-server.env"
  DC=(docker compose -f "$ROOT/infra/compose/model-server.yaml" --env-file "$ENV_FILE")
  SERVICES=(inference-service); CONTAINERS=(inference-service)
  KEYS=(POSEGOOD_INFERENCE_IMAGE); REPOS=(posegood-inference)
fi

log() { echo "[$(date '+%F %T')] $*"; }
envval() { { grep -E "^$1=" "$ENV_FILE" 2>/dev/null || true; } | tail -1 | cut -d= -f2- | sed -e 's/^["'\'']//' -e 's/["'\'']$//'; }
setenv() {  # 키가 있으면 그 줄을 바꾸고, 없으면 끝에 붙인다
  if grep -qE "^$1=" "$ENV_FILE"; then sed -i "s|^$1=.*|$1=$2|" "$ENV_FILE"; else printf '%s=%s\n' "$1" "$2" >> "$ENV_FILE"; fi
}
notify() {  # 디스코드 웹후크(파일이 없으면 로그에만)
  local hook="$SECRETS/discord-deploy-webhook"
  log "알림: $*"
  [ -f "$hook" ] || return 0
  python3 -c 'import json,sys; print(json.dumps({"content": sys.argv[1][:1900]}))' "[배포 $ROLE $(hostname)] $*" \
    | curl -fsS -m 15 -H 'Content-Type: application/json' -d @- "$(cat "$hook")" >/dev/null || log "알림 보내기 실패"
}
fail() { notify "❌ $*"; exit 1; }
wait_healthy() {  # 컨테이너 healthcheck가 healthy가 될 때까지(최대 180초)
  local c s i
  for c in "${CONTAINERS[@]}"; do
    for i in $(seq 1 "${DEPLOY_HEALTH_TRIES:-36}"); do
      s="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$c" 2>/dev/null || echo missing)"
      [ "$s" = healthy ] && break
      sleep 5
    done
    [ "$s" = healthy ] || { log "$c 상태: $s"; return 1; }
    log "$c healthy"
  done
}

[ -f "$ENV_FILE" ] || fail "$(basename "$ENV_FILE") 없음"
NS="$(envval POSEGOOD_IMAGE_NAMESPACE)"
[ -n "$NS" ] || fail "POSEGOOD_IMAGE_NAMESPACE(Docker Hub 이름) 없음 — $(basename "$ENV_FILE")에 넣기"

# 1. 저장소를 main으로(compose·배치 잡이 이미지와 같은 판이 되게). 손대고 있는 저장소면 멈춘다.
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
[ "$BRANCH" = main ] || fail "저장소가 main이 아님($BRANCH) — 배포 서버 저장소는 main에 두고 작업은 worktree에서"
[ -z "$(git status --porcelain --untracked-files=no)" ] || fail "저장소에 커밋 안 한 변경이 있음 — 정리 뒤 다시"
git fetch -q origin main || fail "git fetch 실패"
if [ "$DRY" = 0 ]; then git merge -q --ff-only origin/main || fail "main 빨리 감기 실패"; fi
TARGET="${SHA:-$(git rev-parse --short=7 origin/main)}"
FULL_SHA="$(git rev-parse "$TARGET" 2>/dev/null || echo "")"
log "대상: sha-$TARGET ($(git log -1 --format=%s "$TARGET" 2>/dev/null | cut -c1-60))"

# 2. 바꿀 것 고르기
PREV=(); CHANGED=0
for i in "${!KEYS[@]}"; do
  PREV[$i]="$(envval "${KEYS[$i]}")"
  NEW="$NS/${REPOS[$i]}:sha-$TARGET"
  if [ "${PREV[$i]}" = "$NEW" ]; then log "${KEYS[$i]} 그대로 ($NEW)"; else log "${KEYS[$i]}: ${PREV[$i]:-(빌드 이미지)} → $NEW"; CHANGED=1; fi
done
if [ "$CHANGED" = 0 ]; then notify "변경 없음 (sha-$TARGET)"; exit 0; fi
[ "$DRY" = 1 ] && { log "--dry-run — 여기서 멈춤"; exit 0; }

# 3. 받기 → 바꾸기 → 상태 확인. 실패하면 이전 값으로 되돌린다
for i in "${!KEYS[@]}"; do
  docker pull -q "$NS/${REPOS[$i]}:sha-$TARGET" || fail "이미지 받기 실패 $NS/${REPOS[$i]}:sha-$TARGET (CD가 끝났는지 Actions 확인)"
done
cp "$ENV_FILE" "$ENV_FILE.before-deploy"
for i in "${!KEYS[@]}"; do setenv "${KEYS[$i]}" "$NS/${REPOS[$i]}:sha-$TARGET"; done
"${DC[@]}" up -d --no-deps --no-build "${SERVICES[@]}"
if ! wait_healthy; then
  log "상태 확인 실패 → 되돌림"
  for i in "${!KEYS[@]}"; do
    if [ -n "${PREV[$i]}" ]; then setenv "${KEYS[$i]}" "${PREV[$i]}"; else sed -i "/^${KEYS[$i]}=/d" "$ENV_FILE"; fi
  done
  "${DC[@]}" up -d --no-deps --no-build "${SERVICES[@]}"
  if wait_healthy; then fail "sha-$TARGET 상태 확인 실패 — 이전 판으로 되돌림(정상). docker logs ${CONTAINERS[*]}"
  else fail "sha-$TARGET 실패, 되돌린 판도 healthy 아님 — 사람이 확인 필요"; fi
fi

# 4. 마무리 — 메인: 모델 서버 연결 확인·웹 배포 요청
EXTRA=""
if [ "$ROLE" = main ]; then
  if [ "$(envval INFERENCE_LOCATION)" = remote ]; then
    MODEL_IP="$(envval GPU_PC_IP)"
    if docker exec kafka /opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server localhost:9092 \
         --describe --group inference-service 2>/dev/null | grep -q "/$MODEL_IP"; then EXTRA="$EXTRA · 모델 서버 연결됨"
    else EXTRA="$EXTRA · ⚠️ 모델 서버($MODEL_IP) 컨슈머 없음 — 꺼져 있으면 모델 서버 배포도 안 됨"; fi
  fi
  TOKEN_FILE="$SECRETS/github-actions-token"
  if [ -f "$TOKEN_FILE" ] && [ -n "$FULL_SHA" ]; then
    SLUG="$(git remote get-url origin | sed -E 's#(git@github.com:|https://github.com/)##; s#\.git$##')"
    if curl -fsS -m 20 -X POST -H "Authorization: Bearer $(cat "$TOKEN_FILE")" -H "Accept: application/vnd.github+json" \
         "https://api.github.com/repos/$SLUG/actions/workflows/vercel-deploy.yml/dispatches" \
         -d "{\"ref\":\"main\",\"inputs\":{\"sha\":\"$FULL_SHA\"}}" >/dev/null; then EXTRA="$EXTRA · 웹 배포 요청함(Actions)"
    else EXTRA="$EXTRA · ⚠️ 웹 배포 요청 실패 — Actions에서 Deploy web to Vercel 손으로"; fi
  else EXTRA="$EXTRA · 웹 배포 요청 안 함(토큰 파일 없음)"; fi
fi
docker image prune -f >/dev/null 2>&1 || true
notify "✅ sha-$TARGET 배포 완료 (${SERVICES[*]})$EXTRA"
