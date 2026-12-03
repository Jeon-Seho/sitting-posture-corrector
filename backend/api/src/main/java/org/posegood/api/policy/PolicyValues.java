package org.posegood.api.policy;

import java.math.BigDecimal;
import java.math.RoundingMode;

import org.posegood.api.common.ApiError;
import org.posegood.api.contract.Policy;

/**
 * 정책 값 네 개: 임계값, 붕괴 확정, 회복, 재알림.
 *
 * DB에 그대로 담을 수 없는 값은 반올림하지 않고 거부한다. 범위(확정·회복·재알림 0 초과, 재알림 24시간 이하,
 * 임계값 0 초과 1 이하)를 벗어난 값도 거부한다 — DB CHECK는 임계값 0을 받아 주지만 그러면 모든 구간이 이탈 후보다.
 */
public record PolicyValues(
	BigDecimal threshold,
	BigDecimal holdSeconds,
	BigDecimal recoverSeconds,
	int realertSeconds) {

	/** 재알림 상한: 계약의 시각 상한(24시간)과 같다. */
	static final long MAX_REMINDER_MS = 86_400_000;

	public static PolicyValues of(Policy policy) {
		if (policy.holdMs() <= 0
			|| policy.recoveryMs() <= 0
			|| policy.reminderMs() <= 0
			|| policy.reminderMs() > MAX_REMINDER_MS
			|| !(policy.threshold() > 0 && policy.threshold() <= 1)) {
			throw ApiError.badRequest("policy is out of range");
		}
		if (policy.holdMs() % 500 != 0
			|| policy.recoveryMs() % 500 != 0
			|| policy.reminderMs() % 1000 != 0
			|| policy.holdMs() > 999_500
			|| policy.recoveryMs() > 999_500) {
			throw ApiError.badRequest("policy is not representable in threshold_policy");
		}
		var threshold = BigDecimal.valueOf(policy.threshold());
		if (threshold.stripTrailingZeros().scale() > 3) {
			throw ApiError.badRequest("policy is not representable in threshold_policy");
		}
		return new PolicyValues(
			threshold.setScale(3, RoundingMode.UNNECESSARY),
			BigDecimal.valueOf(policy.holdMs(), 3).setScale(1, RoundingMode.UNNECESSARY),
			BigDecimal.valueOf(policy.recoveryMs(), 3).setScale(1, RoundingMode.UNNECESSARY),
			Math.toIntExact(policy.reminderMs() / 1000));
	}

	/** 설정 화면 값(초 단위)으로 만든다. 같은 검사 규칙을 쓴다. */
	public static PolicyValues ofSeconds(double hold, double recover, double realert, double threshold) {
		if (hold * 2 != Math.rint(hold * 2)
			|| recover * 2 != Math.rint(recover * 2)
			|| realert != Math.rint(realert)
			|| realert < 1) {
			throw ApiError.badRequest("invalid storage contract");
		}
		return of(
			new Policy(
				Math.round(hold * 1000),
				Math.round(recover * 1000),
				Math.round(realert * 1000),
				threshold));
	}

	public Policy policy() {
		return new Policy(
			holdSeconds.movePointRight(3).longValueExact(),
			recoverSeconds.movePointRight(3).longValueExact(),
			realertSeconds * 1000L,
			threshold.doubleValue());
	}
}
