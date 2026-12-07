package org.posegood.api.session;

import java.time.Duration;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.posegood.api.policy.PolicyValues;
import org.posegood.api.policy.ThresholdPolicyService;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * 끝난 세션 조회(세션 패키지의 공개 조회). 기록 목록(R1)과 세션 상태 조회(S4, BE-11)의 재계산이 쓴다.
 *
 * 읽는 테이블: `monitor_session`, `collapse_event`, `correction_alert`, `excluded_interval`(database/README.md).
 * 판정 기준은 정책 테이블을 JOIN하지 않고 {@link ThresholdPolicyService}로 읽는다(계획 0108). 시각은 세션 시작부터의
 * 경과 ms로 준다.
 *
 * {@link SessionService}와 다른 빈이다: {@code SessionService}가 {@link EndedSessionViews}로 이 조회를 쓰는
 * {@code workspace}를 부르므로, 이 조회가 {@code SessionService}에 들어 있으면 생성자 순환이 된다.
 */
@Component
public class ClosedSessionRows {
	private static final String OWNED_CLOSED = " JOIN monitor_session m ON m.monitor_session_id=x.monitor_session_id"
		+ " WHERE m.user_account_id=? AND m.ended_at IS NOT NULL";
	private static final String ONE = " AND m.client_session_uuid=?";

	private final JdbcTemplate jdbc;
	private final ThresholdPolicyService policies;

	public ClosedSessionRows(JdbcTemplate jdbc, ThresholdPolicyService policies) {
		this.jdbc = jdbc;
		this.policies = policies;
	}

	/**
	 * 끝난 세션 하나. {@code endReason}은 세션 전체가 MISSING 제외 구간이면(종료 저장 실패) `ERROR`, 아니면 `STORED`.
	 */
	public record Row(
		UUID id,
		LocalDateTime startedAt,
		LocalDateTime endedAt,
		String endReason,
		long goodMs,
		PolicyValues rules,
		List<Episode> episodes,
		List<Span> spans) {
		/** 세션 길이(ms). */
		public long totalMs() {
			return elapsed(startedAt, endedAt);
		}
	}

	/** `collapse_event` 한 행과 그 `correction_alert` 행들(세션 경과 ms). */
	public record Episode(long onsetMs, long confirmedMs, Long endedMs, String endReason, List<Long> alertMs) {
	}

	/** `excluded_interval` 한 행(세션 경과 ms). */
	public record Span(long startMs, long endMs, String reason) {
	}

	/** 사용자의 끝난 세션(최신순). {@code only}가 있으면 그 세션만. 세션·알림·사건·제외 구간을 한꺼번에 읽는다. */
	public List<Row> load(long owner, UUID only) {
		String filter = only == null ? "" : ONE;
		Object[] args = only == null ? new Object[] {owner} : new Object[] {owner, only.toString()};
		var sessions = jdbc.query(
			"SELECT m.monitor_session_id,m.client_session_uuid,"
				+ "m.started_at,m.ended_at,CASE WHEN EXISTS (SELECT 1 FROM excluded_interval lost"
				+ " WHERE lost.monitor_session_id=m.monitor_session_id AND lost.exclusion_reason='MISSING'"
				+ " AND lost.started_at=m.started_at AND lost.ended_at=m.ended_at)"
				+ " THEN 'ERROR' ELSE 'STORED' END,m.good_sec,m.threshold_policy_id"
				+ " FROM monitor_session m WHERE m.user_account_id=?"
				+ " AND m.ended_at IS NOT NULL" + filter + " ORDER BY m.started_at DESC,"
				+ "m.monitor_session_id DESC",
			(row, n) -> new Session(
				row.getLong(1),
				UUID.fromString(row.getString(2)),
				row.getObject(3, LocalDateTime.class),
				row.getObject(4, LocalDateTime.class),
				row.getString(5),
				row.getBigDecimal(6).movePointRight(3).longValue(),
				row.getLong(7)),
			args);
		if (sessions.isEmpty()) {
			return List.of();
		}
		var starts = new HashMap<Long, LocalDateTime>();
		for (var session : sessions) {
			starts.put(session.key(), session.startedAt());
		}
		var alerts = new HashMap<Long, Map<Integer, List<Long>>>();
		jdbc.query(
			"SELECT x.monitor_session_id,x.event_seq,x.attempted_at FROM correction_alert x"
				+ OWNED_CLOSED + filter
				+ " ORDER BY x.monitor_session_id,x.event_seq,x.attempted_at",
			row -> {
				long key = row.getLong(1);
				alerts.computeIfAbsent(key, k -> new HashMap<>())
					.computeIfAbsent(row.getInt(2), k -> new ArrayList<>())
					.add(elapsed(starts.get(key), row.getObject(3, LocalDateTime.class)));
			},
			args);
		var episodes = new HashMap<Long, List<Episode>>();
		jdbc.query(
			"SELECT x.monitor_session_id,x.event_seq,x.started_at,x.confirmed_at,x.ended_at,"
				+ "CASE WHEN x.recovered_at IS NOT NULL THEN 'RECOVERED'"
				+ " WHEN x.ended_at=m.ended_at THEN 'SESSION_END' ELSE 'EXCLUDED' END FROM collapse_event x"
				+ OWNED_CLOSED + filter
				+ " ORDER BY x.monitor_session_id,x.event_seq",
			row -> {
				long key = row.getLong(1);
				var start = starts.get(key);
				var ended = row.getObject(5, LocalDateTime.class);
				episodes.computeIfAbsent(key, k -> new ArrayList<>())
					.add(
						new Episode(
							elapsed(start, row.getObject(3, LocalDateTime.class)),
							elapsed(start, row.getObject(4, LocalDateTime.class)),
							ended == null ? null : elapsed(start, ended),
							row.getString(6),
							alerts.getOrDefault(key, Map.of())
								.getOrDefault(row.getInt(2), List.of())));
			},
			args);
		var spans = new HashMap<Long, List<Span>>();
		jdbc.query(
			"SELECT x.monitor_session_id,x.started_at,x.ended_at,x.exclusion_reason FROM"
				+ " excluded_interval x"
				+ OWNED_CLOSED + filter
				+ " ORDER BY x.monitor_session_id,x.started_at",
			row -> {
				long key = row.getLong(1);
				var start = starts.get(key);
				var from = row.getObject(2, LocalDateTime.class);
				var to = row.getObject(3, LocalDateTime.class);
				spans.computeIfAbsent(key, k -> new ArrayList<>())
					.add(new Span(elapsed(start, from), elapsed(start, to == null ? from : to), row.getString(4)));
			},
			args);

		// 정책 행은 고치지 않으므로 같은 ID는 한 번만 읽는다(보통 사용자마다 1~3개).
		var rules = new HashMap<Long, PolicyValues>();
		var rows = new ArrayList<Row>(sessions.size());
		for (var session : sessions) {
			rows.add(
				new Row(
					session.id(),
					session.startedAt(),
					session.endedAt(),
					session.endReason(),
					session.goodMs(),
					rules.computeIfAbsent(session.policyId(), policies::read),
					episodes.getOrDefault(session.key(), List.of()),
					spans.getOrDefault(session.key(), List.of())));
		}
		return rows;
	}

	private static long elapsed(LocalDateTime start, LocalDateTime at) {
		return Duration.between(start, at).toMillis();
	}

	private record Session(
		long key,
		UUID id,
		LocalDateTime startedAt,
		LocalDateTime endedAt,
		String endReason,
		long goodMs,
		long policyId) {
	}
}
