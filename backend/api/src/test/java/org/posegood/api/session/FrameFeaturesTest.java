package org.posegood.api.session;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.ArrayList;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.posegood.api.contract.FrameInterval;
import org.posegood.api.contract.SessionRequests;

/**
 * 좌표 → 특징 변화량 계산을 고정된 기대값으로 확인한다.
 *
 * 기대값은 같은 합성 좌표를 그때의 앱 프로토타입(develop의 model/prototype/pose.ts, FE V3에서 지움 — git 이력에 남음)에
 * Node로 넣어 얻은 값이다(2026-10-16, 640×480). 입력과 기준은 합성 좌표다.
 */
class FrameFeaturesTest {
	private static final double EPSILON = 1e-12;

	/** 합성 기준 좌표(코·왼눈·…·오른어깨). */
	private static final double[][] BASELINE = {
		{0.51234, 0.40211}, {0.53011, 0.3712}, {0.49012, 0.372}, {0.56021, 0.39012}, {0.46011, 0.391},
		{0.52, 0.44}, {0.5, 0.44}, {0.66011, 0.62}, {0.36012, 0.62}
	};
	private static final double[][] SLOUCH = {
		{0.515, 0.47, 0.97}, {0.53, 0.44, 0.97}, {0.49, 0.44, 0.97}, {0.59, 0.45, 0.9}, {0.48, 0.452, 0.9},
		{0.52, 0.5, 0.97}, {0.5, 0.5, 0.97}, {0.67, 0.63, 0.92}, {0.35, 0.615, 0.88}
	};
	private static final double[][] LEAN = {
		{0.58, 0.41, 0.95}, {0.6, 0.38, 0.95}, {0.56, 0.38, 0.95}, {0.63, 0.4, 0.9}, {0.53, 0.4, 0.9},
		{0.59, 0.45, 0.95}, {0.57, 0.45, 0.95}, {0.66, 0.62, 0.8}, {0.36, 0.62, 0.85}
	};

	private static SessionRequests.Landmarks landmarks(double[][] points) {
		var landmarkPoints = new SessionRequests.Point[9];
		for (int i = 0; i < 9; i++) {
			landmarkPoints[i] = new SessionRequests.Point(points[i][0], points[i][1]);
		}
		return new SessionRequests.Landmarks(landmarkPoints[0], landmarkPoints[1], landmarkPoints[2],
			landmarkPoints[3], landmarkPoints[4], landmarkPoints[5],
			landmarkPoints[6], landmarkPoints[7], landmarkPoints[8]);
	}

	private static FrameFeatures.Features baseline() {
		var features = FrameFeatures.baseline(landmarks(BASELINE));
		assertNotNull(features);
		return features;
	}

	private static FrameInterval.Frame frame(long timestampMs, double[][] points) {
		List<List<Double>> joints = null;
		if (points != null) {
			joints = new ArrayList<>();
			for (var joint : points) {
				joints.add(List.of(joint[0], joint[1], joint[2]));
			}
		}
		return new FrameInterval.Frame(timestampMs, joints);
	}

	private static FrameInterval running(FrameInterval.Frame frame) {
		return new FrameInterval(0, 0, 500, FrameInterval.Phase.running, frame);
	}

	@Test
	void forwardSlouchMatchesThePrototype() {
		var deltas = FrameFeatures.interval(running(frame(0, SLOUCH)), baseline());
		assertEquals(-0.1875419584789344, deltas.headGapDelta(), EPSILON);
		assertEquals(0.07792675994548028, deltas.lateralOffsetDelta(), EPSILON);
		assertEquals(0.03513454422554122, deltas.shoulderTiltDelta(), EPSILON);
		assertEquals(0.88, deltas.currentQuality(), EPSILON);
		assertEquals(1, deltas.baselineQuality(), EPSILON);
	}

	@Test
	void sidewaysLeanMatchesThePrototype() {
		var deltas = FrameFeatures.interval(running(frame(0, LEAN)), baseline());
		assertEquals(-0.019743158105270053, deltas.headGapDelta(), EPSILON);
		assertEquals(0.23318332833316696, deltas.lateralOffsetDelta(), EPSILON);
		assertEquals(0, deltas.shoulderTiltDelta(), EPSILON);
		assertEquals(0.8, deltas.currentQuality(), EPSILON);
	}

	@Test
	void headTurnAndLowVisibilityAreScoredButMissingFramesAreNot() {
		var turned = new double[9][];
		for (int i = 0; i < 9; i++) {
			turned[i] = SLOUCH[i].clone();
		}
		turned[0][0] += 0.1; // 코만 옆으로: 어깨 폭의 약 0.33 → 고개 돌림
		var result = FrameFeatures.interval(running(frame(0, turned)), baseline());
		assertNotNull(result);

		var dim = new double[9][];
		for (int i = 0; i < 9; i++) {
			dim[i] = SLOUCH[i].clone();
		}
		dim[7][2] = 0.5; // 왼어깨 visibility 0.65 미만
		assertNotNull(FrameFeatures.interval(running(frame(0, dim)), baseline()));
		assertNull(FrameFeatures.interval(running(frame(60, null)), baseline()));
		assertNull(FrameFeatures.interval(running(null), baseline()));

		var rest = new FrameInterval(1, 500, 1000, FrameInterval.Phase.rest, null);
		result = FrameFeatures.interval(rest, baseline());
		assertNull(result);
	}

	@Test
	void edgeAndNarrowFramesAreScoredUnlessShoulderWidthIsZero() {
		var edge = new double[9][];
		for (int i = 0; i < 9; i++) {
			edge[i] = SLOUCH[i].clone();
		}
		edge[8][0] = 0.01;
		assertNotNull(FrameFeatures.features(frame(0, edge)));
		var narrow = new double[9][];
		for (int i = 0; i < 9; i++) {
			narrow[i] = SLOUCH[i].clone();
		}
		narrow[7][0] = 0.55;
		narrow[8][0] = 0.5;
		assertNotNull(FrameFeatures.features(frame(0, narrow)));
		narrow[7] = narrow[8].clone();
		assertNull(FrameFeatures.features(frame(0, narrow)));
		assertNotNull(FrameFeatures.features(frame(0, SLOUCH)));
	}

	@Test
	void frameContractRejectsMalformedJoints() {
		assertThrows(IllegalArgumentException.class, () -> frame(0, new double[8][3]));
		var far = new double[9][];
		for (int i = 0; i < 9; i++) {
			far[i] = SLOUCH[i].clone();
		}
		far[0][0] = 2.5;
		assertThrows(IllegalArgumentException.class, () -> frame(0, far));
		assertThrows(
			IllegalArgumentException.class,
			() -> new FrameInterval(0, 0, 1600, FrameInterval.Phase.running, null));
	}

}
