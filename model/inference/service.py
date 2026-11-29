"""Stateless inference without temporal decisions, training or persistent storage."""

from dataclasses import dataclass
from typing import Optional, Tuple

from .frame_features import baseline_geometry, frame_features, geometry, model_points_usable
from .frame_model import RF_MODEL_VERSION, FrameRandomForest
from .schemas import (
    DeviationType, FeatureDeltaRequest, FeatureDeltas, InferenceObservation, InferenceRequest,
    Observation,
)


MODEL_VERSION = "baseline-feature-rule-v1"
REFERENCE_MODEL_VERSION = "reference-feature-rule-v1"

# Research comparison code imports this default; service inference does not apply it.
MINIMUM_FEATURE_QUALITY = 0.65

# Preserve the local referenceScore rule. These score scales are unvalidated.
HEAD_GAP_SCALE = 0.22
LATERAL_OFFSET_SCALE = 0.20
SHOULDER_TILT_SCALE = 0.03  # ADR 0020 (was 0.13)
REFERENCE_SCORE_SCALE = 0.7


def feature_change_ratios(head_gap: float, lateral: float, tilt: float) -> Tuple[float, float, float]:
    return abs(head_gap) / HEAD_GAP_SCALE, abs(lateral) / LATERAL_OFFSET_SCALE, abs(tilt) / SHOULDER_TILT_SCALE


def deviation_direction(ratios: Tuple[float, float, float], lateral: float) -> DeviationType:
    head_change, lateral_change, shoulder_change = ratios
    if lateral_change > head_change and lateral_change > shoulder_change:
        # The user's own side: the camera image is not mirrored, so a positive offset change
        # (nose toward larger image x) is a lean to the user's left. Checked 2026-10-08.
        return "left_lean" if lateral > 0 else "right_lean"
    # Head height, shoulder tilt and ties do not establish forward slouch anatomy.
    return "unspecified"


def score_feature_deltas(features: FeatureDeltas) -> Tuple[float, DeviationType]:
    ratios = feature_change_ratios(
        features.head_gap_delta, features.lateral_offset_delta, features.shoulder_tilt_delta,
    )
    score = min(1.0, max(ratios) * REFERENCE_SCORE_SCALE)
    return score, deviation_direction(ratios, features.lateral_offset_delta) if score else "none"


def predict_feature_observation(request: FeatureDeltaRequest) -> Observation:
    features = request.features
    valid = (
        request.phase == "running"
        and request.measurement_quality == "good"
        and features is not None
    )
    score, deviation_type = 0.0, "none"
    if valid and features is not None:
        score, deviation_type = score_feature_deltas(features)

    return {
        "schema_version": "2.0",
        "sequence": request.sequence,
        "start_ms": request.start_ms,
        "end_ms": request.end_ms,
        "phase": request.phase,
        "valid": valid,
        "collapse_probability": score,
        "deviation_type": deviation_type,
        "model_version": REFERENCE_MODEL_VERSION,
    }


class InvalidBaseline(Exception):
    pass


def transform_probability(probability: float) -> float:
    """Map the RF threshold 0.5 to the service threshold 0.7."""
    return 1.4 * probability if probability <= 0.5 else 0.4 + 0.6 * probability


@dataclass(frozen=True)
class FrameInference:
    rf: Optional[FrameRandomForest] = None

    @property
    def model_version(self) -> str:
        return RF_MODEL_VERSION if self.rf is not None else REFERENCE_MODEL_VERSION

    def predict(self, request: InferenceRequest) -> InferenceObservation:
        result: InferenceObservation = {
            "schema_version": "2.0",
            "sequence": request.sequence,
            "start_ms": request.start_ms,
            "end_ms": request.end_ms,
            "phase": "running" if request.phase == "unmeasurable" else request.phase,
            "valid": False,
            "collapse_probability": 0.0,
            "deviation_type": "none",
            "model_version": self.model_version,
            "invalid_reason": "unmeasurable" if request.phase == "unmeasurable" else None,
        }
        if request.phase != "running":
            return result

        reference = baseline_geometry(request.baseline, strict_quality=self.rf is not None)
        if reference is None:
            raise InvalidBaseline
        if self.rf is None:
            # The mock scores FE-approved frames without reintroducing the old quality/head-turn gate.
            current = geometry(request.p, strict_quality=False)
            if current is None:
                result["invalid_reason"] = "unmeasurable"
                return result
            score, direction = score_feature_deltas(FeatureDeltas(
                head_gap_delta=current.head_gap - reference.head_gap,
                lateral_offset_delta=current.lateral_offset - reference.lateral_offset,
                shoulder_tilt_delta=current.shoulder_tilt - reference.shoulder_tilt,
                current_quality=current.quality,
                baseline_quality=reference.quality,
            ))
        else:
            if not model_points_usable(request.p):
                result["invalid_reason"] = "unmeasurable"
                return result
            features, reason = frame_features(request.p, reference)
            if features is None:
                result["invalid_reason"] = reason
                return result
            probability, = self.rf.predict_probabilities([features], reference.shoulder_span)
            score = transform_probability(probability)
            head_gap, lateral, tilt = features[:3]
            ratios = feature_change_ratios(head_gap, lateral, tilt)
            direction = deviation_direction(ratios, lateral) if score else "none"

        result["valid"] = True
        result["collapse_probability"] = score
        result["deviation_type"] = direction
        return result
