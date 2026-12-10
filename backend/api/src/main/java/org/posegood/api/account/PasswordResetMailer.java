package org.posegood.api.account;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.ClassPathResource;
import org.springframework.mail.MailPreparationException;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.stereotype.Component;
import org.springframework.web.util.HtmlUtils;

import jakarta.mail.MessagingException;
import jakarta.mail.internet.MimeBodyPart;
import jakarta.mail.internet.MimeMultipart;

/**
 * 가입 인증과 비밀번호 재설정 메일을 보낸다. SMTP는 Spring 표준 설정({@code spring.mail.*})을 쓴다.
 *
 * 재설정 메일에는 손으로 입력할 6자리 코드만 담는다. 링크·토큰과 비밀번호(새·임시 모두)는 담지 않는다(계획 0101, 11/30).
 * 코드·주소는 로그에 남기지 않는다.
 * 기능을 켰는데 SMTP가 없으면 시작하지 않는다 — 보내지 못한 메일을 보낸 것처럼 꾸미지 않는다.
 */
@Component
public class PasswordResetMailer {
	private static final String UTF_8 = StandardCharsets.UTF_8.name();
	private static final String TEMPLATE = loadTemplate();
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
		send(to, "회원가입 이메일 인증", code, lifetimeMinutes,
			"가입 화면에 아래 코드를 입력해 이메일 주소를 확인해 주세요.",
			"가입을 요청하지 않았다면 이 메일을 무시해 주세요.");
	}

	/**
	 * 재설정 메일: 6자리 코드(가운데 {@code -}, 예: {@code K7M-4QX})만 담는다. 링크·토큰은 보내지 않는다(계획 0101, 11/30).
	 * 실패하면 Spring 메일 예외가 그대로 나간다(호출한 쪽이 기록만 한다).
	 */
	public void sendReset(String to, String code, long lifetimeMinutes) {
		send(to, "비밀번호 재설정 코드", code, lifetimeMinutes,
			"비밀번호 재설정을 요청한 화면에 아래 코드를 입력해 주세요. 5번 틀리면 새 코드가 필요해요.",
			"요청하지 않았다면 이 메일을 무시해 주세요. 비밀번호는 바뀌지 않아요.");
	}

	private void send(String to, String title, String code, long lifetimeMinutes, String guide,
		String footer) {
		String displayedCode = MailCode.display(code);
		String expiry = "유효 시간 " + lifetimeMinutes + "분";
		String plain = String.join("\n", "PoseGood · 바른자세", "", title, guide, "", displayedCode, expiry, "", footer);
		String html = TEMPLATE
			.replace("{{TITLE}}", title)
			.replace("{{CODE}}", HtmlUtils.htmlEscape(displayedCode))
			.replace("{{EXPIRY}}", expiry)
			.replace("{{GUIDE}}", guide)
			.replace("{{FOOTER}}", footer);
		var sender = senders.getObject();
		var message = sender.createMimeMessage();
		try {
			var helper = new MimeMessageHelper(message, UTF_8);
			helper.setFrom(from);
			helper.setTo(to);
			helper.setSubject("[바른자세] " + title);
			var alternatives = new MimeMultipart("alternative");
			var plainPart = new MimeBodyPart();
			plainPart.setText(plain, UTF_8);
			alternatives.addBodyPart(plainPart);
			var htmlPart = new MimeBodyPart();
			htmlPart.setText(html, UTF_8, "html");
			alternatives.addBodyPart(htmlPart);
			message.setContent(alternatives);
		} catch (MessagingException error) {
			throw new MailPreparationException("Could not prepare account email", error);
		}
		sender.send(message);
	}

	private static String loadTemplate() {
		try {
			return new ClassPathResource("mail/account-code.html").getContentAsString(StandardCharsets.UTF_8);
		} catch (IOException error) {
			throw new UncheckedIOException("Could not load account email template", error);
		}
	}
}
