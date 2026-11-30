package org.posegood.api.account;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.concurrent.AbstractExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.posegood.api.common.ApiError;
import org.posegood.api.common.Json;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.transaction.TransactionStatus;
import org.springframework.transaction.support.TransactionTemplate;

/** 비밀번호 재설정 규칙(합성 값만 사용, 계획 0101 — 이메일 + 6자리 코드만). 실제 표는 MySQL 통합 시험 대상이다. */
class PasswordResetServiceTest {
	private static final Instant NOW = Instant.parse("2026-11-11T03:00:00Z");
	private static final Duration LIFETIME = Duration.ofMinutes(5);
	private static final AccountContracts.Profile PROFILE = new AccountContracts.Profile("시험", null, null);
	private static final String CODE = "K7M4QX";

	private PasswordResetRepository resets;
	private AccountRepository accounts;
	private AccountService accountService;
	private PasswordResetMailer mailer;
	private ApplicationEventPublisher events;
	private PasswordResetService service;

	/** 받은 일을 바로 실행한다(응답 뒤 처리를 시험에서 기다리지 않게). */
	private static final class Inline extends AbstractExecutorService {
		@Override
		public void execute(Runnable command) {
			command.run();
		}

		@Override
		public void shutdown() {
		}

		@Override
		public java.util.List<Runnable> shutdownNow() {
			return java.util.List.of();
		}

		@Override
		public boolean isShutdown() {
			return false;
		}

		@Override
		public boolean isTerminated() {
			return false;
		}

		@Override
		public boolean awaitTermination(long timeout, TimeUnit unit) {
			return true;
		}
	}

	@BeforeEach
	@SuppressWarnings("unchecked")
	void setUp() {
		resets = mock(PasswordResetRepository.class);
		accounts = mock(AccountRepository.class);
		accountService = mock(AccountService.class);
		mailer = mock(PasswordResetMailer.class);
		events = mock(ApplicationEventPublisher.class);
		var tx = mock(TransactionTemplate.class);
		org.mockito.Mockito.doAnswer(call -> {
			((Consumer<TransactionStatus>)call.getArgument(0)).accept(null);
			return null;
		}).when(tx).executeWithoutResult(any());
		service = new PasswordResetService(
			new PasswordResetService.Settings(true, Duration.ofSeconds(60)),
			resets, new EmailCodeService(), accounts, accountService, new RequestLimiter(Clock.fixed(NOW, ZoneOffset.UTC)), mailer,
			new UserLocks(), tx, events, Clock.fixed(NOW, ZoneOffset.UTC), new Inline());
	}

	private static AccountRepository.Account account(long id, boolean active) {
		return new AccountRepository.Account(id, "user@example.test", "$2a$hash", PROFILE, active, 1, true);
	}

	/** 메일에는 코드만 간다(11/30): 링크·토큰 원문은 어디에도 넘기지 않고, DB에는 해시만, 수명 5분. */
	@Test
	void knownEmailGetsACodeOnlyMailAndNoPassword() {
		when(accounts.findEmail("user@example.test")).thenReturn(account(4, true));
		service.request("  User@Example.test ", "203.0.113.1");
		var hash = ArgumentCaptor.forClass(String.class);
		var codeHash = ArgumentCaptor.forClass(String.class);
		verify(resets).consumeAll(4L, NOW);
		verify(resets).insert(eq(4L), hash.capture(), codeHash.capture(), eq(NOW), eq(NOW.plus(LIFETIME)));
		var code = ArgumentCaptor.forClass(String.class);
		verify(mailer).sendReset(eq("user@example.test"), code.capture(), eq(5L));
		// token_hash는 행 키(무작위 값의 SHA-256)로만 남는다.
		assertTrue(hash.getValue().matches("[0-9a-f]{64}"), hash.getValue());
		// 코드: 31자 글자 6자, DB에는 SHA-256(token_hash + ":" + 코드)만(16진수 소문자 64자).
		assertTrue(code.getValue().matches("[" + EmailCodeService.ALPHABET + "]{6}"), code.getValue());
		assertEquals(EmailCodeService.hash(hash.getValue(), code.getValue()), codeHash.getValue());
		assertEquals(Json.sha256((hash.getValue() + ":" + code.getValue()).getBytes(StandardCharsets.UTF_8)),
			codeHash.getValue());
		assertTrue(codeHash.getValue().matches("[0-9a-f]{64}"));
	}

	/** 코드 글자는 헷갈리는 0·O·1·I·L을 뺀 31자이고, 뽑은 코드는 그 글자만 쓰며 31자가 모두 나온다. */
	@Test
	void codesUseOnlyTheUnambiguousAlphabet() {
		String alphabet = EmailCodeService.ALPHABET;
		assertEquals(31, alphabet.length());
		assertEquals(31, alphabet.chars().distinct().count());
		for (char excluded : "0O1IL".toCharArray()) {
			assertEquals(-1, alphabet.indexOf(excluded));
		}
		var seen = new java.util.HashSet<Character>();
		var codes = new EmailCodeService();
		for (int i = 0; i < 2000; i++) {
			String code = codes.issue("test-key", NOW).code();
			assertEquals(EmailCodeService.LENGTH, code.length());
			for (char c : code.toCharArray()) {
				assertTrue(alphabet.indexOf(c) >= 0, code);
				seen.add(c);
			}
		}
		assertEquals(31, seen.size());
	}

	/** 같은 코드라도 행(token_hash)이 다르면 해시가 다르다. */
	@Test
	void sameCodeHashesDifferentlyPerRow() {
		assertFalse(EmailCodeService.hash("a".repeat(64), CODE)
			.equals(EmailCodeService.hash("b".repeat(64), CODE)));
	}

	/** 없는·닫힌·소셜 전용·재발송 간격 안 계정은 모두 같은 202이고 아무것도 보내지 않는다(간격 안도 429가 아니다). */
	@Test
	void unknownClosedSocialAndRecentRequestsLookTheSameAndSendNothing() {
		when(accounts.findEmail("closed@example.test")).thenReturn(account(5, false));
		when(accounts.findEmail("recent@example.test")).thenReturn(account(6, true));
		when(accounts.findEmail("social@example.test"))
			.thenReturn(new AccountRepository.Account(7, "social@example.test", null, PROFILE, true, 1, true));
		when(resets.lastIssued(6L)).thenReturn(NOW.minusSeconds(10));
		service.request("nobody@example.test", "203.0.113.2");
		service.request("closed@example.test", "203.0.113.3");
		service.request("recent@example.test", "203.0.113.4");
		service.request("social@example.test", "203.0.113.5");
		verify(resets, never()).insert(anyLong(), anyString(), anyString(), any(), any());
		verify(mailer, never()).sendReset(anyString(), anyString(), anyLong());
	}

	/** 출처 한도를 넘으면 429와 남은 초. 모든 요청이 같은 시각이면 창 전체(15분)를 기다린다. */
	@Test
	void oneClientIsLimitedWithTheSecondsLeft() {
		for (int i = 0; i < RequestLimiter.LIMIT; i++) {
			service.request("nobody@example.test", "203.0.113.9");
		}
		var error = assertThrows(ApiError.class, () -> service.request("nobody@example.test", "203.0.113.9"));
		assertEquals(429, error.status());
		assertEquals("RATE_LIMITED", error.code());
		assertEquals(RequestLimiter.WINDOW.toSeconds(), error.retryAfterSeconds());
	}

	@Test
	void mailFailureDoesNotChangeTheAnswer() {
		when(accounts.findEmail("user@example.test")).thenReturn(account(4, true));
		org.mockito.Mockito.doThrow(new org.springframework.mail.MailSendException("down"))
			.when(mailer).sendReset(anyString(), anyString(), anyLong());
		service.request("user@example.test", "203.0.113.1");
	}

	/** 행 키 원문 {@code key}와 코드 {@code code}(null이면 V2.8 API가 만든 옛 링크 행)로 만든 살아 있는 행. */
	private static PasswordResetRepository.Live live(long id, long owner, String key, String code) {
		String tokenHash = EmailCodeService.hash(key);
		return new PasswordResetRepository.Live(id, owner, tokenHash,
			code == null ? null : EmailCodeService.hash(tokenHash, code));
	}

	private static AccountContracts.PasswordResetProof byCode(String email, String code) {
		return new AccountContracts.PasswordResetProof(email, code);
	}

	private static AccountContracts.PasswordResetConfirm done(String email, String code) {
		return new AccountContracts.PasswordResetConfirm(email, code, "a-new-password-123");
	}

	private void assertInvalid(org.junit.jupiter.api.function.Executable call) {
		var error = assertThrows(ApiError.class, call);
		assertEquals(410, error.status());
		assertEquals("RESET_TOKEN_INVALID", error.code());
	}

	/** 본문(계획 0101): email과 code가 모두 있어야 한다. 빠졌거나 공백뿐이면 400 INVALID_CONTRACT이고 표를 읽지 않는다. */
	@Test
	void proofNeedsBothEmailAndCode() {
		String[][] wrong = {{null, null}, {"", " "}, {null, CODE}, {" ", CODE}, {"user@example.test", null},
			{"user@example.test", "  "}};
		for (var body : wrong) {
			var validate = assertThrows(ApiError.class, () -> service.validate(byCode(body[0], body[1])));
			assertEquals(400, validate.status());
			assertEquals("INVALID_CONTRACT", validate.code());
			var confirm = assertThrows(ApiError.class, () -> service.confirm(done(body[0], body[1])));
			assertEquals(400, confirm.status());
			assertEquals("INVALID_CONTRACT", confirm.code());
		}
		verify(accounts, never()).findEmail(anyString());
		verify(resets, never()).findLive(anyLong(), any());
		verify(resets, never()).miss(anyLong(), any(), anyInt());
	}

	/** 입력 정리(계획 0101): 대문자, 공백·{@code -} 제거 뒤 31자 글자 6자만 코드로 본다. */
	@Test
	void codeInputIsNormalized() {
		for (var input : new String[] {"K7M4QX", "k7m-4qx", " K7M 4QX ", "k7m\t4qx", "K-7-M-4-Q-X"}) {
			assertEquals(CODE, new EmailCodeService().normalize(input, false), input);
		}
		for (var input : new String[] {"", "K7M4Q", "K7M4QX2", "K7M4QO", "K7M4Q0", "K7M4QI", "K7M4Q1", "K7M4QL",
			"K7M_4QX", "------"}) {
			assertEquals(null, new EmailCodeService().normalize(input, false), input);
		}
	}

	/** 형식이 틀린 코드는 410이고 계정을 찾지도, 틀린 횟수로 세지도 않는다. */
	@Test
	void malformedCodeIsInvalidWithoutCounting() {
		for (var input : new String[] {"K7M4Q", "K7M4QO", "123456789"}) {
			assertInvalid(() -> service.validate(byCode("user@example.test", input)));
		}
		verify(accounts, never()).findEmail(anyString());
		verify(resets, never()).miss(anyLong(), any(), anyInt());
	}

	/** 없는·닫힌·비밀번호 없는 계정은 410이고 어떤 행도 세지 않는다(가입 여부를 드러내지 않음). */
	@Test
	void unknownClosedOrPasswordlessAccountIsInvalidWithoutCounting() {
		when(accounts.findEmail("closed@example.test")).thenReturn(account(5, false));
		when(accounts.findEmail("social@example.test"))
			.thenReturn(new AccountRepository.Account(7, "social@example.test", null, PROFILE, true, 1, true));
		for (var email : new String[] {"nobody@example.test", "closed@example.test", "social@example.test"}) {
			assertInvalid(() -> service.validate(byCode(email, CODE)));
			assertInvalid(() -> service.confirm(done(email, CODE)));
		}
		verify(resets, never()).findLive(anyLong(), any());
		verify(resets, never()).miss(anyLong(), any(), anyInt());
		verify(accountService, never()).applyResetPassword(anyLong(), anyString());
	}

	/** 살아 있는 행이 없거나(만료·사용됨 포함) V2.8 API가 만든 옛 링크 행이면 410이고 세지 않는다. */
	@Test
	void missingOrLinkOnlyRowIsInvalidWithoutCounting() {
		when(accounts.findEmail("user@example.test")).thenReturn(account(4, true));
		assertInvalid(() -> service.validate(byCode("user@example.test", CODE)));
		when(resets.findLive(4L, NOW)).thenReturn(live(11, 4, "tok", null));
		assertInvalid(() -> service.validate(byCode("user@example.test", CODE)));
		verify(resets, never()).miss(anyLong(), any(), anyInt());
	}

	/** 틀린 코드만 센다: 410과 함께 miss를 한 번 부른다. 다른 행의 코드도 틀린 코드다. */
	@Test
	void wrongCodeIsCountedOnce() {
		when(accounts.findEmail("user@example.test")).thenReturn(account(4, true));
		when(resets.findLive(4L, NOW)).thenReturn(live(11, 4, "tok", CODE));
		when(resets.miss(11L, NOW, 5)).thenReturn(1);
		assertInvalid(() -> service.validate(byCode("user@example.test", "AAAAAA")));
		verify(resets).miss(11L, NOW, 5);
		verify(resets, never()).consume(anyLong(), any());
		verify(accountService, never()).applyResetPassword(anyLong(), anyString());
	}

	/** 이미 5번 틀렸거나 방금 소비·만료돼 miss가 0행이어도 같은 410이다. */
	@Test
	void wrongCodeOnASpentRowIsTheSameInvalid() {
		when(accounts.findEmail("user@example.test")).thenReturn(account(4, true));
		when(resets.findLive(4L, NOW)).thenReturn(live(11, 4, "tok", CODE));
		when(resets.miss(11L, NOW, 5)).thenReturn(0);
		assertInvalid(() -> service.validate(byCode("user@example.test", "AAAAAA")));
	}

	/** 맞는 코드 validate: 이메일·코드를 정리해 확인하고, 세지도 소비하지도 않는다. */
	@Test
	void rightCodeValidatesWithoutCountingOrConsuming() {
		when(accounts.findEmail("user@example.test")).thenReturn(account(4, true));
		when(resets.findLive(4L, NOW)).thenReturn(live(11, 4, "tok", CODE));
		service.validate(byCode(" User@Example.test ", "k7m-4qx"));
		service.validate(byCode("user@example.test", CODE));
		verify(resets, never()).miss(anyLong(), any(), anyInt());
		verify(resets, never()).consume(anyLong(), any());
	}

	/** 맞는 코드 confirm: 세지 않고 한 번 소비 → 새 비밀번호 → 남은 행 무효 → 로그인 끊기. */
	@Test
	void rightCodeConfirmsConsumesOnceAndEndsEveryLogin() {
		when(accounts.findEmail("user@example.test")).thenReturn(account(4, true));
		when(accounts.find(4L)).thenReturn(account(4, true));
		when(resets.findLive(4L, NOW)).thenReturn(live(11, 4, "tok", CODE));
		when(resets.consume(11L, NOW)).thenReturn(1);
		service.confirm(done("user@example.test", "K7M 4QX"));
		verify(resets).consume(11L, NOW);
		verify(accountService).applyResetPassword(4L, "a-new-password-123");
		verify(resets).consumeAll(4L, NOW);
		verify(events).publishEvent(new AccountService.LoginsRemoved(4L));
		verify(resets, never()).miss(anyLong(), any(), anyInt());
	}

	/** 동시 완료에서 진 쪽(소비 0행)은 410이고 비밀번호를 바꾸지 않는다. */
	@Test
	void raceLoserIsInvalid() {
		when(accounts.findEmail("user@example.test")).thenReturn(account(4, true));
		when(accounts.find(4L)).thenReturn(account(4, true));
		when(resets.findLive(4L, NOW)).thenReturn(live(11, 4, "tok", CODE));
		when(resets.consume(11L, NOW)).thenReturn(0);
		assertInvalid(() -> service.confirm(done("user@example.test", CODE)));
		verify(accountService, never()).applyResetPassword(anyLong(), anyString());
		verify(events, never()).publishEvent(any());
	}

	/**
	 * 저장소가 SQL대로 센다고 할 때(5번째 틀림에서 소비): 4번 틀린 뒤 맞힌 사람은 확인·저장까지 된다(11/30 전에는 저장에서 410).
	 * 5번 틀리면 맞는 코드도 410이다.
	 */
	@Test
	void onlyMissesCountTowardTheFiveLimit() {
		var misses = new AtomicInteger();
		when(accounts.findEmail("user@example.test")).thenReturn(account(4, true));
		when(accounts.find(4L)).thenReturn(account(4, true));
		when(resets.findLive(4L, NOW)).thenAnswer(call -> misses.get() >= 5 ? null : live(11, 4, "tok", CODE));
		when(resets.miss(11L, NOW, 5)).thenAnswer(call -> {
			if (misses.get() >= 5) {
				return 0;
			}
			misses.incrementAndGet();
			return 1;
		});
		when(resets.consume(11L, NOW)).thenReturn(1);
		for (int i = 0; i < 4; i++) {
			assertInvalid(() -> service.validate(byCode("user@example.test", "AAAAAA")));
		}
		service.validate(byCode("user@example.test", CODE));
		service.confirm(done("user@example.test", CODE));
		assertEquals(4, misses.get());
		verify(accountService).applyResetPassword(4L, "a-new-password-123");

		assertInvalid(() -> service.validate(byCode("user@example.test", "AAAAAA")));
		assertEquals(5, misses.get());
		assertInvalid(() -> service.validate(byCode("user@example.test", CODE)));
		assertInvalid(() -> service.confirm(done("user@example.test", CODE)));
	}

	/** 새 비밀번호 규칙을 먼저 본다: 400이고 코드를 확인하지도 세지도 않는다. */
	@Test
	void badNewPasswordFailsBeforeCheckingTheCode() {
		var error = assertThrows(ApiError.class, () -> service.confirm(
			new AccountContracts.PasswordResetConfirm("user@example.test", CODE, "short")));
		assertEquals("INVALID_PASSWORD", error.code());
		verify(accounts, never()).findEmail(anyString());
		verify(resets, never()).miss(anyLong(), any(), anyInt());
	}

	/** 기능이 꺼져 있으면 본문을 보기 전에 404다. */
	@Test
	void disabledResetAnswers404BeforeCheckingTheBody() {
		var disabled = new PasswordResetService(
			new PasswordResetService.Settings(false, Duration.ofSeconds(60)),
			resets, new EmailCodeService(), accounts, accountService, new RequestLimiter(Clock.fixed(NOW, ZoneOffset.UTC)), mailer,
			new UserLocks(), mock(TransactionTemplate.class), events, Clock.fixed(NOW, ZoneOffset.UTC), new Inline());
		var empty = new AccountContracts.PasswordResetProof(null, null);
		assertEquals("PASSWORD_RESET_DISABLED", assertThrows(ApiError.class, () -> disabled.validate(empty)).code());
		var none = new AccountContracts.PasswordResetConfirm(null, null, "a-new-password-123");
		assertEquals("PASSWORD_RESET_DISABLED", assertThrows(ApiError.class, () -> disabled.confirm(none)).code());
	}

	@Test
	void endingLoginsElsewhereVoidsOpenCodes() {
		service.loginsRemoved(new AccountService.LoginsRemoved(4L));
		verify(resets).consumeAll(4L, NOW);
	}
}
