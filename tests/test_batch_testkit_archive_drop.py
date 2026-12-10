"""(D-116) batch_testkit archive-drop — 시험 계정 세션의 J1 적재분만 지우는지(가짜 JDBC·HDFS)."""

import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "bigdata" / "jobs"))
sys.path.insert(0, str(ROOT / "tests"))

import batch_testkit as kit  # noqa: E402

SID = "123e4567-e89b-12d3-a456-426614174000"


class FakeJdbc:
    def __init__(self, uid=815, synthetic=0, uri=None):
        self.rows = [{"feature_archive_id": "7", "file_uri": uri or f"/data/users/{uid}/2026-12-03/{SID}/",
                      "user_account_id": str(uid), "synthetic": str(synthetic)}]
        self.deleted = False

    def query(self, sql, params=()):
        if "SELECT fa.feature_archive_id, fa.file_uri" in sql:
            return list(self.rows)
        return [] if self.deleted else list(self.rows)

    def execute(self, sql, params=()):
        assert sql.startswith("DELETE fa FROM feature_archive") and params == (SID,)
        self.deleted = True
        return 1


class FakeHdfs:
    def __init__(self, spark):
        self.paths = set(FakeHdfs.start)

    def exists(self, path):
        return any(p == path or p.startswith(path.rstrip("/") + "/") for p in self.paths)

    def delete(self, path):
        hit = {p for p in self.paths if p == path or p.startswith(path.rstrip("/") + "/")}
        self.paths -= hit
        FakeHdfs.left = set(self.paths)
        return bool(hit)

    @property
    def fs(self):
        outer = self

        class Fs:
            def listStatus(self, path):
                return [p for p in outer.paths if p.startswith(path.rstrip("/") + "/")]
        return Fs()

    def _path(self, path):
        return path


@pytest.fixture
def hdfs(monkeypatch):
    FakeHdfs.start = {f"/data/users/815/2026-12-03/{SID}/features.jsonl", "/data/users/815/2026-12-02/x/features.jsonl"}
    monkeypatch.setattr(kit.bc, "Hdfs", FakeHdfs)
    return FakeHdfs


def run(capsys, jdbc):
    kit.archive_drop(None, jdbc, SID)
    return json.loads(capsys.readouterr().out.strip())


def test_fixed_test_account_session_folder_and_row_deleted(monkeypatch, capsys, hdfs):
    monkeypatch.setenv("POSEGOOD_TEST_ACCOUNT_IDS", "815,816")
    jdbc = FakeJdbc()
    out = run(capsys, jdbc)
    assert jdbc.deleted and out["deleted_rows"] == 1 and out["left_rows"] == 0 and not out["folder_exists"]
    assert hdfs.left == {"/data/users/815/2026-12-02/x/features.jsonl"}  # 다른 날짜는 그대로, 빈 날짜 폴더는 지움


def test_real_user_session_refused(monkeypatch, hdfs):
    monkeypatch.setenv("POSEGOOD_TEST_ACCOUNT_IDS", "815")
    jdbc = FakeJdbc(uid=503)
    with pytest.raises(SystemExit):
        kit.archive_drop(None, jdbc, SID)
    assert not jdbc.deleted


def test_synthetic_test_email_allowed_without_env(monkeypatch, capsys, hdfs):
    monkeypatch.delenv("POSEGOOD_TEST_ACCOUNT_IDS", raising=False)
    FakeHdfs.start = {f"/data/users/900/2026-12-03/{SID}/features.jsonl"}
    out = run(capsys, FakeJdbc(uid=900, synthetic=1))
    assert out["left_rows"] == 0 and not out["folder_exists"]


def test_unexpected_path_refused(monkeypatch, hdfs):
    monkeypatch.setenv("POSEGOOD_TEST_ACCOUNT_IDS", "815")
    jdbc = FakeJdbc(uri="/data/users/815/")
    with pytest.raises(SystemExit):
        kit.archive_drop(None, jdbc, SID)
    assert not jdbc.deleted


def test_no_archive_row_does_nothing(monkeypatch, capsys, hdfs):
    jdbc = FakeJdbc()
    jdbc.rows = []
    out = run(capsys, jdbc)
    assert out == {"session": SID, "rows": 0, "deleted_rows": 0, "deleted_folders": []}
