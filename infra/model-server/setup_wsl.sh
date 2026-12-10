#!/usr/bin/env bash
# (D-31) 모델 서버(Win 10 WSL2 우분투) 준비 — WSL 안에 Docker Engine을 직접 설치하고 추론 서비스만 띄운다.
#
# 사용(WSL 우분투 안, 저장소 루트에서):
#   bash infra/model-server/setup_wsl.sh install   # systemd·시간대·Docker Engine(공식 apt 저장소)·docker 그룹
#   bash infra/model-server/setup_wsl.sh check     # systemd·Docker·시간대·메인 서버 Kafka 9094 연결
#   bash infra/model-server/setup_wsl.sh up        # model-server.env 확인 → 추론 이미지 빌드 → 띄우기 → /health
#   bash infra/model-server/setup_wsl.sh status    # 컨테이너·/health·실시간 컨슈머 상태
#
# 여러 번 실행해도 같은 결과가 되게 만들었다(이미 된 단계는 건너뜀). sudo 비밀번호를 물을 수 있다.
# Windows 쪽(절전·부팅 때 WSL 깨우기)은 infra/model-server/windows_setup.ps1, 전체 순서는 infra/model-server/README.md.
# ※ 모델 서버에서는 infra/compose/model-server.yaml만 쓴다. bigdata.yaml(메인 서버 전용)로 compose를 띄우지 않는다.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
COMPOSE_FILE="$REPO_ROOT/infra/compose/model-server.yaml"
ENV_FILE="$REPO_ROOT/infra/compose/model-server.env"
ENV_EXAMPLE="$REPO_ROOT/infra/compose/model-server.env.example"

ok()   { printf '  \033[32mOK\033[0m   %s\n' "$*"; }
warn() { printf '  \033[33m주의\033[0m %s\n' "$*"; }
bad()  { printf '  \033[31m실패\033[0m %s\n' "$*"; }
step() { printf '\n== %s\n' "$*"; }

envval() {  # model-server.env 값(없으면 예시 파일), 마지막 줄이 이긴다
  local f="$ENV_FILE"; [ -f "$f" ] || f="$ENV_EXAMPLE"
  grep -E "^$1=" "$f" 2>/dev/null | tail -1 | cut -d= -f2- | tr -d '"'"'"
}

require_wsl_ubuntu() {
  grep -qi microsoft /proc/version || { bad "WSL이 아님 — Windows의 WSL2 우분투 안에서 실행"; exit 1; }
  . /etc/os-release
  [ "${ID:-}" = "ubuntu" ] || { bad "우분투가 아님(ID=${ID:-?})"; exit 1; }
  ok "WSL 우분투 ${VERSION_ID:-?}"
}

systemd_running() { [ "$(ps -p 1 -o comm= 2>/dev/null)" = "systemd" ]; }

cmd_install() {
  step "1. WSL·우분투 확인"
  require_wsl_ubuntu

  step "2. systemd 켜기 (/etc/wsl.conf [boot] systemd=true)"
  if grep -qE '^\s*systemd\s*=\s*true' /etc/wsl.conf 2>/dev/null; then
    ok "이미 켜져 있음"
  else
    sudo python3 - <<'PY'
import configparser, os
p = "/etc/wsl.conf"
c = configparser.ConfigParser()
c.optionxform = str
if os.path.exists(p):
    c.read(p)
c.setdefault("boot", {})
c["boot"]["systemd"] = "true"
with open(p, "w") as f:
    c.write(f)
PY
    ok "/etc/wsl.conf에 systemd=true 씀"
  fi
  if ! systemd_running; then
    warn "systemd가 아직 PID 1이 아님 — Windows PowerShell에서 'wsl --shutdown' 뒤 우분투를 다시 열고 이 명령을 다시 실행"
    exit 0
  fi
  ok "systemd 동작 중"

  step "3. 시간대 Asia/Seoul"
  if [ "$(timedatectl show -p Timezone --value 2>/dev/null)" = "Asia/Seoul" ]; then ok "이미 KST"
  else sudo timedatectl set-timezone Asia/Seoul && ok "KST로 바꿈"; fi

  step "4. Docker Engine (공식 apt 저장소 — Docker Desktop 아님)"
  if command -v docker >/dev/null 2>&1 && readlink -f "$(command -v docker)" | grep -q '^/mnt/'; then
    warn "docker 명령이 Windows 쪽(Docker Desktop)을 가리킴 — Docker Desktop의 WSL 연동을 끄거나 Desktop을 지운 뒤 진행"
  fi
  if dpkg -s docker-ce >/dev/null 2>&1; then
    ok "이미 설치됨: $(docker --version)"
  else
    sudo apt-get update -y
    sudo apt-get install -y ca-certificates curl gnupg
    sudo install -m 0755 -d /etc/apt/keyrings
    if [ ! -f /etc/apt/keyrings/docker.asc ]; then
      sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
      sudo chmod a+r /etc/apt/keyrings/docker.asc
    fi
    . /etc/os-release
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${UBUNTU_CODENAME:-$VERSION_CODENAME} stable" \
      | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
    sudo apt-get update -y
    sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
    ok "설치: $(docker --version)"
  fi

  step "5. Docker 자동 시작 (systemd)"
  sudo systemctl enable --now containerd docker >/dev/null
  systemctl is-active --quiet docker && ok "docker 서비스 active·enabled" || { bad "docker 서비스가 안 뜸 — journalctl -u docker"; exit 1; }

  step "6. docker 그룹"
  if id -nG "$USER" | tr ' ' '\n' | grep -qx docker; then ok "$USER 은 이미 docker 그룹"
  else sudo usermod -aG docker "$USER" && warn "$USER 를 docker 그룹에 넣음 — 우분투 창을 닫고 다시 연 뒤 다음 단계(check)"; fi

  printf '\n다음: bash infra/model-server/setup_wsl.sh check\n'
}

cmd_check() {
  local fails=0
  step "모델 서버 점검"
  require_wsl_ubuntu
  systemd_running && ok "systemd 동작 중" || { bad "systemd 아님 — install 먼저"; fails=$((fails+1)); }
  if docker info >/dev/null 2>&1; then ok "Docker Engine $(docker version --format '{{.Server.Version}}') · compose $(docker compose version --short 2>/dev/null || echo ?)"
  else bad "docker 접속 안 됨(설치·서비스·docker 그룹 확인)"; fails=$((fails+1)); fi
  systemctl is-enabled --quiet docker 2>/dev/null && ok "docker 부팅 때 자동 시작" || { bad "docker enable 안 됨"; fails=$((fails+1)); }
  [ "$(timedatectl show -p Timezone --value 2>/dev/null)" = "Asia/Seoul" ] && ok "시간대 KST" || { bad "시간대가 KST 아님"; fails=$((fails+1)); }
  local host port
  host="$(envval MAIN_SERVER_LAN_IP)"; port="$(envval KAFKA_EXTERNAL_PORT)"; port="${port:-9094}"
  if timeout 3 bash -c "</dev/tcp/$host/$port" 2>/dev/null; then ok "메인 서버 Kafka $host:$port 연결됨"
  else bad "메인 서버 Kafka $host:$port 연결 안 됨 — 메인 서버 방화벽(DOCKER-USER)에 이 PC IP 허용 필요(README 4장)"; fails=$((fails+1)); fi
  printf '\n점검 실패 %d\n' "$fails"
  [ "$fails" -eq 0 ]
}

wait_health() {
  local port i body
  port="$(envval INFERENCE_HOST_PORT)"; port="${port:-8000}"
  for i in $(seq 1 30); do
    if body="$(curl -fsS "http://127.0.0.1:$port/health" 2>/dev/null)"; then
      ok "/health 200"
      python3 -c 'import json,sys;d=json.loads(sys.argv[1]);print("    모델:",d.get("model_version"),"· 학습 모델 로드:",str(d.get("learned")).lower())' "$body"
      return 0
    fi
    sleep 2
  done
  bad "/health가 60초 안에 200이 아님 — REALTIME_ENABLED=true면 Kafka 컨슈머가 준비되지 않은 것(9094·check), docker logs inference-service"
  return 1
}

cmd_up() {
  step "추론 서비스 띄우기"
  if [ ! -f "$ENV_FILE" ]; then
    cp "$ENV_EXAMPLE" "$ENV_FILE"
    warn "model-server.env가 없어 예시로 만듦 — MAIN_SERVER_LAN_IP·REALTIME_ENABLED 확인"
  fi
  ok "REALTIME_ENABLED=$(envval REALTIME_ENABLED) (false = 그룹에 안 들어감, true = 메인 서버 posture.features 소비)"
  # (D-09) Docker Hub 이미지(POSEGOOD_INFERENCE_IMAGE에 / 있음)면 받아서 띄우고, 비었으면 이 PC에서 빌드
  if envval POSEGOOD_INFERENCE_IMAGE | grep -q /; then
    docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" pull
    docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" up -d --no-build
  else
    docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" up -d --build
  fi
  wait_health
}

cmd_status() {
  docker ps --filter name=inference-service --format 'table {{.Names}}\t{{.Status}}\t{{.Image}}'
  # (11-30) 파일 값과 실제 컨테이너 값이 다르면(값을 바꾸고 up을 안 함) 알려 준다
  local want have
  want="$(envval REALTIME_ENABLED)"; want="${want:-false}"
  have="$(docker exec inference-service printenv REALTIME_ENABLED 2>/dev/null || echo '?')"
  if [ "$want" = "$have" ]; then ok "REALTIME_ENABLED: model-server.env = 컨테이너 = $have"
  else warn "REALTIME_ENABLED: model-server.env=$want, 컨테이너=$have — 'bash infra/model-server/setup_wsl.sh up'으로 다시 만들기"; fi
  wait_health || true
}

case "${1:-}" in
  install) cmd_install ;;
  check)   cmd_check ;;
  up)      cmd_up ;;
  status)  cmd_status ;;
  *) sed -n '2,12p' "$0"; exit 2 ;;
esac
