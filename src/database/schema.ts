/** Created automatically on first start. Works on MariaDB 10.4 (XAMPP), MySQL 8 and TiDB Cloud. */
const OPTIONS = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

/** Columns added after the first version: [table, column, definition]. Added to older databases on start. */
export const ADDED_COLUMNS: [string, string, string][] = [
  // In this order: a column placed AFTER another one must come after it here
  ['recordings', 'appearance_score', "TINYINT UNSIGNED NULL COMMENT 'Attire, expression and body language 0-100' AFTER overall_score"],
  ['scripts', 'keywords', "TEXT NULL COMMENT 'Words the BP must say, JSON list' AFTER language"],
  ['recordings', 'script_keywords', "TEXT NULL COMMENT 'Copy of the keywords, JSON list' AFTER script_language"],
  ['recordings', 'keywords_said', "TINYINT UNSIGNED NULL AFTER appearance_score"],
  ['recordings', 'keywords_total', "TINYINT UNSIGNED NULL AFTER keywords_said"],
  ['courses', 'exam', "LONGTEXT NULL COMMENT 'Spoken exam settings, JSON' AFTER quiz"],
];

export const TABLES = [
  `CREATE TABLE IF NOT EXISTS scripts (
    id CHAR(36) NOT NULL PRIMARY KEY,
    title VARCHAR(200) NOT NULL,
    text MEDIUMTEXT NOT NULL,
    language VARCHAR(10) NULL COMMENT 'en, bn, or empty for auto-detect',
    keywords TEXT NULL COMMENT 'Words the BP must say, JSON list',
    active TINYINT(1) NOT NULL DEFAULT 1 COMMENT '1 = shown to brand promoters',
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
  ) ${OPTIONS}`,

  `CREATE TABLE IF NOT EXISTS recordings (
    id CHAR(36) NOT NULL PRIMARY KEY,
    bp_name VARCHAR(100) NULL COMMENT 'Brand promoter',
    script_id CHAR(36) NULL,
    script_title VARCHAR(200) NULL,
    status VARCHAR(20) NOT NULL COMMENT 'queued, extracting_audio, transcribing, analyzing, done, failed',
    verdict VARCHAR(20) NULL,
    overall_score TINYINT UNSIGNED NULL COMMENT '0-100',
    appearance_score TINYINT UNSIGNED NULL COMMENT 'Attire, expression and body language 0-100',
    keywords_said TINYINT UNSIGNED NULL,
    keywords_total TINYINT UNSIGNED NULL,
    word_accuracy DECIMAL(5,2) NULL COMMENT 'percent',
    summary TEXT NULL,
    script_text MEDIUMTEXT NOT NULL COMMENT 'Copy, so later edits do not change old results',
    script_language VARCHAR(10) NULL,
    script_keywords TEXT NULL COMMENT 'Copy of the keywords, JSON list',
    transcript MEDIUMTEXT NULL COMMENT 'What the brand promoter said',
    transcript_language VARCHAR(20) NULL,
    transcript_model VARCHAR(60) NULL,
    transcript_segments LONGTEXT NULL COMMENT 'JSON',
    duration_sec DECIMAL(9,2) NULL,
    report LONGTEXT NULL COMMENT 'Full report as JSON',
    error TEXT NULL,
    needs_retake TINYINT(1) NOT NULL DEFAULT 0,
    attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    video_file VARCHAR(255) NOT NULL COMMENT 'File in the uploads folder',
    video_mime VARCHAR(100) NOT NULL,
    video_size BIGINT UNSIGNED NOT NULL,
    video_original_name VARCHAR(255) NOT NULL DEFAULT '',
    queued_at TIMESTAMP(3) NULL DEFAULT NULL,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY idx_status (status),
    KEY idx_created (created_at),
    KEY idx_bp (bp_name),
    CONSTRAINT fk_recordings_script FOREIGN KEY (script_id) REFERENCES scripts (id) ON DELETE SET NULL
  ) ${OPTIONS}`,

  `CREATE TABLE IF NOT EXISTS settings (
    name VARCHAR(60) NOT NULL PRIMARY KEY,
    value MEDIUMTEXT NOT NULL,
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
  ) ${OPTIONS}`,

  `CREATE TABLE IF NOT EXISTS courses (
    id CHAR(36) NOT NULL PRIMARY KEY,
    title VARCHAR(200) NOT NULL,
    description TEXT NULL,
    active TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1 = shown to brand promoters',
    pass_mark TINYINT UNSIGNED NOT NULL DEFAULT 70 COMMENT 'Percent needed to pass the quiz',
    lessons LONGTEXT NOT NULL COMMENT 'JSON list of lessons',
    quiz LONGTEXT NOT NULL COMMENT 'JSON list of questions with the right answer',
    exam LONGTEXT NULL COMMENT 'Spoken exam settings, JSON',
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
  ) ${OPTIONS}`,

  `CREATE TABLE IF NOT EXISTS course_attempts (
    id CHAR(36) NOT NULL PRIMARY KEY,
    course_id CHAR(36) NOT NULL,
    bp_name VARCHAR(100) NOT NULL COMMENT 'Brand promoter',
    score SMALLINT UNSIGNED NOT NULL,
    total SMALLINT UNSIGNED NOT NULL,
    percent TINYINT UNSIGNED NOT NULL,
    passed TINYINT(1) NOT NULL,
    answers TEXT NOT NULL COMMENT 'JSON list of the chosen answers',
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY idx_course (course_id, created_at),
    CONSTRAINT fk_attempts_course FOREIGN KEY (course_id) REFERENCES courses (id) ON DELETE CASCADE
  ) ${OPTIONS}`,

  `CREATE TABLE IF NOT EXISTS exam_attempts (
    id CHAR(36) NOT NULL PRIMARY KEY,
    course_id CHAR(36) NOT NULL,
    course_title VARCHAR(200) NOT NULL,
    bp_name VARCHAR(100) NOT NULL COMMENT 'Brand promoter',
    status VARCHAR(20) NOT NULL,
    score TINYINT UNSIGNED NULL COMMENT 'AI score 0-100',
    passed TINYINT(1) NULL,
    exam MEDIUMTEXT NOT NULL COMMENT 'The exam settings when it was taken, JSON',
    video_file VARCHAR(255) NOT NULL,
    video_mime VARCHAR(100) NOT NULL,
    video_size BIGINT UNSIGNED NOT NULL,
    transcript MEDIUMTEXT NULL COMMENT 'JSON',
    report LONGTEXT NULL COMMENT 'AI report, JSON',
    error TEXT NULL,
    needs_retake TINYINT(1) NOT NULL DEFAULT 0,
    attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    queued_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY idx_course (course_id, created_at),
    KEY idx_status (status),
    CONSTRAINT fk_exams_course FOREIGN KEY (course_id) REFERENCES courses (id) ON DELETE CASCADE
  ) ${OPTIONS}`,
];
