package com.campushub.backend.notification;

import com.campushub.backend.email.EmailService;
import com.campushub.backend.task.Task;
import com.campushub.backend.task.TaskRepository;
import com.campushub.backend.study.StudySession;
import com.campushub.backend.study.StudySessionRepository;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;

import java.time.Instant;

@Configuration(proxyBeanMethods = false)
@EnableScheduling
@ConditionalOnProperty(
    prefix = "campushub.reminders",
    name = "enabled",
    havingValue = "true"
)
public class ReminderScheduler {

    private static final Logger log =
            LoggerFactory.getLogger(ReminderScheduler.class);

    private final NotificationPreferenceRepository preferences;
    private final TaskRepository tasks;
    private final StudySessionRepository sessions;
    private final ReminderDeliveryService deliveryService;
    private final EmailService emailService;

    public ReminderScheduler(
            NotificationPreferenceRepository preferences,
            TaskRepository tasks,
            StudySessionRepository sessions,
            ReminderDeliveryService deliveryService,
            EmailService emailService) {

        this.preferences = preferences;
        this.tasks = tasks;
        this.sessions = sessions;
        this.deliveryService = deliveryService;
        this.emailService = emailService;
    }

    @Scheduled(fixedDelay = 60000, initialDelay = 15000)
    public void sendReminders() {

        int attempted = 0;

        Instant now = Instant.now();

        for (NotificationPreference settings :
                preferences.findByTaskEmailEnabledTrue()) {

            for (Task task :
                    tasks.findByUserIdOrderByIdAsc(
                            settings.getUserId())) {

                if (attempted >= 10) {
                    return;
                }

                if (ReminderDeliveryService.taskCandidate(
                        task, settings, now) != null) {

                    if (send(
                            settings.getUserId(),
                            task.getId(),
                            "TASK")) {

                        attempted++;
                    }
                }
            }
        }

        for (NotificationPreference settings :
                preferences.findByStudyEmailEnabledTrue()) {

            for (StudySession session :
                    sessions.findByUserIdOrderByIdAsc(
                            settings.getUserId())) {

                if (attempted >= 10) {
                    return;
                }

                if (ReminderDeliveryService.studyCandidate(
                        session, settings, now) != null) {

                    if (send(
                            settings.getUserId(),
                            session.getId(),
                            "STUDY")) {

                        attempted++;
                    }
                }
            }
        }
    }

    private boolean send(
            Long userId,
            Long itemId,
            String type) {

        var result = deliveryService.claim(
                userId, itemId, type);

        if (result.isEmpty()) {
            return false;
        }

        var claim = result.get();

        boolean sent = false;

        try {

            emailService.sendReminderEmail(
                claim.email(),
                claim.title(),
                claim.timeLabel()
            );

            sent = true;

            log.info("CampusHub reminder submitted: {}", type);

        } catch (RuntimeException exception) {

            log.warn("CampusHub reminder delivery failed: {}", type);

        } finally {

            deliveryService.finish(claim.key(), sent);
        }

        return true;
    }
}
