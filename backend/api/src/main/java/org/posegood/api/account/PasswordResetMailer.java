package org.posegood.api.account;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Component;

/**
 * 비밀번호 재설정 메일 보내기. SMTP는 Spring 표준 설정({@code spring.mail.*}, 환경변수 {@code POSEGOOD_MAIL_*})을 쓴다.
 *
 * 재설정 메일에는 손으로 입력할 6자리 코드만 담는다. 링크·토큰과 비밀번호(새·임시 모두)는 담지 않는다(계획 0101, 11/30).
 * 코드·주소는 로그에 남기지 않는다.
 * 기능을 켰는데 SMTP가 없으면 시작하지 않는다 — 보내지 못한 메일을 보낸 것처럼 꾸미지 않는다.
 */
@Component
public class PasswordResetMailer {
	private final ObjectProvider<JavaMailSender> senders;
	private final String host;
	private final String from;

	public PasswordResetMailer(
		ObjectProvider<JavaMailSender> senders,
		@Value("${spring.mail.host:}")
		String host,
		@Value("${posegood.auth.mail-from:}")
		String from) {
		this.senders = senders;
		this.host = host.strip();
		this.from = from.strip();
	}

	/** 기능을 켤 때 확인한다. */
	void requireReady() {
		if (host.isEmpty() || senders.getIfAvailable() == null || from.isEmpty()) {
			throw new IllegalStateException(
				"password reset needs spring.mail.host (POSEGOOD_MAIL_HOST) and posegood.auth.mail-from");
		}
	}

	/** 가입 인증 코드(재설정과 같은 모양, 예: {@code K7M-4QX}). 발송 업체의 SMTP API를 서버에서만 호출한다. */
	public void sendVerification(String to, String code, long lifetimeMinutes) {
		var message = new SimpleMailMessage();
		message.setFrom(from);
		message.setTo(to);
		message.setSubject("[바른자세] 회원가입 이메일 인증");
		message.setText("회원가입 인증 코드: " + display(code) + "\n" + lifetimeMinutes
			+ "분 안에 요청한 화면에 입력해 주세요. 요청하지 않았다면 무시해 주세요.");
		senders.getObject().send(message);
	}

	/**
	 * 재설정 메일: 6자리 코드(가운데 {@code -}, 예: {@code K7M-4QX})만 담는다. 링크·토큰은 보내지 않는다(계획 0101, 11/30).
	 * 실패하면 Spring 메일 예외가 그대로 나간다(호출한 쪽이 기록만 한다).
	 */
	public void sendReset(String to, String code, long lifetimeMinutes) {
		var message = new SimpleMailMessage();
		message.setFrom(from);
		message.setTo(to);
		message.setSubject("[바른자세] 비밀번호 재설정 코드");
		message.setText(String.join("\n",
			"바른자세 비밀번호 재설정을 요청하셨어요.",
			"",
			"비밀번호 찾기 화면에 아래 코드를 입력해 주세요(" + lifetimeMinutes + "분 안에, 5번 틀리면 다시 받아야 해요).",
			display(code),
			"",
			"요청하지 않으셨다면 이 메일을 무시해 주세요. 비밀번호는 바뀌지 않아요.",
			"바른자세는 메일로 비밀번호를 보내거나 묻지 않아요."));
		senders.getObject().send(message);
	}

	/** 6자리 코드를 읽기 쉽게 가운데 {@code -}로 나눈다(입력할 때는 빼도 된다). */
	private static String display(String code) {
		return code.substring(0, 3) + "-" + code.substring(3);
	}
}
