-- Existing tasks remain intact. Syntax is for TiDB; check MySQL dialect
-- compatibility and current columns before applying on other engines.
ALTER TABLE tasks
    ADD COLUMN IF NOT EXISTS category VARCHAR(40) NULL,
    ADD COLUMN IF NOT EXISTS due_date DATE NULL,
    ADD COLUMN IF NOT EXISTS in_progress BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS created_at DATETIME(6) NULL,
    ADD COLUMN IF NOT EXISTS completed_at DATETIME(6) NULL,
    ADD COLUMN IF NOT EXISTS metadata_migrated BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS task_version BIGINT NOT NULL DEFAULT 0;
