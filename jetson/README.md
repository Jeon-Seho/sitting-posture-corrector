# Jetson Nano 측정 단말

`run_measurement`는 한 번의 측정을 실행한다. 호출부는 열린 카메라의 비동기 `Sample` 스트림을 전달하고, 버튼을 다시 누르면 `stop` 이벤트를 설정한다. LED와 부저는 `Signal` 콜백을 통해 연결한다. `Sample`에는 `time.monotonic_ns()` 기준 밀리초와 [WebSocket 계약](../contracts/realtime/realtime-ws.schema.json) 순서의 관절 9점을 넣는다. 측정 불가 프레임에는 좌표를 넣지 않는다.

## Jetson에서 CSI 카메라와 기준 자세 확인

Windows의 저장소 루트에서 `jetson/`을 기존 Jetson 벤치마크 폴더로 복사한다. `JETSON_IP`는 SSH 접속에 쓰는 주소로 바꾼다.

```powershell
scp -r .\jetson ubuntu@JETSON_IP:posegood-mp-check/
```

Jetson SSH에서 벤치마크 때 사용한 MediaPipe 가상환경과 Lite 모델을 사용한다. CSI 센서 0의 `1640×1232` 영상을 받아 `640×480` RGB로 추론한다.

```sh
cd ~/posegood-mp-check
systemctl is-active --quiet nvargus-daemon || sudo systemctl start nvargus-daemon
.venv/bin/python -m jetson.checks.camera --model pose_landmarker_lite.task
```

고정된 정면 상반신 구도에서 각 회차의 `기준 자세 등록 소요 시간`, `유효 처리 속도`, `측정 가능 비율`, `카메라 종료`를 확인한다. 기본은 3회이며, 각 회차는 기준 등록 후 10초 더 추적하고 카메라를 닫는다. 등록 소요 시간에는 카메라 첫 프레임 대기가 포함된다. 15초 안에 등록하고 다음 회차에서 카메라를 다시 열면 이 단계가 통과다. `Ctrl+C`로 중단할 수 있다. 계정·서버·GPIO 연결의 결정과 검증 결과는 [시제품 계획 0111](../docs/plans/completed/0111-jetson-measurement-client.md)에 있다.

## Jetson에서 GPIO 개별 점검

Windows에서 위 `scp` 명령으로 `jetson/`을 갱신한다. Jetson에서 GPIO 라이브러리를 먼저 확인한다.

```sh
cd ~/posegood-mp-check
/usr/bin/python3 -c 'import Jetson.GPIO as GPIO; print(GPIO.JETSON_INFO)'
```

`ModuleNotFoundError`가 나면 `apt-cache policy python3-jetson-gpio`로 보드의 패키지 후보를 확인한다. 후보가 있으면 `sudo apt install python3-jetson-gpio`로 설치할 수 있다. GPIO 권한 오류는 해당 점검 명령만 `sudo /usr/bin/python3 ...`로 다시 실행해 확인한다. [L4T 패키지 목록](https://docs.nvidia.com/jetson/archives/l4t-archived/l4t-3276/Tegra%20Linux%20Driver%20Package%20Development%20Guide/updating_jetson_and_host.html), [Jetson.GPIO 사용법](https://github.com/NVIDIA/jetson-gpio#complete-library-api)

핀 번호는 40핀 헤더의 물리 번호(`BOARD`)다. NVIDIA Nano 매핑을 기준으로 한 후보는 1번 3.3V, 6번 GND와 아래 신호 핀이다. C100 실물에서 핀 1 방향과 핀 기능을 확인한 뒤 배선한다. `sudo poweroff`로 종료하고 전원 케이블을 뺀 상태에서 연결을 바꾼다. GPIO 신호는 3.3V만 사용한다. [Nano 핀 매핑](https://github.com/NVIDIA/jetson-gpio/blob/master/lib/python/Jetson/GPIO/gpio_pin_data.py)

1. 순간 누름 스위치의 평상시 열린 접점 두 개를 사용한다. 후보 신호는 물리 18번이다. 신호선을 외부 풀업 저항을 통해 3.3V에 연결하고, 스위치는 같은 신호선과 GND 사이에 연결한다. TXB0108 계열 입력을 강하게 구동하는 풀업 예시는 1.5 kΩ이다. 안 눌렀을 때 `초기 신호=HIGH`이고, 한 번 눌렀다 뗄 때 `스위치 누름`이 한 줄씩 찍혀야 한다. [NVIDIA GPIO 회로 지침](https://files.seeedstudio.com/wiki/reComputer/Jetson_Nano_Developer_Kit_40-Pin_Expansion_Header_GPIO_Usage_Considerations.pdf)
2. RGB LED의 공통 애노드·캐소드와 R·G·B 핀을 확인한다. 각 색에 직렬 전류 제한 저항을 쓰고, GPIO는 3.3V 논리 입력 드라이버 또는 버퍼를 제어한다. 예시는 드라이버의 R·G·B 입력 순으로 물리 12·13·15번이다. 드라이버 입력이 LOW일 때 켜지면 `--active-low`를 붙인다. 빨강, 초록, 파랑, 노랑 순으로 켜졌다가 모두 꺼져야 한다. 드라이버가 없으면 LED의 핀과 색상은 정격 전원과 직렬 저항을 사용해 따로 확인할 수 있다. [NVIDIA LED 구동 회로 예](https://files.seeedstudio.com/wiki/reComputer/Jetson_Nano_Developer_Kit_40-Pin_Expansion_Header_GPIO_Usage_Considerations.pdf#page=11)
3. 부저의 정격과 능동형 여부를 확인한다. 능동 부저에는 정격 전원과 3.3V 논리 입력 드라이버를 쓰고 GND를 공유한다. 후보 제어 핀은 물리 16번이다. LOW 입력에 동작하는 모듈이면 `--active-low`를 붙인다. 짧게 한 번 울리고 꺼져야 한다. 수동형은 별도의 주파수 구동이 필요하다.

```sh
/usr/bin/python3 -m jetson.checks.gpio button --pin 18 --seconds 20
/usr/bin/python3 -m jetson.checks.gpio led --pins 12 13 15
/usr/bin/python3 -m jetson.checks.gpio buzzer --pin 16
```

RGB 점등이 섞이거나 종료 후에도 켜지면 `led --pins 12 13 15 --seconds 5`로 다시 시험한다. LOW에서 켜지는 드라이버는 `--active-low`를 붙인다. `시작 시 전체 소등`과 `종료 전 전체 소등`은 세 신호를 모두 끈 상태를 5초씩 유지하며, 마지막 소등이 끝나야 GPIO가 해제된다. `--active-low`일 때 전체 소등은 세 핀 모두 HIGH, `빨간불`은 12번만 LOW다. GPIO가 해제되기 전후를 구분해 LED와 드라이버 입력의 상태를 관찰한다. [GPIO 해제 동작](https://github.com/NVIDIA/jetson-gpio#7-clean-up)

능동 부저를 정격 전원과 드라이버에 연결했는데 소리가 나지 않으면 `buzzer --pin 16 --seconds 2`로 끔·켬·끔을 각 2초씩 유지한다. LOW에서 동작하는 드라이버는 `--active-low`를 붙인다. 16번 제어 신호는 공통 GND 기준으로, 부저 구동 전압은 부저의 두 전원 단자 사이에서 각각 확인한다. 부저 모델에 따라 전원과 신호 단자 배치가 다르므로 제품 자료를 기준으로 연결한다.

고정 전압에서 딸깍 소리만 난다면 정격 전원과 드라이버를 확인한 뒤 `buzzer --pin 16 --tone`으로 짧은 세 가지 음을 시험한다. 이전 시험과 같은 신호 극성을 사용한다. 500·1000·2000 Hz를 목표로 소프트웨어에서 GPIO를 바꾸며, 실제 GPIO 호출 속도에 따른 추정 반복률을 `초당 GPIO 반복`으로 표시한다. 소리가 반복률에 따라 달라지면 수동형으로 판단할 근거가 된다. 소리가 없으면 드라이버 동작이나 피에조 방전 경로도 확인해야 한다. [Murata 수동 피에조 구동 회로](https://www.murata.com/support/faqs/sound/diaphragm/char/sch0001)

## 카메라와 GPIO 통합 점검

Windows의 저장소 루트에서 `scp -r .\jetson ubuntu@JETSON_IP:posegood-mp-check/`로 단말 코드를 복사한다. Jetson의 기존 MediaPipe 가상환경에 단말 의존성과 개별 GPIO 점검 때 사용한 것과 같은 Jetson.GPIO 버전을 설치한다. [Jetson.GPIO 버전 조회](https://github.com/NVIDIA/jetson-gpio#8-jetson-board-information-and-library-version)

```sh
cd ~/posegood-mp-check
gpio_version=$(/usr/bin/python3 -c 'import Jetson.GPIO as GPIO; print(GPIO.VERSION)') &&
  .venv/bin/python -m pip install -r jetson/requirements.txt "Jetson.GPIO==$gpio_version"
systemctl is-active --quiet nvargus-daemon || sudo systemctl start nvargus-daemon
.venv/bin/python -m jetson.checks.device --model pose_landmarker_lite.task
```

실기에서 확인한 RGB 12·13·15번 HIGH 점등과 수동 부저 16번을 쓴다. 스위치는 18번의 LOW 입력이다. 처음에 `스위치 초기 신호=HIGH`와 `상태=대기 중`을 확인한다.

1. 스위치를 한 번 누르면 파란불이 점멸한다. 평소 구도에서 기준 자세가 등록되면 `기준 자세 등록 완료`가 출력되고 초록불이 들어온다.
2. 자세를 그대로 유지한다. 유효 프레임이 약 2초 쌓이면 `합성 판정=붕괴 확정`이 출력되며 빨간불이 켜지고 부저가 0.4초간 한 번 울린다. 유효 프레임이 약 5초 쌓이면 `합성 판정=복귀 확정`이 출력되고 초록불로 돌아온다. 경고음은 `--buzzer-hz 1000`(기본), `--buzzer-hz 2000`, `--buzzer-hz 500`으로 비교할 수 있다. 각각 소프트웨어에서 목표로 하는 주파수다.
3. 스위치를 한 번 더 누르면 소등되고 `카메라 종료`가 출력된다. SSH에서 프로그램을 계속 실행한 상태에서 LED가 꺼져 있는지 확인한다. 다시 시작해 파란 점멸 중 버튼으로 취소하는 것도 확인한다. 점검 프로그램 자체는 `Ctrl+C`로 종료한다. 종료하며 GPIO가 해제되면 개별 점검에서 관찰한 재점등이 나타날 수 있다.

판정은 단말 안의 합성 응답이다. 실제 CSI 추적과 단말의 등록·표시 흐름을 점검하며, 최종 학교 네트워크 시험에서 배포 서버의 실제 붕괴·회복 판정을 확인한다.

## 실제 서버에 연결

기존 앱에서 Jetson 전용 이메일·비밀번호 계정을 준비하고 해당 계정의 알림을 켠다. Windows에서 최신 `jetson/` 디렉터리를 위 `scp` 명령으로 복사한 뒤, Jetson에서 단말을 실행할 사용자로 SSH에 접속한다.

```sh
cd ~/posegood-mp-check
.venv/bin/python -m jetson --setup-account
```

이메일과 화면에 표시되지 않는 비밀번호를 입력한다. 계정은 `~/.config/posegood/jetson-account.json`에 일반 텍스트 JSON으로 저장하고, 파일 모드는 소유자만 읽고 쓸 수 있는 `600`이다. 같은 명령을 실행하면 저장된 계정 정보를 교체한다. 이 파일은 코드·모델과 별도로 관리한다.

```sh
stat -c '%a %n' ~/.config/posegood/jetson-account.json
```

학교 네트워크에서 HTTPS 연결을 점검하려면 계정 정보가 필요 없는 `curl -fsS https://api.posegood.site/api/health`를 먼저 실행한다. 합성 점검 프로그램은 `Ctrl+C`로 닫은 다음, 같은 SSH 사용자로 실행한다. [Cloudflare 배포 경로](../infra/README.md)

```sh
cd ~/posegood-mp-check
systemctl is-active --quiet nvargus-daemon || sudo systemctl start nvargus-daemon
.venv/bin/python -m jetson --model pose_landmarker_lite.task
```

스위치를 누르면 기준 자세를 등록하고, 기존 API에서 로그인·토큰 갱신·세션 생성을 처리한 뒤 `wss://api.posegood.site/api/realtime`에 연결한다. `상태=측정 중`은 서버가 `ready`를 보냈다는 뜻이다. 자세 붕괴와 회복은 서버 판정을 사용한다. 종료할 때 스위치를 눌러 `상태=대기 중`과 `카메라 종료`를 확인한 뒤 프로그램을 닫는다.

보호된 REST 요청에는 로그인·갱신 응답의 `user_id`를 `X-PoseGood-User-Id` 헤더로 보낸다. `요청 경로=workspace HTTP 409 AUTH_CHANGED`가 표시되면 단말 코드가 최신인지 확인한다. 서버 오류 로그에는 요청 경로와 HTTP 상태, 제공된 오류 코드만 표시한다.

### 부팅 시 자동 실행

[서비스 파일](posegood-jetson.service)은 `ubuntu` 사용자의 `/home/ubuntu/posegood-mp-check`에 설치한 시제품을 기준으로 한다. 전용 계정의 이메일과 비밀번호는 `~/.config/posegood/jetson-account.json`에 저장하고 서비스 파일에는 실행 사용자와 명령만 적는다.

최신 `jetson/` 디렉터리를 장치로 복사한 뒤, 수동 측정을 종료하고 SSH에서 서비스 파일을 설치한다.

```sh
cd ~/posegood-mp-check
sudo install -m 0644 jetson/posegood-jetson.service /etc/systemd/system/posegood-jetson.service
sudo systemctl daemon-reload
sudo systemctl enable posegood-jetson.service
sudo systemctl restart posegood-jetson.service
systemctl status posegood-jetson.service --no-pager
```

서비스 파일을 수정한 경우 같은 명령으로 장치에 반영한다. 재부팅 후에는 스위치를 누르기 전까지 단말이 대기하며, 현재 부팅의 상태 로그는 아래 방법으로 확인한다.

### 측정 중 점수와 카메라 화면 확인

`posegood-jetson.service`에서 실행 중이면 SSH에서 이번 부팅의 로그를 실시간으로 본다.

```sh
sudo journalctl -u posegood-jetson.service -b -f -o short-precise
```

측정 중 1초마다 가장 최근에 받은 `collapse_probability`를 `이탈 점수`로 표시한다. `자세`는 서버의 구간 판정(`정상` 또는 `이탈`)이고, `복귀 유지(ms)`는 붕괴 이벤트가 열린 동안 정상 자세가 연속된 시간이다. 복귀가 확정된 구간에서 이 값은 0으로 돌아갈 수 있으니 `서버 이벤트=복귀 확정`을 함께 확인한다. `이탈 점수=없음`으로 표시되면 `사유`에서 서버의 측정 불가 사유나 `새 관측 없음`을 확인한다. [실시간 관측 계약](../contracts/realtime/realtime-ws.schema.json)

Jetson에 모니터를 연결하고 데스크톱에 로그인한다. 아래는 Jetson 데스크톱의 터미널에서 실행한다. 자동 실행 서비스를 잠시 멈춘 뒤 같은 단말을 미리보기 옵션으로 실행한다.

```sh
gst-inspect-1.0 ximagesink >/dev/null
sudo systemctl stop posegood-jetson.service
cd ~/posegood-mp-check
.venv/bin/python -u -m jetson --model pose_landmarker_lite.task --buzzer-hz 1000 --preview
```

스위치를 누르면 MediaPipe에 전달되는 `640×480` 카메라 영상이 창에 표시되고 로그는 터미널에 출력된다. 스위치로 측정을 끝내면 창이 닫힌다. 점검을 마친 뒤 `Ctrl+C`로 프로그램을 종료하고 `sudo systemctl start posegood-jetson.service`로 서비스를 다시 시작한다.

미리보기를 띄우면서 SSH에서 로그를 보려면 데스크톱 터미널의 실행 명령 앞에 `systemd-cat -t posegood-preview`를 붙이고, SSH에서 `sudo journalctl -b -f -t posegood-preview -o short-precise`를 실행한다.

## 개발 검증

합성 시험은 저장소 루트에서 실행한다.

```sh
python -m pip install -r requirements-dev.txt
python -m unittest discover -s tests -p 'test_jetson*.py' -v
```

시험은 가상 HTTP 응답과 로컬 WebSocket을 사용한다. 기본 Python 검증과 저장소 검증 워크플로에서도 실행된다.
