package org.posegood.api.account;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Locale;

import org.posegood.api.common.ApiError;
import org.posegood.api.common.KstTime;
import org.posegood.api.policy.PolicyValues;
import org.posegood.api.policy.ThresholdPolicyService;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 계정 규칙 처리: 가입, 비밀번호 재설정 반영, 탈퇴 접수.
 *
 * 탈퇴는 접수만 한다. 30일 유예 뒤 최종 삭제는 Spark J3(cron 매일 04:00)가 맡는다(아키텍처 v5.2).
 * 근거: contracts/accounts.md, database/README.md 9장.
 */
@Service
public class AccountService {
	private final AccountRepository accounts;
	private final ThresholdPolicyService policies;
	private final ConsentRepository consents;
	private final PasswordEncoder passwords;
	private final UserLocks locks;
	private final TransactionTemplate tx;
	private final ApplicationEventPublisher events;

	public AccountService(
		AccountRepository accounts,
		ThresholdPolicyService policies,
		ConsentRepository consents,
		PasswordEncoder passwords,
		UserLocks locks,
		TransactionTemplate tx,
		ApplicationEventPublisher events) {
		this.accounts = accounts;
		this.policies = policies;
		this.consents = consents;
		this.passwords = passwords;
		this.locks = locks;
		this.tx = tx;
		this.events = events;
	}

	/** 이메일 정규화(앞뒤 공백 제거, 소문자). */
	public static String normalize(String email) {
		return email.strip().toLowerCase(Locale.ROOT);
	}

	/**
	 * 정상(ACTIVE) 계정만 통과. 없거나 탈퇴 중이면 401.
	 */
	public Account requireActive(long id) {
		var account = accounts.find(id);
		if (account == null || !account.active()) {
			throw new ApiError(401, "UNAUTHENTICATED", "authentication required");
		}
		return account;
	}

	/** 가입: 비밀번호 규칙·동의 확인 후 기본 판정 정책으로 계정을 만든다. */
	public Account register(AccountContracts.Register body) {
		requireNewPassword(body.password());
		ConsentRepository.validate(body.consents(), body.profile());
		long id = tx.execute(
			status -> {
				long owner = accounts.insert(
					normalize(body.email()),
					passwords.encode(body.password()),
					body.profile(),
					policies.defaultId());
				consents.insert(owner, body.consents());
				return owner;
			});
		return requireActive(id);
	}

	/**
	 * 소셜 가입: 비밀번호 없이(local_credential 행 없음) 계정을 만들고 같은 트랜잭션에서 소셜 연결을 저장한다.
	 * 이메일은 제공자가 확인한 주소다. 동의·프로필 규칙은 일반 가입과 같다.
	 * 이 계정에는 비밀번호 변경·재설정을 제공하지 않는다(비밀번호를 붙이는 길은 이메일 가입, 계획 0096 BE 2단계).
	 */
	public Account registerSocial(
		String email, AccountContracts.Profile profile, List<AccountContracts.Consent> consentList,
		String provider, String subject, SocialIdentityRepository identities) {
		ConsentRepository.validate(consentList, profile);
		long id = tx.execute(
			status -> {
				long owner = accounts.insert(normalize(email), null, profile, policies.defaultId());
				consents.insert(owner, consentList);
				identities.insert(owner, provider, subject);
				return owner;
			});
		return requireActive(id);
	}

	/** 선택 정보(나이·직업) 동의가 지금 유효한가. 설정 화면이 쓴다. */
	public boolean optionalProfileConsent(long owner) {
		return consents.optional(owner);
	}

	/**
	 * 설정 저장: 프로필, 판정 기준, 자세 알림, 알림 소리 크기.
	 *
	 * 사용자 잠금 안의 한 트랜잭션에서 정상 계정 확인 → 프로필·선택 동의 검사 → 같은 값의 정책 행 찾기/추가 → 계정 행
	 * 변경 순서로 한다(계획 0108 전 {@code WorkspaceService}와 같은 순서). {@code volume}이 {@code null}이면 소리 크기는
	 * 그대로 둔다(계획 0110).
	 */
	public void updateSettings(
		long owner, AccountContracts.Profile profile, PolicyValues rules, boolean alerts, Integer volume) {
		locks.run(
			owner,
			() -> tx.executeWithoutResult(status -> {
				requireActive(owner);
				ConsentRepository.validateProfile(profile, consents.optional(owner));
				accounts.updateSettings(owner, profile, policies.resolve(rules), alerts, volume);
			}));
	}

	/**
	 * 비밀번호 재설정 반영:새 해시를 저장하고 모든 로그인을 끊는다. 호출한 쪽의 트랜잭션 안에서 실행한다.
	 * 실시간 연결 닫기({@link LoginsRemoved})는 트랜잭션이 끝난 뒤 호출한 쪽이 알린다.
	 */
	void applyResetPassword(long id, String newPassword) {
		requireNewPassword(newPassword);
		var account = requireActive(id);
		if (account.hasPassword() && passwords.matches(newPassword, account.hash())) {
			throw new ApiError(400, "PASSWORD_REUSED", "choose a different password");
		}
		accounts.changePassword(id, passwords.encode(newPassword));
		accounts.removeLogins(id);
	}

	/**
	 * 탈퇴 접수: 계정을 CLOSED로 바꾸고 모든 로그인을 끊는다. 되돌릴 수 없다(철회 없음).
	 *
	 * 유예 기간(30일)에는 식별 정보와 기록을 그대로 둔다. 유예가 끝나면 Spark J3가 지운다.
	 * 비밀번호는 확인하지 않는다(BE-25): 비밀번호 없는 소셜 가입 계정도 탈퇴할 수 있어야 한다.
	 */
	public void withdraw(long id) {
		locks.run(
			id,
			() -> {
				requireActive(id);
				tx.executeWithoutResult(
					status -> {
						accounts.close(id, KstTime.now());
						accounts.removeLogins(id);
					});
			});
		events.publishEvent(new LoginsRemoved(id));
		events.publishEvent(new AccountClosed(id));
	}

	/** 현재 비밀번호 확인(틀리면 400). 비밀번호 없는 계정({@code hash == null})은 어떤 값이든 틀림. */
	public void requireCurrent(String password, String hash) {
		if (hash == null || password.getBytes(StandardCharsets.UTF_8).length > 72
			|| !passwords.matches(password, hash)) {
			throw new ApiError(400, "INVALID_PASSWORD", "current password is incorrect");
		}
	}

	/** 새 비밀번호 규칙: 12자 이상, UTF-8 72바이트 이하. */
	static void requireNewPassword(String password) {
		if (password.length() < 12 || password.getBytes(StandardCharsets.UTF_8).length > 72) {
			throw new ApiError(
				400,
				"INVALID_PASSWORD",
				"password must have 12 or more characters and at most 72 UTF-8 bytes");
		}
	}

	/**
	 * 탈퇴 접수 알림: 진행 중 세션을 메모리에서 정리한다.
	 */
	public record AccountClosed(long userId) {
	}

	/**
	 * 로그인 삭제 알림: 열린 실시간(WebSocket) 연결을 닫는다.
	 *
	 * 그 로그인으로 열린 연결은 로그인 행이 지워진 뒤에도 남아 있으므로 따로 닫아야 한다.
	 */
	public record LoginsRemoved(long userId) {
	}
}
