#!/usr/bin/env bash
# (D-09) 서버 이미지 받기·교체 — Docker Hub의 main 이미지(sha- 태그). 교체에 실패하면 이전 태그로 되돌린다.
#
# 사용(저장소 루트에서, 서버마다):
#   bash infra/deploy/server_deploy.sh main pull      # 메인 서버(.104): 최신 main 이미지를 받아만 둠(cron 새벽 3시)
#   bash infra/deploy/server_deploy.sh main deploy    # 메인 서버: io-api·api-server 교체(사람이 손으로)
#   bash infra/deploy/server_deploy.sh model pull     # 모델 서버(.117 WSL): inference 이미지 받아 둠(cron)
#   bash infra/deploy/server_deploy.sh model deploy   # 모델 서버: inference-service 교체(손으로)
#   ... --sha <7자리>   main 최신 대신 그 커밋 이미지(되돌리기)
#   ... --dry-run       무엇을 받을지·바꿀지만 보여 줌
# 2026-12-01 결정: main push = CI → Docker Hub push(Actions), 서버는 새벽 3시에 이미지를 받아 두고, 교체(배포)는 사람이 한다.
#   infra/deploy/README.md.
#
# pull은 컨테이너·저장소·.env를 건드리지 않는다(받기만, 디스크만 씀). deploy만 저장소를 main으로 빨리 감고 .env 이미지 값을 바꾼다.
# 하지 않는 것: DB migration(배포 확인표에 적고 DB 담당이 교체 전에 적용), .env 새 값,
#   compose의 다른 서비스(Kafka·HDFS·Spark·gateway) — 바뀌면 확인표대로 사람이 한다.
# 출력·알림에 비밀값을 넣지 않는다(웹후크 주소는 파일에서 읽기만).
set -euo pipefail

ROLE="${1:-}"; MODE="${2:-}"; if [ $# -ge 2 ]; then shift 2; else set --; fi
SHA=""; DRY=0
while [ $# -gt 0 ]; do
  case "$1" in
    --sha) SHA="${2:-}"; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    *) echo "모르는 인자: $1" >&2; exit 2 ;;
  esac
done
case "$ROLE:$MODE" in main:pull|main:deploy|model:pull|model:deploy) ;; *) sed -n '2,13p' "$0"; exit 2 ;; esac
if [ -n "$SHA" ] && ! echo "$SHA" | grep -qE '^[0-9a-f]{7}$'; then echo "--sha는 커밋 7자리" >&2; exit 2; fi

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
SECRETS="$ROOT/infra/compose/secrets"
LOGDIR="$ROOT/tools/platform/batch-logs"; mkdir -p "$LOGDIR"
LOG="$LOGDIR/deploy-$ROLE-$MODE-$(date +%Y%m%d-%H%M%S).log"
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
  python3 -c 'import json,sys; print(json.dumps({"content": sys.argv[1][:1900]}))' "[$MODE $ROLE $(hostname)] $*" \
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

# 1. 대상 판 = origin/main 최신(또는 --sha). pull은 저장소를 건드리지 않고 fetch만 한다
git fetch -q origin main || fail "git fetch 실패"
TARGET="${SHA:-$(git rev-parse --short=7 origin/main)}"
log "대상: sha-$TARGET ($(git log -1 --format=%s "$TARGET" 2>/dev/null | cut -c1-60))"

if [ "$MODE" = pull ]; then
  [ "$DRY" = 1 ] && { for r in "${REPOS[@]}"; do log "받을 것: $NS/$r:sha-$TARGET"; done; exit 0; }
  for r in "${REPOS[@]}"; do
    docker pull -q "$NS/$r:sha-$TARGET" >/dev/null || fail "이미지 받기 실패 $NS/$r:sha-$TARGET (main CD가 끝났는지 Actions 확인)"
  done
  NOW=""; for i in "${!KEYS[@]}"; do [ "$(envval "${KEYS[$i]}")" = "$NS/${REPOS[$i]}:sha-$TARGET" ] || NOW=new; done
  if [ -n "$NOW" ]; then notify "📦 sha-$TARGET 이미지 받아 둠 — 교체는 손으로: bash infra/deploy/server_deploy.sh $ROLE deploy"
  else log "이미 쓰고 있는 판(sha-$TARGET) — 알림 없음"; fi
  exit 0
fi

# deploy: 저장소를 main으로(compose·배치 잡이 이미지와 같은 판이 되게). 손대고 있는 저장소면 멈춘다.
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
[ "$BRANCH" = main ] || fail "저장소가 main이 아님($BRANCH) — 배포 서버 저장소는 main에 두고 작업은 worktree에서"
[ -z "$(git status --porcelain --untracked-files=no)" ] || fail "저장소에 커밋 안 한 변경이 있음 — 정리 뒤 다시"
if [ "$DRY" = 0 ]; then git merge -q --ff-only origin/main || fail "main 빨리 감기 실패"; fi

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
# (D-127) 바꾸기 전 env 사본 — 이름이 *.env.bak이라 infra/compose/.gitignore에 걸린다.
# 배포 성공·자동 되돌리기 성공이면 지우고, 되돌리기도 실패하면 사람이 고치도록 남긴다(이전 이미지 값은 로그에도 있음).
BACKUP="$ENV_FILE.bak"
cp "$ENV_FILE" "$BACKUP"; chmod 600 "$BACKUP"
for i in "${!KEYS[@]}"; do setenv "${KEYS[$i]}" "$NS/${REPOS[$i]}:sha-$TARGET"; done
"${DC[@]}" up -d --no-deps --no-build "${SERVICES[@]}"
if ! wait_healthy; then
  log "상태 확인 실패 → 되돌림"
  for i in "${!KEYS[@]}"; do
    if [ -n "${PREV[$i]}" ]; then setenv "${KEYS[$i]}" "${PREV[$i]}"; else sed -i "/^${KEYS[$i]}=/d" "$ENV_FILE"; fi
  done
  "${DC[@]}" up -d --no-deps --no-build "${SERVICES[@]}"
  if wait_healthy; then rm -f "$BACKUP"; fail "sha-$TARGET 상태 확인 실패 — 이전 판으로 되돌림(정상). docker logs ${CONTAINERS[*]}"
  else fail "sha-$TARGET 실패, 되돌린 판도 healthy 아님 — 사람이 확인 필요(바꾸기 전 값: $(basename "$BACKUP"))"; fi
fi

# 4. 마무리 — 메인: 모델 서버 연결 확인. 웹은 Actions가 따로(main push, vercel-deploy.yml)
EXTRA=""
if [ "$ROLE" = main ]; then
  if [ "$(envval INFERENCE_LOCATION)" = remote ]; then
    MODEL_IP="$(envval GPU_PC_IP)"
    if docker exec kafka /opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server localhost:9092 \
         --describe --group inference-service 2>/dev/null | grep -q "/$MODEL_IP"; then EXTRA="$EXTRA · 모델 서버 연결됨"
    else EXTRA="$EXTRA · ⚠️ 모델 서버($MODEL_IP) 컨슈머 없음 — 꺼져 있으면 모델 서버 배포도 안 됨"; fi
  fi
fi
rm -f "$BACKUP"
docker image prune -f >/dev/null 2>&1 || true
notify "✅ sha-$TARGET 배포 완료 (${SERVICES[*]})$EXTRA"
