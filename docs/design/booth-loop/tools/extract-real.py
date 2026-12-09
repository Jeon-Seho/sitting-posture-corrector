"""Prepare an offline replay from a private guided keypoint recording."""

import argparse
from dataclasses import dataclass
import itertools
import json
import math
from pathlib import Path
import sys
from tempfile import TemporaryDirectory


BOOTH = Path(__file__).resolve().parents[1]
REPO = BOOTH.parents[2]
sys.path.insert(0, str(REPO))

# Match the service defaults on origin/develop (00b0eb61).
# frontend/src/features/session/realtime/frames.ts and features/baseline/landmarkCapture.ts
JOINTS = (0, 2, 5, 7, 8, 9, 10, 11, 12)
MAX_INTERVAL_MS = 500
REGISTER_MS = 3000
REGISTER_SAMPLES = 20
REGISTER_GAP_MS = 1000
# BRIEF.md / ADR 0054's nine-point demonstration quality rule.
MIN_VISIBILITY = 0.65
# backend/api/src/main/resources/application.properties and active plan 0109.
POLICY = dict(threshold=0.7, holdMs=3000, recoveryMs=3000, reminderMs=60000, tauMs=500)
LABEL_KIND = "guided_task_not_ground_truth"


@dataclass
class Frame:
    ms: int
    phase: str
    task: str
    points: list


def read_recording(path):
    with path.open(encoding="utf-8-sig") as source:
        data = json.load(source)
    if data.get("labelKind") != LABEL_KIND or data.get("mirrored") is not False:
        raise ValueError("expected a guided recording with unmirrored coordinates")
    frames = {}
    previous_time = -1
    for frame in data["frames"]:
        phase, task = frame["phase"], frame["task"]
        if phase not in ("registering", "hold") or task not in ("neutral", "deviation"):
            continue
        elapsed = frame["elapsedMs"]
        if not math.isfinite(elapsed) or elapsed < 0 or elapsed < previous_time:
            raise ValueError("invalid recording timeline")
        previous_time = elapsed
        ms = math.floor(elapsed + 0.5)
        image = frame["image"]
        points = []
        if frame["measurable"] is True and image and len(image) == 33:
            for joint in JOINTS:
                point = image[joint]
                if not point:
                    break
                x, y, visibility = (point.get(key) for key in ("x", "y", "visibility"))
                if not all(isinstance(v, (float, int)) and math.isfinite(v) for v in (x, y, visibility)):
                    break
                if not (0 <= x <= 1 and 0 <= y <= 1 and MIN_VISIBILITY <= visibility <= 1):
                    break
                points.append((x, y, visibility))
        # At millisecond precision the service keeps the last frame at a duplicate timestamp.
        frames[ms] = Frame(ms, phase, task, points if len(points) == len(JOINTS) else [])
    return list(frames.values())


def register(frames):
    samples = []
    for frame in frames:
        if frame.phase != "registering":
            break
        if not frame.points or (samples and frame.ms - samples[-1].ms > REGISTER_GAP_MS):
            samples.clear()
        if not frame.points:
            continue
        samples.append(frame)
        duration = frame.ms - samples[0].ms
        if duration >= REGISTER_MS and len(samples) >= REGISTER_SAMPLES:
            means = [
                tuple(
                    math.floor(sum(sample.points[joint][axis] for sample in samples) / len(samples) * 1e5 + 0.5) / 1e5
                    for axis in (0, 1)
                )
                for joint in range(len(JOINTS))
            ]
            return samples[0].ms, frame.ms, means
    raise ValueError("no usable registration window")


def choose_recording(paths, choice):
    if choice:
        if choice.isdecimal():
            number = int(choice)
            matches = [number] if 1 <= number <= len(paths) else []
        else:
            matches = [i for i, path in enumerate(paths, 1) if choice == path.name or Path(choice).resolve() == path]
        if not matches:
            raise ValueError("choose a recording from model/dataset by filename or 1-based ordinal")
        number = matches[0]
        frames = read_recording(paths[number - 1])
        return number, frames, register(frames)

    candidates = []
    for number, path in enumerate(paths, 1):
        try:
            frames = read_recording(path)
            duration = frames[-1].ms - frames[0].ms if frames else 0
            if not 80000 <= duration <= 110000:
                continue
            registration = register(frames)
        except (OSError, ValueError, KeyError, TypeError):
            continue
        hold = [frame for frame in frames if frame.phase == "hold"]
        tasks = [task for task, _ in itertools.groupby(frame.task for frame in hold)]
        if len(tasks) < 4:
            continue
        usable_ms = sum(
            min(next_frame.ms - frame.ms, MAX_INTERVAL_MS)
            for frame, next_frame in zip(hold, hold[1:])
            if frame.points
        )
        invalid_ratio = sum(not frame.points for frame in hold) / len(hold)
        coverage = usable_ms / (hold[-1].ms - hold[0].ms)
        candidates.append(((invalid_ratio, -coverage, number), frames, registration))
    if not candidates:
        raise ValueError("no 80-110 second recording with registration and alternating guided tasks")
    rank, frames, registration = min(candidates, key=lambda item: item[0])
    return rank[-1], frames, registration


def intervals(frames):
    """Pair a sample with the next timestamp, keeping missing time separate."""
    hold = [frame for frame in frames if frame.phase == "hold"]
    for frame, next_frame in zip(hold, hold[1:]):
        end = min(next_frame.ms, frame.ms + MAX_INTERVAL_MS)
        yield frame.ms, end, frame
        if end < next_frame.ms:
            yield end, next_frame.ms, None


def judge(observations):
    """Replay the SessionEngine/ScoreSmoother, Timeline and EpisodeLedger rules."""
    valid_ms = normal_ms = hold_ms = recovery_ms = longest_ms = 0
    ema = onset = last_alert = active_onset = None
    timeline, events = [], []
    for start, end, frame, features, score in observations:
        duration = end - start
        row = dict(startMs=start, endMs=end, task=frame.task if frame else None)
        if score is None:
            if active_onset is not None:
                longest_ms = max(longest_ms, start - active_onset)
                events.append(dict(ms=start, kind="interrupted"))
            ema = active_onset = None
            hold_ms = recovery_ms = 0
            row["state"] = "unmeasurable" if frame else "missing"
        else:
            ema = score if ema is None else ema + (1 - math.exp(-duration / POLICY["tauMs"])) * (score - ema)
            valid_ms += duration
            candidate = ema >= POLICY["threshold"]
            if candidate:
                if hold_ms == 0:
                    onset = start
                hold_ms += duration
                recovery_ms = 0
                if active_onset is None and hold_ms >= POLICY["holdMs"]:
                    active_onset, last_alert = onset, end
                    events.append(dict(ms=end, kind="alert"))
                elif active_onset is not None and end - last_alert >= POLICY["reminderMs"]:
                    last_alert = end
                    events.append(dict(ms=end, kind="reminder"))
            else:
                normal_ms += duration
                hold_ms = 0
                recovery_ms += duration
                if active_onset is not None and recovery_ms >= POLICY["recoveryMs"]:
                    longest_ms = max(longest_ms, end - active_onset)
                    active_onset = None
                    recovery_ms = 0
                    events.append(dict(ms=end, kind="recovered"))
            state = ("deviation" if candidate else "recovering") if active_onset is not None else (
                "pending" if candidate else "normal"
            )
            row.update(features=features, score=score, ema=ema, holdMs=hold_ms,
                       recoveryMs=recovery_ms if active_onset is not None else 0, state=state)
        timeline.append(row)
    if active_onset is not None:
        longest_ms = max(longest_ms, timeline[-1]["endMs"] - active_onset)
    alerts = sum(event["kind"] in ("alert", "reminder") for event in events)
    summary = dict(measuredMs=valid_ms, normalMs=normal_ms, alerts=alerts, longestDeviationMs=longest_ms)
    return timeline, events, summary


def extract(frames, registration):
    from model.inference.frame_features import baseline_geometry, frame_features
    from model.inference.frame_model import DEFAULT_MODEL_DIR, load_frame_model
    from model.inference.schemas import InferenceRequest
    from model.inference.service import FrameInference, transform_probability

    register_start, register_end, baseline = registration
    reference = baseline_geometry(baseline)
    if reference is None:
        raise ValueError("registration geometry is unusable")
    batches = [(a, b, frame, frame_features(frame.points, reference) if frame and frame.points else None)
               for a, b, frame in intervals(frames)]
    measured = [batch for batch in batches if batch[3] is not None]
    if not measured:
        raise ValueError("no usable measurement intervals")
    model = load_frame_model(DEFAULT_MODEL_DIR)
    rf = model.predict_probabilities([batch[3] for batch in measured], reference.shoulder_span)
    scores = [transform_probability(probability) for probability in rf]
    service = FrameInference(model)
    checks = set()
    for indices in (range(len(measured)), [i for i, batch in enumerate(measured) if batch[2].task == "deviation"]):
        if len(indices):
            checks.update(indices[offset * (len(indices) - 1) // 4] for offset in range(5))
    for index in checks:
        start, end, frame, _ = measured[index]
        request = InferenceRequest(
            baseline_id="00000000-0000-0000-0000-000000000000", sequence=index,
            start_ms=start, end_ms=end, t_ms=start, baseline=baseline, phase="running", p=frame.points,
        )
        direct = service.predict(request)
        if not direct["valid"] or not math.isclose(direct["collapse_probability"], scores[index], rel_tol=0, abs_tol=1e-12):
            raise ValueError("direct service score did not match")
    score_iter = iter(scores)
    timeline, events, summary = judge(
        (start, end, frame, features, next(score_iter) if features is not None else None)
        for start, end, frame, features in batches
    )

    def drawing_points(points):
        return [[round(x, 3), round(y, 3)] for x, y, *_ in points] if points else None

    return dict(
        labelKind=LABEL_KIND, policy=POLICY, registerStartMs=register_start, registerEndMs=register_end,
        baseline=drawing_points(baseline),
        frames=[dict(ms=frame.ms, phase=frame.phase, task=frame.task, points=drawing_points(frame.points))
                for frame in frames],
        intervals=timeline, events=events, summary=summary,
    ), len(checks)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--recording", help="choose by filename in model/dataset or 1-based sorted ordinal")
    args = parser.parse_args()
    paths = sorted((REPO / "model" / "dataset").glob("*.json"))
    try:
        number, frames, registration = choose_recording(paths, args.recording)
        replay, checks = extract(frames, registration)
        output = BOOTH / "private" / "service-flow.json"
        output.parent.mkdir(exist_ok=True)
        with TemporaryDirectory(dir=output.parent) as scratch:
            temporary = Path(scratch) / output.name
            temporary.write_text(json.dumps(replay, separators=(",", ":"), allow_nan=False), encoding="utf-8")
            temporary.replace(output)
    except ModuleNotFoundError:
        parser.exit(2, "Install requirements.txt and model/inference/requirements.txt in an external Python environment.\n")
    except (OSError, ValueError, TypeError, KeyError, RuntimeError) as error:
        # Source errors can contain file paths, metadata, or feature values.
        parser.exit(2, f"Could not extract the private replay ({type(error).__name__}). Check the recording and local weights.\n")
    print(f"Recording #{number} of {len(paths)}: {frames[0].ms}-{frames[-1].ms} ms, "
          f"{len(frames)} frames; direct FrameInference parity: {checks}/{checks}.")
    print(f"Wrote private/service-flow.json ({output.stat().st_size:,} bytes).")


if __name__ == "__main__":
    main()
