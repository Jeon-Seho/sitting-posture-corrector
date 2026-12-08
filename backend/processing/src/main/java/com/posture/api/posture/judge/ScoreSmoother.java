package com.posture.api.posture.judge;

/**
 * 판정 전 점수 평활(계획 0109): 과거 값만 쓰는 시간 기반 지수 평활.
 *
 * <pre>
 * α = 1 − exp(−Δt / τ)
 * s = s_직전 + α × (p − s_직전)
 * </pre>
 *
 * {@code Δt}는 구간 길이({@code end_ms − start_ms}, 앱 촬영 시각 기준)라 점수가 같으면 프레임 간격이 달라도 같은 시간 동안
 * 같은 만큼 섞인다. 비어 있으면(처음, {@link #reset} 뒤) 원점수로 시작한다. {@code τ = 0}이면 늘 원점수라 평활하지 않는 것과 같다.
 * 팀 API 판정 엔진({@code backend/api} {@code engine/ScoreSmoother})과 같은 규칙이다(판정 동등성 시험 {@code judge-cases.json}).
 */
final class ScoreSmoother {
	private final long timeConstantMs;
	private double value = Double.NaN;

	ScoreSmoother(long timeConstantMs) {
		if (timeConstantMs < 0) {
			throw new IllegalArgumentException("score smoothing time constant must not be negative");
		}
		this.timeConstantMs = timeConstantMs;
	}

	/** 이번 구간의 원점수 {@code score}(길이 {@code durationMs})를 섞어 평활 점수를 돌려준다. */
	double apply(double score, long durationMs) {
		if (timeConstantMs == 0 || Double.isNaN(value)) {
			value = score;
		} else {
			value += (1 - Math.exp(-(double)durationMs / timeConstantMs)) * (score - value);
		}
		return value;
	}

	/** 측정 불가·휴식·자리 비움·누락·종료로 연속성이 끊기면 비운다. 다음 유효 구간은 원점수로 시작한다. */
	void reset() {
		value = Double.NaN;
	}

	long timeConstantMs() {
		return timeConstantMs;
	}

	/** (D-37) 스냅샷용: 비어 있으면 null. */
	Double value() {
		return Double.isNaN(value) ? null : value;
	}

	/** (D-37) 스냅샷 복원: null이면 비운다. */
	void restore(Double saved) {
		value = saved == null || !Double.isFinite(saved) ? Double.NaN : saved;
	}
}
