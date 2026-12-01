package org.posegood.api.account;

import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Locale;

import org.posegood.api.common.Json;

/**
 * 계정 메일 6자리 코드 규칙. 가입 인증({@link EmailVerificationService})과 비밀번호 찾기({@link PasswordResetService})가
 * 같이 쓴다(계획 0101, 2026-12-01). 어느 한쪽만 고쳐 두 흐름이 다시 갈라지지 않도록 규칙은 여기에만 둔다.
 * 누구의 코드인지(쿠키 요청 번호 / 이메일 계정)와 맞힌 뒤 할 일(가입 증명 / 비밀번호 변경)은 각 서비스가 정한다.
 */
final class MailCode {
	/** 코드 글자: 헷갈리는 0·O·1·I·L을 뺀 대문자+숫자 31자. FE·메일과 같은 약속이다. */
	static final String ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
	/** 저장·비교하는 코드 길이. 메일에는 가운데에 {@code -}를 넣어 보인다({@link #display}). */
	static final int LENGTH = 6;
	/** 코드 하나에 틀릴 수 있는 횟수. 이 횟수째로 틀리면 그 코드는 무효다. 맞은 확인은 세지 않는다. */
	static final int MAX_MISSES = 5;

	private static final SecureRandom RANDOM = new SecureRandom();

	private MailCode() {
	}

	/** 31자 글자에서 6자를 고르게 뽑는다({@code nextInt(31)}이라 모듈로 편향이 없다). */
	static String newCode() {
		var code = new StringBuilder(LENGTH);
		for (int i = 0; i < LENGTH; i++) {
			code.append(ALPHABET.charAt(RANDOM.nextInt(ALPHABET.length())));
		}
		return code.toString();
	}

	/** 입력 정리: 대문자로 바꾸고 공백·{@code -}를 모두 뺀다. 31자 글자 6자가 아니면 null(FE도 같은 정리를 해서 보낸다). */
	static String normalize(String raw) {
		String normalized = raw.toUpperCase(Locale.ROOT).replaceAll("[\\s-]", "");
		if (normalized.length() != LENGTH) {
			return null;
		}
		for (int i = 0; i < normalized.length(); i++) {
			if (ALPHABET.indexOf(normalized.charAt(i)) < 0) {
				return null;
			}
		}
		return normalized;
	}

	/** 메일 표시: 가운데 {@code -}로 나눈다(예: {@code K7M-4QX}). 입력할 때는 빼도 된다. */
	static String display(String code) {
		return code.substring(0, 3) + "-" + code.substring(3);
	}

	/**
	 * DB에 두는 코드 해시 {@code SHA-256(key + ":" + code)}(16진수 소문자 64자). 코드는 경우의 수가 적어 행마다 다른 키를
	 * 섞는다 — 찾기는 행의 {@code token_hash}, 가입은 요청 번호 원문. 식은 옮기기 전과 같아 이미 보낸 코드도 그대로 맞는다.
	 */
	static String hash(String key, String code) {
		return Json.sha256((key + ":" + code).getBytes(StandardCharsets.UTF_8));
	}
}
