-- Candidate additive migration for MySQL-compatible databases, matching the
-- release-candidate entity mappings. Review existing definitions and test on a
-- separate database before applying. These statements never drop existing data.
CREATE TABLE IF NOT EXISTS email_otps (
    email VARCHAR(254) NOT NULL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    otp_hash VARCHAR(255) NOT NULL,
    expires_at DATETIME(6) NOT NULL,
    last_sent_at DATETIME(6) NOT NULL,
    attempts INT NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS notification_preferences (
    user_id BIGINT NOT NULL PRIMARY KEY,
    task_email_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    study_email_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    time_zone VARCHAR(64) NOT NULL,
    task_reminder_time TIME(6) NOT NULL,
    study_lead_minutes INT NOT NULL,
    confirmed_email VARCHAR(254),
    confirmed_at DATETIME(6),
    version BIGINT
);
CREATE TABLE IF NOT EXISTS notification_email_challenges (
    user_id BIGINT NOT NULL PRIMARY KEY,
    email VARCHAR(254) NOT NULL,
    otp_hash VARCHAR(255),
    expires_at DATETIME(6),
    last_sent_at DATETIME(6),
    window_started_at DATETIME(6),
    attempts INT NOT NULL DEFAULT 0,
    sends_in_window INT NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS reminder_deliveries (
    delivery_key VARCHAR(180) NOT NULL PRIMARY KEY,
    user_id BIGINT NOT NULL,
    reminder_type VARCHAR(20) NOT NULL,
    item_id BIGINT NOT NULL,
    scheduled_for DATETIME(6) NOT NULL,
    created_at DATETIME(6) NOT NULL,
    status VARCHAR(16) NOT NULL,
    finished_at DATETIME(6),
    INDEX idx_reminder_user_created (user_id, created_at)
);
CREATE TABLE IF NOT EXISTS browser_push_subscriptions (
    id VARCHAR(43) NOT NULL PRIMARY KEY,
    user_id BIGINT NOT NULL,
    endpoint VARCHAR(2048) NOT NULL,
    p256dh VARCHAR(128) NOT NULL,
    auth VARCHAR(64) NOT NULL,
    created_at DATETIME(6) NOT NULL,
    version BIGINT,
    INDEX idx_push_user (user_id)
);
CREATE TABLE IF NOT EXISTS browser_push_deliveries (
    delivery_id VARCHAR(64) NOT NULL PRIMARY KEY,
    subscription_id VARCHAR(43) NOT NULL,
    created_at DATETIME(6) NOT NULL,
    status VARCHAR(24) NOT NULL,
    INDEX idx_push_delivery_device (subscription_id, created_at)
);
