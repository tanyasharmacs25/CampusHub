package com.campushub.backend.notification;

import jakarta.persistence.*;
import java.time.Instant;

@Entity
@Table(name = "notification_email_challenges")
public class NotificationEmailChallenge {

    @Id
    @Column(name = "user_id")
    Long userId;

    @Column(nullable = false, length = 254)
    String email;

    String otpHash;

    Instant expiresAt;

    Instant lastSentAt;

    Instant windowStartedAt;

    int attempts;

    int sendsInWindow;

    public NotificationEmailChallenge() {
    }

    public NotificationEmailChallenge(Long userId) {
        this.userId = userId;
    }
}
