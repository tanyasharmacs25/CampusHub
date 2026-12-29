package com.campushub.backend.auth;

import jakarta.persistence.*;
import java.time.Instant;

@Entity
@Table(name = "password_resets")
public class PasswordReset {
    @Id
    Long userId;
    @Column(length = 64)
    String tokenHash;
    Instant expiresAt;
    Instant lastSentAt;
    Instant windowStartedAt;
    @Column(nullable = false)
    int sendsInWindow;
    @Column(nullable = false)
    int attempts;

    protected PasswordReset() {}
    PasswordReset(Long userId) { this.userId = userId; }

    void invalidate() {
        tokenHash = null;
        expiresAt = null;
    }
}
