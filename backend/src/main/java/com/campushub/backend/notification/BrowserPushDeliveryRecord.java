package com.campushub.backend.notification;

import jakarta.persistence.*;
import java.time.Instant;

@Entity
@Table(
    name = "browser_push_deliveries",
    indexes = @Index(
        name = "idx_push_delivery_device",
        columnList = "subscription_id,created_at"
    )
)
public class BrowserPushDeliveryRecord {

    @Id
    @Column(name = "delivery_id", length = 64)
    private String id;

    @Column(name = "subscription_id", nullable = false, length = 43)
    private String subscriptionId;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    @Column(nullable = false, length = 24)
    private String status;

    public BrowserPushDeliveryRecord() {
    }
}
