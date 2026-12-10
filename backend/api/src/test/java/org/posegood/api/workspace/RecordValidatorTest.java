package org.posegood.api.workspace;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.util.List;

import org.junit.jupiter.api.Test;
import org.posegood.api.common.ApiError;

import tools.jackson.databind.ObjectMapper;

/**
 * 설정 형식 검사 시험. 앱 기록 형식 검사는 기록 저장(R2)과 함께 삭제했다(계획 0062).
 *
 * 손으로 쓴 합성 설정 JSON만 쓴다.
 */
class RecordValidatorTest {
	private final ObjectMapper mapper = new ObjectMapper();

	@Test
	void settingsRangesFollowTheApp() throws Exception {
		assertDoesNotThrow(
			() -> RecordValidator.rules(
				mapper.readTree(
					"{\"holdSeconds\":3,\"recoverSeconds\":2,\"realertSeconds\":60,\"threshold\":0.5}")));
		assertThrows(
			ApiError.class,
			() -> RecordValidator.rules(
				mapper.readTree(
					"{\"holdSeconds\":0,\"recoverSeconds\":2,\"realertSeconds\":60,\"threshold\":0.5}")));
	}

	/** 알림 소리 크기는 선택 칸이고, 있으면 0~100 JSON 정수만 받는다(계획 0110 결정 2·3). */
	@Test
	void alertSoundVolumeIsAnOptionalWholeNumber() throws Exception {
		for (String ok : List.of(
			"{\"alerts_on\":true}",
			"{\"alerts_on\":true,\"alert_sound_volume\":0}",
			"{\"alerts_on\":false,\"alert_sound_volume\":60}",
			"{\"alerts_on\":true,\"alert_sound_volume\":100}")) {
			assertDoesNotThrow(() -> RecordValidator.preferences(mapper.readTree(ok)), ok);
		}
		for (String bad : List.of(
			"{\"alerts_on\":true,\"alert_sound_volume\":-1}",
			"{\"alerts_on\":true,\"alert_sound_volume\":101}",
			"{\"alerts_on\":true,\"alert_sound_volume\":60.0}",
			"{\"alerts_on\":true,\"alert_sound_volume\":60.5}",
			"{\"alerts_on\":true,\"alert_sound_volume\":\"60\"}",
			"{\"alerts_on\":true,\"alert_sound_volume\":null}",
			"{\"alerts_on\":true,\"alert_sound_volume\":4294967356}",
			"{\"alert_sound_volume\":60}",
			"{\"alerts_on\":true,\"alert_sound_type\":1}")) {
			assertThrows(ApiError.class, () -> RecordValidator.preferences(mapper.readTree(bad)), bad);
		}
	}
}
