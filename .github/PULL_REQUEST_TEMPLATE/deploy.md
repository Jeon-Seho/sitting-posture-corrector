<!-- (D-09) develop → main 배포 PR. PR 만들기 주소 끝에 ?template=deploy.md 를 붙이면 이 양식이 열린다.
     main에 병합되면 이미지가 Docker Hub에 올라가고 웹(화면 경로가 바뀐 경우)은 바로 운영에 나간다. 서버는 다음 월요일 03:30(모델)·03:35(메인)에 바뀐다.
     급하면 병합 뒤 서버에서 bash infra/deploy/server_deploy.sh main|model 을 손으로. 리뷰는 팀원 전원. -->

## 이번 배포에 들어가는 것

| 구분 | 내용(PR 번호) |
|---|---|
| API(io-api) | |
| 처리 서비스(api-server) | |
| 추론(모델 서버) | |
| 화면(Vercel) | |
| 배치(J1·J2·J3)·compose | |

## 배포 확인표

- [ ] **DB migration**: 없음 / 있음 → 번호 `0xx`, **DB 담당이 서버 교체 전에 적용**(적용 시각: )
- [ ] **새 환경변수·비밀값 파일**: 없음 / 있음 → 키 이름(값은 적지 않음), 서버 `.env`·`secrets/`에 넣을 사람:
- [ ] **바뀌는 이미지**: io-api / processing / inference (해당만)
- [ ] **웹과 같은 때 올려야 하나**: 아니오 / 예 → 이유, **병합 직후 서버 손 배포할 사람**:
- [ ] **compose의 다른 서비스(Kafka·HDFS·Spark·gateway) 변경**: 없음 / 있음 → 사람이 할 일
- [ ] **배포 뒤 확인할 것**: (예: 가입 메일 HTML, 통합 테스트 `--quick`)

## 되돌리기

서버: `bash infra/deploy/server_deploy.sh main --sha <이전 7자리>` (모델 서버는 `model`). migration이 있으면 되돌릴 수 있는지 적는다.
