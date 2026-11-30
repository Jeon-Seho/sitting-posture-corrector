-- =====================================================================
-- 020_add_password_reset_code.sql — 명세서 V2.8 → V2.9
-- 비밀번호 재설정 메일에 링크와 함께 사람이 입력할 6자리 코드를 보낸다(계획 0101, docs/plans/active/0101-password-reset-short-code.md).
--   T-53 password_reset_token에 code_hash·attempt_count 칼럼 2개와 CHECK 1개를 더한다. 기존 칼럼·행·다른 표는 바꾸지 않는다.
--   한 행 = 메일 한 통 = 링크 1개 + 코드 1개. 링크(token_hash)는 지금처럼 그대로 쓴다.
--   코드: 대문자+숫자 31자(23456789ABCDEFGHJKMNPQRSTUVWXYZ) 중 6자. 원문은 메일에만 있고 DB에는
--   SHA-256(token_hash + ":" + 코드)만 둔다. 경우의 수가 약 8.9억이라 행마다 다른 token_hash를 섞는다(계산은 API).
--   틀린 횟수는 attempt_count로 세고, API가 5번째 실패에서 그 행의 consumed_at을 채워 링크·코드를 모두 무효로 만든다.
--   유효 시간은 기존 expires_at(30분)을 그대로 쓴다.
-- code_hash는 NULL을 허용한다: 020 적용 전에 만든 행(링크만)과, 020만 먼저 적용했을 때 V2.8용 API가 계속 넣는 행이 있다.
--   찾는 기준은 계정(이메일 → 계정 → 최신 행)이지 해시가 아니므로 UNIQUE는 두지 않는다.
-- attempt_count는 NOT NULL DEFAULT 0이라 V2.8용 API의 INSERT가 이 칼럼을 몰라도 들어간다.
-- 기존 행 데이터 이전은 없다. 기존 행은 code_hash = NULL, attempt_count = 0으로 남고 링크로만 쓰인다(최대 30분, 다음 날 정리).
-- 보조 인덱스는 두지 않는다(7장 — 인덱스는 다른 파일). 행이 적고 매일 정리되므로 019와 같이 DB-05 인덱스 시트에서 정한다.
--
-- 적용 전 확인 — V2.8이다: T-53 칼럼이 6개이고 code_hash·attempt_count가 없다.
--   SELECT COUNT(*) FROM information_schema.COLUMNS
--     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'password_reset_token';   -- 6
-- 적용 후 확인 — 칼럼 8개(token_hash 뒤에 code_hash char(64) YES NULL, attempt_count tinyint unsigned NO 0), CHECK 3개.
--   SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT FROM information_schema.COLUMNS
--     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'password_reset_token' ORDER BY ORDINAL_POSITION;
--   SELECT CONSTRAINT_NAME FROM information_schema.CHECK_CONSTRAINTS
--     WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME LIKE 'ck_password_reset_token%';
--     -- ck_password_reset_token_hash, ck_password_reset_token_expires, ck_password_reset_token_code_hash
--
-- 적용 순서: 이 파일만 먼저 적용해도 V2.8용 API는 새 칼럼을 쓰지 않아 문제없다.
--   V2.9용 API는 두 칼럼이 없으면 시작하지 않으므로 020 적용 → 새 API 배포 순서를 지킨다(BE 배포와 같은 점검 시간).
--
-- 되돌리기: 먼저 API를 V2.8용으로 되돌린다. 그다음
--   ALTER TABLE password_reset_token
--     DROP CHECK ck_password_reset_token_code_hash,
--     DROP COLUMN attempt_count,
--     DROP COLUMN code_hash;
--   진행 중인 재설정 코드는 무효가 된다(링크는 그대로 동작). 다른 표는 영향 없다.
-- =====================================================================
SET NAMES utf8mb4;

ALTER TABLE password_reset_token
  ADD COLUMN code_hash CHAR(64) NULL
    COMMENT '「token_hash:6자리 코드」의 SHA-256(16진수 소문자 64자). 코드 원문은 메일에만 있다. NULL: V2.8 API가 만든 행(링크만)'
    AFTER token_hash,
  ADD COLUMN attempt_count TINYINT UNSIGNED NOT NULL DEFAULT 0
    COMMENT '코드 확인 실패 횟수. API가 한도(5회)에 닿으면 그 행을 무효(consumed_at)로 만든다'
    AFTER code_hash,
  ADD CONSTRAINT ck_password_reset_token_code_hash CHECK (code_hash IS NULL OR CHAR_LENGTH(code_hash) = 64);  -- 허용값: NULL 또는 SHA-256 16진수 64자
