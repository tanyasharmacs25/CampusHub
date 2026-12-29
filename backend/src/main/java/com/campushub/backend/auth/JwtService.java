
package com.campushub.backend.auth;

import com.campushub.backend.user.User;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.io.Decoders;
import io.jsonwebtoken.security.Keys;
import org.springframework.stereotype.Service;
import org.springframework.beans.factory.annotation.Value;

import javax.crypto.SecretKey;
import javax.crypto.Mac;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.Date;

@Service
public class JwtService {

    private final SecretKey signingKey;
    private final long expiration = 3600000;

    public JwtService(@Value("${JWT_SECRET:}") String secret) {

        if (secret == null || secret.isBlank()) {
            throw new IllegalStateException(
                    "JWT_SECRET environment variable is missing or empty"
            );
        }

        byte[] keyBytes = Decoders.BASE64.decode(secret.trim());

        if (keyBytes.length < 32) {
            throw new IllegalStateException(
                    "JWT_SECRET must contain at least 256 bits"
            );
        }

        this.signingKey = Keys.hmacShaKeyFor(keyBytes);

        System.out.println("JWT secret initialized successfully");
    }

    public String generateToken(User user) {
        return Jwts.builder()
                .subject(user.getEmail())
                .claim("credentialVersion", credentialVersion(user))
                .issuedAt(new Date())
                .expiration(new Date(
                        System.currentTimeMillis() + expiration
                ))
                .signWith(signingKey)
                .compact();
    }

    public String extractEmail(String token) {
        return extractClaims(token).getSubject();
    }

    public boolean isTokenValid(String token, User user) {
        Claims claims = extractClaims(token);

        return claims.getSubject().equals(user.getEmail())
                && claims.getExpiration().after(new Date())
                && claims.get("credentialVersion", String.class) != null
                && MessageDigest.isEqual(
                    claims.get("credentialVersion", String.class).getBytes(StandardCharsets.US_ASCII),
                    credentialVersion(user).getBytes(StandardCharsets.US_ASCII));
    }

    // A keyed fingerprint avoids exposing the stored password hash in JWTs.
    private String credentialVersion(User user) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new javax.crypto.spec.SecretKeySpec(signingKey.getEncoded(), "HmacSHA256"));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(
                    mac.doFinal(("campushub-token-version:" + user.getId() + ":" + user.getPassword())
                            .getBytes(StandardCharsets.UTF_8)));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("Cannot validate credential version", e);
        }
    }

    private Claims extractClaims(String token) {
        return Jwts.parser()
                .verifyWith(signingKey)
                .build()
                .parseSignedClaims(token)
                .getPayload();
    }
}

