"""전용 계정의 비공개 저장과 실제 단말 실행 경로를 검증한다."""

import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from jetson.__main__ import API_BASE, USER_AGENT, WEB_ORIGIN, run_live
from jetson.account import load_account, setup_account


class AccountTests(unittest.TestCase):
    def test_setup_replaces_account_and_preserves_password_spaces(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / "posegood" / "jetson-account.json"
            with self.assertRaisesRegex(ValueError, "--setup-account"):
                load_account(path)
            with patch("sys.stdin.isatty", return_value=True), \
                    patch("builtins.input", return_value=" jetson@example.invalid "), \
                    patch("jetson.account.getpass", side_effect=[" original ", " replacement "]):
                setup_account(path)
                self.assertEqual(load_account(path), ("jetson@example.invalid", " original "))
                setup_account(path)

            self.assertEqual(load_account(path), ("jetson@example.invalid", " replacement "))
            self.assertEqual(list(path.parent.iterdir()), [path])
            if os.name == "posix":
                self.assertEqual(path.stat().st_mode & 0o777, 0o600)
                path.chmod(0o644)
                with self.assertRaisesRegex(ValueError, "chmod 600"):
                    load_account(path)

    def test_setup_requires_interactive_terminal_before_reading_credentials(self):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / "jetson-account.json"
            with patch("sys.stdin.isatty", return_value=False), patch("jetson.account.getpass") as password:
                with self.assertRaisesRegex(ValueError, "대화형 SSH"):
                    setup_account(path)
            password.assert_not_called()
            self.assertFalse(path.exists())


class LiveEntryTests(unittest.IsolatedAsyncioTestCase):
    async def test_live_entry_gives_device_the_real_server_and_closes_its_http_client(self):
        connections = []

        async def run_device(gpio, model, sensor_id, server, buzzer_hz, *, preview=False):
            self.assertEqual((gpio, model, sensor_id, buzzer_hz), ("gpio", Path("lite.task"), 0, 1000))
            self.assertTrue(preview)
            self.assertEqual(str(server.http.base_url), f"{API_BASE}/")
            self.assertEqual(server.origin, WEB_ORIGIN)
            self.assertEqual(server.http.headers["user-agent"], USER_AGENT)
            self.assertEqual(server.credentials, {"email": "jetson@example.invalid", "password": "example"})
            self.assertFalse(server.http.is_closed)
            connections.append(server.http)

        with patch("jetson.__main__.run_device", run_device):
            await run_live("gpio", Path("lite.task"), 0, 1000, "jetson@example.invalid", "example", preview=True)
        self.assertTrue(connections[0].is_closed)
