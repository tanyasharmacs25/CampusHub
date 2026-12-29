package com.campushub.backend.notification;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;

import org.springframework.web.bind.annotation.*;

import java.security.Principal;
import java.util.Map;

@RestController
@RequestMapping("/api/notifications/email-verification")
public class NotificationEmailVerificationController {

    private final NotificationEmailVerificationService service;

    public NotificationEmailVerificationController(
            NotificationEmailVerificationService service) {

        this.service = service;
    }

    public record CodeRequest(
            @NotBlank
            @Pattern(regexp = "[0-9]{6}")
            String otp
    ) {
    }

    @PostMapping("/send")
    public Map<String, Object> send(Principal principal) {
        return service.sendCode(principal.getName());
    }

    @PostMapping("/verify")
    public Map<String, Object> verify(
            Principal principal,
            @Valid @RequestBody CodeRequest request) {

        return service.verifyCode(
                principal.getName(),
                request.otp()
        );
    }
}
