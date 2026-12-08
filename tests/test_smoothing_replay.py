"""(D-130) smoothing_replay.py — 공용 판정 사례와 같은 결과, 운영 사건 비교·후보 집계."""

import json
import os
import sys
import unittest

ROOT = os.path.join(os.path.dirname(__file__), "..")
sys.path.insert(0, os.path.join(ROOT, "tools", "platform"))

import smoothing_replay as r  # noqa: E402

CASES = os.path.join(ROOT, "contracts", "realtime", "parity", "judge-cases.json")


def envelope(sid, kind, body, uid="7"):
    return json.dumps({"schema_version": "1.0", "message_id": "m", "session_id": sid, "user_id": uid,
                       "produced_at": "2026-12-08T06:00:00Z", "kind": kind, "body": body})


def observations(scores, step=500, start_seq=0, start_ms=0):
    return [{"sequence": start_seq + i, "start_ms": start_ms + i * step, "end_ms": start_ms + (i + 1) * step,
             "phase": "running", "valid": True, "collapse_probability": p, "deviation_type": "none",
             "schema_version": "1.0", "model_version": "m"} for i, p in enumerate(scores)]


class SharedCasesTest(unittest.TestCase):
    def test_all_shared_judge_cases(self):
        with open(CASES, encoding="utf-8") as source:
            data = json.load(source)
        for case in data["cases"]:
            with self.subTest(case=case["name"]):
                obs = [dict(zip(data["observation_columns"], row)) for row in case["observations"]]
                session = {"observations": obs, "started": {"policy": case["policy"]}, "decisions": []}
                got = r.judged(r.replay_session(session, case.get("smoothing_ms", 0))[2])
                want = [(e["kind"], e["timestamp_ms"], e["onset_ms"]) for e in case["expected"]["events"]
                        if e["kind"] in r.JUDGED]
                self.assertEqual(got, want)


class FramesTest(unittest.TestCase):
    def test_breaks_on_invalid_rest_and_gaps(self):
        obs = observations([0.9, 0.9, 0.9, 0.9])
        obs[1]["valid"] = False
        obs[3]["start_ms"] += 100  # 시각 끊김
        frames = r.frames_of(obs)
        self.assertEqual([f["continuous"] for f in frames], [False, False, False])
        self.assertEqual([f["start"] for f in frames], [0, 1000, 1600])


class LinesTest(unittest.TestCase):
    def test_reads_inference_and_episode_decisions_only(self):
        sid = "11111111-1111-1111-1111-111111111111"
        lines = [envelope(sid, "session_started", {"policy": {"hold_ms": 3000, "recovery_ms": 3000,
                                                              "reminder_ms": 60000, "threshold": 0.7}})]
        lines += [envelope(sid, "observation", o) for o in observations([0.2, 0.9])]
        lines.append(envelope(sid, "observation", dict(observations([0.9])[0], posture="bad")))  # episodes 관측
        lines.append(envelope(sid, "decision", {"last_sequence": 1, "summary": {}, "event": {
            "kind": "collapse_confirmed", "timestamp_ms": 3500, "onset_ms": 500}}))
        lines.append(envelope(sid, "decision", {"last_sequence": 2, "summary": {}, "event": {
            "kind": "excluded_started", "timestamp_ms": 4000, "onset_ms": 4000}}))
        lines.append("not json")
        session = r.sessions_from_lines(lines)[sid]
        self.assertEqual(len(session["observations"]), 2)
        self.assertEqual(session["decisions"], [("collapse_confirmed", 3500, 500)])
        self.assertEqual(r.policy_of(session["started"]), (0.7, 3000, 3000, 60000))


class CompareTest(unittest.TestCase):
    def flicker_session(self, decisions):
        # 이탈 중 한 장씩 0.6으로 내려가는 흔들림 — τ 0이면 3초 확정이 늦어지고, τ 500이면 끊기지 않는다
        scores = [0.2] * 4 + [0.9, 0.9, 0.9, 0.9, 0.9, 0.6] * 3 + [0.9] * 8 + [0.2] * 10
        return {"observations": observations(scores), "started": None, "decisions": decisions}

    def test_operation_match_tells_which_tau_ran(self):
        session = self.flicker_session([])
        zero = r.judged(r.replay_session(session, 0)[2])
        half = r.judged(r.replay_session(session, 500)[2])
        self.assertNotEqual(zero, half)
        a, _, _ = r.compare({"x": self.flicker_session(half), "y": self.flicker_session(zero)}, [0, 500], 500)
        self.assertEqual((a["match_current"], a["match_zero"], a["match_neither"]), (1, 1, 0))

    def test_smoothing_reduces_flips_and_reports_delays(self):
        _, b, usable_ms = r.compare({"x": self.flicker_session([])}, [0, 500], 500)
        self.assertEqual(usable_ms, 40 * 500)
        self.assertLess(b[500]["flips"], b[0]["flips"])
        self.assertEqual(b[0]["onset_delay"], [0])
        self.assertEqual(b[0]["lost"] + b[0]["gained"], 0)
        self.assertEqual(b[500]["lost"] + b[500]["gained"], 0)
        self.assertTrue(all(d < 0 for d in b[500]["onset_delay"]))  # 흔들림에 끊기던 확정이 빨라짐

    def test_pair_delays_window(self):
        base = [("collapse_confirmed", 10000, 7000), ("collapse_confirmed", 50000, 47000)]
        other = [("collapse_confirmed", 10500, 7500), ("collapse_confirmed", 90000, 87000)]
        self.assertEqual(r.pair_delays(base, other, "collapse_confirmed"), ([500], 1, 1))
        earlier = [("collapse_confirmed", 8000, 5000), ("collapse_confirmed", 48500, 45500)]  # 흔들림이 τ 0을 늦춤
        self.assertEqual(r.pair_delays(base, earlier, "collapse_confirmed"), ([-2000, -1500], 0, 0))


class PathsTest(unittest.TestCase):
    def test_skips_test_accounts_and_filters(self):
        paths = ["/data/users/5/2026-12-07/11111111-1111-1111-1111-111111111111/inference.jsonl",
                 "/data/users/5/2026-12-08/22222222-2222-2222-2222-222222222222/episodes.jsonl",
                 "/data/users/9/2026-12-08/33333333-3333-3333-3333-333333333333/inference.jsonl",
                 "/data/users/9/2026-12-08/33333333-3333-3333-3333-333333333333/features.jsonl"]
        chosen, skipped = r.pick_paths(paths, "2026-12-08", set(), {9})
        self.assertEqual((len(chosen), skipped), (1, 1))
        self.assertIn("22222222", chosen[0])


if __name__ == "__main__":
    unittest.main()
