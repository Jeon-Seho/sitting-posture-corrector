package org.posegood.api.account;

import org.posegood.api.common.KstTime;

/**
 * 조회한 계정 한 행. 다른 패키지는 {@link AccountService}가 주는 이 값만 쓴다(저장소는 쓰지 않음, 계획 0108).
 *
 * {@code hash}는 비밀번호 없는 계정(소셜 전용)이면 {@code null}이다.
 */
public record Account(
	long id,
	String email,
	String hash,
	AccountContracts.Profile profile,
	boolean active,
	long policyId,
	boolean alertsEnabled) {
	/** 비밀번호로 로그인할 수 있는 계정인가(local_credential 행이 있는가). */
	public boolean hasPassword() {
		return hash != null;
	}

	public AccountContracts.View view() {
		return new AccountContracts.View(Long.toString(id), email, profile, KstTime.today().toString());
	}
}
