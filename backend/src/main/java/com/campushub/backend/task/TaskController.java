
package com.campushub.backend.task;

import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.security.Principal;
import java.util.List;

@RestController
@RequestMapping("/api/tasks")
@CrossOrigin(origins = "*")
public class TaskController {

    private final TaskService service;

    public TaskController(TaskService service) {
        this.service = service;
    }

    @GetMapping
    public List<Task> getAll(Principal principal) {
        return service.getAll(principal.getName());
    }

    @GetMapping("/{id}")
    public Task getById(
            @PathVariable Long id,
            Principal principal) {

        return service.getById(
                id, principal.getName());
    }

    @PostMapping
    public ResponseEntity<Task> create(
            @Valid @RequestBody Task task,
            Principal principal) {

        Task saved = service.create(
                task, principal.getName());

        return ResponseEntity.status(
                HttpStatus.CREATED).body(saved);
    }

    @PutMapping("/{id}")
    public Task update(
            @PathVariable Long id,
            @Valid @RequestBody Task task,
            Principal principal) {

        return service.update(
                id, task, principal.getName());
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(
            @PathVariable Long id,
            Principal principal) {

        service.delete(id, principal.getName());

        return ResponseEntity.noContent().build();
    }
}
