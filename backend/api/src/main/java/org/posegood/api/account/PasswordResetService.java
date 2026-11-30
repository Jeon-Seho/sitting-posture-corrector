package org.posegood.api.account;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

import org.posegood.api.common.ApiError;
import org.posegood.api.common.Json;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.util.UriComponentsBuilder;

import jakarta.annotation.PreDestroy;

/**
 * 비밀번호 재설정(일회용 링크 + 손으로 입력하는 6자리 코드). 비밀번호를 메일로 보내거나 임시 비밀번호를 만들지 않는다.
 *
 * <ul>
 * <li>요청: 가입 여부와 관계없이 같은 응답(202)을 바로 준다. 계정 확인·토큰 발급·메일 발송은 응답 뒤 별도 스레드에서 해
 * 응답 시간으로도 가입 여부가 드러나지 않게 한다. 출처별 제한({@link RequestLimiter})과 계정별 재발송 간격을 둔다.</li>
 * <li>토큰: 무작위 32바이트(base64url). DB에는 SHA-256만 두고, 새로 발급하면 이전 토큰은 무효다. 수명 30분(설정값).</li>
 * <li>코드(V2.9, 계획 0101): 같은 메일에 대문자+숫자 6자({@link #CODE_ALPHABET} 31자 중 고르게)를 함께 보낸다. DB에는
 * {@code SHA-256(token_hash + ":" + 코드)}만 둔다. 링크와 같은 행이라 수명·새 발급 때 무효·소비가 같다.</li>
 * <li>코드 확인: 이메일로 계정을 좁힌 뒤 그 계정의 살아 있는 최신 행 하나와 비교한다. 비교 전에 시도를 원자적으로 세어
 * (맞든 틀리든 1번, 행마다 {@link #MAX_ATTEMPTS}번) 5번째로 틀리면 그 행을 소비해 같은 메일의 링크도 무효로 한다.
 * 시도 수는 완료 트랜잭션 밖에서 먼저 커밋되어 비밀번호 재사용 등으로 롤백돼도 되돌리지 않는다.</li>
 * <li>완료: 토큰을 원자적으로 한 번만 소비하고 새 비밀번호(BCrypt)를 저장한 뒤 그 사용자의 모든 로그인을 끊는다
 * (refresh 토큰 철회 + 실시간 연결 닫기). 자동으로 로그인시키지 않는다.</li>
 * <li>비밀번호 변경·탈퇴·재설정으로 로그인이 끊기면({@link AccountService.LoginsRemoved}) 남은 재설정 토큰도 무효다.</li>
 * <li>비밀번호 없는 계정(소셜 전용)은 재설정 대상이 아니다. 요청은 같은 202지만 토큰·메일이 없고, 완료는 410이다.
 * 소셜 전용 계정에 비밀번호를 붙이는 길은 이메일 가입(계획 0096 BE 2단계)뿐이다.</li>
 * </ul>
 * {@code posegood.auth.password-reset.enabled=false}(기본)이면 경로는 404이고 표({@code password_reset_token})를 읽지 않는다.
 */
@Service
public class PasswordResetService {
	private static final Logger log = LoggerFactory.getLogger(PasswordResetService.class);
	private static final SecureRandom RANDOM = new SecureRandom();
	/** 코드 글자: 헷갈리는 0·O·1·I·L을 뺀 대문자+숫자 31자. FE·메일과 같은 약속이다. */
	static final String CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
	/** 저장·비교하는 코드 길이. 메일에는 가운데에 {@code -}를 넣어 보인다. */
	static final int CODE_LENGTH = 6;
	/** 메일(행) 하나에 코드를 확인할 수 있는 횟수. 맞은 시도도 센다(validate 1 + confirm 1 = 2). */
	static final int MAX_ATTEMPTS = 5;

	private final boolean enabled;
	private final PasswordResetRepository resets;
	private final AccountRepository accounts;
	private final AccountService accountService;
	private final RequestLimiter limiter;
	private final PasswordResetMailer mailer;
	private final UserLocks locks;
	private final TransactionTemplate tx;
	private final ApplicationEventPublisher events;
	private final String appUrl;
	private final Duration lifetime;
	private final Duration resendInterval;
	private final Clock clock;
	private final ExecutorService worker;

	@Autowired
	public PasswordResetService(
		@Value("${posegood.auth.password-reset.enabled:false}")
		boolean enabled,
		PasswordResetRepository resets,
		AccountRepository accounts,
		AccountService accountService,
		RequestLimiter limiter,
		PasswordResetMailer mailer,
		UserLocks locks,
		TransactionTemplate tx,
		ApplicationEventPublisher events,
		@Value("${posegood.auth.app-url:}")
		String appUrl,
		@Value("${posegood.auth.password-reset.lifetime:30m}")
		Duration lifetime,
		@Value("${posegood.auth.password-reset.resend-interval:60s}")
		Duration resendInterval) {
		this(new Settings(enabled, appUrl, lifetime, resendInterval), resets, accounts, accountService, limiter,
			mailer, locks, tx, events, Clock.systemUTC(),
			new ThreadPoolExecutor(1, 1, 0, TimeUnit.MILLISECONDS, new LinkedBlockingQueue<>(200)));
	}

	/** 설정값 묶음(시험에서 직접 만든다). */
	record Settings(boolean enabled, String appUrl, Duration lifetime, Duration resendInterval) {
	}

	PasswordResetService(
		Settings settings, PasswordResetRepository resets, AccountRepository accounts, AccountService accountService,
		RequestLimiter limiter, PasswordResetMailer mailer, UserLocks locks, TransactionTemplate tx,
		ApplicationEventPublisher events, Clock clock, ExecutorService worker) {
		this.enabled = settings.enabled();
		this.resets = resets;
		this.accounts = accounts;
		this.accountService = accountService;
		this.limiter = limiter;
		this.mailer = mailer;
		this.locks = locks;
		this.tx = tx;
		this.events = events;
		this.appUrl = settings.appUrl().strip();
		this.lifetime = settings.lifetime();
		this.resendInterval = settings.resendInterval();
		this.clock = clock;
		this.worker = worker;
		if (enabled) {
			if (!this.appUrl.startsWith("http")) {
				throw new IllegalStateException("posegood.auth.app-url must be an absolute app URL for password reset");
			}
			mailer.requireReady();
		}
	}

	@PreDestroy
	void stop() {
		worker.shutdown();
	}

	/**
	 * 재설정 메일 요청. 형식이 맞으면 결과와 관계없이 바로 돌아간다(202). 출처 한도를 넘으면 429.
	 *
	 * @param client 요청 출처(IP). 제한에만 쓰고 저장하지 않는다.
	 */
	public void request(String email, String client) {
		requireEnabled();
		String normalized = AccountService.normalize(email);
		if (normalized.length() > 254 || !normalized.matches("[^@\\s]+@[^@\\s]+")) {
			throw ApiError.badRequest("email is invalid");
		}
		if (!limiter.allow(client)) {
			throw new ApiError(429, "RATE_LIMITED", "too many requests; retry later");
		}
		try {
			worker.execute(() -> issue(normalized));
		} catch (RejectedExecutionException busy) {
			// 대기열이 가득 참: 응답은 같게 두고 이번 요청은 버린다(사용자는 다시 요청할 수 있다).
			log.warn("password reset queue is full; one request dropped");
		}
	}

	/**
	 * 응답 뒤에 실행: 계정 확인 → 재발송 간격 → 토큰 발급 → 메일. 실패는 기록만 한다(주소·링크는 남기지 않는다).
	 * 없는 계정·정상 상태가 아닌 계정·비밀번호 없는 계정(소셜 전용)에는 아무것도 보내지 않는다.
	 */
	void issue(String email) {
		try {
			var account = accounts.findEmail(email);
			if (account == null || !account.active() || !account.hasPassword()) {
				return;
			}
			Instant now = clock.instant();
			Instant last = resets.lastIssued(account.id());
			if (last != null && now.isBefore(last.plus(resendInterval))) {
				return;
			}
			String token = SocialPending.random();
			String tokenHash = hash(token);
			String code = newCode();
			tx.executeWithoutResult(status -> {
				resets.consumeAll(account.id(), now);
				resets.insert(account.id(), tokenHash, codeHash(tokenHash, code), now, now.plus(lifetime));
			});
			String link = UriComponentsBuilder.fromUriString(appUrl)
				.fragment("password-reset?token=" + token)
				.build()
				.toUriString();
			mailer.sendReset(account.email(), link, code, lifetime.toMinutes());
		} catch (RuntimeException failed) {
			log.warn("password reset mail was not sent ({})", failed.getClass().getSimpleName());
		}
	}

	/**
	 * 확인 본문(계획 0101): 링크 토큰이면 {@link #validate(String)}, 이메일+코드면 코드 확인. 그 밖의 조합은 400.
	 * 어느 쪽이든 소비하지 않는다.
	 */
	public void validate(AccountContracts.PasswordResetProof proof) {
		requireEnabled();
		if (linkProof(proof.token(), proof.email(), proof.code())) {
			validate(proof.token());
		} else {
			validateCode(proof.email(), proof.code());
		}
	}

	/** 완료 본문(계획 0101): 링크 토큰이면 {@link #confirm(String, String)}, 이메일+코드면 코드로 완료. 그 밖의 조합은 400. */
	public void confirm(AccountContracts.PasswordResetConfirm body) {
		requireEnabled();
		if (linkProof(body.token(), body.email(), body.code())) {
			confirm(body.token(), body.newPassword());
		} else {
			confirmCode(body.email(), body.code(), body.newPassword());
		}
	}

	/**
	 * 본문 판정: {@code token}만 있으면 링크(true), {@code email}과 {@code code}만 있으면 코드(false).
	 * 셋 다·모두 없음·{@code code}만·{@code email}만·{@code token}과 다른 값을 함께 보낸 것은 400. 빈 값(공백만 포함)은 없는 것으로 본다.
	 */
	static boolean linkProof(String token, String email, String code) {
		boolean hasToken = present(token);
		boolean hasEmail = present(email);
		boolean hasCode = present(code);
		if (hasToken && !hasEmail && !hasCode) {
			return true;
		}
		if (!hasToken && hasEmail && hasCode) {
			return false;
		}
		throw ApiError.badRequest("send either token, or email and code");
	}

	private static boolean present(String value) {
		return value != null && !value.isBlank();
	}

	/** 이메일+코드 확인. 맞으면 끝(소비하지 않음 — 링크 확인과 같음), 아니면 410. */
	private void validateCode(String email, String code) {
		checkCode(email, code);
	}

	/**
	 * 이메일+코드로 완료. 비밀번호 규칙을 먼저 봐서(400) 형식이 틀린 비밀번호로는 시도를 쓰지 않는다.
	 * 코드가 맞으면 링크 완료와 같은 경로다.
	 */
	private void confirmCode(String email, String code, String newPassword) {
		AccountService.requireNewPassword(newPassword);
		var live = checkCode(email, code);
		complete(live.id(), live.owner(), newPassword);
	}

	/**
	 * 코드 확인(계획 0101). 실패는 이유와 관계없이 410이다(없는 이메일·틀린 코드·만료·5번 초과·이미 사용).
	 * <ol>
	 * <li>코드 정리 — 형식이 틀리면 410, 시도로 세지 않는다.</li>
	 * <li>이메일 → 계정. 없거나 정상 상태가 아니거나 비밀번호 없는 계정이면 410.</li>
	 * <li>그 계정의 살아 있는 최신 행. 없거나 코드가 없는 행(V2.8 API가 만든 링크 전용)이면 410.</li>
	 * <li>시도 세기(원자적 UPDATE, 이 메서드는 트랜잭션 밖). 0행이면(5번 다 씀·방금 소비·만료) 410.</li>
	 * <li>바이트 비교. 틀리면 5번에 닿은 행을 소비하고 410.</li>
	 * </ol>
	 */
	private PasswordResetRepository.Live checkCode(String email, String code) {
		String normalized = normalizeCode(code);
		if (normalized == null) {
			throw invalid();
		}
		var account = accounts.findEmail(AccountService.normalize(email));
		if (account == null || !account.active() || !account.hasPassword()) {
			throw invalid();
		}
		Instant now = clock.instant();
		var live = resets.findLive(account.id(), now);
		if (live == null || live.codeHash() == null) {
			throw invalid();
		}
		if (resets.attempt(live.id(), now, MAX_ATTEMPTS) != 1) {
			throw invalid();
		}
		if (!MessageDigest.isEqual(
			codeHash(live.tokenHash(), normalized).getBytes(StandardCharsets.US_ASCII),
			live.codeHash().getBytes(StandardCharsets.US_ASCII))) {
			resets.exhaust(live.id(), now, MAX_ATTEMPTS);
			throw invalid();
		}
		return live;
	}

	/** 입력 정리: 대문자로 바꾸고 공백·{@code -}를 모두 뺀다. 31자 글자 6자가 아니면 null(FE도 같은 정리를 해서 보낸다). */
	static String normalizeCode(String code) {
		String normalized = code.toUpperCase(Locale.ROOT).replaceAll("[\\s-]", "");
		if (normalized.length() != CODE_LENGTH) {
			return null;
		}
		for (int i = 0; i < normalized.length(); i++) {
			if (CODE_ALPHABET.indexOf(normalized.charAt(i)) < 0) {
				return null;
			}
		}
		return normalized;
	}

	/** 링크 유효성만 확인한다. 비밀번호 화면을 열며 소비는 최종 저장 때 한다. 완료({@link #confirm})와 같이 비밀번호 없는 계정은 거절한다. */
	public void validate(String token) {
		requireEnabled();
		var stored = resets.find(hash(token));
		if (stored == null || stored.consumedAt() != null || !clock.instant().isBefore(stored.expiresAt())) {
			throw invalid();
		}
		var account = accounts.find(stored.owner());
		if (account == null || !account.active() || !account.hasPassword()) {
			throw invalid();
		}
	}

	/**
	 * 재설정 완료. 토큰이 없거나 만료·사용됐거나, 계정이 정상 상태가 아니거나 비밀번호 없는 계정이면
	 * 410 {@code RESET_TOKEN_INVALID}(이유는 구분하지 않음). 소셜 전용 계정의 링크는 V2.7 API가 보낸 것만 남아 있을 수 있다.
	 */
	public void confirm(String token, String newPassword) {
		requireEnabled();
		AccountService.requireNewPassword(newPassword);
		var stored = resets.find(hash(token));
		if (stored == null || stored.consumedAt() != null || !clock.instant().isBefore(stored.expiresAt())) {
			throw invalid();
		}
		complete(stored.id(), stored.owner(), newPassword);
	}

	/**
	 * 링크·코드 공통 완료: 사용자 잠금 안에서 계정을 다시 확인하고, 한 트랜잭션에서 그 행을 한 번만 소비 → 새 비밀번호 저장
	 * → 남은 행 모두 무효. 비밀번호 재사용(400) 등으로 실패하면 소비도 롤백되어 다시 시도할 수 있다. 끝나면 모든 로그인을 끊는다.
	 */
	private void complete(long id, long owner, String newPassword) {
		locks.run(owner, () -> {
			var account = accounts.find(owner);
			if (account == null || !account.active() || !account.hasPassword()) {
				throw invalid();
			}
			tx.executeWithoutResult(status -> {
				Instant now = clock.instant();
				if (resets.consume(id, now) != 1) {
					throw invalid();
				}
				accountService.applyResetPassword(owner, newPassword);
				resets.consumeAll(owner, now);
			});
		});
		events.publishEvent(new AccountService.LoginsRemoved(owner));
	}

	/** 비밀번호 변경·탈퇴·재설정으로 로그인이 끊기면 남은 재설정 링크도 무효로 만든다. */
	@EventListener
	public void loginsRemoved(AccountService.LoginsRemoved removed) {
		if (enabled) {
			resets.consumeAll(removed.userId(), clock.instant());
		}
	}

	/** 매일 04:40(KST) 만료된 지 하루가 지난 행을 지운다. */
	@Scheduled(cron = "0 40 4 * * *", zone = "Asia/Seoul")
	public void purgeExpired() {
		if (enabled) {
			resets.purgeExpired(clock.instant().minus(Duration.ofDays(1)));
		}
	}

	public boolean enabled() {
		return enabled;
	}

	private void requireEnabled() {
		if (!enabled) {
			throw new ApiError(404, "PASSWORD_RESET_DISABLED", "password reset is not configured");
		}
	}

	static String hash(String token) {
		return Json.sha256(token.getBytes(StandardCharsets.UTF_8));
	}

	/** 31자 글자에서 6자를 고르게 뽑는다({@code nextInt(31)}이라 모듈로 편향이 없다). */
	static String newCode() {
		var code = new StringBuilder(CODE_LENGTH);
		for (int i = 0; i < CODE_LENGTH; i++) {
			code.append(CODE_ALPHABET.charAt(RANDOM.nextInt(CODE_ALPHABET.length())));
		}
		return code.toString();
	}

	/** 행마다 다른 링크 토큰 해시를 섞어 같은 코드라도 해시가 다르다. 16진수 소문자 64자. */
	static String codeHash(String tokenHash, String code) {
		return Json.sha256((tokenHash + ":" + code).getBytes(StandardCharsets.UTF_8));
	}

	private static ApiError invalid() {
		return new ApiError(410, "RESET_TOKEN_INVALID", "reset link is invalid, expired or already used");
	}
}
