package org.posegood.api.session;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.Collections;
import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.posegood.api.common.ApiError;
import org.posegood.api.contract.InferenceRequest;
import org.posegood.api.contract.Observation;
import org.springframework.web.client.RestClient;

/**
 * 추론 응답 검증 시험.
 *
 * 합성 요청·출력만 쓴다.
 */
class InferenceClientTest {
	private static final String MODEL = "reference-feature-rule-v1";
	private final InferenceClient client = new InferenceClient(RestClient.builder(), "http://127.0.0.1:9", false, "",
		MODEL);

	private static InferenceRequest request(double visibility, InferenceRequest.Phase phase) {
		boolean running = phase == InferenceRequest.Phase.running;
		return new InferenceRequest(UUID.fromString("00000000-0000-4000-8000-000000000001"), 0, 0, 1000,
			phase, running ? 1L : null, running ? Collections.nCopies(9, List.of(0.5, 0.4, visibility)) : null,
			Collections.nCopies(9, List.of(0.5, 0.4)));
	}

	private static Observation output(boolean valid, double score, Observation.DeviationType type, String model) {
		return new Observation("2.0", 0, 0, 1000, Observation.Phase.running, valid, score, type, model);
	}

	@Test
	void acceptsAMatchingValidOutput() {
		assertDoesNotThrow(
			() -> client.require(
				request(0.9, InferenceRequest.Phase.running),
				output(true, 0.95, Observation.DeviationType.unspecified, MODEL)));
	}

	@Test
	void frontendAcceptedLowVisibilityCanBeScoredButPoorCannot() {
		assertDoesNotThrow(() -> client.require(request(0.1, InferenceRequest.Phase.running),
			output(true, 0.7, Observation.DeviationType.unspecified, MODEL)));
		assertThrows(ApiError.class, () -> client.require(request(0.9, InferenceRequest.Phase.unmeasurable),
			output(true, 0.7, Observation.DeviationType.unspecified, MODEL)));
	}

	@Test
	void invalidOutputMustHaveZeroScoreAndNoType() {
		assertThrows(
			ApiError.class,
			() -> client.require(
				request(0.6, InferenceRequest.Phase.running),
				output(false, 0.4, Observation.DeviationType.none, MODEL)));
		assertDoesNotThrow(
			() -> client.require(
				request(0.6, InferenceRequest.Phase.running),
				output(false, 0, Observation.DeviationType.none, MODEL)));
	}

	@Test
	void anotherModelOrIntervalIsRejected() {
		assertThrows(
			ApiError.class,
			() -> client.require(
				request(0.9, InferenceRequest.Phase.running),
				output(true, 0.95, Observation.DeviationType.unspecified, "other-model")));
		var shifted = new Observation(
			"2.0", 0, 1, 1000, Observation.Phase.running, true, 0.9,
			Observation.DeviationType.unspecified, MODEL);
		assertThrows(
			ApiError.class,
			() -> client.require(request(0.9, InferenceRequest.Phase.running), shifted));
	}

	@Test
	void endpointMustBeLoopbackOrTokenProtectedInternalHost() {
		assertDoesNotThrow(() -> InferenceClient.requireEndpoint("http://127.0.0.1:8092", false, ""));
		assertThrows(
			IllegalArgumentException.class,
			() -> InferenceClient.requireEndpoint("http://example.com:8092", false, ""));
		assertThrows(
			IllegalArgumentException.class,
			() -> InferenceClient.requireEndpoint("http://inference:8092", false, ""));
		assertThrows(
			IllegalArgumentException.class,
			() -> InferenceClient.requireEndpoint("http://inference:8092", true, "short"));
		assertDoesNotThrow(
			() -> InferenceClient.requireEndpoint("http://inference:8092", true, "a".repeat(32)));
		assertThrows(
			IllegalArgumentException.class,
			() -> InferenceClient.requireEndpoint("http://127.0.0.1:8092/path", false, ""));
	}
}
