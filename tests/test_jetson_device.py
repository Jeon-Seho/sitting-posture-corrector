"""합성 프레임과 GPIO 호출로 단말 점검 흐름을 검증한다."""

import asyncio
import unittest
from contextlib import asynccontextmanager
from pathlib import Path
from unittest.mock import Mock, call, patch

from jetson.checks.device import ScriptedServer
from jetson.device import OFF, Panel, run_cycle, run_device
from jetson.frames import Sample, now_ms
from jetson.measurement import Signal

POSE = [(0.5, 0.3, 0.99)] * 7 + [(0.3, 0.6, 0.99), (0.7, 0.6, 0.99)]


class DeviceCheckTests(unittest.IsolatedAsyncioTestCase):
    async def test_live_sample_path_triggers_one_alert_and_ends_after_recovery(self):
        closed = []
        stop = asyncio.Event()
        signals = []

        async def samples():
            for timestamp in range(0, 6001, 125):
                yield Sample(timestamp, POSE)
            while True:
                await asyncio.sleep(0.02)
                yield Sample(now_ms(), POSE)

        @asynccontextmanager
        async def fake_camera(model, sensor_id, *, preview=False):
            self.assertTrue(preview)
            stream = samples()
            try:
                yield stream
            finally:
                await stream.aclose()
                closed.append(True)

        def emit(signal):
            if signal != Signal.REGISTERING or not signals:
                signals.append(signal)
            if signal == Signal.MEASURING and Signal.COLLAPSED in signals:
                stop.set()

        with patch("jetson.device.open_camera", fake_camera), \
                patch("jetson.checks.device.COLLAPSE_AFTER_MS", 30), patch("jetson.checks.device.RECOVER_AFTER_MS", 90), \
                patch("builtins.print"):
            await asyncio.wait_for(run_cycle(Path("lite.task"), 0, ScriptedServer(), stop, emit, preview=True), 3)
        self.assertEqual(signals, [Signal.REGISTERING, Signal.MEASURING, Signal.COLLAPSED, Signal.ALERT,
                                   Signal.MEASURING, Signal.STOPPING, Signal.IDLE])
        self.assertEqual(closed, [True])

    async def test_panel_runs_tone_and_keeps_leds_off_in_idle(self):
        gpio = Mock(HIGH=1, LOW=0)
        panel = Panel(gpio, buzzer_hz=2000)
        with patch("jetson.device.toggle_tone") as tone, patch("builtins.print"):
            panel.emit(Signal.COLLAPSED)
            panel.emit(Signal.ALERT)
            await panel.tone
            panel.poll(0)
            panel.emit(Signal.IDLE)
            self.assertEqual(gpio.output.call_args_list, [call((12, 13, 15), (1, 0, 0)), call(16, 0),
                                                         call((12, 13, 15), OFF)])
            await panel.close()
        tone.assert_called_once_with(gpio, 16, False, 2000, 0.4, panel.cancel_tone.wait)

    async def test_two_switch_presses_start_and_stop_while_gpio_stays_configured(self):
        gpio = Mock(BOARD="board", IN="in", OUT="out", HIGH=1, LOW=0)
        reads = iter([1] * 8 + [0] * 10 + [1] * 10 + [0] * 10)
        gpio.input.side_effect = lambda pin: next(reads, 1)
        ended = asyncio.Event()
        starts = []

        server = ScriptedServer()

        async def cycle(model, sensor_id, connection, stop, emit, *, preview=False):
            self.assertFalse(preview)
            starts.append((model, sensor_id, connection))
            emit(Signal.REGISTERING)
            await stop.wait()
            emit(Signal.IDLE)
            ended.set()

        with patch("jetson.device.run_cycle", cycle), patch("builtins.print"):
            task = asyncio.create_task(run_device(gpio, Path("lite.task"), 0, server))
            try:
                await asyncio.wait_for(ended.wait(), 2)
                self.assertEqual(starts, [(Path("lite.task"), 0, server)])
                self.assertEqual(gpio.output.call_args, call((12, 13, 15), OFF))
                gpio.cleanup.assert_not_called()
            finally:
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
        gpio.cleanup.assert_called_once_with()
