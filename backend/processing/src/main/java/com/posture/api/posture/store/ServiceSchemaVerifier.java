package com.posture.api.posture.store;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.Supplier;
import java.util.regex.Pattern;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/**
 * (D-32, D-41, D-51, D-65, D-89) 판정 결과를 옮겨 쓸 확정 서비스 DB(DB 명세서 V3.2, {@code posture_service})가 준비됐는지
 * 확인한다. 입출구 서버(팀 {@code backend/api})는 비밀번호를 {@code local_credential}에서 읽고(V2.8, 계획 0096) 재설정 코드를
 * {@code password_reset_token.code_hash}·{@code attempt_count}에 두며(V2.9, 계획 0101) 세션 행의 기준 칸을 비워 두므로(V3.0,
 * 계획 0107) V3.0 이상이 아니면 시작하지 않는다. 시험 행(시험용 API)은 기준 자세 행·세션의 기준 칸을 쓰지 않는다.
 * V3.1(migration 022)은 기준 자세 테이블과 세션의 기준 칸을 지웠고, V3.2(023, 계획 0110)는 계정에 알림 소리 크기 칼럼을 더했다.
 * 처리 서비스는 셋 다 쓰지 않아 V3.0·V3.1·V3.2 모두에서 동작한다.
 * 여기서는 몇 판인지 알려 주고, V3.0 이상이 아니면 문제로, V3.0·V3.1이면 아직 적용하지 않은 migration을 알리는 경고로 본다.
 *
 * <ul>
 *   <li>처리 서비스가 쓰거나 확인하는 테이블이 있는지, 지운 테이블(V1.1·V2.0)이 남아 있지 않은지.
 *       {@code SPRING_SESSION}·{@code SPRING_SESSION_ATTRIBUTES}는 V2.6부터 쓰지 않아(토큰 로그인) 보지 않는다.</li>
 *   <li>판정 결과 저장(D-30)·시험 행이 쓸 컬럼이 있는지, V2.2에서 지운 컬럼이 남아 있지 않은지(남아 있으면 V2.1 DB).</li>
 *   <li>판 표시: V2.3 {@code daily_stat.min_until_collapse_sec}·{@code user_consent}(011·012),
 *       V2.4 {@code feature_archive.row_count}
 *       삭제(013·014), V2.5 {@code baseline_posture.client_registration_uuid}(015 — V3.1에서 테이블을 지워 없으면 V2.5 이후로 봄),
 *       V2.6 {@code refresh_token}(016),
 *       V2.7 {@code social_identity}·{@code password_reset_token}(017),
 *       V2.8 {@code local_credential}·{@code email_verification_token}(018·019),
 *       V2.9 {@code password_reset_token.code_hash}·{@code attempt_count}(020),
 *       V3.0 {@code monitor_session.baseline_posture_id} NULL 허용 또는 없음(021),
 *       V3.1 {@code baseline_posture} 테이블과 {@code monitor_session.baseline_posture_id} 모두 없음(022),
 *       V3.2 {@code user_account.alert_sound_volume}(023).</li>
 *   <li>기본 판정 정책: V2.3은 이름이 없고 값 4개(threshold·hold·recover·realert, UK-03)로 찾는다. 입출구 서버가 가입 때 없으면 만들므로
 *       행이 없는 것은 문제가 아니라 경고로만 알린다.</li>
 *   <li>지금 계정에 SELECT·INSERT·UPDATE·DELETE 권한이 있는지.</li>
 * </ul>
 *
 * <p>검사만 하고 아무것도 만들거나 고치지 않는다(스키마는 DB 담당의 {@code schema_V3_2.sql}·migration으로 만든다).
 * 결과가 나빠도 api-server는 그대로 뜬다. 앱 기동 직후 한 번 로그로 남기고, {@code GET /store/service-db}로 다시 확인한다.
 * 테이블 이름은 대소문자를 구분하지 않는다(Windows MySQL은 {@code lower_case_table_names=1}).
 */
@Component
public class ServiceSchemaVerifier {

	private static final Logger log = LoggerFactory.getLogger(ServiceSchemaVerifier.class);
	private static final Pattern SCHEMA_NAME = Pattern.compile("[A-Za-z0-9_]{1,64}");

	/** 목표 판(V3.2, migration 023). 처리 서비스는 V3.0·V3.1에서도 그대로 동작한다(경고만). */
	static final String SPEC_VERSION = "V3.2";
	/** 동작하는 가장 낮은 판(V3.0, migration 021). */
	static final String MIN_SPEC_VERSION = "V3.0";

	static final List<String> EXPECTED_TABLES = List.of(
		"threshold_policy", "user_account", "monitor_session", "excluded_interval",
		"feature_archive", "collapse_event", "correction_alert", "daily_stat", "deletion_request",
		"user_consent", "refresh_token", "social_identity", "password_reset_token", "local_credential",
		"email_verification_token");

	/** V1.1·V2.0에 있었고 V2.1에서 지운 테이블. 하나라도 있으면 예전 버전 DB. */
	static final List<String> REMOVED_TABLES = List.of(
		"feature_def", "safety_range", "baseline_feature", "client_record", "capture_device", "model_version",
		"input_result", "cep_outbox", "confirmed_snapshot", "cep_cleanup", "deployment", "error_log");

	/** 판정 결과 저장(D-30)과 시험 행(시험용 API)이 쓸 컬럼. */
	static final Map<String, List<String>> REQUIRED_COLUMNS = Map.of(
		"monitor_session", List.of("monitor_session_id", "client_session_uuid", "user_account_id",
			"threshold_policy_id", "alert_enabled", "started_at", "ended_at", "good_sec"),
		"collapse_event", List.of("monitor_session_id", "event_seq", "started_at", "confirmed_at", "ended_at",
			"recovered_at"),
		"correction_alert", List.of("monitor_session_id", "event_seq", "attempted_at"),
		"excluded_interval", List.of("monitor_session_id", "started_at", "ended_at", "exclusion_reason"),
		"threshold_policy", List.of("threshold_policy_id", "threshold", "hold_seconds", "recover_seconds",
			"realert_seconds", "created_at"),
		"user_account", List.of("user_account_id", "login_email", "threshold_policy_id", "sound_alert_enabled"));

	/** V2.3 표시 컬럼(migration 011). 없으면 V2.2 이하. */
	static final String V23_COLUMN = "daily_stat.min_until_collapse_sec";
	/**
	 * V2.5 표시 테이블과 컬럼(migration 015). 테이블이 있는데 컬럼이 없으면 V2.4 이하. V3.1(022)에서 테이블을 지웠으므로
	 * 테이블이 없으면 이 표시로는 판을 낮추지 않는다(V2.6 이후 표시가 판을 정한다).
	 */
	static final String V25_TABLE = "baseline_posture";
	static final String V25_COLUMN = "client_registration_uuid";
	/** V2.6 표시 테이블(migration 016). */
	static final String V26_TABLE = "refresh_token";
	/** V2.7 표시 테이블(migration 017, D-89). 둘 다 있어야 V2.7. */
	static final List<String> V27_TABLES = List.of("social_identity", "password_reset_token");
	/** V2.8 표시 테이블(migration 018·019, 계획 0096). 둘 다 있어야 V2.8. */
	static final List<String> V28_TABLES = List.of("local_credential", "email_verification_token");
	/** V2.8 019의 코드 방식 칼럼(2026-11-23, {@code email_verification_token}). 없으면 그 전의 링크 방식 019를 적용한 개발 DB다. */
	static final String V28_COLUMN = "code_hash";
	/** V2.9 표시 테이블과 칼럼(migration 020, 계획 0101). 칼럼 이름 {@code code_hash}가 V2.8 표시와 같아 표를 따로 둔다. */
	static final String V29_TABLE = "password_reset_token";
	static final List<String> V29_COLUMNS = List.of("code_hash", "attempt_count");
	/**
	 * V3.0 표시(migration 021, 계획 0107): 세션의 기준 칸이 NULL 허용이다(없어도 된다). V3.1 표시(022): 이 칸과
	 * {@link #V25_TABLE} 테이블이 모두 없다. 처리 서비스는 이 칸을 읽지 않고, 시험 행도 넣지 않는다.
	 */
	static final String V30_TABLE = "monitor_session";
	static final String V30_COLUMN = "baseline_posture_id";
	/** V3.2 표시 칼럼(migration 023, 계획 0110). 입출구 서버만 쓰고 처리 서비스는 읽지 않는다. */
	static final String V32_TABLE = "user_account";
	static final String V32_COLUMN = "alert_sound_volume";

	/** V2.2에서 지운 컬럼(있으면 V2.1 이하로 만든 DB) + V2.1에서 지운 컬럼. */
	static final Map<String, List<String>> REMOVED_COLUMNS = Map.of(
		"monitor_session", List.of("calibration_uuid", "end_reason", "frame_width", "frame_height",
			"capture_device_id", "model_version_code"),
		"collapse_event", List.of("end_reason"),
		"correction_alert", List.of("correction_alert_id", "attempt_seq", "delivered", "suppress_reason"),
		"threshold_policy", List.of("policy_name", "created_by", "notify_max_per_hour"),
		"user_account", List.of("auth_epoch"));

	static final List<String> REQUIRED_PRIVILEGES = List.of("SELECT", "INSERT", "UPDATE", "DELETE");

	private final ServiceDbProbe probe;
	private final boolean enabled;
	private final String schema;
	private final DefaultPolicy defaultPolicy;
	private final Supplier<Instant> clock;

	@Autowired
	public ServiceSchemaVerifier(
		ServiceDbProbe probe,
		@Value("${service-db.enabled:true}")
		boolean enabled,
		@Value("${service-db.schema:posture_service}")
		String schema,
		DefaultPolicy defaultPolicy) {
		this(probe, enabled, schema, defaultPolicy, Instant::now);
	}

	ServiceSchemaVerifier(ServiceDbProbe probe, boolean enabled, String schema, DefaultPolicy defaultPolicy,
		Supplier<Instant> clock) {
		this.probe = probe;
		this.enabled = enabled;
		this.schema = schema;
		this.defaultPolicy = defaultPolicy;
		this.clock = clock;
	}

	@EventListener(ApplicationReadyEvent.class)
	public void checkOnStartup() {
		if (!enabled) {
			log.info("서비스 DB 확인: 사용 안 함 (SERVICE_DB_ENABLED=false)");
			return;
		}
		Map<String, Object> result = check();
		if (Boolean.TRUE.equals(result.get("ok"))) {
			log.info("서비스 DB 확인: 준비됨 (schema={}, {}, 기본 정책 {} = id {}, 경고 {})", schema, result.get("specVersion"),
				defaultPolicy, result.get("defaultPolicyId"), result.get("warnings"));
		} else {
			log.warn("서비스 DB 확인: 준비 안 됨 (schema={}) — {} (판정 경로는 영향 없음, GET /store/service-db)",
				schema, result.get("problems"));
		}
	}

	/** 지금 상태를 검사한다. 예외를 밖으로 던지지 않는다. */
	public Map<String, Object> check() {
		Map<String, Object> result = new LinkedHashMap<>();
		result.put("enabled", enabled);
		result.put("schema", schema);
		result.put("checkedAt", clock.get().toString());
		result.put("targetSpecVersion", SPEC_VERSION);
		List<String> problems = new ArrayList<>();
		List<String> warnings = new ArrayList<>();
		if (!enabled) {
			result.put("ok", false);
			result.put("problems", List.of("사용 안 함 (SERVICE_DB_ENABLED=false)"));
			return result;
		}
		if (schema == null || !SCHEMA_NAME.matcher(schema).matches()) {
			result.put("ok", false);
			result.put("problems", List.of("스키마 이름이 올바르지 않음: " + schema));
			return result;
		}
		try {
			Set<String> tables = lower(probe.tables(schema));
			result.put("tableCount", tables.size());
			if (tables.isEmpty()) {
				problems.add("스키마 " + schema + "가 없거나 테이블이 없음 (또는 권한 없음)");
			}
			List<String> missing = new ArrayList<>();
			for (String t : EXPECTED_TABLES) {
				if (!tables.contains(t.toLowerCase(Locale.ROOT))) {
					missing.add(t);
				}
			}
			List<String> removed = new ArrayList<>();
			for (String t : REMOVED_TABLES) {
				if (tables.contains(t.toLowerCase(Locale.ROOT))) {
					removed.add(t);
				}
			}
			result.put("missingTables", missing);
			result.put("removedTablesPresent", removed);
			// 판 표시 테이블(V2.6·V2.7·V2.8)만 없으면 아래 판 안내(migration)로 알린다
			List<String> missingCore = new ArrayList<>(missing);
			missingCore.remove(V26_TABLE);
			missingCore.removeAll(V27_TABLES);
			missingCore.removeAll(V28_TABLES);
			if (!tables.isEmpty() && !missingCore.isEmpty()) {
				problems.add("V2.6 테이블 없음: " + missingCore);
			}
			if (!removed.isEmpty()) {
				problems.add("V2.1에서 지운 테이블이 남아 있음(예전 버전 DB): " + removed);
			}

			List<String> missingCols = new ArrayList<>();
			List<String> removedCols = new ArrayList<>();
			Map<String, List<String>> required = new LinkedHashMap<>(REQUIRED_COLUMNS);
			required.put("daily_stat", List.of("min_until_collapse_sec"));
			for (String table : new TreeSet<>(required.keySet())) {
				if (!tables.contains(table)) {
					continue;
				}
				Set<String> cols = lower(probe.columns(schema, table));
				for (String c : required.get(table)) {
					if (!cols.contains(c)) {
						missingCols.add(table + "." + c);
					}
				}
				for (String c : REMOVED_COLUMNS.getOrDefault(table, List.of())) {
					if (cols.contains(c)) {
						removedCols.add(table + "." + c);
					}
				}
			}
			result.put("missingColumns", List.copyOf(missingCols));
			result.put("removedColumnsPresent", removedCols);
			boolean v23 = tables.contains("user_consent") && !missingCols.contains(V23_COLUMN)
				&& tables.contains("daily_stat");
			// V2.4: migration 013이 feature_archive.row_count를 지웠다(남아 있으면 V2.3)
			boolean v24 = v23 && tables.contains("feature_archive")
				&& !lower(probe.columns(schema, "feature_archive")).contains("row_count");
			boolean v25 = v24 && (!tables.contains(V25_TABLE)
				|| lower(probe.columns(schema, V25_TABLE)).contains(V25_COLUMN));
			boolean v26 = v25 && tables.contains(V26_TABLE);
			boolean v27 = v26 && tables.containsAll(V27_TABLES);
			boolean v28tables = v27 && tables.containsAll(V28_TABLES);
			boolean linkStyle019 = v28tables
				&& !lower(probe.columns(schema, "email_verification_token")).contains(V28_COLUMN);
			boolean v28 = v28tables && !linkStyle019;
			boolean v29 = v28 && lower(probe.columns(schema, V29_TABLE)).containsAll(V29_COLUMNS);
			boolean v30 = v29 && !lower(probe.notNullColumns(schema, V30_TABLE)).contains(V30_COLUMN);
			boolean v31 = v30 && !tables.contains(V25_TABLE)
				&& !lower(probe.columns(schema, V30_TABLE)).contains(V30_COLUMN);
			boolean v32 = v31 && lower(probe.columns(schema, V32_TABLE)).contains(V32_COLUMN);
			String version = v32 ? SPEC_VERSION : v31 ? "V3.1" : v30 ? MIN_SPEC_VERSION : v29 ? "V2.9" : v28 ? "V2.8"
				: linkStyle019 ? "V2.8(옛 링크 방식 019)" : v27 ? "V2.7"
				: v26 ? "V2.6" : v25 ? "V2.5" : v24 ? "V2.4" : v23 ? "V2.3"
				: (removedCols.isEmpty() ? "V2.2 이하" : "V2.1 이하");
			result.put("specVersion", version);
			if (missingCols.remove(V23_COLUMN)) {
				problems
					.add("V2.3 아님: " + V23_COLUMN + " 없음 (V2.5 이전 DB — schema_V3_2.sql로 다시 만듦, database/README.md 1장)");
			}
			if (v23 && !v30) {
				// migration은 V2.7부터만 남겼다(011~017 삭제)
				String how = v29 ? "migration 021·022·023을 적용"
					: v28 ? "migration 020·021·022·023을 적용"
					: linkStyle019
						? "email_verification_token을 지우고(DROP TABLE) 새 migration 019를 다시 적용한 뒤 020·021·022·023을 적용"
					: v27 ? "migration 018·019·020·021·022·023을 적용"
					: "migration으로 올릴 수 없음 — 필요한 데이터를 백업하고 schema_V3_2.sql로 다시 만듦";
				problems.add(MIN_SPEC_VERSION + " 이상 아님(지금 " + version + "): " + how + " (database/README.md 1장)");
			} else if (v30 && !v31) {
				warnings.add(MIN_SPEC_VERSION + " — 이 서비스는 그대로 동작한다."
					+ " 기준 자세 테이블·세션의 기준 칸을 지우고 알림 소리 크기 칼럼을 더하려면 migration 022·023을 적용"
					+ " (database/README.md 1장)");
			} else if (v31 && !v32) {
				warnings.add("V3.1 — 이 서비스는 그대로 동작한다."
					+ " 알림 소리 크기 칼럼(" + V32_TABLE + "." + V32_COLUMN + ")을 더하려면 migration 023을 적용"
					+ " (database/README.md 1장)");
			}
			if (!missingCols.isEmpty()) {
				problems.add("판정 결과 저장에 쓸 컬럼 없음: " + missingCols);
			}
			if (!removedCols.isEmpty()) {
				problems.add("V2.2에서 지운 컬럼이 남아 있음(예전 버전 DB — schema_V3_2.sql로 다시 만듦): " + removedCols);
			}

			if (tables.contains("threshold_policy")
				&& removedCols.stream().noneMatch(c -> c.startsWith("threshold_policy."))
				&& missingCols.stream().noneMatch(c -> c.startsWith("threshold_policy."))) {
				Optional<Long> id = probe.policyIdByValues(schema, defaultPolicy);
				result.put("defaultPolicy", defaultPolicy.toMap());
				result.put("defaultPolicyId", id.orElse(null));
				if (id.isEmpty()) {
					warnings.add("기본 판정 정책 " + defaultPolicy + " 행 없음 — 입출구 서버가 첫 가입 때 만든다"
						+ " (seed_04_threshold_policy.sql과 값이 다르면 SERVICE_DB_DEFAULT_* 확인)");
				}
			}

			Set<String> privs = upper(probe.privileges(schema));
			List<String> missingPrivs = new ArrayList<>();
			if (!privs.contains("ALL PRIVILEGES")) {
				for (String p : REQUIRED_PRIVILEGES) {
					if (!privs.contains(p)) {
						missingPrivs.add(p);
					}
				}
			}
			result.put("missingPrivileges", missingPrivs);
			if (!missingPrivs.isEmpty()) {
				problems.add("계정 권한 부족 (" + schema + ".*): " + missingPrivs);
			}
		} catch (RuntimeException exc) {
			problems.add("조회 실패: " + exc.getMessage());
		}
		result.put("ok", problems.isEmpty());
		result.put("problems", problems);
		result.put("warnings", warnings);
		return result;
	}

	private static Set<String> lower(List<String> names) {
		Set<String> normalized = new TreeSet<>();
		for (String n : names) {
			if (n != null) {
				normalized.add(n.toLowerCase(Locale.ROOT));
			}
		}
		return normalized;
	}

	private static Set<String> upper(List<String> names) {
		Set<String> normalized = new TreeSet<>();
		for (String n : names) {
			if (n != null) {
				normalized.add(n.trim().toUpperCase(Locale.ROOT));
			}
		}
		return normalized;
	}
}
