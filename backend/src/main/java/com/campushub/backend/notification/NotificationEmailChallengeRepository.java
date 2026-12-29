package com.campushub.backend.notification;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface NotificationEmailChallengeRepository
        extends JpaRepository<NotificationEmailChallenge, Long> {
}
