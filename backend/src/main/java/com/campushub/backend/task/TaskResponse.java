package com.campushub.backend.task;

import java.time.LocalDateTime;
import java.time.ZoneOffset;

/** Explicit response prevents leaking the owning user's ID. */
public record TaskResponse(
        Long id, String name, boolean completed, String priority,
        String category, String dueDate, boolean inProgress,
        String createdAt, String completedAt, boolean metadataMigrated,
        Long version
) {
    private static String timestamp(LocalDateTime time) {
        return time == null ? null : time.toInstant(ZoneOffset.UTC).toString();
    }

    public static TaskResponse from(Task task) {
        return new TaskResponse(
                task.getId(), task.getName(), task.isCompleted(), task.getPriority(),
                task.getCategory() == null ? "" : task.getCategory(),
                task.getDueDate() == null ? "" : task.getDueDate().toString(),
                !task.isCompleted() && task.isInProgress(),
                timestamp(task.getCreatedAt()),
                task.isCompleted() ? timestamp(task.getCompletedAt()) : null,
                task.isMetadataMigrated(), task.getVersion());
    }
}
