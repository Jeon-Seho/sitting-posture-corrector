-- =====================================================================
-- 021_drop_session_baseline_reference.sql — 명세서 V2.9 → V3.0
-- 기준 자세를 DB에 저장하지 않고 측정 동안만 API 메모리에 둔다(계획 0107, docs/plans/active/0107-baseline-memory-only.md).
--   앱은 측정할 때마다 기준을 새로 찍고(PR #163, ADR 0055) S1 측정 시작에 좌표를 실어 보낸다. 세션 행은 기준 자세를 가리키지 않는다.
--   T-33 monitor_session에서 FK-27(세션 → 기준 자세)과 그 자동 인덱스를 지우고, baseline_posture_id를 NULL 허용으로 바꾼다.
--   user_account_id는 설명에서 FK-27 문구만 뺀다(타입·NOT NULL·FK-07 그대로).
-- 칼럼은 아직 지우지 않는다: 021만 먼저 적용해도 V2.9용 API(기준 ID를 넣고, 시작할 때 이 칼럼이 있는지 확인함)가 그대로 동작해야 한다.
--   새 API가 운영에 올라가 안정된 뒤 다음 migration(022)에서 칼럼을 지운다.
-- baseline_posture 테이블·UK-15(FK-27이 참조하던 (baseline_posture_id, user_account_id))는 그대로 둔다. 기준 자세 등록 API(B1)가
--   남아 있는 동안은 쓰일 수 있고, 테이블은 B1·B2를 지운 뒤 따로 지운다.
-- 기존 행 데이터 이전은 없다. 예전 세션의 baseline_posture_id 값은 그대로 남는다(FK가 없어 이제 검사하지 않는다).
--
-- 적용 전 확인 — V2.9다: FK-27이 있고 칼럼이 NOT NULL이다.
--   SELECT CONSTRAINT_NAME FROM information_schema.REFERENTIAL_CONSTRAINTS
--     WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_monitor_session_baseline_posture';   -- 1행
--   SELECT IS_NULLABLE FROM information_schema.COLUMNS
--     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'monitor_session' AND COLUMN_NAME = 'baseline_posture_id';   -- NO
-- 적용 후 확인 — 위 첫 쿼리 0행, IS_NULLABLE = YES, 자동 인덱스도 없음:
--   SELECT COUNT(*) FROM information_schema.STATISTICS
--     WHERE TABLE_SCHEMA = DATABASE() AND INDEX_NAME = 'fk_monitor_session_baseline_posture';   -- 0
--
-- 적용 순서: 이 파일을 먼저 적용한다. V2.9용 API는 그대로 동작한다(값을 넣으므로 NULL 허용·FK 없음과 무관).
--   V3.0용 API는 이 칼럼이 NOT NULL이면 시작하지 않으므로 021 적용 → 새 API 배포 순서를 지킨다.
--
-- 되돌리기: V3.0용 API가 NULL 행을 넣기 시작하면 되돌릴 수 없다(NOT NULL·FK-27을 다시 걸 수 없음).
--   NULL 행이 없을 때만(SELECT COUNT(*) FROM monitor_session WHERE baseline_posture_id IS NULL; → 0) 먼저 API를 V2.9용으로 두고
--   ALTER TABLE monitor_session
--     MODIFY COLUMN user_account_id BIGINT NOT NULL COMMENT '측정한 사용자 (D-19). 기준 자세의 사용자와 같아야 한다 (FK-27)',
--     MODIFY COLUMN baseline_posture_id BIGINT NOT NULL COMMENT '측정 시작 시점의 현재 기준 자세(사용자의 baseline_posture_id가 가장 큰 행). 같은 기준 자세끼리만 같은 조건으로 비교한다',
--     ADD CONSTRAINT fk_monitor_session_baseline_posture FOREIGN KEY (baseline_posture_id, user_account_id)
--       REFERENCES baseline_posture (baseline_posture_id, user_account_id) ON DELETE RESTRICT ON UPDATE RESTRICT;
--   FK를 다시 걸면 같은 이름의 자동 인덱스도 다시 생긴다. 그사이 세션이 쓴 기준 자세 행을 지웠다면 FK 추가가 실패한다.
-- =====================================================================
SET NAMES utf8mb4;

-- FK를 지워도 InnoDB가 FK용으로 자동으로 만든 인덱스는 남는다. 새 DB(schema_V3_0.sql)에는 없으므로 따로 지운다.
ALTER TABLE monitor_session
  DROP FOREIGN KEY fk_monitor_session_baseline_posture;

ALTER TABLE monitor_session
  DROP INDEX fk_monitor_session_baseline_posture,
  MODIFY COLUMN user_account_id BIGINT NOT NULL
    COMMENT '측정한 사용자 (D-19)',
  MODIFY COLUMN baseline_posture_id BIGINT NULL
    COMMENT 'V2.9까지 쓰던 기준 자세 참조. V3.0부터 기준 좌표는 측정 동안 API 메모리에만 있고 NULL을 넣는다(계획 0107). FK 없음. 다음 migration(022)에서 지운다';
