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
import java.util.function.Consumer;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.posegood.api.common.ApiError;
import org.posegood.api.common.Json;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.transaction.TransactionStatus;
import org.springframework.transaction.support.TransactionTemplate;

/** 비밀번호 재설정 규칙(합성 값만 사용). 실제 표는 MySQL 통합 시험 대상이다. */
class PasswordResetServiceTest {
	private static final Instant NOW = Instant.parse("2026-11-11T03:00:00Z");
	private static final AccountContracts.Profile PROFILE = new AccountContracts.Profile("시험", null, null);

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
			new PasswordResetService.Settings(true, "https://app.example.test/", Duration.ofMinutes(30),
				Duration.ofSeconds(60)),
			resets, accounts, accountService, new RequestLimiter(Clock.fixed(NOW, ZoneOffset.UTC)), mailer,
			new UserLocks(), tx, events, Clock.fixed(NOW, ZoneOffset.UTC), new Inline());
	}

	private static AccountRepository.Account account(long id, boolean active) {
		return new AccountRepository.Account(id, "user@example.test", "$2a$hash", PROFILE, active, 1, true);
	}

	@Test
	void knownEmailGetsAOneTimeLinkAndNoPassword() {
		when(accounts.findEmail("user@example.test")).thenReturn(account(4, true));
		service.request("  User@Example.test ", "203.0.113.1");
		var hash = ArgumentCaptor.forClass(String.class);
		var codeHash = ArgumentCaptor.forClass(String.class);
		verify(resets).consumeAll(4L, NOW);
		verify(resets).insert(eq(4L), hash.capture(), codeHash.capture(), eq(NOW),
			eq(NOW.plus(Duration.ofMinutes(30))));
		var link = ArgumentCaptor.forClass(String.class);
		var code = ArgumentCaptor.forClass(String.class);
		verify(mailer).sendReset(eq("user@example.test"), link.capture(), code.capture(), eq(30L));
		assertTrue(link.getValue().startsWith("https://app.example.test/#password-reset?token="));
		String token = link.getValue().substring(link.getValue().indexOf("token=") + 6);
		// DB에는 원문이 아니라 해시만 간다.
		assertEquals(PasswordResetService.hash(token), hash.getValue());
		assertFalse(hash.getValue().contains(token));
		// 코드(계획 0101): 31자 글자 6자, DB에는 SHA-256(token_hash + ":" + 코드)만(16진수 소문자 64자).
		assertTrue(code.getValue().matches("[" + PasswordResetService.CODE_ALPHABET + "]{6}"), code.getValue());
		assertEquals(PasswordResetService.codeHash(hash.getValue(), code.getValue()), codeHash.getValue());
		assertEquals(Json.sha256((hash.getValue() + ":" + code.getValue()).getBytes(StandardCharsets.UTF_8)),
			codeHash.getValue());
		assertTrue(codeHash.getValue().matches("[0-9a-f]{64}"));
	}

	/** 코드 글자는 헷갈리는 0·O·1·I·L을 뺀 31자이고, 뽑은 코드는 그 글자만 쓰며 31자가 모두 나온다. */
	@Test
	void codesUseOnlyTheUnambiguousAlphabet() {
		String alphabet = PasswordResetService.CODE_ALPHABET;
		assertEquals(31, alphabet.length());
		assertEquals(31, alphabet.chars().distinct().count());
		for (char excluded : "0O1IL".toCharArray()) {
			assertEquals(-1, alphabet.indexOf(excluded));
		}
		var seen = new java.util.HashSet<Character>();
		for (int i = 0; i < 2000; i++) {
			String code = PasswordResetService.newCode();
			assertEquals(PasswordResetService.CODE_LENGTH, code.length());
			for (char c : code.toCharArray()) {
				assertTrue(alphabet.indexOf(c) >= 0, code);
				seen.add(c);
			}
		}
		assertEquals(31, seen.size());
	}

	/** 같은 코드라도 행(링크 토큰)이 다르면 해시가 다르다. */
	@Test
	void sameCodeHashesDifferentlyPerRow() {
		assertFalse(PasswordResetService.codeHash("a".repeat(64), "K7M4QX")
			.equals(PasswordResetService.codeHash("b".repeat(64), "K7M4QX")));
	}

	@Test
	void unknownClosedAndRecentRequestsLookTheSameAndSendNothing() {
		when(accounts.findEmail("closed@example.test")).thenReturn(account(5, false));
		when(accounts.findEmail("recent@example.test")).thenReturn(account(6, true));
		when(resets.lastIssued(6L)).thenReturn(NOW.minusSeconds(10));
		service.request("nobody@example.test", "203.0.113.2");
		service.request("closed@example.test", "203.0.113.3");
		service.request("recent@example.test", "203.0.113.4");
		verify(resets, never()).insert(anyLong(), anyString(), anyString(), any(), any());
		verify(mailer, never()).sendReset(anyString(), anyString(), anyString(), anyLong());
	}

	@Test
	void socialOnlyAccountGetsNoLinkAndAnOldLinkIsInvalid() {
		var social = new AccountRepository.Account(7, "social@example.test", null, PROFILE, true, 1, true);
		when(accounts.findEmail("social@example.test")).thenReturn(social);
		service.request("social@example.test", "203.0.113.5");
		verify(resets, never()).insert(anyLong(), anyString(), anyString(), any(), any());
		verify(mailer, never()).sendReset(anyString(), anyString(), anyString(), anyLong());

		// V2.7 API가 보낸 링크가 남아 있어도 비밀번호를 새로 만들지 않는다.
		when(accounts.find(7L)).thenReturn(social);
		when(resets.find(PasswordResetService.hash("v27")))
			.thenReturn(new PasswordResetRepository.Stored(21, 7, NOW.plusSeconds(60), null));
		assertEquals("RESET_TOKEN_INVALID", assertThrows(ApiError.class, () -> service.validate("v27")).code());
		var error = assertThrows(ApiError.class, () -> service.confirm("v27", "a-new-password-123"));
		assertEquals("RESET_TOKEN_INVALID", error.code());
		verify(resets, never()).consume(anyLong(), any());
		verify(accountService, never()).applyResetPassword(anyLong(), anyString());
	}

	@Test
	void oneClientIsLimited() {
		for (int i = 0; i < RequestLimiter.LIMIT; i++) {
			service.request("nobody@example.test", "203.0.113.9");
		}
		var error = assertThrows(ApiError.class, () -> service.request("nobody@example.test", "203.0.113.9"));
		assertEquals(429, error.status());
	}

	@Test
	void mailFailureDoesNotChangeTheAnswer() {
		when(accounts.findEmail("user@example.test")).thenReturn(account(4, true));
		org.mockito.Mockito.doThrow(new org.springframework.mail.MailSendException("down"))
			.when(mailer).sendReset(anyString(), anyString(), anyString(), anyLong());
		service.request("user@example.test", "203.0.113.1");
	}

	@Test
	void confirmConsumesOnceChangesThePasswordAndEndsEveryLogin() {
		var stored = new PasswordResetRepository.Stored(11, 4, NOW.plusSeconds(60), null);
		when(resets.find(PasswordResetService.hash("tok"))).thenReturn(stored);
		when(accounts.find(4L)).thenReturn(account(4, true));
		when(resets.consume(11L, NOW)).thenReturn(1);
		service.confirm("tok", "a-new-password-123");
		verify(accountService).applyResetPassword(4L, "a-new-password-123");
		verify(resets).consumeAll(4L, NOW);
		verify(events).publishEvent(new AccountService.LoginsRemoved(4L));
	}

	@Test
	void raceLoserOrUsedOrExpiredTokenIsInvalid() {
		when(accounts.find(4L)).thenReturn(account(4, true));
		when(resets.find(PasswordResetService.hash("race")))
			.thenReturn(new PasswordResetRepository.Stored(11, 4, NOW.plusSeconds(60), null));
		when(resets.consume(11L, NOW)).thenReturn(0);
		when(resets.find(PasswordResetService.hash("used")))
			.thenReturn(new PasswordResetRepository.Stored(12, 4, NOW.plusSeconds(60), NOW.minusSeconds(1)));
		when(resets.find(PasswordResetService.hash("old")))
			.thenReturn(new PasswordResetRepository.Stored(13, 4, NOW, null));
		for (var token : new String[] {"race", "used", "old", "unknown"}) {
			var error = assertThrows(ApiError.class, () -> service.confirm(token, "a-new-password-123"));
			assertEquals("RESET_TOKEN_INVALID", error.code());
		}
		verify(accountService, never()).applyResetPassword(anyLong(), anyString());
	}

	/** 본문 판정(계획 0101): 링크 토큰 하나, 또는 이메일+코드. 그 밖의 조합은 400 INVALID_CONTRACT이고 표를 읽지 않는다. */
	@Test
	void proofMustBeATokenOrAnEmailAndCode() {
		String[][] wrong = {
			{"tok", "user@example.test", "K7M4QX"}, {null, null, null}, {"", " ", ""}, {null, null, "K7M4QX"},
			{null, "user@example.test", null}, {"tok", "user@example.test", null}, {"tok", null, "K7M4QX"}};
		for (var body : wrong) {
			var proof = new AccountContracts.PasswordResetProof(body[0], body[1], body[2]);
			var validate = assertThrows(ApiError.class, () -> service.validate(proof));
			assertEquals(400, validate.status());
			assertEquals("INVALID_CONTRACT", validate.code());
			var done = new AccountContracts.PasswordResetConfirm(body[0], body[1], body[2], "a-new-password-123");
			var confirm = assertThrows(ApiError.class, () -> service.confirm(done));
			assertEquals(400, confirm.status());
			assertEquals("INVALID_CONTRACT", confirm.code());
		}
		verify(resets, never()).find(anyString());
		verify(resets, never()).findLive(anyLong(), any());
		verify(resets, never()).attempt(anyLong(), any(), anyInt());
	}

	/** 토큰만 보내면 지금의 링크 처리 그대로다. 빈 email·code는 없는 것으로 본다. */
	@Test
	void tokenOnlyProofIsTheLinkFlow() {
		when(resets.find(PasswordResetService.hash("valid")))
			.thenReturn(new PasswordResetRepository.Stored(11, 4, NOW.plusSeconds(60), null));
		when(accounts.find(4L)).thenReturn(account(4, true));
		when(resets.consume(11L, NOW)).thenReturn(1);
		service.validate(new AccountContracts.PasswordResetProof("valid", null, null));
		service.validate(new AccountContracts.PasswordResetProof("valid", "", " "));
		verify(resets, never()).consume(anyLong(), any());
		service.confirm(new AccountContracts.PasswordResetConfirm("valid", "", null, "a-new-password-123"));
		verify(resets).consume(11L, NOW);
		verify(accountService).applyResetPassword(4L, "a-new-password-123");
		verify(resets, never()).findLive(anyLong(), any());
	}

	private static final String CODE = "K7M4QX";

	/** 링크 토큰 {@code token}과 코드 {@code code}(null이면 V2.8 링크 전용 행)로 만든 살아 있는 행. */
	private static PasswordResetRepository.Live live(long id, long owner, String token, String code) {
		String tokenHash = PasswordResetService.hash(token);
		return new PasswordResetRepository.Live(id, owner, tokenHash,
			code == null ? null : PasswordResetService.codeHash(tokenHash, code));
	}

	private static AccountContracts.PasswordResetProof byCode(String email, String code) {
		return new AccountContracts.PasswordResetProof(null, email, code);
	}

	private void assertInvalid(org.junit.jupiter.api.function.Executable call) {
		var error = assertThrows(ApiError.class, call);
		assertEquals(410, error.status());
		assertEquals("RESET_TOKEN_INVALID", error.code());
	}

	/** 입력 정리(계획 0101): 대문자, 공백·{@code -} 제거 뒤 31자 글자 6자만 코드로 본다. */
	@Test
	void codeInputIsNormalized() {
		for (var input : new String[] {"K7M4QX", "k7m-4qx", " K7M 4QX ", "k7m\t4qx", "K-7-M-4-Q-X"}) {
			assertEquals(CODE, PasswordResetService.normalizeCode(input), input);
		}
		for (var input : new String[] {"", "K7M4Q", "K7M4QX2", "K7M4QO", "K7M4Q0", "K7M4QI", "K7M4Q1", "K7M4QL",
			"K7M_4QX", "------"}) {
			assertEquals(null, PasswordResetService.normalizeCode(input), input);
		}
	}

	/** 형식이 틀린 코드는 410이고 계정을 찾지도, 시도로 세지도 않는다. */
	@Test
	void malformedCodeIsInvalidWithoutCounting() {
		for (var input : new String[] {"K7M4Q", "K7M4QO", "123456789"}) {
			assertInvalid(() -> service.validate(byCode("user@example.test", input)));
		}
		verify(accounts, never()).findEmail(anyString());
		verify(resets, never()).attempt(anyLong(), any(), anyInt());
	}

	/** 없는·닫힌·비밀번호 없는 계정은 410이고 어떤 행도 세지 않는다(가입 여부를 드러내지 않음). */
	@Test
	void unknownClosedOrPasswordlessAccountIsInvalidWithoutCounting() {
		when(accounts.findEmail("closed@example.test")).thenReturn(account(5, false));
		when(accounts.findEmail("social@example.test"))
			.thenReturn(new AccountRepository.Account(7, "social@example.test", null, PROFILE, true, 1, true));
		for (var email : new String[] {"nobody@example.test", "closed@example.test", "social@example.test"}) {
			assertInvalid(() -> service.validate(byCode(email, CODE)));
		}
		verify(resets, never()).findLive(anyLong(), any());
		verify(resets, never()).attempt(anyLong(), any(), anyInt());
	}

	/** 살아 있는 행이 없거나 V2.8 API가 만든 링크 전용 행이면 410이고 세지 않는다. */
	@Test
	void missingOrLinkOnlyRowIsInvalidWithoutCounting() {
		when(accounts.findEmail("user@example.test")).thenReturn(account(4, true));
		assertInvalid(() -> service.validate(byCode("user@example.test", CODE)));
		when(resets.findLive(4L, NOW)).thenReturn(live(11, 4, "tok", null));
		assertInvalid(() -> service.validate(byCode("user@example.test", CODE)));
		verify(resets, never()).attempt(anyLong(), any(), anyInt());
	}

	/** 시도를 다 썼으면(UPDATE 0행) 맞는 코드라도 비교하지 않고 410. */
	@Test
	void spentAttemptsAreInvalidEvenForTheRightCode() {
		when(accounts.findEmail("user@example.test")).thenReturn(account(4, true));
		when(resets.findLive(4L, NOW)).thenReturn(live(11, 4, "tok", CODE));
		when(resets.attempt(11L, NOW, 5)).thenReturn(0);
		assertInvalid(() -> service.validate(byCode("user@example.test", CODE)));
		verify(resets, never()).exhaust(anyLong(), any(), anyInt());
	}

	/** 틀린 코드: 센 뒤 410, 5번에 닿았으면 행을 소비하도록 exhaust를 부른다. 다른 행의 코드도 틀린 코드다. */
	@Test
	void wrongCodeIsCountedAndExhaustsAtTheLimit() {
		when(accounts.findEmail("user@example.test")).thenReturn(account(4, true));
		when(resets.findLive(4L, NOW)).thenReturn(live(11, 4, "tok", CODE));
		when(resets.attempt(11L, NOW, 5)).thenReturn(1);
		assertInvalid(() -> service.validate(byCode("user@example.test", "AAAAAA")));
		verify(resets).exhaust(11L, NOW, 5);
		verify(resets, never()).consume(anyLong(), any());
		verify(accountService, never()).applyResetPassword(anyLong(), anyString());
	}

	/** 맞는 코드 validate: 이메일·코드를 정리해 한 번 세고, 소비하지 않는다(링크 확인과 같음). */
	@Test
	void rightCodeValidatesWithoutConsuming() {
		when(accounts.findEmail("user@example.test")).thenReturn(account(4, true));
		when(resets.findLive(4L, NOW)).thenReturn(live(11, 4, "tok", CODE));
		when(resets.attempt(11L, NOW, 5)).thenReturn(1);
		service.validate(byCode(" User@Example.test ", "k7m-4qx"));
		verify(resets).attempt(11L, NOW, 5);
		verify(resets, never()).exhaust(anyLong(), any(), anyInt());
		verify(resets, never()).consume(anyLong(), any());
	}

	/** 맞는 코드 confirm: 링크 완료와 같은 경로(한 번 소비 → 새 비밀번호 → 남은 행 무효 → 로그인 끊기). */
	@Test
	void rightCodeConfirmsLikeTheLink() {
		when(accounts.findEmail("user@example.test")).thenReturn(account(4, true));
		when(accounts.find(4L)).thenReturn(account(4, true));
		when(resets.findLive(4L, NOW)).thenReturn(live(11, 4, "tok", CODE));
		when(resets.attempt(11L, NOW, 5)).thenReturn(1);
		when(resets.consume(11L, NOW)).thenReturn(1);
		service.confirm(new AccountContracts.PasswordResetConfirm(null, "user@example.test", "K7M 4QX",
			"a-new-password-123"));
		verify(resets).consume(11L, NOW);
		verify(accountService).applyResetPassword(4L, "a-new-password-123");
		verify(resets).consumeAll(4L, NOW);
		verify(events).publishEvent(new AccountService.LoginsRemoved(4L));
		verify(resets, never()).exhaust(anyLong(), any(), anyInt());
	}

	/** 새 비밀번호 규칙을 먼저 본다: 400이고 시도를 쓰지 않는다. */
	@Test
	void badNewPasswordFailsBeforeCountingAnAttempt() {
		var error = assertThrows(ApiError.class, () -> service.confirm(
			new AccountContracts.PasswordResetConfirm(null, "user@example.test", CODE, "short")));
		assertEquals("INVALID_PASSWORD", error.code());
		verify(accounts, never()).findEmail(anyString());
		verify(resets, never()).attempt(anyLong(), any(), anyInt());
	}

	/** 기능이 꺼져 있으면 본문을 보기 전에 404다(지금과 같음). */
	@Test
	void disabledResetAnswers404BeforeCheckingTheBody() {
		var disabled = new PasswordResetService(
			new PasswordResetService.Settings(false, "", Duration.ofMinutes(30), Duration.ofSeconds(60)),
			resets, accounts, accountService, new RequestLimiter(Clock.fixed(NOW, ZoneOffset.UTC)), mailer,
			new UserLocks(), mock(TransactionTemplate.class), events, Clock.fixed(NOW, ZoneOffset.UTC), new Inline());
		var empty = new AccountContracts.PasswordResetProof(null, null, null);
		assertEquals("PASSWORD_RESET_DISABLED", assertThrows(ApiError.class, () -> disabled.validate(empty)).code());
		var done = new AccountContracts.PasswordResetConfirm(null, null, null, "a-new-password-123");
		assertEquals("PASSWORD_RESET_DISABLED", assertThrows(ApiError.class, () -> disabled.confirm(done)).code());
	}

	@Test
	void linkValidationDoesNotConsumeAndRejectsExpiredOrClosedAccounts() {
		when(resets.find(PasswordResetService.hash("valid")))
			.thenReturn(new PasswordResetRepository.Stored(11, 4, NOW.plusSeconds(60), null));
		when(accounts.find(4L)).thenReturn(account(4, true));
		service.validate("valid");
		verify(resets, never()).consume(anyLong(), any());
		when(accounts.find(4L)).thenReturn(account(4, false));
		assertThrows(ApiError.class, () -> service.validate("valid"));
		assertThrows(ApiError.class, () -> service.validate("unknown"));
	}

	@Test
	void shortPasswordIsRejectedBeforeTheToken() {
		var error = assertThrows(ApiError.class, () -> service.confirm("tok", "short"));
		assertEquals("INVALID_PASSWORD", error.code());
		verify(resets, never()).find(anyString());
	}

	@Test
	void endingLoginsElsewhereVoidsOpenLinks() {
		service.loginsRemoved(new AccountService.LoginsRemoved(4L));
		verify(resets).consumeAll(4L, NOW);
	}
}
