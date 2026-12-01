package com.posture.api.posture.realtime;

import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * (D-21) 실시간 Kafka 계약 {@code posture.features} 메시지(공통 봉투 + 본문) 검사.
 *
 * <p>계약 원칙("모르는 필드는 거부")에 따라 봉투·본문의 모르는 필드를 거부한다. JSON 스키마 전체를
 * 다시 구현하지는 않고, Kafka 뒤의 소비자가 멈추지 않는 데 필요한 필드·형식·범위만 본다
 * (구간 길이 {@code 0 < end_ms - start_ms <= 1500}, 유한수 등).
 */
public final class RealtimeEnvelopeValidator {

	static final Set<String> ENVELOPE_FIELDS = Set.of("schema_version", "message_id", "session_id", "user_id",
		"produced_at", "kind", "body");
	static final Set<String> FEATURE_KINDS = Set.of("session_started", "features", "session_ended");

	private static final Set<String> FEATURES_BODY_FIELDS = Set.of(
		"baseline_id", "baseline", "sequence", "start_ms", "end_ms", "phase", "t_ms", "p");
	private static final Set<String> STARTED_BODY_FIELDS = Set.of("policy", "baseline_id", "frame");
	private static final Set<String> POLICY_FIELDS = Set.of("hold_ms", "recovery_ms", "reminder_ms", "threshold");
	private static final Pattern UUID = Pattern.compile(
		"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$");
	private static final long MAX_MS = 86_400_000L;
	private static final long MAX_SEGMENT_MS = 1_500L;

	private RealtimeEnvelopeValidator() {
	}

	/** 오류 목록을 돌려준다. 비어 있으면 통과. */
	public static List<String> validateFeaturesMessage(Map<String, Object> msg) {
		List<String> errors = new ArrayList<>();
		if (msg == null) {
			errors.add("메시지가 비어 있음");
			return errors;
		}
		unknownFields(msg, ENVELOPE_FIELDS, "", errors);
		if (!"1.0".equals(msg.get("schema_version"))) {
			errors.add("schema_version은 \"1.0\"이어야 함");
		}
		uuid(msg.get("message_id"), "message_id", errors);
		uuid(msg.get("session_id"), "session_id", errors);
		Object userId = msg.get("user_id");
		if (!(userId instanceof String u) || u.isEmpty() || u.length() > 64) {
			errors.add("user_id는 1~64자 문자열이어야 함");
		}
		if (!(msg.get("produced_at") instanceof String p) || !isInstant(p)) {
			errors.add("produced_at은 UTC 시각(ISO-8601)이어야 함");
		}
		Object kind = msg.get("kind");
		if (!(kind instanceof String k) || !FEATURE_KINDS.contains(k)) {
			errors.add("kind는 session_started / features / session_ended 중 하나여야 함");
			return errors;
		}
		if (!(msg.get("body") instanceof Map<?, ?> rawBody)) {
			errors.add("body는 객체여야 함");
			return errors;
		}
		@SuppressWarnings("unchecked") Map<String, Object> body = (Map<String, Object>)rawBody;
		switch (k) {
			case "features" -> validateFeaturesBody(body, errors);
			case "session_started" -> validateStartedBody(body, errors);
			default -> {
				unknownFields(body, Set.of("end_ms"), "body.", errors);
				range(body.get("end_ms"), 0, MAX_MS, "body.end_ms", errors);
			}
		}
		return errors;
	}

	private static void validateFeaturesBody(Map<String, Object> body, List<String> errors) {
		unknownFields(body, FEATURES_BODY_FIELDS, "body.", errors);
		uuid(body.get("baseline_id"), "body.baseline_id", errors);
		range(body.get("sequence"), 0, Long.MAX_VALUE, "body.sequence", errors);
		Long start = range(body.get("start_ms"), 0, MAX_MS, "body.start_ms", errors);
		Long end = range(body.get("end_ms"), 1, MAX_MS, "body.end_ms", errors);
		if (start != null && end != null && (end - start <= 0 || end - start > MAX_SEGMENT_MS)) {
			errors.add("구간 길이(end_ms - start_ms)는 0 초과 1500 이하여야 함");
		}
		if (!points(body.get("baseline"), 2, 0)) {
			errors.add("body.baseline은 0~1 범위의 [x, y] 9점이어야 함");
		}
		if (body.containsKey("t_ms")) {
			Long time = range(body.get("t_ms"), 0, MAX_MS, "body.t_ms", errors);
			if (time != null && start != null && end != null && (time < start || time >= end)) {
				errors.add("body.t_ms가 구간 밖에 있음");
			}
		}
		Object phase = body.get("phase");
		if ("running".equals(phase)) {
			if (!body.containsKey("t_ms") || !points(body.get("p"), 3, -1)) {
				errors.add("running은 t_ms와 body.p 9점이 필요함");
			}
		} else if ("unmeasurable".equals(phase)) {
			if (!body.containsKey("p") || body.get("p") != null) {
				errors.add("unmeasurable은 body.p가 null이어야 함");
			}
		} else if ("rest".equals(phase) || "away".equals(phase)) {
			if (body.containsKey("p") || body.containsKey("t_ms")) {
				errors.add("rest와 away는 프레임 필드를 생략해야 함");
			}
		} else {
			errors.add("body.phase는 running / unmeasurable / rest / away 중 하나여야 함");
		}
	}

	private static boolean points(Object value, int dimensions, int xyMinimum) {
		if (!(value instanceof List<?> points) || points.size() != 9) {
			return false;
		}
		for (Object point : points) {
			if (!(point instanceof List<?> coordinates) || coordinates.size() != dimensions) {
				return false;
			}
			for (int i = 0; i < dimensions; i++) {
				int min = i == 2 ? 0 : xyMinimum;
				int max = i == 2 ? 1 : 1 - xyMinimum;
				if (!(coordinates.get(i) instanceof Number n)
					|| !(n.doubleValue() >= min && n.doubleValue() <= max)) {
					return false;
				}
			}
		}
		return true;
	}

	private static void validateStartedBody(Map<String, Object> body, List<String> errors) {
		unknownFields(body, STARTED_BODY_FIELDS, "body.", errors);
		uuid(body.get("baseline_id"), "body.baseline_id", errors);
		if (!(body.get("policy") instanceof Map<?, ?> p)) {
			errors.add("body.policy는 객체여야 함");
		} else {
			@SuppressWarnings("unchecked") Map<String, Object> policy = (Map<String, Object>)p;
			unknownFields(policy, POLICY_FIELDS, "body.policy.", errors);
			range(policy.get("hold_ms"), 1, MAX_MS, "body.policy.hold_ms", errors);
			range(policy.get("recovery_ms"), 1, MAX_MS, "body.policy.recovery_ms", errors);
			range(policy.get("reminder_ms"), 1, MAX_MS, "body.policy.reminder_ms", errors);
			Object th = policy.get("threshold");
			if (!(th instanceof Number n) || !(n.doubleValue() > 0 && n.doubleValue() <= 1)) {
				errors.add("body.policy.threshold는 0 초과 1 이하여야 함");
			}
		}
		if (!(body.get("frame") instanceof Map<?, ?> f)) {
			errors.add("body.frame은 객체여야 함");
		} else {
			@SuppressWarnings("unchecked") Map<String, Object> frame = (Map<String, Object>)f;
			unknownFields(frame, Set.of("width", "height"), "body.frame.", errors);
			range(frame.get("width"), 1, 16384, "body.frame.width", errors);
			range(frame.get("height"), 1, 16384, "body.frame.height", errors);
		}
	}

	private static void unknownFields(Map<String, Object> values, Set<String> allowed, String prefix,
		List<String> errors) {
		for (String key : values.keySet()) {
			if (!allowed.contains(key)) {
				errors.add("모르는 필드: " + prefix + key);
			}
		}
	}

	private static void uuid(Object value, String name, List<String> errors) {
		if (!(value instanceof String s) || !UUID.matcher(s).matches()) {
			errors.add(name + "는 UUID 문자열이어야 함");
		}
	}

	/** 정수이고 범위 안이면 값을, 아니면 오류를 남기고 null. */
	private static Long range(Object value, long min, long max, String name, List<String> errors) {
		if (value instanceof Integer || value instanceof Long || value instanceof Short) {
			long number = ((Number)value).longValue();
			if (number >= min && number <= max) {
				return number;
			}
		}
		errors.add(name + "는 " + min + "~" + max + " 정수여야 함");
		return null;
	}

	static boolean isInstant(String value) {
		try {
			Instant.parse(value);
			return true;
		} catch (DateTimeParseException exc) {
			return false;
		}
	}
}
