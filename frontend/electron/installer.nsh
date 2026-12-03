; PoseGood 설치판(NSIS) 사용자 정의 — package.json build.nsis.include

; 「모든 사용자 / 현재 사용자」 선택 화면을 보이지 않고 항상 현재 사용자로 설치한다
; (%LOCALAPPDATA%\Programs, 관리자 권한 없음). 로그인·자동 시작도 사용자별이다.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend
; 앱을 지울 때 앱이 등록한 시작 프로그램 값(main.cjs LOGIN_ITEM_NAME)을 함께 지운다.
; 새 버전으로 업데이트할 때도 옛 버전 제거 단계가 돌므로, 그때는 지우지 않아 사용자의 자동 시작 설정을 지킨다.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "PoseGood"
  ${endIf}
!macroend
