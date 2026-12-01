package org.posegood.api.it;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.mockito.ArgumentCaptor;
import org.posegood.api.account.EmailVerificationRepository;
import org.posegood.api.account.EmailVerificationService;
import org.posegood.api.account.PasswordResetMailer;
import org.posegood.api.common.ApiError;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

/**
 * 실제 HTTP·쿠키·MySQL 트랜잭션. 발송 업체만 mock하며 합성 이메일만 쓴다.
 * 가입 인증은 출처(IP)별 15분 5회 제한이 있어 이 클래스 전체에서 인증 요청을 5번 넘게 보내지 않는다.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
	"server.address=127.0.0.1", "posegood.auth.email-verification.enabled=true",
	"posegood.auth.password-reset.enabled=true"})
@EnabledIfSystemProperty(named = "posegood.mysql.integration", matches = "true")
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class AccountMailIntegrationTest {
	/** 출처별 메일 요청 한도({@code RequestLimiter}): 15분에 5번. */
	private static final int LIMIT = 5;
	private static final long WINDOW_SECONDS = 900;
	private static DisposableDatabase database;
	@LocalServerPort
	int port;
	@MockitoBean
	PasswordResetMailer mailer;
	@Autowired
	JdbcTemplate jdbc;
	@Autowired
	EmailVerificationService verification;

	@DynamicPropertySource
	static void properties(DynamicPropertyRegistry registry) throws Exception {
		database = DisposableDatabase.create();
		registry.add("spring.datasource.url", database::url);
		registry.add("spring.datasource.username", database::user);
		registry.add("spring.datasource.password", database::password);
	}

	@AfterAll
	static void cleanup() throws Exception {
		if (database != null) {
			database.close();
		}
	}

	private ApiClient client() {
		return new ApiClient("http://127.0.0.1:" + port);
	}

	@Test
	void registrationRequiresVerifiedMatchingEmailInTheSameBrowser() throws Exception {
		var api = client();
		String email = "mail-it-" + UUID.randomUUID() + "@example.invalid";
		assertEquals(410, api.register(email).status());
		var requested = api.post("/auth/email-verification/requests", Map.of("email", email));
		assertEquals(202, requested.status());
		// 요청 번호 쿠키도 코드와 같은 5분(계획 0101, 2026-12-01).
		String cookie = requested.header("Set-Cookie");
		assertTrue(cookie.startsWith("posegood_email_verification=") && cookie.contains("Max-Age=300"), cookie);
		var code = ArgumentCaptor.forClass(String.class);
		verify(mailer).sendVerification(eq(email), code.capture(), eq(5L));
		assertEquals(410, client().post("/auth/email-verification/confirm",
			Map.of("token", code.getValue())).status());
		assertEquals(204, api.post("/auth/email-verification/confirm",
			Map.of("token", code.getValue())).status());
		assertEquals(410, api.register("another-" + email).status());
		assertEquals(200, api.register(email).status());
		assertEquals(410, api.register(email).status());
		assertEquals(1, jdbc.queryForObject(
			"SELECT COUNT(*) FROM user_account WHERE login_email=?", Integer.class, email));
	}

	@Test
	void codeStateLivesInTheTableAndFailedRegistrationKeepsTheProof() throws Exception {
		String email = "dup-it-" + UUID.randomUUID() + "@example.invalid";
		var first = client();
		first.post("/auth/email-verification/requests", Map.of("email", email));
		var codes = ArgumentCaptor.forClass(String.class);
		verify(mailer).sendVerification(eq(email), codes.capture(), eq(5L));
		assertEquals(204, first.post("/auth/email-verification/confirm", Map.of("token", codes.getValue())).status());
		assertEquals(200, first.register(email).status());
		// 같은 이메일 재발송 간격(60초)을 지난 것으로 만든다.
		jdbc.update("UPDATE email_verification_token SET issued_at=issued_at - INTERVAL 2 MINUTE WHERE login_email=?",
			email);

		var second = client();
		assertEquals(202, second.post("/auth/email-verification/requests", Map.of("email", email)).status());
		verify(mailer, times(2)).sendVerification(eq(email), codes.capture(), eq(5L));
		String code = codes.getValue();
		String wrong = code.equals("222222") ? "333333" : "222222";
		assertEquals(410, second.post("/auth/email-verification/confirm", Map.of("token", wrong)).status());
		var row = jdbc.queryForMap("SELECT code_hash,attempt_count,verified_at,consumed_at,"
			+ "TIMESTAMPDIFF(SECOND,issued_at,expires_at) AS life"
			+ " FROM email_verification_token WHERE login_email=? AND consumed_at IS NULL", email);
		// 수명 5분(계획 0101, 2026-12-01 — 찾기와 같음).
		assertEquals(300, ((Number)row.get("life")).intValue());
		assertEquals(64, row.get("code_hash").toString().length());
		assertNotEquals(code, row.get("code_hash"));
		assertEquals(1, ((Number)row.get("attempt_count")).intValue());
		assertNull(row.get("verified_at"));
		assertEquals(204, second.post("/auth/email-verification/confirm", Map.of("token", code)).status());

		var exists = second.register(email);
		assertEquals(409, exists.status());
		assertEquals("ACCOUNT_EXISTS", exists.body().get("code").asString());
		row = jdbc.queryForMap("SELECT attempt_count,verified_at,consumed_at FROM email_verification_token"
			+ " WHERE login_email=? ORDER BY issued_at DESC LIMIT 1", email);
		// 틀린 코드만 센다(계획 0101, 2026-12-01): 틀림 1 + 맞음 1 → 1. 찾기의 attempt_count와 같은 뜻.
		assertEquals(1, ((Number)row.get("attempt_count")).intValue());
		assertNotNull(row.get("verified_at"));
		assertNull(row.get("consumed_at"), "failed registration must roll back the proof consumption");
		assertEquals(1, jdbc.queryForObject(
			"SELECT COUNT(*) FROM email_verification_token WHERE login_email=? AND consumed_at IS NOT NULL",
			Integer.class, email));
	}

	/**
	 * 실제 SQL({@code EmailVerificationRepository.miss}): 4번 틀려도 살아 있고, 5번째 틀림에 같은 문장에서 {@code consumed_at}이
	 * 채워져 맞는 코드도 410이다. 출처 한도를 쓰지 않게 서비스를 직접 부른다.
	 */
	@Test
	void fifthWrongCodeEndsTheRequestInTheTable() {
		String email = "miss-it-" + UUID.randomUUID() + "@example.invalid";
		String id = verification.request(email, "miss-it-client");
		var codes = ArgumentCaptor.forClass(String.class);
		verify(mailer).sendVerification(eq(email), codes.capture(), eq(5L));
		String code = codes.getValue();
		String wrong = code.equals("222222") ? "333333" : "222222";
		String state = "SELECT attempt_count,verified_at,consumed_at FROM email_verification_token WHERE login_email=?";
		for (int i = 0; i < 4; i++) {
			assertEquals(410, assertThrows(ApiError.class, () -> verification.confirm(id, wrong)).status());
		}
		var row = jdbc.queryForMap(state, email);
		assertEquals(4, ((Number)row.get("attempt_count")).intValue());
		assertNull(row.get("consumed_at"));
		assertEquals(410, assertThrows(ApiError.class, () -> verification.confirm(id, wrong)).status());
		row = jdbc.queryForMap(state, email);
		assertEquals(5, ((Number)row.get("attempt_count")).intValue());
		assertNotNull(row.get("consumed_at"), "the fifth miss must end the request in the same statement");
		assertEquals(410, assertThrows(ApiError.class, () -> verification.confirm(id, code)).status());
		assertEquals(410, assertThrows(ApiError.class, () -> verification.confirm(id, wrong)).status());
		row = jdbc.queryForMap(state, email);
		assertEquals(5, ((Number)row.get("attempt_count")).intValue());
		assertNull(row.get("verified_at"));
	}

	/** 출처별 제한(15분 5회)을 피하려고 HTTP 대신 서비스를 직접 부르고 출처 이름을 나눈다. 시작 신호에 맞춰 함께 부른다. */
	private List<String> concurrently(List<String> emails) throws Exception {
		var results = Collections.synchronizedList(new ArrayList<String>());
		var start = new CountDownLatch(1);
		var threads = new ArrayList<Thread>();
		for (int i = 0; i < emails.size(); i++) {
			String email = emails.get(i);
			String client = "it-concurrent-" + UUID.randomUUID();
			var thread = new Thread(() -> {
				try {
					start.await();
					verification.request(email, client);
					results.add("202");
				} catch (ApiError error) {
					results.add(String.valueOf(error.status()));
				} catch (Exception other) {
					results.add(other.getClass().getSimpleName() + ": " + other.getMessage());
				}
			});
			threads.add(thread);
			thread.start();
		}
		start.countDown();
		for (var thread : threads) {
			thread.join(30_000);
		}
		return results;
	}

	/** PR #144 리뷰 2번: REPEATABLE READ에서는 빈 표에 동시에 들어온 첫 요청이 교착(1213)했다. */
	@Test
	void concurrentFirstRequestsOnAnEmptyTableNeverDeadlock() throws Exception {
		jdbc.update("DELETE FROM email_verification_token");
		var emails = new ArrayList<String>();
		for (int i = 0; i < 8; i++) {
			emails.add("empty-it-" + i + "-" + UUID.randomUUID() + "@example.invalid");
		}
		assertEquals(Collections.nCopies(8, "202"), concurrently(emails));
		assertEquals(8, jdbc.queryForObject(
			"SELECT COUNT(*) FROM email_verification_token WHERE consumed_at IS NULL", Integer.class));
	}

	/** PR #144 리뷰 1번: 메일이 느린 동안 같은 이메일로 온 요청은 저장된 행을 보고 429, 메일은 한 통. 잠금은 남지 않는다. */
	@Test
	void concurrentRequestsForTheSameEmailSendOneMail() throws Exception {
		String email = "same-it-" + UUID.randomUUID() + "@example.invalid";
		org.mockito.Mockito.doAnswer(call -> {
			Thread.sleep(1000);
			return null;
		}).when(mailer).sendVerification(eq(email), org.mockito.ArgumentMatchers.anyString(),
			org.mockito.ArgumentMatchers.anyLong());
		var results = concurrently(List.of(email, email, email));
		assertEquals(List.of("202", "429", "429"), results.stream().sorted().toList());
		verify(mailer, times(1)).sendVerification(eq(email), org.mockito.ArgumentMatchers.anyString(), eq(5L));
		assertEquals(1, jdbc.queryForObject(
			"SELECT COUNT(*) FROM email_verification_token WHERE login_email=?", Integer.class, email));
		assertNull(jdbc.queryForObject("SELECT IS_USED_LOCK(?)", Long.class,
			EmailVerificationRepository.lockName(email)));
	}

	/**
	 * 코드만으로 재설정(계획 0101, 11/30): 메일은 코드만(5분), 맞은 확인·재사용으로 실패한 저장은 틀린 횟수에 들지 않고,
	 * 저장하면 그 코드는 끝나고 모든 로그인이 끊긴다.
	 */
	@Test
	void reusedPasswordRollsBackConsumptionAndSuccessfulResetRevokesRefresh() throws Exception {
		var api = client();
		String email = "reset-it-" + UUID.randomUUID() + "@example.invalid";
		api.post("/auth/email-verification/requests", Map.of("email", email));
		var code = ArgumentCaptor.forClass(String.class);
		verify(mailer).sendVerification(eq(email), code.capture(), eq(5L));
		api.post("/auth/email-verification/confirm", Map.of("token", code.getValue()));
		assertEquals(200, api.register(email).status());
		assertEquals(202, api.post("/auth/password-reset/requests", Map.of("email", email)).status());
		var resetCode = ArgumentCaptor.forClass(String.class);
		verify(mailer, timeout(5000)).sendReset(eq(email), resetCode.capture(), eq(5L));
		String dashed = resetCode.getValue().substring(0, 3) + "-"
			+ resetCode.getValue().substring(3).toLowerCase(java.util.Locale.ROOT);
		var proof = Map.of("email", email, "code", dashed);
		assertEquals(204, api.post("/auth/password-reset/validate", proof).status());
		var reused = api.post("/auth/password-reset/confirm",
			Map.of("email", email, "code", dashed, "new_password", "synthetic-password-1"));
		assertEquals(400, reused.status());
		assertEquals("PASSWORD_REUSED", reused.body().get("code").asString());
		assertEquals(204, api.post("/auth/password-reset/validate", proof).status());
		var row = jdbc.queryForMap("SELECT t.attempt_count,TIMESTAMPDIFF(SECOND,t.issued_at,t.expires_at) AS life"
			+ " FROM password_reset_token t JOIN user_account a ON a.user_account_id=t.user_account_id"
			+ " WHERE a.login_email=?", email);
		assertEquals(0, ((Number)row.get("attempt_count")).intValue());
		assertEquals(300, ((Number)row.get("life")).intValue());
		assertEquals(204, api.post("/auth/password-reset/confirm",
			Map.of("email", email, "code", dashed, "new_password", "synthetic-password-2")).status());
		assertEquals(410, api.post("/auth/password-reset/confirm",
			Map.of("email", email, "code", dashed, "new_password", "synthetic-password-3")).status());
		assertEquals(401, api.refresh().status());
		assertEquals(401, client().login(email, "synthetic-password-1").status());
		assertEquals(200, client().login(email, "synthetic-password-2").status());
	}

	/**
	 * 재설정 본문(계획 0101): {@code email}+{@code code}만. 빠지거나 비었거나, 없앤 메일 링크의 {@code token}이 있으면
	 * 400 INVALID_CONTRACT. 가입 인증 확인({@code MailToken})은 그대로 {@code token}이 꼭 있어야 한다.
	 */
	@Test
	void resetBodyMustBeAnEmailAndCode() throws Exception {
		var api = client();
		String email = "nobody-" + UUID.randomUUID() + "@example.invalid";
		List<Map<String, String>> wrong = List.of(
			Map.of("token", "tok"), Map.of("token", "tok", "email", email, "code", "K7M4QX"), Map.of(),
			Map.of("code", "K7M4QX"), Map.of("email", email), Map.of("email", " ", "code", "K7M4QX"),
			Map.of("token", "tok", "email", email), Map.of("token", "tok", "code", "K7M4QX"));
		for (var body : wrong) {
			var validate = api.post("/auth/password-reset/validate", body);
			assertEquals(400, validate.status(), body.toString());
			assertEquals("INVALID_CONTRACT", validate.body().get("code").asString());
			var withPassword = new java.util.HashMap<String, String>(body);
			withPassword.put("new_password", "synthetic-password-9");
			var confirm = api.post("/auth/password-reset/confirm", withPassword);
			assertEquals(400, confirm.status(), body.toString());
			assertEquals("INVALID_CONTRACT", confirm.body().get("code").asString());
		}
		// 모르는 키·문자열이 아닌 값도 400(빠질 수 있는 칸만 직접 읽는다).
		for (var body : List.<Map<String, Object>>of(Map.of("email", email, "code", "K7M4QX", "extra", "x"),
			Map.of("email", email, "code", 123456))) {
			var validate = api.post("/auth/password-reset/validate", body);
			assertEquals(400, validate.status(), body.toString());
			assertEquals("INVALID_CONTRACT", validate.body().get("code").asString());
		}
		var noPassword = api.post("/auth/password-reset/confirm", Map.of("email", email, "code", "K7M4QX"));
		assertEquals(400, noPassword.status());
		// 없는 이메일 + 코드는 다른 실패와 같은 410(가입 여부를 드러내지 않음).
		var unknown = api.post("/auth/password-reset/validate", Map.of("email", email, "code", "K7M4QX"));
		assertEquals(410, unknown.status());
		assertEquals("RESET_TOKEN_INVALID", unknown.body().get("code").asString());
		var unknownConfirm = api.post("/auth/password-reset/confirm",
			Map.of("email", email, "code", "K7M4QX", "new_password", "synthetic-password-9"));
		assertEquals(410, unknownConfirm.status());
		// 가입 인증 확인은 MailToken 그대로: token이 없으면 400.
		var verification = api.post("/auth/email-verification/confirm", Map.of());
		assertEquals(400, verification.status());
		assertEquals("INVALID_CONTRACT", verification.body().get("code").asString());
	}

	/**
	 * 출처 한도를 넘은 재설정 요청은 429와 {@code Retry-After}(남은 초, 1 이상 15분 이하, 계획 0101). 같은 출처(127.0.0.1)의
	 * 한도를 다 쓰므로 이 클래스에서 마지막에 돈다. 다른 시험이 먼저 쓴 몫이 있어도 한도 안에서 429에 닿는다.
	 */
	@Test
	@Order(Integer.MAX_VALUE)
	void rateLimitedResetRequestTellsTheSecondsLeft() throws Exception {
		var api = client();
		ApiClient.Response response = null;
		for (int i = 0; i <= LIMIT; i++) {
			response = api.post("/auth/password-reset/requests",
				Map.of("email", "limit-" + UUID.randomUUID() + "@example.invalid"));
			if (response.status() == 429) {
				break;
			}
			assertEquals(202, response.status());
		}
		assertEquals(429, response.status());
		assertEquals("RATE_LIMITED", response.body().get("code").asString());
		long seconds = Long.parseLong(response.header("Retry-After"));
		assertTrue(seconds >= 1 && seconds <= WINDOW_SECONDS, String.valueOf(seconds));
	}
}
