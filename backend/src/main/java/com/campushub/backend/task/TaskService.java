package com.campushub.backend.task;

import com.campushub.backend.user.UserRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Set;

@Service
public class TaskService {
    private final TaskRepository taskRepository;
    private final UserRepository userRepository;

    public TaskService(TaskRepository taskRepository, UserRepository userRepository) {
        this.taskRepository = taskRepository;
        this.userRepository = userRepository;
    }

    private Long getUserId(String email) {
        if (email == null) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED);
        return userRepository.findByEmail(email)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED))
                .getId();
    }

    public List<Task> getAll(String email) {
        return taskRepository.findByUserIdOrderByIdAsc(getUserId(email));
    }

    private Task ownedTask(Long id, Long userId) {
        return taskRepository.findByIdAndUserId(id, userId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Task not found"));
    }

    public Task getById(Long id, String email) {
        return ownedTask(id, getUserId(email));
    }

    @Transactional
    public Task create(TaskRequest request, String email) {
        validateRequest(request);
        Task task = new Task();
        task.setUserId(getUserId(email));  // Derived only from authenticated principal.
        task.setName(request.name().trim());
        task.setPriority(normalizePriority(request.priority()));
        task.setCompleted(Boolean.TRUE.equals(request.completed()));
        applyExtras(task, request);
        LocalDateTime now = nowUtc();
        if (Boolean.TRUE.equals(request.preserveHistory())) {
            task.setCreatedAt(parseTimestamp(request.createdAt()));
            task.setCompletedAt(task.isCompleted() ? parseTimestamp(request.completedAt()) : null);
            task.setMetadataMigrated(true);
        } else {
            task.setCreatedAt(now);
            task.setCompletedAt(task.isCompleted() ? now : null);
        }
        return taskRepository.saveAndFlush(task);
    }

    @Transactional
    public Task update(Long id, TaskRequest request, String email) {
        validateRequest(request);
        Task existing = getById(id, email);
        if (request.version() == null && (request.category() != null || request.dueDate() != null || request.inProgress() != null))
            throw bad("Task version required for metadata updates.");
        checkVersion(existing, request.version());

        boolean wasCompleted = existing.isCompleted();
        existing.setName(request.name().trim());
        if (request.completed() != null) existing.setCompleted(request.completed());
        if (request.priority() != null) existing.setPriority(normalizePriority(request.priority()));
        applyExtras(existing, request);

        if (!existing.isCompleted()) {
            existing.setCompletedAt(null);
        } else if (!wasCompleted) {
            existing.setCompletedAt(nowUtc());
        }
        // A completed legacy task with no recorded completion time stays unknown.
        return taskRepository.saveAndFlush(existing);
    }

    @Transactional
    public void delete(Long id, Long version, String email) {
        Task task = getById(id, email);
        checkVersion(task, version);
        taskRepository.delete(task);
        taskRepository.flush();
    }

    /**
     * Import only metadata on not-yet-migrated tasks. Does not accept any
     * replacement name, priority, completed status, task owner or task ID.
     * Every ID is looked up with the authenticated user's ID.
     * JPA optimistic locking protects concurrent updates and duplicate migration.
     */
    @Transactional
    public List<Task> migrateMetadata(List<TaskMigrationRequest> requests, String email) {
        Long userId = getUserId(email);
        if (requests == null || requests.size() > 100)
            throw bad("Migrate at most 100 tasks at once.");
        Set<Long> uniqueIds = new HashSet<>();
        List<Task> updated = new ArrayList<>();
        for (TaskMigrationRequest request : requests) {
            if (request == null || request.id() == null || request.id() <= 0
                    || !uniqueIds.add(request.id())) throw bad("Invalid task migration ID.");
            Task current = ownedTask(request.id(), userId);
            // Never replace even an intentionally empty cloud category/deadline.
            if (!current.isMetadataMigrated()) {
                current.setCategory(parseCategory(request.category()));
                current.setDueDate(parseDate(request.dueDate()));
                current.setInProgress(!current.isCompleted() && Boolean.TRUE.equals(request.inProgress()));
                if (current.getCreatedAt() == null) current.setCreatedAt(parseTimestamp(request.createdAt()));
                if (current.isCompleted() && current.getCompletedAt() == null)
                    current.setCompletedAt(parseTimestamp(request.completedAt()));
                current.setMetadataMigrated(true);
                taskRepository.save(current);
            }
            updated.add(current);
        }
        taskRepository.flush();
        return updated;
    }

    private static void applyExtras(Task task, TaskRequest request) {
        if (request.category() != null) task.setCategory(parseCategory(request.category()));
        if (request.dueDate() != null) task.setDueDate(parseDate(request.dueDate()));
        if (request.inProgress() != null) task.setInProgress(request.inProgress());
        if (task.isCompleted()) task.setInProgress(false);
        if (request.category() != null || request.dueDate() != null || request.inProgress() != null)
            task.setMetadataMigrated(true);
    }

    private static void checkVersion(Task task, Long submittedVersion) {
        // Old frontend sends no version. Its basic-field updates remain compatible.
        // A modern client must supply a version whenever it changes extra fields.
        if (submittedVersion != null && !Objects.equals(task.getVersion(), submittedVersion))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Task changed on another device");
    }

    private static void validateRequest(TaskRequest request) {
        if (request == null || request.name() == null || request.name().isBlank()
                || request.name().length() > 255) throw bad("Enter a valid task name.");
        if (request.priority() != null && !request.priority().matches("(?i)low|medium|high"))
            throw bad("Enter a valid priority.");
        if (request.version() != null && request.version() < 0) throw bad("Invalid task version.");
        parseCategory(request.category());
        parseDate(request.dueDate());
    }

    private static String parseCategory(String category) {
        if (category == null || category.isBlank()) return null;
        if (category.length() > 40) throw bad("Category must be at most 40 characters.");
        return category.trim();
    }

    private static LocalDate parseDate(String date) {
        if (date == null || date.isEmpty()) return null;
        if (!date.matches("\\d{4}-\\d{2}-\\d{2}")) throw bad("Invalid task due date.");
        try {
            LocalDate result = LocalDate.parse(date);
            if (result.getYear() < 1000 || result.getYear() > 9999) throw new IllegalArgumentException();
            return result;
        } catch (RuntimeException e) { throw bad("Invalid task due date."); }
    }

    private static LocalDateTime parseTimestamp(String value) {
        if (value == null || value.isEmpty()) return null;
        if (value.length() > 40) throw bad("Invalid task history date.");
        try {
            LocalDateTime result = LocalDateTime.ofInstant(Instant.parse(value), ZoneOffset.UTC);
            if (result.getYear() < 1000 || result.getYear() > 9999) throw new IllegalArgumentException();
            return result.truncatedTo(ChronoUnit.MICROS);
        } catch (RuntimeException e) { throw bad("Invalid task history date."); }
    }

    private static LocalDateTime nowUtc() {
        return LocalDateTime.now(ZoneOffset.UTC).truncatedTo(ChronoUnit.MICROS);
    }

    private static String normalizePriority(String priority) {
        return priority == null ? "medium" : priority.toLowerCase(Locale.ROOT);
    }

    private static ResponseStatusException bad(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }
}
