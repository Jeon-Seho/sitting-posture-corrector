package org.posegood.api.session;

import java.nio.charset.StandardCharsets;
import java.util.UUID;

/**
 * 세션의 기준 UUID(Kafka·추론 요청과 기록 R1의 {@code baseline_id})는 저장하지 않고 세션 UUID에서 계산한다(계획 0107).
 *
 * 기준 좌표는 측정 동안 메모리에만 있고 DB에 행이 없다. 판정에는 좌표만 쓰고 이 값은 계약이 UUID 칸을 요구해서 채운다.
 * 같은 세션이면 측정 중·재전송·끝난 뒤 R1이 모두 같은 값이고, 자정 넘김으로 생긴 새 세션은 새 세션 UUID로 계산한다.
 * 예전 기준 자세 등록(B1, 2026-12-02 삭제) 응답의 ID({@code "posegood:baseline:" + 사용자 ID + ":" + 행 ID})와는
 * 입력 모양이 달라 겹치지 않는다.
 */
public final class BaselineIds {
	private BaselineIds() {
	}

	public static UUID of(UUID sessionId) {
		return UUID.nameUUIDFromBytes(("posegood:baseline:" + sessionId).getBytes(StandardCharsets.UTF_8));
	}
}
