"""DB 무결성 검사 — 키·CHECK·FK 삭제 동작과 DB-04 삭제 시나리오를 실제로 실행해 확인한다.

대상: 최신 스키마(schema_V*.sql)와 시드만 적용한 **빈 DB** (명세서 V3.0 기준). 테스트 계정(test-*@example.invalid)으로 행을 넣고 지우므로
운영·개발 DB에서 실행하지 않는다. 사용자 행이 이미 있으면 시작하지 않는다.

실행 (DB CI가 실행한다):
    pip install pymysql
    MYSQL_HOST=127.0.0.1 MYSQL_PORT=3306 MYSQL_USER=root MYSQL_PWD=... DB=posture_service python database/tests/integrity_check.py
하나라도 실패하면 종료 코드 1.
"""
import os, sys, uuid
import pymysql

con = pymysql.connect(host=os.environ.get("MYSQL_HOST", "127.0.0.1"), port=int(os.environ.get("MYSQL_PORT", "3306")),
                      user=os.environ.get("MYSQL_USER", "root"), password=os.environ.get("MYSQL_PWD", ""),
                      database=os.environ.get("DB", "posture_service"), unix_socket=os.environ.get("MYSQL_SOCKET") or None,
                      charset="utf8mb4", autocommit=True)
cur = con.cursor()
cur.execute("SELECT COUNT(*) FROM user_account")
if cur.fetchone()[0]:
    sys.exit("user_account에 행이 있다 — 빈 DB(최신 스키마 + 시드)에서만 실행한다")
results = []


def ok(name, sql, args=None):
    try:
        cur.execute(sql, args); results.append(("PASS", name, "")); return cur
    except Exception as e:
        results.append(("FAIL", name, f"unexpected error: {e}")); return None


def fails(name, sql, args=None, expect=None):
    try:
        cur.execute(sql, args); results.append(("FAIL", name, "succeeded but should fail"))
    except pymysql.err.MySQLError as e:
        code, msg = e.args[0], e.args[1]
        good = expect is None or any(x in msg for x in ([expect] if isinstance(expect, str) else expect))
        results.append(("PASS" if good else "FAIL", name, f"{code} {msg[:90]}"))


def check(name, cond, note=""):
    results.append(("PASS" if cond else "FAIL", name, note))


def one(sql, args=None):
    cur.execute(sql, args); return cur.fetchone()[0]


U = lambda: str(uuid.uuid4())
T0 = "2026-10-02 01:00:00.000"

# ===================================================================== 계정
# 기본 정책: 백엔드 설정의 값 4개로 찾는다 (UK-03). 정책 이름 컬럼은 V2.2에서 없앴다
DEFAULT = (0.700, 3.0, 3.0, 60)
pol = one("SELECT threshold_policy_id FROM threshold_policy WHERE threshold=%s AND hold_seconds=%s AND recover_seconds=%s AND realert_seconds=%s", DEFAULT)
# 비밀번호는 V2.8부터 local_credential에 둔다(계정 하나에 하나, 행이 없으면 비밀번호 없는 계정). 해시 값은 BCrypt 모양의 합성값이다
ins_user = "INSERT INTO user_account (login_email,display_name,joined_at,threshold_policy_id) VALUES (%s,'테스트',%s,%s)"
ins_lc = "INSERT INTO local_credential (user_account_id,password_hash) VALUES (%s,%s)"
PW1 = "$2a$10$" + "x" * 53
PW2 = "$2a$10$" + "y" * 53
ok("가입 — 기본 정책을 값 4개로 찾아 연결", ins_user, ("test-a@example.invalid", T0, pol)); A = cur.lastrowid
ok("가입 — A 비밀번호 (local_credential)", ins_lc, (A, PW1))
ok("가입 — 두 번째 테스트 사용자", ins_user, ("test-b@example.invalid", T0, pol)); B = cur.lastrowid
ok("가입 — B 비밀번호 (local_credential)", ins_lc, (B, PW1))
fails("UK-01 같은 이메일 재가입 (대소문자만 다름)", ins_user, ("TEST-A@example.invalid", T0, pol), "ux_user_account_login_email")
for col in ("login_email", "display_name"):
    fails(f"CR-04 식별 컬럼 필수 — {col} NULL 거부", f"UPDATE user_account SET {col}=NULL WHERE user_account_id=%s", (A,), "cannot be null")
fails("비밀번호 해시 NULL 거부 (local_credential)", "UPDATE local_credential SET password_hash=NULL WHERE user_account_id=%s", (A,), "cannot be null")
ok("나이·직업 입력 (선택)", "UPDATE user_account SET age=30, occupation='개발자' WHERE user_account_id=%s", (A,))
fails("나이 0 거부", "UPDATE user_account SET age=0 WHERE user_account_id=%s", (A,), "ck_user_account_age")
fails("나이 121 거부", "UPDATE user_account SET age=121 WHERE user_account_id=%s", (A,), "ck_user_account_age")

# ===================================================================== 사용자 동의 (FE 동의 제안서 2026-10-13)
REQUIRED = ("TERMS", "ACCOUNT_INFO", "POSE_COORDINATES", "MEASUREMENT_RECORD", "AGE_14_OVER")
ins_con = "INSERT INTO user_consent (user_account_id,consent_type,agreed_at,document_version) VALUES (%s,%s,%s,%s)"
for typ in REQUIRED + ("OPTIONAL_PROFILE",):
    ok(f"가입 동의 A — {typ}", ins_con, (A, typ, T0, "terms-2026-10"))
for typ in REQUIRED:
    cur.execute(ins_con, (B, typ, T0, "terms-2026-10"))
check("가입 동의 — 필수 5개 + 선택 1개", one("SELECT COUNT(*) FROM user_consent WHERE user_account_id=%s", (A,)) == 6)
fails("같은 동의 재전송 (같은 사용자·종류·시각) 거부", ins_con, (A, "TERMS", T0, "terms-2026-10"), "PRIMARY")
fails("없는 동의 종류 거부 (학습용 동의는 두지 않음)", ins_con, (A, "TRAINING_USE", T0, "terms-2026-10"), "ck_user_consent_consent_type")
fails("FK-19 없는 사용자의 동의", ins_con, (999999, "TERMS", T0, "terms-2026-10"), "fk_user_consent_user_account")
fails("철회 시각이 동의 시각보다 앞섬", "UPDATE user_consent SET withdrawn_at='2026-10-01 00:00:00' WHERE user_account_id=%s AND consent_type='TERMS'", (A,), "ck_user_consent_withdrawn_at")
con.begin()
cur.execute("UPDATE user_consent SET withdrawn_at='2026-10-02 05:00:00' WHERE user_account_id=%s AND consent_type='OPTIONAL_PROFILE' AND withdrawn_at IS NULL", (A,))
cur.execute("UPDATE user_account SET age=NULL, occupation=NULL WHERE user_account_id=%s", (A,))
con.commit()
check("선택 정보 동의 철회 — 동의 행에 철회 시각, 나이·직업 비움",
      one("SELECT withdrawn_at IS NOT NULL FROM user_consent WHERE user_account_id=%s AND consent_type='OPTIONAL_PROFILE'", (A,)) == 1
      and one("SELECT COUNT(*) FROM user_account WHERE user_account_id=%s AND age IS NULL AND occupation IS NULL", (A,)) == 1)
ok("약관 개정 후 재동의 — 새 버전으로 새 행", ins_con, (A, "TERMS", "2026-10-05 09:00:00", "terms-2026-11"))
check("현재 약관 동의 = 가장 최근 행의 버전",
      one("SELECT document_version FROM user_consent WHERE user_account_id=%s AND consent_type='TERMS' ORDER BY agreed_at DESC LIMIT 1", (A,)) == "terms-2026-11")

# ===================================================================== 비밀번호 로그인 수단 (V2.8, 계획 0096)
fails("PK 계정 하나에 비밀번호 하나 — A에 두 번째 행 거부", ins_lc, (A, PW2), "PRIMARY")
fails("FK-31 없는 사용자의 비밀번호", ins_lc, (999999, PW1), "fk_local_credential_user_account")
ok("비밀번호 변경 — 행 UPDATE", "UPDATE local_credential SET password_hash=%s WHERE user_account_id=%s", (PW2, A))
check("비밀번호 있음 판단 — 계정 조회 LEFT JOIN에 해시가 보임",
      one("SELECT c.password_hash FROM user_account u LEFT JOIN local_credential c USING (user_account_id) WHERE u.user_account_id=%s", (A,)) == PW2)

# ===================================================================== 로그인 유지 토큰 (V2.6, ADR 0031)
# 원문 대신 SHA-256(16진수 64자)만 둔다. 쓸 때마다 교체(rotated_at), 철회는 revoked_at
ins_rt = "INSERT INTO refresh_token (user_account_id,token_hash,issued_at,expires_at) VALUES (%s,%s,%s,%s)"
T14 = "2026-10-16 01:00:00.000"
ok("refresh 토큰 저장 — A 기기 2개", ins_rt, (A, "a" * 64, T0, T14))
ok("refresh 토큰 저장 — A 두 번째", ins_rt, (A, "b" * 64, T0, T14))
ok("refresh 토큰 저장 — B", ins_rt, (B, "c" * 64, T0, T14))
fails("UK-17 같은 토큰 해시 거부", ins_rt, (B, "a" * 64, T0, T14), "ux_refresh_token_token_hash")
fails("토큰 해시 64자가 아니면 거부", ins_rt, (A, "d" * 63, T0, T14), "ck_refresh_token_token_hash")
fails("만료가 발급보다 앞서면 거부", ins_rt, (A, "e" * 64, T0, "2026-10-01 00:00:00"), "ck_refresh_token_expires_at")
fails("FK-28 없는 사용자의 토큰", ins_rt, (999999, "f" * 64, T0, T14), "fk_refresh_token_user_account")
ok("교체 시각 기록", "UPDATE refresh_token SET rotated_at=%s WHERE token_hash=%s", ("2026-10-02 01:29:00", "a" * 64))
fails("교체 시각이 발급보다 앞서면 거부", "UPDATE refresh_token SET rotated_at='2026-10-01 00:00:00' WHERE token_hash=%s", ("b" * 64,), "ck_refresh_token_rotated_at")
fails("철회 시각이 발급보다 앞서면 거부", "UPDATE refresh_token SET revoked_at='2026-10-01 00:00:00' WHERE token_hash=%s", ("b" * 64,), "ck_refresh_token_revoked_at")

# ===================================================================== 소셜 로그인 연결 (V2.7, 계획 0088)
# 제공자 사용자 ID만 둔다(제공자 이메일은 저장하지 않는다). V2.8 자동 연결은 API가 Discord 확인 이메일로 user_account를 찾아 연결한다. 사용자 ID 값은 합성값이다
ins_si = "INSERT INTO social_identity (user_account_id,provider,provider_subject,linked_at) VALUES (%s,%s,%s,%s)"
ok("소셜 연결 — A ↔ Discord 사용자", ins_si, (A, "DISCORD", "100000000000000001", T0))
fails("UK-18 같은 Discord 사용자를 다른 계정(B)에 연결 거부", ins_si, (B, "DISCORD", "100000000000000001", T0), "ux_social_identity_subject")
fails("UK-19 한 계정(A)에 Discord 두 번 연결 거부", ins_si, (A, "DISCORD", "100000000000000002", T0), "ux_social_identity_account")
ok("같은 계정이라도 다른 제공자는 허용 (A ↔ GitHub)", ins_si, (A, "GITHUB", "5000001", T0))
ok("사용자 ID가 같아도 제공자가 다르면 다른 사람 (B ↔ Kakao)", ins_si, (B, "KAKAO", "5000001", T0))
fails("없는 제공자 거부", ins_si, (B, "NAVER", "1", T0), "ck_social_identity_provider")
fails("FK-29 없는 사용자의 연결", ins_si, (999999, "GOOGLE", "1", T0), "fk_social_identity_user_account")
ok("연결 해제 (A ↔ GitHub)", "DELETE FROM social_identity WHERE user_account_id=%s AND provider='GITHUB'", (A,))
check("연결 해제 뒤 A의 연결은 Discord 하나", one("SELECT COUNT(*) FROM social_identity WHERE user_account_id=%s", (A,)) == 1)
# 자동 연결 (V2.8): Discord가 확인한 이메일로 기존 계정을 찾는다. 대소문자는 UK-01 정렬 규칙처럼 같게 본다
check("자동 연결 — 대소문자가 다른 확인 이메일로 기존 계정(B)을 찾음",
      one("SELECT user_account_id FROM user_account WHERE login_email=%s", ("TEST-B@Example.Invalid",)) == B)
ok("자동 연결 — B에 Discord 연결 (비밀번호는 그대로)", ins_si, (B, "DISCORD", "100000000000000004", T0))
check("자동 연결 뒤 B는 비밀번호·Discord 둘 다 있음",
      one("SELECT COUNT(*) FROM local_credential WHERE user_account_id=%s", (B,)) == 1
      and one("SELECT COUNT(*) FROM social_identity WHERE user_account_id=%s AND provider='DISCORD'", (B,)) == 1)
# 소셜로 처음 가입한 계정: 비밀번호가 없어 local_credential 행을 만들지 않는다(V2.7의 '!no-password' 대신)
ok("소셜 가입 — 계정 행만 (비밀번호 없음)", ins_user, ("test-social@example.invalid", T0, pol)); S = cur.lastrowid
ok("소셜 가입 — 연결 행", ins_si, (S, "DISCORD", "100000000000000003", T0))
check("비밀번호 없는 계정 — local_credential 행 없음, LEFT JOIN 해시 NULL",
      one("SELECT c.password_hash IS NULL FROM user_account u LEFT JOIN local_credential c USING (user_account_id) WHERE u.user_account_id=%s", (S,)) == 1)
# 같은 이메일로 이메일 가입 (V2.8): 새 계정을 만들지 않고 기존 Discord 계정에 비밀번호만 붙인다
fails("같은 이메일로 새 계정 만들기 거부 (UK-01)", ins_user, ("Test-Social@example.invalid", T0, pol), "ux_user_account_login_email")
ok("기존 Discord 계정에 비밀번호만 추가", ins_lc, (S, PW1))
check("이메일 가입 연결 뒤에도 계정은 하나 (비밀번호·Discord 둘 다)",
      one("SELECT COUNT(*) FROM user_account WHERE login_email=%s", ("test-social@example.invalid",)) == 1
      and one("SELECT COUNT(*) FROM local_credential WHERE user_account_id=%s", (S,)) == 1
      and one("SELECT COUNT(*) FROM social_identity WHERE user_account_id=%s", (S,)) == 1)
ok("세션 없는 소셜 계정 삭제", "DELETE FROM user_account WHERE user_account_id=%s", (S,))
check("소셜 연결·비밀번호도 계정과 함께 삭제 (FK-29·31 CASCADE)",
      one("SELECT COUNT(*) FROM social_identity WHERE user_account_id=%s", (S,)) == 0
      and one("SELECT COUNT(*) FROM local_credential WHERE user_account_id=%s", (S,)) == 0)

# ===================================================================== 비밀번호 재설정 토큰 (V2.7, 계획 0088)
# 메일 링크 토큰의 SHA-256만 둔다(30분). 사용은 조건부 UPDATE이고 영향 행이 1일 때만 진행한다
ins_pr = "INSERT INTO password_reset_token (user_account_id,token_hash,issued_at,expires_at) VALUES (%s,%s,%s,%s)"
T30 = "2026-10-02 01:30:00.000"
ok("재설정 토큰 발급 — A", ins_pr, (A, "1" * 64, T0, T30)); PR1 = cur.lastrowid
fails("UK-20 같은 토큰 해시 거부", ins_pr, (B, "1" * 64, T0, T30), "ux_password_reset_token_hash")
fails("토큰 해시 64자가 아니면 거부", ins_pr, (A, "2" * 63, T0, T30), "ck_password_reset_token_hash")
fails("만료가 발급보다 늦지 않으면 거부", ins_pr, (A, "3" * 64, T0, T0), "ck_password_reset_token_expires")
fails("FK-30 없는 사용자의 토큰", ins_pr, (999999, "4" * 64, T0, T30), "fk_password_reset_token_user_account")
use_pr = "UPDATE password_reset_token SET consumed_at=%s WHERE password_reset_token_id=%s AND consumed_at IS NULL AND expires_at>%s"
cur.execute(use_pr, ("2026-10-02 01:10:00", PR1, "2026-10-02 01:10:00"))
check("재설정 토큰 사용 — 영향 행 1", cur.rowcount == 1)
cur.execute(use_pr, ("2026-10-02 01:11:00", PR1, "2026-10-02 01:11:00"))
check("같은 토큰 두 번째 사용 — 영향 행 0 (일회용)", cur.rowcount == 0)
ok("재설정 토큰 발급 — A 두 번째", ins_pr, (A, "5" * 64, T0, T30)); PR2 = cur.lastrowid
cur.execute(use_pr, ("2026-10-02 01:31:00", PR2, "2026-10-02 01:31:00"))
check("만료된 토큰 사용 — 영향 행 0", cur.rowcount == 0)
ok("재설정 토큰 발급 — B (탈퇴 접수 때 무효 처리 확인용)", ins_pr, (B, "6" * 64, T0, T30))

# ===================================================================== 이메일 인증 토큰 (V2.8, 계획 0096)
# 가입 전 메일함 소유 확인(6자리 코드). 계정이 없으므로 주인은 이메일이고 FK가 없다.
# 틀린 시도는 조건부 UPDATE로 세고(5회 한도), 코드를 맞히면 verified_at, 가입 때 verified_at이 있는 행만 한 번 소비한다
ins_ev = "INSERT INTO email_verification_token (login_email,token_hash,code_hash,issued_at,expires_at) VALUES (%s,%s,%s,%s,%s)"
try_ev = ("UPDATE email_verification_token SET attempt_count=attempt_count+1 WHERE email_verification_token_id=%s"
          " AND attempt_count<5 AND verified_at IS NULL AND consumed_at IS NULL AND expires_at>%s")
ver_ev = ("UPDATE email_verification_token SET verified_at=%s WHERE email_verification_token_id=%s"
          " AND verified_at IS NULL AND consumed_at IS NULL AND expires_at>%s")
use_ev = ("UPDATE email_verification_token SET consumed_at=%s WHERE email_verification_token_id=%s"
          " AND verified_at IS NOT NULL AND consumed_at IS NULL AND expires_at>%s")
NEW = "test-new@example.invalid"
CODE = "d" * 64
ok("인증 요청 — 계정 없는 이메일 (FK 없음)", ins_ev, (NEW, "7" * 64, CODE, T0, T30)); EV1 = cur.lastrowid
check("새 인증 요청의 시도 횟수 0·확인 전", one("SELECT attempt_count FROM email_verification_token WHERE email_verification_token_id=%s", (EV1,)) == 0
      and one("SELECT verified_at FROM email_verification_token WHERE email_verification_token_id=%s", (EV1,)) is None)
ok("인증 요청 다시 — 같은 이메일 두 번째 행 허용", ins_ev, (NEW, "8" * 64, CODE, "2026-10-02 01:05:00", "2026-10-02 01:35:00")); EV2 = cur.lastrowid
ok("새 요청 때 같은 이메일의 이전 요청 무효",
   "UPDATE email_verification_token SET consumed_at=%s WHERE login_email=%s AND consumed_at IS NULL AND email_verification_token_id<>%s",
   ("2026-10-02 01:05:00", NEW, EV2))
fails("UK-21 같은 요청 번호 해시 거부", ins_ev, ("test-other@example.invalid", "8" * 64, CODE, T0, T30), "ux_email_verification_token_hash")
fails("요청 번호 해시 64자가 아니면 거부", ins_ev, (NEW, "9" * 63, CODE, T0, T30), "ck_email_verification_token_hash")
fails("코드 해시 64자가 아니면 거부", ins_ev, (NEW, "9" * 64, "d" * 63, T0, T30), "ck_email_verification_token_code_hash")
fails("코드 해시 NULL 거부", ins_ev, (NEW, "9" * 64, None, T0, T30), "cannot be null")
fails("만료가 발급보다 늦지 않으면 거부", ins_ev, (NEW, "a" * 64, CODE, T0, T0), "ck_email_verification_token_expires")
fails("이메일 NULL 거부", ins_ev, (None, "b" * 64, CODE, T0, T30), "cannot be null")
cur.execute(try_ev, (EV1, "2026-10-02 01:10:00"))
check("무효로 만든 이전 요청에 코드 확인 — 영향 행 0", cur.rowcount == 0)
for i in range(5):
    cur.execute(try_ev, (EV2, "2026-10-02 01:10:00"))
check("틀린 시도 5회까지 셈 — attempt_count 5",
      one("SELECT attempt_count FROM email_verification_token WHERE email_verification_token_id=%s", (EV2,)) == 5)
cur.execute(try_ev, (EV2, "2026-10-02 01:11:00"))
check("여섯 번째 시도 — 영향 행 0 (5회 한도)", cur.rowcount == 0)
ok("인증 요청 다시 — 만료 확인용", ins_ev, (NEW, "e" * 64, CODE, "2026-10-02 01:20:00", "2026-10-02 01:35:00")); EV4 = cur.lastrowid
cur.execute(try_ev, (EV4, "2026-10-02 01:40:00"))
check("만료된 요청에 코드 확인 — 영향 행 0", cur.rowcount == 0)
ok("인증 요청 다시 — 가입용", ins_ev, (NEW, "c" * 64, CODE, "2026-10-02 02:00:00", "2026-10-02 02:30:00")); EV3 = cur.lastrowid
cur.execute(use_ev, ("2026-10-02 02:05:00", EV3, "2026-10-02 02:05:00"))
check("코드 확인 전 가입 — 영향 행 0", cur.rowcount == 0)
cur.execute(try_ev, (EV3, "2026-10-02 02:06:00"))
check("코드 확인 시도 — 영향 행 1", cur.rowcount == 1)
cur.execute(ver_ev, ("2026-10-02 02:06:00", EV3, "2026-10-02 02:06:00"))
check("코드가 맞으면 확인 시각 기록 — 영향 행 1", cur.rowcount == 1)
cur.execute(try_ev, (EV3, "2026-10-02 02:07:00"))
check("확인한 요청에 다시 코드 확인 — 영향 행 0", cur.rowcount == 0)
N = None
try:
    con.begin()
    cur.execute(use_ev, ("2026-10-02 02:10:00", EV3, "2026-10-02 02:10:00"))
    assert cur.rowcount == 1, "인증 소비 실패"
    cur.execute(ins_user, (NEW, "2026-10-02 02:10:00", pol)); N = cur.lastrowid
    cur.execute(ins_lc, (N, PW1))
    for typ in REQUIRED:
        cur.execute(ins_con, (N, typ, "2026-10-02 02:10:00", "terms-2026-10"))
    con.commit(); check("가입 — 인증 소비·계정·비밀번호·필수 동의를 한 트랜잭션으로", True)
except Exception as e:
    con.rollback(); check("가입 — 인증 소비·계정·비밀번호·필수 동의를 한 트랜잭션으로", False, str(e))
cur.execute(use_ev, ("2026-10-02 02:11:00", EV3, "2026-10-02 02:11:00"))
check("같은 인증 두 번째 사용 — 영향 행 0 (일회용)", cur.rowcount == 0)
ok("인증으로 만든 계정 삭제", "DELETE FROM user_account WHERE user_account_id=%s", (N,))
check("계정을 지워도 인증 행은 남음 (FK 없음 — 매일 정리로 지운다)",
      one("SELECT COUNT(*) FROM email_verification_token WHERE login_email=%s", (NEW,)) == 4)
ok("매일 정리 — 만료된 지 하루 지난 행 삭제", "DELETE FROM email_verification_token WHERE expires_at < %s - INTERVAL 1 DAY", ("2026-10-04 00:00:00",))
check("매일 정리 뒤 그 이메일의 인증 행 0행", one("SELECT COUNT(*) FROM email_verification_token WHERE login_email=%s", (NEW,)) == 0)

# ===================================================================== 기준 자세·세션
# 관절 좌표 18개 (MediaPipe 정규화 좌표 0~1). 값은 합성값이다
PARTS = ("nose", "left_eye", "right_eye", "left_ear", "right_ear", "mouth_left", "mouth_right", "left_shoulder", "right_shoulder")
COORDS = [f"{p}_{a}" for p in PARTS for a in "xy"]
# (사용자, 등록 식별자, 등록 시각). V2.5: 등록 시각은 서버 시각, 재전송은 등록 식별자로 막는다 (UK-16, ADR 0028)
ins_base = (f"INSERT INTO baseline_posture (user_account_id,client_registration_uuid,registered_at,{','.join(COORDS)}) "
            f"VALUES (%s,%s,%s,{','.join(['0.5'] * len(COORDS))})")
cur_base = "SELECT MAX(baseline_posture_id) FROM baseline_posture WHERE user_account_id=%s"   # 현재 기준 = 가장 큰 ID
RA = U()
ok("기준 자세 등록 A", ins_base, (A, RA, T0)); BA1 = cur.lastrowid
fails("UK-16 같은 등록 재전송 (같은 사용자·같은 등록 식별자) 거부", ins_base, (A, RA, "2026-10-02 01:00:05"), "ux_baseline_posture_registration")
fails("등록 식별자 길이가 UUID가 아님", ins_base, (A, "short", T0), "ck_baseline_posture_client_registration_uuid")
ok("기준 자세 등록 B (A와 같은 등록 식별자여도 다른 사용자라 허용)", ins_base, (B, RA, T0)); BB = cur.lastrowid
ok("UK-14 없음 — 같은 사용자·같은 등록 시각이어도 등록 식별자가 다르면 허용 (V2.5)", ins_base, (B, U(), T0))
cur.execute("DELETE FROM baseline_posture WHERE baseline_posture_id=%s", (cur.lastrowid,))   # B의 현재 기준을 BB로 되돌린다
fails("좌표 범위 밖 (1 초과) 거부", "UPDATE baseline_posture SET nose_x=1.2 WHERE baseline_posture_id=%s", (BA1,), "ck_baseline_posture_nose_x")
fails("좌표 범위 밖 (음수) 거부", "UPDATE baseline_posture SET right_shoulder_y=-0.1 WHERE baseline_posture_id=%s", (BA1,), "ck_baseline_posture_right_shoulder_y")
fails("FK-04 없는 사용자의 기준 자세", ins_base, (999999, U(), T0), "fk_baseline_posture_user_account")

# 세션 시작 (V2.9용 API 흐름 — 021 뒤에도 동작해야 한다): 현재 기준(가장 큰 ID)·정책·알림 설정(sound_alert_enabled → alert_enabled)을 세션에 넣는다
ins_ses = ("INSERT INTO monitor_session (client_session_uuid,user_account_id,baseline_posture_id,threshold_policy_id,alert_enabled,started_at) "
           "SELECT %s, u.user_account_id, (SELECT MAX(b.baseline_posture_id) FROM baseline_posture b WHERE b.user_account_id=u.user_account_id), "
           "u.threshold_policy_id, u.sound_alert_enabled, %s FROM user_account u WHERE u.user_account_id=%s")
cu = U()
ok("세션 시작 A (현재 기준 자세 ID·정책·알림 설정 복사)", ins_ses, (cu, T0, A)); SA = cur.lastrowid
check("세션의 기준 자세 = 현재 기준 (A의 첫 기준 자세)", one("SELECT baseline_posture_id FROM monitor_session WHERE monitor_session_id=%s", (SA,)) == BA1)
check("세션 알림 설정 = 사용자 sound_alert_enabled (기본 참, V2.6)", one("SELECT alert_enabled FROM monitor_session WHERE monitor_session_id=%s", (SA,)) == 1)
ok("B 알림 끄기", "UPDATE user_account SET sound_alert_enabled=FALSE WHERE user_account_id=%s", (B,))
ok("세션 시작 B", ins_ses, (U(), T0, B)); SB0 = cur.lastrowid
check("끈 사용자의 세션은 alert_enabled 거짓", one("SELECT alert_enabled FROM monitor_session WHERE monitor_session_id=%s", (SB0,)) == 0)
cur.execute("DELETE FROM monitor_session WHERE monitor_session_id=%s", (SB0,))
fails("UK-05 같은 클라이언트 세션 식별자 재전송", ins_ses, (cu, T0, A), "ux_monitor_session_client_uuid")
fails("UUID 길이가 아닌 세션 식별자", ins_ses, ("short", T0, A), "ck_monitor_session_client_session_uuid")
# V3.0 (계획 0107): 기준 좌표는 API 메모리에만 있고 세션 행은 기준 자세를 가리키지 않는다 — 기준 칸 없이 넣는다
ins_ses_v3 = ("INSERT INTO monitor_session (client_session_uuid,user_account_id,threshold_policy_id,alert_enabled,started_at) "
              "SELECT %s, u.user_account_id, u.threshold_policy_id, u.sound_alert_enabled, %s FROM user_account u WHERE u.user_account_id=%s")
ok("V3.0 기준 자세 없이 세션 시작 (기준 칸 없이 INSERT)", ins_ses_v3, (U(), T0, A)); SV3 = cur.lastrowid
check("V3.0 세션의 baseline_posture_id는 NULL", one("SELECT baseline_posture_id IS NULL FROM monitor_session WHERE monitor_session_id=%s", (SV3,)) == 1)
cur.execute("DELETE FROM monitor_session WHERE monitor_session_id=%s", (SV3,))
fails("종료 시각만 있고 바른 자세 시간 없음", "UPDATE monitor_session SET ended_at='2026-10-02 02:00:00' WHERE monitor_session_id=%s", (SA,), "ck_monitor_session_end")
ok("세션 종료 (종료 시각·바른 자세 시간 함께)", "UPDATE monitor_session SET ended_at='2026-10-02 02:00:00', good_sec=3000.0 WHERE monitor_session_id=%s", (SA,))

# 기준 자세 다시 촬영: 새 행을 넣는다. 예전 기준은 남고, 예전 세션은 예전 기준을 그대로 가리킨다
ok("다시 촬영 — 새 기준 자세 행", ins_base, (A, U(), "2026-10-02 03:00:00")); BA2 = cur.lastrowid
check("다시 촬영 후 A의 기준 자세 2행 (예전 기준 보존)", one("SELECT COUNT(*) FROM baseline_posture WHERE user_account_id=%s", (A,)) == 2)
check("현재 기준 = 새 행", one(cur_base, (A,)) == BA2)
check("예전 세션은 예전 기준 유지", one("SELECT baseline_posture_id FROM monitor_session WHERE monitor_session_id=%s", (SA,)) == BA1)
ok("다시 촬영 뒤 세션 시작 A", ins_ses, (U(), "2026-10-02 03:10:00", A)); SA_NEW = cur.lastrowid
check("새 세션은 새 기준 — 기준이 바뀐 시점 구분", one("SELECT baseline_posture_id FROM monitor_session WHERE monitor_session_id=%s", (SA_NEW,)) == BA2)
# 등록 시각이 예전 행보다 앞서도(서버 시계 조정 등) 나중에 저장한 행이 현재 기준이다 (등록 시각으로 고르지 않는다)
ok("다시 촬영 — 등록 시각이 예전 행보다 앞섬", ins_base, (A, U(), "2026-10-01 23:00:00")); BA3 = cur.lastrowid
check("현재 기준 = 나중에 저장한 행 (등록 시각과 무관)", one(cur_base, (A,)) == BA3)
cur.execute("DELETE FROM monitor_session WHERE monitor_session_id=%s", (SA_NEW,))
# V3.0: FK-27과 그 자동 인덱스가 없다 — 세션이 쓴 기준 자세도 지울 수 있고, 세션 행은 그대로 남는다(값은 검사하지 않음)
check("V3.0 FK-27(fk_monitor_session_baseline_posture) 없음",
      one("SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() "
          "AND CONSTRAINT_NAME='fk_monitor_session_baseline_posture'") == 0)
check("V3.0 FK-27 자동 인덱스 없음",
      one("SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() "
          "AND INDEX_NAME='fk_monitor_session_baseline_posture'") == 0)
ok("V3.0 준비: 기준 자세와 그 기준을 쓴 세션 (V2.9용 API 흐름)", ins_base, (A, U(), "2026-10-02 04:00:00")); BX = cur.lastrowid
ok("V3.0 준비: 세션", ins_ses, (U(), "2026-10-02 04:10:00", A)); SX = cur.lastrowid
ok("V3.0 세션이 쓴 기준 자세도 삭제 가능 (FK-27 없음)", "DELETE FROM baseline_posture WHERE baseline_posture_id=%s", (BX,))
check("V3.0 기준 자세를 지워도 세션 행은 남음", one("SELECT COUNT(*) FROM monitor_session WHERE monitor_session_id=%s", (SX,)) == 1)
cur.execute("DELETE FROM monitor_session WHERE monitor_session_id=%s", (SX,))

# ===================================================================== 세션 하위 기록
ok("제외 구간 PAUSE (일시정지)", "INSERT INTO excluded_interval VALUES (%s,'2026-10-02 01:10:00','2026-10-02 01:11:00','PAUSE')", (SA,))
ok("제외 구간 MISSING (입력 누락, 진행 중)", "INSERT INTO excluded_interval VALUES (%s,'2026-10-02 01:12:00',NULL,'MISSING')", (SA,))
ok("제외 구간 ABSENCE (자리 비움)", "INSERT INTO excluded_interval VALUES (%s,'2026-10-02 01:13:00','2026-10-02 01:14:00','ABSENCE')", (SA,))
ok("제외 구간 UNMEASURABLE (판정 불가)", "INSERT INTO excluded_interval VALUES (%s,'2026-10-02 01:15:00','2026-10-02 01:16:00','UNMEASURABLE')", (SA,))
fails("없는 제외 사유 거부", "INSERT INTO excluded_interval VALUES (%s,'2026-10-02 01:17:00',NULL,'OTHER')", (SA,), "ck_excluded_interval_exclusion_reason")
fails("제외 사유 NULL 거부", "INSERT INTO excluded_interval VALUES (%s,'2026-10-02 01:18:00',NULL,NULL)", (SA,), "cannot be null")
fails("제외 구간 종료가 시작보다 앞섬", "INSERT INTO excluded_interval VALUES (%s,'2026-10-02 01:20:00','2026-10-02 01:19:00','ABSENCE')", (SA,), "ck_excluded_interval_ended_at")
ins_ev = "INSERT INTO collapse_event (monitor_session_id,event_seq,started_at,confirmed_at,ended_at,recovered_at) VALUES (%s,%s,%s,%s,%s,%s)"
ok("붕괴 이벤트 1 (회복 종료)", ins_ev, (SA, 1, "2026-10-02 01:30:00", "2026-10-02 01:30:03", "2026-10-02 01:31:00", "2026-10-02 01:31:00"))
ok("붕괴 이벤트 2 (세션 종료로 끝남 — 종료 시각 = 세션 종료 시각)", ins_ev, (SA, 2, "2026-10-02 01:40:00", "2026-10-02 01:40:03", "2026-10-02 02:00:00", None))
ok("붕괴 이벤트 3 (제외로 끝남 — 종료 시각 = 제외 구간 시작 시각)", ins_ev, (SA, 3, "2026-10-02 01:11:20", "2026-10-02 01:11:23", "2026-10-02 01:12:00", None))
fails("BR-12 종료 시각 없이 회복 시각", ins_ev, (SA, 4, "2026-10-02 01:50:00", "2026-10-02 01:50:03", None, "2026-10-02 01:51:00"), "ck_collapse_event_recovered")
fails("BR-12 회복 시각이 종료 시각보다 늦음", ins_ev, (SA, 4, "2026-10-02 01:50:00", "2026-10-02 01:50:03", "2026-10-02 01:51:00", "2026-10-02 01:52:00"), "ck_collapse_event_recovered")
fails("BR-12 회복 시각이 확정 시각보다 이름", ins_ev, (SA, 4, "2026-10-02 01:50:00", "2026-10-02 01:50:03", "2026-10-02 01:51:00", "2026-10-02 01:50:01"), "ck_collapse_event_recovered")
cur.execute("SELECT e.event_seq, CASE WHEN e.recovered_at IS NOT NULL THEN 'RECOVERED' WHEN e.ended_at = s.ended_at THEN 'SESSION_END' "
            "WHEN e.ended_at IS NOT NULL THEN 'EXCLUDED' END FROM collapse_event e JOIN monitor_session s USING (monitor_session_id) "
            "WHERE e.monitor_session_id=%s ORDER BY e.event_seq", (SA,))
reasons = [r[1] for r in cur.fetchall()]
check("SFR-025 종료 사유를 시각으로 판정 (회복·세션 종료·제외 구간 중단)", reasons == ["RECOVERED", "SESSION_END", "EXCLUDED"], str(reasons))
ins_al = "INSERT INTO correction_alert (monitor_session_id,event_seq,attempted_at) VALUES (%s,%s,%s)"
ok("교정 알림 — 이벤트 2 확정 때 첫 알림", ins_al, (SA, 2, "2026-10-02 01:40:03"))
ok("교정 알림 — 재알림 주기(60초) 뒤", ins_al, (SA, 2, "2026-10-02 01:41:03"))
fails("PK 같은 알림 재전송 (같은 이벤트·같은 시각) 거부", ins_al, (SA, 2, "2026-10-02 01:40:03"), "PRIMARY")
fails("FK-16 없는 이벤트의 알림", ins_al, (SA, 99, "2026-10-02 01:40:03"), "fk_correction_alert_collapse_event")
check("BR-21 첫 알림 = 가장 이른 알림 시각", str(one("SELECT MIN(attempted_at) FROM correction_alert WHERE monitor_session_id=%s AND event_seq=2", (SA,))).startswith("2026-10-02 01:40:03"))
# 적재 기록: 세션 폴더 1행 — /data/users/{user_account_id}/{세션 시작일(KST)}/{client_session_uuid}/ (V2.4, 날짜 표기는 합성값)
ins_arc = "INSERT INTO feature_archive (monitor_session_id,file_uri,range_start_at,range_end_at,archived_at) VALUES (%s,%s,%s,%s,%s)"
ok("특징값 적재 기록 (세션 폴더 1행)", ins_arc, (SA, f"/data/users/{A}/2026-10-02/{cu}/", "2026-10-02 01:00:00", "2026-10-02 02:00:00", "2026-10-02 04:00:00"))
ok("일별 통계 (붕괴까지 걸린 시간 최소 120초·최대 1500초)", "INSERT INTO daily_stat VALUES (%s,'2026-10-02',3540.0,3000.0,1,1,1,120.0,1500.0,'2026-10-03 00:10:00')", (A,))
fails("BR-17 분자가 분모보다 큼", "INSERT INTO daily_stat VALUES (%s,'2026-10-01',10.0,20.0,1,0,0,NULL,NULL,'2026-10-03 00:10:00')", (A,), "ck_daily_stat_subset")
ok("일별 통계 — 표본이 없는 날은 최소·최대 NULL", "INSERT INTO daily_stat VALUES (%s,'2026-09-30',100.0,50.0,1,0,0,NULL,NULL,'2026-10-03 00:10:00')", (A,))
fails("붕괴까지 걸린 시간 — 최솟값 > 최댓값 거부", "INSERT INTO daily_stat VALUES (%s,'2026-09-29',100.0,50.0,1,1,0,600.0,300.0,'2026-10-03 00:10:00')", (A,), "ck_daily_stat_until_collapse")
fails("붕괴까지 걸린 시간 — 최솟값만 있음 거부", "INSERT INTO daily_stat VALUES (%s,'2026-09-29',100.0,50.0,1,1,0,600.0,NULL,'2026-10-03 00:10:00')", (A,), "ck_daily_stat_until_collapse")
fails("붕괴까지 걸린 시간 — 음수 거부", "INSERT INTO daily_stat VALUES (%s,'2026-09-29',100.0,50.0,1,1,0,-1.0,300.0,'2026-10-03 00:10:00')", (A,), ["ck_daily_stat_min_until_collapse_sec", "ck_daily_stat_until_collapse"])

# ===================================================================== 삭제 차단 (DB-04)
fails("D-38 적재 기록이 남은 세션 삭제 (FK-13)", "DELETE FROM monitor_session WHERE monitor_session_id=%s", (SA,), "fk_feature_archive_monitor_session")
fails("D-37 세션이 남은 사용자 삭제 (FK-07)", "DELETE FROM user_account WHERE user_account_id=%s", (A,), ["fk_monitor_session", "foreign key constraint fails"])
fails("6-5 사용 중인 판정 정책 삭제", "DELETE FROM threshold_policy WHERE threshold_policy_id=%s", (pol,), "foreign key constraint fails")
fails("BR-65·D-36 정책 PK 변경", "UPDATE threshold_policy SET threshold_policy_id=999 WHERE threshold_policy_id=%s", (pol,), "foreign key constraint fails")
fails("0.5 단위 위반", "INSERT INTO threshold_policy (threshold,hold_seconds,recover_seconds,realert_seconds,created_at) VALUES (0.6,3.3,2.0,30,'2026-10-02 00:00:00')", None, "ck_threshold_policy_hold_seconds")
fails("UK-03 같은 값 조합 정책 중복 거부 (기본 정책과 같은 값)", "INSERT INTO threshold_policy (threshold,hold_seconds,recover_seconds,realert_seconds,created_at) VALUES (%s,%s,%s,%s,'2026-10-02 00:00:00')", DEFAULT, "ux_threshold_policy_values")
ok("사용자 설정 — 새 값 조합 정책 추가", "INSERT INTO threshold_policy (threshold,hold_seconds,recover_seconds,realert_seconds,created_at) VALUES (0.800,3.0,3.0,60,'2026-10-02 00:00:00')"); POL2 = cur.lastrowid
cur.execute("DELETE FROM threshold_policy WHERE threshold_policy_id=%s", (POL2,))
fails("D-39 기록 삭제 요청에 폐쇄 시각", "INSERT INTO deletion_request VALUES (%s,'2026-10-02 05:00:00','RECORDS_ONLY','REQUESTED','2026-10-02 05:00:00',NULL,NULL)", (A,), "ck_deletion_request_scope")
fails("BR-66 삭제 완료 시각 없이 DONE", "INSERT INTO deletion_request VALUES (%s,'2026-10-02 05:00:00','ACCOUNT_ALL','DONE','2026-10-02 05:00:00',NULL,NULL)", (A,), "ck_deletion_request_done")

# ===================================================================== 시나리오 1: 계정 탈퇴 — 30일 유예 후 삭제 (DB-04 V0.2 6-1)
GRACE = 30                                    # WITHDRAWAL_GRACE_DAY
REF = "2026-10-08 00:00:00"                   # 배치 실행 시각 (고정값으로 둔다)
due_sql = ("SELECT user_account_id FROM deletion_request WHERE request_scope='ACCOUNT_ALL' AND request_status IN ('REQUESTED','FAILED') "
           "AND account_closed_at <= %s - INTERVAL %s DAY ORDER BY user_account_id")


def intake(uid, at):
    con.begin()
    cur.execute("INSERT INTO deletion_request (user_account_id,requested_at,request_scope,account_closed_at) VALUES (%s,%s,'ACCOUNT_ALL',%s)", (uid, at, at))
    cur.execute("UPDATE user_account SET account_status='CLOSED' WHERE user_account_id=%s", (uid,))
    # 로그인 무효화 (V2.6): 그 사용자의 refresh 토큰을 모두 철회한다. access 토큰(JWT)은 저장하지 않는다
    # (시험 데이터는 접수 시각이 토큰 발급보다 앞서므로 발급 시각 이후로 맞춘다 — ck_refresh_token_revoked_at)
    cur.execute("UPDATE refresh_token SET revoked_at=GREATEST(issued_at,%s) WHERE user_account_id=%s AND revoked_at IS NULL", (at, uid))
    # 남은 비밀번호 재설정 링크도 무효로 한다 (V2.7)
    cur.execute("UPDATE password_reset_token SET consumed_at=%s WHERE user_account_id=%s AND consumed_at IS NULL", (at, uid))
    con.commit()


intake(A, "2026-09-05 09:00:00"); check("S1-0 접수 — 삭제 요청 REQUESTED + 계정 CLOSED (한 트랜잭션)",
      one("SELECT account_status FROM user_account WHERE user_account_id=%s", (A,)) == "CLOSED")
check("S1-0 접수 — A의 refresh 토큰 모두 철회, 다른 사용자(B) 토큰은 그대로",
      one("SELECT COUNT(*) FROM refresh_token WHERE user_account_id=%s AND revoked_at IS NULL", (A,)) == 0
      and one("SELECT COUNT(*) FROM refresh_token WHERE user_account_id=%s AND revoked_at IS NULL", (B,)) == 1)
check("S1-1 유예 중 — 식별 정보·측정 기록은 그대로",
      one("SELECT COUNT(*) FROM user_account WHERE user_account_id=%s AND login_email IS NOT NULL", (A,)) == 1
      and one("SELECT COUNT(*) FROM monitor_session WHERE user_account_id=%s", (A,)) == 1)
fails("S1-1 유예 중 같은 이메일로 재가입 거부 (UK-01)", ins_user, ("test-a@example.invalid", T0, pol), "ux_user_account_login_email")

# 탈퇴는 철회하지 않는다 (아키텍처 v5.2, 2026-10-15) — A의 요청(09-05 접수)이 그대로 유예 종료 대상이 된다.
# B는 유예 기간이 남은 상태로 둔다
intake(B, "2026-10-01 09:00:00")
check("S1-0 접수 — B의 남은 재설정 토큰 무효 (V2.7)",
      one("SELECT COUNT(*) FROM password_reset_token WHERE user_account_id=%s AND consumed_at IS NULL", (B,)) == 0)
cur.execute(due_sql, (REF, GRACE)); due = [r[0] for r in cur.fetchall()]
check("S1-2 유예 종료 대상 — 폐쇄 시각 + 30일이 지난 요청만 (삭제 예정일 컬럼 없이 계산)", due == [A], f"due={due}")

ok("S1-2 PROCESSING", "UPDATE deletion_request SET request_status='PROCESSING' WHERE user_account_id=%s AND request_scope='ACCOUNT_ALL'", (A,))
ok("S1-2 HDFS 세션 폴더 삭제 후 deleted_at 기록", "UPDATE feature_archive fa JOIN monitor_session s USING (monitor_session_id) SET fa.deleted_at='2026-10-08 00:05:00' WHERE s.user_account_id=%s", (A,))

contact = None
try:
    con.begin()
    cur.execute("SELECT login_email FROM user_account WHERE user_account_id=%s", (A,)); contact = cur.fetchone()[0]   # 4단계 안내용
    left = one("SELECT COUNT(*) FROM feature_archive fa JOIN monitor_session s USING (monitor_session_id) WHERE s.user_account_id=%s AND fa.deleted_at IS NULL", (A,))
    assert left == 0, "폴더가 남은 적재 기록"
    cur.execute("DELETE fa FROM feature_archive fa JOIN monitor_session s USING (monitor_session_id) WHERE s.user_account_id=%s", (A,))   # 3-1
    cur.execute("DELETE FROM monitor_session WHERE user_account_id=%s", (A,))                                                           # 3-2
    cur.execute("DELETE FROM daily_stat WHERE user_account_id=%s", (A,))                                                                # 3-3
    cur.execute("DELETE FROM baseline_posture WHERE user_account_id=%s", (A,))                                                          # 3-4
    cur.execute("DELETE FROM deletion_request WHERE user_account_id=%s", (A,))                                                          # 3-6
    cur.execute("DELETE FROM user_account WHERE user_account_id=%s", (A,))                                                              # 3-7
    con.commit(); check("S1-3 최종 삭제 한 트랜잭션 (3-1~3-7)", True)
except Exception as e:
    con.rollback(); check("S1-3 최종 삭제 한 트랜잭션 (3-1~3-7)", False, str(e))
check("S1-4 완료 안내용 연락처를 삭제 전에 읽음", contact == "test-a@example.invalid")
cnt = {t: one(f"SELECT COUNT(*) FROM {t}") for t in ("excluded_interval", "collapse_event", "correction_alert")}
check("S1 연쇄 삭제 — 제외 구간·이벤트·알림 0행", all(v == 0 for v in cnt.values()), str(cnt))
check("S1 동의 기록도 계정과 함께 삭제 (FK-19 CASCADE)", one("SELECT COUNT(*) FROM user_consent WHERE user_account_id=%s", (A,)) == 0)
check("S1 refresh 토큰도 계정과 함께 삭제 (FK-28 CASCADE)", one("SELECT COUNT(*) FROM refresh_token WHERE user_account_id=%s", (A,)) == 0)
check("S1 소셜 연결·재설정 토큰·비밀번호도 계정과 함께 삭제 (FK-29·30·31 CASCADE, J3 변경 없음)",
      one("SELECT COUNT(*) FROM social_identity WHERE user_account_id=%s", (A,)) == 0
      and one("SELECT COUNT(*) FROM password_reset_token WHERE user_account_id=%s", (A,)) == 0
      and one("SELECT COUNT(*) FROM local_credential WHERE user_account_id=%s", (A,)) == 0)
check("S1 계정 행과 삭제 요청 행이 남지 않음",
      one("SELECT COUNT(*) FROM user_account WHERE user_account_id=%s", (A,)) == 0 and one("SELECT COUNT(*) FROM deletion_request WHERE user_account_id=%s", (A,)) == 0)
check("S1 공유 판정 정책은 남음", one("SELECT COUNT(*) FROM threshold_policy") == 1)
check("S1 유예 중인 다른 계정(B)은 그대로", one("SELECT account_status FROM user_account WHERE user_account_id=%s", (B,)) == "CLOSED")
ok("S1 최종 삭제 후 같은 이메일로 재가입", ins_user, ("test-a@example.invalid", T0, pol)); A2 = cur.lastrowid
ok("S1 재가입 — 비밀번호", ins_lc, (A2, PW1))

# 실패하면 전부 되돌린다 (6-0 #3) — 폴더 삭제 표시 없이 행 삭제를 시도
sb_uuid = U()
ok("S1-실패 준비: B 세션·적재 기록", ins_ses, (sb_uuid, T0, B)); SB = cur.lastrowid
cur.execute(ins_arc, (SB, f"/data/users/{B}/2026-10-02/{sb_uuid}/", T0, T0, T0))
try:
    con.begin()
    cur.execute("DELETE FROM monitor_session WHERE user_account_id=%s", (B,))
    con.commit(); check("S1-실패 적재 기록이 남으면 세션 삭제가 막힘 (FK-13)", False, "succeeded")
except pymysql.err.MySQLError as e:
    con.rollback(); check("S1-실패 적재 기록이 남으면 세션 삭제가 막힘 (FK-13)", "fk_feature_archive_monitor_session" in e.args[1])
ok("S1-실패 요청을 FAILED + 사유로 둠", "UPDATE deletion_request SET request_status='FAILED', failure_reason='feature_archive 남음' WHERE user_account_id=%s", (B,))
check("S1-실패 되돌린 뒤 B의 계정·세션·요청 행이 그대로",
      one("SELECT COUNT(*) FROM monitor_session WHERE user_account_id=%s", (B,)) == 1 and one("SELECT COUNT(*) FROM deletion_request WHERE user_account_id=%s", (B,)) == 1)
# 재시도는 같은 요청으로 이어서 한다 (6-0 #4). 3-6(요청 행 삭제)을 건너뛰면 FK-18이 계정 삭제를 막는다
ok("S1-재시도 세션 폴더 삭제 후 deleted_at 기록", "UPDATE feature_archive SET deleted_at='2026-10-08 00:10:00' WHERE monitor_session_id=%s", (SB,))
try:
    con.begin()
    cur.execute("DELETE FROM feature_archive WHERE monitor_session_id=%s", (SB,))
    cur.execute("DELETE FROM monitor_session WHERE user_account_id=%s", (B,))
    cur.execute("DELETE FROM baseline_posture WHERE user_account_id=%s", (B,))
    cur.execute("DELETE FROM user_account WHERE user_account_id=%s", (B,))
    con.commit(); check("S1-재시도 요청 행을 남긴 채 계정 삭제하면 막힘 (FK-18)", False, "succeeded")
except pymysql.err.MySQLError as e:
    con.rollback(); check("S1-재시도 요청 행을 남긴 채 계정 삭제하면 막힘 (FK-18)", "fk_deletion_request_user_account" in e.args[1], f"{e.args[0]} {e.args[1][:90]}")

# ===================================================================== 시나리오 2: 세션만 삭제, 통계 보존 (6-2)
ok("S2 준비: A2 가입 동의", ins_con, (A2, "TERMS", T0, "terms-2026-10"))
ok("S2 준비: A2 기준 자세 (예전)", ins_base, (A2, U(), T0))
ok("S2 준비: A2 기준 자세 (현재)", ins_base, (A2, U(), "2026-10-02 02:00:00")); BA2_CUR = cur.lastrowid
ok("S2 준비: A2 세션", ins_ses, (U(), "2026-10-02 02:10:00", A2)); SA2 = cur.lastrowid
ok("S2 준비: A2 통계", "INSERT INTO daily_stat VALUES (%s,'2026-10-02',100.0,50.0,1,0,0,NULL,NULL,'2026-10-03 00:10:00')", (A2,))
ok("S2 세션 삭제", "DELETE FROM monitor_session WHERE monitor_session_id=%s", (SA2,))
check("S2 일별 통계는 세션 삭제의 영향을 받지 않음", one("SELECT COUNT(*) FROM daily_stat WHERE user_account_id=%s", (A2,)) == 1)
ok("D-39 기록 삭제 — 세션을 지운 뒤 현재 기준만 남기고 예전 기준 자세 삭제",
   "DELETE b FROM baseline_posture b JOIN (SELECT user_account_id, MAX(baseline_posture_id) m FROM baseline_posture WHERE user_account_id=%s GROUP BY user_account_id) x "
   "USING (user_account_id) WHERE b.baseline_posture_id < x.m", (A2,))
check("D-39 기록만 삭제해도 동의 기록은 남음", one("SELECT COUNT(*) FROM user_consent WHERE user_account_id=%s", (A2,)) == 1)
check("D-39 현재 기준 1행만 남음", one("SELECT COUNT(*) FROM baseline_posture WHERE user_account_id=%s", (A2,)) == 1 and one(cur_base, (A2,)) == BA2_CUR)

# ===================================================================== 세션 없는 계정 삭제 — FK-04·17 CASCADE
ok("세션 없는 계정 삭제 → 기준 자세·통계·동의·비밀번호 연쇄", "DELETE FROM user_account WHERE user_account_id=%s", (A2,))
left = {t: one(f"SELECT COUNT(*) FROM {t} WHERE user_account_id=%s", (A2,)) for t in ("baseline_posture", "daily_stat", "user_consent", "local_credential")}
check("CASCADE 결과 0행", all(v == 0 for v in left.values()), str(left))

# ===================================================================== 로그인 세션 (Spring Session 표준 정의 — V2.6부터 API가 안 쓰지만 테이블은 남김)
ok("로그인 세션 저장", "INSERT INTO SPRING_SESSION VALUES (%s,%s,1,1,1800,2,'test-b@example.invalid')", ("p" * 36, "x" * 36))
ok("로그인 세션 속성 저장", "INSERT INTO SPRING_SESSION_ATTRIBUTES VALUES (%s,'SPRING_SECURITY_CONTEXT',X'00')", ("p" * 36,))
fails("같은 SESSION_ID 거부", "INSERT INTO SPRING_SESSION VALUES (%s,%s,1,1,1800,2,NULL)", ("q" * 36, "x" * 36), "SPRING_SESSION_IX1")
ok("만료 세션 삭제", "DELETE FROM SPRING_SESSION WHERE EXPIRY_TIME < 3")
check("로그인 세션 삭제 시 속성 연쇄 삭제", one("SELECT COUNT(*) FROM SPRING_SESSION_ATTRIBUTES") == 0)

# ===================================================================== V2.1·V2.2·V2.4·V2.8에서 없앤 테이블·컬럼이 남지 않음
gone_t = one("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN "
             "('feature_def','safety_range','baseline_feature','client_record','collapse_type')")
check("폐기·보류 테이블 없음 (feature_def·safety_range·baseline_feature·client_record·collapse_type)", gone_t == 0, f"{gone_t}개 남음")
GONE = [("user_account", "auth_epoch"), ("baseline_posture", "feature_version"), ("baseline_posture", "deactivated_at"),
        ("baseline_posture", "target_center_x"), ("monitor_session", "frame_width"), ("monitor_session", "frame_height"),   # V2.1
        ("threshold_policy", "policy_name"), ("threshold_policy", "created_by"), ("threshold_policy", "notify_max_per_hour"),
        ("baseline_posture", "calibration_uuid"), ("baseline_posture", "calibration_sec"), ("baseline_posture", "sample_count"),
        ("monitor_session", "calibration_uuid"), ("monitor_session", "end_reason"),
        ("collapse_event", "end_reason"), ("collapse_event", "collapse_type_code"),
        ("correction_alert", "correction_alert_id"), ("correction_alert", "attempt_seq"),
        ("correction_alert", "delivered"), ("correction_alert", "suppress_reason"),                                          # V2.2
        ("feature_archive", "row_count"),                                                                                       # V2.4
        ("user_account", "password_hash")]                                                                                      # V2.8 (local_credential로 옮김)
cur.execute("SELECT TABLE_NAME, COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()")
cols = set(cur.fetchall())
left_c = [f"{t}.{c}" for t, c in GONE if (t, c) in cols]
check("V2.1·V2.2·V2.4·V2.8 폐기 컬럼 없음 (auth_epoch, policy_name, end_reason, delivered, row_count, user_account.password_hash 등 22개)", not left_c, ", ".join(left_c))
check("V2.2·V2.3·V2.5~V2.8 추가 컬럼 있음 (기준 자세 ID 2개, 붕괴까지 걸린 시간 최소·최대, 등록 식별자, refresh 토큰 해시, "
      "소셜 사용자 ID, 재설정 토큰 사용 시각, 비밀번호 해시, 인증 코드 해시·시도 횟수·확인 시각·사용 시각)",
      {("baseline_posture", "baseline_posture_id"), ("monitor_session", "baseline_posture_id"),
       ("daily_stat", "min_until_collapse_sec"), ("daily_stat", "max_until_collapse_sec"),
       ("baseline_posture", "client_registration_uuid"), ("refresh_token", "token_hash"),
       ("social_identity", "provider_subject"), ("password_reset_token", "consumed_at"),
       ("local_credential", "password_hash"), ("email_verification_token", "code_hash"),
       ("email_verification_token", "attempt_count"), ("email_verification_token", "verified_at"),
       ("email_verification_token", "consumed_at")} <= cols)
check("V3.0 monitor_session.baseline_posture_id는 NULL 허용 (022에서 칼럼 삭제 예정)",
      one("SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() "
          "AND TABLE_NAME='monitor_session' AND COLUMN_NAME='baseline_posture_id'") == "YES")
check("V2.5 UK-14(사용자, 등록 시각) 인덱스 없음 — 재전송은 UK-16이 막는다",
      one("SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND INDEX_NAME='ux_baseline_posture_registered'") == 0)

# ===================================================================== 정리 — 테스트 행 삭제 (6-1 순서)
cur.execute("DELETE FROM feature_archive"); cur.execute("DELETE FROM monitor_session")
cur.execute("DELETE FROM baseline_posture"); cur.execute("DELETE FROM deletion_request"); cur.execute("DELETE FROM user_account")
cur.execute("DELETE FROM SPRING_SESSION"); cur.execute("DELETE FROM email_verification_token")   # 계정과 연결되지 않아 따로 지운다

for st, name, note in results:
    print(f"{st}  {name}{'  · ' + note if note else ''}")
failed = [r for r in results if r[0] != "PASS"]
print(f"\n{len(results) - len(failed)} / {len(results)} PASS")
sys.exit(1 if failed else 0)
