"""
(D-21) 실시간 Kafka 계약: posture.features → posture.inference.

- 메시지 키는 session_id (같은 세션의 시작·특징·종료 순서 보장).
- session_started / session_ended 는 바꾸지 않고 그대로 넘긴다(계약 규칙).
- features 는 평탄화 좌표 구간 1개(프레임 9점 + 기준 9점, contracts/inference-request.schema.json) → 관측 1개.
  (계획 0104, ADR 0054) HTTP /infer와 같은 코드(model/inference)로 특징 6개를 계산하고 프레임 RF로 점수를 낸다.
  POSEGOOD_INFERENCE_MODEL=rule이면 같은 좌표로 기준 규칙 점수를 낸다. 점수는 보정된 확률이 아니다.
- 모델을 불러오지 못하면 소비를 시작하지 않는다(규칙으로 몰래 바꾸지 않음). 메시지는 Kafka에 남는다.
- 관측 계약(posture-observation)에는 invalid_reason이 없어서 posture.inference에는 넣지 않는다.
- (D-36) 처리할 수 없는 메시지는 posture.dlq로 넘기고 다음 메시지로 간다(파티션이 막히지 않게).
  오류 사유와 원본 토픽·파티션·오프셋만 남긴다.
"""
import json
import logging
import os
import threading
import uuid
from datetime import datetime, timezone
from typing import Optional, Tuple

from kafka import KafkaAdminClient, KafkaConsumer, KafkaProducer
from kafka.errors import KafkaError
from pydantic import ValidationError

from .frame_model import PredictionError
from .schemas import InferenceRequest
from .service import FrameInference, InvalidBaseline

logger = logging.getLogger("inference-service.realtime")

KAFKA_BOOTSTRAP_SERVERS = os.getenv("KAFKA_BOOTSTRAP_SERVERS", "kafka:19092")
FEATURES_TOPIC = os.getenv("KAFKA_TOPIC_POSTURE_FEATURES", "posture.features")
INFERENCE_TOPIC = os.getenv("KAFKA_TOPIC_POSTURE_INFERENCE", "posture.inference")
CONSUMER_GROUP_ID = os.getenv("KAFKA_CONSUMER_GROUP_ID", "inference-service")
DLQ_TOPIC = os.getenv("KAFKA_TOPIC_POSTURE_DLQ", "posture.dlq")
PASS_THROUGH_KINDS = ("session_started", "session_ended")


def observation_from_keypoints(body: dict, inference: FrameInference) -> dict:
    """좌표 구간 1개 → 관측. 형식이 틀리면 ValidationError, 기준 9점이 틀리면 InvalidBaseline."""
    observation = dict(inference.predict(InferenceRequest.model_validate(body)))
    observation.pop("invalid_reason", None)
    return observation


def _now_utc() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def process_features_message(msg: dict, inference: FrameInference,
                             now: Optional[str] = None) -> Tuple[Optional[dict], Optional[str]]:
    """
    posture.features 메시지 1개를 posture.inference 메시지 1개로 바꾼다.
    반환: (보낼 메시지, 건너뛴 이유). 보낼 메시지가 None이면 이유가 있다.
    이유에는 좌표 값을 넣지 않는다.
    """
    if not isinstance(msg, dict):
        return None, "객체가 아님"
    session_id = msg.get("session_id")
    kind = msg.get("kind")
    body = msg.get("body")
    if msg.get("schema_version") != "1.0" or not isinstance(session_id, str) or not session_id or not isinstance(body, dict):
        return None, "봉투 형식이 맞지 않음(schema_version/session_id/body)"
    if kind in PASS_THROUGH_KINDS:
        return msg, None  # 바꾸지 않고 그대로
    if kind != "features":
        return None, "지원하지 않는 kind"
    try:
        observation = observation_from_keypoints(body, inference)
    except ValidationError:
        return None, "좌표 구간 형식이 맞지 않음"
    except InvalidBaseline:
        return None, "기준 9점이 유효하지 않음"
    except PredictionError:
        return None, "모델 계산 실패"
    return {
        "schema_version": "1.0",
        "message_id": str(uuid.uuid4()),
        "session_id": session_id,
        "user_id": msg.get("user_id"),
        "produced_at": now or _now_utc(),
        "kind": "observation",
        "body": observation,
    }, None


def dead_letter(source_topic: str, partition: int, offset: int, reason: str) -> dict:
    return {
        "source_topic": source_topic,
        "source_partition": partition,
        "source_offset": offset,
        "reason": reason,
    }


class RealtimeFeaturesConsumer:
    """posture.features → posture.inference (별도 스레드, 별도 컨슈머 그룹)."""

    def __init__(self, inference: FrameInference) -> None:
        self._inference = inference
        self._thread: Optional[threading.Thread] = None
        self._stop_event = threading.Event()
        self._ready = threading.Event()
        self._producer: Optional[KafkaProducer] = None
        self.processed = 0
        self.skipped = 0
        self.dead_lettered = 0

    def start(self) -> None:
        if self._thread is not None:
            return
        logging.basicConfig(
            level=os.getenv("LOG_LEVEL", "INFO"),
            format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
        )
        logging.getLogger("kafka").setLevel(os.getenv("KAFKA_LOG_LEVEL", "WARNING"))
        self._stop_event.clear()
        self._thread = threading.Thread(target=self._run, name="realtime-consumer", daemon=True)
        self._thread.start()
        logger.info("실시간 컨슈머 시작 (%s → %s, group=%s, model=%s)", FEATURES_TOPIC, INFERENCE_TOPIC,
                    CONSUMER_GROUP_ID, self._inference.model_version)

    def stop(self) -> None:
        self._stop_event.set()
        if self._thread is not None:
            self._thread.join(timeout=10)
            if self._thread.is_alive():
                logger.warning("실시간 컨슈머 종료 대기 시간 초과")
            else:
                self._thread = None

    def ready(self) -> bool:
        if self._stop_event.is_set() or not self._ready.is_set():
            return False
        try:
            admin = KafkaAdminClient(
                bootstrap_servers=KAFKA_BOOTSTRAP_SERVERS,
                api_version_auto_timeout_ms=3000,
                request_timeout_ms=3000,
                client_id="inference-service-healthcheck",
            )
            try:
                return {FEATURES_TOPIC, INFERENCE_TOPIC, DLQ_TOPIC} <= set(admin.list_topics())
            finally:
                admin.close()
        except KafkaError:
            return False

    def _run(self) -> None:
        consumer = None
        try:
            consumer = KafkaConsumer(
                FEATURES_TOPIC,
                bootstrap_servers=KAFKA_BOOTSTRAP_SERVERS,
                group_id=CONSUMER_GROUP_ID,
                api_version_auto_timeout_ms=3000,
                auto_offset_reset="earliest",
                enable_auto_commit=True,
                consumer_timeout_ms=1000,
            )
            self._producer = KafkaProducer(
                bootstrap_servers=KAFKA_BOOTSTRAP_SERVERS,
                api_version_auto_timeout_ms=3000,
                value_serializer=lambda v: json.dumps(v, ensure_ascii=False).encode("utf-8"),
                key_serializer=lambda k: k.encode("utf-8") if k is not None else None,
                acks="all",
                retries=3,
                linger_ms=5,
            )
            self._ready.set()
            while not self._stop_event.is_set():
                for message in consumer:
                    if self._stop_event.is_set():
                        break
                    self._handle(message)
        except Exception as exc:
            logger.error("실시간 컨슈머 종료: %s", type(exc).__name__)
        finally:
            self._ready.clear()
            try:
                if consumer is not None:
                    consumer.close()
            finally:
                if self._producer is not None:
                    self._producer.close(timeout=5)
                    self._producer = None

    def _handle(self, message) -> None:
        try:
            msg = json.loads(message.value)
        except (ValueError, TypeError, RecursionError):
            self._dead_letter(message, "JSON 파싱 실패")
            return
        out, reason = process_features_message(msg, self._inference)
        if out is None:
            self._dead_letter(message, reason)
            return
        try:
            self._producer.send(INFERENCE_TOPIC, key=out["session_id"], value=out)
            self.processed += 1
        except KafkaError as exc:
            self.skipped += 1
            logger.warning("inference 발행 실패: %s", type(exc).__name__)

    def _dead_letter(self, message, reason: str) -> None:
        self.skipped += 1
        logger.warning("features 메시지를 DLQ로 (%s-%s@%s): %s",
                       message.topic, message.partition, message.offset, reason)
        try:
            self._producer.send(DLQ_TOPIC,
                                value=dead_letter(message.topic, message.partition, message.offset, reason))
            self.dead_lettered += 1
        except KafkaError as exc:
            logger.error("DLQ 발행 실패 (%s-%s@%s): %s", message.topic, message.partition, message.offset, exc)
