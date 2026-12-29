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
    "spring.datasource.url=${CAMPUSHUB_IT_DB_URL:jdbc:h2:mem:campushub_tests;MODE=MySQL;DB_CLOSE_DELAY=-1}",
    "spring.datasource.driver-class-name=${CAMPUSHUB_IT_DB_DRIVER:org.h2.Driver}",
    "spring.datasource.username=${CAMPUSHUB_IT_DB_USERNAME:sa}",
    "spring.datasource.password=${CAMPUSHUB_IT_DB_PASSWORD:}",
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
        String url = System.getenv("CAMPUSHUB_IT_DB_URL");
        if (url != null && !url.equals("jdbc:mysql://127.0.0.1:3306/campushub_ci")) {
            throw new IllegalStateException("Integration tests may only use the disposable local CI database");
        }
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

    @Test void studySessionsAndQuickNotesRejectCrossAccountAccess() throws Exception {
        User first = account(), second = account();
        byte[] session = json.writeValueAsBytes(Map.of("subject", "Private session",
                "date", "2027-01-01", "time", "09:00", "duration", 60, "completed", false));
        String body = mvc.perform(post("/api/sessions").header("Authorization", tokenFor(first))
                .contentType(MediaType.APPLICATION_JSON).content(session))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        long id = json.readTree(body).get("id").asLong();
        mvc.perform(get("/api/sessions/" + id).header("Authorization", tokenFor(second)))
                .andExpect(status().isNotFound());
        mvc.perform(put("/api/sessions/" + id).header("Authorization", tokenFor(second))
                .contentType(MediaType.APPLICATION_JSON).content(session)).andExpect(status().isNotFound());
        mvc.perform(delete("/api/sessions/" + id).header("Authorization", tokenFor(second)))
                .andExpect(status().isNotFound());
        mvc.perform(put("/api/notes").header("Authorization", tokenFor(first))
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("content", "Private note"))))
                .andExpect(status().isOk());
        mvc.perform(get("/api/notes").header("Authorization", tokenFor(second)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.content").value(""));
    }

    @Test void invalidStudyDataIsRejected() throws Exception {
        User user = account();
        for (var invalid : java.util.List.of(
                Map.of("subject", "Test", "date", "2027-02-30", "time", "09:00", "duration", 60),
                Map.of("subject", "Test", "date", "2027-02-28", "time", "25:00", "duration", 60),
                Map.of("subject", "Test", "date", "2027-02-28", "time", "09:00", "duration", 0),
                Map.of("subject", " ", "date", "2027-02-28", "time", "09:00", "duration", 60))) {
            mvc.perform(post("/api/sessions").header("Authorization", tokenFor(user))
                    .contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(invalid)))
                    .andExpect(status().isBadRequest());
        }
        mvc.perform(get("/api/sessions").header("Authorization", tokenFor(user)))
                .andExpect(status().isOk()).andExpect(content().json("[]"));
    }

    @Test void corsOnlyAllowsConfiguredFrontend() throws Exception {
        mvc.perform(options("/api/tasks").header("Origin", "https://campushub-frontend-one.vercel.app")
                .header("Access-Control-Request-Method", "GET")
                .header("Access-Control-Request-Headers", "Authorization"))
                .andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Origin", "https://campushub-frontend-one.vercel.app"));
        mvc.perform(options("/api/tasks").header("Origin", "https://untrusted.example.test")
                .header("Access-Control-Request-Method", "GET"))
                .andExpect(status().isForbidden())
                .andExpect(header().doesNotExist("Access-Control-Allow-Origin"));
    }

    @Test void noteLibraryRevisionAndAccountIsolation() throws Exception {
        User first = account();
        User second = account();
        var notebook = Map.of("id", UUID.randomUUID().toString(),
                "name", "Course notes", "notes", java.util.List.of(
                    Map.of("id", UUID.randomUUID().toString(), "title", "Sample",
                        "content", "Test note", "updatedAt", "2026-01-01T00:00:00Z")));
        byte[] body = json.writeValueAsBytes(Map.of("revision", 0,
                "notebooks", java.util.List.of(notebook)));
        mvc.perform(put("/api/notes/library").header("Authorization", tokenFor(first))
                .contentType(MediaType.APPLICATION_JSON).content(body))
            .andExpect(status().isOk()).andExpect(jsonPath("$.revision").value(1));
        mvc.perform(put("/api/notes/library").header("Authorization", tokenFor(first))
                .contentType(MediaType.APPLICATION_JSON).content(body))
            .andExpect(status().isConflict());
        mvc.perform(get("/api/notes/library").header("Authorization", tokenFor(first)))
            .andExpect(status().isOk()).andExpect(jsonPath("$.notebooks[0].notes[0].content").value("Test note"));
        mvc.perform(get("/api/notes/library").header("Authorization", tokenFor(second)))
            .andExpect(status().isOk()).andExpect(jsonPath("$.notebooks.length()").value(0));
    }

    @Test void passwordRecoveryIsSingleUseAndRevokesOldSessions() throws Exception {
        User user = account();
        String email = user.getEmail();
        String previousToken = tokenFor(user);
        byte[] request = json.writeValueAsBytes(Map.of("email", email));
        String existingBody = mvc.perform(post("/api/auth/forgot-password")
                .contentType(MediaType.APPLICATION_JSON).content(request))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        String unknownBody = mvc.perform(post("/api/auth/forgot-password")
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", email()))))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(existingBody).isEqualTo(unknownBody);
        mvc.perform(post("/api/auth/forgot-password").contentType(MediaType.APPLICATION_JSON)
                .content(request)).andExpect(status().isOk());
        ArgumentCaptor<String> code = ArgumentCaptor.forClass(String.class);
        verify(mail).sendPasswordResetEmail(eq(email), code.capture());
        assertThat(code.getValue()).matches("[A-Za-z0-9_-]{32}");
        String wrongCode = "A".repeat(32).equals(code.getValue()) ? "B".repeat(32) : "A".repeat(32);
        String newPassword = "new-test-password";
        mvc.perform(post("/api/auth/reset-password").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", email, "code", wrongCode, "password", newPassword))))
                .andExpect(status().isBadRequest());
        byte[] reset = json.writeValueAsBytes(Map.of("email", email, "code", code.getValue(), "password", newPassword));
        mvc.perform(post("/api/auth/reset-password").contentType(MediaType.APPLICATION_JSON)
                .content(reset)).andExpect(status().isOk());
        mvc.perform(post("/api/auth/reset-password").contentType(MediaType.APPLICATION_JSON)
                .content(reset)).andExpect(status().isBadRequest());
        mvc.perform(get("/api/tasks").header("Authorization", previousToken))
                .andExpect(status().isUnauthorized());
        mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", email, "password", TEST_PASSWORD))))
                .andExpect(status().isUnauthorized());
        mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", email, "password", newPassword))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.token").isNotEmpty());
    }

    @Test void failedRecoveryEmailDoesNotRevealAccountOrPermitReset() throws Exception {
        User user = account();
        ArgumentCaptor<String> code = ArgumentCaptor.forClass(String.class);
        doThrow(new MailSendException("Simulated mail failure"))
                .when(mail).sendPasswordResetEmail(eq(user.getEmail()), anyString());
        mvc.perform(post("/api/auth/forgot-password").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", user.getEmail()))))
                .andExpect(status().isOk());
        verify(mail).sendPasswordResetEmail(eq(user.getEmail()), code.capture());
        mvc.perform(post("/api/auth/reset-password").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", user.getEmail(), "code", code.getValue(),
                        "password", "new-test-password")))).andExpect(status().isBadRequest());
        assertThat(encoder.matches(TEST_PASSWORD, users.findByEmail(user.getEmail()).orElseThrow().getPassword())).isTrue();
    }
}

