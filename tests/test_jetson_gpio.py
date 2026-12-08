import sys
import unittest
from types import ModuleType
from unittest.mock import Mock, call, patch

from jetson.checks.gpio import LED_PATTERN, check_buzzer_tones, check_output, main
from jetson.gpio import ButtonDebounce


class ButtonTests(unittest.TestCase):
    def test_contact_bounce_and_hold_emit_only_one_press_per_cycle(self):
        button = ButtonDebounce(released=True, now=0)
        samples = [(False, 0.10), (True, 0.11), (False, 0.12), (False, 0.18), (False, 0.80),
                   (True, 0.90), (True, 0.96), (False, 1.05), (False, 1.11)]
        presses = [now for released, now in samples if button.update(released, now)]
        self.assertEqual(presses, [0.18, 1.11])

    def test_switch_already_held_at_start_needs_release(self):
        button = ButtonDebounce(released=False, now=0)
        self.assertFalse(button.update(False, 0.5))
        self.assertFalse(button.update(True, 0.6))
        self.assertFalse(button.update(True, 0.7))
        self.assertFalse(button.update(False, 0.8))
        self.assertTrue(button.update(False, 0.9))


class OutputTests(unittest.TestCase):
    def test_buzzer_tones_toggle_output_and_report_each_frequency(self):
        gpio = Mock(BOARD="board", HIGH=1, LOW=0, OUT="out")
        jetson = ModuleType("Jetson")
        jetson.GPIO = gpio
        now = 0.0

        def advance(seconds):
            nonlocal now
            now += seconds

        arguments = ["gpio", "buzzer", "--pin", "16", "--tone", "--seconds", "0.01", "--active-low"]
        with patch.dict(sys.modules, {"Jetson": jetson, "Jetson.GPIO": gpio}), \
                patch.object(sys, "argv", arguments), patch("jetson.checks.gpio.sleep", side_effect=advance), \
                patch("jetson.gpio.monotonic", side_effect=lambda: now), patch("builtins.print") as log:
            main()

        gpio.setup.assert_called_once_with(16, "out", initial=1)
        outputs = gpio.output.call_args_list
        self.assertGreater(len(outputs), 10)
        self.assertEqual(outputs[:-1], [call(16, 0), call(16, 1)] * ((len(outputs) - 1) // 2))
        self.assertEqual(outputs[-1], call(16, 1))
        self.assertEqual([entry.args[0] for entry in log.call_args_list][::2],
                         ["목표 부저 주파수=500Hz", "목표 부저 주파수=1000Hz", "목표 부저 주파수=2000Hz"])
        gpio.cleanup.assert_called_once_with()

    def test_buzzer_tones_turn_off_on_interrupt(self):
        gpio = Mock(HIGH=1, LOW=0, OUT="out")
        with patch("jetson.checks.gpio.sleep", side_effect=KeyboardInterrupt), patch("builtins.print"):
            with self.assertRaises(KeyboardInterrupt):
                check_buzzer_tones(gpio, 16, False, 0.2)
        self.assertEqual(gpio.output.call_args_list, [call(16, 1), call(16, 0)])

    def test_buzzer_holds_inactive_and_active_levels_for_requested_duration(self):
        gpio = Mock(BOARD="board", HIGH=1, LOW=0, OUT="out")
        jetson = ModuleType("Jetson")
        jetson.GPIO = gpio
        with patch.dict(sys.modules, {"Jetson": jetson, "Jetson.GPIO": gpio}), \
                patch.object(sys, "argv", ["gpio", "buzzer", "--pin", "16", "--seconds", "2"]), \
                patch("jetson.checks.gpio.sleep") as hold, patch("builtins.print") as log:
            main()
        gpio.setmode.assert_called_once_with("board")
        gpio.setup.assert_called_once_with(16, "out", initial=0)
        self.assertEqual(gpio.output.call_args_list, [call(16, 0), call(16, 1), call(16, 0), call(16, 0)])
        self.assertEqual(hold.call_args_list, [call(2)] * 3)
        self.assertEqual([entry.args[0] for entry in log.call_args_list], ["부저 끄기", "부저 울리기", "부저 끄기"])
        gpio.cleanup.assert_called_once_with()

    def test_rgb_holds_all_off_while_each_pin_is_configured_as_output(self):
        active_low_levels = [(1, 1, 1), (0, 1, 1), (1, 0, 1), (1, 1, 0), (0, 0, 1), (1, 1, 1)]
        for active_low in (True, False):
            with self.subTest(active_low=active_low):
                pins = (12, 13, 15)
                gpio = Mock(HIGH=1, LOW=0, OUT="out")
                with patch("jetson.checks.gpio.sleep") as hold, patch("builtins.print") as log:
                    check_output(gpio, pins, active_low, ((name, lit, 5) for name, lit in LED_PATTERN))
                self.assertEqual(hold.call_args_list, [call(5)] * 6)
                self.assertEqual([entry.args[0] for entry in log.call_args_list],
                                 ["시작 시 전체 소등", "빨간불", "초록불", "파란불", "노란불", "종료 전 전체 소등"])
                levels = active_low_levels if active_low else [tuple(1 - level for level in state)
                                                               for state in active_low_levels]
                expected = [call(pin, level) for state in levels + [levels[-1]] for pin, level in zip(pins, state)]
                self.assertEqual(gpio.output.call_args_list, expected)

    def test_active_low_outputs_start_and_finish_at_high_even_if_interrupted(self):
        gpio = Mock(HIGH=1, LOW=0, OUT="out")
        with patch("jetson.checks.gpio.sleep", side_effect=KeyboardInterrupt), patch("builtins.print"):
            with self.assertRaises(KeyboardInterrupt):
                check_output(gpio, (12, 13), True, (("빨간불", (True, False), 1),))
        self.assertEqual(gpio.setup.call_args_list, [call(12, "out", initial=1), call(13, "out", initial=1)])
        self.assertEqual(gpio.output.call_args_list, [call(12, 0), call(13, 1), call(12, 1), call(13, 1)])
