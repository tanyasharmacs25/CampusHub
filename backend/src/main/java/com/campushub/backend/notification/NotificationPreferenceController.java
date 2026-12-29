package com.campushub.backend.notification;

import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.*;
import org.springframework.http.HttpStatus;
import org.springframework.dao.OptimisticLockingFailureException;

import java.security.Principal;

@RestController
@RequestMapping("/api/notifications/preferences")
public class NotificationPreferenceController {

    private final NotificationPreferenceService service;

    public NotificationPreferenceController(
            NotificationPreferenceService service) {

        this.service = service;
    }

    @GetMapping
    public NotificationPreferenceResponse get(
            Principal principal) {

        return service.get(principal.getName());
    }

    @PutMapping
    public NotificationPreferenceResponse update(
            Principal principal,
            @Valid @RequestBody NotificationPreferenceRequest request) {

        return service.update(
                principal.getName(),
                request
        );
    }

    @ResponseStatus(HttpStatus.CONFLICT)
    @ExceptionHandler(OptimisticLockingFailureException.class)
    public void concurrentUpdate() {
    }
}
