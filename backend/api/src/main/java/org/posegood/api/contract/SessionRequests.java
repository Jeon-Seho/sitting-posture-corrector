package org.posegood.api.contract;

import java.util.List;

import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotNull;

/**
 * 세션 API 요청 본문 모음: 생성, 종료, 기준 자세.
 *
 * 계약: contracts/accounts.md의 세션 부분.
 */
public final class SessionRequests {
	private SessionRequests() {
	}

	/**
	 * 세션 생성 요청: 계정의 현재 판정 정책 + 이 측정 직전에 찍은 기준 좌표.
	 *
	 * {@code PUT /sessions/{id}}. {@code baseline}은 필수다. 좌표는 측정 동안 서버 메모리에만 두고 DB에 저장하지 않는다
	 * (계획 0107 — 2026-12-01 전에는 B1이 저장한 기준의 {@code baseline_id}를 받았다).
	 */
	public record Create(@NotNull @Valid Policy policy, @NotNull @Valid Landmarks baseline) {
	}

	/**
	 * 보정 동안 9개 관절의 MediaPipe 정규화 좌표 평균. 0~1 밖의 값(화면 밖 추정)은
	 * 보정 실패로 처리한다(database/README.md 9장). S1 {@code baseline}의 모양이다(예전 B1 {@code landmarks}와 같음).
	 */
	public record Landmarks(
		@NotNull @Valid Point nose,
		@NotNull @Valid Point leftEye,
		@NotNull @Valid Point rightEye,
		@NotNull @Valid Point leftEar,
		@NotNull @Valid Point rightEar,
		@NotNull @Valid Point mouthLeft,
		@NotNull @Valid Point mouthRight,
		@NotNull @Valid Point leftShoulder,
		@NotNull @Valid Point rightShoulder) {
		/** 관절 순서(nose, left_eye, right_eye, ...). 추론 요청의 기준 좌표가 이 순서다. */
		public List<Point> points() {
			return List.of(
				nose, leftEye, rightEye, leftEar, rightEar, mouthLeft, mouthRight, leftShoulder, rightShoulder);
		}
	}

	public record Point(@DecimalMin("0") @DecimalMax("1") double x, @DecimalMin("0") @DecimalMax("1") double y) {
		public Point {
			if (!Double.isFinite(x) || !Double.isFinite(y)) {
				throw new IllegalArgumentException("baseline coordinate must be finite");
			}
		}
	}
}
