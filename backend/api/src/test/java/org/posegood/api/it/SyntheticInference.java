package org.posegood.api.it;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;

import org.posegood.api.contract.FeatureDeltas;
import org.posegood.api.contract.FrameInterval;
import org.posegood.api.contract.SessionRequests;
import org.posegood.api.session.FrameFeatures;

import com.sun.net.httpserver.HttpServer;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * 통합 시험용 가짜 추론 서버(FastAPI와 같은 참조 규칙).
 *
 * FastAPI {@code POST /infer} 대신 쓰는 loopback 서버. 규칙은 model/inference/service.py와 같다.
 * {@link #fail}을 켜면 다음 호출부터 503으로 답한다.
 */
public final class SyntheticInference implements AutoCloseable {
	private final HttpServer server;
	private final ObjectMapper mapper = new ObjectMapper();
	public final AtomicBoolean fail = new AtomicBoolean();

	public SyntheticInference() throws IOException {
		server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
		server.createContext(
			"/infer",
			exchange -> {
				byte[] body;
				int status = 200;
				if (fail.get()) {
					status = 503;
					body = "{}".getBytes(StandardCharsets.UTF_8);
				} else {
					body = mapper.writeValueAsBytes(observe(mapper.readTree(exchange.getRequestBody())));
				}
				exchange.getResponseHeaders().add("Content-Type", "application/json");
				exchange.sendResponseHeaders(status, body.length);
				exchange.getResponseBody().write(body);
				exchange.close();
			});
		server.start();
	}

	public String url() {
		return "http://127.0.0.1:" + server.getAddress().getPort();
	}

	private static Object observe(JsonNode request) {
		var phase = request.get("phase").asString();
		var points = request.path("p");
		FeatureDeltas features = null;
		if ("running".equals(phase) && points.isArray()) {
			var current = new ArrayList<List<Double>>();
			for (var point : points) {
				current.add(List.of(point.get(0).asDouble(), point.get(1).asDouble(), point.get(2).asDouble()));
			}
			var reference = new ArrayList<SessionRequests.Point>();
			for (var point : request.get("baseline")) {
				reference.add(new SessionRequests.Point(point.get(0).asDouble(), point.get(1).asDouble()));
			}
			var baseline = new SessionRequests.Landmarks(reference.get(0), reference.get(1), reference.get(2),
				reference.get(3), reference.get(4), reference.get(5), reference.get(6), reference.get(7), reference.get(8));
			var interval = new FrameInterval("3.0", "keypoints-9-v1", request.get("sequence").asLong(),
				request.get("start_ms").asLong(), request.get("end_ms").asLong(), FrameInterval.Phase.running,
				List.of(new FrameInterval.Frame(request.get("t_ms").asLong(), current, null)));
			features = FrameFeatures.interval(interval, FrameFeatures.baseline(baseline));
		}
		boolean valid = features != null;
		double score = 0;
		String type = "none";
		if (valid) {
			double head = Math.abs(features.headGapDelta()) / 0.22;
			double lateral = Math.abs(features.lateralOffsetDelta()) / 0.20;
			double shoulder = Math.abs(features.shoulderTiltDelta()) / 0.03;
			score = Math.min(1.0, Math.max(head, Math.max(lateral, shoulder)) * 0.7);
			if (score > 0) {
				type = lateral > head && lateral > shoulder
					? features.lateralOffsetDelta() > 0 ? "left_lean" : "right_lean"
					: "unspecified";
			}
		}
		var result = new LinkedHashMap<String, Object>();
		result.put("schema_version", "2.0");
		result.put("sequence", request.get("sequence").asLong());
		result.put("start_ms", request.get("start_ms").asLong());
		result.put("end_ms", request.get("end_ms").asLong());
		result.put("phase", "unmeasurable".equals(phase) ? "running" : phase);
		result.put("valid", valid);
		result.put("collapse_probability", score);
		result.put("deviation_type", type);
		result.put("model_version", "reference-feature-rule-v1");
		return result;
	}

	@Override
	public void close() {
		server.stop(0);
	}
}
