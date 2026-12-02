-- =====================================================================
-- 022_drop_baseline_posture.sql — 명세서 V3.0 → V3.1
-- 기준 자세를 DB에 두지 않는다(계획 0107 마무리). V3.0부터 세션 행은 기준 자세를 가리키지 않고(NULL), 기준 자세 등록·조회
--   API(B1·B2)는 2026-12-02 지웠다(계획 0062 4단계). 쓰는 곳이 없는 두 가지를 지운다.
--   - T-33 monitor_session.baseline_posture_id (V3.0부터 NULL만 들어감, FK 없음)
--   - T-30 baseline_posture (UK-15·UK-16·FK-04·CHECK 19개와 함께 없어짐). 기존 행은 모두 지워진다
-- 다른 테이블이 baseline_posture를 참조하지 않는다(FK-27은 021에서 지웠다). FK-04(baseline_posture → user_account)는
--   자식 쪽 FK라 테이블과 함께 없어진다.
--
-- 적용 전 확인 — V3.0이다: FK-27이 없고 칼럼이 NULL 허용이다(021 적용됨).
--   SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
--     WHERE CONSTRAINT_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME = 'baseline_posture';   -- 0
--   SELECT IS_NULLABLE FROM information_schema.COLUMNS
--     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'monitor_session' AND COLUMN_NAME = 'baseline_posture_id';   -- YES
-- 적용 후 확인 — 둘 다 0, 테이블 17개:
--   SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'baseline_posture';
--   SELECT COUNT(*) FROM information_schema.COLUMNS
--     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'monitor_session' AND COLUMN_NAME = 'baseline_posture_id';
--
-- 적용 순서: V3.1용 API·처리 서비스·Spark J3(이 변경과 같은 PR)를 먼저 배포하고 그 뒤에 이 파일을 적용한다.
--   V3.1용 API·처리 서비스는 V3.0 DB와 V3.1 DB 모두에서 동작한다. 그 전 API(V3.0용)는 시작할 때 baseline_posture를 확인하므로
--   022 뒤에는 시작하지 않는다. 그 전 J3는 baseline_posture 행을 지우는 단계가 있어 022 뒤에는 실패한다.
--
-- 되돌리기: 지운 행은 되살릴 수 없다. 기존 행이 필요하면 적용 전에 백업한다(앱·API는 이 행을 읽지 않는다).
--   mysqldump -u <계정> -p posture_service baseline_posture > baseline_posture_backup.sql
--   구조만 되돌리려면 그 전 API를 쓰기 전에 schema_V3_0.sql의 T-30 CREATE TABLE baseline_posture를 실행하고
--   ALTER TABLE monitor_session ADD COLUMN baseline_posture_id BIGINT NULL COMMENT '…' AFTER user_account_id;
--   (설명은 schema_V3_0.sql의 것을 그대로 쓴다). 예전 세션의 기준 ID 값은 돌아오지 않는다(모두 NULL).
-- =====================================================================
SET NAMES utf8mb4;

ALTER TABLE monitor_session
  DROP COLUMN baseline_posture_id;

DROP TABLE baseline_posture;
