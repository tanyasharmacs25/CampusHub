package com.campushub.backend.notification;

import nl.martijndwars.webpush.Notification;
import nl.martijndwars.webpush.PushService;
import nl.martijndwars.webpush.Encoding;

import org.apache.http.Header;
import org.apache.http.client.methods.HttpPost;
import org.apache.http.util.EntityUtils;
import org.bouncycastle.jce.provider.BouncyCastleProvider;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.Security;
import java.time.Duration;
import java.util.Locale;
import java.util.Set;

@Service
public class BrowserPushDeliveryService {

    private static final Logger log =
            LoggerFactory.getLogger(BrowserPushDeliveryService.class);

    @Value("${CAMPUSHUB_VAPID_PUBLIC_KEY:}")
    private String publicKey;

    @Value("${CAMPUSHUB_VAPID_PRIVATE_KEY:}")
    private String privateKey;

    @Value("${campushub.push.subject:mailto:campushub.officialnotification@gmail.com}")
    private String subject;

    private final HttpClient client = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(5))
            .followRedirects(HttpClient.Redirect.NEVER)
            .build();

    private static final Set<String> ALLOWED_HEADERS = Set.of(
            "authorization",
            "crypto-key",
            "encryption",
            "content-encoding",
            "content-type",
            "ttl",
            "urgency",
            "topic"
    );

    public enum Result {
        ACCEPTED,
        EXPIRED,
        FAILED,
        NOT_CONFIGURED
    }

    public BrowserPushDeliveryService() {
        if (Security.getProvider("BC") == null) {
            Security.addProvider(new BouncyCastleProvider());
        }
    }

    public boolean isConfigured() {
        return publicKey != null
                && publicKey.length() == 87
                && privateKey != null
                && privateKey.length() == 43;
    }

    public Result send(BrowserPushSubscription subscription) {

        if (!isConfigured()) {
            return Result.NOT_CONFIGURED;
        }

        try {
            BrowserPushSubscriptionService.validateEndpoint(
                    subscription.endpoint
            );

            PushService pushService = new PushService(
                    publicKey,
                    privateKey,
                    subject
            );

            String payload = """
                    {
                        "title": "CampusHub Reminder",
                        "body": "You have an upcoming activity.",
                        "url": "./",
                        "silent": true
                    }
                    """;

            Notification notification = new Notification(
                    subscription.endpoint,
                    subscription.p256dh,
                    subscription.auth,
                    payload.getBytes(StandardCharsets.UTF_8),
                    300
            );

            HttpPost post = pushService.preparePost(
                    notification,
                    Encoding.AES128GCM
            );

            BrowserPushSubscriptionService.validateEndpoint(
                    post.getURI().toString()
            );

            HttpRequest.Builder request = HttpRequest
                    .newBuilder(post.getURI())
                    .timeout(Duration.ofSeconds(10))
                    .POST(HttpRequest.BodyPublishers.ofByteArray(
                            EntityUtils.toByteArray(post.getEntity())
                    ));

            for (Header header : post.getAllHeaders()) {
                if (ALLOWED_HEADERS.contains(
                        header.getName().toLowerCase(Locale.ROOT))) {
                    request.header(
                            header.getName(),
                            header.getValue()
                    );
                }
            }

            HttpResponse<Void> response = client.send(
                    request.build(),
                    HttpResponse.BodyHandlers.discarding()
            );

            int status = response.statusCode();

            if (status >= 200 && status < 300) {
                log.info("CampusHub push accepted");
                return Result.ACCEPTED;
            }

            if (status == 404 || status == 410) {
                return Result.EXPIRED;
            }

            log.warn("Push delivery returned HTTP {}", status);
            return Result.FAILED;

        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return Result.FAILED;

        } catch (Exception e) {
            log.warn("Push delivery failed: {}",
                    e.getClass().getSimpleName());

            return Result.FAILED;
        }
    }
}
