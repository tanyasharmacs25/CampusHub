
package com.campushub.backend.study;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.security.Principal;
import java.util.List;

@RestController
@RequestMapping("/api/sessions")
@CrossOrigin(origins = "*")
public class StudySessionController {

    private final StudySessionService service;

    public StudySessionController(
            StudySessionService service) {
        this.service = service;
    }

    @GetMapping
    public List<StudySession> getAll(
            Principal principal) {

        return service.getAll(principal.getName());
    }

    @GetMapping("/{id}")
    public StudySession getById(
            @PathVariable Long id,
            Principal principal) {

        return service.getById(
                id, principal.getName());
    }

    @PostMapping
    public ResponseEntity<StudySession> create(
            @RequestBody StudySession session,
            Principal principal) {

        StudySession saved = service.create(
                session, principal.getName());

        return ResponseEntity.status(
                HttpStatus.CREATED).body(saved);
    }

    @PutMapping("/{id}")
    public StudySession update(
            @PathVariable Long id,
            @RequestBody StudySession session,
            Principal principal) {

        return service.update(
                id, session, principal.getName());
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(
            @PathVariable Long id,
            Principal principal) {

        service.delete(id, principal.getName());

        return ResponseEntity.noContent().build();
    }
}
