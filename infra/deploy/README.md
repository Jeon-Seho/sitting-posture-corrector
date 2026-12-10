# 배포(CD) — Docker Hub 이미지 + 새벽 받기 + 사람이 교체 (D-09)

2026-12-01 팀 회의 결정. 학교 내부망이라 GitHub Actions에서 서버로 들어가지 않는다 — **Actions는 이미지를 만들어 올리는 데까지, 서버는 새벽 3시에 이미지를 받아 두고, 교체(배포)는 사람이 한다.**

## 1. 흐름

| 단계 | 무엇이 | 언제 |
|---|---|---|
| CI | `backend-ci`·`frontend-ci`·`db-ci` | `develop` PR·병합 |
| 배포 PR | `develop` → `main` PR(누구나, 리뷰는 팀원 전원). 본문은 배포 확인표(`?template=deploy.md`) | 배포하고 싶을 때 |
| CI + 이미지(CD) | `deploy.yml`: harness(`make check`) → Docker Hub `posegood-io-api`·`posegood-processing`·`posegood-inference` (`sha-<7자리>`·`main`, amd64) | `main`·`release` push, 손 실행 |
| 화면 | `vercel-deploy.yml`: `main` push(화면 경로가 바뀐 경우) → 운영, 손 실행 → 미리보기/운영 | `main` 병합 즉시 |
| 이미지 받기 | `server_deploy.sh <main\|model> pull` — 최신 `main` 이미지를 받아 두기만(컨테이너·저장소·`.env`는 그대로), 새 판이면 디스코드 알림 | 서버 cron **매일 03:00 KST** |
| 서버 교체 | `server_deploy.sh <main\|model> deploy` — 저장소 `main` 빨리 감기 → 이미지 값 바꿈 → up → healthy 확인 → 실패하면 되돌림 | **사람이**(확인표의 시각·담당) |

- 받기·교체 스크립트는 **`main` 이미지만** 따른다. `release` push는 이미지만 만든다.
- 03:00은 배치와 겹치지 않는다: J1 매시 20분, J2 00:10, J3 04:00.
- **DB migration은 스크립트가 하지 않는다.** 확인표에 적고 DB 담당이 서버 교체 전에 적용한다. 새 API는 migration이 없으면 시작하지 않는 경우가 있다(예: 021) — 그때는 스크립트가 되돌리고 알린다.
- **웹은 `main` 병합 즉시 운영에 나가고 서버는 사람이 바꿀 때 바뀐다.** 웹과 서버를 같은 때 올려야 하는 배포(API 계약이 바뀜 등)는 확인표에 적고 **병합 직후 서버를 교체**한다. 서버 교체가 실패해 되돌려졌는데 웹이 이미 나갔으면 FE가 Vercel에서 이전 배포로 되돌린다(Instant Rollback).

## 2. `server_deploy.sh`

```bash
bash infra/deploy/server_deploy.sh main pull               # 받아 두기(cron이 하는 일, 손으로 해도 됨)
bash infra/deploy/server_deploy.sh main deploy --dry-run   # 무엇이 바뀌는지만
bash infra/deploy/server_deploy.sh main deploy             # 교체
bash infra/deploy/server_deploy.sh main deploy --sha abc1234   # 그 커밋 이미지로(되돌리기)
# 모델 서버는 main 대신 model
```

**pull**: `git fetch`만(빨리 감지 않음) → 대상 = `origin/main` 최신 7자리 → `docker pull`. 지금 쓰는 판과 다르면 「📦 sha-… 받아 둠」 알림. 컨테이너·저장소·`.env`는 건드리지 않는다.

**deploy**:
1. 저장소가 `main`이고 커밋 안 한 변경이 없는지 확인 → `main`으로 빨리 감기(compose·배치 잡을 이미지와 같은 판으로). 아니면 멈추고 알림.
   **배포 서버 저장소는 `main`에 두고, 개발·패치 확인은 worktree에서 한다.** (compose 실행 위치는 그대로 원래 저장소)
2. `.env`(메인)·`model-server.env`(모델)의 이미지 값이 대상과 같으면 「변경 없음」으로 끝.
3. `docker pull`(받아 뒀으면 바로 끝남) → 이미지 값을 `sha-` 태그로(바꾸기 전 파일은 `<env 파일>.bak` — 성공·자동 되돌리기 성공이면 지움, 되돌리기도 실패하면 남김) → `up -d --no-deps --no-build` → healthcheck healthy(최대 3분).
4. 실패하면 이전 값으로 되돌리고 다시 올림 → 알림.
5. 메인: 모델 서버 컨슈머 확인(`INFERENCE_LOCATION=remote`), `docker image prune -f`, 알림.

**배포 순서(12-01 결정 — 서버마다 SSH로 들어가 따로 실행)**: ① 모델 서버(.117 WSL) `model deploy` → ② 메인 서버(.104) `main deploy` → ③ 통합 테스트 `--quick`(메인). 모델 서버가 실패해 되돌려졌으면 메인은 하지 않는다. 되돌릴 때는 반대 순서(메인 → 모델).

바꾸는 서비스는 메인 `io-api`·`api-server`, 모델 `inference-service`뿐이다. Kafka·HDFS·Spark·gateway·새 환경변수는 확인표대로 사람이 한다.
로그: `tools/platform/batch-logs/deploy-<main|model>-<pull|deploy>-<시각>.log`(60일). 알림·로그에 비밀값은 넣지 않는다.

## 3. 처음 준비

**저장소(GitHub Settings)**

| 종류 | 이름 | 누가 |
|---|---|---|
| Actions Variable | `DOCKERHUB_USERNAME`, `DOCKERHUB_NAMESPACE` | 저장소 주인(세호) — DevOps가 값 전달 |
| Actions Secret | `DOCKERHUB_TOKEN` (Docker Hub Access Token, Read & Write) | 세호 + DevOps — 그 자리에서 등록 |
| Environment | `vercel-production`(Deployment branches: `main`만) | 세호 |
| Environment secret | `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | 세호(FE가 값 전달) |
| Environment secret | `VERCEL_TOKEN` (FE 담당 개인 계정, 만료일 학기 끝) | 세호 + FE — 그 자리에서 생성·등록, 어디에도 남기지 않음 |

개인 계정 저장소라 Actions 시크릿·Environment는 **저장소 주인만** 만들 수 있다. Docker Hub 저장소는 공개라 서버는 `docker login` 없이 받는다.

**메인 서버(.104)**

```bash
cd /home/bdp/sitting-posture-corrector
git switch main && git pull --ff-only
# .env: POSEGOOD_IMAGE_NAMESPACE=<Docker Hub 이름>  (POSEGOOD_API_IMAGE·POSEGOOD_PROCESSING_IMAGE는 deploy가 씀)
# 비밀값 파일(600, Git 제외, 값은 출력하지 않음): infra/compose/secrets/discord-deploy-webhook  (디스코드 웹후크 주소 한 줄)
bash infra/deploy/server_deploy.sh main pull --dry-run
( crontab -l 2>/dev/null; echo '0 3 * * * /home/bdp/sitting-posture-corrector/infra/deploy/server_deploy.sh main pull >/dev/null 2>&1' ) | crontab -
```

**모델 서버(.117 WSL)** — cron은 systemd가 켜져 있어야 돈다(`setup_wsl.sh install`), Windows가 절전이면 돌지 않는다(그날은 교체 때 받음).

```bash
cd ~/sitting-posture-corrector && git switch main && git pull --ff-only
# model-server.env: POSEGOOD_IMAGE_NAMESPACE=<Docker Hub 이름>, secrets/discord-deploy-webhook
bash infra/deploy/server_deploy.sh model pull --dry-run
( crontab -l 2>/dev/null; echo "0 3 * * * $HOME/sitting-posture-corrector/infra/deploy/server_deploy.sh model pull >/dev/null 2>&1" ) | crontab -
```

`POSEGOOD_INFERENCE_IMAGE`에 Docker Hub 이미지가 들어가면 `setup_wsl.sh up`도 빌드하지 않고 받는다.

## 4. 처음 쓸 때 순서

1. 위 준비 → `develop` → `main` 배포 PR → 병합 → Actions 「Build and publish server images」 초록 → Docker Hub에 `sha-` 태그 3개
2. 각 서버 `pull` → `deploy --dry-run` → `deploy`(모델 → 메인) → 통합 테스트 `--quick`
3. 웹: Actions 「Deploy web to Vercel」 손 실행 **미리보기** → 되면 **운영** → `https://app.posegood.site`에서 로그인·측정 확인 → FE가 포크 Git 자동 배포를 끔
   (손 실행 버튼은 워크플로가 `main`에 있어야 보인다. 그 전에 `main`에서 운영을 누르면 `main`의 옛 화면이 나가므로, 운영 시험은 첫 `main` 배포와 같은 날)
4. 다음 날 03:00 `pull` 로그·알림 확인

## 5. 화면(Vercel)을 CLI로 못 올리면 되돌리기

Vercel Hobby(개인 계정)는 조직·남의 저장소를 Git 연동으로 배포하지 못해 FE 담당이 포크로 배포해 왔다. `vercel-deploy.yml`은 Git 연동 없이 CLI(`vercel pull` → `build` → `deploy --prebuilt`)로 같은 프로젝트(Root Directory `frontend`)에 올린다.
요금제 제한(「Git author … must have access」 등)으로 막히면 먼저 Git Author Override(러너 안에서만 커밋 작성자를 계정 주인으로 바꿔 배포)를 시도하고, 그래도 안 되면 **지금 방식(포크 Git 연동)으로 되돌린다**: Actions에서 이 워크플로를 끄고(Disable workflow) 포크 자동 배포를 그대로 둔다.

## 6. 옛 방식에서 바뀐 것

- 팀 `deploy.yml`(GHCR 게시 → SSH 배포)을 고쳐 하나로 — GHCR·SSH job을 뺐다. `tools/deploy_*.py`·`tools/deploy/`(팀 compose SSH 배포 도구)는 더 부르지 않는다(삭제는 따로 정함).
- 서버에서 직접 빌드하던 방식(`up --build`, `posegood-api:local`)은 이미지 값이 비어 있을 때 그대로 동작한다 — CD를 쓰지 않는 개발 서버·되돌리기용.
