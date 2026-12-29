package com.campushub.backend.email;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.mail.MailSendException;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

import java.util.List;
import java.util.Map;

@Service
public class EmailService {

    private static final String SEND_URL = "https://api.brevo.com/v3/smtp/email";
    private final RestClient client;
    private final String apiKey;
    private final String senderEmail;
    private final String senderName;

    @Autowired
    public EmailService(RestClient.Builder builder,
                        @Value("${BREVO_API_KEY:}") String apiKey,
                        @Value("${BREVO_SENDER_EMAIL:}") String senderEmail,
                        @Value("${BREVO_SENDER_NAME:CampusHub}") String senderName) {
        this(configureClient(builder), apiKey, senderEmail, senderName);
    }

    EmailService(RestClient client, String apiKey, String senderEmail, String senderName) {
        this.client = client;
        this.apiKey = apiKey;
        this.senderEmail = senderEmail;
        this.senderName = senderName;
    }

    private static RestClient configureClient(RestClient.Builder builder) {
        var factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(5000);
        factory.setReadTimeout(10000);
        return builder.clone().requestFactory(factory).build();
    }

    public void sendEmail(String to, String subject, String body) {
        if (apiKey.isBlank() || senderEmail.isBlank() || senderName.isBlank()) {
            throw new MailSendException("Email delivery is not configured.");
        }

        var payload = Map.of(
                "sender", Map.of("email", senderEmail, "name", senderName),
                "to", List.of(Map.of("email", to)),
                "subject", subject,
                "textContent", body
        );

        try {
            var response = client.post().uri(SEND_URL)
                    .header("api-key", apiKey)
                    .contentType(MediaType.APPLICATION_JSON)
                    .accept(MediaType.APPLICATION_JSON)
                    .body(payload)
                    .retrieve()
                    .toEntity(BrevoResponse.class);

            if (response.getStatusCode().value() != 201 || response.getBody() == null
                    || response.getBody().messageId() == null
                    || response.getBody().messageId().isBlank()) {
                throw new MailSendException("Email provider did not confirm acceptance.");
            }
        } catch (RestClientException exception) {
            // Do not expose provider responses, credentials, recipient data or OTPs.
            throw new MailSendException("Email provider request failed.");
        }
    }

    public record BrevoResponse(String messageId) {}

    public void sendPasswordResetEmail(String to, String code) {
        sendEmail(to, "CampusHub - Password reset",
                "A password reset was requested for your CampusHub account.\n\n"
                + "Copy this reset code into CampusHub:\n" + code
                + "\n\nThe code expires in 10 minutes and can be used once. "
                + "If you did not request it, ignore this email.");
    }

    public void sendOtpEmail(String to, String otp) {

        String subject = "CampusHub - Email Verification";

        String body = """
                Welcome to CampusHub!

                Your email verification code is: %s

                This code is valid for 5 minutes.

                Do not share this code with anyone.

                If you did not request this code,
                you can ignore this email.

                Regards,
                CampusHub Team
                """.formatted(otp);

        sendEmail(to, subject, body);
    }

    public void sendReminderEmail(
            String to,
            String title,
            String scheduledTime) {

        String subject = "CampusHub - Upcoming Reminder";

        String body = """
                Hello!

                You have an upcoming activity.

                Activity: %s
                Scheduled time: %s

                Open CampusHub to view your planner.

                Regards,
                CampusHub Team
                """.formatted(title, scheduledTime);

        sendEmail(to, subject, body);
    }

    public void sendWelcomeEmail(String to, String name) {

        String subject = "Welcome to CampusHub!";

        String body = """
                Hello %s,

                Your CampusHub account has been verified.

                You can now manage your tasks, study
                sessions and notes in one place.

                Happy learning!

                Regards,
                CampusHub Team
                """.formatted(name);

        sendEmail(to, subject, body);
    }
}

