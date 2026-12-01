package org.posegood.api.account;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.util.Properties;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.mail.javamail.JavaMailSender;

import jakarta.mail.Session;
import jakarta.mail.internet.MimeMessage;
import jakarta.mail.internet.MimeMultipart;

/** 가입·재설정 메일의 UTF-8 HTML과 일반 텍스트를 발송 전에 확인한다. */
class PasswordResetMailerTest {
	@ParameterizedTest
	@CsvSource({
		"reset, K7M4QX, K7M-4QX, 5, 비밀번호 재설정 코드, 비밀번호 재설정을 요청한 화면",
		"verify, N6P8AY, N6P-8AY, 5, 회원가입 이메일 인증, 가입 화면"
	})
	@SuppressWarnings("unchecked")
	void sendsHtmlAndPlainText(String purpose, String inputCode, String displayedCode, int minutes,
		String title, String guide) throws Exception {
		var session = Session.getInstance(new Properties());
		var sender = mock(JavaMailSender.class);
		when(sender.createMimeMessage()).thenReturn(new MimeMessage(session));
		ObjectProvider<JavaMailSender> senders = mock(ObjectProvider.class);
		when(senders.getObject()).thenReturn(sender);
		var mailer = new PasswordResetMailer(senders, "smtp.example.invalid", "no-reply@example.test");

		if ("reset".equals(purpose)) {
			mailer.sendReset("user@example.test", inputCode, minutes);
		} else {
			mailer.sendVerification("user@example.test", inputCode, minutes);
		}

		var sent = ArgumentCaptor.forClass(MimeMessage.class);
		verify(sender).send(sent.capture());
		var wire = new ByteArrayOutputStream();
		sent.getValue().writeTo(wire);
		var message = new MimeMessage(session, new ByteArrayInputStream(wire.toByteArray()));
		assertEquals("user@example.test", message.getAllRecipients()[0].toString());
		assertEquals("no-reply@example.test", message.getFrom()[0].toString());
		assertEquals("[바른자세] " + title, message.getSubject());
		assertTrue(message.isMimeType("multipart/alternative"));
		var alternatives = (MimeMultipart)message.getContent();
		assertEquals(2, alternatives.getCount());
		assertTrue(alternatives.getBodyPart(0).isMimeType("text/plain"));
		assertTrue(alternatives.getBodyPart(1).isMimeType("text/html"));
		for (int part = 0; part < alternatives.getCount(); part++) {
			String body = (String)alternatives.getBodyPart(part).getContent();
			assertTrue(body.contains("PoseGood") && body.contains(guide) && body.contains(title));
			assertTrue(body.contains(displayedCode) && body.contains("유효 시간 " + minutes + "분"));
			assertTrue(body.contains("이 메일을 무시해 주세요."));
			assertFalse(body.contains("http") || body.contains("token") || body.contains("{{"));
		}
	}
}
