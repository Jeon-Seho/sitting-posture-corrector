package org.posegood.api.policy;

import org.posegood.api.common.ApiError;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/**
 * 판정 정책 공개 인터페이스. 다른 패키지는 정책 저장소·테이블 대신 이것을 쓴다(아키텍처 v5 원칙, 계획 0108).
 *
 * 정책 행은 한 번 쓰면 고치지 않으므로, 같은 ID는 언제 읽어도 같은 값이다.
 */
@Service
public class ThresholdPolicyService {
	private final ThresholdPolicyRepository policies;
	private final PolicyValues defaults;

	ThresholdPolicyService(
		ThresholdPolicyRepository policies,
		@Value("${posegood.default-policy.threshold:0.7}")
		double threshold,
		@Value("${posegood.default-policy.hold-seconds:3}")
		double hold,
		@Value("${posegood.default-policy.recover-seconds:3}")
		double recover,
		@Value("${posegood.default-policy.realert-seconds:60}")
		double realert) {
		this.policies = policies;
		try {
			this.defaults = PolicyValues.ofSeconds(hold, recover, realert, threshold);
		} catch (ApiError | IllegalArgumentException invalid) {
			// 잘못된 기본값으로 시작하면 첫 가입 때에야 DB 오류가 나거나 판정이 망가진다. 시작부터 막는다.
			throw new IllegalStateException(
				"posegood.default-policy.* is invalid: threshold 0<x<=1, hold·recover 0.5s steps above 0,"
					+ " realert whole seconds 1..86400",
				invalid);
		}
	}

	/** 가입 때 연결하는 기본값 조합. 시드가 없으면 같은 값으로 생성한다. */
	public long defaultId() {
		return policies.resolve(defaults);
	}

	/** 정책 행 읽기. */
	public PolicyValues read(long id) {
		return policies.read(id);
	}

	/** 같은 값의 정책 행을 찾고, 없으면 추가해 그 ID를 준다(동시 추가도 같은 행). */
	public long resolve(PolicyValues values) {
		return policies.resolve(values);
	}
}
