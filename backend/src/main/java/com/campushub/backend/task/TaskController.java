package com.campushub.backend.task;

import jakarta.persistence.OptimisticLockException;
import jakarta.validation.Valid;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.security.Principal;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/tasks")
@CrossOrigin(origins = "*")
public class TaskController {
    private final TaskService service;

    public TaskController(TaskService service) {
        this.service = service;
    }

    @GetMapping
    public List<TaskResponse> getAll(Principal principal) {
        return service.getAll(principal.getName()).stream().map(TaskResponse::from).toList();
    }

    @GetMapping("/sync-version")
    public Map<String, Integer> syncVersion() { return Map.of("version", 2); }

    @GetMapping("/{id}")
    public TaskResponse getById(@PathVariable Long id, Principal principal) {
        return TaskResponse.from(service.getById(id, principal.getName()));
    }

    @PostMapping
    public ResponseEntity<TaskResponse> create(@Valid @RequestBody TaskRequest task, Principal principal) {
        TaskResponse saved = TaskResponse.from(service.create(task, principal.getName()));
        return ResponseEntity.status(HttpStatus.CREATED).body(saved);
    }

    @PutMapping("/{id}")
    public TaskResponse update(@PathVariable Long id, @Valid @RequestBody TaskRequest task, Principal principal) {
        return TaskResponse.from(service.update(id, task, principal.getName()));
    }

    @PutMapping("/metadata/migrate")
    public List<TaskResponse> migrate(@RequestBody List<TaskMigrationRequest> requests, Principal principal) {
        return service.migrateMetadata(requests, principal.getName()).stream().map(TaskResponse::from).toList();
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable Long id,
                                       @RequestParam(name = "version", required = false) Long version, Principal principal) {
        service.delete(id, version, principal.getName());
        return ResponseEntity.noContent().build();
    }

    @ExceptionHandler({OptimisticLockException.class, OptimisticLockingFailureException.class})
    public ResponseEntity<Void> concurrentChange(RuntimeException exception) {
        return ResponseEntity.status(HttpStatus.CONFLICT).build();
    }
}
