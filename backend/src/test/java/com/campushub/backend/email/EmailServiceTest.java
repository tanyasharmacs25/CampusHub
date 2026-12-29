package com.campushub.backend.email;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.mail.MailSendException;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.*;

class EmailServiceTest {
    private static final String URL = "https://api.brevo.com/v3/smtp/email";
    private MockRestServiceServer server;
    private EmailService service;
    private RestClient client;

    @BeforeEach
    void setUp() {
        var builder = RestClient.builder();
        server = MockRestServiceServer.bindTo(builder).build();
        client = builder.build();
        service = new EmailService(client, "test-key", "sender@example.test", "CampusHub");
    }

    @Test
    void sendsTransactionalEmail() {
        server.expect(requestTo(URL))
                .andExpect(method(HttpMethod.POST))
                .andExpect(header("api-key", "test-key"))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.sender.email").value("sender@example.test"))
                .andExpect(jsonPath("$.sender.name").value("CampusHub"))
                .andExpect(jsonPath("$.to[0].email").value("recipient@example.test"))
                .andExpect(jsonPath("$.subject").value("Test"))
                .andExpect(jsonPath("$.textContent").value("Hello"))
                .andRespond(withStatus(HttpStatus.CREATED).contentType(MediaType.APPLICATION_JSON)
                        .body("{\"messageId\":\"test-message\"}"));
        service.sendEmail("recipient@example.test", "Test", "Hello");
        server.verify();
    }

    @Test
    void rejectsProviderFailureWithoutLeakingResponse() {
        server.expect(requestTo(URL)).andRespond(withStatus(HttpStatus.UNAUTHORIZED)
                .body("sensitive provider response"));
        assertThatThrownBy(() -> service.sendEmail("recipient@example.test", "Test", "Hello"))
                .isInstanceOf(MailSendException.class)
                .hasMessage("Email provider request failed.");
        server.verify();
    }

    @Test
    void rejectsMissingMessageId() {
        server.expect(requestTo(URL)).andRespond(withStatus(HttpStatus.CREATED)
                .contentType(MediaType.APPLICATION_JSON).body("{}"));
        assertThatThrownBy(() -> service.sendEmail("recipient@example.test", "Test", "Hello"))
                .isInstanceOf(MailSendException.class);
        server.verify();
    }

    @Test
    void missingCredentialsFailWithoutSending() {
        var unconfigured = new EmailService(client, "", "", "CampusHub");
        assertThatThrownBy(() -> unconfigured.sendEmail("recipient@example.test", "Test", "Hello"))
                .isInstanceOf(MailSendException.class)
                .hasMessage("Email delivery is not configured.");
        server.verify();
    }
}
