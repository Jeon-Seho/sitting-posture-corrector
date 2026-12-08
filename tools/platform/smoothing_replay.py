#!/usr/bin/env python3
"""(D-130) 판정 전 점수 평활(계획 0109) 운영 확인 — J1이 HDFS에 남긴 실제 세션의 원점수로 다시 판정해 본다.

두 가지를 본다. 출력은 집계(개수·시간·비율)뿐이다 — 세션·계정 번호, 점수, 좌표는 출력하지 않는다.

  A. 구현 확인  세션마다 운영 판정기가 실제로 낸 사건(episodes.jsonl decision)과 이 도구가 같은 원점수(inference.jsonl)를
               τ 0·τ 현재값으로 재생한 사건이 같은지. 평활을 켠 뒤의 세션이 「τ 현재값과 같음」이면 운영 판정기가
               설계대로 평활하고 있다는 뜻이다(켜기 전 세션은 τ 0과 같아야 한다).
  B. 값 비교    후보 τ(기본 0·250·500·750·1000·1500ms)마다 같은 세션을 재생해 good/bad 뒤집힘, 확정·회복 횟수,
               τ 0과 확정·회복 시각 차이(늦어짐·빨라짐), 새로 생긴·사라진 확정, 10초 안에 끝난 짧은 사건을 비교한다.
               정답 라벨이 없으므로 「맞는 판정」이 아니라 「흔들림을 얼마나 줄이고 얼마나 늦추는가」만 잰다.

재생 규칙은 model/analysis/frame_pilot/smoothing.py의 smooth·judge(공용 판정 사례로 검증)와 같다. 판정 불가(valid=false)·
휴식·자리 비움·순번이나 시각이 끊긴 곳에서 평활과 판정 상태를 비운다. 시험 계정(POSEGOOD_TEST_ACCOUNT_IDS)은 뺀다.
읽기만 한다 — HDFS·DB·Kafka에 쓰지 않는다. 표준 라이브러리만 쓴다.

    python3 -I tools/platform/smoothing_replay.py --since 2026-12-01
    python3 -I tools/platform/smoothing_replay.py --since 2026-12-08 --users 12,15 --candidates 0,500,1000
"""

import argparse
from collections import defaultdict
import json
import math
import os
import re
import statistics
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
THRESHOLD, HOLD_MS, RECOVERY_MS, REMINDER_MS = 0.7, 3000, 3000, 60000
CANDIDATES_MS = (0, 250, 500, 750, 1000, 1500)
MATCH_WINDOW_MS = 10000   # τ 0의 사건과 같은 사건으로 볼 시간 범위(±). 흔들림이 τ 0 확정을 늦췄으면 평활 쪽이 더 이르다
SHORT_EPISODE_MS = 10000  # 확정 → 회복이 이보다 짧으면 흔들림으로 생긴 사건일 가능성이 크다
JUDGED = ("collapse_confirmed", "reminder", "recovery_confirmed")
PATH_RE = re.compile(r"^/data/users/(\d+)/(\d{4}-\d{2}-\d{2})/([0-9a-f-]{36})/(inference|episodes)\.jsonl$")


# --------------------------------------------------------------------------- 재생 (frame_pilot/smoothing.py와 같은 규칙)

def smooth(frames, tau_ms):
    """계획 0109: s += (1 - exp(-dt/tau)) * (p - s), 끊긴 곳마다 비움."""
    values, value = [], None
    for frame in frames:
        if value is None or not frame["continuous"] or tau_ms == 0:
            value = frame["score"]
        else:
            value += (1 - math.exp(-(frame["end"] - frame["start"]) / tau_ms)) * (frame["score"] - value)
        values.append(value)
    return values


def judge(frames, scores, threshold=THRESHOLD, hold_ms=HOLD_MS, recovery_ms=RECOVERY_MS, reminder_ms=REMINDER_MS):
    """처리 서비스 SessionJudge·API SessionEngine의 판정 규칙(3초 확정·3초 회복·재알림)."""
    events, hold, recovery, active, onset = [], 0, 0, None, 0
    for frame, score in zip(frames, scores):
        if not frame["continuous"] and active is not None:
            events.append({"kind": "interrupted", "at": frame["start"], "onset": active["onset"]})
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


# --------------------------------------------------------------------------- 세션 만들기

def usable(body):
    return (body.get("valid") is True and body.get("phase") == "running"
            and isinstance(body.get("collapse_probability"), (int, float)))


def frames_of(observations):
    """inference observation 본문 → 판정에 쓰는 구간. 쓸 수 없는 구간·끊김 뒤의 첫 구간은 continuous=False."""
    result, previous = [], None
    for body in sorted(observations, key=lambda b: b["sequence"]):
        if usable(body):
            continuous = (previous is not None and usable(previous)
                          and body["sequence"] == previous["sequence"] + 1
                          and body["start_ms"] == previous["end_ms"])
            result.append({"start": body["start_ms"], "end": body["end_ms"],
                           "score": float(body["collapse_probability"]), "continuous": continuous})
        previous = body
    return result


def policy_of(started):
    policy = (started or {}).get("policy") or {}
    return (float(policy.get("threshold", THRESHOLD)), int(policy.get("hold_ms", HOLD_MS)),
            int(policy.get("recovery_ms", RECOVERY_MS)), int(policy.get("reminder_ms", REMINDER_MS)))


def sessions_from_lines(lines):
    """inference.jsonl·episodes.jsonl 줄(Kafka 봉투) → {session_id: {observations, started, decisions}}."""
    sessions = defaultdict(lambda: {"observations": [], "started": None, "decisions": []})
    for line in lines:
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            message = json.loads(line)
        except ValueError:
            continue
        sid, kind, body = message.get("session_id"), message.get("kind"), message.get("body") or {}
        if not sid:
            continue
        if kind == "observation" and "collapse_probability" in body and "posture" not in body:
            sessions[sid]["observations"].append(body)        # inference (episodes observation에는 posture가 있다)
        elif kind == "session_started" and "policy" in body:
            sessions[sid]["started"] = body
        elif kind == "decision":
            event = body.get("event") or {}
            if event.get("kind") in JUDGED:
                sessions[sid]["decisions"].append((event["kind"], event["timestamp_ms"], event["onset_ms"]))
    return sessions


def replay_session(session, tau_ms):
    frames = frames_of(session["observations"])
    threshold, hold, recovery, reminder = policy_of(session["started"])
    scores = smooth(frames, tau_ms)
    return frames, scores, judge(frames, scores, threshold, hold, recovery, reminder), threshold


def judged(events):
    return [(e["kind"], e["at"], e["onset"]) for e in events if e["kind"] in JUDGED]


# --------------------------------------------------------------------------- 집계

def quantiles(values):
    if not values:
        return {"n": 0}
    ordered = sorted(values)
    pick = lambda q: ordered[min(len(ordered) - 1, int(round(q * (len(ordered) - 1))))]  # noqa: E731
    return {"n": len(ordered), "min": ordered[0], "p50": pick(.5), "p95": pick(.95), "max": ordered[-1]}


def pair_delays(base, other, kind):
    """τ 0 사건과 τ 사건을 짝지어(같은 종류, ±10초 안 가장 가까운 것) 시각 차이(τ − τ 0, 음수 = 빨라짐), 짝 없는 수."""
    left = sorted(at for k, at, _ in base if k == kind)
    right = sorted(at for k, at, _ in other if k == kind)
    used, delays = set(), []
    for at in left:
        near = [(abs(b - at), i) for i, b in enumerate(right) if i not in used and abs(b - at) <= MATCH_WINDOW_MS]
        match = min(near)[1] if near else None
        if match is not None:
            used.add(match)
            delays.append(right[match] - at)
    return delays, len(left) - len(delays), len(right) - len(used)


def short_episodes(events):
    count, opened = 0, None
    for e in events:
        if e["kind"] == "collapse_confirmed":
            opened = e["at"]
        elif e["kind"] in ("recovery_confirmed", "interrupted") and opened is not None:
            count += e["at"] - opened < SHORT_EPISODE_MS
            opened = None
    return count


def compare(sessions, candidates, current_ms):
    """A(운영 사건과 같은지)·B(후보별 지표) 집계."""
    a = {"sessions_with_decisions": 0, "match_current": 0, "match_zero": 0, "match_both": 0, "match_neither": 0}
    b = {tau: {"flips": 0, "confirms": 0, "reminders": 0, "recoveries": 0, "short": 0,
               "onset_delay": [], "recovery_delay": [], "lost": 0, "gained": 0} for tau in candidates}
    usable_ms = 0
    for session in sessions.values():
        base = None
        for tau in sorted(set(candidates) | {0, current_ms}):
            frames, scores, events, threshold = replay_session(session, tau)
            if tau == 0:
                base = judged(events)
                usable_ms += sum(f["end"] - f["start"] for f in frames)
            if tau in b:
                row = b[tau]
                row["flips"] += sum(1 for i in range(1, len(frames)) if frames[i]["continuous"]
                                    and (scores[i] >= threshold) != (scores[i - 1] >= threshold))
                for kind, key in (("collapse_confirmed", "confirms"), ("reminder", "reminders"),
                                  ("recovery_confirmed", "recoveries")):
                    row[key] += sum(1 for e in events if e["kind"] == kind)
                row["short"] += short_episodes(events)
                mine = judged(events)
                delays, lost, gained = pair_delays(base, mine, "collapse_confirmed")
                row["onset_delay"] += delays
                row["lost"] += lost
                row["gained"] += gained
                row["recovery_delay"] += pair_delays(base, mine, "recovery_confirmed")[0]
            session.setdefault("replayed", {})[tau] = judged(events)
        if session["decisions"]:
            a["sessions_with_decisions"] += 1
            real = sorted(set(session["decisions"]), key=lambda e: (e[1], e[0]))  # 재전송 중복은 한 번
            cur = real == sorted(session["replayed"][current_ms], key=lambda e: (e[1], e[0]))
            zero = real == sorted(session["replayed"][0], key=lambda e: (e[1], e[0]))
            a["match_both" if cur and zero else "match_current" if cur else "match_zero" if zero
              else "match_neither"] += 1
    return a, b, usable_ms


# --------------------------------------------------------------------------- HDFS 읽기

def hdfs(namenode, *args):
    done = subprocess.run(["docker", "exec", namenode, "hdfs", "dfs", *args], capture_output=True, text=True)
    return done.returncode, done.stdout


def list_paths(namenode):
    code, out = hdfs(namenode, "-ls", "-C", "/data/users/*/*/*/inference.jsonl", "/data/users/*/*/*/episodes.jsonl")
    if code not in (0, 1):
        raise SystemExit("HDFS 목록 실패 — hdfs-namenode 컨테이너 확인")
    return [p for p in out.split() if PATH_RE.match(p)]


def pick_paths(paths, since, users, test_ids):
    chosen, skipped_test = [], set()
    for path in paths:
        matched = PATH_RE.match(path)
        if not matched:
            continue
        uid, day, sid, _ = matched.groups()
        if int(uid) in test_ids:
            skipped_test.add(sid)
            continue
        if (since and day < since) or (users and int(uid) not in users):
            continue
        chosen.append(path)
    return chosen, len(skipped_test)


def read_lines(namenode, paths, batch=40):
    for i in range(0, len(paths), batch):
        code, out = hdfs(namenode, "-cat", *paths[i:i + batch])
        if code != 0:
            raise SystemExit("HDFS 읽기 실패")
        yield from out.splitlines()


def test_account_ids(env_file):
    try:
        with open(env_file, encoding="utf-8") as source:
            for line in source:
                if line.startswith("POSEGOOD_TEST_ACCOUNT_IDS="):
                    raw = line.split("=", 1)[1].strip().strip("'\"")
                    return {int(x) for x in raw.split(",") if x.strip().isdigit()}
    except OSError:
        pass
    return set()


def numbers(text):
    return {int(x) for x in text.split(",") if x.strip()} if text else set()


# --------------------------------------------------------------------------- 출력

def report(a, b, usable_ms, session_count, skipped_test, current_ms):
    minutes = usable_ms / 60000
    print(f"세션 {session_count}개 · 판정에 쓴 시간 {minutes:.1f}분 · 시험 계정 세션 {skipped_test}개 제외")
    print(f"\n[A] 운영 판정 사건과 재생 비교 (운영 사건이 있는 세션 {a['sessions_with_decisions']}개)")
    print(f"  τ {current_ms}ms와만 같음 {a['match_current']} · τ 0과만 같음 {a['match_zero']} · "
          f"둘 다 같음(평활과 무관) {a['match_both']} · 둘 다 다름 {a['match_neither']}")
    print("  평활을 켠 뒤 세션은 「τ 현재값과만 같음」 또는 「둘 다 같음」이어야 한다. 「둘 다 다름」은 측정 중 재시작·"
          "순번 끊김처럼 재생이 운영과 다르게 끊긴 경우를 살펴본다")
    print("\n[B] 후보 τ별 비교 (τ 0 대비, 시간은 ms)")
    print("  τ      뒤집힘/분  확정  재알림  회복  짧은사건(<10초)  확정 시각 차 min/p50/p95/max  회복 시각 차 p50/p95  "
          "사라진 확정  새 확정")
    for tau, row in sorted(b.items()):
        onset, rec = quantiles(row["onset_delay"]), quantiles(row["recovery_delay"])
        flips = row["flips"] / minutes if minutes else 0
        o = f"{onset.get('min', '-')}/{onset.get('p50', '-')}/{onset.get('p95', '-')}/{onset.get('max', '-')}"
        r = f"{rec.get('p50', '-')}/{rec.get('p95', '-')}"
        print(f"  {tau:<6} {flips:>9.2f}  {row['confirms']:>4}  {row['reminders']:>6}  {row['recoveries']:>4}  "
              f"{row['short']:>15}  {o:>28}  {r:>20}  {row['lost']:>11}  {row['gained']:>6}")
    print("\n  뒤집힘 = 이어진 구간에서 점수가 기준(0.7)을 넘나든 횟수. 시각 차 = 같은 사건의 τ 시각 − τ 0 시각(양수 = 늦어짐, "
          "음수 = 흔들림에 끊기던 3초 확정이 이어져 빨라짐). 사라진 확정 = τ 0에서는 확정됐는데 그 τ에서는 ±10초 안에 확정되지 않음, "
          "새 확정 = 반대. 정답 라벨이 없어 맞고 틀림은 판단하지 않는다(계획 0109 3단계가 정답 자료로 정한다)")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--since", help="이 날짜(YYYY-MM-DD, 세션 시작일 폴더) 이후만")
    parser.add_argument("--users", help="이 계정 번호만(쉼표). 없으면 시험 계정을 뺀 전체")
    parser.add_argument("--candidates", default=",".join(map(str, CANDIDATES_MS)), help="후보 τ(ms, 쉼표)")
    parser.add_argument("--current-ms", type=int, default=500, help="운영에 켠 τ(ms) — A 비교 기준 (기본 %(default)s)")
    parser.add_argument("--namenode", default="hdfs-namenode", help="HDFS NameNode 컨테이너 이름")
    parser.add_argument("--env-file", default=os.path.join(ROOT, "infra/compose/.env"))
    args = parser.parse_args(argv)
    candidates = sorted(numbers(args.candidates))
    if not candidates or min(candidates) < 0 or args.current_ms < 0:
        parser.error("τ는 0 이상")
    paths, skipped = pick_paths(list_paths(args.namenode), args.since, numbers(args.users),
                                test_account_ids(args.env_file))
    if not paths:
        print("대상 세션 없음")
        return 0
    sessions = sessions_from_lines(read_lines(args.namenode, paths))
    sessions = {sid: s for sid, s in sessions.items() if s["observations"]}
    a, b, usable_ms = compare(sessions, candidates, args.current_ms)
    report(a, b, usable_ms, len(sessions), skipped, args.current_ms)
    return 0


if __name__ == "__main__":
    sys.exit(main())
