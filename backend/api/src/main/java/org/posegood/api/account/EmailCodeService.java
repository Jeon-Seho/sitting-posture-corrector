package org.posegood.api.account;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Locale;
import java.util.regex.Pattern;

import org.posegood.api.common.Json;
import org.springframework.stereotype.Service;

/** Issues and verifies email ownership codes for signup and password reset. */
@Service
public class EmailCodeService {
	static final Duration LIFETIME = Duration.ofMinutes(5);
	static final int LENGTH = 6;
	static final String ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
	private static final Pattern CODE = Pattern.compile("[" + ALPHABET + "]{" + LENGTH + "}");
	private static final Pattern OLD_SIGNUP_CODE = Pattern.compile("[0-9]{" + LENGTH + "}");
	private final SecureRandom random = new SecureRandom();

	record Issued(String code, String hash, Instant expiresAt) {
	}

	Issued issue(String requestKey, Instant now) {
		var code = new StringBuilder(LENGTH);
		for (int i = 0; i < LENGTH; i++) {
			code.append(ALPHABET.charAt(random.nextInt(ALPHABET.length())));
		}
		String value = code.toString();
		return new Issued(value, hash(requestKey, value), now.plus(LIFETIME));
	}

	String normalize(String input, boolean acceptLegacySignupCode) {
		if (input == null) {
			return null;
		}
		String code = input.toUpperCase(Locale.ROOT).replaceAll("[\\s-]", "");
		return CODE.matcher(code).matches() || (acceptLegacySignupCode && OLD_SIGNUP_CODE.matcher(code).matches())
			? code : null;
	}

	static String display(String code) {
		return code.substring(0, LENGTH / 2) + "-" + code.substring(LENGTH / 2);
	}

	static String hash(String value) {
		return Json.sha256(value.getBytes(StandardCharsets.UTF_8));
	}

	static String hash(String requestKey, String code) {
		return hash(requestKey + ":" + code);
	}

	boolean matches(String expected, String requestKey, String code) {
		return MessageDigest.isEqual(expected.getBytes(StandardCharsets.US_ASCII),
			hash(requestKey, code).getBytes(StandardCharsets.US_ASCII));
	}
}
