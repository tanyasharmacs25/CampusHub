package com.campushub.backend.notification;

import jakarta.persistence.*;
import java.time.Instant;
import java.time.LocalTime;

@Entity
@Table(name = "notification_preferences")
public class NotificationPreference {

    @Id
    @Column(name = "user_id")
    private Long userId;

    @Column(nullable = false)
    private boolean taskEmailEnabled = false;

    @Column(nullable = false)
    private boolean studyEmailEnabled = false;

    @Column(nullable = false, length = 64)
    private String timeZone = "Asia/Kolkata";

    @Column(nullable = false)
    private LocalTime taskReminderTime = LocalTime.of(9, 0);

    @Column(nullable = false)
    private int studyLeadMinutes = 15;

    @Column(length = 254)
    private String confirmedEmail;

    private Instant confirmedAt;

    @Version
    private Long version;

    public NotificationPreference() {
    }

    public NotificationPreference(Long userId) {
        this.userId = userId;
    }

    public Long getUserId() {
        return userId;
    }

    public boolean isTaskEmailEnabled() {
        return taskEmailEnabled;
    }

    public void setTaskEmailEnabled(boolean value) {
        this.taskEmailEnabled = value;
    }

    public boolean isStudyEmailEnabled() {
        return studyEmailEnabled;
    }

    public void setStudyEmailEnabled(boolean value) {
        this.studyEmailEnabled = value;
    }

    public String getTimeZone() {
        return timeZone;
    }

    public void setTimeZone(String timeZone) {
        this.timeZone = timeZone;
    }

    public LocalTime getTaskReminderTime() {
        return taskReminderTime;
    }

    public void setTaskReminderTime(LocalTime time) {
        this.taskReminderTime = time;
    }

    public int getStudyLeadMinutes() {
        return studyLeadMinutes;
    }

    public void setStudyLeadMinutes(int minutes) {
        this.studyLeadMinutes = minutes;
    }

    public boolean isEmailConfirmed(String email) {
        return confirmedAt != null &&
               email != null &&
               email.equalsIgnoreCase(confirmedEmail);
    }

    public void confirmEmail(String email) {
        this.confirmedEmail = email;
        this.confirmedAt = Instant.now();
    }
}
