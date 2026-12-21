/** Created automatically on first start. Works on MariaDB 10.4 (XAMPP), MySQL 8 and TiDB Cloud. */
const OPTIONS = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

/** Columns added after the first version: [table, column, definition]. Added to older databases on start. */
export const ADDED_COLUMNS: [string, string, string][] = [
  // In this order: a column placed AFTER another one must come after it here
  ['recordings', 'appearance_score', "TINYINT UNSIGNED NULL COMMENT 'Attire, expression and body language 0-100' AFTER overall_score"],
  ['scripts', 'keywords', "TEXT NULL COMMENT 'Words the BP must say, JSON list' AFTER language"],
  ['scripts', 'key_points', "TEXT NULL COMMENT 'Points the BP should make, JSON list' AFTER keywords"],
  ['scripts', 'recording_mode', "VARCHAR(10) NOT NULL DEFAULT 'video' COMMENT 'video or audio: what the BP records' AFTER key_points"],
  ['recordings', 'script_keywords', "TEXT NULL COMMENT 'Copy of the keywords, JSON list' AFTER script_language"],
  ['recordings', 'keywords_said', "TINYINT UNSIGNED NULL AFTER appearance_score"],
  ['recordings', 'keywords_total', "TINYINT UNSIGNED NULL AFTER keywords_said"],
  ['recordings', 'media', "VARCHAR(10) NOT NULL DEFAULT 'video' COMMENT 'video or audio, copied from the script' AFTER script_keywords"],
  ['courses', 'exam', "LONGTEXT NULL COMMENT 'Spoken exam settings, JSON' AFTER quiz"],
  // Whose it is; empty for everything sent before there were accounts
  ['recordings', 'bp_id', "CHAR(36) NULL COMMENT 'Account of the brand promoter' AFTER bp_name"],
  ['course_attempts', 'bp_id', "CHAR(36) NULL COMMENT 'Account of the brand promoter' AFTER bp_name"],
  ['exam_attempts', 'bp_id', "CHAR(36) NULL COMMENT 'Account of the brand promoter' AFTER bp_name"],
  // An exam that belongs to one lesson of a course is that lesson's test
  ['tests', 'lesson_id', "VARCHAR(64) NULL COMMENT 'Lesson of course_id this is the test of' AFTER course_id"],
  ['tests', 'study_text', "MEDIUMTEXT NULL COMMENT 'Reference script brand promoters read before and during the test' AFTER questions"],
  ['tests', 'study_file', "VARCHAR(255) NULL COMMENT 'The same as a PDF, in uploads/study' AFTER study_text"],
  ['tests', 'study_file_name', "VARCHAR(255) NULL COMMENT 'Its original name' AFTER study_file"],
  ['test_submissions', 'bp_id', "CHAR(36) NULL COMMENT 'Account of the brand promoter' AFTER bp_name"],
  // Practice exams the AI made for one brand promoter; left out of exam lists, the dashboard and the Review page
  ['tests', 'practice_for', "CHAR(36) NULL COMMENT 'Practice: account it was made for' AFTER lesson_id"],
  ['test_submissions', 'practice', "TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1 = attempt at a practice exam' AFTER bp_id"],
  // Empty: recorded without choosing an event. A deleted event leaves its recordings
  ['recordings', 'event_id', "CHAR(36) NULL COMMENT 'Event it was recorded for' AFTER bp_id"],
];

export const TABLES = [
  `CREATE TABLE IF NOT EXISTS bps (
    id CHAR(36) NOT NULL PRIMARY KEY,
    name VARCHAR(80) NOT NULL COMMENT 'Brand promoter',
    phone VARCHAR(20) NOT NULL COMMENT 'Used to sign in, e.g. 01712345678',
    password_hash VARCHAR(200) NOT NULL COMMENT 'scrypt, salt:key',
    division VARCHAR(40) NOT NULL,
    district VARCHAR(40) NOT NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'pending' COMMENT 'pending, approved or blocked',
    last_login_at TIMESTAMP(3) NULL DEFAULT NULL,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE KEY uq_phone (phone)
  ) ${OPTIONS}`,

  `CREATE TABLE IF NOT EXISTS events (
    id CHAR(36) NOT NULL PRIMARY KEY,
    title VARCHAR(200) NOT NULL,
    place VARCHAR(300) NOT NULL DEFAULT '',
    description TEXT NULL,
    starts_on DATE NOT NULL,
    ends_on DATE NOT NULL,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY idx_starts (starts_on)
  ) ${OPTIONS}`,

  `CREATE TABLE IF NOT EXISTS event_tasks (
    id CHAR(36) NOT NULL PRIMARY KEY,
    event_id CHAR(36) NOT NULL,
    bp_id CHAR(36) NOT NULL COMMENT 'Assigned brand promoter',
    task TEXT NOT NULL COMMENT 'What this person has to do',
    status VARCHAR(10) NOT NULL DEFAULT 'assigned' COMMENT 'assigned, started or done',
    note TEXT NULL COMMENT 'From the brand promoter',
    started_at TIMESTAMP(3) NULL DEFAULT NULL,
    done_at TIMESTAMP(3) NULL DEFAULT NULL,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE KEY uq_event_bp (event_id, bp_id),
    KEY idx_bp (bp_id),
    CONSTRAINT fk_event_tasks_event FOREIGN KEY (event_id) REFERENCES events (id) ON DELETE CASCADE,
    CONSTRAINT fk_event_tasks_bp FOREIGN KEY (bp_id) REFERENCES bps (id) ON DELETE CASCADE
  ) ${OPTIONS}`,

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

  // Standalone exams (called "tests" in code: /api/admin/exams already belongs to course spoken exams)
  `CREATE TABLE IF NOT EXISTS tests (
    id CHAR(36) NOT NULL PRIMARY KEY,
    title VARCHAR(200) NOT NULL,
    description TEXT NULL,
    active TINYINT(1) NOT NULL DEFAULT 0,
    pass_mark TINYINT UNSIGNED NOT NULL DEFAULT 60,
    max_attempts TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '0 = no limit',
    course_id CHAR(36) NULL,
    show_results VARCHAR(10) NOT NULL DEFAULT 'full' COMMENT 'none, score or full',
    questions LONGTEXT NOT NULL COMMENT 'JSON list of questions with answers and reference scripts',
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    CONSTRAINT fk_tests_course FOREIGN KEY (course_id) REFERENCES courses (id) ON DELETE SET NULL
  ) ${OPTIONS}`,

  `CREATE TABLE IF NOT EXISTS test_submissions (
    id CHAR(36) NOT NULL PRIMARY KEY,
    test_id CHAR(36) NOT NULL,
    test_title VARCHAR(200) NOT NULL,
    bp_name VARCHAR(100) NOT NULL COMMENT 'Brand promoter',
    bp_key VARCHAR(100) NOT NULL COMMENT 'Name in lower case, to count attempts',
    division VARCHAR(40) NOT NULL,
    district VARCHAR(40) NOT NULL,
    attempt_no SMALLINT UNSIGNED NOT NULL,
    status VARCHAR(20) NOT NULL COMMENT 'in_progress, grading, needs_review, done',
    pass_mark TINYINT UNSIGNED NOT NULL,
    total_marks DECIMAL(8,2) NOT NULL DEFAULT 0,
    max_marks DECIMAL(8,2) NOT NULL,
    percent DECIMAL(5,2) NULL,
    passed TINYINT(1) NULL,
    questions LONGTEXT NOT NULL COMMENT 'The questions when the attempt started, JSON',
    submitted_at TIMESTAMP(3) NULL DEFAULT NULL,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY idx_test_bp (test_id, bp_key),
    KEY idx_division (division, district),
    KEY idx_created (created_at),
    CONSTRAINT fk_submissions_test FOREIGN KEY (test_id) REFERENCES tests (id) ON DELETE CASCADE
  ) ${OPTIONS}`,

  `CREATE TABLE IF NOT EXISTS test_answers (
    id CHAR(36) NOT NULL PRIMARY KEY,
    submission_id CHAR(36) NOT NULL,
    question_id VARCHAR(64) NOT NULL,
    type VARCHAR(10) NOT NULL,
    status VARCHAR(20) NOT NULL COMMENT 'pending, queued, processing, done, needs_review',
    max_marks DECIMAL(6,2) NOT NULL,
    marks DECIMAL(6,2) NULL COMMENT 'From the code (mcq) or the AI',
    override_marks DECIMAL(6,2) NULL COMMENT 'Set by a trainer; wins over marks',
    override_info TEXT NULL COMMENT 'Who, when and why, JSON',
    choice TINYINT NULL,
    answer_text MEDIUMTEXT NULL,
    video_file VARCHAR(255) NULL,
    video_mime VARCHAR(100) NULL,
    video_size BIGINT UNSIGNED NULL,
    transcript MEDIUMTEXT NULL,
    evaluation LONGTEXT NULL COMMENT 'AI result, JSON',
    skill_accuracy TINYINT UNSIGNED NULL,
    skill_vocabulary TINYINT UNSIGNED NULL,
    skill_style TINYINT UNSIGNED NULL,
    skill_presentation TINYINT UNSIGNED NULL,
    error TEXT NULL,
    job_attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    queued_at TIMESTAMP(3) NULL DEFAULT NULL,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    UNIQUE KEY uq_answer (submission_id, question_id),
    KEY idx_status (status),
    CONSTRAINT fk_answers_submission FOREIGN KEY (submission_id) REFERENCES test_submissions (id) ON DELETE CASCADE
  ) ${OPTIONS}`,
];
