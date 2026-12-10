"""(D-129) ws_realtime_smoke.py 판정 시각 비교 — 평활이 꺼지면 고정값, 켜지면 범위."""

import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools", "platform"))

import ws_realtime_smoke as ws  # noqa: E402

EXACT = [("collapse_confirmed", 8000, 5000), ("reminder", 68000, 5000),
         ("recovery_confirmed", 78000, 5000), ("session_ended", 85000, 85000)]
SMOOTHED = [("collapse_confirmed", 8500, 5500), ("reminder", 68500, 5500),
            ("recovery_confirmed", 78000, 5500), ("session_ended", 85000, 85000)]
SUMMARY = {"total_ms": 85000, "valid_ms": 81000, "normal_ms": 11000, "deviation_ms": 70000, "rest_ms": 2500,
           "missing_ms": 1500, "collapse_count": 1, "alert_count": 2}


class DecisionsTest(unittest.TestCase):
    def test_exact_without_smoothing(self):
        self.assertTrue(ws.decisions_match(EXACT, 0))
        self.assertFalse(ws.decisions_match(SMOOTHED, 0))

    def test_range_with_smoothing(self):  # 12/08 서버에서 받은 값
        self.assertTrue(ws.decisions_match(SMOOTHED, 500))
        self.assertTrue(ws.decisions_match(EXACT, 500))

    def test_range_still_catches_wrong_results(self):
        early = [("collapse_confirmed", 7500, 4500)] + SMOOTHED[1:]
        late_reminder = [SMOOTHED[0], ("reminder", 69000, 5500)] + SMOOTHED[2:]
        early_recovery = SMOOTHED[:2] + [("recovery_confirmed", 77500, 5500), SMOOTHED[3]]
        missing = SMOOTHED[:1] + SMOOTHED[2:]
        for main in (early, late_reminder, early_recovery, missing):
            self.assertFalse(ws.decisions_match(main, 500), main)


class SummaryTest(unittest.TestCase):
    def test_exact_without_smoothing(self):
        self.assertTrue(ws.summary_match(SUMMARY, 0))
        self.assertFalse(ws.summary_match(dict(SUMMARY, normal_ms=11500, deviation_ms=69500), 0))

    def test_split_moves_with_smoothing(self):
        self.assertTrue(ws.summary_match(dict(SUMMARY, normal_ms=11500, deviation_ms=69500), 500))

    def test_fixed_parts_still_checked(self):
        self.assertFalse(ws.summary_match(dict(SUMMARY, normal_ms=11500, deviation_ms=70000), 500))
        self.assertFalse(ws.summary_match(dict(SUMMARY, normal_ms=10500, deviation_ms=70500), 500))
        self.assertFalse(ws.summary_match(dict(SUMMARY, alert_count=3), 500))


class StoredTest(unittest.TestCase):
    def test_exact_without_smoothing(self):
        self.assertTrue(ws.stored_events_match([(5000, 8000, 78000)], [8000, 68000], 0))
        self.assertFalse(ws.stored_events_match([(5500, 8500, 78000)], [8500, 68500], 0))

    def test_range_with_smoothing(self):
        self.assertTrue(ws.stored_events_match([(5500, 8500, 78000)], [8500, 68500], 500))
        self.assertFalse(ws.stored_events_match([(5500, 8500, 78000)], [8000, 68000], 500))
        self.assertFalse(ws.stored_events_match([(5500, 8500, None)], [8500, 68500], 500))
        self.assertFalse(ws.stored_events_match([], [], 500))


if __name__ == "__main__":
    unittest.main()
