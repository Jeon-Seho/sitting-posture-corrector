package org.posegood.api.engine;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import org.junit.jupiter.api.Test;

/** 판정 전 점수 평활(계획 0109). 공지 3-1절의 표·예시 값을 그대로 확인한다. 모든 점수는 합성이다. */
class ScoreSmootherTest {
	@Test
	void firstScoreAndZeroTimeConstantPassTheRawScore() {
		var off = new ScoreSmoother(0);
		assertEquals(0.8, off.apply(0.8, 100), 0);
		assertEquals(0.5, off.apply(0.5, 100), 0);
		assertEquals(0.3, new ScoreSmoother(1000).apply(0.3, 100), 0);
	}

	@Test
	void weightFollowsTheIntervalLength() {
		// τ 1초: α = 1 − e^(−Δt/τ) → 33ms 0.032, 50ms 0.049, 100ms 0.095(공지 3-1절 표)
		for (long dt : new long[] {33, 50, 100}) {
			var smoother = new ScoreSmoother(1000);
			smoother.apply(0, dt);
			assertEquals(1 - Math.exp(-dt / 1000.0), smoother.apply(1, dt), 1e-12);
		}
	}

	@Test
	void sameScoresMixTheSameOverTheSameTime() {
		// 점수가 같으면 50ms 두 장 = 100ms 한 장
		var twoShort = new ScoreSmoother(1000);
		twoShort.apply(0.8, 100);
		twoShort.apply(0.5, 50);
		var oneLong = new ScoreSmoother(1000);
		oneLong.apply(0.8, 100);
		assertEquals(oneLong.apply(0.5, 100), twoShort.apply(0.5, 50), 1e-12);
	}

	@Test
	void oneDipStaysAboveTheThreshold() {
		// 공지 예시 1: τ 1초·100ms, 0.80 0.78 0.50 0.81 0.79 → 0.800 0.798 0.770 0.774 0.775
		var smoother = new ScoreSmoother(1000);
		double[] scores = {0.80, 0.78, 0.50, 0.81, 0.79};
		double[] expected = {0.800, 0.798, 0.770, 0.774, 0.775};
		for (int i = 0; i < scores.length; i++) {
			assertEquals(expected[i], smoother.apply(scores[i], 100), 5e-4);
		}
	}

	@Test
	void resetStartsAgainFromTheRawScore() {
		var smoother = new ScoreSmoother(1000);
		smoother.apply(0.9, 100);
		smoother.reset();
		assertEquals(0.2, smoother.apply(0.2, 100), 0);
	}

	@Test
	void negativeTimeConstantIsRejected() {
		assertThrows(IllegalArgumentException.class, () -> new ScoreSmoother(-1));
	}
}
