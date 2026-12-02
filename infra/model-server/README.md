# 모델 서버 구축 가이드 (D-31)

Win 10 PC(192.168.0.117)의 **WSL2 우분투 안에 Docker Engine을 직접 설치**하고(Docker Desktop 아님) 추론 서비스만 띄운다.
메인 서버(192.168.0.104)와는 Kafka EXTERNAL 리스너 9094로만 통신한다.

```
[모델 서버 .117 · Windows 10]
  작업 스케줄러(부팅 때, 로그인 없이) → WSL2 우분투 깨움
    └ systemd → Docker Engine → inference-service (restart: unless-stopped)
          │  나가는 연결만 (WSL2 NAT → Windows IP .117)
          ▼
[메인 서버 .104] Kafka EXTERNAL :9094  (DOCKER-USER 방화벽: .117만 허용)
   posture.features → (추론) → posture.inference / posture.dlq
```

| 파일 | 하는 일 |
|---|---|
| `infra/model-server/windows_setup.ps1` | Windows: WSL 버전 확인, 절전 끔, 부팅 때 WSL 깨우기(작업 스케줄러) |
| `infra/model-server/setup_wsl.sh` | WSL: systemd·KST·Docker Engine·docker 그룹(`install`), 점검(`check`), 띄우기(`up`), 상태(`status`) |
| `infra/compose/model-server.yaml` | 추론 서비스만(메인 서버와 같은 공용 추론 이미지 `infra/docker/inference.Dockerfile`, 프레임 RF). 메인 서버 Kafka 9094로 연결, `/health`는 127.0.0.1:8000 |
| `infra/compose/model-server.env.example` | 값 예시(비밀값 없음) → `model-server.env`(Git 제외) |

> ⚠️ **모델 서버에서는 `infra/compose/model-server.yaml`만 쓴다.** `infra/compose/bigdata.yaml`은 메인 서버 전용이다 — 모델 서버에서 그 파일로 `build`·`up`을 하면 io-api 등 메인 서비스가 비밀값 없이 뜨거나 실패한다(11-30 실제로 겪음). 통합 테스트(`integration_test.sh`)도 메인 서버 원래 저장소(`/home/bdp/sitting-posture-corrector`)에서만 돌린다.

**왜 Docker Desktop이 아닌가(11-28 결정)**: Desktop은 Windows에 로그인해야 뜬다. 업데이트로 재부팅되면 로그인 전까지 추론이 멈춘다.
WSL 안 Docker Engine은 systemd로 켜지고, 작업 스케줄러가 로그인 없이 WSL을 깨운다.

---

## 1. 준비물 (Windows, 한 번)

- Windows 10 21H2 이상, 관리자 계정. 가상화(BIOS VT-x) 켜짐.
- **Microsoft Store판 WSL**(systemd 지원): 관리자 PowerShell에서
  ```powershell
  wsl --update
  wsl --version          # "WSL 버전: 2.x" 줄이 나와야 함(안 나오면 옛 WSL)
  wsl --install -d Ubuntu-24.04   # 우분투가 없을 때만. 이름은 wsl -l -v 로 확인
  wsl --set-default-version 2
  ```
- Docker Desktop이 깔려 있으면 지우거나 **Settings → Resources → WSL integration을 끈다**(같은 `docker` 명령이 겹침).
- 고정 IP 192.168.0.117(공유기 DHCP 예약 또는 Windows 고정 IP).

## 2. Windows 설정 (관리자 PowerShell)

저장소를 Windows 쪽에서 받지 않았다면 3장의 WSL 안 저장소 경로(`\\wsl$\Ubuntu\home\<사용자>\sitting-posture-corrector`)에서 실행해도 된다.

```powershell
powershell -ExecutionPolicy Bypass -File infra\model-server\windows_setup.ps1 -Distro Ubuntu
```

- 절전·최대 절전을 끄고(전원 연결 시), 작업 스케줄러 `PoseGood-WSL-Keepalive`를 등록한다.
- 로그인 없이 돌리려면 작업에 Windows 계정 비밀번호가 필요하다(작업 스케줄러에만 저장, 문서·디코에 쓰지 않음).
- Windows 업데이트: 「사용 시간」을 수업·시연 시간으로 맞춰 둔다. 재부팅돼도 이 작업이 WSL을 다시 깨운다.

## 3. WSL 우분투 설정

```bash
sudo apt-get update && sudo apt-get install -y git
git clone https://github.com/Jeon-Seho/sitting-posture-corrector.git ~/sitting-posture-corrector
cd ~/sitting-posture-corrector
git switch develop            # 블록 D 병합 전에는 chore/devops-cd-dockerhub

bash infra/model-server/setup_wsl.sh install
#  → 처음에는 "systemd가 아직 PID 1이 아님"에서 멈춘다: Windows PowerShell에서 wsl --shutdown, 우분투를 다시 열고 install 한 번 더
#  → "docker 그룹에 넣음"이 나오면 우분투 창을 닫고 다시 연다
bash infra/model-server/setup_wsl.sh check
```

`check`의 마지막 항목 「메인 서버 Kafka 192.168.0.104:9094 연결」은 4장 방화벽을 열기 전에는 **실패가 정상**이다.

## 4. 메인 서버: 9094 방화벽에 .117 허용 (메인 서버 담당)

9094는 DOCKER-USER iptables 규칙으로 옛 GPU PC(.108)만 허용돼 있다. **운영 io-api·Kafka를 다시 만들지 않고** 규칙만 바꾼다.

```bash
# 메인 서버
sudo iptables -S DOCKER-USER | grep 9094        # 지금 규칙 확인(.108)
sudo iptables -I DOCKER-USER -p tcp --dport 9094 -s 192.168.0.117 -j ACCEPT   # .117 허용을 맨 앞에
#  .108 규칙은 전환이 끝난 뒤 지운다. 재부팅 뒤에도 남게 하는 방법은 지금 규칙을 저장한 방식(iptables-persistent 등)을 따른다
grep -E '^GPU_PC_IP=' infra/compose/.env         # 192.168.0.117로 바꿔 둔다(통합 테스트 0단계가 형식만 봄)
```

그다음 모델 서버에서 `bash infra/model-server/setup_wsl.sh check` → 점검 실패 0.

## 5. 띄우기 — 1단계: 연결만 (운영 영향 없음)

```bash
cd ~/sitting-posture-corrector
bash infra/model-server/setup_wsl.sh up
#  model-server.env가 없으면 예시로 만든다 — MAIN_SERVER_LAN_IP=192.168.0.104, REALTIME_ENABLED=false
```

- `REALTIME_ENABLED=false`라 컨슈머 그룹 `inference-service`에 들어가지 않는다. 메인 서버 추론과 섞이지 않는다.
- 기대: `/health 200 · 모델: frame-rf-100x… · 학습 모델 로드: true`. 이때 `/health`는 Kafka를 보지 않으므로 9094 연결은 `check`의 마지막 항목으로 확인한다.
- **재부팅 시험**: Windows를 다시 시작하고 로그인하지 않은 채 몇 분 뒤 다른 PC에서 확인한다.
  - 모델 서버에 SSH가 없으면 다음 로그인 때 `bash infra/model-server/setup_wsl.sh status`로 `Up … (healthy)`·가동 시간이 재부팅 직후부터인지 본다.

## 6. 전환 — 2단계: 메인 서버 추론을 모델 서버로 (점검 시간에)

운영은 지금 local이라 실시간 추론 토픽은 kafka 경로(통합 테스트 `--kafka`·통신 시험·운영 전환 뒤)에서만 쓰인다. 그래도 바꿀 때는 점검 시간에 한다.
**순서를 지킨다** — 모델 서버가 그룹에 들어온 것을 확인한 뒤에 메인 서버 추론을 멈춘다(반대로 하면 그 사이 추론이 비어 kafka 경로가 멈춘다. 11-30 실제로 겪음: `REALTIME_ENABLED`가 true가 아닌 채로 메인 추론을 멈춰 그룹 멤버 0).

1. 모델 서버: `model-server.env`의 `REALTIME_ENABLED=true` → `bash infra/model-server/setup_wsl.sh up`
2. 모델 서버: `bash infra/model-server/setup_wsl.sh status` → `REALTIME_ENABLED: model-server.env = 컨테이너 = true`, `/health 200`(true일 때는 Kafka 컨슈머가 준비돼야 200)
3. 메인 서버: 그룹에 모델 서버가 들어왔는지 — 메인 추론이 아직 켜져 있으니 HOST가 두 개(메인 컨테이너 + `/192.168.0.117`)
   ```bash
   cd /home/bdp/sitting-posture-corrector
   docker exec kafka /opt/kafka/bin/kafka-consumer-groups.sh --bootstrap-server localhost:9092 --describe --group inference-service --members
   ```
4. 메인 서버: 추론 멈추기 → 3의 명령을 다시 보면 HOST가 `/192.168.0.117` 하나, 파티션 3개
   ```bash
   docker stop inference-service
   ```
5. 메인 서버 `.env`: `INFERENCE_LOCATION=remote`, `GPU_PC_IP=192.168.0.117` → 통합 테스트 `--quick --kafka`
   - 0단계 「추론 위치 remote」, 1단계 「메인 서버 inference-service 정지」, 6단계 「원격 추론 — 그룹 멤버 192.168.0.117만」, WS kafka 왕복·lag 0·DLQ가 모두 PASS
   - 메인 서버 `inference-service`는 `docker stop`만 한 상태로 둔다. compose `up`을 다시 하면 살아나니, 그때는 다시 `docker stop`
6. **되돌리기**: 메인 서버 `docker start inference-service` → `.env` `INFERENCE_LOCATION=local` → 모델 서버 `REALTIME_ENABLED=false` → `up`

## 7. 문제가 생기면

| 증상 | 확인 |
|---|---|
| `install`이 systemd에서 멈춤 | `cat /etc/wsl.conf`에 `[boot] systemd=true`, PowerShell `wsl --shutdown` 뒤 다시 |
| `docker: permission denied` | docker 그룹 반영 전 — 우분투 창을 닫고 다시 열기 |
| Kafka 9094 연결 안 됨 | 메인 서버 DOCKER-USER 규칙, Windows 방화벽은 나가는 연결이라 보통 무관 |
| `REALTIME_ENABLED=true`인데 `/health` 503 | Kafka 컨슈머가 준비 안 됨 — `check`의 9094 연결, 메인 서버 Kafka `KAFKA_ADVERTISED_LISTENERS` EXTERNAL이 `SERVER_LAN_IP:9094`인지, `docker logs inference-service` |
| 재부팅 뒤 안 뜸 | 작업 스케줄러 `PoseGood-WSL-Keepalive` 기록(마지막 실행 결과), `wsl -l -v`에서 Running인지, `systemctl is-enabled docker` |
| 메모리 부족 | `%UserProfile%\.wslconfig`의 `[wsl2] memory=` (추론 컨테이너 상한은 1GB) |
