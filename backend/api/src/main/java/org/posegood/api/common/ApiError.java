package org.posegood.api.common;

import java.time.Duration;

/**
 * API 오류 예외. 상태 코드·오류 코드를 담아 {error, code, message} JSON으로 응답된다.
 *
 * 메시지에는 사용자 데이터를 넣지 않는다.
 */
public class ApiError extends RuntimeException {
	private final int status;
	private final String code;
	private final long retryAfterSeconds;

	public ApiError(int status, String code, String message) {
		this(status, code, message, 0);
	}

	private ApiError(int status, String code, String message, long retryAfterSeconds) {
		super(message);
		this.status = status;
		this.code = code;
		this.retryAfterSeconds = retryAfterSeconds;
	}

	public int status() {
		return status;
	}

	public String code() {
		return code;
	}

	/** 다시 요청해도 되기까지 남은 초({@code Retry-After} 헤더). 0이면 헤더를 보내지 않는다. */
	public long retryAfterSeconds() {
		return retryAfterSeconds;
	}

	/** 요청 한도(429 {@code RATE_LIMITED}). {@code wait}는 초 단위로 올려 {@code Retry-After}에 싣는다(1 이상). */
	public static ApiError rateLimited(String message, Duration wait) {
		long seconds = Math.max(1, wait.getSeconds() + (wait.getNano() > 0 ? 1 : 0));
		return new ApiError(429, "RATE_LIMITED", message, seconds);
	}

	public static ApiError badRequest(String message) {
		return new ApiError(400, "INVALID_CONTRACT", message);
	}

	public static ApiError notFound() {
		return new ApiError(404, "SESSION_NOT_FOUND", "session not found");
	}

	/** 세션 행은 있지만 API 재시작으로 메모리의 판정 상태가 없어졌다(404 SESSION_LOST). */
	public static ApiError lost() {
		return new ApiError(404, "SESSION_LOST", "session state was lost; keep the last record");
	}

	public static ApiError conflict(String message) {
		return new ApiError(409, "CONFLICT", message);
	}

	/** 끝난 세션에 새 입력이나 다른 종료가 왔다(409). */
	public static ApiError ended() {
		return new ApiError(409, "SESSION_ENDED", "session ended");
	}

	/** 같은 계정이 다른 기기(세션)에서 측정 중이다(409). 로그인은 막지 않는다. */
	public static ApiError measuring() {
		return new ApiError(409, "MEASUREMENT_IN_PROGRESS", "another device is measuring");
	}

	public static ApiError limit(String message) {
		return new ApiError(429, "LIMIT_REACHED", message);
	}

	public static ApiError upstream(String message) {
		return new ApiError(502, "INFERENCE_FAILED", message);
	}
}
