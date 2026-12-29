package com.campushub.backend;

import com.campushub.backend.auth.JwtService;
import com.campushub.backend.auth.EmailOtpRepository;
import com.campushub.backend.email.EmailService;
import com.campushub.backend.user.User;
import com.campushub.backend.user.UserRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import java.security.SecureRandom;
import java.util.Base64;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.verify;
import org.springframework.mail.MailSendException;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = {
    "spring.datasource.url=jdbc:h2:mem:campushub_tests;MODE=MySQL;DB_CLOSE_DELAY=-1",
    "spring.datasource.driver-class-name=org.h2.Driver",
    "spring.datasource.username=sa",
    "spring.datasource.password=",
    "spring.jpa.hibernate.ddl-auto=create-drop",
    "campushub.reminders.enabled=false",
    "campushub.push.enabled=false",
    "spring.mail.host=localhost",
    "spring.devtools.restart.enabled=false"
})
@AutoConfigureMockMvc
class CampusHubIntegrationTest {

    @DynamicPropertySource
    static void isolatedSecret(DynamicPropertyRegistry registry) {
        byte[] key = new byte[48];
        new SecureRandom().nextBytes(key);
        String value = Base64.getEncoder().encodeToString(key);
        registry.add("JWT_SECRET", () -> value);
    }

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired UserRepository users;
    @Autowired EmailOtpRepository otps;
    @Autowired PasswordEncoder encoder;
    @Autowired JwtService jwt;
    @MockitoBean EmailService mail;

    private static final String TEST_PASSWORD = "test-only-password";
    private String email() { return UUID.randomUUID() + "@example.test"; }

    private String tokenFor(User user) { return "Bearer " + jwt.generateToken(user); }

    private User account() {
        return users.saveAndFlush(new User(null, "Test student", email(), encoder.encode(TEST_PASSWORD)));
    }

    @Test void healthAndPrivateEndpoints() throws Exception {
        mvc.perform(get("/api/health")).andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("UP"));
        for (String path : new String[]{"/api/tasks", "/api/sessions", "/api/notes",
                "/api/notes/library", "/api/notifications/preferences",
                "/api/notifications/push/public-key"}) {
            mvc.perform(get(path)).andExpect(status().isUnauthorized());
        }
        mvc.perform(get("/api/tasks").header("Authorization", "Bearer invalid-token"))
            .andExpect(status().isUnauthorized());
    }

    @Test void registrationRequiresOtpThenAllowsSignIn() throws Exception {
        String email = email();
        mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("name", "Test student", "email", email,
                    "password", TEST_PASSWORD))))
            .andExpect(status().isOk()).andExpect(jsonPath("$.requiresVerification").value(true));
        assertThat(users.findByEmail(email)).isEmpty();
        ArgumentCaptor<String> otp = ArgumentCaptor.forClass(String.class);
        verify(mail).sendOtpEmail(eq(email), otp.capture());
        assertThat(otp.getValue()).matches("[0-9]{6}");

        String wrongCode = otp.getValue().equals("000000") ? "111111" : "000000";
        mvc.perform(post("/api/auth/verify-otp").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", email, "otp", wrongCode))))
            .andExpect(status().isBadRequest());
        assertThat(otps.findById(email).orElseThrow().getAttempts()).isEqualTo(1);
        mvc.perform(post("/api/auth/verify-otp").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", email, "otp", otp.getValue()))))
            .andExpect(status().isCreated()).andExpect(jsonPath("$.verified").value(true));
        assertThat(otps.findById(email)).isEmpty();
        assertThat(encoder.matches(TEST_PASSWORD, users.findByEmail(email).orElseThrow().getPassword())).isTrue();
        mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", email, "password", TEST_PASSWORD))))
            .andExpect(status().isOk()).andExpect(jsonPath("$.token").isNotEmpty())
            .andExpect(jsonPath("$.password").doesNotExist());
    }

    @Test void mailFailureDoesNotCreateAccountOrLeavePendingOtp() throws Exception {
        String email = email();
        doThrow(new MailSendException("Simulated local test failure"))
            .when(mail).sendOtpEmail(eq(email), anyString());
        mvc.perform(post("/api/auth/register").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("name", "Test student", "email", email,
                    "password", TEST_PASSWORD))))
            .andExpect(status().isServiceUnavailable());
        assertThat(users.findByEmail(email)).isEmpty();
        assertThat(otps.findById(email)).isEmpty();
    }

    @Test void taskIsolationAndReadEndpoints() throws Exception {
        User first = account();
        User second = account();

        String body = mvc.perform(post("/api/tasks").header("Authorization", tokenFor(first))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("name", "Private task", "priority", "high"))))
            .andExpect(status().isCreated()).andExpect(jsonPath("$.userId").doesNotExist())
            .andReturn().getResponse().getContentAsString();

        long id = json.readTree(body).get("id").asLong();
        mvc.perform(get("/api/tasks/" + id).header("Authorization", tokenFor(first)))
            .andExpect(status().isOk());
        mvc.perform(get("/api/tasks/" + id).header("Authorization", tokenFor(second)))
            .andExpect(status().isNotFound());
        mvc.perform(get("/api/tasks").header("Authorization", tokenFor(second)))
            .andExpect(status().isOk()).andExpect(content().json("[]"));
        mvc.perform(get("/api/tasks/sync-version").header("Authorization", tokenFor(first)))
            .andExpect(status().isOk()).andExpect(jsonPath("$.version").value(2));
        mvc.perform(get("/api/sessions").header("Authorization", tokenFor(first)))
            .andExpect(status().isOk());
        mvc.perform(get("/api/notes/library").header("Authorization", tokenFor(first)))
            .andExpect(status().isOk()).andExpect(jsonPath("$.revision").value(0));
        mvc.perform(get("/api/notifications/preferences").header("Authorization", tokenFor(first)))
            .andExpect(status().isOk()).andExpect(jsonPath("$.emailVerified").value(false));

        mvc.perform(put("/api/notifications/preferences").header("Authorization", tokenFor(first))
            .contentType(MediaType.APPLICATION_JSON)
            .content(json.writeValueAsBytes(Map.of("taskEmailEnabled", true, "studyEmailEnabled", false,
                "timeZone", "Asia/Kolkata", "taskReminderTime", "09:00", "studyLeadMinutes", 15))))
            .andExpect(status().isForbidden());
    }
}
