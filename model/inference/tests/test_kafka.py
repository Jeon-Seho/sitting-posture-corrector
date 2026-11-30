"""
(D-21) posture.features → posture.inference 변환 단위 테스트.

(계획 0104) features 본문은 좌표 구간(프레임 9점 + 기준 9점)이고, 점수는 HTTP /infer와 같은 프레임 RF다.
팀 계약 예제(contracts/realtime/examples)와 합성 좌표만 쓴다. Kafka에는 접속하지 않는다.
"""
import copy
import json
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from unittest.mock import Mock

from model.inference.app import create_app
from model.inference.realtime import (
    RealtimeFeaturesConsumer, dead_letter, observation_from_keypoints, process_features_message,
)
from model.inference.frame_model import DEFAULT_MODEL_DIR, RF_MODEL_VERSION, load_frame_model
from model.inference.service import REFERENCE_MODEL_VERSION, FrameInference
from tools.platform.replay_realtime import build_session

EXAMPLES = Path(__file__).resolve().parents[3] / "contracts" / "realtime" / "examples"
FEATURES_MSG = json.loads((EXAMPLES / "features-features.json").read_text(encoding="utf-8"))
STARTED_MSG = json.loads((EXAMPLES / "features-session-started.json").read_text(encoding="utf-8"))
SESSION = FEATURES_MSG["session_id"]
OBSERVATION_FIELDS = {"schema_version", "sequence", "start_ms", "end_ms", "phase", "valid",
                      "collapse_probability", "deviation_type", "model_version"}


@pytest.fixture(scope="module")
def rf():
    return FrameInference(load_frame_model(DEFAULT_MODEL_DIR))


def body(**change):
    return {**copy.deepcopy(FEATURES_MSG["body"]), **change}


def test_features_become_observation_envelope(rf):
    out, reason = process_features_message(copy.deepcopy(FEATURES_MSG), rf, now="2026-10-06T06:00:01.020Z")
    assert reason is None
    assert out["kind"] == "observation"
    assert out["session_id"] == SESSION and out["user_id"] == "synthetic-user-1"
    assert out["schema_version"] == "1.0" and out["produced_at"] == "2026-10-06T06:00:01.020Z"
    assert out["message_id"] != FEATURES_MSG["message_id"]
    observation = out["body"]
    # 관측 계약(posture-observation)에는 invalid_reason이 없다
    assert set(observation) == OBSERVATION_FIELDS
    assert observation["valid"] is True
    assert observation["model_version"] == RF_MODEL_VERSION
    assert 0 < observation["collapse_probability"] <= 1
    # 합성 예시는 코가 기준보다 0.06 내려간 자세 — HTTP 응답 예시와 같이 이탈 쪽
    assert observation["collapse_probability"] >= 0.7


def test_platform_replay_scores_the_default_scenario(rf):
    args = SimpleNamespace(session_id=None, user_id="synthetic-replay", segment_ms=500,
                           normal_sec=5, rest_sec=0, bad_sec=70, recover_sec=10, end_gap_ms=0)
    _, messages = build_session(args, datetime(2026, 11, 30, tzinfo=timezone.utc))
    assert len(messages) == 172
    for message in messages[1:-1]:
        observation, reason = process_features_message(message, rf)
        assert reason is None
        assert observation["body"]["valid"] is True
        expected_deviation = 5000 <= message["body"]["start_ms"] < 75000
        assert (observation["body"]["collapse_probability"] >= 0.7) == expected_deviation


def test_session_started_and_ended_pass_through_unchanged(rf):
    out, _ = process_features_message(copy.deepcopy(STARTED_MSG), rf)
    assert out == STARTED_MSG
    ended = {**STARTED_MSG, "kind": "session_ended", "body": {"end_ms": 3000}}
    out, _ = process_features_message(copy.deepcopy(ended), rf)
    assert out == ended


@pytest.mark.parametrize("phase,captured", [
    ("rest", False), ("away", False), ("unmeasurable", False), ("unmeasurable", True),
])
def test_excluded_intervals_score_zero(rf, phase, captured):
    request = body(phase=phase)
    request.pop("p")
    request.pop("t_ms")
    if phase == "unmeasurable":
        request["p"] = None
        if captured:
            request["t_ms"] = request["start_ms"]
    out, reason = process_features_message({**FEATURES_MSG, "body": request}, rf)
    assert reason is None
    observation = out["body"]
    assert observation["valid"] is False
    assert observation["collapse_probability"] == 0.0 and observation["deviation_type"] == "none"
    assert observation["phase"] == ("running" if phase == "unmeasurable" else phase)


def test_rf_scores_low_visibility_running_frame(rf):
    points = copy.deepcopy(FEATURES_MSG["body"]["p"])
    points[5][2] = 0.5
    assert observation_from_keypoints(body(p=points), rf)["valid"] is True


def test_rule_mode_scores_the_same_keypoints():
    observation = observation_from_keypoints(body(), FrameInference())
    assert observation["valid"] is True and observation["model_version"] == REFERENCE_MODEL_VERSION


@pytest.mark.parametrize("bad", [
    "not a dict",
    {**FEATURES_MSG, "schema_version": "2.0"},
    {**FEATURES_MSG, "session_id": None},
    {**FEATURES_MSG, "kind": "observation"},
    {**FEATURES_MSG, "body": {"sequence": 0}},
    # 옛 특징 변화량 본문은 더 받지 않는다
    {**FEATURES_MSG, "body": {
        "schema_version": "2.0", "feature_version": "shoulder-relative-deltas-v1",
        "baseline_id": "00000000-0000-4000-8000-000000000001", "sequence": 0, "start_ms": 0, "end_ms": 500,
        "phase": "running", "measurement_quality": "good",
        "features": {"head_gap_delta": 0.0, "lateral_offset_delta": 0.2, "shoulder_tilt_delta": 0.0,
                     "current_quality": 0.9, "baseline_quality": 0.8}}},
    {**FEATURES_MSG, "body": body(end_ms=body()["start_ms"] + 1501)},
    {**FEATURES_MSG, "body": body(baseline=FEATURES_MSG["body"]["baseline"][:8])},
    {**FEATURES_MSG, "body": body(landmarks=[])},
])
def test_bad_messages_are_skipped_not_raised(rf, bad):
    out, reason = process_features_message(copy.deepcopy(bad), rf)
    assert out is None and reason


def test_invalid_baseline_geometry_is_skipped(rf):
    # 어깨 두 점이 겹치면 기준을 만들 수 없다
    baseline = copy.deepcopy(FEATURES_MSG["body"]["baseline"])
    baseline[8] = list(baseline[7])
    out, reason = process_features_message({**FEATURES_MSG, "body": body(baseline=baseline)}, rf)
    assert out is None and reason == "기준 9점이 유효하지 않음"


def test_skip_reason_does_not_carry_coordinates(rf):
    points = copy.deepcopy(FEATURES_MSG["body"]["p"])
    points[0][0] = 1.2345678  # 범위(-1..2) 안이지만 visibility 범위를 벗어난 값도 함께
    points[0][2] = 1.7654321
    out, reason = process_features_message({**FEATURES_MSG, "body": body(p=points)}, rf)
    assert out is None
    assert "1.2345678" not in reason and "1.7654321" not in reason


def test_dead_letter_message_fields():
    assert dead_letter("posture.features", 1, 42, "지원하지 않는 kind") == {
        "source_topic": "posture.features", "source_partition": 1, "source_offset": 42,
        "reason": "지원하지 않는 kind",
    }


class _Msg:
    def __init__(self, value, topic="posture.features", partition=0, offset=7, key=SESSION):
        self.value, self.topic, self.partition, self.offset, self.key = value, topic, partition, offset, key


class _Producer:
    def __init__(self):
        self.sent = []

    def send(self, topic, key=None, value=None):
        self.sent.append((topic, key, value))


def test_consumer_routes_bad_messages_to_dlq_and_good_to_inference(rf):
    from model.inference.realtime import DLQ_TOPIC, INFERENCE_TOPIC
    c = RealtimeFeaturesConsumer(rf)
    c._producer = _Producer()
    c._handle(_Msg(b"\xff", offset=7))
    c._handle(_Msg(json.dumps({**FEATURES_MSG, "kind": FEATURES_MSG["body"]}), offset=8))
    c._handle(_Msg(json.dumps({**FEATURES_MSG, "body": body(phase="unmeasurable", p=None)})))
    c._handle(_Msg(json.dumps(FEATURES_MSG)))
    failed_json, failed_kind, unmeasurable, scored = c._producer.sent
    assert failed_json == (DLQ_TOPIC, None, dead_letter("posture.features", 0, 7, "JSON 파싱 실패"))
    assert failed_kind == (DLQ_TOPIC, None, dead_letter("posture.features", 0, 8, "지원하지 않는 kind"))
    assert c.dead_lettered == 2 and c.processed == 2
    assert unmeasurable[0] == INFERENCE_TOPIC and unmeasurable[2]["body"]["valid"] is False
    assert scored[0] == INFERENCE_TOPIC and scored[2]["body"]["model_version"] == RF_MODEL_VERSION


@pytest.mark.parametrize("error", [ValueError("integer limit"), RecursionError("nesting limit")])
def test_consumer_routes_parser_limits_to_metadata_only_dlq(monkeypatch, rf, error):
    from model.inference.realtime import DLQ_TOPIC

    consumer = RealtimeFeaturesConsumer(rf)
    consumer._producer = _Producer()
    monkeypatch.setattr("model.inference.realtime.json.loads", Mock(side_effect=error))
    consumer._handle(_Msg(b"synthetic", partition=2, offset=8))
    assert consumer._producer.sent == [(DLQ_TOPIC, None, {
        "reason": "JSON 파싱 실패", "source_topic": "posture.features", "source_partition": 2, "source_offset": 8,
    })]


def test_kafka_app_uses_one_model_and_stops_consumer(monkeypatch, rf):
    consumer = Mock()
    factory = Mock(return_value=consumer)
    monkeypatch.setattr("model.inference.realtime.RealtimeFeaturesConsumer", factory)
    monkeypatch.setenv("REALTIME_ENABLED", "true")
    monkeypatch.setenv("POSEGOOD_INFERENCE_MODEL", "frame-rf-100x")
    application = create_app(frame_model=rf.rf)
    with TestClient(application) as client:
        factory.assert_called_once_with(application.state.frame_inference)
        assert application.state.frame_inference.rf is rf.rf
        consumer.start.assert_called_once_with()
        consumer.ready.return_value = False
        assert client.get("/health").status_code == 503
        consumer.ready.return_value = True
        assert client.get("/health").json()["model_version"] == RF_MODEL_VERSION
        assert client.post("/infer", json=body()).status_code == 404
    consumer.stop.assert_called_once_with()


def test_local_http_does_not_start_kafka(monkeypatch):
    factory = Mock(side_effect=AssertionError("Kafka must be disabled"))
    monkeypatch.setattr("model.inference.realtime.RealtimeFeaturesConsumer", factory)
    monkeypatch.setenv("REALTIME_ENABLED", "false")
    monkeypatch.setenv("POSEGOOD_INFERENCE_MODEL", "rule")
    with TestClient(create_app()) as client:
        assert client.get("/health").status_code == 200
        assert client.post("/infer", json=body()).json()["model_version"] == REFERENCE_MODEL_VERSION
    factory.assert_not_called()


@pytest.mark.parametrize("mode", ["frame-rf-100x", "unknown"])
def test_kafka_does_not_start_without_a_model(monkeypatch, tmp_path, mode):
    factory = Mock(side_effect=AssertionError("Kafka must not start without a model"))
    monkeypatch.setattr("model.inference.realtime.RealtimeFeaturesConsumer", factory)
    monkeypatch.setenv("REALTIME_ENABLED", "true")
    monkeypatch.setenv("POSEGOOD_INFERENCE_MODEL", mode)
    monkeypatch.setenv("POSEGOOD_MODEL_DIR", str(tmp_path))
    with TestClient(create_app()) as client:
        assert client.get("/health").status_code == 503
    factory.assert_not_called()


def test_worker_health_requires_broker_and_realtime_topics(monkeypatch, rf):
    from kafka.errors import NoBrokersAvailable

    admin = Mock()
    connect = Mock(return_value=admin)
    monkeypatch.setattr("model.inference.realtime.KafkaAdminClient", connect)
    consumer = RealtimeFeaturesConsumer(rf)
    assert consumer.ready() is False
    connect.assert_not_called()
    consumer._ready.set()
    admin.list_topics.return_value = ["posture.features", "posture.inference"]
    assert consumer.ready() is False
    admin.list_topics.return_value.append("posture.dlq")
    assert consumer.ready() is True
    assert admin.close.call_count == 2
    connect.side_effect = NoBrokersAvailable
    assert consumer.ready() is False
