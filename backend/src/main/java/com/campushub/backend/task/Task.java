package com.campushub.backend.task;

import com.fasterxml.jackson.annotation.JsonIgnore;
import jakarta.persistence.*;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import java.time.LocalDate;
import java.time.LocalDateTime;

@Entity
@Table(name = "tasks")
public class Task {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @NotBlank(message = "Task name is required")
    @Column(nullable = false)
    private String name;

    private boolean completed;
    @Pattern(regexp = "(?i)low|medium|high")
    private String priority = "medium";

    @JsonIgnore
    @Column(name = "user_id", nullable = false)
    private Long userId;

    @Column(length = 40)
    private String category;

    @Column(name = "due_date")
    private LocalDate dueDate;

    @Column(name = "in_progress", nullable = false)
    private boolean inProgress;

    // All timestamps are UTC. REST responses include a Z timezone suffix.
    @Column(name = "created_at")
    private LocalDateTime createdAt;
    @Column(name = "completed_at")
    private LocalDateTime completedAt;

    @Column(name = "metadata_migrated", nullable = false)
    private boolean metadataMigrated;

    @Version
    @Column(name = "task_version", nullable = false)
    private Long version;

    public Task() {}
    public Task(Long id, String name, boolean completed, String priority) {
        this.id = id;
        this.name = name;
        this.completed = completed;
        this.priority = priority;
    }

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public String getName() { return name; }
    public void setName(String name) { this.name = name; }
    public boolean isCompleted() { return completed; }
    public void setCompleted(boolean completed) { this.completed = completed; }
    public String getPriority() { return priority; }
    public void setPriority(String priority) { this.priority = priority; }
    public Long getUserId() { return userId; }
    public void setUserId(Long userId) { this.userId = userId; }
    public String getCategory() { return category; }
    public void setCategory(String category) { this.category = category; }
    public LocalDate getDueDate() { return dueDate; }
    public void setDueDate(LocalDate dueDate) { this.dueDate = dueDate; }
    public boolean isInProgress() { return inProgress; }
    public void setInProgress(boolean inProgress) { this.inProgress = inProgress; }
    public LocalDateTime getCreatedAt() { return createdAt; }
    public void setCreatedAt(LocalDateTime createdAt) { this.createdAt = createdAt; }
    public LocalDateTime getCompletedAt() { return completedAt; }
    public void setCompletedAt(LocalDateTime completedAt) { this.completedAt = completedAt; }
    public boolean isMetadataMigrated() { return metadataMigrated; }
    public void setMetadataMigrated(boolean metadataMigrated) { this.metadataMigrated = metadataMigrated; }
    public Long getVersion() { return version; }
}
