package com.campushub.backend.notification;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;

@Repository
public interface BrowserPushSubscriptionRepository
        extends JpaRepository<BrowserPushSubscription, String> {

    List<BrowserPushSubscription> findByUserId(Long userId);

    Optional<BrowserPushSubscription> findByIdAndUserId(
            String id, Long userId);

    long countByUserId(Long userId);
}
