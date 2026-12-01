package org.posegood.api.account;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.posegood.api.common.ApiError;
import org.springframework.transaction.support.TransactionCallback;
import org.springframework.transaction.support.TransactionTemplate;

/** 합성 주소·코드만 사용. 표의 조건부 UPDATE는 아래 가짜 저장소가 흉내 내고, 실제 표는 MySQL 통합 시험 대상이다. */
class EmailVerificationServiceTest {
	private static final Instant NOW = Instant.parse("2026-11-16T01:00:00Z");
	/** 운영 기본값과 같게(계획 0101, 2026-12-01 — 찾기와 같은 5분). */
	private static final Duration LIFETIME = Duration.ofMinutes(5);
	private static final Duration RESEND = Duration.ofSeconds(60);
	private static final EmailVerificationService.Settings SETTINGS =
		new EmailVerificationService.Settings(true, LIFETIME, RESEND);
	private PasswordResetMailer mailer;
	private Clock clock;
	private Rows rows;
	private TransactionTemplate tx;
	private EmailVerificationService service;

	/** {@code email_verification_token} 한 행. */
	private static final class Row {
		long id;
		String email;
		String tokenHash;
		String codeHash;
		int attempts;
		Instant issued;
		Instant expires;
		Instant verified;
		Instant consumed;

		Row copy() {
			var copy = new Row();
			copy.id = id;
			copy.email = email;
			copy.tokenHash = tokenHash;
			copy.codeHash = codeHash;
			copy.attempts = attempts;
			copy.issued = issued;
			copy.expires = expires;
			copy.verified = verified;
			copy.consumed = consumed;
			return copy;
		}
	}

	/** 저장소의 SQL 조건을 메모리에서 그대로 따른다. */
	private static final class Rows extends EmailVerificationRepository {
		List<Row> rows = new ArrayList<>();

		Rows() {
			super(null);
		}

		/** DB 잠금 대신 synchronized로 같은 줄 세우기를 흉내 낸다. */
		@Override
		public synchronized Reserve reserve(String email, String tokenHash, String codeHash, Instant issuedAt,
			Instant expiresAt, Instant notAfter) {
			if (rows.stream().anyMatch(row -> row.email.equals(email) && row.issued.isAfter(notAfter))) {
				return Reserve.TOO_SOON;
			}
			rows.stream().filter(row -> row.email.equals(email) && row.consumed == null)
				.forEach(row -> row.consumed = issuedAt);
			var row = new Row();
			row.id = rows.size() + 1;
			row.email = email;
			row.tokenHash = tokenHash;
			row.codeHash = codeHash;
			row.issued = issuedAt;
			row.expires = expiresAt;
			rows.add(row);
			return Reserve.RESERVED;
		}

		@Override
		public synchronized Instant lastIssued(String email) {
			return rows.stream().filter(row -> row.email.equals(email)).map(row -> row.issued)
				.max(Instant::compareTo).orElse(null);
		}

		@Override
		public void revoke(String tokenHash, Instant at) {
			rows.stream().filter(row -> row.tokenHash.equals(tokenHash) && row.consumed == null)
				.forEach(row -> row.consumed = at);
		}

		@Override
		public Stored find(String tokenHash) {
			return rows.stream().filter(row -> row.tokenHash.equals(tokenHash)).findFirst()
				.map(row -> new Stored(row.id, row.email, row.codeHash, row.expires)).orElse(null);
		}

		private Row open(long id, Instant at) {
			var row = rows.stream().filter(value -> value.id == id).findFirst().orElseThrow();
			return row.consumed == null && at.isBefore(row.expires) ? row : null;
		}

		/** 실제 SQL과 같게: 틀린 것만 하나 세고, {@code limit}번째면 그 행을 끝낸다(consumed). */
		@Override
		public int miss(long id, Instant at, int limit) {
			var row = open(id, at);
			if (row == null || row.verified != null || row.attempts >= limit) {
				return 0;
			}
			row.attempts++;
			if (row.attempts >= limit) {
				row.consumed = at;
			}
			return 1;
		}

		@Override
		public int verify(long id, Instant at) {
			var row = open(id, at);
			if (row == null || row.verified != null) {
				return 0;
			}
			row.verified = at;
			return 1;
		}

		@Override
		public int consume(long id, Instant at) {
			var row = open(id, at);
			if (row == null || row.verified == null) {
				return 0;
			}
			row.consumed = at;
			return 1;
		}

		@Override
		public int purgeExpired(Instant before) {
			int size = rows.size();
			rows.removeIf(row -> row.expires.isBefore(before));
			return size - rows.size();
		}
	}

	@BeforeEach
	void setUp() {
		mailer = mock(PasswordResetMailer.class);
		clock = mock(Clock.class);
		when(clock.instant()).thenReturn(NOW);
		rows = new Rows();
		// 실패하면 행을 되돌린다(DB 트랜잭션 롤백 흉내).
		tx = new TransactionTemplate() {
			@Override
			public <T> T execute(TransactionCallback<T> action) {
				var before = rows.rows.stream().map(Row::copy).toList();
				try {
					return action.doInTransaction(null);
				} catch (RuntimeException failed) {
					rows.rows = new ArrayList<>(before);
					throw failed;
				}
			}
		};
		service = new EmailVerificationService(SETTINGS, rows, mailer, new RequestLimiter(clock), tx, clock);
	}

	private String code() {
		var code = ArgumentCaptor.forClass(String.class);
		verify(mailer).sendVerification(eq("new@example.test"), code.capture(), eq(5L));
		return code.getValue();
	}

	/** 형식은 맞지만 받은 코드와 다른 코드(틀린 시도로 세어진다). */
	private static String wrong(String code) {
		return "222222".equals(code) ? "333333" : "222222";
	}

	@Test
	void normalizedEmailAndSixCharacterCodeAreBoundToTheBrowserAndConsumedOnce() {
		String id = service.request(" New@Example.test ", "client");
		String code = code();
		assertEquals(true, code.matches("[" + MailCode.ALPHABET + "]{6}"));
		assertThrows(ApiError.class, () -> service.confirm("another-browser", code));
		service.confirm(id, code);
		assertThrows(ApiError.class, () -> service.register(id, "other@example.test", () -> "bad"));
		assertEquals("created", service.register(id, "NEW@example.test", () -> "created"));
		assertThrows(ApiError.class, () -> service.register(id, "new@example.test", () -> "twice"));
	}

	@Test
	void onlyHashesAreStored() {
		String id = service.request("new@example.test", "client");
		String code = code();
		var row = rows.rows.get(0);
		assertEquals("new@example.test", row.email);
		assertEquals(64, row.tokenHash.length());
		assertEquals(64, row.codeHash.length());
		assertFalse(row.tokenHash.contains(id));
		assertFalse(row.codeHash.contains(code));
	}

	@Test
	void unverifiedOrMissingProofCannotRegister() {
		String id = service.request("new@example.test", "client");
		assertThrows(ApiError.class, () -> service.register(id, "new@example.test", () -> "bad"));
		assertThrows(ApiError.class, () -> service.register(null, "new@example.test", () -> "bad"));
	}

	/** 5번째로 틀리면 그 요청이 끝나(consumed) 맞는 코드도 410이다(계획 0101, 2026-12-01 찾기와 같게). */
	@Test
	void fiveWrongCodesEndTheRequestEvenForTheCorrectCode() {
		String id = service.request("new@example.test", "client");
		String code = code();
		for (int i = 0; i < 4; i++) {
			assertThrows(ApiError.class, () -> service.confirm(id, wrong(code)));
		}
		assertNull(rows.rows.get(0).consumed);
		assertThrows(ApiError.class, () -> service.confirm(id, wrong(code)));
		assertEquals(5, rows.rows.get(0).attempts);
		assertEquals(NOW, rows.rows.get(0).consumed);
		assertThrows(ApiError.class, () -> service.confirm(id, code));
		assertThrows(ApiError.class, () -> service.confirm(id, wrong(code)));
		assertEquals(5, rows.rows.get(0).attempts);
		assertNull(rows.rows.get(0).verified);
	}

	/** 맞은 확인은 세지 않는다 — 횟수는 틀린 코드의 수다. */
	@Test
	void correctCodeIsNotCounted() {
		String id = service.request("new@example.test", "client");
		service.confirm(id, code());
		assertEquals(0, rows.rows.get(0).attempts);
	}

	/** 4번 틀린 뒤 5번째에 맞히면 통과하고 가입도 된다. */
	@Test
	void fourWrongCodesThenTheCorrectOnePasses() {
		String id = service.request("new@example.test", "client");
		String code = code();
		for (int i = 0; i < 4; i++) {
			assertThrows(ApiError.class, () -> service.confirm(id, wrong(code)));
		}
		service.confirm(id, code);
		assertEquals(4, rows.rows.get(0).attempts);
		assertEquals("created", service.register(id, "new@example.test", () -> "created"));
	}

	/** 인증을 마친 뒤 들어온 틀린 코드는 세지 않고 확인 증명도 그대로다. */
	@Test
	void wrongCodeAfterVerificationKeepsTheProof() {
		String id = service.request("new@example.test", "client");
		String code = code();
		service.confirm(id, code);
		for (int i = 0; i < 5; i++) {
			assertThrows(ApiError.class, () -> service.confirm(id, wrong(code)));
		}
		assertEquals(0, rows.rows.get(0).attempts);
		assertNull(rows.rows.get(0).consumed);
		assertEquals("created", service.register(id, "new@example.test", () -> "created"));
	}

	@Test
	void malformedInputIsRejectedWithoutUsingAnAttempt() {
		String id = service.request("new@example.test", "client");
		String code = code();
		for (String malformed : new String[] {"wrong", "12345", "1234567", "OOOOOO", "ABC_DE", ""}) {
			var invalid = assertThrows(ApiError.class, () -> service.confirm(id, malformed));
			assertEquals(410, invalid.status());
		}
		assertEquals(0, rows.rows.get(0).attempts);
		service.confirm(id, code);
	}

	@Test
	void codeIsAcceptedInLowerCaseWithSpacesOrDash() {
		String id = service.request("new@example.test", "client");
		String code = code();
		String typed = code.substring(0, 3).toLowerCase(java.util.Locale.ROOT) + "-" + code.substring(3);
		service.confirm(id, " " + typed + " ");
		assertEquals("created", service.register(id, "new@example.test", () -> "created"));
	}

	@Test
	void confirmedCodeCannotBeConfirmedAgain() {
		String id = service.request("new@example.test", "client");
		String code = code();
		service.confirm(id, code);
		assertThrows(ApiError.class, () -> service.confirm(id, code));
	}

	@Test
	void resendIsLimitedByEmailEvenFromAnotherClientAndRevokesOldProof() {
		String id = service.request("new@example.test", "client");
		service.confirm(id, code());
		var tooSoon = assertThrows(ApiError.class, () -> service.request("new@example.test", "other-client"));
		assertEquals(429, tooSoon.status());
		assertEquals(60, tooSoon.retryAfterSeconds());
		// 남은 재발송 시간(Retry-After, 계획 0101): 마지막 발급 + 60초까지, 초 단위 올림.
		when(clock.instant()).thenReturn(NOW.plusSeconds(45).plusMillis(200));
		assertEquals(15, assertThrows(ApiError.class,
			() -> service.request("new@example.test", "third-client")).retryAfterSeconds());
		when(clock.instant()).thenReturn(NOW.plusSeconds(60));
		service.request("new@example.test", "other-client");
		assertThrows(ApiError.class, () -> service.register(id, "new@example.test", () -> "bad"));
	}

	@Test
	void serverRestartKeepsThePendingCodeButExpiryDoesNot() {
		String id = service.request("new@example.test", "client");
		String code = code();
		var restarted = new EmailVerificationService(SETTINGS, rows, mailer, new RequestLimiter(clock), tx, clock);
		restarted.confirm(id, code);
		when(clock.instant()).thenReturn(NOW.plus(LIFETIME));
		assertThrows(ApiError.class, () -> restarted.register(id, "new@example.test", () -> "late"));
	}

	@Test
	void expiredCodeIsRejected() {
		String id = service.request("new@example.test", "client");
		String code = code();
		when(clock.instant()).thenReturn(NOW.plus(LIFETIME));
		assertThrows(ApiError.class, () -> service.confirm(id, code));
	}

	/** 확인 증명은 코드와 같은 수명이다(계획 0101, 2026-12-01 (가)): 받은 때부터 5분 안에 가입까지 끝내야 한다. */
	@Test
	void verifiedProofExpiresWithTheCode() {
		String id = service.request("new@example.test", "client");
		String code = code();
		when(clock.instant()).thenReturn(NOW.plus(LIFETIME).minusSeconds(1));
		service.confirm(id, code);
		assertEquals("created", service.register(id, "new@example.test", () -> "created"));

		when(clock.instant()).thenReturn(NOW.plus(RESEND));
		String late = service.request("late@example.test", "client");
		var codes = ArgumentCaptor.forClass(String.class);
		verify(mailer).sendVerification(eq("late@example.test"), codes.capture(), eq(5L));
		when(clock.instant()).thenReturn(NOW.plus(RESEND).plus(LIFETIME).minusSeconds(1));
		service.confirm(late, codes.getValue());
		when(clock.instant()).thenReturn(NOW.plus(RESEND).plus(LIFETIME));
		assertThrows(ApiError.class, () -> service.register(late, "late@example.test", () -> "late"));
	}

	@Test
	void failedRegistrationLeavesProofAvailableForRetry() {
		String id = service.request("new@example.test", "client");
		service.confirm(id, code());
		assertThrows(IllegalStateException.class, () -> service.register(id, "new@example.test", () -> {
			throw new IllegalStateException("synthetic database failure");
		}));
		assertEquals("retry", service.register(id, "new@example.test", () -> "retry"));
	}

	@Test
	void smtpFailureIsReportedAsUnavailableAndTheRequestIsRevoked() {
		doThrow(new IllegalStateException("synthetic SMTP failure"))
			.when(mailer).sendVerification(anyString(), anyString(), anyLong());
		assertEquals(503, assertThrows(ApiError.class,
			() -> service.request("new@example.test", "client")).status());
		assertEquals(1, rows.rows.size());
		assertTrue(rows.rows.get(0).consumed != null);
		// 실패한 시도도 같은 이메일 재발송 간격에 들어간다(메모리 방식 때와 같음).
		assertEquals(429, assertThrows(ApiError.class,
			() -> service.request("new@example.test", "other-client")).status());
	}

	@Test
	void concurrentRequestsForTheSameEmailSendOneMail() throws Exception {
		org.mockito.Mockito.doAnswer(call -> {
			Thread.sleep(500);
			return null;
		}).when(mailer).sendVerification(anyString(), anyString(), anyLong());
		var results = java.util.Collections.synchronizedList(new ArrayList<Integer>());
		var start = new java.util.concurrent.CountDownLatch(1);
		var threads = new ArrayList<Thread>();
		for (int i = 0; i < 2; i++) {
			String client = "client-" + i;
			var thread = new Thread(() -> {
				try {
					start.await();
					service.request("new@example.test", client);
					results.add(202);
				} catch (ApiError error) {
					results.add(error.status());
				} catch (InterruptedException interrupted) {
					Thread.currentThread().interrupt();
				}
			});
			threads.add(thread);
			thread.start();
		}
		start.countDown();
		for (var thread : threads) {
			thread.join();
		}
		assertEquals(List.of(202, 429), results.stream().sorted().toList());
		verify(mailer, org.mockito.Mockito.times(1)).sendVerification(anyString(), anyString(), anyLong());
		assertEquals(1, rows.rows.size());
	}

	/** 출처 한도(15분에 5번)를 넘으면 429와 가장 오래된 요청이 창 밖으로 나갈 때까지 남은 초(계획 0101). */
	@Test
	void clientLimitAnswersWithTheSecondsLeft() {
		for (int i = 0; i < RequestLimiter.LIMIT; i++) {
			when(clock.instant()).thenReturn(NOW.plusSeconds(i * 61L));
			service.request("new" + i + "@example.test", "client");
		}
		when(clock.instant()).thenReturn(NOW.plusSeconds(600));
		var limited = assertThrows(ApiError.class, () -> service.request("late@example.test", "client"));
		assertEquals(429, limited.status());
		assertEquals("RATE_LIMITED", limited.code());
		assertEquals(RequestLimiter.WINDOW.toSeconds() - 600, limited.retryAfterSeconds());
		when(clock.instant()).thenReturn(NOW.plus(RequestLimiter.WINDOW));
		service.request("late@example.test", "client");
	}

	@Test
	void dailyPurgeRemovesRowsExpiredForADay() {
		service.request("new@example.test", "client");
		when(clock.instant()).thenReturn(NOW.plus(LIFETIME).plusSeconds(86_400));
		service.purgeExpired();
		assertEquals(1, rows.rows.size());
		when(clock.instant()).thenReturn(NOW.plus(LIFETIME).plusSeconds(86_401));
		service.purgeExpired();
		assertTrue(rows.rows.isEmpty());
	}

	@Test
	void disabledVerificationRegistersWithoutProofAndRejectsRequests() {
		var disabled = new EmailVerificationService(
			new EmailVerificationService.Settings(false, LIFETIME, RESEND), rows, mailer, new RequestLimiter(clock), tx,
			clock);
		assertEquals("created", disabled.register(null, "new@example.test", () -> "created"));
		assertEquals(404, assertThrows(ApiError.class,
			() -> disabled.request("new@example.test", "client")).status());
	}
}
