# 배포(CD) — Docker Hub 이미지 + 서버 주 1회 교체 (D-09)

2026-12-01 팀 회의 결정. 학교 내부망이라 GitHub Actions에서 서버로 들어가지 않는다 — **Actions는 이미지를 만들어 올리는 데까지, 서버는 스스로 받아서 바꾼다.**

## 1. 흐름

| 단계 | 무엇이 | 언제 |
|---|---|---|
| CI | `backend-ci`·`frontend-ci`·`db-ci` | `develop` PR·병합 |
| 배포 PR | `develop` → `main` PR(누구나, 리뷰는 팀원 전원). 본문은 배포 확인표(`?template=deploy.md`) | 배포하고 싶을 때 |
| 이미지 | `deploy.yml`: harness(`make check`) → Docker Hub `posegood-io-api`·`posegood-processing`·`posegood-inference` (`sha-<7자리>`·`main`, amd64) | `main`·`release` push, 손 실행 |
| 서버 교체 | `infra/deploy/server_deploy.sh` — **월 03:30 모델 서버, 03:35 메인 서버**(KST, cron) | 주 1회 자동, 급하면 손으로 |
| 화면 | `vercel-deploy.yml`: `main` push(화면 경로가 바뀐 경우)·**월 03:50 예약** → 운영, 손 실행 → 미리보기/운영 | `main` 병합 즉시·주 1회 |

- 서버 자동 교체는 **`main` 이미지만** 따른다. `release` push는 이미지만 만든다.
- 시각은 배치와 겹치지 않게 골랐다: J1 매시 20분, J2 00:10, J3 04:00.
- **DB migration은 자동으로 하지 않는다.** 확인표에 적고 DB 담당이 그 주 안에(서버 교체 전) 적용한다. 새 API는 migration이 없으면 시작하지 않는 경우가 있다(예: 021) — 그때는 스크립트가 되돌리고 알린다.
- 실패하면 **이전 `sha-` 태그로 자동 되돌리고 디스코드로 알린다.** 모델 서버가 꺼져 있으면 그 주는 건너뛰고, 메인 서버 알림에 「모델 서버 컨슈머 없음」이 붙는다.
- **웹은 `main` 병합 즉시 운영에 나가고 서버는 월요일에 바뀐다(12-01 결정).** 웹과 서버를 같은 때 올려야 하는 배포(API 계약이 바뀜 등)는 확인표에 적고, **병합 직후 서버에서 `server_deploy.sh`를 손으로** 실행한다. 서버 교체가 실패해 되돌려졌는데 웹이 이미 나갔으면 FE가 Vercel에서 이전 배포로 되돌린다(Instant Rollback).

## 2. `server_deploy.sh`가 하는 일

1. 저장소가 `main`이고 커밋 안 한 변경이 없는지 확인 → `git fetch` → `main` 빨리 감기(compose·배치 잡을 이미지와 같은 판으로). 아니면 멈추고 알림.
   **배포 서버 저장소는 `main`에 두고, 개발·패치 확인은 worktree나 다른 폴더에서 한다.** (compose 실행 위치는 그대로 원래 저장소)
2. 대상 = `origin/main` 최신 7자리(또는 `--sha`). `.env`(메인)·`model-server.env`(모델)의 이미지 값과 같으면 「변경 없음」 알림 뒤 끝.
3. `docker pull` → 이미지 값을 `sha-` 태그로 바꿈(이전 파일은 `*.before-deploy`) → `up -d --no-deps --no-build` → healthcheck가 healthy인지(최대 3분).
4. 실패하면 이전 값으로 되돌리고 다시 올림 → 알림.
5. 메인: 모델 서버 컨슈머 확인(`INFERENCE_LOCATION=remote`), `docker image prune -f`, 알림. (웹은 서버 스크립트가 아니라 Actions가 배포)

로그: `tools/platform/batch-logs/deploy-<main|model>-<시각>.log`(60일). 알림·로그에 비밀값은 넣지 않는다.

```bash
bash infra/deploy/server_deploy.sh main --dry-run     # 무엇이 바뀌는지만
bash infra/deploy/server_deploy.sh main               # 급한 배포(손으로)
bash infra/deploy/server_deploy.sh main --sha abc1234 # 그 커밋 이미지로(되돌리기)
```

바꾸는 서비스는 메인 `io-api`·`api-server`, 모델 `inference-service`뿐이다. Kafka·HDFS·Spark·gateway·새 환경변수는 확인표대로 사람이 한다.

## 3. 처음 준비

**저장소(GitHub Settings → Secrets and variables → Actions)**

| 종류 | 이름 | 누가 |
|---|---|---|
| Variable | `DOCKERHUB_USERNAME`, `DOCKERHUB_NAMESPACE` | DevOps/BE |
| Secret | `DOCKERHUB_TOKEN` (Docker Hub Access Token, Read & Write) | DevOps/BE |
| Environment | `vercel-production`(Deployment branches: `main`만) | 저장소 주인(세호) |
| Environment secret | `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | 세호(FE가 값 전달) |
| Environment secret | `VERCEL_TOKEN` (FE 담당 개인 계정, 만료일 학기 끝) | 세호 + FE — 그 자리에서 생성·등록, 어디에도 남기지 않음 |

Docker Hub 저장소는 공개라 서버는 `docker login` 없이 받는다.

**메인 서버(.104)**

```bash
cd /home/bdp/sitting-posture-corrector
git switch main && git pull --ff-only
# .env: POSEGOOD_IMAGE_NAMESPACE=<Docker Hub 이름>  (POSEGOOD_API_IMAGE·POSEGOOD_PROCESSING_IMAGE는 스크립트가 씀)
# 비밀값 파일(600, Git 제외, 값은 출력하지 않음):
#   infra/compose/secrets/discord-deploy-webhook   디스코드 웹후크 주소 한 줄
bash infra/deploy/server_deploy.sh main --dry-run
( crontab -l 2>/dev/null; echo '35 3 * * 1 /home/bdp/sitting-posture-corrector/infra/deploy/server_deploy.sh main >/dev/null 2>&1' ) | crontab -
```

**모델 서버(.117 WSL)** — cron은 systemd가 켜져 있어야 돈다(`setup_wsl.sh install`), Windows가 절전이면 돌지 않는다.

```bash
cd ~/sitting-posture-corrector && git switch main && git pull --ff-only
# model-server.env: POSEGOOD_IMAGE_NAMESPACE=<Docker Hub 이름>, secrets/discord-deploy-webhook
bash infra/deploy/server_deploy.sh model --dry-run
( crontab -l 2>/dev/null; echo "30 3 * * 1 $HOME/sitting-posture-corrector/infra/deploy/server_deploy.sh model >/dev/null 2>&1" ) | crontab -
```

`POSEGOOD_INFERENCE_IMAGE`에 Docker Hub 이미지가 들어가면 `setup_wsl.sh up`도 빌드하지 않고 받는다.

## 4. 처음 쓸 때 순서

1. 위 준비 → `develop` → `main` 배포 PR → 병합 → Actions 「Build and publish server images」 초록 → Docker Hub에 `sha-` 태그 3개
2. 모델 서버·메인 서버 `--dry-run` → 손으로 한 번 실행 → 통합 테스트 `--quick`
3. 웹: Actions 「Deploy web to Vercel」 손 실행 **미리보기** → 되면 **운영** → `https://app.posegood.site`에서 로그인·측정 확인 → FE가 포크 Git 자동 배포를 끔
   (손 실행 버튼은 워크플로가 `main`에 있어야 보인다. 그 전에 `main`에서 운영을 누르면 `main`의 옛 화면이 나가므로, 운영 시험은 첫 `main` 배포와 같은 날)
4. 다음 월요일 자동 실행 로그·알림 확인

## 5. 화면(Vercel)을 CLI로 못 올리면 되돌리기

Vercel Hobby(개인 계정)는 조직 저장소를 Git 연동으로 배포하지 못해 FE 담당이 포크로 배포해 왔다. `vercel-deploy.yml`은 Git 연동 없이 CLI(`vercel pull` → `build` → `deploy --prebuilt --prod`)로 같은 프로젝트에 올린다.
요금제 제한(「Git author … must have access」 등)으로 막히면 먼저 Git Author Override(러너 안에서만 커밋 작성자를 계정 주인으로 바꿔 배포)를 시도하고, 그래도 안 되면 **지금 방식(포크 Git 연동)으로 되돌린다**: Actions에서 이 워크플로를 끄고(Disable workflow) 포크 자동 배포를 그대로 둔다.

## 6. 옛 방식에서 바뀐 것

- 팀 `deploy.yml`(GHCR 게시 → SSH 배포)을 고쳐 하나로 — GHCR·SSH job을 뺐다. `tools/deploy_*.py`·`tools/deploy/`(팀 compose SSH 배포 도구)는 더 부르지 않는다(삭제는 따로 정함).
- 서버에서 직접 빌드하던 방식(`up --build`, `posegood-api:local`)은 이미지 값이 비어 있을 때 그대로 동작한다 — CD를 쓰지 않는 개발 서버·되돌리기용.
