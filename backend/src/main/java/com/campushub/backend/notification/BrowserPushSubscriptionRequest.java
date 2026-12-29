package com.campushub.backend.notification;

import jakarta.validation.constraints.*;

public record BrowserPushSubscriptionRequest(

    @NotBlank
    @Size(max = 2048)
    String endpoint,

    @NotBlank
    @Size(max = 128)
    String p256dh,

    @NotBlank
    @Size(max = 64)
    String auth

) {
}
