# 부스 무한루프 모델 설명 애니메이션

부스 뒤 모니터에서 소리 없이 반복 재생하는 모델 설명 화면(약 2분 25초 한 바퀴).

- 결과물: `dist/model-booth-loop.html` — 파일 하나, 오프라인 재생. 브라우저 전체 화면(F11). ←/→ 장면 이동, 스페이스 일시정지.
- 원본: `src/shell.html`(공통 틀·헬퍼), `src/scenes/<id>.js|css`(장면), `src/order.json`(순서). 작업 지시와 사용 가능한 수치는 `BRIEF.md`.
- 빌드: `node tools/build.mjs` → `dist/model-booth-loop.html`.
- 확인: `node tools/shot.mjs <장면id> 1000,5000,9000` → `shots/`(Git 제외)에 스크린샷, JS 오류 출력. Chrome 경로가 다르면 `CHROME_PATH` 환경변수로 지정.
- 특정 시점 보기: `dist/model-booth-loop.html?only=<id>&t=<ms>`, 시간 표시는 `&debug`.
- 수치 기준: `model/docs/2026-12-02-frame-rf-retrain/README.md`(develop에도 동일). 서비스 평활은 develop 기준 τ 0.5초 임시값, 장면의 평활 수치는 τ 0.3초 재생 평가.
