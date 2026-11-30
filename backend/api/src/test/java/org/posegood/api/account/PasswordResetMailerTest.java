package org.posegood.api.account;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;

/** 재설정 메일 본문(계획 0101): 링크 + {@code XXX-XXX} 코드, 링크 토큰은 링크 안에만. 합성 값만 쓴다. */
class PasswordResetMailerTest {
	private static final String TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abcde";

	@Test
	@SuppressWarnings("unchecked")
	void resetMailCarriesTheLinkAndADashedCodeOnly() {
		var sender = mock(JavaMailSender.class);
		ObjectProvider<JavaMailSender> senders = mock(ObjectProvider.class);
		when(senders.getObject()).thenReturn(sender);
		var mailer = new PasswordResetMailer(senders, "smtp.example.invalid", "no-reply@example.test");

		mailer.sendReset("user@example.test", "https://app.example.test/#password-reset?token=" + TOKEN, "K7M4QX", 30);

		var sent = ArgumentCaptor.forClass(SimpleMailMessage.class);
		verify(sender).send(sent.capture());
		assertEquals("user@example.test", sent.getValue().getTo()[0]);
		assertEquals("no-reply@example.test", sent.getValue().getFrom());
		assertEquals("[바른자세] 비밀번호 재설정 안내", sent.getValue().getSubject());
		assertEquals(String.join("\n",
			"바른자세 비밀번호 재설정을 요청하셨어요.",
			"",
			"아래 링크를 열어 새 비밀번호를 정해 주세요. 링크는 30분 동안 한 번만 쓸 수 있어요.",
			"https://app.example.test/#password-reset?token=" + TOKEN,
			"링크를 열 수 없다면 비밀번호 찾기 화면에 이메일과 아래 코드를 입력해 주세요(30분, 5번까지).",
			"K7M-4QX",
			"",
			"요청하지 않으셨다면 이 메일을 무시해 주세요. 비밀번호는 바뀌지 않아요.",
			"바른자세는 메일로 비밀번호를 보내거나 묻지 않아요."), sent.getValue().getText());
	}
}
