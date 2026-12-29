package com.campushub.backend.task;

/** Existing account-specific browser metadata, imported at most once per task. */
public record TaskMigrationRequest(
        Long id, String category, String dueDate, Boolean inProgress,
        String createdAt, String completedAt
) {}
