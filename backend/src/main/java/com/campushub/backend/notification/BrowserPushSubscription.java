package com.campushub.backend.notification;

import jakarta.persistence.*;
import java.time.Instant;

@Entity
@Table(
    name = "browser_push_subscriptions",
    indexes = @Index(
        name = "idx_push_user",
        columnList = "user_id"
    )
)
public class BrowserPushSubscription {

    @Id
    @Column(length = 43)
    String id;

    @Column(name = "user_id", nullable = false)
    Long userId;

    @Column(nullable = false, length = 2048)
    String endpoint;

    @Column(nullable = false, length = 128)
    String p256dh;

    @Column(nullable = false, length = 64)
    String auth;

    @Column(nullable = false)
    Instant createdAt;

    @Version
    Long version;

    public BrowserPushSubscription() {
    }
}
