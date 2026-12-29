package com.campushub.backend.notification;

import com.campushub.backend.task.Task;
import com.campushub.backend.task.TaskRepository;
import com.campushub.backend.study.StudySession;
import com.campushub.backend.study.StudySessionRepository;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.dao.DuplicateKeyException;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.sql.Timestamp;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.Objects;

@Configuration(proxyBeanMethods = false)
@EnableScheduling
@ConditionalOnProperty(
    name = "campushub.push.enabled",
    havingValue = "true"
)
public class BrowserPushReminderScheduler {

    private static final Logger log =
            LoggerFactory.getLogger(
                    BrowserPushReminderScheduler.class
            );

    private final BrowserPushSubscriptionRepository subscriptions;
    private final NotificationPreferenceRepository preferences;
    private final TaskRepository tasks;
    private final StudySessionRepository sessions;
    private final BrowserPushDeliveryService delivery;
    private final JdbcTemplate jdbc;

    public BrowserPushReminderScheduler(
            BrowserPushSubscriptionRepository subscriptions,
            NotificationPreferenceRepository preferences,
            TaskRepository tasks,
            StudySessionRepository sessions,
            BrowserPushDeliveryService delivery,
            JdbcTemplate jdbc) {

        this.subscriptions = subscriptions;
        this.preferences = preferences;
        this.tasks = tasks;
        this.sessions = sessions;
        this.delivery = delivery;
        this.jdbc = jdbc;
    }

    @Scheduled(
        fixedDelay = 60000,
        initialDelay = 15000
    )
    public void sendReminders() {

        if (!delivery.isConfigured()) {
            return;
        }

        Instant now = Instant.now();

        for (BrowserPushSubscription subscription
                : subscriptions.findAll()) {

            try {
                processSubscription(subscription, now);

            } catch (RuntimeException e) {
                log.warn(
                    "Push scheduler error: {}",
                    e.getClass().getSimpleName()
                );
            }
        }
    }

    private void processSubscription(
            BrowserPushSubscription subscription,
            Instant now) {

        Long userId = subscription.userId;

        NotificationPreference preference =
                preferences.findById(userId)
                        .orElseGet(NotificationPreference::new);

        for (Task task :
                tasks.findByUserIdOrderByIdAsc(userId)) {

            var candidate =
                    ReminderDeliveryService.taskCandidate(
                            task,
                            preference,
                            now
                    );

            if (!deliver(subscription, candidate)) {
                return;
            }
        }

        for (StudySession session :
                sessions.findByUserIdOrderByIdAsc(userId)) {

            var candidate =
                    ReminderDeliveryService.studyCandidate(
                            session,
                            preference,
                            now
                    );

            if (!deliver(subscription, candidate)) {
                return;
            }
        }
    }

    private boolean deliver(
            BrowserPushSubscription subscription,
            ReminderDeliveryService.Candidate candidate) {

        if (candidate == null) {
            return true;
        }

        BrowserPushSubscription current =
                subscriptions.findByIdAndUserId(
                        subscription.id,
                        subscription.userId
                ).orElse(null);

        if (current == null) {
            return false;
        }

        Instant now = Instant.now();

        Long recentCount = jdbc.queryForObject(
                """
                SELECT COUNT(*)
                FROM browser_push_deliveries
                WHERE subscription_id = ?
                AND created_at >= ?
                """,
                Long.class,
                current.id,
                Timestamp.from(
                        now.minus(24, ChronoUnit.HOURS)
                )
        );

        if (recentCount != null && recentCount >= 10) {
            return false;
        }

        String deliveryId = hash(
                current.id + ":" + candidate.key()
        );

        try {
            jdbc.update(
                    """
                    INSERT INTO browser_push_deliveries
                    (delivery_id, subscription_id,
                     created_at, status)
                    VALUES (?, ?, ?, ?)
                    """,
                    deliveryId,
                    current.id,
                    Timestamp.from(now),
                    "CLAIMED"
            );

        } catch (DuplicateKeyException e) {
            return true;
        }

        BrowserPushDeliveryService.Result result =
                delivery.send(current);

        jdbc.update(
                """
                UPDATE browser_push_deliveries
                SET status = ?
                WHERE delivery_id = ?
                """,
                result.name(),
                deliveryId
        );

        if (result ==
                BrowserPushDeliveryService.Result.EXPIRED) {

            subscriptions.findByIdAndUserId(
                    current.id,
                    current.userId
            ).filter(saved ->
                    Objects.equals(saved.version, current.version)
                    && Objects.equals(saved.createdAt, current.createdAt)
            ).ifPresent(subscriptions::delete);

            return false;
        }

        return result !=
                BrowserPushDeliveryService.Result.NOT_CONFIGURED;
    }

    @Scheduled(
        fixedDelay = 3600000,
        initialDelay = 60000
    )
    public void cleanupHistory() {

        jdbc.update(
                """
                DELETE FROM browser_push_deliveries
                WHERE created_at < ?
                """,
                Timestamp.from(
                    Instant.now().minus(14, ChronoUnit.DAYS)
                )
        );
    }

    private String hash(String value) {
        try {
            return HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256")
                            .digest(value.getBytes(
                                    StandardCharsets.UTF_8
                            ))
            );
        } catch (Exception e) {
            throw new IllegalStateException(
                    "Unable to create delivery ID", e
            );
        }
    }
}
