package com.campushub.backend.notification;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.time.Instant;

@Repository
public interface ReminderDeliveryRepository
        extends JpaRepository<ReminderDelivery, String> {

    long countByUserIdAndCreatedAtGreaterThanEqual(
            Long userId,
            Instant createdAt
    );
}
