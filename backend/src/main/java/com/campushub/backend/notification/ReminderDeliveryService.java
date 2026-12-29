package com.campushub.backend.notification;

import com.campushub.backend.task.Task;
import com.campushub.backend.task.TaskRepository;
import com.campushub.backend.study.StudySession;
import com.campushub.backend.study.StudySessionRepository;
import com.campushub.backend.user.User;
import com.campushub.backend.user.UserRepository;

import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.*;
import java.util.Optional;

@Service
public class ReminderDeliveryService {

    private final ReminderDeliveryRepository deliveries;
    private final NotificationPreferenceRepository preferences;
    private final UserRepository users;
    private final TaskRepository tasks;
    private final StudySessionRepository sessions;
    private final EntityManager entityManager;

    public ReminderDeliveryService(
            ReminderDeliveryRepository deliveries,
            NotificationPreferenceRepository preferences,
            UserRepository users,
            TaskRepository tasks,
            StudySessionRepository sessions,
            EntityManager entityManager) {

        this.deliveries = deliveries;
        this.preferences = preferences;
        this.users = users;
        this.tasks = tasks;
        this.sessions = sessions;
        this.entityManager = entityManager;
    }

    public record Candidate(
        String key,
        String title,
        String timeLabel,
        Instant scheduledFor
    ) {
    }

    public record Claim(
        String key,
        String email,
        String title,
        String timeLabel
    ) {
    }

    static Candidate taskCandidate(
            Task task,
            NotificationPreference settings,
            Instant now) {

        if (task.isCompleted() ||
            task.getDueDate() == null) {
            return null;
        }

        try {

            ZoneId zone = ZoneId.of(settings.getTimeZone());

            LocalDate due = task.getDueDate();

            if (!due.equals(now.atZone(zone).toLocalDate())) {
                return null;
            }

            Instant reminder = due
                    .atTime(settings.getTaskReminderTime())
                    .atZone(zone)
                    .toInstant();

            if (now.isBefore(reminder) ||
                !now.isBefore(reminder.plusSeconds(3600))) {
                return null;
            }

            return new Candidate(
                "task:" + settings.getUserId() +
                    ":" + task.getId() + ":" + due,

                "Task deadline: " + task.getName(),

                due + " (" + zone + ")",

                reminder
            );

        } catch (DateTimeException exception) {
            return null;
        }
    }

    static Candidate studyCandidate(
            StudySession session,
            NotificationPreference settings,
            Instant now) {

        if (session.isCompleted() ||
            session.getDate() == null ||
            session.getTime() == null) {
            return null;
        }

        try {

            ZoneId zone = ZoneId.of(settings.getTimeZone());

            LocalDateTime localStart = LocalDateTime.of(
                LocalDate.parse(session.getDate()),
                LocalTime.parse(session.getTime())
            );

            Instant start = localStart
                    .atZone(zone)
                    .toInstant();

            Instant reminder = start.minusSeconds(
                    settings.getStudyLeadMinutes() * 60L);

            if (now.isBefore(reminder) ||
                !now.isBefore(start)) {
                return null;
            }

            return new Candidate(
                "study:" + settings.getUserId() +
                    ":" + session.getId() + ":" + localStart,

                "Study session: " + session.getSubject(),

                localStart.toString().replace("T", " ") +
                    " (" + zone + ")",

                reminder
            );

        } catch (DateTimeException exception) {
            return null;
        }
    }

    @Transactional
    public Optional<Claim> claim(
            Long userId,
            Long itemId,
            String reminderType) {

        User user = users.findById(userId).orElse(null);

        if (user == null) {
            return Optional.empty();
        }

        entityManager.lock(
                user, LockModeType.PESSIMISTIC_WRITE);

        NotificationPreference settings =
                preferences.findById(userId).orElse(null);

        if (settings == null ||
            !settings.isEmailConfirmed(user.getEmail())) {
            return Optional.empty();
        }

        Instant now = Instant.now();

        long recent = deliveries
                .countByUserIdAndCreatedAtGreaterThanEqual(
                        userId,
                        now.minus(Duration.ofHours(24)));

        if (recent >= 10) {
            return Optional.empty();
        }

        Candidate candidate;

        if ("TASK".equals(reminderType)) {

            if (!settings.isTaskEmailEnabled()) {
                return Optional.empty();
            }

            Task task = tasks.findByIdAndUserId(
                    itemId, userId).orElse(null);

            candidate = task == null ? null :
                    taskCandidate(task, settings, now);

        } else if ("STUDY".equals(reminderType)) {

            if (!settings.isStudyEmailEnabled()) {
                return Optional.empty();
            }

            StudySession session = sessions
                    .findByIdAndUserId(itemId, userId)
                    .orElse(null);

            candidate = session == null ? null :
                    studyCandidate(session, settings, now);

        } else {
            return Optional.empty();
        }

        if (candidate == null ||
            deliveries.existsById(candidate.key())) {
            return Optional.empty();
        }

        ReminderDelivery delivery = new ReminderDelivery();

        delivery.key = candidate.key();
        delivery.userId = userId;
        delivery.itemId = itemId;
        delivery.reminderType = reminderType;
        delivery.scheduledFor = candidate.scheduledFor();
        delivery.createdAt = now;
        delivery.status = "CLAIMED";

        entityManager.persist(delivery);
        entityManager.flush();

        return Optional.of(new Claim(
                candidate.key(),
                user.getEmail(),
                candidate.title(),
                candidate.timeLabel()
        ));
    }

    @Transactional
    public void finish(String key, boolean sent) {

        deliveries.findById(key).ifPresent(delivery -> {

            if ("CLAIMED".equals(delivery.status)) {

                delivery.status = sent ? "SENT" : "FAILED";
                delivery.finishedAt = Instant.now();
            }
        });
    }
}
