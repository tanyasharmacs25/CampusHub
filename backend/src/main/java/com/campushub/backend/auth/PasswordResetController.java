package com.campushub.backend.auth;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.web.bind.annotation.*;
import java.util.Map;

@RestController
@RequestMapping("/api/auth")
public class PasswordResetController {
    private final PasswordResetService service;

    public PasswordResetController(PasswordResetService service) { this.service = service; }

    public record ForgotRequest(@NotBlank @Email @Size(max = 254) String email) {}
    public record ResetRequest(@NotBlank @Email @Size(max = 254) String email,
                               @NotBlank @Pattern(regexp = "[A-Za-z0-9_-]{32}") String code,
                               @NotBlank @Size(min = 8, max = 72) String password) {}

    @PostMapping("/forgot-password")
    public Map<String, String> forgot(@Valid @RequestBody ForgotRequest request) {
        service.request(request.email());
        return Map.of("message", "If an account exists and delivery is available, a reset code will be sent.");
    }

    @PostMapping("/reset-password")
    public Map<String, String> reset(@Valid @RequestBody ResetRequest request) {
        service.reset(request.email(), request.code(), request.password());
        return Map.of("message", "Password updated. Sign in again.");
    }
}
