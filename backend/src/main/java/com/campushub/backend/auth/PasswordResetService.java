package com.campushub.backend.auth;

import com.campushub.backend.email.EmailService;
import com.campushub.backend.user.User;
import com.campushub.backend.user.UserRepository;
import org.springframework.http.HttpStatus;
import org.springframework.mail.MailException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Locale;

@Service
public class PasswordResetService {
    private final UserRepository users;
    private final PasswordResetRepository resets;
    private final PasswordEncoder encoder;
    private final EmailService mail;
    private final SecureRandom random = new SecureRandom();

    public PasswordResetService(UserRepository users, PasswordResetRepository resets,
                                PasswordEncoder encoder, EmailService mail) {
        this.users = users;
        this.resets = resets;
        this.encoder = encoder;
        this.mail = mail;
    }

    private static String normalize(String email) {
        return email.trim().toLowerCase(Locale.ROOT);
    }

    private static String digest(String token) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(token.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    @Transactional
    public void request(String email) {
        // Lock the existing user row to serialize issuance and consumption,
        // including the first reset request for an account.
        User user = users.findByEmailForUpdate(normalize(email)).orElse(null);
        if (user == null) return;
        Instant now = Instant.now();
        PasswordReset reset = resets.findById(user.getId())
                .orElseGet(() -> new PasswordReset(user.getId()));
        if (reset.lastSentAt != null && now.isBefore(reset.lastSentAt.plusSeconds(60))) return;
        if (reset.windowStartedAt == null || !now.isBefore(reset.windowStartedAt.plusSeconds(86400))) {
            reset.windowStartedAt = now;
            reset.sendsInWindow = 0;
        }
        if (reset.sendsInWindow >= 5) return;
        byte[] bytes = new byte[24];
        random.nextBytes(bytes);
        String code = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        reset.tokenHash = digest(code);
        reset.expiresAt = now.plusSeconds(600);
        reset.lastSentAt = now;
        reset.sendsInWindow++;
        reset.attempts = 0;
        resets.saveAndFlush(reset);
        try {
            mail.sendPasswordResetEmail(user.getEmail(), code);
        } catch (MailException ex) {
            // Preserve cooldown, invalidate undelivered codes, and never disclose
            // whether an account exists via the response status or body.
            reset.invalidate();
            resets.save(reset);
        }
    }

    @Transactional(noRollbackFor = ResponseStatusException.class)
    public void reset(String email, String code, String password) {
        if (password.getBytes(StandardCharsets.UTF_8).length > 72) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid password length");
        }
        User user = users.findByEmailForUpdate(normalize(email)).orElse(null);
        if (user == null) throw invalid();
        PasswordReset reset = resets.findById(user.getId()).orElse(null);
        if (reset == null || reset.tokenHash == null || reset.expiresAt == null
                || !Instant.now().isBefore(reset.expiresAt) || reset.attempts >= 5) throw invalid();
        if (!MessageDigest.isEqual(reset.tokenHash.getBytes(StandardCharsets.US_ASCII),
                digest(code).getBytes(StandardCharsets.US_ASCII))) {
            reset.attempts++;
            if (reset.attempts >= 5) reset.invalidate();
            resets.save(reset);
            throw invalid();
        }
        user.setPassword(encoder.encode(password));
        users.saveAndFlush(user);
        reset.invalidate();
        resets.save(reset);
    }

    private static ResponseStatusException invalid() {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid or expired reset code");
    }
}
