package org.posegood.api.system;

import java.util.HashSet;
import java.util.List;
import java.util.Locale;

import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * 시작할 때 DB V3.2의 저장 계약을 확인한다.
 *
 * API는 테이블을 만들거나 고치지 않는다. 스키마와 시드는 DB 담당 절차로 적용한다
 * (V3.1 → V3.2는 마이그레이션 023, V3.0 → V3.1은 022, V2.9 → V3.0은 021, V2.8 → V2.9는 020, V2.7 → V2.8은 018·019.
 * V2.6 이하 DB는 마이그레이션 없이 `schema_V3_2.sql`로 다시 만든다).
 * 알림 소리 크기(`user_account.alert_sound_volume`, 023)를 읽고 쓰므로 V3.1 DB에서는 시작하지 않는다. 운영은 023 적용 →
 * 이 API 배포 순서를 지킨다. 그 전 API는 023 뒤에도 그대로 시작한다(칼럼에 기본값 60, 계획 0110).
 * 비밀번호는 V2.8부터 `local_credential`에서 읽고 쓰므로 V2.7 DB에서는 시작하지 않는다(계획 0096).
 * 비밀번호 재설정 6자리 코드는 V2.9 `password_reset_token.code_hash`·`attempt_count`(020)에 두므로 V2.8 DB에서도
 * 시작하지 않는다(계획 0101). 세션 행은 기준 자세 칸(`monitor_session.baseline_posture_id`)을 비워 두므로(NULL, 기준 좌표는
 * 측정 동안 메모리에만 — 계획 0107) 그 칸이 NOT NULL인 V2.9 DB에서도 시작하지 않는다. 운영은 021 적용 → 이 API 배포 순서를
 * 지켰다. 칼럼이 없어도(022 뒤) 된다.
 * 기준 자세 테이블(`baseline_posture`)은 쓰지 않아 확인하지 않는다(022에서 테이블·세션의 기준 칼럼을 지움).
 * `email_verification_token`(019)은 코드 방식 칼럼(`code_hash`·`attempt_count`·`verified_at`)까지 확인한다. 2026-11-23 전의
 * 링크 방식 019를 적용한 개발 DB는 그 표를 지우고 새 019를 다시 적용한다(운영에는 적용 전이었다).
 * `SPRING_SESSION`·`SPRING_SESSION_ATTRIBUTES`는 V2.6부터 쓰지 않아 확인하지 않는다(DB에는 남겨 둠).
 */
@Component
public class SchemaVerifier implements ApplicationRunner {
	static final List<String> TABLES = List.of(
		"threshold_policy",
		"user_account",
		"monitor_session",
		"excluded_interval",
		"feature_archive",
		"collapse_event",
		"correction_alert",
		"daily_stat",
		"deletion_request",
		"user_consent",
		"refresh_token",
		"social_identity",
		"password_reset_token",
		"local_credential",
		"email_verification_token");
	/** V2.0(CR-04)·V2.1에서 지운 테이블. 하나라도 있으면 DB를 다시 만들지 않은 것이다. */
	static final List<String> RETIRED = List.of(
		"capture_device",
		"model_version",
		"deployment",
		"error_log",
		"input_result",
		"cep_outbox",
		"confirmed_snapshot",
		"cep_cleanup",
		"feature_def",
		"safety_range",
		"baseline_feature",
		"client_record");
	/** V2.4에서 지운 컬럼. 남아 있으면 V2.3 이하 DB다(마이그레이션 없이 다시 만든다). */
	static final List<String> RETIRED_COLUMNS = List.of("feature_archive.row_count");
	/** 안내 문구: V2.7~V3.1 DB는 migration으로 올리고, 그보다 오래된 DB는 다시 만든다. */
	private static final String HOW = " (V3.1 DB: apply migration 023; V3.0 DB: apply migrations 022 and 023;"
		+ " V2.9 DB: apply migrations 021 to 023; V2.8 DB: apply migrations 020 to 023;"
		+ " V2.7 DB: apply migrations 018 to 023;"
		+ " V2.6 or older DB: rebuild it with schema_V3_2.sql, database/README.md)";

	private final JdbcTemplate jdbc;

	public SchemaVerifier(JdbcTemplate jdbc) {
		this.jdbc = jdbc;
	}

	/** 테이블과 필요한 컬럼을 확인한다. 기본 정책은 가입 때 값 조합으로 찾는다. */
	@Override
	public void run(ApplicationArguments arguments) {
		// Windows MySQL(lower_case_table_names=1)은 테이블 이름을 소문자로 보여 준다.
		var present = new HashSet<String>();
		for (var table : jdbc.queryForList(
			"SELECT table_name FROM information_schema.tables WHERE table_schema=DATABASE()",
			String.class)) {
			present.add(table.toLowerCase(Locale.ROOT));
		}
		var missing = TABLES.stream().filter(table -> !present.contains(table.toLowerCase(Locale.ROOT))).toList();
		if (!missing.isEmpty()) {
			throw new IllegalStateException("database schema V3.2 is not applied; missing " + missing + HOW);
		}
		var retired = RETIRED.stream().filter(table -> present.contains(table.toLowerCase(Locale.ROOT))).toList();
		if (!retired.isEmpty()) {
			throw new IllegalStateException(
				"database has tables removed in V2.0/V2.1 " + retired + "; rebuild it (database/README.md)");
		}
		for (var required : List.of(
			"user_account.sound_alert_enabled", "user_account.alert_sound_volume",
			"daily_stat.min_until_collapse_sec", "daily_stat.max_until_collapse_sec",
			"user_consent.document_version", "correction_alert.attempted_at",
			"refresh_token.token_hash", "refresh_token.rotated_at", "refresh_token.revoked_at",
			"social_identity.provider_subject", "password_reset_token.consumed_at",
			"local_credential.password_hash", "email_verification_token.code_hash",
			"email_verification_token.attempt_count", "email_verification_token.verified_at",
			"password_reset_token.code_hash", "password_reset_token.attempt_count")) {
			var parts = required.split("\\.");
			if (!hasColumn(parts[0], parts[1])) {
				throw new IllegalStateException("database schema V3.2 is not applied; missing " + required + HOW);
			}
		}
		// 세션 INSERT는 기준 자세 칸을 넣지 않는다. NOT NULL이면(V2.9 이하) 측정 시작이 SQL 오류로 실패한다.
		if (hasColumn("monitor_session", "baseline_posture_id")
			&& !nullable("monitor_session", "baseline_posture_id")) {
			throw new IllegalStateException(
				"database schema V3.2 is not applied; monitor_session.baseline_posture_id is NOT NULL" + HOW);
		}
		for (var removed : RETIRED_COLUMNS) {
			var parts = removed.split("\\.");
			if (hasColumn(parts[0], parts[1])) {
				throw new IllegalStateException(
					"database schema V3.2 is not applied; " + removed
						+ " was removed in V2.4; rebuild it with schema_V3_2.sql (database/README.md)");
			}
		}
	}

	private boolean nullable(String table, String column) {
		return "YES".equals(jdbc.queryForObject(
			"SELECT is_nullable FROM information_schema.columns WHERE table_schema=DATABASE()"
				+ " AND table_name=? AND column_name=?",
			String.class,
			table,
			column));
	}

	private boolean hasColumn(String table, String column) {
		Integer count = jdbc.queryForObject(
			"SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE()"
				+ " AND table_name=? AND column_name=?",
			Integer.class,
			table,
			column);
		return count != null && count > 0;
	}
}
