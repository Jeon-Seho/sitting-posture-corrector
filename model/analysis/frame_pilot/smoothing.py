"""Choose the judge's score-smoothing time constant (plan 0109, step 3) from held-out frame scores.

Two steps, both writing only to private paths outside Git:

``scores``   Out-of-fold frame RF scores. Each development participant is scored by a model trained
             without them (the same cross-fitted corrector + 100-view classifier recipe as
             ``holdout_100``); test participants are scored by one model trained on all development
             participants. The deployed all-data weights are never used: they saw every participant,
             so their scores are too smooth and would pick a too small time constant.
``evaluate`` Development participants only: measure how long and how deep scores stay on the wrong side
             of the threshold, derive the time-constant range, and replay the judge rules for each
             candidate. A chosen value may be checked once on test participants (``--confirm-tau-ms``);
             test results are never used to choose.

Labels are guided tasks, not ground truth. Nothing here is a validated accuracy or delay claim.
"""

import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
import json
import math
from pathlib import Path
import statistics
import sys

import numpy as np

from model.analysis.replay_pilot.replay import private_destination

from .augment_100 import fit_100_views
from .frames import MIN_VISIBILITY
from .replay import load_catalog
from .train import (CONFIGS, CORRECTOR_CONFIG, TRAIN_SHIFTS, _prepare_groups, _references,
                    correct_samples, cross_fitted_training, fit_corrector, predict_scores)


SCORES_SCHEMA = "frame-smoothing-scores-v1"
REPORT_SCHEMA = "frame-smoothing-report-v1"
THRESHOLD = 0.7          # service policy default (ADR 0054: RF 0.5 maps to 0.7)
HOLD_MS = 3000
RECOVERY_MS = 3000
REMINDER_MS = 60000
MAX_INTERVAL_MS = 500     # one frame counts at most 0.5 s (plan 0084, item 14)
SETTLE_MS = 1000          # skip the first second of each guided task when measuring steady noise
CANDIDATES_MS = (0, 250, 500, 750, 1000, 1500)
RANGE_MS = (200, 1500)    # plan 0109: far above the frame interval, well below the 3 s hold


def service_score(probability):
    """Same mapping as ``model.inference.service.transform_probability`` (RF 0.5 -> 0.7)."""
    return 1.4 * probability if probability <= .5 else .4 + .6 * probability


# --------------------------------------------------------------------------- scores

def out_of_fold_rows(groups, spans, test_participants=(), *, config=CONFIGS[1],
                     corrector_config=CORRECTOR_CONFIG, shifts=TRAIN_SHIFTS, fit=fit_100_views,
                     workers=1, progress=None):
    """Score every frame with a model that never saw its participant.

    Development participants: leave one out among development participants only.
    Test participants: one model trained on all development participants.
    """
    test = set(test_participants)
    if test - set(groups):
        raise ValueError("test participant has no frames")
    dev_groups = {person: samples for person, samples in groups.items() if person not in test}
    if len(dev_groups) < 3:
        raise ValueError("at least three development participants are required")
    report = progress if progress is not None else lambda *_: None

    def score(held):
        if held in test:
            forbidden = set(test)
            training = cross_fitted_training(dev_groups, spans, set(), corrector_config, shifts)
            references = _references(dev_groups, set())
            split = "test"
        else:
            forbidden = set(test) | {held}
            training = cross_fitted_training(dev_groups, spans, {held}, corrector_config, shifts)
            references = _references(dev_groups, {held})
            split = "dev"
        if {sample.participant for sample in training} & forbidden:
            raise ValueError("held-out participant in training")
        corrector = fit_corrector(references, spans, corrector_config, shifts, forbidden)
        classifier = fit(training, config, forbidden)
        samples = correct_samples(corrector, groups[held], spans)
        return [{"participant": s.participant, "capture": s.capture, "trial": list(s.trial), "chunk": s.chunk,
                 "time_ms": s.time_ms, "label": s.label, "raw_score": p, "score": service_score(p),
                 "split": split}
                for s, p in zip(samples, predict_scores(classifier, samples))]

    if not isinstance(workers, int) or isinstance(workers, bool) or not 1 <= workers <= 4:
        raise ValueError("workers must be between one and four")
    people = sorted(groups)
    rows = []
    with ThreadPoolExecutor(max_workers=workers) as pool:
        jobs = {pool.submit(score, person): person for person in people}
        for done, future in enumerate(as_completed(jobs), 1):
            rows.extend(future.result())
            report("scored_participants", done, len(people))
    rows.sort(key=lambda row: (row["participant"], row["capture"], row["time_ms"]))
    return rows


# --------------------------------------------------------------------------- streams

def streams(rows, max_interval_ms=MAX_INTERVAL_MS):
    """Order each capture's frames in time and give each a judge interval [start, end).

    A frame continues the previous one when the gap is at most ``max_interval_ms`` and either the
    sample chunk is the same, or only the guided task changed with no dropped frame between (gap at
    most 1.5 typical frame intervals). Anything else is a break: the judge treats it like a missing or
    unmeasurable span and clears its state, as the service does.
    """
    by_capture = defaultdict(list)
    for row in rows:
        by_capture[(row["participant"], row["capture"])].append(row)
    result = []
    for key in sorted(by_capture):
        frames = sorted(by_capture[key], key=lambda row: row["time_ms"])
        gaps = [b["time_ms"] - a["time_ms"] for a, b in zip(frames, frames[1:])
                if a["chunk"] == b["chunk"] and b["time_ms"] > a["time_ms"]]
        typical = min(statistics.median(gaps), max_interval_ms) if gaps else max_interval_ms
        stream = []
        for index, row in enumerate(frames):
            previous = frames[index - 1] if index else None
            continuous = False
            if previous is not None:
                gap = row["time_ms"] - previous["time_ms"]
                same_chunk = row["chunk"] == previous["chunk"]
                task_change = tuple(row["trial"]) != tuple(previous["trial"]) and gap <= 1.5 * typical
                continuous = 0 < gap <= max_interval_ms and (same_chunk or task_change)
            stream.append({"start": row["time_ms"], "label": row["label"], "score": row["score"],
                           "trial": tuple(row["trial"]), "continuous": continuous})
        for index, frame in enumerate(stream):
            following = stream[index + 1] if index + 1 < len(stream) else None
            if following is not None and following["continuous"]:
                frame["end"] = following["start"]
            else:
                frame["end"] = frame["start"] + typical
        result.append({"participant": key[0], "capture": key[1], "frames": stream})
    return result


def smooth(frames, tau_ms):
    """Plan 0109 smoothing: s += (1 - exp(-dt/tau)) * (p - s), cleared at every break."""
    if tau_ms < 0:
        raise ValueError("time constant must not be negative")
    values, value = [], None
    for frame in frames:
        if value is None or not frame["continuous"] or tau_ms == 0:
            value = frame["score"]
        else:
            value += (1 - math.exp(-(frame["end"] - frame["start"]) / tau_ms)) * (frame["score"] - value)
        values.append(value)
    return values


def judge(frames, scores, threshold=THRESHOLD, hold_ms=HOLD_MS, recovery_ms=RECOVERY_MS,
          reminder_ms=REMINDER_MS):
    """The service judge rules (SessionJudge/SessionEngine) on one continuous-or-broken stream."""
    events, hold, recovery, active, onset = [], 0, 0, None, 0
    for frame, score in zip(frames, scores):
        if not frame["continuous"] and active is not None:
            events.append({"kind": "interrupted", "at": frame["start"]})
        if not frame["continuous"]:
            active, hold, recovery = None, 0, 0
        candidate = score >= threshold
        duration = frame["end"] - frame["start"]
        if candidate and hold == 0:
            onset = frame["start"]
        if candidate:
            hold, recovery = hold + duration, 0
        else:
            hold, recovery = 0, recovery + duration
        end = frame["end"]
        if candidate and active is None and hold >= hold_ms:
            active = {"onset": onset, "last_alert": end}
            events.append({"kind": "collapse_confirmed", "at": end, "onset": onset})
        elif not candidate and active is not None and recovery >= recovery_ms:
            events.append({"kind": "recovery_confirmed", "at": end, "onset": active["onset"]})
            active, recovery = None, 0
        elif candidate and active is not None and end - active["last_alert"] >= reminder_ms:
            active["last_alert"] = end
            events.append({"kind": "reminder", "at": end, "onset": active["onset"]})
    return events


# --------------------------------------------------------------------------- measurement

def _quantiles(values):
    if not values:
        return None
    array = np.asarray(values, dtype=float)
    return {"n": len(values), "median": float(np.median(array)),
            "p90": float(np.percentile(array, 90)), "p95": float(np.percentile(array, 95))}


def _steady(frames, settle_ms):
    """True for frames at least ``settle_ms`` into a continuous run of the same guided task."""
    flags, task_start = [], None
    for index, frame in enumerate(frames):
        if not frame["continuous"] or index == 0 or frame["trial"] != frames[index - 1]["trial"]:
            task_start = frame["start"]
        flags.append(frame["start"] - task_start >= settle_ms)
    return flags


def measure(all_streams, threshold=THRESHOLD, settle_ms=SETTLE_MS):
    """Raw-score noise in steady guided tasks, split by direction.

    down: deviation task but score below the threshold (would look like a recovery).
    up:   neutral task but score at or above the threshold (would look like a deviation).
    For each wrong-side run: its length D, the level before it s0 (mean of up to five preceding
    right-side frames of the same run of the task) and its furthest score q.
    """
    runs = {"down": [], "up": []}
    levels = {0: [], 1: []}
    flips, steady_ms = 0, 0.0
    for stream in all_streams:
        frames = stream["frames"]
        steady = _steady(frames, settle_ms)
        current = None
        history = []
        for index, frame in enumerate(frames):
            same_run = index and frame["continuous"] and frame["trial"] == frames[index - 1]["trial"]
            if not same_run:
                history = []
                if current is not None:
                    _close(current, runs)
                current = None
            if not steady[index]:
                continue
            levels[frame["label"]].append(frame["score"])
            steady_ms += frame["end"] - frame["start"]
            if index and same_run and steady[index - 1] and \
                    (frames[index - 1]["score"] >= threshold) != (frame["score"] >= threshold):
                flips += 1
            wrong = frame["score"] < threshold if frame["label"] == 1 else frame["score"] >= threshold
            if wrong:
                if current is None:
                    direction = "down" if frame["label"] == 1 else "up"
                    current = {"direction": direction, "duration": 0.0, "scores": [],
                               "before": list(history[-5:])}
                current["duration"] += frame["end"] - frame["start"]
                current["scores"].append(frame["score"])
            else:
                if current is not None:
                    _close(current, runs)
                    current = None
                history.append(frame["score"])
        if current is not None:
            _close(current, runs)
    summary = {}
    for direction, items in runs.items():
        complete = [item for item in items if item["s0"] is not None]
        summary[direction] = {
            "runs": len(items), "runs_with_level_before": len(complete),
            "duration_ms": _quantiles([item["duration"] for item in items]),
            "s0_median": statistics.median([item["s0"] for item in complete]) if complete else None,
            "q_median": statistics.median([item["q"] for item in complete]) if complete else None,
        }
    return {
        "threshold": threshold, "settle_ms": settle_ms,
        "neutral_level_a": statistics.median(levels[0]) if levels[0] else None,
        "deviation_level_b": statistics.median(levels[1]) if levels[1] else None,
        "steady_frames": {"neutral": len(levels[0]), "deviation": len(levels[1])},
        "steady_minutes": steady_ms / 60000,
        "raw_flips_per_minute": flips / (steady_ms / 60000) if steady_ms else None,
        "wrong_side": summary,
    }


def _close(run, runs):
    q = min(run["scores"]) if run["direction"] == "down" else max(run["scores"])
    s0 = statistics.mean(run["before"]) if run["before"] else None
    runs[run["direction"]].append({"duration": run["duration"], "q": q, "s0": s0})


def onset_delay(tau_ms, a, b, threshold=THRESHOLD):
    """Extra time for the smoothed score to cross the threshold going a -> b (a < T <= b)."""
    return tau_ms * math.log((b - a) / (b - threshold))


def recovery_delay(tau_ms, a, b, threshold=THRESHOLD):
    """Extra time for the smoothed score to fall below the threshold going b -> a (a < T <= b)."""
    return tau_ms * math.log((b - a) / (threshold - a))


def bounds(measured, allowed_delay_ms=None, threshold=THRESHOLD, quantile="p95"):
    """tau >= D / ln(|s0 - q| / |T - q|) for each direction; tau <= allowed / max(onset, recovery factor)."""
    lower = {}
    for direction, values in measured["wrong_side"].items():
        duration, s0, q = values["duration_ms"], values["s0_median"], values["q_median"]
        if duration is None or s0 is None or q is None or (s0 - threshold) * (q - threshold) >= 0 \
                or abs(threshold - q) == 0:
            lower[direction] = None
            continue
        lower[direction] = duration[quantile] / math.log(abs(s0 - q) / abs(threshold - q))
    known = [value for value in lower.values() if value is not None]
    a, b = measured["neutral_level_a"], measured["deviation_level_b"]
    upper = factor = None
    straddles = a is not None and b is not None and a < threshold < b
    if straddles:
        factor = max(math.log((b - a) / (b - threshold)), math.log((b - a) / (threshold - a)))
        if allowed_delay_ms is not None:
            upper = allowed_delay_ms / factor
    return {"quantile": quantile, "lower_by_direction_ms": lower,
            "lower_ms": max(known) if known else None,
            "levels_straddle_threshold": straddles, "delay_factor": factor,
            "allowed_delay_ms": allowed_delay_ms, "upper_ms": upper, "range_ms": list(RANGE_MS),
            "conflict": (max(known) > upper) if known and upper is not None else None}


# --------------------------------------------------------------------------- replay

def replay(all_streams, tau_ms, threshold=THRESHOLD, settle_ms=SETTLE_MS, hold_ms=HOLD_MS,
           recovery_ms=RECOVERY_MS, reminder_ms=REMINDER_MS):
    """Judge every stream with smoothing ``tau_ms`` and summarise per guided task run."""
    flips, steady_ms = 0, 0.0
    deviation_runs = confirmed = short_runs = false_confirms = 0
    neutral_ms = 0.0
    onset, recovery, per_run_onset, per_run_recovery = [], [], {}, {}
    for stream in all_streams:
        frames = stream["frames"]
        scores = smooth(frames, tau_ms)
        events = judge(frames, scores, threshold, hold_ms, recovery_ms, reminder_ms)
        steady = _steady(frames, settle_ms)
        for index in range(1, len(frames)):
            if steady[index] and steady[index - 1] and frames[index]["continuous"] \
                    and frames[index]["trial"] == frames[index - 1]["trial"] \
                    and (scores[index] >= threshold) != (scores[index - 1] >= threshold):
                flips += 1
        steady_ms += sum(f["end"] - f["start"] for f, s in zip(frames, steady) if s)
        for key, run in _task_runs(frames).items():
            span_start, span_end, label, after_deviation = run
            inside = [e for e in events if span_start < e["at"] <= span_end]
            run_id = (stream["participant"], stream["capture"], key)
            if label == 1:
                if span_end - span_start < hold_ms:
                    short_runs += 1
                    continue
                deviation_runs += 1
                confirms = [e["at"] for e in inside if e["kind"] == "collapse_confirmed"]
                if confirms:
                    confirmed += 1
                    onset.append(confirms[0] - span_start)
                    per_run_onset[run_id] = confirms[0] - span_start
            else:
                neutral_ms += span_end - span_start
                false_confirms += sum(1 for e in inside if e["kind"] == "collapse_confirmed")
                recoveries = [e["at"] for e in inside if e["kind"] == "recovery_confirmed"]
                if after_deviation and recoveries:
                    recovery.append(recoveries[0] - span_start)
                    per_run_recovery[run_id] = recoveries[0] - span_start
    return {
        "tau_ms": tau_ms,
        "flips_per_minute": flips / (steady_ms / 60000) if steady_ms else None,
        "deviation_runs_at_least_hold": deviation_runs,
        "deviation_confirmed_rate": confirmed / deviation_runs if deviation_runs else None,
        "onset_latency_ms": _quantiles(onset),
        "recovery_latency_ms": _quantiles(recovery),
        "false_confirms": false_confirms,
        "false_confirms_per_neutral_hour": false_confirms / (neutral_ms / 3_600_000) if neutral_ms else None,
        "short_deviation_runs": short_runs,
        "short_deviation_status": "not_measurable_no_short_guided_deviations" if short_runs == 0
        else "counted_not_scored",
    }, per_run_onset, per_run_recovery


def _task_runs(frames):
    """Continuous runs of one guided task: key -> (start, end, label, follows a deviation run)."""
    runs, key = {}, None
    for index, frame in enumerate(frames):
        if index == 0 or not frame["continuous"] or frame["trial"] != frames[index - 1]["trial"]:
            after = bool(index and frame["continuous"] and frames[index - 1]["label"] == 1)
            key = (frame["trial"], frame["start"])
            runs[key] = [frame["start"], frame["end"], frame["label"], after]
        runs[key][1] = frame["end"]
    return {k: tuple(v) for k, v in runs.items()}


def _added(base, other):
    deltas = [other[key] - base[key] for key in base.keys() & other.keys()]
    return _quantiles(deltas)


def evaluate(rows, candidates=CANDIDATES_MS, *, allowed_delay_ms=None, min_flip_reduction=None,
             confirm_tau_ms=None, threshold=THRESHOLD, settle_ms=SETTLE_MS):
    if 0 not in candidates or any(value < 0 for value in candidates):
        raise ValueError("candidates must include 0 (no smoothing) and be non-negative")
    dev = [row for row in rows if row["split"] == "dev"]
    test = [row for row in rows if row["split"] == "test"]
    if len({row["participant"] for row in dev}) < 3:
        raise ValueError("at least three development participants are required")
    dev_streams = streams(dev)
    measured = measure(dev_streams, threshold, settle_ms)
    limits = bounds(measured, allowed_delay_ms, threshold)
    results, onsets, recoveries = {}, {}, {}
    for tau in sorted(set(candidates)):
        results[tau], onsets[tau], recoveries[tau] = replay(dev_streams, tau, threshold, settle_ms)
    base = results[0]
    for tau, result in results.items():
        result["added_onset_ms"] = _added(onsets[0], onsets[tau])
        result["added_recovery_ms"] = _added(recoveries[0], recoveries[tau])
        result["expected_onset_delay_ms"] = (onset_delay(tau, measured["neutral_level_a"],
                                                         measured["deviation_level_b"], threshold)
                                             if limits["levels_straddle_threshold"] else None)
        result["expected_recovery_delay_ms"] = (recovery_delay(tau, measured["neutral_level_a"],
                                                               measured["deviation_level_b"], threshold)
                                                if limits["levels_straddle_threshold"] else None)
        result["checks"] = _checks(tau, result, base, limits, allowed_delay_ms, min_flip_reduction)
    passing = [tau for tau in sorted(results) if tau > 0 and results[tau]["checks"]["passes"]]
    report = {
        "schema_version": REPORT_SCHEMA,
        "purpose": "choose_judge_score_smoothing_time_constant_plan_0109",
        "participants": {"dev": len({row["participant"] for row in dev}),
                         "test": len({row["participant"] for row in test})},
        "settings": {"threshold": threshold, "hold_ms": HOLD_MS, "recovery_ms": RECOVERY_MS,
                     "reminder_ms": REMINDER_MS, "max_interval_ms": MAX_INTERVAL_MS, "settle_ms": settle_ms,
                     "candidates_ms": sorted(set(candidates)), "allowed_delay_ms": allowed_delay_ms,
                     "min_flip_reduction": min_flip_reduction, "score": "service_score_of_out_of_fold_rf"},
        "measurement": measured, "bounds": limits, "candidates": [results[tau] for tau in sorted(results)],
        "selection": {
            "status": "selected" if passing else
            ("needs_allowed_delay_and_flip_target" if allowed_delay_ms is None or min_flip_reduction is None
             else "no_candidate_passes"),
            "tau_ms": passing[0] if passing else None,
            "rule": "smallest candidate > 0 inside the range that passes every check on development participants",
        },
        "limitations": [
            "Guided task labels are not ground truth; task boundaries include the person's own movement time.",
            "Excluded frames are absent from the samples; a short exclusion inside a task may be read as continuous.",
            "Replay intervals come from capture timing, which can differ from the service frame rate.",
            "Scores are not calibrated probabilities; delays and rates here are not validated service claims.",
        ],
    }
    if confirm_tau_ms is not None:
        if not test:
            raise ValueError("no test participants to confirm on")
        test_streams = streams(test)
        test_base, test_onset0, test_recovery0 = replay(test_streams, 0, threshold, settle_ms)
        test_result, test_onset, test_recovery = replay(test_streams, confirm_tau_ms, threshold, settle_ms)
        test_result["added_onset_ms"] = _added(test_onset0, test_onset)
        test_result["added_recovery_ms"] = _added(test_recovery0, test_recovery)
        report["test_confirmation"] = {"note": "checked once after choosing; never used to choose",
                                       "baseline": test_base, "chosen": test_result}
    return report


def _checks(tau, result, base, limits, allowed_delay_ms, min_flip_reduction):
    low, high = RANGE_MS
    checks = {"in_fixed_range": tau == 0 or low <= tau <= high}
    if limits["lower_ms"] is not None:
        checks["at_least_lower_bound"] = tau >= limits["lower_ms"]
    if limits["upper_ms"] is not None:
        checks["at_most_upper_bound"] = tau <= limits["upper_ms"]
    if min_flip_reduction is not None and base["flips_per_minute"]:
        checks["flip_reduction"] = (1 - result["flips_per_minute"] / base["flips_per_minute"]) >= min_flip_reduction
    if base["deviation_confirmed_rate"] is not None and result["deviation_confirmed_rate"] is not None:
        checks["confirms_not_fewer"] = result["deviation_confirmed_rate"] >= base["deviation_confirmed_rate"]
    if base["false_confirms_per_neutral_hour"] is not None and result["false_confirms_per_neutral_hour"] is not None:
        checks["false_confirms_not_more"] = (result["false_confirms_per_neutral_hour"]
                                             <= base["false_confirms_per_neutral_hour"])
    if allowed_delay_ms is not None:
        for name in ("added_onset_ms", "added_recovery_ms"):
            added = result[name]
            if added is not None:
                checks[name + "_p90_within_allowed"] = added["p90"] <= allowed_delay_ms
    required = allowed_delay_ms is not None and min_flip_reduction is not None
    checks["passes"] = required and all(value for key, value in checks.items() if key != "passes")
    return checks


# --------------------------------------------------------------------------- CLI

def _write_jsonl(path, rows):
    with path.open("x", encoding="utf-8") as handle:
        handle.write(json.dumps({"schema_version": SCORES_SCHEMA}) + "\n")
        for row in rows:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")


def read_scores(path):
    lines = Path(path).read_text(encoding="utf-8").splitlines()
    if not lines or json.loads(lines[0]).get("schema_version") != SCORES_SCHEMA:
        raise ValueError("not a frame smoothing score file")
    return [json.loads(line) for line in lines[1:] if line.strip()]


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    commands = parser.add_subparsers(dest="command", required=True)
    scores = commands.add_parser("scores", help="out-of-fold frame scores (trains one model per participant)")
    scores.add_argument("--catalog", required=True)
    scores.add_argument("--output", required=True, help="new private .jsonl outside Git")
    scores.add_argument("--test-participant", action="append", default=[],
                        help="anonymous P-number kept out of every development model; repeat for several")
    scores.add_argument("--workers", type=int, default=1)
    scores.add_argument("--allow-unverified-identities", action="store_true")
    evaluate_cmd = commands.add_parser("evaluate", help="measure noise, bound and replay time constants")
    evaluate_cmd.add_argument("--scores", required=True)
    evaluate_cmd.add_argument("--output", required=True, help="new private report .json outside Git")
    evaluate_cmd.add_argument("--allowed-delay-ms", type=float,
                              help="team decision: extra onset and recovery delay allowed (step 1)")
    evaluate_cmd.add_argument("--min-flip-reduction", type=float,
                              help="required fraction of steady good/bad flips removed, e.g. 0.5")
    evaluate_cmd.add_argument("--candidates-ms", type=float, nargs="+", default=list(CANDIDATES_MS))
    evaluate_cmd.add_argument("--confirm-tau-ms", type=float,
                              help="already chosen value to check once on test participants")
    args = parser.parse_args(argv)
    try:
        output = private_destination(args.output)
        if output.exists():
            raise ValueError("output must not exist")
        if args.command == "scores":
            catalog, loaded = load_catalog(args.catalog, args.allow_unverified_identities)
            people = sorted({person for person, _, _ in loaded})
            assignments = {person: "train" for person in people}
            groups, spans, _ = _prepare_groups(loaded, assignments, MIN_VISIBILITY, require_both_classes=False)
            rows = out_of_fold_rows(groups, spans, args.test_participant, workers=args.workers,
                                    progress=lambda stage, done, total: print(f"{stage} {done}/{total}",
                                                                              file=sys.stderr))
            _write_jsonl(output, rows)
            print(f"Scored {len(rows)} frames; identity_reviewed={catalog.get('identity_reviewed') is True}.")
        else:
            report = evaluate(read_scores(args.scores), tuple(args.candidates_ms),
                              allowed_delay_ms=args.allowed_delay_ms, min_flip_reduction=args.min_flip_reduction,
                              confirm_tau_ms=args.confirm_tau_ms)
            with output.open("x", encoding="utf-8") as handle:
                json.dump(report, handle, ensure_ascii=False, indent=2)
                handle.write("\n")
            print(f"Selection: {report['selection']['status']} tau_ms={report['selection']['tau_ms']}")
    except (ValueError, KeyError, TypeError, OSError) as exc:
        # Paths and participant names are private.
        print(f"Smoothing evaluation failed: {type(exc).__name__}. Check the private input and output.",
              file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
