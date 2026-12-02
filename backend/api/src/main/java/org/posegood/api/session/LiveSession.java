package org.posegood.api.session;

import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.Supplier;

import org.posegood.api.common.ApiError;
import org.posegood.api.contract.Observation;
import org.posegood.api.contract.SessionRequests;
import org.posegood.api.engine.SessionEngine;

/**
 * 진행 중 세션 하나의 메모리 상태: DB 행, 판정 엔진, 기준 좌표, 재전송 확인용 지문, DB 기록 진행 정도.
 *
 * 기준 좌표는 S1이 받은 값이고 DB에 저장하지 않는다(계획 0107). 세션과 함께 메모리에서 사라지고, 자정 넘김의 새 세션은
 * 이전 세션 좌표를 이어받는다. 변경 가능한 상태 접근은 {@link #locked}를 거친다.
 */
public final class LiveSession {
	private final SessionRepository.Stored row;
	private final SessionEngine engine;
	private final SessionRequests.Landmarks baseline;
	private final ReentrantLock lock = new ReentrantLock();
	/** 재전송 확인용: 최근 {@link SessionEngine#RETRY_WINDOW}개 구간만 둔다. 더 오래된 순번은 역순으로 409다. */
	private final Map<Long, Input> inputs = SessionEngine.recent(SessionEngine.RETRY_WINDOW);
	private int persistedEvents;
	private int persistedEpisodes;
	private boolean closePersisted;
	private String endReason = "USER_STOP";
	private volatile long touchedAt = System.nanoTime();
	private final long createdAt = System.nanoTime();
	/** 실시간 채널이 이 세션에 붙어 있는지. 측정 중 기기 판단에 쓴다. */
	private volatile boolean connected;
	/**
	 * kafka 경로에서 종료({@code session_ended})를 처리 서비스로 넘겼는지(D-98). 그 경로는 판정을 이 서버 엔진이 하지
	 * 않아 {@link SessionEngine#ended()}가 되지 않으므로, 끝났다는 표시를 따로 둔다.
	 */
	private volatile boolean released;

	LiveSession(SessionRepository.Stored row, SessionEngine engine, SessionRequests.Landmarks baseline) {
		this.row = row;
		this.engine = engine;
		this.baseline = Objects.requireNonNull(baseline, "baseline");
	}

	public UUID id() {
		return row.id();
	}

	public long owner() {
		return row.owner();
	}

	public SessionRepository.Stored row() {
		return row;
	}

	public SessionEngine engine() {
		return engine;
	}

	/** 이 측정의 기준 좌표(S1에서 받음, 바뀌지 않음). */
	public SessionRequests.Landmarks baseline() {
		return baseline;
	}

	/**
	 * 세션 잠금 안에서 작업 실행(10초 안에 못 잡으면 503).
	 *
	 * 세션마다 요청을 하나씩 처리한다. 입력 순서를 지키려고 추론도 잠금 안에서 부른다.
	 */
	public <T> T locked(Supplier<T> work) {
		boolean acquired;
		try {
			acquired = lock.tryLock(10, TimeUnit.SECONDS);
		} catch (InterruptedException interrupted) {
			Thread.currentThread().interrupt();
			acquired = false;
		}
		if (!acquired) {
			throw new ApiError(503, "SESSION_BUSY", "session is busy; retry same request");
		}
		try {
			touchedAt = System.nanoTime();
			return work.get();
		} finally {
			lock.unlock();
		}
	}

	/** 실시간 채널이 붙거나 떨어질 때 부른다. */
	public void connected(boolean value) {
		connected = value;
	}

	/**
	 * 이 세션으로 지금 측정하고 있는지: 끝나지 않았고, 실시간 채널이 붙어 있거나 S1 뒤 {@code graceNanos}가 지나지 않았다.
	 *
	 * S1만 하고 연결하지 않은 세션은 유예 시간이 지나면 측정 중으로 보지 않는다.
	 */
	boolean measuring(long graceNanos) {
		return !over() && (connected || System.nanoTime() - createdAt < graceNanos);
	}

	/** kafka 경로: 종료를 처리 서비스로 넘겼다. 이 뒤로는 측정 중으로 보지 않는다(D-98). */
	void release() {
		released = true;
		connected = false;
	}

	/** 끝났는지: 이 서버 엔진이 끝냈거나(local), 종료를 처리 서비스로 넘겼다(kafka). */
	boolean over() {
		return released || engine.ended();
	}

	long idleNanos() {
		return System.nanoTime() - touchedAt;
	}

	Input input(long sequence) {
		return inputs.get(sequence);
	}

	void remember(long sequence, String fingerprint, Observation observation) {
		inputs.put(sequence, new Input(fingerprint, observation));
	}

	int persistedEvents() {
		return persistedEvents;
	}

	int persistedEpisodes() {
		return persistedEpisodes;
	}

	boolean closePersisted() {
		return closePersisted;
	}

	/** 종료 원인(USER_STOP·DISCONNECTED·UNMEASURABLE_TIMEOUT·DAY_CHANGED).
	 * V2.3에서 `monitor_session.end_reason`이 없어져 DB에 쓰지 않고, 지금은 읽는 곳이 없다. */
	String endReason() {
		return endReason;
	}

	void endReason(String reason) {
		endReason = reason;
	}

	void persisted(int events, int episodes, boolean closed) {
		persistedEvents = events;
		persistedEpisodes = episodes;
		closePersisted = closed;
	}

	/** 재전송 요청은 SHA-256 지문으로 알아보고 처음 관측 결과를 다시 쓴다. */
	record Input(String fingerprint, Observation observation) {
	}
}
