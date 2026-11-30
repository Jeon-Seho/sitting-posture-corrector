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
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import jakarta.mail.internet.MimeMessage;
import jakarta.mail.internet.MimeMultipart;

import tools.jackson.databind.ObjectMapper;

/**
 * 비밀번호 재설정(계획 0088·0101)을 켠 API를 실제 MySQL(V2.7 {@code password_reset_token}, V2.9 코드 칼럼)로 확인하는 통합 시험.
 * 2026-11-30부터 메일은 6자리 코드만 담고(링크 없음, 5분), 틀린 코드만 5번까지 센다.
 *
 * SMTP 대신 보낸 메일을 대기열에 담는 발송기를 쓴다(실제 메일 도착은 운영 확인 몫). 계정·주소는 모두 합성이다.
 * 출처별 요청 제한(15분에 5번)은 이 시험 문맥 전체가 127.0.0.1 하나로 나눠 쓰므로, 재설정 요청 경로는
 * {@link #mailedCodeResetsOnceAndEndsLogins} 한 곳에서만 부른다.
 * 실행: {@code backend/gradlew -p backend build -Pmysql-integration}(backend/README.md).
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {"server.address=127.0.0.1",
	"posegood.auth.password-reset.enabled=true",
	"posegood.auth.mail-from=no-reply@example.test",
	"spring.mail.host=smtp.example.invalid"})
@EnabledIfSystemProperty(named = "posegood.mysql.integration", matches = "true")
class PasswordResetMySqlIntegrationTest {
	private static final ObjectMapper MAPPER = new ObjectMapper();
	/** 메일의 코드 줄: 31자 글자(0·O·1·I·L 없음) 3자 + {@code -} + 3자(계획 0101). */
	private static final Pattern CODE = Pattern.compile(
		"(?m)^([23456789ABCDEFGHJKMNPQRSTUVWXYZ]{3})-([23456789ABCDEFGHJKMNPQRSTUVWXYZ]{3})$");
	private static final LinkedBlockingQueue<MimeMessage> OUTBOX = new LinkedBlockingQueue<>();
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
				public void send(MimeMessage message) {
					OUTBOX.add(message);
				}

				@Override
				public void send(MimeMessage... messages) {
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

	private ApiClient.Response validateCode(String email, String code) throws Exception {
		return client().post("/auth/password-reset/validate",
			MAPPER.createObjectNode().put("email", email).put("code", code));
	}

	private ApiClient.Response confirmCode(String email, String code, String password) throws Exception {
		return client().post("/auth/password-reset/confirm",
			MAPPER.createObjectNode().put("email", email).put("code", code).put("new_password", password));
	}

	/**
	 * 메일은 응답 뒤 작업 스레드가 보낸다: 받는 사람을 확인하고 코드({@code -} 뺀 값)를 꺼낸다.
	 * 메일에는 {@code XXX-XXX} 코드 한 줄만 있고 링크·토큰·비밀번호는 없다(11/30).
	 */
	private static String nextMail(String to) throws Exception {
		var mail = OUTBOX.poll(10, TimeUnit.SECONDS);
		assertNotNull(mail, "reset mail was not sent");
		assertEquals(to, mail.getAllRecipients()[0].toString());
		assertEquals("no-reply@example.test", mail.getFrom()[0].toString());
		var alternatives = (MimeMultipart)mail.getContent();
		String text = (String)alternatives.getBodyPart(0).getContent();
		assertFalse(text.contains("http"), "mail must not carry a link");
		assertFalse(text.contains("#password-reset"), "mail must not carry a link");
		assertFalse(Pattern.compile("[A-Za-z0-9_-]{43}").matcher(text).find(), "mail must not carry a link token");
		var line = CODE.matcher(text);
		assertTrue(line.find(), "mail has no XXX-XXX code");
		String code = line.group(1) + line.group(2);
		assertFalse(line.find(), "mail has one code");
		assertTrue(text.contains("유효 시간 5분") && text.contains("5번 틀리면 새 코드가 필요해요."));
		assertFalse(text.contains("synthetic-password"), "mail must not carry a password");
		return code;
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

	/** 그 계정의 재설정 행 수와 아직 쓸 수 있는(consumed_at NULL) 수. */
	private int[] rows(long owner) throws SQLException {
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
	void mailedCodeResetsOnceAndEndsLogins() throws Exception {
		String first = email();
		String second = email();
		assertEquals(200, client().register(first).status());
		var stale = client();
		assertEquals(200, stale.login(first, "synthetic-password-1").status());
		var other = client();
		assertEquals(200, other.register(second).status());
		long firstId = userId(first);
		long secondId = userId(second);

		// ① 가입한 주소: 202 뒤 메일 한 통. DB에는 코드 원문이 아니라 SHA-256(token_hash + ":" + 코드)만, 수명 5분.
		assertEquals(202, requestReset(first).status());
		String code = nextMail(first);
		try (var connection = database.connect();
			var query = connection.prepareStatement(
				"SELECT token_hash,issued_at,expires_at,consumed_at,code_hash,attempt_count FROM password_reset_token"
					+ " WHERE user_account_id=?")) {
			query.setLong(1, firstId);
			var row = query.executeQuery();
			assertTrue(row.next());
			String tokenHash = row.getString(1);
			assertTrue(tokenHash.matches("[0-9a-f]{64}"), tokenHash);
			assertEquals(Json.sha256((tokenHash + ":" + code).getBytes(StandardCharsets.UTF_8)), row.getString(5));
			assertEquals(0, row.getInt(6));
			var issued = row.getObject(2, LocalDateTime.class);
			var expires = row.getObject(3, LocalDateTime.class);
			assertEquals(Duration.ofMinutes(5), Duration.between(issued, expires));
			// 발급 시각은 KST로 저장된다(9시간 어긋나지 않음).
			assertTrue(Duration.between(issued, KstTime.now()).abs().compareTo(Duration.ofMinutes(1)) < 0);
			assertNull(row.getObject(4));
			assertFalse(row.next());
		}

		// ② 없는 주소와 ③ 60초 안의 재요청도 같은 202지만 메일·행은 없다. 작업 스레드는 하나(순서대로)라서
		// ④ 다른 계정의 메일이 도착하면 앞의 두 요청은 이미 처리됐다.
		String unknown = email();
		assertEquals(202, requestReset(unknown).status());
		assertEquals(202, requestReset(first).status());
		assertEquals(202, requestReset(second).status());
		String secondCode = nextMail(second);
		assertTrue(OUTBOX.isEmpty());
		assertEquals(1, rows(firstId)[0]);

		// ⑤ 출처 한도: 15분에 5번까지, 여섯 번째는 429와 남은 초(Retry-After, 계획 0101).
		assertEquals(202, requestReset(unknown).status());
		var limited = requestReset(unknown);
		assertEquals(429, limited.status());
		assertEquals("RATE_LIMITED", limited.body().get("code").asString());
		long seconds = Long.parseLong(limited.header("Retry-After"));
		assertTrue(seconds >= 1 && seconds <= 900, String.valueOf(seconds));

		// 비밀번호 규칙을 어기면 400이고 행은 그대로 남는다.
		assertEquals(400, confirmCode(first, code, "short").status());
		assertEquals(1, rows(firstId)[1]);
		// 완료: 204, 행 소비, 모든 로그인 철회, 자동 로그인 없음.
		var done = confirmCode(first, code, "synthetic-password-2");
		assertEquals(204, done.status());
		assertNull(done.body());
		assertEquals(0, rows(firstId)[1]);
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
		// 같은 코드는 한 번만: 다시 쓰면 410.
		assertEquals(410, confirmCode(first, code, "synthetic-password-3").status());
		assertEquals(401, client().login(first, "synthetic-password-1").status());
		assertEquals(200, client().login(first, "synthetic-password-2").status());

		// 비밀번호를 직접 바꾸면 남아 있던 재설정 코드도 무효(LoginsRemoved).
		assertEquals(1, rows(secondId)[1]);
		var change = MAPPER.createObjectNode()
			.put("current_password", "synthetic-password-1")
			.put("new_password", "synthetic-password-2");
		assertEquals(204, other.put("/auth/password", change).status());
		assertEquals(0, rows(secondId)[1]);
		assertEquals(410, confirmCode(second, secondCode, "synthetic-password-3").status());
		assertEquals(200, client().login(second, "synthetic-password-2").status());
	}

	/**
	 * 메일 발급과 같게(이전 행 소비 → 코드 한 행) DB에 넣고 행 키 원문을 돌려준다({@code code}가 null이면 V2.8 API가 만든 옛
	 * 링크 행). 요청 경로는 출처 한도 때문에 {@link #mailedCodeResetsOnceAndEndsLogins}에서만 부르므로 이렇게 행을 만든다.
	 */
	private String issue(long owner, String code, LocalDateTime issuedAt, LocalDateTime expiresAt) throws SQLException {
		String key = "key-" + UUID.randomUUID();
		String tokenHash = Json.sha256(key.getBytes(StandardCharsets.UTF_8));
		resets.consumeAll(owner, Instant.now());
		try (var connection = database.connect();
			var insert = connection.prepareStatement(
				"INSERT INTO password_reset_token (user_account_id,token_hash,code_hash,issued_at,expires_at)"
					+ " VALUES (?,?,?,?,?)")) {
			insert.setLong(1, owner);
			insert.setString(2, tokenHash);
			insert.setString(3,
				code == null ? null : Json.sha256((tokenHash + ":" + code).getBytes(StandardCharsets.UTF_8)));
			insert.setObject(4, issuedAt);
			insert.setObject(5, expiresAt);
			insert.executeUpdate();
		}
		return key;
	}

	private String issue(long owner, String code) throws SQLException {
		var now = KstTime.now();
		return issue(owner, code, now, now.plusMinutes(5));
	}

	/** 행 키로 찾은 행의 {attempt_count, 소비됨(1/0)}. */
	private int[] state(String key) throws SQLException {
		try (var connection = database.connect();
			var query = connection.prepareStatement(
				"SELECT attempt_count,consumed_at IS NOT NULL FROM password_reset_token WHERE token_hash=?")) {
			query.setString(1, Json.sha256(key.getBytes(StandardCharsets.UTF_8)));
			var row = query.executeQuery();
			assertTrue(row.next());
			return new int[] {row.getInt(1), row.getInt(2)};
		}
	}

	/** 저장한 KST 만료 시각을 그대로 비교한다: 발급 5분이 지난 코드는 410, 남은 코드는 성공. 시간대가 어긋나면 둘 중 하나가 틀린다. */
	@Test
	void storedKstExpiryIsHonoured() throws Exception {
		String email = email();
		assertEquals(200, client().register(email).status());
		long owner = userId(email);
		var now = KstTime.now();
		String expired = issue(owner, "K7M4QX", now.minusMinutes(6), now.minusMinutes(1));
		assertEquals(410, validateCode(email, "K7M4QX").status());
		assertEquals(410, confirmCode(email, "K7M4QX", "synthetic-password-2").status());
		assertArrayEquals(new int[] {0, 0}, state(expired));
		issue(owner, "PQR234", now.minusMinutes(4), now.plusMinutes(1));
		assertEquals(204, confirmCode(email, "PQR234", "synthetic-password-2").status());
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
	 * 저장소 {@code miss}(계획 0101, 11/30): 틀린 코드를 한 문장으로 세고 5번째에 같은 문장에서 소비한다. SET 순서 때문에
	 * 4번째까지는 소비하지 않고 5번째에 소비해야 한다. 동시에 틀려도 5를 넘지 않는다. V2.8 API가 만든 행은 code_hash가 NULL이다.
	 */
	@Test
	void missesAreCountedAtomicallyAndTheFifthConsumes() throws Exception {
		String email = email();
		assertEquals(200, client().register(email).status());
		long owner = userId(email);
		Instant now = Instant.now();
		Instant expires = now.plus(Duration.ofMinutes(5));

		String oldHash = Json.sha256(("v28-" + UUID.randomUUID()).getBytes(StandardCharsets.UTF_8));
		resets.insert(owner, oldHash, null, now.minusSeconds(60), expires);
		var linkOnly = resets.findLive(owner, now);
		assertEquals(oldHash, linkOnly.tokenHash());
		assertNull(linkOnly.codeHash());

		String tokenHash = Json.sha256(("key-" + UUID.randomUUID()).getBytes(StandardCharsets.UTF_8));
		String codeHash = Json.sha256((tokenHash + ":K7M4QX").getBytes(StandardCharsets.UTF_8));
		resets.insert(owner, tokenHash, codeHash, now, expires);
		var live = resets.findLive(owner, now);
		assertEquals(owner, live.owner());
		assertEquals(tokenHash, live.tokenHash());
		assertEquals(codeHash, live.codeHash());
		assertEquals(0, attemptCount(live.id()));
		assertNull(resets.findLive(owner, expires.plusSeconds(1)));
		// 만료 뒤에는 세지 않는다.
		assertEquals(0, resets.miss(live.id(), expires.plusSeconds(1), 5));

		// 4번째까지는 소비하지 않는다(SET에서 consumed_at을 attempt_count보다 먼저 계산).
		for (int i = 1; i <= 4; i++) {
			assertEquals(1, resets.miss(live.id(), now, 5));
			assertEquals(i, attemptCount(live.id()));
			assertEquals(live.id(), resets.findLive(owner, now).id());
		}
		// 5번째에 같은 문장에서 소비, 그 뒤로는 0행이고 완료 소비도 0.
		assertEquals(1, resets.miss(live.id(), now, 5));
		assertEquals(5, attemptCount(live.id()));
		assertEquals(0, resets.miss(live.id(), now, 5));
		assertEquals(5, attemptCount(live.id()));
		assertEquals(0, resets.consume(live.id(), now));
		// 살아 있는 최신 행은 이제 옛 링크 행이다(코드로는 쓸 수 없음).
		assertEquals(linkOnly.id(), resets.findLive(owner, now).id());

		// 새 행에 동시에 12번 틀림: 성공한 UPDATE는 정확히 5번, 5에서 멈추고 소비됨.
		String racedHash = Json.sha256(("race-" + UUID.randomUUID()).getBytes(StandardCharsets.UTF_8));
		resets.consumeAll(owner, now);
		resets.insert(owner, racedHash, Json.sha256((racedHash + ":K7M4QX").getBytes(StandardCharsets.UTF_8)),
			now, expires);
		var raced = resets.findLive(owner, now);
		var pool = Executors.newFixedThreadPool(12);
		try {
			var start = new CountDownLatch(1);
			var results = new ArrayList<Future<Integer>>();
			for (int i = 0; i < 12; i++) {
				results.add(pool.submit(() -> {
					start.await();
					return resets.miss(raced.id(), now, 5);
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
		assertEquals(5, attemptCount(raced.id()));
		assertNull(resets.findLive(owner, now));
		assertEquals(0, resets.consume(raced.id(), now));
	}

	/** 섞인 입력으로 코드 validate → confirm: 맞은 확인은 세지 않는다(0번), 새 비밀번호로 로그인, 같은 코드는 이제 410. */
	@Test
	void codeResetsWithMixedInputWithoutCounting() throws Exception {
		String email = email();
		assertEquals(200, client().register(email).status());
		var stale = client();
		assertEquals(200, stale.login(email, "synthetic-password-1").status());
		String key = issue(userId(email), "K7M4QX");

		assertEquals(204, validateCode(email, "k7m-4qx").status());
		assertEquals(204, validateCode(email, "K7M4QX").status());
		assertArrayEquals(new int[] {0, 0}, state(key));
		var done = confirmCode(email, " K7M 4QX ", "synthetic-password-2");
		assertEquals(204, done.status());
		assertNull(done.body());
		assertArrayEquals(new int[] {0, 1}, state(key));
		assertEquals(401, stale.refresh().status());
		assertEquals(401, client().login(email, "synthetic-password-1").status());
		assertEquals(200, client().login(email, "synthetic-password-2").status());
		assertEquals(410, validateCode(email, "K7M4QX").status());
	}

	/** 틀린 코드 5번 → 5번째에 행 소비, 그 뒤 맞는 코드도 410. 형식이 틀린 코드는 세지 않는다. */
	@Test
	void fiveWrongCodesInvalidateTheCode() throws Exception {
		String email = email();
		assertEquals(200, client().register(email).status());
		String key = issue(userId(email), "K7M4QX");

		assertEquals(410, validateCode(email, "K7M4Q").status());
		assertEquals(410, validateCode(email, "K7M4QO").status());
		assertArrayEquals(new int[] {0, 0}, state(key));
		for (int i = 1; i <= 4; i++) {
			var wrong = validateCode(email, "AAAAAA");
			assertEquals(410, wrong.status());
			assertEquals("RESET_TOKEN_INVALID", wrong.body().get("code").asString());
			assertArrayEquals(new int[] {i, 0}, state(key));
		}
		assertEquals(410, confirmCode(email, "AAAAAA", "synthetic-password-2").status());
		assertArrayEquals(new int[] {5, 1}, state(key));
		assertEquals(410, validateCode(email, "K7M4QX").status());
		assertEquals(410, confirmCode(email, "K7M4QX", "synthetic-password-2").status());
		assertEquals(200, client().login(email, "synthetic-password-1").status());
	}

	/** 11/30 바꾼 점: 틀린 4번 뒤 맞는 validate와 confirm은 모두 된다(전에는 저장에서 410). */
	@Test
	void fourWrongThenRightCodeStillResets() throws Exception {
		String email = email();
		assertEquals(200, client().register(email).status());
		String key = issue(userId(email), "K7M4QX");
		for (int i = 0; i < 4; i++) {
			assertEquals(410, validateCode(email, "AAAAAA").status());
		}
		assertEquals(204, validateCode(email, "K7M4QX").status());
		assertEquals(204, confirmCode(email, "K7M4QX", "synthetic-password-2").status());
		assertArrayEquals(new int[] {4, 1}, state(key));
		assertEquals(200, client().login(email, "synthetic-password-2").status());
	}

	/** 없는 이메일은 어떤 행도 세지 않는다. B 이메일 + A의 코드는 410이고 B의 행만 1 늘어난다. */
	@Test
	void codeIsCheckedOnlyAgainstThatEmailsLatestRow() throws Exception {
		String first = email();
		String second = email();
		assertEquals(200, client().register(first).status());
		assertEquals(200, client().register(second).status());
		String firstKey = issue(userId(first), "K7M4QX");
		String secondKey = issue(userId(second), "PQR234");

		assertEquals(410, validateCode(email(), "K7M4QX").status());
		assertArrayEquals(new int[] {0, 0}, state(firstKey));
		assertArrayEquals(new int[] {0, 0}, state(secondKey));
		assertEquals(410, validateCode(second, "K7M4QX").status());
		assertArrayEquals(new int[] {0, 0}, state(firstKey));
		assertArrayEquals(new int[] {1, 0}, state(secondKey));
		assertEquals(204, validateCode(first, "K7M4QX").status());
	}

	/**
	 * 새 메일 뒤 이전 코드는 410(새 행의 틀린 코드로 1번 셈). 옛 링크 행(code_hash NULL, V2.8 API)은 코드로 세지 않고 410이며,
	 * 없앤 링크 본문({@code token})은 400이다.
	 */
	@Test
	void newMailAndLinkOnlyRows() throws Exception {
		String email = email();
		assertEquals(200, client().register(email).status());
		long owner = userId(email);
		issue(owner, "K7M4QX");
		String newer = issue(owner, "PQR234");
		assertEquals(410, validateCode(email, "K7M4QX").status());
		assertEquals(204, validateCode(email, "PQR234").status());
		assertArrayEquals(new int[] {1, 0}, state(newer));

		String linkOnly = issue(owner, null);
		assertEquals(410, validateCode(email, "PQR234").status());
		assertArrayEquals(new int[] {0, 0}, state(linkOnly));
		var link = client().post("/auth/password-reset/validate", MAPPER.createObjectNode().put("token", linkOnly));
		assertEquals(400, link.status());
		assertEquals("INVALID_CONTRACT", link.body().get("code").asString());
	}

	/** 코드 confirm에서 기존 비밀번호와 같으면 400, 소비는 롤백되어 다시 하면 204. 맞은 코드라 세지 않는다. */
	@Test
	void reusedPasswordByCodeCanBeRetried() throws Exception {
		String email = email();
		assertEquals(200, client().register(email).status());
		String key = issue(userId(email), "K7M4QX");
		var reused = confirmCode(email, "K7M4QX", "synthetic-password-1");
		assertEquals(400, reused.status());
		assertEquals("PASSWORD_REUSED", reused.body().get("code").asString());
		assertArrayEquals(new int[] {0, 0}, state(key));
		assertEquals(400, confirmCode(email, "K7M4QX", "short").status());
		assertArrayEquals(new int[] {0, 0}, state(key));
		assertEquals(204, confirmCode(email, "K7M4QX", "synthetic-password-2").status());
		assertArrayEquals(new int[] {0, 1}, state(key));
		assertEquals(200, client().login(email, "synthetic-password-2").status());
	}
}
