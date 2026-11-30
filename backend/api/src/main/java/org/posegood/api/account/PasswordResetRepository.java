package org.posegood.api.account;

import java.time.Instant;
import java.util.List;

import org.posegood.api.common.KstTime;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * {@code password_reset_token}(V2.7, V2.9에서 코드 칼럼 추가) 읽기·쓰기. 토큰 원문은 메일 링크에만 있고 DB에는 SHA-256만 둔다.
 *
 * <p>V2.9(계획 0101): 같은 행에 메일의 6자리 코드 해시({@code code_hash} = SHA-256(token_hash + ":" + 코드))와
 * 코드 확인 시도 횟수({@code attempt_count})를 둔다. 코드 원문은 저장하지 않는다. V2.8 API가 만든 행은 {@code code_hash}가
 * NULL이라 링크로만 쓴다.
 *
 * 시각은 다른 표처럼 KST {@code DATETIME(3)}다({@link KstTime}).
 */
@Repository
public class PasswordResetRepository {
	private final JdbcTemplate jdbc;

	public PasswordResetRepository(JdbcTemplate jdbc) {
		this.jdbc = jdbc;
	}

	/** 한 토큰. 아직 쓰지 않았으면 {@code consumedAt}이 null이다. */
	public record Stored(long id, long owner, Instant expiresAt, Instant consumedAt) {
	}

	/**
	 * 코드로 확인할 행: 그 계정에서 아직 쓰지 않았고 만료 전인 가장 최근 행. {@code codeHash}가 null이면 V2.8 API가 만든
	 * 링크 전용 행이다.
	 */
	public record Live(long id, long owner, String tokenHash, String codeHash) {
	}

	/** 코드 없이(링크만) 넣는다. 3단계에서 코드 발급으로 바꾸며 지운다. */
	public void insert(long owner, String hash, Instant issuedAt, Instant expiresAt) {
		insert(owner, hash, null, issuedAt, expiresAt);
	}

	/** 링크 토큰 해시와 코드 해시(없으면 null)를 한 행에 넣는다. */
	public void insert(long owner, String hash, String codeHash, Instant issuedAt, Instant expiresAt) {
		jdbc.update(
			"INSERT INTO password_reset_token(user_account_id,token_hash,code_hash,issued_at,expires_at)"
				+ " VALUES(?,?,?,?,?)",
			owner, hash, codeHash, KstTime.of(issuedAt), KstTime.of(expiresAt));
	}

	/** 그 사용자가 가장 최근에 받은 토큰의 발급 시각(재발송 간격 확인). 없으면 null. */
	public Instant lastIssued(long owner) {
		List<Instant> rows = jdbc.query(
			"SELECT issued_at FROM password_reset_token WHERE user_account_id=? ORDER BY issued_at DESC LIMIT 1",
			(row, number) -> KstTime.read(row, "issued_at"), owner);
		return rows.isEmpty() ? null : rows.get(0);
	}

	/** 해시로 찾는다(없으면 null). */
	public Stored find(String hash) {
		List<Stored> rows = jdbc.query(
			"SELECT password_reset_token_id,user_account_id,expires_at,consumed_at FROM password_reset_token"
				+ " WHERE token_hash=?",
			(row, number) -> new Stored(row.getLong("password_reset_token_id"), row.getLong("user_account_id"),
				KstTime.read(row, "expires_at"), KstTime.read(row, "consumed_at")),
			hash);
		return rows.isEmpty() ? null : rows.get(0);
	}

	/**
	 * 그 계정의 살아 있는 가장 최근 행(아직 쓰지 않았고 {@code at} 기준 만료 전). 없으면 null.
	 * 새 메일을 보내면 이전 행은 소비되므로 보통 하나뿐이다. 같은 발급 시각이면 나중에 넣은 행.
	 */
	public Live findLive(long owner, Instant at) {
		List<Live> rows = jdbc.query(
			"SELECT password_reset_token_id,user_account_id,token_hash,code_hash FROM password_reset_token"
				+ " WHERE user_account_id=? AND consumed_at IS NULL AND expires_at>?"
				+ " ORDER BY issued_at DESC,password_reset_token_id DESC LIMIT 1",
			(row, number) -> new Live(row.getLong("password_reset_token_id"), row.getLong("user_account_id"),
				row.getString("token_hash"), row.getString("code_hash")),
			owner, KstTime.of(at));
		return rows.isEmpty() ? null : rows.get(0);
	}

	/**
	 * 코드 확인 시도를 하나 센다(한 문장, 원자적). 아직 쓰지 않았고 만료 전이며 시도가 {@code limit}회 미만이면 1, 아니면 0.
	 * 코드를 비교하기 전에 세므로 맞든 틀리든 한 번으로 친다(가입 인증의 {@code EmailVerificationRepository.attempt}와 같음).
	 */
	public int attempt(long id, Instant at, int limit) {
		return jdbc.update(
			"UPDATE password_reset_token SET attempt_count=attempt_count+1 WHERE password_reset_token_id=?"
				+ " AND attempt_count<? AND consumed_at IS NULL AND expires_at>?",
			id, limit, KstTime.of(at));
	}

	/**
	 * 시도가 {@code limit}회에 닿은 행을 쓴 것으로 만든다(코드가 틀렸을 때 부른다). 같은 메일의 링크도 함께 무효가 된다.
	 * 다시 읽지 않고 한 문장으로 판단하므로 동시에 틀려도 정확하다. 닿았고 아직 쓰지 않았으면 1, 아니면 0.
	 */
	public int exhaust(long id, Instant at, int limit) {
		return jdbc.update(
			"UPDATE password_reset_token SET consumed_at=? WHERE password_reset_token_id=? AND attempt_count>=?"
				+ " AND consumed_at IS NULL",
			KstTime.of(at), id, limit);
	}

	/** 한 번만 소비한다. 아직 쓰지 않았고 만료 전이면 1, 아니면 0(동시 요청 중 하나만 1). */
	public int consume(long id, Instant at) {
		return jdbc.update(
			"UPDATE password_reset_token SET consumed_at=? WHERE password_reset_token_id=? AND consumed_at IS NULL"
				+ " AND expires_at>?",
			KstTime.of(at), id, KstTime.of(at));
	}

	/** 그 사용자의 남은 토큰을 모두 쓴 것으로 만든다(새 발급·비밀번호 변경·재설정 완료 뒤). */
	public void consumeAll(long owner, Instant at) {
		jdbc.update(
			"UPDATE password_reset_token SET consumed_at=? WHERE user_account_id=? AND consumed_at IS NULL",
			KstTime.of(at), owner);
	}

	/** 만료된 지 하루가 지난 행을 지운다. */
	public int purgeExpired(Instant before) {
		return jdbc.update("DELETE FROM password_reset_token WHERE expires_at < ?", KstTime.of(before));
	}
}
