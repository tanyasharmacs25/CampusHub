package com.campushub.backend.auth;

import com.campushub.backend.email.EmailService;
import com.campushub.backend.user.User;
import com.campushub.backend.user.UserRepository;

import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Locale;

@Service
public class EmailOtpService {

    private static final int OTP_EXPIRY_SECONDS = 300;
    private static final int RESEND_COOLDOWN_SECONDS = 60;
    private static final int MAX_ATTEMPTS = 5;

    private final SecureRandom random = new SecureRandom();

    private final EmailOtpRepository otpRepository;
    private final UserRepository userRepository;
    private final PasswordEncoder passwordEncoder;
    private final EmailService emailService;

    public EmailOtpService(
            EmailOtpRepository otpRepository,
            UserRepository userRepository,
            PasswordEncoder passwordEncoder,
            EmailService emailService) {

        this.otpRepository = otpRepository;
        this.userRepository = userRepository;
        this.passwordEncoder = passwordEncoder;
        this.emailService = emailService;
    }

    private String normalizeEmail(String email) {
        return email.trim().toLowerCase(Locale.ROOT);
    }

    private String generateOtp() {
        return String.format(
                Locale.ROOT,
                "%06d",
                random.nextInt(1000000)
        );
    }

    private void checkCooldown(EmailOtp pending) {

        if (pending.getLastSentAt() != null &&
                Instant.now().isBefore(
                    pending.getLastSentAt()
                        .plusSeconds(RESEND_COOLDOWN_SECONDS))) {

            throw new ResponseStatusException(
                    HttpStatus.TOO_MANY_REQUESTS,
                    "Please wait 60 seconds before requesting another OTP"
            );
        }
    }

    @Transactional
    public void startRegistration(RegisterRequest request) {

        String email = normalizeEmail(request.getEmail());

        if (userRepository.existsByEmail(email)) {
            throw new ResponseStatusException(
                    HttpStatus.CONFLICT,
                    "Email is already registered"
            );
        }

        if (request.getPassword()
                .getBytes(StandardCharsets.UTF_8).length > 72) {

            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Password must not exceed 72 bytes"
            );
        }

        EmailOtp pending = otpRepository
                .findForUpdate(email)
                .orElseGet(EmailOtp::new);

        checkCooldown(pending);

        pending.setEmail(email);
        pending.setName(request.getName().trim());
        pending.setPasswordHash(
                passwordEncoder.encode(request.getPassword())
        );

        issueOtp(pending);
    }

    private void issueOtp(EmailOtp pending) {

        String otp = generateOtp();
        Instant now = Instant.now();

        pending.setOtpHash(passwordEncoder.encode(otp));
        pending.setExpiresAt(
                now.plusSeconds(OTP_EXPIRY_SECONDS)
        );
        pending.setLastSentAt(now);
        pending.setAttempts(0);

        otpRepository.saveAndFlush(pending);

        emailService.sendOtpEmail(
                pending.getEmail(),
                otp
        );
    }

    @Transactional
    public void resendOtp(ResendOtpRequest request) {

        String email = normalizeEmail(request.getEmail());

        EmailOtp pending = otpRepository
                .findForUpdate(email)
                .orElseThrow(() -> new ResponseStatusException(
                        HttpStatus.NOT_FOUND,
                        "No pending registration found"
                ));

        if (userRepository.existsByEmail(email)) {
            throw new ResponseStatusException(
                    HttpStatus.CONFLICT,
                    "Email is already registered"
            );
        }

        checkCooldown(pending);

        issueOtp(pending);
    }

    @Transactional(noRollbackFor = ResponseStatusException.class)
    public User verifyOtp(VerifyOtpRequest request) {

        String email = normalizeEmail(request.getEmail());

        EmailOtp pending = otpRepository
                .findForUpdate(email)
                .orElseThrow(() -> new ResponseStatusException(
                        HttpStatus.NOT_FOUND,
                        "No pending registration found"
                ));

        if (!Instant.now().isBefore(pending.getExpiresAt())) {

            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "OTP expired. Please request a new OTP"
            );
        }

        if (pending.getAttempts() >= MAX_ATTEMPTS) {

            throw new ResponseStatusException(
                    HttpStatus.TOO_MANY_REQUESTS,
                    "Maximum attempts reached. Request a new OTP"
            );
        }

        if (!passwordEncoder.matches(
                request.getOtp(),
                pending.getOtpHash())) {

            pending.setAttempts(pending.getAttempts() + 1);

            otpRepository.save(pending);

            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Invalid OTP"
            );
        }

        if (userRepository.existsByEmail(email)) {

            throw new ResponseStatusException(
                    HttpStatus.CONFLICT,
                    "Email is already registered"
            );
        }

        User user = new User();

        user.setName(pending.getName());
        user.setEmail(email);
        user.setPassword(pending.getPasswordHash());

        User savedUser = userRepository.saveAndFlush(user);

        otpRepository.delete(pending);

        return savedUser;
    }
}
