package org.posegood.api.account;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import com.fasterxml.jackson.annotation.JsonCreator;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import tools.jackson.databind.JsonNode;

/**
 * 계정 API의 요청·응답 본문 모음(가입, 로그인, 비밀번호 변경, 탈퇴, 내 정보).
 *
 * 계약 문서: contracts/accounts.md.
 */
public final class AccountContracts {
	private AccountContracts() {
	}

	public record Profile(
		@NotBlank @Size(max = 30) String name,
		@Min(14) @Max(120) Integer age,
		@Size(min = 1, max = 80) String occupation) {
	}

	public record Register(
		@Email @NotBlank @Size(max = 254) String email,
		@NotNull @Size(min = 12, max = 72) String password,
		@NotNull @Valid Profile profile,
		@NotNull @Valid List<Consent> consents) {
	}

	public record Consent(@NotBlank String type, @NotBlank @Size(max = 20) String documentVersion) {
	}

	public record Login(
		@Email @NotBlank @Size(max = 254) String email,
		@NotNull @Size(min = 1, max = 72) String password) {
	}

	public record PasswordChange(
		@NotNull String currentPassword, @NotNull @Size(min = 12, max = 72) String newPassword) {
	}

	/**
	 * {@code userId}는 `user_account_id`를 10진수 문자열로 쓴 값이다. {@code today}는 응답을 만든 때의 서버 기준
	 * 오늘 날짜(KST {@code YYYY-MM-DD})로, 앱의 「오늘」을 정한다(BE-6, FE ADR 0029).
	 */
	public record View(String userId, String email, Profile profile, String today) {
	}

	/**
	 * 가입·로그인 응답: 사용자 정보와 access 토큰(ADR 0031). {@code expiresIn}은 access 토큰의 남은 초다.
	 * refresh 토큰은 본문에 넣지 않고 HttpOnly 쿠키로만 준다.
	 */
	public record SignedIn(
		String userId, String email, Profile profile, String today, String accessToken, String tokenType,
		long expiresIn) {
		static SignedIn of(View view, AuthTokens.Issued issued) {
			return new SignedIn(view.userId(), view.email(), view.profile(), view.today(),
				issued.accessToken(),
				"Bearer", issued.expiresIn());
		}
	}

	/** 소셜 로그인·연결 시작 응답: 브라우저를 보낼 제공자 동의 화면 주소. */
	public record SocialStarted(String authorizeUrl) {
	}

	/** 소셜 가입 대기의 제안값. 이메일은 제공자가 확인한 주소라 바꿀 수 없다. */
	public record SocialSignupDraft(String provider, String email, String suggestedName) {
	}

	/** 기존 계정 연결 대기. */
	public record SocialLinkDraft(String provider, String email, boolean verified) {
	}

	public record SocialLinkPassword(@NotNull @Size(min = 1, max = 72) String password) {
	}

	/** 소셜 가입 완료 요청. 이메일은 받지 않는다(가입 대기의 확인된 주소를 쓴다). */
	public record SocialSignup(@NotNull @Valid Profile profile, @NotNull @Valid List<Consent> consents) {
	}

	/** 내 로그인 수단: 비밀번호 여부와 제공자별 연결 상태. */
	public record SocialStatus(boolean passwordSet, List<SocialProvider> providers) {
	}

	/** {@code available}은 서버에 그 제공자가 설정됐는지, {@code linkedAt}은 KST 연결 시각(없으면 null)이다. */
	public record SocialProvider(String provider, boolean available, boolean linked, String linkedAt) {
	}

	/** 비밀번호 재설정 메일 요청. */
	public record PasswordResetRequest(@NotBlank @Size(max = 254) String email) {
	}

	/** 가입 이메일 인증 코드 확인. 재설정은 {@link PasswordResetProof}를 쓴다(계획 0101). */
	public record MailToken(@NotBlank @Size(max = 128) String token) {
	}

	/**
	 * 비밀번호 재설정 확인: 메일 링크의 {@code token} 하나, 또는 {@code email}과 메일의 6자리 {@code code} 둘 중 한 가지
	 * (계획 0101). 어느 쪽인지는 서비스가 판단하고, 그 밖의 조합은 400이다. {@code code}는 공백·{@code -}가 섞여도
	 * 받도록 16자까지 두고, 정리한 뒤 6자인지 본다.
	 */
	public record PasswordResetProof(
		@Size(max = 128) String token,
		@Email @Size(max = 254) String email,
		@Size(max = 16) String code) {

		@JsonCreator(mode = JsonCreator.Mode.DELEGATING)
		static PasswordResetProof read(JsonNode node) {
			var fields = optionalStrings(node, Set.of("token", "email", "code"));
			return new PasswordResetProof(fields.get("token"), fields.get("email"), fields.get("code"));
		}
	}

	/** 비밀번호 재설정 완료. 확인 방법은 {@link PasswordResetProof}와 같다. {@code new_password}는 꼭 있어야 한다. */
	public record PasswordResetConfirm(
		@Size(max = 128) String token,
		@Email @Size(max = 254) String email,
		@Size(max = 16) String code,
		@NotNull @Size(min = 12, max = 72) String newPassword) {

		@JsonCreator(mode = JsonCreator.Mode.DELEGATING)
		static PasswordResetConfirm read(JsonNode node) {
			var fields = optionalStrings(node, Set.of("token", "email", "code", "new_password"));
			return new PasswordResetConfirm(fields.get("token"), fields.get("email"), fields.get("code"),
				fields.get("new_password"));
		}
	}

	/**
	 * 빠질 수 있는 문자열 칸만 있는 본문 읽기(재설정 확인·완료, 계획 0101). 두 가지 본문 중 하나를 받아야 해서 전역 설정의
	 * creator 속성 누락 검사(application.properties) 대신 여기서 같은 엄격함으로 읽는다: 객체가 아니거나, 모르는 키가 있거나,
	 * 값이 문자열·null이 아니면 거절(400 INVALID_CONTRACT)한다. 빠진 칸은 null이다.
	 */
	private static Map<String, String> optionalStrings(JsonNode node, Set<String> allowed) {
		if (node == null || !node.isObject()) {
			throw new IllegalArgumentException("body must be an object");
		}
		var values = new HashMap<String, String>();
		for (String name : node.propertyNames()) {
			if (!allowed.contains(name)) {
				throw new IllegalArgumentException("unknown field");
			}
			var value = node.get(name);
			if (!value.isNull() && !value.isString()) {
				throw new IllegalArgumentException(name + " must be a string");
			}
			values.put(name, value.isNull() ? null : value.asString());
		}
		return values;
	}

	/** {@code POST /auth/refresh} 응답: 새 access 토큰. 새 refresh 토큰은 쿠키로 바뀐다. */
	public record Refreshed(String userId, String accessToken, String tokenType, long expiresIn, String today) {
	}
}
