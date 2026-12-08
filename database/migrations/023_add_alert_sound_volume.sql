-- =====================================================================
-- 023_add_alert_sound_volume.sql — 명세서 V3.1 → V3.2
-- 자세 경고 소리 크기를 계정에 저장한다(계획 0110, docs/plans/active/0110-alert-sound-volume.md, FE 요구 16).
--   지금은 브라우저 localStorage에만 있어 다른 PC나 웹·설치 앱에서는 다시 60으로 시작한다.
--   T-25 user_account에 alert_sound_volume 칼럼 1개와 CHECK 1개를 더한다. 기존 칼럼·행·다른 테이블은 바꾸지 않는다.
--   0~100 정수, 0은 음소거. 켜기·끄기(sound_alert_enabled)와 따로다. 측정 세션(monitor_session)에는 복사하지 않는다.
-- NOT NULL DEFAULT 60이라 기존 행은 모두 60이 되고, V3.1용 API의 INSERT가 이 칼럼을 몰라도 들어간다.
--   기존 행 데이터 이전은 없다(이 기기에만 있던 값은 FE가 다룬다).
-- 칼럼 설명은 schema_V3_2.sql과 글자까지 같아야 한다(DB CI가 비교).
--
-- 적용 전 확인 — V3.1이다: T-25 칼럼이 9개이고 alert_sound_volume이 없다.
--   SELECT COUNT(*) FROM information_schema.COLUMNS
--     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_account';   -- 9
-- 적용 후 확인 — 칼럼 10개(sound_alert_enabled 뒤에 alert_sound_volume tinyint unsigned NO 60), CHECK 3개, 모든 행 60.
--   SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT FROM information_schema.COLUMNS
--     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_account' ORDER BY ORDINAL_POSITION;
--   SELECT CONSTRAINT_NAME FROM information_schema.CHECK_CONSTRAINTS
--     WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME LIKE 'ck_user_account%';
--     -- ck_user_account_account_status, ck_user_account_age, ck_user_account_alert_sound_volume
--   SELECT COUNT(*) FROM user_account WHERE alert_sound_volume <> 60;   -- 0
--
-- 적용 순서: 이 파일만 먼저 적용해도 V3.1용 API·처리 서비스·Spark는 새 칼럼을 쓰지 않아 문제없다(SQL이 칼럼 이름을 적어 씀).
--   V3.2용 API는 이 칼럼이 없으면 시작하지 않으므로 023 적용 → 새 API 배포 순서를 지킨다(같은 점검 시간).
--   CHECK를 더하면 MySQL이 표를 복사한다(INSTANT 불가). user_account는 작아 잠깐이지만 적용 전에 백업한다.
--
-- 되돌리기: 먼저 API를 V3.1용으로 되돌린다. 그다음
--   ALTER TABLE user_account
--     DROP CHECK ck_user_account_alert_sound_volume,
--     DROP COLUMN alert_sound_volume;
--   저장된 소리 크기는 사라진다(앱은 이 기기 값으로 돌아간다). 다른 테이블은 영향 없다.
-- =====================================================================
SET NAMES utf8mb4;

ALTER TABLE user_account
  ADD COLUMN alert_sound_volume TINYINT UNSIGNED NOT NULL DEFAULT 60
    COMMENT '알림 소리 크기 0~100 (API preferences.alert_sound_volume). 0은 음소거. sound_alert_enabled(켜기·끄기)와 따로이며 측정 세션에 복사하지 않는다(화면 설정). 기본값 60 — FE 화면 기본값(2026-12-08)'
    AFTER sound_alert_enabled,
  ADD CONSTRAINT ck_user_account_alert_sound_volume CHECK (alert_sound_volume BETWEEN 0 AND 100);  -- 허용값: 0 ~ 100 (0은 음소거)
