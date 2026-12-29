package com.campushub.backend.notification;

import jakarta.validation.constraints.*;
import java.time.LocalTime;

public record NotificationPreferenceRequest(

    @NotNull
    Boolean taskEmailEnabled,

    @NotNull
    Boolean studyEmailEnabled,

    @NotBlank
    @Size(max = 64)
    String timeZone,

    @NotNull
    LocalTime taskReminderTime,

    @NotNull
    @Min(5)
    @Max(120)
    Integer studyLeadMinutes

) {
}
