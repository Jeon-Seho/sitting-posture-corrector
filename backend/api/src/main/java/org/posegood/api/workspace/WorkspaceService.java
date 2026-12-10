package org.posegood.api.workspace;

import java.util.List;
import java.util.Map;
import java.util.Set;

import org.posegood.api.account.AccountContracts;
import org.posegood.api.account.AccountService;
import org.posegood.api.common.Json;
import org.posegood.api.policy.PolicyValues;
import org.posegood.api.policy.ThresholdPolicyService;
import org.springframework.stereotype.Service;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * 설정과 기록 처리 서비스.
 *
 * 설정은 `user_account`와 바뀌지 않는 `threshold_policy` 행에 있다. 앱 기록 원문은 받지 않는다
 * (V2.1에서 `client_record` 삭제, 2026-10-28 기록 저장 R2 삭제): 측정은 서버가 종료 때 저장하고, 조회는
 * 세션 테이블에서 다시 만든다({@link RecordHistory}).
 *
 * 계정·동의·정책은 각 패키지의 공개 서비스({@link AccountService}, {@link ThresholdPolicyService})로만 다룬다(계획 0108).
 */
@Service
public class WorkspaceService {
	private final Json json;
	private final AccountService accounts;
	private final ThresholdPolicyService policies;
	private final RecordHistory history;

	public WorkspaceService(
		Json json,
		AccountService accounts,
		ThresholdPolicyService policies,
		RecordHistory history) {
		this.json = json;
		this.accounts = accounts;
		this.policies = policies;
		this.history = history;
	}

	/**
	 * 설정 조회.
	 *
	 * 측정 기록은 넣지 않는다. 앱은 기록을 R1({@code GET /records})로 받는다(2026-12-02, 계획 0062 4단계).
	 *
	 * {@code alerts_on} is the 「자세 알림」 switch, `user_account.sound_alert_enabled` (V2.3).
	 * {@code alert_sound_volume}은 알림 소리 크기 0~100, `user_account.alert_sound_volume`(V3.2, 계획 0110)이다.
	 */
	public ObjectNode get(long owner) {
		var account = accounts.requireActive(owner);
		var policy = policies.read(account.policyId());
		ObjectNode result = (ObjectNode)json.tree(Map.of("schema_version", "2.0", "profile", account.profile()));
		result.set("rules", RecordRebuild.rules(policy));
		result.putObject("preferences")
			.put("alerts_on", account.alertsEnabled())
			.put("alert_sound_volume", account.alertSoundVolume());
		result.putObject("consents").put("optional_profile", accounts.optionalProfileConsent(owner));
		return result;
	}

	/**
	 * 설정 저장: 프로필, 판정 기준, 자세 알림.
	 *
	 * {@code PUT /workspace}는 {profile, rules, preferences} 전체를 받는다. 기록은 바꾸지 않는다.
	 * {@code preferences.alert_sound_volume}만 선택이며 빠지면 저장된 값을 그대로 둔다(계획 0110 결정 3).
	 */
	public ObjectNode update(long owner, JsonNode body) {
		RecordValidator.shape(body, Set.of("profile", "rules", "preferences"), Set.of());
		RecordValidator.rules(body.get("rules"));
		RecordValidator.preferences(body.get("preferences"));
		RecordValidator.shape(body.get("profile"), Set.of("name", "age", "occupation"), Set.of());
		var rules = body.get("rules");
		var values = PolicyValues.ofSeconds(
			rules.get("holdSeconds").asDouble(),
			rules.get("recoverSeconds").asDouble(),
			rules.get("realertSeconds").asDouble(),
			rules.get("threshold").asDouble());
		var profile = json.convert(body.get("profile"), AccountContracts.Profile.class);
		var preferences = body.get("preferences");
		boolean alerts = preferences.get("alerts_on").asBoolean();
		Integer volume = preferences.has("alert_sound_volume") ? preferences.get("alert_sound_volume").asInt() : null;
		accounts.updateSettings(owner, profile, values, alerts, volume);
		return get(owner);
	}

	/** R1 기록 목록(세션 테이블에서 다시 만듦). */
	public List<JsonNode> records(long owner) {
		return history.list(owner);
	}
}
