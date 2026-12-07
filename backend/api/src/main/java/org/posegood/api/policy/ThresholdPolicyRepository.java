package org.posegood.api.policy;

import java.util.List;

import org.posegood.api.common.KstTime;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * 판정 정책(threshold_policy) 찾기·추가. 정책 행은 한 번 쓰면 고치지 않는다.
 *
 * 값 네 개로 행을 찾고 없으면 추가한다. 과거 정책 행은 변경하지 않는다.
 * 다른 패키지는 {@link ThresholdPolicyService}를 쓴다(계획 0108).
 */
@Repository
class ThresholdPolicyRepository {
	private final JdbcTemplate jdbc;

	ThresholdPolicyRepository(JdbcTemplate jdbc) {
		this.jdbc = jdbc;
	}

	/** 정책 행 읽기. */
	PolicyValues read(long id) {
		return jdbc.queryForObject(
			"SELECT threshold,hold_seconds,recover_seconds,realert_seconds"
				+ " FROM threshold_policy WHERE threshold_policy_id=?",
			(row, n) -> new PolicyValues(
				row.getBigDecimal(1),
				row.getBigDecimal(2),
				row.getBigDecimal(3),
				row.getInt(4)),
			id);
	}

	/**
	 * 같은 값의 정책 행을 찾고, 없으면 추가한다.
	 *
	 * 다른 요청이 같은 조합을 동시에 추가해 중복 오류(UK-03)가 나면 그 행을 잠금 읽기({@code FOR SHARE})로 다시 찾는다.
	 * 트랜잭션 안의 일반 SELECT는 처음 읽은 시점의 스냅샷(MySQL 기본 REPEATABLE READ)을 보므로, 방금 커밋된 그 행이
	 * 보이지 않는다.
	 */
	long resolve(PolicyValues values) {
		var found = find(values, false);
		if (found != null) {
			return found;
		}
		try {
			jdbc.update(
				"INSERT INTO threshold_policy(threshold,hold_seconds,recover_seconds,"
					+ "realert_seconds,created_at) VALUES(?,?,?,?,?)",
				values.threshold(),
				values.holdSeconds(),
				values.recoverSeconds(),
				values.realertSeconds(),
				KstTime.now());
			found = find(values, false);
		} catch (DuplicateKeyException concurrent) {
			found = find(values, true);
		}
		if (found == null) {
			throw new IllegalStateException("threshold_policy row not found after insert");
		}
		return found;
	}

	/** {@code latest}: 스냅샷 대신 최신 커밋을 읽는다(잠금 읽기). */
	private Long find(PolicyValues values, boolean latest) {
		List<Long> rows = jdbc.queryForList(
			"SELECT threshold_policy_id FROM threshold_policy WHERE threshold=? AND"
				+ " hold_seconds=? AND recover_seconds=? AND realert_seconds=?"
				+ (latest ? " FOR SHARE" : ""),
			Long.class,
			values.threshold(),
			values.holdSeconds(),
			values.recoverSeconds(),
			values.realertSeconds());
		return rows.isEmpty() ? null : rows.get(0);
	}
}
