package com.campushub.backend.notification;

import java.time.LocalTime;

public record NotificationPreferenceResponse(
    boolean taskEmailEnabled,
    boolean studyEmailEnabled,
    String timeZone,
    LocalTime taskReminderTime,
    int studyLeadMinutes,
    boolean emailVerified
) {
}
