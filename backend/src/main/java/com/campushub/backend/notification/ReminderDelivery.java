package com.campushub.backend.notification;

import jakarta.persistence.*;
import java.time.Instant;

@Entity
@Table(
    name = "reminder_deliveries",
    indexes = @Index(
        name = "idx_reminder_user_created",
        columnList = "user_id,created_at"
    )
)
public class ReminderDelivery {

    @Id
    @Column(name = "delivery_key", length = 180)
    String key;

    @Column(name = "user_id", nullable = false)
    Long userId;

    @Column(nullable = false, length = 20)
    String reminderType;

    @Column(nullable = false)
    Long itemId;

    @Column(nullable = false)
    Instant scheduledFor;

    @Column(name = "created_at", nullable = false)
    Instant createdAt;

    @Column(nullable = false, length = 16)
    String status;

    Instant finishedAt;

    public ReminderDelivery() {
    }
}
