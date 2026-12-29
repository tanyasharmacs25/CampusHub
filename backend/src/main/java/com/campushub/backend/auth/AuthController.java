package com.campushub.backend.auth;

import com.campushub.backend.user.User;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.mail.MailException;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/auth")
public class AuthController {

    private final AuthService authService;
    private final JwtService jwtService;
    private final EmailOtpService emailOtpService;

    public AuthController(
            AuthService authService,
            JwtService jwtService,
            EmailOtpService emailOtpService) {

        this.authService = authService;
        this.jwtService = jwtService;
        this.emailOtpService = emailOtpService;
    }

    // Mail transport failures must never be mistaken for a verified registration.
    @ExceptionHandler(MailException.class)
    public ResponseEntity<Map<String, String>> emailUnavailable() {
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                .body(Map.of("message", "Email delivery is temporarily unavailable. Try again later."));
    }

    @PostMapping("/register")
    public ResponseEntity<Map<String, Object>> register(
            @Valid @RequestBody RegisterRequest request) {

        emailOtpService.startRegistration(request);

        return ResponseEntity.ok(Map.of(
                "message", "OTP sent to your email",
                "email", request.getEmail().trim(),
                "requiresVerification", true,
                "expiresIn", 300,
                "resendAfter", 60
        ));
    }

    @PostMapping("/verify-otp")
    public ResponseEntity<Map<String, Object>> verifyOtp(
            @Valid @RequestBody VerifyOtpRequest request) {

        User user = emailOtpService.verifyOtp(request);

        return ResponseEntity.status(HttpStatus.CREATED)
                .body(Map.of(
                    "message", "Email verified successfully",
                    "id", user.getId(),
                    "name", user.getName(),
                    "email", user.getEmail(),
                    "verified", true
                ));
    }

    @PostMapping("/resend-otp")
    public ResponseEntity<Map<String, Object>> resendOtp(
            @Valid @RequestBody ResendOtpRequest request) {

        emailOtpService.resendOtp(request);

        return ResponseEntity.ok(Map.of(
                "message", "New OTP sent successfully",
                "expiresIn", 300,
                "resendAfter", 60
        ));
    }

    @PostMapping("/login")
    public ResponseEntity<Map<String, Object>> login(
            @Valid @RequestBody LoginRequest request) {

        User user = authService.login(request);

        String token = jwtService.generateToken(user);

        return ResponseEntity.ok(Map.of(
                "id", user.getId(),
                "name", user.getName(),
                "email", user.getEmail(),
                "token", token
        ));
    }
}
