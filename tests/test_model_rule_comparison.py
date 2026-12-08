"""Test T5 pairing, participant holdout and replay on explicit synthetic frames."""

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from model.analysis.frame_pilot import rule_comparison
from model.analysis.frame_pilot.checkpoint import Checkpoint
from model.analysis.frame_pilot.data import FrameSample
from model.analysis.frame_pilot.train import _prepare_groups
from test_model_frame_holdout import SMALL_CLASSIFIER, SMALL_CORRECTOR, synthetic_captures


class RuleComparisonTest(unittest.TestCase):
    def test_replay_uses_inclusive_threshold_and_resets_at_quality_boundary(self):
        samples = [FrameSample("P001", "synthetic", (label,), chunk, time, label, (.22, 0, 0, 0, 0, 0))
                   for label in (0, 1) for time in range(0, 4000, 500)
                   for chunk in [int(label == 0 and time >= 2000)]]
        rule = rule_comparison.rule_scores(samples)
        self.assertEqual(rule, [.7] * len(samples))
        paired = rule_comparison.evaluate_pair(samples, rule, [.5] * len(samples))
        for method in paired.values():
            self.assertEqual(method["frame"]["confusion_actual_rows_predicted_columns"], [[0, 8], [0, 8]])
            self.assertEqual(method["three_second_exploratory"], {
                "neutral": {"eligible_trials": 1, "detected_trials": 0},
                "deviation": {"eligible_trials": 1, "detected_trials": 1},
            })

    def test_training_excludes_holdout_and_can_resume(self):
        loaded = synthetic_captures()
        groups, spans, _ = _prepare_groups(loaded, {p: "test" for p, _, _ in loaded}, .65,
                                           require_both_classes=False)
        settings = {"config": SMALL_CLASSIFIER, "corrector_config": SMALL_CORRECTOR,
                    "synthetic_shifts_canonical_px": (-6., 0., 6.)}
        rules = {person: rule_comparison.rule_scores(frames) for person, frames in groups.items()}
        with tempfile.TemporaryDirectory(prefix="posegood-t5-synthetic-") as temp:
            checkpoint = Checkpoint(Path(temp) / "fits", "a" * 64)
            with patch.object(rule_comparison, "fit_corrector", wraps=rule_comparison.fit_corrector) as correctors, \
                    patch.object(rule_comparison, "fit_100_views", wraps=rule_comparison.fit_100_views) as classifiers:
                folds = rule_comparison.held_out_folds(groups, spans, settings, rules, 2, checkpoint, lambda *_: None)
            for call in correctors.call_args_list:
                self.assertTrue(all(sample.label == 0 for sample in call.args[0]))
                self.assertFalse({sample.participant for sample in call.args[0]} & set(call.args[4]))
            self.assertEqual(len(correctors.call_args_list), 10)
            self.assertEqual(len(classifiers.call_args_list), len(groups))
            for call in classifiers.call_args_list:
                self.assertFalse({sample.participant for sample in call.args[0]} & call.args[2])
            for fold in folds:
                self.assertNotIn(fold["test_participant"], fold["training_participants"])
                self.assertFalse(fold["test_frames_augmented"])
                self.assertEqual(fold["training_views"], 100 * fold["training_frames"])
                self.assertTrue(all(method["frame"]["reference_support"] + method["frame"]["deviation_support"]
                                    == fold["test_frames"] for method in fold["methods"].values()))
            summary = rule_comparison.summarize_methods(folds)
            self.assertEqual(summary["rf"]["frame"]["complete_groups"], 3)
            self.assertEqual(summary["rf"]["frame"]["single_class_groups"], 1)
            with patch.object(rule_comparison, "fit_corrector", side_effect=AssertionError("unexpected fit")), \
                    patch.object(rule_comparison, "fit_100_views", side_effect=AssertionError("unexpected fit")):
                resumed = rule_comparison.held_out_folds(groups, spans, settings, rules, 2, checkpoint, lambda *_: None)
            self.assertEqual(resumed, folds)

    def test_cli_writes_private_paired_report_and_does_not_overwrite(self):
        with tempfile.TemporaryDirectory(prefix="posegood-t5-cli-synthetic-") as temp:
            root = Path(temp)
            source = root / "captures"
            output = root / "result"
            source.mkdir()
            for index, (_, _, data) in enumerate(synthetic_captures(include_incomplete=False)[:3]):
                (source / f"posture-full--{index}.json").write_text(json.dumps(data), encoding="utf-8")
            command = [sys.executable, "-m", "model.analysis.frame_pilot.rule_comparison", "--input", str(source),
                       "--output", str(output), "--checkpoint-dir", str(root / "checkpoints"),
                       "--allow-unverified-identities", "--workers", "2"]
            result = subprocess.run(command, capture_output=True, text=True, check=False)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertNotIn("synthetic-1", result.stdout + result.stderr)
            report_path = output / "report.json"
            saved = report_path.read_bytes()
            report = json.loads(saved)
            self.assertTrue(report["source_integrity_rechecked"])
            self.assertFalse(report["identity_reviewed"])
            self.assertEqual(report["quality"]["shared_scored_frames"], 66)
            self.assertEqual(len(report["participant_groups"]), 3)
            self.assertEqual(report["participant_groups"][0]["private_name_spellings"], ["synthetic-1"])
            rule_a = report["A_participant_held_out"]["summary"]["rule"]
            rule_b = report["B_exploratory_in_sample"]["summary"]["rule"]
            self.assertEqual(rule_a, rule_b)
            self.assertTrue((output / "catalog.json").is_file())
            second = subprocess.run(command, capture_output=True, text=True, check=False)
            self.assertEqual(second.returncode, 2)
            self.assertEqual(report_path.read_bytes(), saved)


if __name__ == "__main__":
    unittest.main()
