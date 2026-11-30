package org.posegood.api.it;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.charset.StandardCharsets;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.posegood.api.account.PasswordResetRepository;
import org.posegood.api.common.Json;
import org.posegood.api.common.KstTime;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import tools.jackson.databind.ObjectMapper;

/**
 * 비밀번호 재설정(계획 0088)을 켠 API를 실제 MySQL(V2.7 {@code password_reset_token}, V2.9 코드 칼럼)로 확인하는 통합 시험.
 *
 * SMTP 대신 보낸 메일을 대기열에 담는 발송기를 쓴다(실제 메일 도착은 운영 확인 몫). 계정·주소는 모두 합성이다.
 * 출처별 요청 제한(15분에 5번)은 이 시험 문맥 전체가 127.0.0.1 하나로 나눠 쓰므로, 재설정 요청 경로는
 * {@link #mailedLinkResetsOnceAndEndsLogins} 한 곳에서만 부른다.
 * 실행: {@code backend/gradlew -p backend build -Pmysql-integration}(backend/README.md).
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {"server.address=127.0.0.1",
	"posegood.auth.password-reset.enabled=true",
	"posegood.auth.app-url=" + PasswordResetMySqlIntegrationTest.APP_URL,
	"posegood.auth.mail-from=no-reply@example.test",
	"spring.mail.host=smtp.example.invalid"})
@EnabledIfSystemProperty(named = "posegood.mysql.integration", matches = "true")
class PasswordResetMySqlIntegrationTest {
	static final String APP_URL = "https://app.example.test/";
	private static final ObjectMapper MAPPER = new ObjectMapper();
	private static final Pattern LINK = Pattern.compile(
		Pattern.quote(APP_URL) + "#password-reset\\?token=([A-Za-z0-9_-]{43})");
	/** 메일의 코드 줄: 31자 글자(0·O·1·I·L 없음) 3자 + {@code -} + 3자(계획 0101). */
	private static final Pattern CODE = Pattern.compile(
		"(?m)^([23456789ABCDEFGHJKMNPQRSTUVWXYZ]{3})-([23456789ABCDEFGHJKMNPQRSTUVWXYZ]{3})$");
	private static final LinkedBlockingQueue<SimpleMailMessage> OUTBOX = new LinkedBlockingQueue<>();
	private static DisposableDatabase database;
	private static SyntheticInference inference;

	@LocalServerPort
	int port;

	@Autowired
	PasswordResetRepository resets;

	/** 보낸 메일을 {@link #OUTBOX}에 담는다. 기본 SMTP 발송기는 이 빈이 있으면 만들어지지 않는다. */
	@TestConfiguration
	static class CapturedMail {
		@Bean
		@Primary
		JavaMailSender capturingMailSender() {
			return new JavaMailSenderImpl() {
				@Override
				public void send(SimpleMailMessage message) {
					OUTBOX.add(new SimpleMailMessage(message));
				}

				@Override
				public void send(SimpleMailMessage... messages) {
					for (var message : messages) {
						send(message);
					}
				}
			};
		}
	}

	@DynamicPropertySource
	static void properties(DynamicPropertyRegistry registry) throws Exception {
		database = DisposableDatabase.create();
		inference = new SyntheticInference();
		registry.add("spring.datasource.url", database::url);
		registry.add("spring.datasource.username", database::user);
		registry.add("spring.datasource.password", database::password);
		registry.add("posegood.inference-url", inference::url);
	}

	@AfterAll
	static void cleanup() throws Exception {
		if (inference != null) {
			inference.close();
		}
		if (database != null) {
			database.close();
		}
	}

	private ApiClient client() {
		return new ApiClient("http://127.0.0.1:" + port);
	}

	private static String email() {
		return "reset-" + UUID.randomUUID() + "@example.invalid";
	}

	private ApiClient.Response requestReset(String email) throws Exception {
		return client().post("/auth/password-reset/requests", MAPPER.createObjectNode().put("email", email));
	}

	private ApiClient.Response confirm(String token, String password) throws Exception {
		return client().post("/auth/password-reset/confirm",
			MAPPER.createObjectNode().put("token", token).put("new_password", password));
	}

	/** 메일 한 통의 링크 토큰과 6자리 코드({@code -} 뺀 값). */
	private record Mailed(String token, String code) {
	}

	/**
	 * 메일은 응답 뒤 작업 스레드가 보낸다: 받는 사람을 확인하고 링크의 토큰과 코드를 꺼낸다.
	 * 토큰은 링크 안에만 한 번 나오고(따로 잘라 붙이지 않음), 코드는 {@code XXX-XXX} 한 줄이다.
	 */
	private static Mailed nextMail(String to) throws InterruptedException {
		var mail = OUTBOX.poll(10, TimeUnit.SECONDS);
		assertNotNull(mail, "reset mail was not sent");
		assertEquals(to, mail.getTo()[0]);
		assertEquals("no-reply@example.test", mail.getFrom());
		String text = mail.getText();
		var link = LINK.matcher(text);
		assertTrue(link.find(), "mail has no reset link");
		String token = link.group(1);
		assertEquals(text.indexOf(token), text.lastIndexOf(token), "token must appear only inside the link");
		var code = CODE.matcher(text);
		assertTrue(code.find(), "mail has no XXX-XXX code");
		assertTrue(text.contains("이메일과 아래 코드를 입력해 주세요(30분, 5번까지)."));
		assertFalse(text.contains("synthetic-password"), "mail must not carry a password");
		return new Mailed(token, code.group(1) + code.group(2));
	}

	private long userId(String email) throws SQLException {
		try (var connection = database.connect();
			var query = connection.prepareStatement("SELECT user_account_id FROM user_account WHERE login_email=?")) {
			query.setString(1, email);
			var row = query.executeQuery();
			assertTrue(row.next());
			return row.getLong(1);
		}
	}

	/** 그 계정의 재설정 토큰 수와 아직 쓸 수 있는(consumed_at NULL) 수. */
	private int[] tokens(long owner) throws SQLException {
		try (var connection = database.connect();
			var query = connection.prepareStatement(
				"SELECT COUNT(*),COALESCE(SUM(consumed_at IS NULL),0) FROM password_reset_token"
					+ " WHERE user_account_id=?")) {
			query.setLong(1, owner);
			var row = query.executeQuery();
			assertTrue(row.next());
			return new int[] {row.getInt(1), row.getInt(2)};
		}
	}

	@Test
	void mailedLinkResetsOnceAndEndsLogins() throws Exception {
		String first = email();
		String second = email();
		assertEquals(200, client().register(first).status());
		var stale = client();
		assertEquals(200, stale.login(first, "synthetic-password-1").status());
		var other = client();
		assertEquals(200, other.register(second).status());
		long firstId = userId(first);
		long secondId = userId(second);

		// ① 가입한 주소: 202 뒤 메일 한 통. DB에는 원문이 아니라 SHA-256만, 수명 30분.
		assertEquals(202, requestReset(first).status());
		var mailed = nextMail(first);
		String token = mailed.token();
		try (var connection = database.connect();
			var query = connection.prepareStatement(
				"SELECT token_hash,issued_at,expires_at,consumed_at,code_hash,attempt_count FROM password_reset_token"
					+ " WHERE user_account_id=?")) {
			query.setLong(1, firstId);
			var row = query.executeQuery();
			assertTrue(row.next());
			String tokenHash = Json.sha256(token.getBytes(StandardCharsets.UTF_8));
			assertEquals(tokenHash, row.getString(1));
			// 코드도 원문이 아니라 SHA-256(token_hash + ":" + 코드)만(계획 0101), 시도는 0.
			assertEquals(Json.sha256((tokenHash + ":" + mailed.code()).getBytes(StandardCharsets.UTF_8)),
				row.getString(5));
			assertEquals(0, row.getInt(6));
			var issued = row.getObject(2, LocalDateTime.class);
			var expires = row.getObject(3, LocalDateTime.class);
			assertEquals(Duration.ofMinutes(30), Duration.between(issued, expires));
			// 발급 시각은 KST로 저장된다(9시간 어긋나지 않음).
			assertTrue(Duration.between(issued, KstTime.now()).abs().compareTo(Duration.ofMinutes(1)) < 0);
			assertNull(row.getObject(4));
			assertFalse(row.next());
		}

		// ② 없는 주소와 ③ 60초 안의 재요청도 같은 202지만 메일·토큰은 없다. 작업 스레드는 하나(순서대로)라서
		// ④ 다른 계정의 메일이 도착하면 앞의 두 요청은 이미 처리됐다.
		String unknown = email();
		assertEquals(202, requestReset(unknown).status());
		assertEquals(202, requestReset(first).status());
		assertEquals(202, requestReset(second).status());
		String secondToken = nextMail(second).token();
		assertTrue(OUTBOX.isEmpty());
		assertEquals(1, tokens(firstId)[0]);

		// ⑤ 출처 한도: 15분에 5번까지, 여섯 번째는 429.
		assertEquals(202, requestReset(unknown).status());
		assertEquals(429, requestReset(unknown).status());

		// 비밀번호 규칙을 어기면 400이고 토큰은 그대로 남는다.
		assertEquals(400, confirm(token, "short").status());
		assertEquals(1, tokens(firstId)[1]);
		// 완료: 204, 토큰 소비, 모든 로그인 철회, 자동 로그인 없음.
		var done = confirm(token, "synthetic-password-2");
		assertEquals(204, done.status());
		assertNull(done.body());
		assertEquals(0, tokens(firstId)[1]);
		try (var connection = database.connect();
			var query = connection.prepareStatement(
				"SELECT COUNT(*),SUM(revoked_at IS NULL) FROM refresh_token WHERE user_account_id=?")) {
			query.setLong(1, firstId);
			var row = query.executeQuery();
			assertTrue(row.next());
			assertTrue(row.getInt(1) >= 2);
			assertEquals(0, row.getInt(2));
		}
		assertEquals(401, stale.refresh().status());
		// 같은 링크는 한 번만: 다시 쓰면 410.
		assertEquals(410, confirm(token, "synthetic-password-3").status());
		assertEquals(401, client().login(first, "synthetic-password-1").status());
		assertEquals(200, client().login(first, "synthetic-password-2").status());

		// 비밀번호를 직접 바꾸면 남아 있던 재설정 링크도 무효(LoginsRemoved).
		assertEquals(1, tokens(secondId)[1]);
		var change = MAPPER.createObjectNode()
			.put("current_password", "synthetic-password-1")
			.put("new_password", "synthetic-password-2");
		assertEquals(204, other.put("/auth/password", change).status());
		assertEquals(0, tokens(secondId)[1]);
		assertEquals(410, confirm(secondToken, "synthetic-password-3").status());
		assertEquals(200, client().login(second, "synthetic-password-2").status());
	}

	/** 저장한 KST 만료 시각을 그대로 비교한다: 지난 링크는 410, 남은 링크는 성공. 시간대가 어긋나면 둘 중 하나가 틀린다. */
	@Test
	void storedKstExpiryIsHonoured() throws Exception {
		String email = email();
		assertEquals(200, client().register(email).status());
		long owner = userId(email);
		String expired = "expired-" + UUID.randomUUID();
		String live = "live-" + UUID.randomUUID();
		var now = KstTime.now();
		try (var connection = database.connect();
			var insert = connection.prepareStatement(
				"INSERT INTO password_reset_token (user_account_id,token_hash,issued_at,expires_at)"
					+ " VALUES (?,?,?,?)")) {
			insert.setLong(1, owner);
			insert.setString(2, Json.sha256(expired.getBytes(StandardCharsets.UTF_8)));
			insert.setObject(3, now.minusMinutes(31));
			insert.setObject(4, now.minusMinutes(1));
			insert.executeUpdate();
			insert.setString(2, Json.sha256(live.getBytes(StandardCharsets.UTF_8)));
			insert.setObject(3, now.minusMinutes(25));
			insert.setObject(4, now.plusMinutes(5));
			insert.executeUpdate();
		}
		assertEquals(410, confirm(expired, "synthetic-password-2").status());
		assertEquals(410, confirm("never-issued-" + UUID.randomUUID(), "synthetic-password-2").status());
		assertEquals(204, confirm(live, "synthetic-password-2").status());
		assertEquals(200, client().login(email, "synthetic-password-2").status());
	}

	private int attemptCount(long id) throws SQLException {
		try (var connection = database.connect();
			var query = connection.prepareStatement(
				"SELECT attempt_count FROM password_reset_token WHERE password_reset_token_id=?")) {
			query.setLong(1, id);
			var row = query.executeQuery();
			assertTrue(row.next());
			return row.getInt(1);
		}
	}

	/**
	 * V2.9(계획 0101) 저장소: 코드 해시를 같은 행에 넣고, 그 계정의 살아 있는 최신 행을 찾고, 시도를 원자적으로 5번까지만 세고,
	 * 5번에 닿은 행만 소비한다(링크도 함께 무효). V2.8 API가 만든 행은 code_hash가 NULL이다.
	 */
	@Test
	void codeAttemptsAreCountedAtomically() throws Exception {
		String email = email();
		assertEquals(200, client().register(email).status());
		long owner = userId(email);
		Instant now = Instant.now();
		Instant expires = now.plus(Duration.ofMinutes(30));

		String oldHash = Json.sha256(("v28-" + UUID.randomUUID()).getBytes(StandardCharsets.UTF_8));
		resets.insert(owner, oldHash, null, now.minusSeconds(60), expires);
		var linkOnly = resets.findLive(owner, now);
		assertEquals(oldHash, linkOnly.tokenHash());
		assertNull(linkOnly.codeHash());

		String tokenHash = Json.sha256(("tok-" + UUID.randomUUID()).getBytes(StandardCharsets.UTF_8));
		String codeHash = Json.sha256((tokenHash + ":K7M4QX").getBytes(StandardCharsets.UTF_8));
		resets.insert(owner, tokenHash, codeHash, now, expires);
		var live = resets.findLive(owner, now);
		assertEquals(owner, live.owner());
		assertEquals(tokenHash, live.tokenHash());
		assertEquals(codeHash, live.codeHash());
		assertEquals(0, attemptCount(live.id()));
		assertNull(resets.findLive(owner, expires.plusSeconds(1)));

		// 아직 5번에 닿지 않은 행은 소비하지 않는다.
		assertEquals(0, resets.exhaust(live.id(), now, 5));

		// 같은 행에 동시에 12번: 성공한 UPDATE는 정확히 5번.
		var pool = Executors.newFixedThreadPool(12);
		try {
			var start = new CountDownLatch(1);
			var results = new ArrayList<Future<Integer>>();
			for (int i = 0; i < 12; i++) {
				results.add(pool.submit(() -> {
					start.await();
					return resets.attempt(live.id(), now, 5);
				}));
			}
			start.countDown();
			int counted = 0;
			for (var result : results) {
				counted += result.get(30, TimeUnit.SECONDS);
			}
			assertEquals(5, counted);
		} finally {
			pool.shutdownNow();
		}
		assertEquals(5, attemptCount(live.id()));
		assertEquals(0, resets.attempt(live.id(), now, 5));

		// 5번에 닿은 행은 한 번만 소비되고, 그 뒤 같은 행의 링크 소비도 0.
		assertEquals(1, resets.exhaust(live.id(), now, 5));
		assertEquals(0, resets.exhaust(live.id(), now, 5));
		assertEquals(0, resets.consume(live.id(), now));
		// 살아 있는 최신 행은 이제 링크 전용 행이다.
		assertEquals(linkOnly.id(), resets.findLive(owner, now).id());
	}

	private ApiClient.Response validateCode(String email, String code) throws Exception {
		return client().post("/auth/password-reset/validate",
			MAPPER.createObjectNode().put("email", email).put("code", code));
	}

	private ApiClient.Response confirmCode(String email, String code, String password) throws Exception {
		return client().post("/auth/password-reset/confirm",
			MAPPER.createObjectNode().put("email", email).put("code", code).put("new_password", password));
	}

	private ApiClient.Response validateLink(String token) throws Exception {
		return client().post("/auth/password-reset/validate", MAPPER.createObjectNode().put("token", token));
	}

	/**
	 * 메일 발급과 같게(이전 행 소비 → 링크+코드 한 행) DB에 넣고 링크 토큰을 돌려준다. 요청 경로는 출처 한도 때문에
	 * {@link #mailedLinkResetsOnceAndEndsLogins}에서만 부르므로, 코드 시험은 이렇게 행을 만든다.
	 */
	private String issue(long owner, String code) {
		String token = "tok-" + UUID.randomUUID();
		String tokenHash = Json.sha256(token.getBytes(StandardCharsets.UTF_8));
		Instant now = Instant.now();
		resets.consumeAll(owner, now);
		resets.insert(owner, tokenHash,
			code == null ? null : Json.sha256((tokenHash + ":" + code).getBytes(StandardCharsets.UTF_8)),
			now, now.plus(Duration.ofMinutes(30)));
		return token;
	}

	/** 링크 토큰으로 찾은 행의 {attempt_count, 소비됨(1/0)}. */
	private int[] state(String token) throws SQLException {
		try (var connection = database.connect();
			var query = connection.prepareStatement(
				"SELECT attempt_count,consumed_at IS NOT NULL FROM password_reset_token WHERE token_hash=?")) {
			query.setString(1, Json.sha256(token.getBytes(StandardCharsets.UTF_8)));
			var row = query.executeQuery();
			assertTrue(row.next());
			return new int[] {row.getInt(1), row.getInt(2)};
		}
	}

	/** 3-8 #1·#2: 섞인 입력으로 코드 validate → confirm, 시도 2번, 새 비밀번호로 로그인, 같은 메일의 링크는 이제 410. */
	@Test
	void codeResetsWithMixedInputUsingTwoAttempts() throws Exception {
		String email = email();
		assertEquals(200, client().register(email).status());
		var stale = client();
		assertEquals(200, stale.login(email, "synthetic-password-1").status());
		String token = issue(userId(email), "K7M4QX");

		assertEquals(204, validateCode(email, "k7m-4qx").status());
		assertArrayEquals(new int[] {1, 0}, state(token));
		var done = confirmCode(email, " K7M 4QX ", "synthetic-password-2");
		assertEquals(204, done.status());
		assertNull(done.body());
		assertArrayEquals(new int[] {2, 1}, state(token));
		assertEquals(401, stale.refresh().status());
		assertEquals(401, client().login(email, "synthetic-password-1").status());
		assertEquals(200, client().login(email, "synthetic-password-2").status());
		assertEquals(410, validateLink(token).status());
		assertEquals(410, validateCode(email, "K7M4QX").status());
	}

	/** 3-8 #3·#4: 틀린 코드 5번 → 5번째에 행 소비, 그 뒤 맞는 코드도 같은 메일의 링크도 410. 형식이 틀린 코드는 세지 않는다. */
	@Test
	void fiveWrongCodesInvalidateTheCodeAndTheLink() throws Exception {
		String email = email();
		assertEquals(200, client().register(email).status());
		String token = issue(userId(email), "K7M4QX");

		assertEquals(410, validateCode(email, "K7M4Q").status());
		assertEquals(410, validateCode(email, "K7M4QO").status());
		assertArrayEquals(new int[] {0, 0}, state(token));
		for (int i = 1; i <= 4; i++) {
			var wrong = validateCode(email, "AAAAAA");
			assertEquals(410, wrong.status());
			assertEquals("RESET_TOKEN_INVALID", wrong.body().get("code").asString());
			assertArrayEquals(new int[] {i, 0}, state(token));
		}
		assertEquals(410, confirmCode(email, "AAAAAA", "synthetic-password-2").status());
		assertArrayEquals(new int[] {5, 1}, state(token));
		assertEquals(410, validateCode(email, "K7M4QX").status());
		assertEquals(410, validateLink(token).status());
		assertEquals(410, confirm(token, "synthetic-password-2").status());
		assertEquals(200, client().login(email, "synthetic-password-1").status());
	}

	/** 3-5 표: 틀린 4번 + 맞는 validate 1번이면 시도 5번을 다 써서 confirm은 410(새 메일 필요). 행은 소비되지 않아 링크는 된다. */
	@Test
	void fourWrongThenRightValidateLeavesNoAttemptForConfirm() throws Exception {
		String email = email();
		assertEquals(200, client().register(email).status());
		String token = issue(userId(email), "K7M4QX");
		for (int i = 0; i < 4; i++) {
			assertEquals(410, validateCode(email, "AAAAAA").status());
		}
		assertEquals(204, validateCode(email, "K7M4QX").status());
		assertEquals(410, confirmCode(email, "K7M4QX", "synthetic-password-2").status());
		assertArrayEquals(new int[] {5, 0}, state(token));
		assertEquals(204, validateLink(token).status());
	}

	/** 3-8 #5a·#5b: 없는 이메일은 어떤 행도 세지 않는다. B 이메일 + A의 코드는 410이고 B의 행만 1 늘어난다. */
	@Test
	void codeIsCheckedOnlyAgainstThatEmailsLatestRow() throws Exception {
		String first = email();
		String second = email();
		assertEquals(200, client().register(first).status());
		assertEquals(200, client().register(second).status());
		String firstToken = issue(userId(first), "K7M4QX");
		String secondToken = issue(userId(second), "PQR234");

		assertEquals(410, validateCode(email(), "K7M4QX").status());
		assertArrayEquals(new int[] {0, 0}, state(firstToken));
		assertArrayEquals(new int[] {0, 0}, state(secondToken));
		assertEquals(410, validateCode(second, "K7M4QX").status());
		assertArrayEquals(new int[] {0, 0}, state(firstToken));
		assertArrayEquals(new int[] {1, 0}, state(secondToken));
		assertEquals(204, validateCode(first, "K7M4QX").status());
	}

	/** 3-8 #6·#8: 새 메일 뒤 이전 코드는 410. 링크 전용 행(code_hash NULL, V2.8 API)은 링크로만 되고 코드로는 세지 않고 410. */
	@Test
	void newMailAndLinkOnlyRows() throws Exception {
		String email = email();
		assertEquals(200, client().register(email).status());
		long owner = userId(email);
		issue(owner, "K7M4QX");
		String newer = issue(owner, "PQR234");
		assertEquals(410, validateCode(email, "K7M4QX").status());
		assertEquals(204, validateCode(email, "PQR234").status());
		assertArrayEquals(new int[] {2, 0}, state(newer));

		String linkOnly = issue(owner, null);
		assertEquals(410, validateCode(email, "PQR234").status());
		assertArrayEquals(new int[] {0, 0}, state(linkOnly));
		assertEquals(204, validateLink(linkOnly).status());
	}

	/** 3-8 #10: 코드 confirm에서 기존 비밀번호와 같으면 400, 소비는 롤백되어 다시 하면 204. 시도 수는 되돌리지 않는다. */
	@Test
	void reusedPasswordByCodeCanBeRetried() throws Exception {
		String email = email();
		assertEquals(200, client().register(email).status());
		String token = issue(userId(email), "K7M4QX");
		var reused = confirmCode(email, "K7M4QX", "synthetic-password-1");
		assertEquals(400, reused.status());
		assertEquals("PASSWORD_REUSED", reused.body().get("code").asString());
		assertArrayEquals(new int[] {1, 0}, state(token));
		assertEquals(400, confirmCode(email, "K7M4QX", "short").status());
		assertArrayEquals(new int[] {1, 0}, state(token));
		assertEquals(204, confirmCode(email, "K7M4QX", "synthetic-password-2").status());
		assertArrayEquals(new int[] {2, 1}, state(token));
		assertEquals(200, client().login(email, "synthetic-password-2").status());
	}
}
