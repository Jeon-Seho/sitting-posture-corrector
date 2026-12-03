package org.posegood.api.workspace;

import java.util.List;
import java.util.Map;
import java.util.Set;

import org.posegood.api.account.AccountContracts;
import org.posegood.api.account.AccountRepository;
import org.posegood.api.account.AccountService;
import org.posegood.api.account.ConsentRepository;
import org.posegood.api.account.UserLocks;
import org.posegood.api.common.Json;
import org.posegood.api.policy.PolicyValues;
import org.posegood.api.policy.ThresholdPolicyService;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * 설정과 기록 처리 서비스.
 *
 * 설정은 `user_account`와 바뀌지 않는 `threshold_policy` 행에 있다. 앱 기록 원문은 받지 않는다
 * (V2.1에서 `client_record` 삭제, 2026-10-28 기록 저장 R2 삭제): 측정은 서버가 종료 때 저장하고, 조회는
 * 세션 테이블에서 다시 만든다({@link RecordHistory}).
 */
@Service
public class WorkspaceService {
	private final Json json;
	private final AccountService accounts;
	private final AccountRepository accountRows;
	private final ThresholdPolicyService policies;
	private final RecordHistory history;
	private final UserLocks locks;
	private final ConsentRepository consents;
	private final TransactionTemplate tx;

	public WorkspaceService(
		Json json,
		AccountService accounts,
		AccountRepository accountRows,
		ThresholdPolicyService policies,
		RecordHistory history,
		UserLocks locks, ConsentRepository consents, TransactionTemplate tx) {
		this.json = json;
		this.accounts = accounts;
		this.accountRows = accountRows;
		this.policies = policies;
		this.history = history;
		this.locks = locks;
		this.consents = consents;
		this.tx = tx;
	}

	/**
	 * 설정 조회.
	 *
	 * 측정 기록은 넣지 않는다. 앱은 기록을 R1({@code GET /records})로 받는다(2026-12-02, 계획 0062 4단계).
	 *
	 * {@code alerts_on} is the 「자세 알림」 switch, `user_account.sound_alert_enabled` (V2.3).
	 */
	public ObjectNode get(long owner) {
		var account = accounts.requireActive(owner);
		var policy = policies.read(account.policyId());
		ObjectNode result = (ObjectNode)json.tree(Map.of("schema_version", "2.0", "profile", account.profile()));
		result.set("rules", RecordRebuild.rules(policy));
		result.putObject("preferences").put("alerts_on", account.alertsEnabled());
		result.putObject("consents").put("optional_profile", consents.optional(owner));
		return result;
	}

	/**
	 * 설정 저장: 프로필, 판정 기준, 자세 알림.
	 *
	 * {@code PUT /workspace}는 {profile, rules, preferences} 전체를 받는다. 기록은 바꾸지 않는다.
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
		boolean alerts = body.get("preferences").get("alerts_on").asBoolean();
		locks.run(
			owner,
			() -> tx.executeWithoutResult(status -> {
				accounts.requireActive(owner);
				ConsentRepository.validateProfile(profile, consents.optional(owner));
				accountRows.updateSettings(owner, profile, policies.resolve(values), alerts);
			}));
		return get(owner);
	}

	/** R1 기록 목록(세션 테이블에서 다시 만듦). */
	public List<JsonNode> records(long owner) {
		return history.list(owner);
	}
}
