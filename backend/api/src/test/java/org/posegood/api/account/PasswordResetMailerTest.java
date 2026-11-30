package org.posegood.api.account;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;

/** 재설정 메일 본문(계획 0101, 11/30): {@code XXX-XXX} 코드만, 링크·토큰 없음. 합성 값만 쓴다. */
class PasswordResetMailerTest {
	@Test
	@SuppressWarnings("unchecked")
	void resetMailCarriesOnlyADashedCode() {
		var sender = mock(JavaMailSender.class);
		ObjectProvider<JavaMailSender> senders = mock(ObjectProvider.class);
		when(senders.getObject()).thenReturn(sender);
		var mailer = new PasswordResetMailer(senders, "smtp.example.invalid", "no-reply@example.test");

		mailer.sendReset("user@example.test", "K7M4QX", 5);

		var sent = ArgumentCaptor.forClass(SimpleMailMessage.class);
		verify(sender).send(sent.capture());
		assertEquals("user@example.test", sent.getValue().getTo()[0]);
		assertEquals("no-reply@example.test", sent.getValue().getFrom());
		assertEquals("[바른자세] 비밀번호 재설정 코드", sent.getValue().getSubject());
		String text = sent.getValue().getText();
		assertEquals(String.join("\n",
			"바른자세 비밀번호 재설정을 요청하셨어요.",
			"",
			"비밀번호 찾기 화면에 아래 코드를 입력해 주세요(5분 안에, 5번 틀리면 다시 받아야 해요).",
			"K7M-4QX",
			"",
			"요청하지 않으셨다면 이 메일을 무시해 주세요. 비밀번호는 바뀌지 않아요.",
			"바른자세는 메일로 비밀번호를 보내거나 묻지 않아요."), text);
		assertFalse(text.contains("http"), text);
		assertFalse(text.contains("#password-reset"), text);
		assertFalse(text.contains("token"), text);
		assertFalse(text.matches("(?s).*[A-Za-z0-9_-]{43}.*"), "no 43-character link token");
	}
}
