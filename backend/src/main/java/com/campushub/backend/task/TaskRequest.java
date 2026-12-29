package com.campushub.backend.task;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/**
 * Null extra fields mean "not supplied" on update (for older clients).
 * The new client sends an empty string to deliberately clear a date/category.
 * History may be supplied on backup restore, not on normal updates.
 */
public record TaskRequest(
        @NotBlank(message = "Task name is required") @Size(max = 255) String name,
        Boolean completed,
        @Pattern(regexp = "(?i)low|medium|high") String priority,
        @Size(max = 40) String category,
        String dueDate,
        Boolean inProgress,
        Long version,
        Boolean preserveHistory,
        String createdAt,
        String completedAt
) {}
