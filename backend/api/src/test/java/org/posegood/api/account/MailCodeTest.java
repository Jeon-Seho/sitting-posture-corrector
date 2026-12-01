package org.posegood.api.account;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.charset.StandardCharsets;
import java.util.HashSet;

import org.junit.jupiter.api.Test;
import org.posegood.api.common.Json;

/** 가입 인증·비밀번호 찾기가 같이 쓰는 메일 코드 규칙(합성 값만 사용, 계획 0101). */
class MailCodeTest {
	private static final String CODE = "K7M4QX";

	/** 코드 글자는 헷갈리는 0·O·1·I·L을 뺀 31자이고, 뽑은 코드는 그 글자만 쓰며 31자가 모두 나온다. */
	@Test
	void codesUseOnlyTheUnambiguousAlphabet() {
		String alphabet = MailCode.ALPHABET;
		assertEquals(31, alphabet.length());
		assertEquals(31, alphabet.chars().distinct().count());
		for (char excluded : "0O1IL".toCharArray()) {
			assertEquals(-1, alphabet.indexOf(excluded));
		}
		var seen = new HashSet<Character>();
		for (int i = 0; i < 2000; i++) {
			String code = MailCode.newCode();
			assertEquals(MailCode.LENGTH, code.length());
			for (char c : code.toCharArray()) {
				assertTrue(alphabet.indexOf(c) >= 0, code);
				seen.add(c);
			}
		}
		assertEquals(31, seen.size());
	}

	/** 입력 정리: 대문자, 공백·{@code -} 제거 뒤 31자 글자 6자만 코드로 본다. */
	@Test
	void codeInputIsNormalized() {
		for (var input : new String[] {"K7M4QX", "k7m-4qx", " K7M 4QX ", "k7m\t4qx", "K-7-M-4-Q-X"}) {
			assertEquals(CODE, MailCode.normalize(input), input);
		}
		for (var input : new String[] {"", "K7M4Q", "K7M4QX2", "K7M4QO", "K7M4Q0", "K7M4QI", "K7M4Q1", "K7M4QL",
			"K7M_4QX", "------"}) {
			assertEquals(null, MailCode.normalize(input), input);
		}
	}

	/** 메일에는 가운데 {@code -}를 넣어 보이고, 그 표시를 다시 넣어도 같은 코드로 정리된다. */
	@Test
	void displaySplitsTheCodeInTheMiddle() {
		assertEquals("K7M-4QX", MailCode.display(CODE));
		assertEquals(CODE, MailCode.normalize(MailCode.display(CODE)));
	}

	/**
	 * 해시는 {@code SHA-256(key + ":" + code)} — 옮기기 전 두 서비스의 식과 같아 배포 전에 보낸 코드도 맞는다.
	 * 같은 코드라도 키(행)가 다르면 해시가 다르다.
	 */
	@Test
	void hashMixesTheKeyWithTheCode() {
		String key = "a".repeat(64);
		assertEquals(Json.sha256((key + ":" + CODE).getBytes(StandardCharsets.UTF_8)), MailCode.hash(key, CODE));
		assertTrue(MailCode.hash(key, CODE).matches("[0-9a-f]{64}"));
		assertNotEquals(MailCode.hash(key, CODE), MailCode.hash("b".repeat(64), CODE));
	}
}
