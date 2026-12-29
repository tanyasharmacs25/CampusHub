package com.campushub.backend.notification;

import com.campushub.backend.user.User;
import com.campushub.backend.user.UserRepository;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.time.ZoneId;

@Service
public class NotificationPreferenceService {

    private final NotificationPreferenceRepository repository;
    private final UserRepository userRepository;

    public NotificationPreferenceService(
            NotificationPreferenceRepository repository,
            UserRepository userRepository) {

        this.repository = repository;
        this.userRepository = userRepository;
    }

    private User getUser(String email) {

        if (email == null) {
            throw new ResponseStatusException(
                    HttpStatus.UNAUTHORIZED
            );
        }

        return userRepository.findByEmail(email)
                .orElseThrow(() ->
                        new ResponseStatusException(
                                HttpStatus.UNAUTHORIZED));
    }

    private NotificationPreferenceResponse response(
            NotificationPreference settings,
            User user) {

        return new NotificationPreferenceResponse(
                settings.isTaskEmailEnabled(),
                settings.isStudyEmailEnabled(),
                settings.getTimeZone(),
                settings.getTaskReminderTime(),
                settings.getStudyLeadMinutes(),
                settings.isEmailConfirmed(user.getEmail())
        );
    }

    @Transactional(readOnly = true)
    public NotificationPreferenceResponse get(String email) {

        User user = getUser(email);

        NotificationPreference settings =
                repository.findById(user.getId())
                        .orElseGet(() ->
                                new NotificationPreference(user.getId()));

        return response(settings, user);
    }

    @Transactional
    public NotificationPreferenceResponse update(
            String email,
            NotificationPreferenceRequest request) {

        User user = getUser(email);

        NotificationPreference settings =
                repository.findById(user.getId())
                        .orElseGet(() ->
                                new NotificationPreference(user.getId()));

        String zone = request.timeZone().trim();

        if (!ZoneId.getAvailableZoneIds().contains(zone)) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Invalid time zone"
            );
        }

        if ((request.taskEmailEnabled() ||
             request.studyEmailEnabled()) &&
             !settings.isEmailConfirmed(user.getEmail())) {

            throw new ResponseStatusException(
                    HttpStatus.FORBIDDEN,
                    "Verify your email before enabling reminders"
            );
        }

        settings.setTaskEmailEnabled(
                request.taskEmailEnabled());

        settings.setStudyEmailEnabled(
                request.studyEmailEnabled());

        settings.setTimeZone(zone);

        settings.setTaskReminderTime(
                request.taskReminderTime()
                        .withSecond(0)
                        .withNano(0));

        settings.setStudyLeadMinutes(
                request.studyLeadMinutes());

        return response(repository.saveAndFlush(settings), user);
    }
}
