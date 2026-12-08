package com.posture.api.posture.judge;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.LongSupplier;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * (D-22) 세션별 판정기 모음 — {@code posture.inference}의 kind별 처리와 {@code posture.episodes} 발행.
 *
 * <ul>
 *   <li>{@code session_started}: 정책으로 판정기를 만든다(이미 관측을 받은 세션이면 무시).</li>
 *   <li>{@code observation}: 판정기에 넣고 그 구간의 관측(D-57) → 나온 decision들 → progress 순으로 발행한다.
 *       시작 메시지 없이 온 세션(복원도 못 한 세션)은 서비스 DB의 그 세션 정책으로 만들고, 못 읽으면 기본 정책(D-105).</li>
 *   <li>{@code session_ended}: 최종 decision(끊김·session_ended)과 progress를 발행하고 판정기를 정리한다.</li>
 *   <li>입력이 timeout 동안 없는 세션은 만료: 진행 중 사건만 끊김(missing)으로 닫고 정리한다.</li>
 * </ul>
 *
 * <p>판정은 DB에 쓰지 않는다(1차 회의 3번 — 저장은 결과를 받는 쪽, D-30).
 *
 * <p>(D-37) 판정 상태를 {@link JudgeStore}(Redis {@code posture:judge:{session_id}})에 저장한다.
 * <ul>
 *   <li>저장: 세션 시작, 반영한 관측마다(발행 뒤). 컨슈머는 메시지 처리가 끝난 뒤 offset을 커밋하므로,
 *       재시작 뒤 다시 받는 메시지는 저장된 {@code last_sequence} 이하라 중복으로 건너뛴다 — 누락·이중 집계 없음.</li>
 *   <li>복원: 메모리에 없는 세션의 메시지가 오면 먼저 저장소를 본다(재시작 직후의 첫 메시지).</li>
 *   <li>삭제: 세션 종료·만료 때.</li>
 * </ul>
 *
 * <p>(계획 0109) 판정 전 점수 평활의 시정수({@code judge.smoothing-seconds}, 기본 0.5초 임시값, 0 = 끔)를 새 판정기마다 넘긴다.
 * 복원한 판정기는 스냅샷에 적힌 값을 쓰고, 그 칸이 없는 예전 상태만 이 설정값을 쓴다.
 */
@Component
public class JudgeRegistry {

	private static final Logger log = LoggerFactory.getLogger(JudgeRegistry.class);
	static final int RECENT_CAPACITY = 200;

	private final EpisodesSink sink;
	private final JudgeStore store;
	private final JudgePolicy defaultPolicy;
	private final long smoothingMs;
	private final SessionPolicyLookup policies;
	private final LongSupplier clock;
	private final Map<String, Entry> sessions = new ConcurrentHashMap<>();
	private final Map<String, Map<String, Object>> recentEnded = new LinkedHashMap<>(16, 0.75f, false) {
		@Override
		protected boolean removeEldestEntry(Map.Entry<String, Map<String, Object>> eldest) {
			return size() > RECENT_CAPACITY;
		}
	};
	private final AtomicLong decisions = new AtomicLong();
	private final AtomicLong progresses = new AtomicLong();
	private final AtomicLong observations = new AtomicLong();
	private final AtomicLong skipped = new AtomicLong();
	private final AtomicLong restored = new AtomicLong();
	private final AtomicLong policiesFromDb = new AtomicLong();
	private final AtomicLong policyFallbacks = new AtomicLong();

	private static final class Entry {
		final SessionJudge judge;
		volatile String userId;
		volatile long lastSeenWallMs;

		Entry(SessionJudge judge, String userId, long now) {
			this.judge = judge;
			this.userId = userId;
			this.lastSeenWallMs = now;
		}
	}

	@Autowired
	public JudgeRegistry(
		EpisodesSink sink,
		JudgeStore store,
		SessionPolicyLookup policies,
		@Value("${judge.hold-seconds:3}")
		double holdSeconds,
		@Value("${judge.recovery-seconds:3}")
		double recoverySeconds,
		@Value("${judge.reminder-seconds:60}")
		double reminderSeconds,
		@Value("${judge.threshold:0.7}")
		double threshold,
		@Value("${judge.smoothing-seconds:0.5}")
		double smoothingSeconds) {
		this(sink, store, new JudgePolicy(Math.round(holdSeconds * 1000), Math.round(recoverySeconds * 1000),
			Math.round(reminderSeconds * 1000), threshold), policies, System::currentTimeMillis,
			smoothingMillis(smoothingSeconds));
	}

	JudgeRegistry(EpisodesSink sink, JudgePolicy defaultPolicy, LongSupplier clock) {
		this(sink, JudgeStore.NO_OP, defaultPolicy, clock);
	}

	JudgeRegistry(EpisodesSink sink, JudgeStore store, JudgePolicy defaultPolicy, LongSupplier clock) {
		this(sink, store, defaultPolicy, SessionPolicyLookup.NONE, clock);
	}

	JudgeRegistry(EpisodesSink sink, JudgeStore store, JudgePolicy defaultPolicy, SessionPolicyLookup policies,
		LongSupplier clock) {
		this(sink, store, defaultPolicy, policies, clock, 0);
	}

	JudgeRegistry(EpisodesSink sink, JudgeStore store, JudgePolicy defaultPolicy, SessionPolicyLookup policies,
		LongSupplier clock, long smoothingMs) {
		if (smoothingMs < 0) {
			throw new IllegalArgumentException("judge.smoothing-seconds must not be negative");
		}
		this.sink = sink;
		this.store = store;
		this.defaultPolicy = defaultPolicy;
		this.policies = policies;
		this.clock = clock;
		this.smoothingMs = smoothingMs;
	}

	static long smoothingMillis(double seconds) {
		if (!Double.isFinite(seconds) || seconds < 0) {
			throw new IllegalArgumentException("judge.smoothing-seconds must be a non-negative number");
		}
		return Math.round(seconds * 1000);
	}

	public void sessionStarted(String sessionId, String userId, Map<String, Object> body) {
		@SuppressWarnings("unchecked") Map<String, Object> policyBody = body != null
			&& body.get("policy") instanceof Map<?, ?> p
				? (Map<String, Object>)p : null;
		JudgePolicy policy = JudgePolicy.fromBody(policyBody, defaultPolicy);
		Entry existing = sessions.get(sessionId);
		if (existing == null) {
			existing = restore(sessionId);
		}
		if (existing != null && existing.judge.hasInput()) {
			log.warn("이미 관측을 받은 세션의 session_started — 무시 (sessionId={})", sessionId);
			return;
		}
		Entry entry = new Entry(new SessionJudge(sessionId, policy, smoothingMs), userId, clock.getAsLong());
		sessions.put(sessionId, entry);
		synchronized (recentEnded) {
			recentEnded.remove(sessionId);
		}
		save(sessionId, entry);
		log.info("판정 세션 시작 (sessionId={}, policy={})", sessionId, policy);
	}

	/** @return 반영하지 않았으면 그 이유, 반영했으면 null */
	public String observation(String sessionId, String userId, Map<String, Object> body) {
		JudgeObservation observation = JudgeObservation.fromBody(body); // 형식 오류는 호출 쪽에서 DLQ
		Entry entry = sessions.get(sessionId);
		if (entry == null) {
			entry = restore(sessionId);
		}
		if (entry == null) {
			Entry created = new Entry(new SessionJudge(sessionId, policyWithoutStart(sessionId), smoothingMs),
				userId, clock.getAsLong());
			Entry prev = sessions.putIfAbsent(sessionId, created);
			entry = prev != null ? prev : created;
		}
		entry.lastSeenWallMs = clock.getAsLong();
		if (userId != null) {
			entry.userId = userId;
		}
		SessionJudge.Result result = entry.judge.accept(observation);
		emit(sessionId, entry.userId, result);
		if (result.skipped() == null) {
			save(sessionId, entry);
		}
		return result.skipped();
	}

	public void sessionEnded(String sessionId, String userId, Map<String, Object> body) {
		Entry entry = sessions.get(sessionId);
		if (entry == null) {
			entry = restore(sessionId);
		}
		if (entry == null) {
			log.warn("모르는 세션의 session_ended — 무시 (sessionId={})", sessionId);
			return;
		}
		long at = body != null && body.get("end_ms") instanceof Number n ? n.longValue() : 0;
		SessionJudge.Result result = entry.judge.end(at);
		emit(sessionId, userId != null ? userId : entry.userId, result);
		finish(sessionId, entry);
	}

	/** 입력이 timeoutSeconds 동안 없는 세션을 정리한다. @return 정리한 세션 수 */
	public int expireStale(long timeoutSeconds) {
		long now = clock.getAsLong();
		List<String> expired = new ArrayList<>();
		sessions.forEach((id, e) -> {
			if (now - e.lastSeenWallMs >= timeoutSeconds * 1000) {
				expired.add(id);
			}
		});
		for (String id : expired) {
			Entry entry = sessions.get(id);
			if (entry == null) {
				continue;
			}
			emit(id, entry.userId, entry.judge.expire());
			finish(id, entry);
			log.info("판정 세션 만료 — {}초 동안 입력 없음 (sessionId={})", timeoutSeconds, id);
		}
		return expired.size();
	}

	public Optional<Map<String, Object>> view(String sessionId) {
		Entry entry = sessions.get(sessionId);
		if (entry != null) {
			return Optional.of(entry.judge.view());
		}
		synchronized (recentEnded) {
			return Optional.ofNullable(recentEnded.get(sessionId));
		}
	}

	public Map<String, Object> status() {
		Map<String, Object> status = new LinkedHashMap<>();
		status.put("activeSessions", sessions.size());
		synchronized (recentEnded) {
			status.put("recentEndedSessions", recentEnded.size());
		}
		status.put("publishedDecisions", decisions.get());
		status.put("publishedProgress", progresses.get());
		status.put("publishedObservations", observations.get());
		status.put("skippedObservations", skipped.get());
		status.put("restoredSessions", restored.get());
		status.put("defaultPolicy", defaultPolicy.toString());
		status.put("smoothingMs", smoothingMs);
		status.put("policiesFromDb", policiesFromDb.get());
		status.put("policyFallbacks", policyFallbacks.get());
		return status;
	}

	private void emit(String sessionId, String userId, SessionJudge.Result result) {
		if (result.skipped() != null) {
			skipped.incrementAndGet();
			log.debug("관측 반영 안 함 (sessionId={}): {}", sessionId, result.skipped());
			return;
		}
		String uid = userId != null && !userId.isBlank() ? userId : "unknown";
		// (D-57) 앱으로 가는 순서와 같게: 관측 → 사건 → 진행
		if (result.observation() != null) {
			sink.publish(sessionId, uid, "observation", result.observation());
			observations.incrementAndGet();
		}
		for (Map<String, Object> d : result.decisions()) {
			sink.publish(sessionId, uid, "decision", d);
			decisions.incrementAndGet();
			@SuppressWarnings("unchecked") Map<String, Object> event = (Map<String, Object>)d.get("event");
			log.info("판정 사건: {} (sessionId={}, event_id={}, t={}ms)",
				event.get("kind"), sessionId, event.get("event_id"), event.get("timestamp_ms"));
		}
		if (result.progress() != null) {
			sink.publish(sessionId, uid, "progress", result.progress());
			progresses.incrementAndGet();
		}
	}

	/**
	 * (D-105) 시작 메시지 없이(또는 복원 실패 뒤) 판정기를 만들 때의 정책 — 서비스 DB의 그 세션 정책,
	 * 없거나 DB를 못 읽으면 기본 정책. 기본 정책으로 가면 사용자 설정과 다르게 판정되므로 warn·횟수를 남긴다.
	 */
	private JudgePolicy policyWithoutStart(String sessionId) {
		try {
			Optional<JudgePolicy> found = policies.find(sessionId);
			if (found.isPresent()) {
				policiesFromDb.incrementAndGet();
				log.info("session_started 없이 관측을 받음 — 서비스 DB의 세션 정책으로 판정 (sessionId={}, policy={})",
					sessionId, found.get());
				return found.get();
			}
			log.warn("session_started 없이 관측을 받았고 서비스 DB에 세션 정책이 없음 — 기본 정책으로 판정 (sessionId={})",
				sessionId);
		} catch (RuntimeException exc) {
			log.warn("session_started 없이 관측을 받았고 세션 정책을 읽지 못함 — 기본 정책으로 판정 (sessionId={}): {}",
				sessionId, exc.getMessage());
		}
		policyFallbacks.incrementAndGet();
		return defaultPolicy;
	}

	/** (D-37) 저장소에서 판정기를 되살려 등록한다. 없거나 복원할 수 없으면 null. */
	private Entry restore(String sessionId) {
		Optional<JudgeStore.Stored> stored = store.load(sessionId);
		if (stored.isEmpty()) {
			return null;
		}
		SessionJudge judge;
		try {
			judge = SessionJudge.restore(stored.get().judge(), smoothingMs);
		} catch (RuntimeException exc) {
			log.warn("판정 상태를 복원할 수 없어 버림 (sessionId={}): {}", sessionId, exc.getMessage());
			store.delete(sessionId);
			return null;
		}
		Map<String, Object> view = judge.view();
		if (judge.ended() || !sessionId.equals(view.get("session_id"))) {
			store.delete(sessionId);
			return null;
		}
		Entry created = new Entry(judge, stored.get().userId(), clock.getAsLong());
		Entry prev = sessions.putIfAbsent(sessionId, created);
		if (prev != null) {
			return prev;
		}
		restored.incrementAndGet();
		log.info("판정 상태 복원 (sessionId={}, last_sequence={}, active={}, events={})",
			sessionId, view.get("last_sequence"), view.get("active"), ((List<?>)view.get("events")).size());
		return created;
	}

	private void save(String sessionId, Entry entry) {
		store.save(sessionId, entry.userId, entry.judge.snapshot());
	}

	private void finish(String sessionId, Entry entry) {
		sessions.remove(sessionId, entry);
		store.delete(sessionId);
		synchronized (recentEnded) {
			recentEnded.put(sessionId, entry.judge.view());
		}
	}
}
