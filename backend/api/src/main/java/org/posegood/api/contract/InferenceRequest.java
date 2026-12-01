package org.posegood.api.contract;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** Single-frame request shared by HTTP /infer and Kafka posture.features. */
public record InferenceRequest(
	UUID baselineId, long sequence, long startMs, long endMs, Phase phase, Long tMs,
	List<List<Double>> p, List<List<Double>> baseline) {

	public enum Phase {
		running,
		unmeasurable,
		rest,
		away
	}

	public static InferenceRequest from(UUID baselineId, FrameInterval interval, SessionRequests.Landmarks baseline) {
		var phase = Phase.valueOf(interval.phase().name());
		Long time = null;
		List<List<Double>> points = null;
		if (phase == Phase.running) {
			var frame = interval.lastFrame();
			if (frame != null && frame.tMs() >= interval.startMs() && frame.tMs() < interval.endMs()) {
				time = frame.tMs();
				if (frame.tracked()) {
					points = frame.p();
				}
			}
			if (points == null) {
				phase = Phase.unmeasurable;
			}
		}
		return new InferenceRequest(baselineId, interval.sequence(), interval.startMs(), interval.endMs(),
			phase, time, points, baseline.points().stream().map(point -> List.of(point.x(), point.y())).toList());
	}

	public Observation.Phase observationPhase() {
		return phase == Phase.unmeasurable ? Observation.Phase.running : Observation.Phase.valueOf(phase.name());
	}

	/** A captured miss includes null p, while rest and away omit both frame fields. */
	public Map<String, Object> body() {
		var body = new LinkedHashMap<String, Object>();
		body.put("baseline_id", baselineId);
		body.put("sequence", sequence);
		body.put("start_ms", startMs);
		body.put("end_ms", endMs);
		body.put("phase", phase.name());
		body.put("baseline", baseline);
		if (tMs != null) {
			body.put("t_ms", tMs);
		}
		if (phase == Phase.running || phase == Phase.unmeasurable) {
			body.put("p", p);
		}
		return body;
	}
}
