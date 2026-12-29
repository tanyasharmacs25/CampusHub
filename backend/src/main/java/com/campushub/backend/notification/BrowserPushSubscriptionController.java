package com.campushub.backend.notification;

import jakarta.validation.Valid;

import org.springframework.web.bind.annotation.*;
import org.springframework.http.HttpStatus;
import org.springframework.dao.DataIntegrityViolationException;

import java.security.Principal;
import java.util.Map;

@RestController
@RequestMapping("/api/notifications/push")
public class BrowserPushSubscriptionController {

    private final BrowserPushSubscriptionService service;

    public BrowserPushSubscriptionController(
            BrowserPushSubscriptionService service) {
        this.service = service;
    }

    @GetMapping("/public-key")
    public Map<String, String> publicKey() {
        return service.getPublicKey();
    }

    @PostMapping("/subscriptions")
    public Map<String, Object> subscribe(
            Principal principal,
            @Valid @RequestBody BrowserPushSubscriptionRequest request) {

        return service.subscribe(
                principal.getName(), request);
    }

    @GetMapping("/subscriptions/{id}")
    public Map<String, Boolean> status(
            Principal principal,
            @PathVariable String id) {

        return service.status(principal.getName(), id);
    }

    @DeleteMapping("/subscriptions/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void unsubscribe(
            Principal principal,
            @PathVariable String id) {

        service.unsubscribe(principal.getName(), id);
    }

    @ExceptionHandler(DataIntegrityViolationException.class)
    @ResponseStatus(HttpStatus.CONFLICT)
    public void subscriptionConflict() {
    }
}
