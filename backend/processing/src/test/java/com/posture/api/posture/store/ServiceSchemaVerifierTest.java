package com.posture.api.posture.store;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import org.junit.jupiter.api.Test;

/** (D-32, D-41, D-51, D-65, D-89) 확정 서비스 DB(V3.2, V3.0·V3.1은 경고) 준비 확인. */
class ServiceSchemaVerifierTest {

	/** V3.2 스키마 + 시드 + 권한이 갖춰진 상태를 흉내 낸다. 필드를 바꿔 문제 상황을 만든다. */
	static final class FakeProbe implements ServiceDbProbe {
		final List<String> tables = new ArrayList<>(ServiceSchemaVerifier.EXPECTED_TABLES);
		final Map<String, List<String>> columns = new HashMap<>();
		/** NULL을 허용하지 않는 칼럼. V3.0은 세션의 기준 칸이 NULL 허용이고(migration 021), V3.1에는 그 칸이 없다(022). */
		final Map<String, List<String>> notNull = new HashMap<>();
		Long defaultPolicyId = 1L;
		DefaultPolicy askedPolicy;
		List<String> privileges = new ArrayList<>(List.of("SELECT", "INSERT", "UPDATE", "DELETE"));
		RuntimeException failure;

		FakeProbe() {
			columns.putAll(ServiceSchemaVerifier.REQUIRED_COLUMNS);
			columns.put("user_account", List.of("user_account_id", "login_email", "threshold_policy_id",
				"sound_alert_enabled", "alert_sound_volume"));
			notNull.put("monitor_session", List.of("monitor_session_id", "client_session_uuid", "user_account_id",
				"threshold_policy_id", "alert_enabled", "started_at"));
			columns.put("daily_stat", List.of("user_account_id", "stat_date", "min_until_collapse_sec",
				"max_until_collapse_sec"));
			columns.put("feature_archive", List.of("feature_archive_id", "monitor_session_id", "file_uri"));
			columns.put("email_verification_token", List.of("email_verification_token_id", "token_hash", "code_hash",
				"attempt_count", "verified_at", "consumed_at"));
			columns.put("password_reset_token", List.of("password_reset_token_id", "user_account_id", "token_hash",
				"code_hash", "attempt_count", "issued_at", "expires_at", "consumed_at"));
		}

		@Override
		public List<String> tables(String schema) {
			if (failure != null) {
				throw failure;
			}
			return tables;
		}

		@Override
		public List<String> columns(String schema, String table) {
			return columns.getOrDefault(table, List.of());
		}

		@Override
		public List<String> notNullColumns(String schema, String table) {
			return notNull.getOrDefault(table, List.of());
		}

		@Override
		public Optional<Long> policyIdByValues(String schema, DefaultPolicy policy) {
			askedPolicy = policy;
			return Optional.ofNullable(defaultPolicyId);
		}

		@Override
		public List<String> privileges(String schema) {
			return privileges;
		}
	}

	final FakeProbe probe = new FakeProbe();

	/** 검사 결과의 목록 값(문자열 목록)을 꺼낸다. */
	@SuppressWarnings("unchecked")
	static List<String> list(Map<String, Object> result, String key) {
		return (List<String>)result.get(key);
	}

	ServiceSchemaVerifier verifier(boolean enabled, String schema) {
		return new ServiceSchemaVerifier(probe, enabled, schema, DefaultPolicy.defaults(),
			() -> Instant.parse("2026-10-16T00:00:00Z"));
	}

	/** V3.1 DB 모양: 계정에 알림 소리 크기 칼럼이 없다(023 적용 전). */
	void useV31Shape() {
		probe.columns.put("user_account", List.of("user_account_id", "login_email", "threshold_policy_id",
			"sound_alert_enabled"));
	}

	/** V3.0 DB 모양: 기준 자세 테이블이 있고 세션의 기준 칸이 NULL 허용이다(022·023 적용 전). */
	void useV30Shape() {
		useV31Shape();
		probe.tables.add("baseline_posture");
		probe.columns.put("baseline_posture", List.of("baseline_posture_id", "user_account_id",
			"client_registration_uuid", "registered_at"));
		probe.columns.put("monitor_session", List.of("monitor_session_id", "client_session_uuid", "user_account_id",
			"baseline_posture_id", "threshold_policy_id", "alert_enabled", "started_at", "ended_at", "good_sec"));
	}

	@Test
	void readyV32SchemaIsOk() {
		Map<String, Object> result = verifier(true, "posture_service").check();
		assertThat(result.get("ok")).isEqualTo(true);
		assertThat(result.get("specVersion")).isEqualTo("V3.2");
		assertThat(result.get("targetSpecVersion")).isEqualTo("V3.2");
		assertThat(result.get("tableCount")).isEqualTo(15);
		assertThat(result.get("defaultPolicyId")).isEqualTo(1L);
		assertThat(list(result, "problems")).isEmpty();
		assertThat(list(result, "warnings")).isEmpty();
	}

	/** 023 적용 전 V3.1 DB(12/08 이전 운영)에서도 처리 서비스는 그대로 동작한다 — 023을 알리는 경고만 낸다. */
	@Test
	void v31DatabaseIsOkWithA023Warning() {
		useV31Shape();
		Map<String, Object> result = verifier(true, "posture_service").check();
		assertThat(result.get("ok")).isEqualTo(true);
		assertThat(result.get("specVersion")).isEqualTo("V3.1");
		assertThat(result.get("targetSpecVersion")).isEqualTo("V3.2");
		assertThat(list(result, "problems")).isEmpty();
		assertThat(list(result, "warnings")).hasSize(1);
		assertThat(list(result, "warnings").get(0)).contains("migration 023").contains("alert_sound_volume")
			.doesNotContain("022");
	}

	/** 022 적용 전 V3.0 DB에서도 처리 서비스는 그대로 동작한다 — 022·023을 알리는 경고만 낸다. */
	@Test
	void v30DatabaseIsOkWithA022Warning() {
		useV30Shape();
		Map<String, Object> result = verifier(true, "posture_service").check();
		assertThat(result.get("ok")).isEqualTo(true);
		assertThat(result.get("specVersion")).isEqualTo("V3.0");
		assertThat(result.get("tableCount")).isEqualTo(16);
		assertThat(list(result, "problems")).isEmpty();
		assertThat(list(result, "warnings")).hasSize(1);
		assertThat(list(result, "warnings").get(0)).contains("migration 022·023");
	}

	/** 기본 정책은 이름이 아니라 값 4개로 찾고, 값은 DB 정밀도로 맞춘다(0.7 → 0.700, 3 → 3.0). */
	@Test
	void defaultPolicyIsLookedUpByFourValues() {
		verifier(true, "posture_service").check();
		assertThat(probe.askedPolicy.threshold()).isEqualByComparingTo(new BigDecimal("0.700"));
		assertThat(probe.askedPolicy.threshold().scale()).isEqualTo(3);
		assertThat(probe.askedPolicy.holdSeconds().toPlainString()).isEqualTo("3.0");
		assertThat(probe.askedPolicy.recoverSeconds().toPlainString()).isEqualTo("3.0");
		assertThat(probe.askedPolicy.realertSeconds()).isEqualTo(60);
	}

	/** 기본 정책 행이 없어도 문제가 아니다 — 입출구 서버가 첫 가입 때 만든다. */
	@Test
	void missingDefaultPolicyRowIsOnlyAWarning() {
		probe.defaultPolicyId = null;
		Map<String, Object> result = verifier(true, "posture_service").check();
		assertThat(result.get("ok")).isEqualTo(true);
		assertThat(list(result, "warnings")).hasSize(1);
		assertThat(list(result, "warnings").get(0)).contains("행 없음");
	}

	/** 10/16 서버에서 본 것의 반대: V2.1 DB(옛 컬럼 있음, V2.3 컬럼·테이블 없음)는 문제로 나온다. */
	@Test
	void v21DatabaseIsReported() {
		probe.tables.remove("user_consent");
		probe.columns.put("daily_stat", List.of("user_account_id", "stat_date"));
		probe.columns.put("collapse_event", List.of("monitor_session_id", "event_seq", "started_at", "confirmed_at",
			"ended_at", "end_reason", "recovered_at"));
		probe.columns.put("correction_alert", List.of("monitor_session_id", "event_seq", "attempt_seq",
			"attempted_at", "delivered", "suppress_reason"));
		probe.columns.put("threshold_policy", List.of("threshold_policy_id", "threshold", "hold_seconds",
			"recover_seconds", "realert_seconds", "created_at", "policy_name", "created_by", "notify_max_per_hour"));
		probe.defaultPolicyId = null;
		Map<String, Object> result = verifier(true, "posture_service").check();
		assertThat(result.get("ok")).isEqualTo(false);
		assertThat(result.get("specVersion")).isEqualTo("V2.1 이하");
		assertThat(list(result, "missingTables")).containsExactly("user_consent");
		assertThat(list(result, "removedColumnsPresent")).contains("collapse_event.end_reason",
			"correction_alert.attempt_seq", "threshold_policy.policy_name");
		assertThat(String.valueOf(result.get("problems"))).contains("V2.3 아님").contains("schema_V3_2.sql");
		// 옛 정책 테이블이면 값으로 찾지 않는다(경고도 없음)
		assertThat(result).doesNotContainKey("defaultPolicyId");
	}

	/** 2026-11-23 전의 링크 방식 019(code_hash 없음)를 적용한 개발 DB는 V2.8로 보지 않고 다시 적용하라고 알린다. */
	@Test
	void linkStyleMigration019IsNotV28() {
		probe.columns.put("email_verification_token", List.of("email_verification_token_id", "token_hash",
			"consumed_at"));
		Map<String, Object> result = verifier(true, "posture_service").check();
		assertThat(result.get("ok")).isEqualTo(false);
		assertThat(result.get("specVersion")).isEqualTo("V2.8(옛 링크 방식 019)");
		assertThat(String.valueOf(result.get("problems"))).contains("V3.0 이상 아님")
			.contains("email_verification_token을 지우고").contains("020·021·022·023을 적용");
	}

	/**
	 * 11/30 운영 DB는 V2.8(018·019 적용) — 020~023을 알려 준다. 칼럼 하나만 있어도 V2.8이다.
	 * {@code email_verification_token.code_hash}가 있어도 재설정 표의 칼럼으로 판을 본다.
	 */
	@Test
	void v28DatabaseNamesMigration020() {
		probe.columns.put("password_reset_token", List.of("password_reset_token_id", "user_account_id", "token_hash",
			"code_hash", "issued_at", "expires_at", "consumed_at"));
		Map<String, Object> half = verifier(true, "posture_service").check();
		assertThat(half.get("specVersion")).isEqualTo("V2.8");
		probe.columns.put("password_reset_token", List.of("password_reset_token_id", "user_account_id", "token_hash",
			"issued_at", "expires_at", "consumed_at"));
		Map<String, Object> v28 = verifier(true, "posture_service").check();
		assertThat(v28.get("ok")).isEqualTo(false);
		assertThat(v28.get("specVersion")).isEqualTo("V2.8");
		assertThat(String.valueOf(v28.get("problems"))).contains("V3.0 이상 아님").contains("migration 020·021·022·023을 적용")
			.doesNotContain("018");
		assertThat(list(v28, "missingTables")).isEmpty();
	}

	/** 10/28 서버에서 본 것: 처리 서비스가 V2.3 기준이면 V2.6 DB의 기준 자세(등록 식별자 NOT NULL)를 못 넣는다 → 판을 알려 준다. */
	@Test
	void olderMinorVersionsNameTheMigrationsToApply() {
		// V2.7 DB(11/17~11/24 운영) — 018~023을 알려 준다(018만 적용해 표 하나만 있어도 V2.7)
		useV30Shape();
		probe.tables.remove("email_verification_token");
		Map<String, Object> half = verifier(true, "posture_service").check();
		assertThat(half.get("specVersion")).isEqualTo("V2.7");
		probe.tables.remove("local_credential");
		Map<String, Object> v27 = verifier(true, "posture_service").check();
		assertThat(v27.get("ok")).isEqualTo(false);
		assertThat(v27.get("specVersion")).isEqualTo("V2.7");
		assertThat(String.valueOf(v27.get("problems"))).contains("V3.0 이상 아님")
			.contains("migration 018·019·020·021·022·023을").doesNotContain("V2.6 테이블 없음");
		assertThat(list(v27, "missingTables")).containsExactly("local_credential", "email_verification_token");

		// V2.6 이하는 migration(017)을 지워 다시 만든다(표 하나만 있어도 V2.6)
		probe.tables.remove("password_reset_token");
		Map<String, Object> v26half = verifier(true, "posture_service").check();
		assertThat(v26half.get("specVersion")).isEqualTo("V2.6");
		probe.tables.remove("social_identity");
		Map<String, Object> v26 = verifier(true, "posture_service").check();
		assertThat(v26.get("ok")).isEqualTo(false);
		assertThat(v26.get("specVersion")).isEqualTo("V2.6");
		assertThat(String.valueOf(v26.get("problems"))).contains("V3.0 이상 아님").contains("schema_V3_2.sql로 다시 만듦")
			.doesNotContain("V2.6 테이블 없음");

		probe.tables.remove("refresh_token");
		Map<String, Object> v25 = verifier(true, "posture_service").check();
		assertThat(v25.get("ok")).isEqualTo(false);
		assertThat(v25.get("specVersion")).isEqualTo("V2.5");
		assertThat(String.valueOf(v25.get("problems"))).contains("V3.0 이상 아님").contains("schema_V3_2.sql로 다시 만듦")
			.doesNotContain("V2.6 테이블 없음");

		probe.columns.put("baseline_posture", List.of("baseline_posture_id", "user_account_id", "registered_at"));
		Map<String, Object> v24 = verifier(true, "posture_service").check();
		assertThat(v24.get("specVersion")).isEqualTo("V2.4");
		assertThat(String.valueOf(v24.get("problems"))).contains("schema_V3_2.sql로 다시 만듦");

		probe.columns.put("feature_archive",
			List.of("feature_archive_id", "monitor_session_id", "file_uri", "row_count"));
		Map<String, Object> v23 = verifier(true, "posture_service").check();
		assertThat(v23.get("specVersion")).isEqualTo("V2.3");
		assertThat(String.valueOf(v23.get("problems"))).contains("schema_V3_2.sql로 다시 만듦");
	}

	/** (계획 0107) 세션의 기준 칸이 NOT NULL이면 V2.9 — 021·022·023을 적용하라고 알린다. */
	@Test
	void v29DatabaseNamesMigration021() {
		useV30Shape();
		probe.notNull.put("monitor_session", List.of("monitor_session_id", "client_session_uuid", "user_account_id",
			"baseline_posture_id", "threshold_policy_id", "alert_enabled", "started_at"));
		Map<String, Object> result = verifier(true, "posture_service").check();
		assertThat(result.get("ok")).isEqualTo(false);
		assertThat(result.get("specVersion")).isEqualTo("V2.9");
		assertThat(String.valueOf(result.get("problems"))).contains("V3.0 이상 아님").contains("migration 021·022·023을 적용")
			.doesNotContain("020");
	}

	/** V3.1 이후는 기준 자세 테이블이 없어도 V2.5 표시(등록 식별자 칼럼)로 판을 낮추지 않는다. */
	@Test
	void missingBaselineTableDoesNotLowerTheVersion() {
		Map<String, Object> result = verifier(true, "posture_service").check();
		assertThat(list(result, "missingTables")).isEmpty();
		assertThat(list(result, "missingColumns")).isEmpty();
		assertThat(result.get("specVersion")).isEqualTo("V3.2");
	}

	@Test
	void tableNamesAreCaseInsensitive() {
		probe.tables.remove("refresh_token");
		probe.tables.remove("user_consent");
		probe.tables.add("REFRESH_TOKEN");
		probe.tables.add("User_Consent");
		Map<String, Object> result = verifier(true, "posture_service").check();
		assertThat(result.get("ok")).isEqualTo(true);
		assertThat(result.get("specVersion")).isEqualTo("V3.2");
	}

	/** V2.6부터 로그인은 토큰이라 SPRING_SESSION 테이블은 없어도 된다(DB에는 남겨 둠). */
	@Test
	void springSessionTablesAreNotRequired() {
		probe.tables.add("SPRING_SESSION");
		assertThat(verifier(true, "posture_service").check().get("ok")).isEqualTo(true);
		probe.tables.remove("SPRING_SESSION");
		assertThat(verifier(true, "posture_service").check().get("ok")).isEqualTo(true);
	}

	@Test
	void olderVersionTablesAreReported() {
		probe.tables.add("client_record");
		probe.tables.add("baseline_feature");
		Map<String, Object> result = verifier(true, "posture_service").check();
		assertThat(result.get("ok")).isEqualTo(false);
		assertThat(list(result, "removedTablesPresent")).containsExactly("baseline_feature", "client_record");
	}

	@Test
	void missingSchemaAndPrivilegesAreReported() {
		probe.privileges = new ArrayList<>(List.of("SELECT"));
		Map<String, Object> result = verifier(true, "posture_service").check();
		assertThat(result.get("ok")).isEqualTo(false);
		assertThat(list(result, "missingPrivileges")).containsExactly("INSERT", "UPDATE", "DELETE");

		probe.tables.clear();
		Map<String, Object> empty = verifier(true, "posture_service").check();
		assertThat(String.valueOf(empty.get("problems"))).contains("없거나 테이블이 없음");
	}

	@Test
	void allPrivilegesGrantCounts() {
		probe.privileges = new ArrayList<>(List.of("ALL PRIVILEGES"));
		assertThat(verifier(true, "posture_service").check().get("ok")).isEqualTo(true);
	}

	@Test
	void failuresAndBadNamesDoNotThrow() {
		probe.failure = new IllegalStateException("Communications link failure");
		Map<String, Object> result = verifier(true, "posture_service").check();
		assertThat(result.get("ok")).isEqualTo(false);
		assertThat(String.valueOf(result.get("problems"))).contains("Communications link failure");

		assertThat(String.valueOf(verifier(true, "x`; DROP").check().get("problems"))).contains("올바르지 않음");
		assertThat(verifier(false, "posture_service").check().get("ok")).isEqualTo(false);
	}
}
