package com.campushub.backend.notification;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;

@Repository
public interface NotificationPreferenceRepository
        extends JpaRepository<NotificationPreference, Long> {

    List<NotificationPreference> findByTaskEmailEnabledTrue();

    List<NotificationPreference> findByStudyEmailEnabledTrue();
}
