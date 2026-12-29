package com.campushub.backend.notification;

import com.campushub.backend.email.EmailService;
import com.campushub.backend.user.User;
import com.campushub.backend.user.UserRepository;

import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;

import org.springframework.http.HttpStatus;
import org.springframework.mail.MailException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.security.SecureRandom;
import java.time.Instant;
import java.util.Locale;
import java.util.Map;

@Service
public class NotificationEmailVerificationService {

    private final NotificationEmailChallengeRepository challenges;
    private final NotificationPreferenceRepository preferences;
    private final UserRepository users;
    private final PasswordEncoder encoder;
    private final EmailService emailService;
    private final EntityManager entityManager;

    private final SecureRandom random = new SecureRandom();

    public NotificationEmailVerificationService(
            NotificationEmailChallengeRepository challenges,
            NotificationPreferenceRepository preferences,
            UserRepository users,
            PasswordEncoder encoder,
            EmailService emailService,
            EntityManager entityManager) {

        this.challenges = challenges;
        this.preferences = preferences;
        this.users = users;
        this.encoder = encoder;
        this.emailService = emailService;
        this.entityManager = entityManager;
    }

    private User lockedUser(String email) {

        User user = users.findByEmail(email)
                .orElseThrow(() -> new ResponseStatusException(
                        HttpStatus.UNAUTHORIZED));

        entityManager.lock(user, LockModeType.PESSIMISTIC_WRITE);

        return user;
    }

    @Transactional(noRollbackFor = ResponseStatusException.class)
    public Map<String, Object> sendCode(String email) {

        User user = lockedUser(email);

        NotificationPreference settings =
                preferences.findById(user.getId())
                        .orElseGet(() ->
                                new NotificationPreference(user.getId()));

        if (settings.isEmailConfirmed(user.getEmail())) {
            return Map.of("verified", true);
        }

        NotificationEmailChallenge challenge =
                challenges.findById(user.getId())
                        .orElseGet(() ->
                                new NotificationEmailChallenge(user.getId()));

        Instant now = Instant.now();

        if (challenge.lastSentAt != null &&
            now.isBefore(challenge.lastSentAt.plusSeconds(60))) {

            throw new ResponseStatusException(
                    HttpStatus.TOO_MANY_REQUESTS,
                    "Wait 60 seconds before requesting another code");
        }

        if (challenge.windowStartedAt == null ||
            !now.isBefore(
                challenge.windowStartedAt.plusSeconds(86400))) {

            challenge.windowStartedAt = now;
            challenge.sendsInWindow = 0;
        }

        if (challenge.sendsInWindow >= 5) {
            throw new ResponseStatusException(
                    HttpStatus.TOO_MANY_REQUESTS,
                    "Daily verification limit reached");
        }

        String otp = String.format(
                Locale.ROOT, "%06d", random.nextInt(1000000));

        challenge.email = user.getEmail();
        challenge.otpHash = encoder.encode(otp);
        challenge.expiresAt = now.plusSeconds(300);
        challenge.lastSentAt = now;
        challenge.attempts = 0;
        challenge.sendsInWindow++;

        challenges.saveAndFlush(challenge);

        try {

            emailService.sendEmail(
                user.getEmail(),
                "CampusHub - Enable Email Reminders",
                "Your verification code is: " + otp +
                "\n\nThis code expires in 5 minutes." +
                "\nDo not share this code.");

        } catch (MailException exception) {

            throw new ResponseStatusException(
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "Email delivery temporarily unavailable");
        }

        return Map.of(
                "message", "Verification code sent",
                "expiresIn", 300,
                "resendAfter", 60
        );
    }

    @Transactional(noRollbackFor = ResponseStatusException.class)
    public Map<String, Object> verifyCode(
            String email, String otp) {

        User user = lockedUser(email);

        NotificationPreference settings =
                preferences.findById(user.getId())
                        .orElseGet(() ->
                                new NotificationPreference(user.getId()));

        if (settings.isEmailConfirmed(user.getEmail())) {
            return Map.of("verified", true);
        }

        NotificationEmailChallenge challenge =
                challenges.findById(user.getId())
                        .orElseThrow(() ->
                                new ResponseStatusException(
                                        HttpStatus.NOT_FOUND,
                                        "Request a verification code first"));

        if (challenge.otpHash == null ||
            challenge.expiresAt == null ||
            !challenge.email.equals(user.getEmail()) ||
            !Instant.now().isBefore(challenge.expiresAt)) {

            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Verification code expired");
        }

        if (challenge.attempts >= 5) {

            throw new ResponseStatusException(
                    HttpStatus.TOO_MANY_REQUESTS,
                    "Maximum attempts reached");
        }

        if (!encoder.matches(otp, challenge.otpHash)) {

            challenge.attempts++;

            challenges.saveAndFlush(challenge);

            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Invalid verification code");
        }

        settings.confirmEmail(user.getEmail());
        preferences.saveAndFlush(settings);

        challenge.otpHash = null;
        challenge.expiresAt = null;

        challenges.saveAndFlush(challenge);

        return Map.of(
                "verified", true,
                "message", "Email confirmed for reminders"
        );
    }
}
