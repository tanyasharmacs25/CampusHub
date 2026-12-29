-- Additive migration. Run in the CampusHub database after backup and staging verification.
CREATE TABLE IF NOT EXISTS password_resets (
    user_id BIGINT NOT NULL PRIMARY KEY,
    token_hash VARCHAR(64),
    expires_at DATETIME(6),
    last_sent_at DATETIME(6),
    window_started_at DATETIME(6),
    sends_in_window INT NOT NULL,
    attempts INT NOT NULL
);
