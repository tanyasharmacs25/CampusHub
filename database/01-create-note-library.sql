-- Run against the intended CampusHub database after backing it up.
CREATE TABLE IF NOT EXISTS note_libraries (
    user_id BIGINT NOT NULL,
    revision BIGINT NOT NULL DEFAULT 0,
    library_json LONGTEXT NOT NULL,
    PRIMARY KEY (user_id)
);
