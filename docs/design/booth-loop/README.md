# 부스 무한루프 모델 설명 애니메이션

부스 뒤 모니터에서 소리 없이 반복 재생하는 모델 설명 화면(약 2분 25초 한 바퀴).

- 결과물: `dist/model-booth-loop.html` — 파일 하나, 오프라인 재생. 브라우저 전체 화면(F11). ←/→ 장면 이동, 스페이스 일시정지.
- 원본: `src/shell.html`(공통 틀·헬퍼), `src/scenes/<id>.js|css`(장면), `src/order.json`(순서). 작업 지시와 사용 가능한 수치는 `BRIEF.md`.
- 빌드: `node tools/build.mjs` → `dist/model-booth-loop.html`.
- 변형판 빌드: `node tools/build.mjs --variant no-calib-aug` → `dist/model-booth-loop-no-calib-aug.html`.
- 변형판 확인: `BOOTH_VARIANT=no-calib-aug` 환경변수를 설정하고 `tools/shot.mjs`를 실행하면 `shots/no-calib-aug/`에 저장한다.
- 확인: `node tools/shot.mjs <장면id> 1000,5000,9000` → `shots/`(Git 제외)에 스크린샷, JS 오류 출력. Chrome 경로가 다르면 `CHROME_PATH` 환경변수로 지정.
- 특정 시점 보기: `dist/model-booth-loop.html?only=<id>&t=<ms>`, 시간 표시는 `&debug`.
- 수치 기준: `model/docs/2026-12-02-frame-rf-retrain/README.md`(develop에도 동일). 서비스 평활은 develop 기준 τ 0.5초 임시값, 장면의 평활 수치는 τ 0.3초 재생 평가.

## 실제 녹화로 보는 서비스 흐름

저장소 밖의 Python 환경에 루트 `requirements.txt`와 `model/inference/requirements.txt`를 설치한다. 로컬 `model/dataset/` 녹화와 서비스 가중치가 준비되면 이 폴더에서 실행한다.

```sh
python tools/extract-real.py
node tools/build.mjs --variant service-flow
```

- 다른 녹화는 `python tools/extract-real.py --recording 3`처럼 파일명 정렬 순번(1부터) 또는 로컬 파일명으로 고른다.
- `private/service-flow.json`과 `dist/model-booth-loop-service-flow.html`에는 실제 녹화에서 나온 좌표와 수치가 들어 있다. 두 파일과 `shots/`를 로컬에서만 사용한다.
- 장면을 촬영하려면 `BOOTH_VARIANT=service-flow`를 환경에 설정하고 `node tools/shot.mjs flow-monitor 2000,4000,19000`을 실행한다.
- 기록 요약은 유효한 자세 유지 구간으로 계산한다. 촬영에서 건너뛴 전환 구간은 측정 공백으로 표시되며 진행 중인 판정이 끊긴다. 촬영 안내 라벨과 서비스 판정은 별도로 표시한다.
