package org.posegood.api.contract;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;

import org.posegood.api.common.Json;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.PositiveOrZero;
import tools.jackson.databind.JsonNode;

/**
 * 앱이 보내는 좌표 구간 하나([startMs, endMs)). 촬영 관측은 구간당 최대 한 장이다.
 * 계약: contracts/realtime/frames/posture-frame.schema.json.
 */
public record FrameInterval(
	@PositiveOrZero long sequence,
	@PositiveOrZero @Max(86400000) long startMs,
	@Positive @Max(86400000) long endMs,
	@NotNull Phase phase,
	Frame frame) {

	/** 관절 수: MediaPipe 0·2·5·7·8·9·10·11·12(코·왼눈·오른눈·왼귀·오른귀·입 왼쪽·입 오른쪽·왼어깨·오른어깨). */
	public static final int JOINTS = 9;

	public enum Phase {
		running,
		rest,
		away
	}

	public FrameInterval {
		if (endMs <= startMs || endMs - startMs > 1500) {
			throw new IllegalArgumentException("interval must be 1..1500ms");
		}
	}

	/** 평탄화된 features 입력을 읽는다. 측정 불가 구간은 내부 running에서 미채점으로 처리한다. */
	public static FrameInterval readFlat(JsonNode node) {
		var allowed = Set.of("type", "sequence", "start_ms", "end_ms", "phase", "t_ms", "p");
		for (String name : node.propertyNames()) {
			if (!allowed.contains(name)) {
				throw new IllegalArgumentException("unknown interval field");
			}
		}
		if (!"features".equals(Json.text(node.path("type")))) {
			throw new IllegalArgumentException("features required");
		}
		long sequence = integer(node.path("sequence"));
		long start = integer(node.path("start_ms"));
		long end = integer(node.path("end_ms"));
		String phase = Json.text(node.path("phase"));
		Frame frame = null;
		if ("running".equals(phase) || "unmeasurable".equals(phase)) {
			var points = node.get("p");
			boolean running = "running".equals(phase);
			if (points == null || (running ? !points.isArray() : !points.isNull())
				|| (running && !node.has("t_ms"))) {
				throw new IllegalArgumentException("invalid frame fields");
			}
			if (node.has("t_ms")) {
				long time = integer(node.get("t_ms"));
				if (time < start || time >= end) {
					throw new IllegalArgumentException("frame outside interval");
				}
				frame = new Frame(time, readPoints(points));
			}
			phase = "running";
		} else if ((!"rest".equals(phase) && !"away".equals(phase)) || node.has("t_ms") || node.has("p")) {
			throw new IllegalArgumentException("invalid phase fields");
		}
		return new FrameInterval(sequence, start, end, Phase.valueOf(phase), frame);
	}

	private static long integer(JsonNode node) {
		if (!node.isIntegralNumber() || !node.canConvertToLong() || node.asLong() < 0) {
			throw new IllegalArgumentException("nonnegative integer required");
		}
		return node.asLong();
	}

	/**
	 * 자정 넘김 뒤: 앱이 연결 기준으로 보낸 시간·순번에서 {@code ms}·{@code sequences}를 빼 새 세션 기준으로 옮긴다.
	 * 프레임의 {@code t_ms}도 구간과 같은 시계로 옮긴다.
	 */
	public FrameInterval shifted(long ms, long sequences) {
		if (ms == 0 && sequences == 0) {
			return this;
		}
		var shiftedFrame = frame == null ? null : new Frame(frame.tMs() - ms, frame.p());
		return new FrameInterval(sequence - sequences, startMs - ms, endMs - ms, phase, shiftedFrame);
	}

	private static List<List<Double>> readPoints(JsonNode pointsNode) {
		if (pointsNode.isNull()) {
			return null;
		}
		var points = new ArrayList<List<Double>>();
		for (var joint : pointsNode) {
			if (!joint.isArray()) {
				throw new IllegalArgumentException("joint must be an array");
			}
			var values = new ArrayList<Double>();
			for (var value : joint) {
				if (!value.isNumber()) {
					throw new IllegalArgumentException("joint values must be numbers");
				}
				values.add(value.asDouble());
			}
			points.add(values);
		}
		return points;
	}

	/** 촬영 관측 한 장. 측정 불가이면 좌표는 null이다. */
	public record Frame(long tMs, List<List<Double>> p) {
		public Frame {
			if (p != null) {
				if (p.size() != JOINTS) {
					throw new IllegalArgumentException("9 joints required");
				}
				for (var joint : p) {
					if (joint == null || joint.size() != 3
						|| joint.get(0) == null || joint.get(1) == null || joint.get(2) == null) {
						throw new IllegalArgumentException("joint must be [x, y, visibility]");
					}
					double xCoordinate = joint.get(0);
					double yCoordinate = joint.get(1);
					double visibility = joint.get(2);
					if (!(xCoordinate >= -1 && xCoordinate <= 2)
						|| !(yCoordinate >= -1 && yCoordinate <= 2) || !(visibility >= 0 && visibility <= 1)) {
						throw new IllegalArgumentException("joint out of range");
					}
				}
				p = List.copyOf(p.stream().map(List::copyOf).toList());
			}
		}

		/** 관절 {@code index}의 {@code [x, y, visibility]}. */
		public double[] joint(int index) {
			var joint = p.get(index);
			return new double[] {joint.get(0), joint.get(1), joint.get(2)};
		}
	}
}
