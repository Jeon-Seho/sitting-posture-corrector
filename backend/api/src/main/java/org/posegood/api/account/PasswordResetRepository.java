package org.posegood.api.account;

import java.time.Instant;
import java.util.List;

import org.posegood.api.common.KstTime;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * {@code password_reset_token}(V2.7, V2.9에서 코드 칼럼 추가) 읽기·쓰기.
 *
 * <p>V2.9(계획 0101): 한 행 = 메일 한 통 = 6자리 코드 하나. 코드 해시({@code code_hash} = SHA-256(token_hash + ":" + 코드))와
 * 틀린 횟수({@code attempt_count})를 둔다. 코드 원문은 저장하지 않는다. {@code token_hash}는 행마다 다른 무작위 값의 SHA-256으로
 * 코드 해시의 키다 — 2026-11-30 메일 링크를 없앤 뒤로 원문은 어디에도 보내지 않는다. V2.8 API가 만든 행은 {@code code_hash}가
 * NULL이라 쓸 수 없다.
 *
 * 시각은 다른 표처럼 KST {@code DATETIME(3)}다({@link KstTime}).
 */
@Repository
public class PasswordResetRepository {
	private final JdbcTemplate jdbc;

	public PasswordResetRepository(JdbcTemplate jdbc) {
		this.jdbc = jdbc;
	}

	/**
	 * 코드로 확인할 행: 그 계정에서 아직 쓰지 않았고 만료 전인 가장 최근 행. {@code codeHash}가 null이면 V2.8 API가 만든
	 * 옛 링크 행이다.
	 */
	public record Live(long id, long owner, String tokenHash, String codeHash) {
	}

	/** 행 키 해시와 코드 해시를 한 행에 넣는다. */
	public void insert(long owner, String hash, String codeHash, Instant issuedAt, Instant expiresAt) {
		jdbc.update(
			"INSERT INTO password_reset_token(user_account_id,token_hash,code_hash,issued_at,expires_at)"
				+ " VALUES(?,?,?,?,?)",
			owner, hash, codeHash, KstTime.of(issuedAt), KstTime.of(expiresAt));
	}

	/** 그 사용자가 가장 최근에 받은 메일의 발급 시각(재발송 간격 확인). 없으면 null. */
	public Instant lastIssued(long owner) {
		List<Instant> rows = jdbc.query(
			"SELECT issued_at FROM password_reset_token WHERE user_account_id=? ORDER BY issued_at DESC LIMIT 1",
			(row, number) -> KstTime.read(row, "issued_at"), owner);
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
	 * 틀린 코드를 하나 센다(한 문장, 원자적). 아직 쓰지 않았고 만료 전이며 틀린 횟수가 {@code limit} 미만인 행만 올린다.
	 * 이번이 {@code limit}번째면 같은 문장에서 {@code consumed_at}을 채워 그 메일을 무효로 한다. 올렸으면 1, 아니면 0.
	 * 맞은 확인에서는 부르지 않으므로 세지 않는다(계획 0101, 2026-11-30).
	 *
	 * <p>MySQL은 단일 표 UPDATE의 SET을 왼쪽부터 계산하고 앞에서 바꾼 값을 뒤에서 본다. 그래서 {@code consumed_at}을 먼저 써야
	 * {@code attempt_count+1}이 올리기 전 값 기준이다(순서를 바꾸면 한 번 덜 센다). 동시에 틀려도 {@code attempt_count<limit}
	 * 조건이 행 잠금 뒤 다시 평가되어 {@code limit}을 넘지 않는다.
	 */
	public int miss(long id, Instant at, int limit) {
		return jdbc.update(
			"UPDATE password_reset_token"
				+ " SET consumed_at=IF(attempt_count+1>=?,?,consumed_at),attempt_count=attempt_count+1"
				+ " WHERE password_reset_token_id=? AND attempt_count<? AND consumed_at IS NULL AND expires_at>?",
			limit, KstTime.of(at), id, limit, KstTime.of(at));
	}

	/** 한 번만 소비한다. 아직 쓰지 않았고 만료 전이면 1, 아니면 0(동시 요청 중 하나만 1). */
	public int consume(long id, Instant at) {
		return jdbc.update(
			"UPDATE password_reset_token SET consumed_at=? WHERE password_reset_token_id=? AND consumed_at IS NULL"
				+ " AND expires_at>?",
			KstTime.of(at), id, KstTime.of(at));
	}

	/** 그 사용자의 남은 코드를 모두 쓴 것으로 만든다(새 발급·비밀번호 변경·재설정 완료 뒤). */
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
