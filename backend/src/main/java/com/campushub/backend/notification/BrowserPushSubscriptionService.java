package com.campushub.backend.notification;

import com.campushub.backend.user.User;
import com.campushub.backend.user.UserRepository;

import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;

import org.bouncycastle.jce.ECNamedCurveTable;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.Base64;
import java.util.Map;
import java.util.Locale;
import java.util.Set;

@Service
public class BrowserPushSubscriptionService {

    private final BrowserPushSubscriptionRepository repository;
    private final UserRepository users;
    private final EntityManager entityManager;

    @Value("${CAMPUSHUB_VAPID_PUBLIC_KEY:}")
    private String publicKey;

    @Value("${CAMPUSHUB_VAPID_PRIVATE_KEY:}")
    private String privateKey;

    private static final Set<String> ALLOWED_HOSTS = Set.of(
        "fcm.googleapis.com",
        "updates.push.services.mozilla.com"
    );

    public BrowserPushSubscriptionService(
            BrowserPushSubscriptionRepository repository,
            UserRepository users,
            EntityManager entityManager) {

        this.repository = repository;
        this.users = users;
        this.entityManager = entityManager;
    }

    private User getUser(String email) {

        return users.findByEmail(email)
                .orElseThrow(() ->
                    new ResponseStatusException(
                        HttpStatus.UNAUTHORIZED));
    }

    private void requireConfiguredKeys() {

        if (publicKey.length() != 87 ||
            privateKey.length() != 43) {

            throw new ResponseStatusException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "Push notifications not configured");
        }
    }

    public Map<String, String> getPublicKey() {

        requireConfiguredKeys();

        return Map.of("publicKey", publicKey);
    }

    static void validateEndpoint(String endpoint) {

        URI uri;

        try {
            uri = URI.create(endpoint);
        } catch (IllegalArgumentException exception) {
            throw new ResponseStatusException(
                HttpStatus.BAD_REQUEST, "Invalid push endpoint");
        }

        String host = uri.getHost();

        if (!"https".equalsIgnoreCase(uri.getScheme()) ||
            host == null ||
            !ALLOWED_HOSTS.contains(host.toLowerCase(Locale.ROOT)) ||
            uri.getUserInfo() != null ||
            uri.getFragment() != null ||
            (uri.getPort() != -1 && uri.getPort() != 443)) {

            throw new ResponseStatusException(
                HttpStatus.BAD_REQUEST,
                "Unsupported push provider");
        }
    }

    private void validateEncryptionKeys(
            String p256dh, String auth) {

        try {

            byte[] point = Base64.getUrlDecoder()
                    .decode(p256dh);

            byte[] secret = Base64.getUrlDecoder()
                    .decode(auth);

            if (point.length != 65 ||
                point[0] != 4 ||
                secret.length != 16 ||
                !ECNamedCurveTable
                    .getParameterSpec("secp256r1")
                    .getCurve()
                    .decodePoint(point)
                    .isValid()) {

                throw new IllegalArgumentException();
            }

        } catch (IllegalArgumentException exception) {

            throw new ResponseStatusException(
                HttpStatus.BAD_REQUEST,
                "Invalid subscription encryption keys");
        }
    }

    private String subscriptionId(String endpoint) {

        try {

            byte[] digest = MessageDigest
                .getInstance("SHA-256")
                .digest(endpoint.getBytes(
                        StandardCharsets.UTF_8));

            return Base64.getUrlEncoder()
                    .withoutPadding()
                    .encodeToString(digest);

        } catch (Exception exception) {
            throw new IllegalStateException(exception);
        }
    }

    @Transactional
    public Map<String, Object> subscribe(
            String email,
            BrowserPushSubscriptionRequest request) {

        requireConfiguredKeys();

        validateEndpoint(request.endpoint());

        validateEncryptionKeys(
            request.p256dh(), request.auth());

        User user = getUser(email);

        entityManager.lock(
                user, LockModeType.PESSIMISTIC_WRITE);

        String id = subscriptionId(request.endpoint());

        BrowserPushSubscription subscription =
                repository.findById(id).orElse(null);

        if (subscription != null &&
            !subscription.userId.equals(user.getId())) {

            throw new ResponseStatusException(
                HttpStatus.CONFLICT,
                "Subscription belongs to another account");
        }

        if (subscription == null) {

            if (repository.countByUserId(user.getId()) >= 5) {

                throw new ResponseStatusException(
                    HttpStatus.TOO_MANY_REQUESTS,
                    "Maximum five browser subscriptions");
            }

            subscription = new BrowserPushSubscription();
            subscription.id = id;
            subscription.userId = user.getId();
            subscription.createdAt = Instant.now();
        }

        subscription.endpoint = request.endpoint();
        subscription.p256dh = request.p256dh();
        subscription.auth = request.auth();

        repository.saveAndFlush(subscription);

        return Map.of("id", id, "active", true);
    }

    @Transactional(readOnly = true)
    public Map<String, Boolean> status(
            String email, String id) {

        User user = getUser(email);

        return Map.of(
            "active",
            repository.findByIdAndUserId(
                id, user.getId()).isPresent()
        );
    }

    @Transactional
    public void unsubscribe(String email, String id) {

        User user = getUser(email);

        entityManager.lock(
                user, LockModeType.PESSIMISTIC_WRITE);

        repository.findByIdAndUserId(
                id, user.getId())
                .ifPresent(repository::delete);
    }
}
