"""Plan 0109 step 3: smoothing time-constant evaluation on synthetic scores and captures only."""

import json
import math
from pathlib import Path
import tempfile
import unittest

from model.analysis.frame_pilot import smoothing
from model.analysis.frame_pilot.augment_100 import fit_100_views
from model.analysis.frame_pilot.train import _prepare_groups
from test_model_frame_holdout import SMALL_CLASSIFIER, SMALL_CORRECTOR, synthetic_captures


ROOT = Path(__file__).resolve().parents[1]
CASES = ROOT / "contracts/realtime/parity/judge-cases.json"


def frames(scores, step=100, start=0, labels=None, breaks=()):
    """Continuous synthetic frames; indexes in ``breaks`` start a new stream piece."""
    result = []
    for index, score in enumerate(scores):
        t = start + index * step
        result.append({"start": t, "end": t + step, "score": score,
                       "label": labels[index] if labels else 1, "trial": ("t",),
                       "continuous": index > 0 and index not in breaks})
    return result


def rows(participant, pattern, step=100, capture="c"):
    """Rows for one capture: pattern is a list of (label, scores) tasks recorded back to back."""
    out, t, chunk = [], 0, 0
    for task, (label, scores) in enumerate(pattern):
        chunk += 1
        for score in scores:
            out.append({"participant": participant, "capture": capture, "trial": [1, task, label], "chunk": chunk,
                        "time_ms": t, "label": label, "raw_score": score, "score": score, "split": "dev"})
            t += step
    return out


class SmoothingFormulaTest(unittest.TestCase):
    def test_service_score_matches_the_inference_service(self):
        try:
            from model.inference.service import transform_probability
        except ImportError:  # training-only environments have no service dependencies
            self.skipTest("service dependencies are not installed")
        for p in (0, .1, .43, .5, .67, .9, 1):
            self.assertAlmostEqual(smoothing.service_score(p), transform_probability(p))

    def test_zero_time_constant_is_the_raw_score_and_breaks_restart(self):
        scores = [.2, .9, .9, .5]
        self.assertEqual(smoothing.smooth(frames(scores), 0), scores)
        smoothed = smoothing.smooth(frames(scores, breaks={3}), 1000)
        self.assertEqual(smoothed[0], .2)
        self.assertAlmostEqual(smoothed[1], .2 + (1 - math.exp(-.1)) * .7)
        self.assertEqual(smoothed[3], .5)

    def test_same_scores_mix_the_same_over_the_same_time(self):
        two = smoothing.smooth(frames([.8, .5, .5], step=50), 1000)[-1]
        one = smoothing.smooth([{"start": 0, "end": 50, "score": .8, "continuous": False},
                                {"start": 50, "end": 150, "score": .5, "continuous": True}], 1000)[-1]
        self.assertAlmostEqual(two, one)

    def test_notice_example_one(self):
        values = smoothing.smooth(frames([.80, .78, .50, .81, .79]), 1000)
        for actual, expected in zip(values, (.800, .798, .770, .774, .775)):
            self.assertAlmostEqual(actual, expected, delta=5e-4)

    def test_delay_formulas(self):
        self.assertAlmostEqual(smoothing.onset_delay(1000, .2, .9), 1252.76, places=2)
        self.assertAlmostEqual(smoothing.recovery_delay(1000, .2, .9), 336.47, places=2)
        self.assertAlmostEqual(smoothing.onset_delay(500, .3, .8), 804.72, places=2)


class JudgeParityTest(unittest.TestCase):
    """The Python judge must give the shared Java cases' events for all-valid, gap-free streams."""

    def test_shared_smoothing_cases(self):
        cases = {case["name"]: case for case in json.loads(CASES.read_text(encoding="utf-8"))["cases"]}
        for name in ("smoothing-dip-keeps-hold", "smoothing-off-dip-restarts-hold", "smoothing-uneven-intervals",
                     "t10-collapse-reminder-recovery", "reminders-recovery-break"):
            case = cases[name]
            with self.subTest(case=name):
                stream = [{"start": r[1], "end": r[2], "score": r[5], "label": 1, "trial": ("t",),
                           "continuous": i > 0} for i, r in enumerate(case["observations"])]
                policy = case["policy"]
                events = smoothing.judge(stream, smoothing.smooth(stream, case.get("smoothing_ms", 0)),
                                         policy["threshold"], policy["hold_ms"], policy["recovery_ms"],
                                         policy["reminder_ms"])
                expected = [(e["kind"], e["timestamp_ms"], e["onset_ms"]) for e in case["expected"]["events"]
                            if e["kind"] in ("collapse_confirmed", "recovery_confirmed", "reminder")]
                self.assertEqual([(e["kind"], e["at"], e["onset"]) for e in events], expected)


class StreamTest(unittest.TestCase):
    def test_continuity_intervals_and_breaks(self):
        data = rows("P001", [(0, [.1] * 3), (1, [.9] * 3)])
        data[-1]["time_ms"] += 600  # a gap over 0.5 s breaks the stream
        stream = smoothing.streams(data)[0]["frames"]
        self.assertEqual([f["continuous"] for f in stream], [False, True, True, True, True, False])
        self.assertEqual([f["end"] - f["start"] for f in stream], [100] * 6)

    def test_chunk_change_inside_the_same_task_is_a_break(self):
        data = rows("P001", [(1, [.9] * 4)])
        for row in data[2:]:
            row["chunk"] = 9  # e.g. an excluded frame or a marker between them
        stream = smoothing.streams(data)[0]["frames"]
        self.assertEqual([f["continuous"] for f in stream], [False, True, False, True])


class MeasureAndBoundsTest(unittest.TestCase):
    def test_wrong_side_runs_levels_and_bounds(self):
        deviation = [.85] * 15 + [.5] * 3 + [.85] * 12   # one 300 ms dip after the settle second
        neutral = [.2] * 15 + [.95] * 2 + [.2] * 13      # one 200 ms spike
        stream = smoothing.streams(rows("P001", [(1, deviation), (0, neutral)]))
        measured = smoothing.measure(stream)
        down, up = measured["wrong_side"]["down"], measured["wrong_side"]["up"]
        self.assertEqual((down["runs"], up["runs"]), (1, 1))
        self.assertEqual(down["duration_ms"]["median"], 300)
        self.assertAlmostEqual(down["s0_median"], .85)
        self.assertAlmostEqual(down["q_median"], .5)
        self.assertAlmostEqual(measured["neutral_level_a"], .2)
        self.assertAlmostEqual(measured["deviation_level_b"], .85)

        limits = smoothing.bounds(measured, allowed_delay_ms=1000)
        self.assertAlmostEqual(limits["lower_by_direction_ms"]["down"], 300 / math.log(.35 / .2))
        self.assertAlmostEqual(limits["lower_by_direction_ms"]["up"], 200 / math.log(.75 / .25))
        factor = max(math.log(.65 / .15), math.log(.65 / .5))
        self.assertAlmostEqual(limits["upper_ms"], 1000 / factor)
        self.assertTrue(limits["levels_straddle_threshold"])

    def test_plan_example_bounds(self):
        measured = {"neutral_level_a": .2, "deviation_level_b": .9, "wrong_side": {
            "down": {"duration_ms": {"p95": 300}, "s0_median": .8, "q_median": .5},
            "up": {"duration_ms": None, "s0_median": None, "q_median": None}}}
        limits = smoothing.bounds(measured, allowed_delay_ms=1000)
        self.assertAlmostEqual(limits["lower_ms"], 739.9, places=1)
        self.assertAlmostEqual(limits["upper_ms"], 798.2, places=1)
        self.assertFalse(limits["conflict"])


class EvaluateTest(unittest.TestCase):
    def noisy(self, participant, seed):
        flicker = [.72, .69, .74, .68, .73, .71, .66, .75] * 10   # 8 s near the threshold
        return rows(participant, [(0, [.2 + .01 * seed] * 40), (1, flicker), (0, [.15] * 50)])

    def data(self):
        out = []
        for index, person in enumerate(("P001", "P002", "P003")):
            out.extend(self.noisy(person, index))
        test = self.noisy("P004", 0)
        for row in test:
            row["split"] = "test"
        return out + test

    def test_smoothing_reduces_flips_and_keeps_confirmations(self):
        report = smoothing.evaluate(self.data(), (0, 250, 500, 1000), allowed_delay_ms=2000,
                                    min_flip_reduction=.5)
        by_tau = {c["tau_ms"]: c for c in report["candidates"]}
        self.assertGreater(by_tau[0]["flips_per_minute"], by_tau[500]["flips_per_minute"])
        self.assertEqual(by_tau[0]["deviation_confirmed_rate"], 0)  # raw flicker never holds 3 s
        self.assertEqual(by_tau[1000]["deviation_confirmed_rate"], 1)
        self.assertEqual(report["participants"], {"dev": 3, "test": 1})
        self.assertNotIn("test_confirmation", report)
        self.assertEqual(report["selection"]["status"], "selected")
        passing = [c["tau_ms"] for c in report["candidates"] if c["checks"]["passes"]]
        self.assertEqual(report["selection"]["tau_ms"], min(passing))
        self.assertEqual(by_tau[0]["short_deviation_status"], "not_measurable_no_short_guided_deviations")

    def test_selection_needs_team_inputs_and_test_is_only_confirmed(self):
        report = smoothing.evaluate(self.data(), (0, 500))
        self.assertEqual(report["selection"]["status"], "needs_allowed_delay_and_flip_target")
        confirmed = smoothing.evaluate(self.data(), (0, 500), confirm_tau_ms=500)
        self.assertEqual(confirmed["test_confirmation"]["chosen"]["tau_ms"], 500)
        dev_only = [row for row in self.data() if row["split"] == "dev"]
        with self.assertRaisesRegex(ValueError, "test participants"):
            smoothing.evaluate(dev_only, (0, 500), confirm_tau_ms=500)
        with self.assertRaisesRegex(ValueError, "include 0"):
            smoothing.evaluate(self.data(), (500,))


class OutOfFoldTest(unittest.TestCase):
    def test_no_participant_scores_itself_and_test_stays_out_of_development_models(self):
        loaded = synthetic_captures()
        people = sorted({person for person, _, _ in loaded})
        groups, spans, _ = _prepare_groups(loaded, {p: "train" for p in people}, .65, require_both_classes=False)
        seen = []

        def fit(samples, config, forbidden):
            seen.append(({s.participant for s in samples}, set(forbidden)))
            return fit_100_views(samples, config, forbidden)

        result = smoothing.out_of_fold_rows(groups, spans, ["P004"], config=SMALL_CLASSIFIER,
                                            corrector_config=SMALL_CORRECTOR, shifts=(-6., 0., 6.), fit=fit,
                                            workers=2)
        for trained, forbidden in seen:
            self.assertIn("P004", forbidden)
            self.assertFalse(trained & forbidden)
        self.assertEqual(len(seen), 4)
        self.assertEqual({r["split"] for r in result if r["participant"] == "P004"}, {"test"})
        self.assertEqual({r["split"] for r in result if r["participant"] != "P004"}, {"dev"})
        self.assertEqual(len(result), sum(len(samples) for samples in groups.values()))
        for row in result:
            self.assertAlmostEqual(row["score"], smoothing.service_score(row["raw_score"]))

    def test_too_few_development_participants(self):
        loaded = synthetic_captures()
        people = sorted({person for person, _, _ in loaded})
        groups, spans, _ = _prepare_groups(loaded, {p: "train" for p in people}, .65, require_both_classes=False)
        with self.assertRaisesRegex(ValueError, "three development"):
            smoothing.out_of_fold_rows(groups, spans, ["P003", "P004"])


class CommandTest(unittest.TestCase):
    def test_outputs_must_stay_outside_git_and_reports_are_private_files(self):
        with tempfile.TemporaryDirectory(prefix="posegood-smoothing-synthetic-") as tmp:
            scores = Path(tmp) / "scores.jsonl"
            smoothing._write_jsonl(scores, EvaluateTest().data())
            inside = ROOT / "smoothing-report.json"
            self.assertEqual(smoothing.main(["evaluate", "--scores", str(scores), "--output", str(inside)]), 2)
            self.assertFalse(inside.exists())
            report = Path(tmp) / "report.json"
            self.assertEqual(smoothing.main(["evaluate", "--scores", str(scores), "--output", str(report),
                                             "--allowed-delay-ms", "2000", "--min-flip-reduction", ".5",
                                             "--candidates-ms", "0", "500", "1000"]), 0)
            saved = json.loads(report.read_text(encoding="utf-8"))
            self.assertEqual(saved["schema_version"], smoothing.REPORT_SCHEMA)
            self.assertNotIn("P001", json.dumps(saved))  # aggregates only
            self.assertEqual(smoothing.main(["evaluate", "--scores", str(scores), "--output", str(report)]), 2)


if __name__ == "__main__":
    unittest.main()
