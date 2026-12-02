"""Compare the production rule score with a fixed 100-view frame RF on v8 replays."""

import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
import hashlib
import itertools
import json
import os
from pathlib import Path
import platform
import subprocess
import sys
from time import perf_counter

import joblib
import numpy as np
import sklearn

from model.analysis.replay_pilot.evaluate import scores_and_metrics
from model.analysis.replay_pilot.replay import image_points, normalized_name, private_destination
from model.inference.frame_features import geometry
from model.inference.frame_model import DEFAULT_MODEL_DIR, MODEL_HASHES, FrameRandomForest, load_frame_model
from model.inference.schemas import FeatureDeltas
from model.inference.service import score_feature_deltas

from .augment_100 import TOTAL_VIEWS, fit_100_views
from .checkpoint import Checkpoint
from .holdout import matrix_metrics, summarize
from .holdout_100 import current_hashes, verify_model
from .replay import load_catalog, make_catalog
from .train import _prepare_groups, _references, correct_samples, fit_corrector


RULE_THRESHOLD = 0.7
RF_THRESHOLD = 0.5
METHODS = {"rule": RULE_THRESHOLD, "rf": RF_THRESHOLD}


def rule_scores(samples):
    return [score_feature_deltas(FeatureDeltas(
        head_gap_delta=sample.features[0], lateral_offset_delta=sample.features[1],
        shoulder_tilt_delta=sample.features[2], current_quality=1., baseline_quality=1.,
    ))[0] for sample in samples]


def rf_scores(model, samples, spans):
    batches = defaultdict(list)
    for index, sample in enumerate(samples):
        batches[sample.capture].append((index, sample.features))
    scores = [None] * len(samples)
    for capture, batch in batches.items():
        probabilities = model.predict_probabilities([features for _, features in batch], spans[capture])
        for (index, _), probability in zip(batch, probabilities):
            scores[index] = probability
    return scores


def evaluate_pair(samples, rule, rf):
    methods = {}
    for name, scores in (("rule", rule), ("rf", rf)):
        result = scores_and_metrics(samples, scores, METHODS[name])
        methods[name] = {
            "frame": matrix_metrics(result["window"]["confusion_actual_rows_predicted_columns"]),
            "three_second_exploratory": result["three_second_exploratory"],
        }
    return methods


def summarize_methods(folds):
    totals = {}
    for method in METHODS:
        frame = summarize(folds, method, "frame")
        balanced = [f["methods"][method]["frame"]["balanced_accuracy"] for f in folds]
        complete = [value for value in balanced if value is not None]
        frame["participant_min_balanced_accuracy"] = min(complete)
        frame["participant_max_balanced_accuracy"] = max(complete)
        episodes = [fold["methods"][method]["three_second_exploratory"] for fold in folds]
        totals[method] = {"frame": frame, "three_second_exploratory": {
            label: {key: sum(row[label][key] for row in episodes)
                    for key in ("detected_trials", "eligible_trials")}
            for label in ("neutral", "deviation")
        }}
    return totals


def describe_inputs(loaded, groups, diagnostics, catalog):
    per_person = {person: Counter() for person in groups}
    observed, eligible = Counter(), Counter()
    quality = Counter()
    for person, digest, data in loaded:
        counts = per_person[person]
        counts["captures"] += 1
        counts["total_frames"] += len(data["frames"])
        samples = [sample for sample in groups[person] if sample.capture == digest[:16]]
        valid_times = {sample.time_ms for sample in samples}
        valid_trials = {sample.trial for sample in samples}
        trials = set()
        for frame in data["frames"]:
            if frame["phase"] == "registering":
                counts["registration_frames"] += 1
                continue
            task = frame["task"]
            trials.add((frame["round"], frame["trial"], task, frame["attempt"], frame["segment"]))
            if frame["elapsedMs"] not in valid_times:
                points = image_points(frame)
                # The native rule can calculate geometry on some frames filtered by the shared research gate.
                rule_only = points is not None and all(point[2] is not None for point in points)
                if rule_only and geometry(points) is not None:
                    quality["native_rule_geometry_only_outside_shared_gate"] += 1
        observed.update(trial[2] for trial in trials)
        eligible.update(trial[2] for trial in valid_trials)
        counts["scored_neutral"] += diagnostics[digest].get("valid_neutral", 0)
        counts["scored_deviation"] += diagnostics[digest].get("valid_deviation", 0)
        for reason in ("head_turn", "unmeasurable"):
            excluded = diagnostics[digest].get(f"excluded_{reason}", 0)
            quality[f"shared_excluded_{reason}"] += excluded
            counts["shared_excluded_frames"] += excluded
        quality["dropped_frames_declared"] += diagnostics[digest]["dropped_frames_declared"]
    quality["shared_excluded_frames"] = quality["shared_excluded_head_turn"] + quality["shared_excluded_unmeasurable"]
    quality["rule_only_scored_frames"] = quality["rf_only_scored_frames"] = 0
    quality["shared_scored_frames"] = sum(map(len, groups.values()))
    people = [{"id": person, **per_person[person], "scored_frames": len(groups[person]),
               "private_name_spellings": sorted(name for name, assigned in catalog["name_to_id"].items()
                                                if assigned == person)}
              for person in sorted(groups)]
    trials = {label: {"observed": observed[label], "eligible": eligible[label],
                      "without_scored_frames": observed[label] - eligible[label]}
              for label in ("neutral", "deviation")}
    return people, dict(quality), trials


def held_out_folds(groups, spans, settings, rules, workers, checkpoint, progress):
    people = sorted(groups)
    if len(people) < 3:
        raise ValueError("at least three participant groups are required")
    config = settings["config"]
    corrector_config = settings["corrector_config"]
    shifts = settings["synthetic_shifts_canonical_px"]
    exclusions = [*itertools.combinations(people, 1), *itertools.combinations(people, 2)]

    def prepare_corrector(excluded):
        corrector = checkpoint.load_model("corrector", excluded)
        if corrector is None:
            corrector = fit_corrector(_references(groups, excluded), spans, corrector_config, shifts, excluded)
            checkpoint.save_model("corrector", excluded, corrector)
        else:
            verify_model(corrector, corrector_config, 7)
        return frozenset(excluded), corrector

    correctors = {}
    with ThreadPoolExecutor(max_workers=workers) as pool:
        pending = [pool.submit(prepare_corrector, excluded) for excluded in exclusions]
        for future in as_completed(pending):
            key, corrector = future.result()
            correctors[key] = corrector
            progress("correctors", len(correctors), len(exclusions))

        def score_fold(held):
            fold = checkpoint.load_json("fold", held)
            if fold is not None:
                return fold
            training_people = [person for person in people if person != held]
            training = []
            for person in training_people:
                corrector = correctors[frozenset((held, person))]
                training.extend(correct_samples(corrector, groups[person], spans))
            classifier = checkpoint.load_model("classifier", held)
            if classifier is None:
                classifier = fit_100_views(training, config, {held})
                checkpoint.save_model("classifier", held, classifier)
            else:
                verify_model(classifier, config, 6)
            model = FrameRandomForest(correctors[frozenset((held,))], classifier)
            test = groups[held]
            methods = evaluate_pair(test, rules[held], rf_scores(model, test, spans))
            fold = {"test_participant": held, "training_participants": training_people,
                    "training_frames": len(training), "training_views": len(training) * TOTAL_VIEWS,
                    "test_frames": len(test), "test_frames_augmented": False, "methods": methods}
            checkpoint.save_json("fold", held, fold)
            return fold

        pending = [pool.submit(score_fold, held) for held in people]
        folds = []
        for future in as_completed(pending):
            folds.append(future.result())
            progress("folds", len(folds), len(people))
    return sorted(folds, key=lambda fold: fold["test_participant"])


def write_new_json(path, value):
    with path.open("x", encoding="utf-8") as handle:
        json.dump(value, handle, ensure_ascii=False, indent=2, allow_nan=False)
        handle.write("\n")


def run(args, progress):
    started = perf_counter()
    output = private_destination(args.output)
    checkpoint_dir = private_destination(args.checkpoint_dir)
    if output.exists():
        raise ValueError("output already exists")
    if not checkpoint_dir.exists():
        checkpoint_dir.mkdir(mode=0o700)
    catalog_path = checkpoint_dir / "catalog.json"
    catalog = make_catalog(args.input)
    if catalog_path.exists():
        if json.loads(catalog_path.read_text(encoding="utf-8")) != catalog:
            raise ValueError("checkpoint catalog differs from current inputs")
    else:
        write_new_json(catalog_path, catalog)
    _, loaded = load_catalog(catalog_path, args.allow_unverified_identities)
    candidate_report_path = DEFAULT_MODEL_DIR / "report.json"
    candidate_bytes = candidate_report_path.read_bytes()
    candidate_report = json.loads(candidate_bytes)
    settings = candidate_report["settings"]
    if (settings["seed"] != 7 or settings["threshold"] != RF_THRESHOLD
            or settings["classifier_training"] != "cross_fitted_corrector_100_training_views"
            or candidate_report["model_artifact_sha256"] != MODEL_HASHES):
        raise ValueError("stored candidate settings differ from the protocol")
    people = sorted({person for person, _, _ in loaded})
    groups, spans, diagnostics = _prepare_groups(
        loaded, {person: "test" for person in people}, settings["visibility_minimum"], require_both_classes=False)
    participant_rows, quality, trials = describe_inputs(loaded, groups, diagnostics, catalog)
    inputs = sorted(digest for _, digest, _ in loaded)
    captures = len(loaded)
    del loaded

    revision = subprocess.run(["git", "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
    code_hashes = current_hashes()
    source_files = [Path(__file__), *(Path(__file__).parents[2] / "inference" / name
                                    for name in ("frame_features.py", "frame_model.py", "schemas.py", "service.py"))]
    for path in source_files:
        code_hashes[path.relative_to(Path(__file__).parents[2]).as_posix()] = hashlib.sha256(path.read_bytes()).hexdigest()
    environment = {"python": sys.version.split()[0], "numpy": np.__version__, "scikit_learn": sklearn.__version__,
                   "joblib": joblib.__version__, "platform": platform.platform(), "cpu_count": os.cpu_count()}
    fingerprint_data = {"catalog_sha256": hashlib.sha256(catalog_path.read_bytes()).hexdigest(),
                        "candidate_report_sha256": hashlib.sha256(candidate_bytes).hexdigest(),
                        "code_sha256": code_hashes, "environment": environment,
                        "thresholds": METHODS}
    fingerprint = hashlib.sha256(json.dumps(fingerprint_data, sort_keys=True).encode()).hexdigest()
    checkpoint = Checkpoint(checkpoint_dir / "fits", fingerprint)
    rules = {person: rule_scores(groups[person]) for person in people}
    candidate = load_frame_model(DEFAULT_MODEL_DIR)
    in_sample = [{"participant": person, "methods": evaluate_pair(
        groups[person], rules[person], rf_scores(candidate, groups[person], spans))} for person in people]
    progress("stored_candidate", len(people), len(people))
    folds = held_out_folds(groups, spans, settings, rules, args.workers, checkpoint, progress)
    if (hashlib.sha256(catalog_path.read_bytes()).hexdigest() != fingerprint_data["catalog_sha256"]
            or candidate_report_path.read_bytes() != candidate_bytes):
        raise ValueError("catalog or stored settings changed during evaluation")
    load_catalog(catalog_path, args.allow_unverified_identities)
    report = {"schema_version": "frame-rule-comparison-v1", "identity_reviewed": False,
              "participants": len(people), "captures": captures, "participant_groups": participant_rows,
              "data_format": "observation-keypoint-replay-v8", "input_sha256": inputs,
              "code_revision": revision, **fingerprint_data, "source_integrity_rechecked": True,
              "settings": {**settings, "workers": args.workers, "rule_threshold": RULE_THRESHOLD,
                           "rf_threshold": RF_THRESHOLD, "training_views_per_frame": TOTAL_VIEWS,
                           "replay": "replay_pilot frame timestamps and chunk boundaries, 3000 ms"},
              "quality": quality, "replay_trials": trials,
              "A_participant_held_out": {"folds": folds, "summary": summarize_methods(folds)},
              "B_exploratory_in_sample": {"stored_model_training_captures": candidate_report["captures"],
                                          "stored_model_training_overlap": "not_verifiable_from_public_artifacts",
                                          "model_artifact_sha256": MODEL_HASHES, "participant_results": in_sample,
                                          "summary": summarize_methods(in_sample)},
              "limitations": ["Guided tasks are weak labels; identities are provisional.",
                              "Adjacent frames are correlated; the sample unit is the participant group.",
                              "The stored candidate result is exploratory and has no independent test set here.",
                              "Replay does not measure real-world alerts or deployment latency."],
              "elapsed_seconds": perf_counter() - started}
    output.mkdir(mode=0o700)
    write_new_json(output / "catalog.json", catalog)
    write_new_json(output / "report.json", report)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--checkpoint-dir", required=True)
    parser.add_argument("--allow-unverified-identities", action="store_true", required=True)
    parser.add_argument("--workers", type=int, default=2, choices=range(1, 13))
    args = parser.parse_args()

    def progress(stage, done, total):
        if done == 1 or done == total or done % 5 == 0:
            print(f"{stage}: {done}/{total}", flush=True)

    try:
        report = run(args, progress)
    except (KeyError, OSError, RuntimeError, TypeError, ValueError, subprocess.CalledProcessError) as exc:
        print(f"T5 stopped ({type(exc).__name__}); verify private inputs and checkpoint settings.", file=sys.stderr)
        return 2
    print(f"T5 completed: {report['participants']} groups, {report['captures']} captures, "
          f"{report['elapsed_seconds']:.1f}s; identity_reviewed=false.", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
