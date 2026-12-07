package org.posegood.api.workspace;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import org.posegood.api.contract.SessionView;
import org.posegood.api.policy.PolicyValues;
import org.posegood.api.session.BaselineIds;
import org.posegood.api.session.ClosedSessionRows;
import org.posegood.api.session.EndedSessionViews;
import org.springframework.stereotype.Component;

/**
 * 끝난 세션을 세션 결과로 다시 만든다. 기록 목록(R1)과 세션 상태 조회(S4, BE-11)가 같이 쓴다.
 *
 * 세션 테이블은 직접 읽지 않고 {@code session}의 공개 조회 {@link ClosedSessionRows}를 쓴다(계획 0108).
 */
@Component
class ClosedSessions implements EndedSessionViews {
	private final ClosedSessionRows rows;

	ClosedSessions(ClosedSessionRows rows) {
		this.rows = rows;
	}

	/** 끝난 세션 하나. {@code view}는 종료 저장이 실패한 세션(`ERROR`)이면 null. */
	record Closed(
		UUID id,
		UUID calibration,
		LocalDateTime startedAt,
		LocalDateTime endedAt,
		String endReason,
		PolicyValues rules,
		SessionView view) {
	}

	@Override
	public SessionView find(long owner, UUID id) {
		var found = load(owner, id);
		return found.isEmpty() ? null : found.get(0).view();
	}

	/** 사용자의 끝난 세션(최신순). {@code only}가 있으면 그 세션만. */
	List<Closed> load(long owner, UUID only) {
		var found = rows.load(owner, only);
		var closed = new ArrayList<Closed>(found.size());
		for (var session : found) {
			var view = "ERROR".equals(session.endReason())
				? null
				: RecordRebuild.view(
					session.id(),
					session.rules().policy(),
					session.totalMs(),
					session.goodMs(),
					session.episodes(),
					session.spans());
			closed.add(
				new Closed(
					session.id(),
					BaselineIds.of(session.id()), // 기준 UUID는 저장하지 않고 세션 UUID에서 계산한다(계획 0107)
					session.startedAt(),
					session.endedAt(),
					session.endReason(),
					session.rules(),
					view));
		}
		return closed;
	}
}
