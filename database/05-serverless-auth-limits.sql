-- Additive table used by serverless auth only. Test on disposable TiDB before production.
CREATE TABLE IF NOT EXISTS serverless_auth_limits (
    bucket CHAR(64) NOT NULL PRIMARY KEY,
    window_start BIGINT NOT NULL,
    attempts INT NOT NULL,
    INDEX idx_serverless_auth_window (window_start)
);
