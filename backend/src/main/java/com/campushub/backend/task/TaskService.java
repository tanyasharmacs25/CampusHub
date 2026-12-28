
package com.campushub.backend.task;

import com.campushub.backend.user.UserRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Locale;

@Service
public class TaskService {

    private final TaskRepository taskRepository;
    private final UserRepository userRepository;

    public TaskService(TaskRepository taskRepository,
                       UserRepository userRepository) {
        this.taskRepository = taskRepository;
        this.userRepository = userRepository;
    }

    private Long getUserId(String email) {
        return userRepository.findByEmail(email)
                .orElseThrow(() ->
                        new ResponseStatusException(
                                HttpStatus.UNAUTHORIZED))
                .getId();
    }

    public List<Task> getAll(String email) {
        return taskRepository.findByUserIdOrderByIdAsc(
                getUserId(email));
    }

    public Task getById(Long id, String email) {
        return taskRepository.findByIdAndUserId(
                        id, getUserId(email))
                .orElseThrow(() ->
                        new ResponseStatusException(
                                HttpStatus.NOT_FOUND,
                                "Task not found"));
    }

    @Transactional
    public Task create(Task task, String email) {
        task.setId(null);
        task.setUserId(getUserId(email));
        task.setPriority(
                normalizePriority(task.getPriority()));

        return taskRepository.save(task);
    }

    @Transactional
    public Task update(Long id, Task task,
                       String email) {

        Task existing = getById(id, email);

        existing.setName(task.getName());
        existing.setCompleted(task.isCompleted());
        existing.setPriority(
                normalizePriority(task.getPriority()));

        return taskRepository.save(existing);
    }

    @Transactional
    public void delete(Long id, String email) {
        Task task = getById(id, email);
        taskRepository.delete(task);
    }

    private String normalizePriority(String priority) {
        if (priority == null || priority.isBlank()) {
            return "medium";
        }

        return priority.toLowerCase(Locale.ROOT);
    }
}
