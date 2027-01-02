// pg.js
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production'
    ? { rejectUnauthorized: false }
    : false,
});

// ===== INIT DB =====
async function initDB() {
  // therapists
  await pool.query(`
    CREATE TABLE IF NOT EXISTS therapists (
      id TEXT PRIMARY KEY,
      name TEXT,
      email TEXT UNIQUE,
      password TEXT,
      reset_token TEXT,
      reset_exp TEXT,
      whatsapp_number TEXT DEFAULT '',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await pool.query(`
    ALTER TABLE therapists
    ADD COLUMN IF NOT EXISTS reset_token TEXT;
  `);

  await pool.query(`
    ALTER TABLE therapists
    ADD COLUMN IF NOT EXISTS reset_exp TEXT;
  `);

  await pool.query(`
    ALTER TABLE therapists
    ADD COLUMN IF NOT EXISTS whatsapp_number TEXT DEFAULT '';
  `);

  // patients
  await pool.query(`
    CREATE TABLE IF NOT EXISTS patients (
      id TEXT PRIMARY KEY,
      therapist_id TEXT NOT NULL,
      name TEXT NOT NULL,
      phone TEXT,
      email TEXT,
      dob TEXT,
      gender TEXT,
      diagnosis TEXT,
      medhistory TEXT,
      notes TEXT,
      status TEXT DEFAULT 'active',
      sort_order INTEGER DEFAULT 0,
      equipment TEXT DEFAULT '',
      environment TEXT DEFAULT '',
      comorbidities TEXT DEFAULT '',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await pool.query(`
    ALTER TABLE patients
    ADD COLUMN IF NOT EXISTS equipment TEXT DEFAULT '';
  `);

  await pool.query(`
    ALTER TABLE patients
    ADD COLUMN IF NOT EXISTS environment TEXT DEFAULT '';
  `);

  await pool.query(`
    ALTER TABLE patients
    ADD COLUMN IF NOT EXISTS comorbidities TEXT DEFAULT '';
  `);

  // exercises
  await pool.query(`
    CREATE TABLE IF NOT EXISTS exercises (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL,
      day_key INTEGER NOT NULL,
      instance_id TEXT NOT NULL,
      type TEXT NOT NULL,
      name TEXT NOT NULL,
      image TEXT DEFAULT '',
      description TEXT DEFAULT '',
      equipment TEXT DEFAULT '',
      sets TEXT DEFAULT '',
      reps TEXT DEFAULT '',
      duration TEXT DEFAULT '',
      body_area TEXT DEFAULT '',
      weight TEXT DEFAULT '',
      rest TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      rpe INTEGER DEFAULT 5,
      img_data TEXT,
      img_url TEXT,
      link TEXT,
      intervals TEXT,
      target_hr TEXT DEFAULT '',
      sort_order INTEGER DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await pool.query(`
    ALTER TABLE exercises
    ADD COLUMN IF NOT EXISTS weight TEXT DEFAULT '';
  `);

  await pool.query(`
    ALTER TABLE exercises
    ADD COLUMN IF NOT EXISTS rest TEXT DEFAULT '';
  `);

  await pool.query(`
    ALTER TABLE exercises
    ADD COLUMN IF NOT EXISTS target_hr TEXT DEFAULT '';
  `);

  await pool.query(`
    ALTER TABLE exercises
    ADD COLUMN IF NOT EXISTS set_overrides TEXT;
  `);

  await pool.query(`
    ALTER TABLE exercises
    ADD COLUMN IF NOT EXISTS distance TEXT DEFAULT '';
  `);

  await pool.query(`
    ALTER TABLE exercises
    ADD COLUMN IF NOT EXISTS speed TEXT DEFAULT '';
  `);

  await pool.query(`
    ALTER TABLE exercises
    ADD COLUMN IF NOT EXISTS aerobic_equipment TEXT DEFAULT NULL;
  `);

  // patient_exercise_ratings — per-patient per-exercise-name like/dislike history
  await pool.query(`
    CREATE TABLE IF NOT EXISTS patient_exercise_ratings (
      patient_id    TEXT NOT NULL,
      exercise_name TEXT NOT NULL,
      liked         BOOLEAN NOT NULL,
      updated_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (patient_id, exercise_name)
    );
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_exercise_ratings_patient
    ON patient_exercise_ratings(patient_id);
  `);

  // day_plans — therapist-authored day-level plan metadata (e.g. planned session RPE)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS day_plans (
      patient_id  TEXT NOT NULL,
      day_key     INTEGER NOT NULL,
      planned_rpe INTEGER,
      plan_liked  BOOLEAN DEFAULT NULL,
      created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (patient_id, day_key)
    );
  `);

  await pool.query(`
    ALTER TABLE day_plans ADD COLUMN IF NOT EXISTS plan_liked BOOLEAN DEFAULT NULL;
  `);

  // Target session RPE per exercise type, JSON like {"resistance":7,"aerobic":4}.
  // planned_rpe stays as the older single target for the whole day.
  await pool.query(`
    ALTER TABLE day_plans ADD COLUMN IF NOT EXISTS planned_rpe_types TEXT DEFAULT NULL;
  `);

  // reports
  await pool.query(`
    CREATE TABLE IF NOT EXISTS reports (
      id SERIAL PRIMARY KEY,
      patient_id TEXT NOT NULL,
      day_key INTEGER NOT NULL,
      fatigue INTEGER,
      pain INTEGER,
      wellbeing INTEGER,
      notes TEXT,
      session_rpe TEXT,
      session_data TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await pool.query(`
    ALTER TABLE reports
    ADD COLUMN IF NOT EXISTS session_rpe TEXT;
  `);

  await pool.query(`
    ALTER TABLE reports
    ADD COLUMN IF NOT EXISTS session_data TEXT;
  `);

  await pool.query(`
    ALTER TABLE reports
    ADD COLUMN IF NOT EXISTS acked_changes TEXT DEFAULT NULL;
  `);

  // Daily reminder: the time the patient picked (HH:MM, Israel time) and the last day it went out
  await pool.query(`ALTER TABLE patients ADD COLUMN IF NOT EXISTS reminder_time TEXT;`);
  await pool.query(`ALTER TABLE patients ADD COLUMN IF NOT EXISTS reminder_sent_key INTEGER;`);
  // When the therapist last opened the patient, for the "new report" dot (existing patients start as seen)
  await pool.query(`ALTER TABLE patients ADD COLUMN IF NOT EXISTS reports_seen_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;`);

  // "Not feeling well today": the day is not counted as missed
  await pool.query(`ALTER TABLE reports ADD COLUMN IF NOT EXISTS unwell BOOLEAN NOT NULL DEFAULT FALSE;`);

  // Which alerts the therapist already got for this day (services/reportAlert.js)
  await pool.query(`ALTER TABLE reports ADD COLUMN IF NOT EXISTS alerts_sent TEXT DEFAULT NULL;`);

  // share_pages
  await pool.query(`
    CREATE TABLE IF NOT EXISTS share_pages (
      token TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL,
      therapist_id TEXT NOT NULL,
      html TEXT NOT NULL,
      filename TEXT,
      first_name TEXT,
      week_summary TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await pool.query(`
    ALTER TABLE share_pages
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
  `);

  // patient_events
  await pool.query(`
    CREATE TABLE IF NOT EXISTS patient_events (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL,
      title TEXT NOT NULL,
      event_type TEXT DEFAULT '',
      event_mode TEXT NOT NULL DEFAULT 'one_time',
      exact_date TEXT,
      event_time TEXT DEFAULT '',
      recurrence_frequency_value INTEGER DEFAULT 1,
      recurrence_frequency_unit TEXT DEFAULT 'weeks',
      start_date TEXT,
      end_date TEXT,
      notes TEXT DEFAULT '',
      category TEXT DEFAULT 'other',
      priority TEXT DEFAULT 'info',
      show_in_weekly_reminders BOOLEAN DEFAULT TRUE,
      mark_exact_day_in_calendar BOOLEAN DEFAULT TRUE,
      pre_reminder_enabled BOOLEAN DEFAULT FALSE,
      pre_reminder_offset_value INTEGER DEFAULT 1,
      pre_reminder_offset_unit TEXT DEFAULT 'days',
      same_day_reminder_enabled BOOLEAN DEFAULT FALSE,
      post_reminder_enabled BOOLEAN DEFAULT FALSE,
      post_reminder_offset_value INTEGER DEFAULT 1,
      post_reminder_offset_unit TEXT DEFAULT 'weeks',
      send_email BOOLEAN DEFAULT FALSE,
      send_whatsapp BOOLEAN DEFAULT FALSE,
      notification_time TEXT DEFAULT '08:00',
      is_active BOOLEAN DEFAULT TRUE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await pool.query(`
    ALTER TABLE patient_events
    ADD COLUMN IF NOT EXISTS notification_time TEXT DEFAULT '08:00';
  `);

  // "Send to my phone" replaces the email / WhatsApp boxes (neither was ever sending).
  await pool.query(`ALTER TABLE patient_events ADD COLUMN IF NOT EXISTS send_push BOOLEAN;`);
  await pool.query(`
    UPDATE patient_events SET send_push = (COALESCE(send_email, FALSE) OR COALESCE(send_whatsapp, FALSE))
    WHERE send_push IS NULL;
  `);

  // patient_event_occurrences
  await pool.query(`
    CREATE TABLE IF NOT EXISTS patient_event_occurrences (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      occurrence_date TEXT NOT NULL,
      reminder_kind TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'in_app',
      status TEXT NOT NULL DEFAULT 'pending',
      sent_at TIMESTAMP,
      error_message TEXT,
      UNIQUE(event_id, occurrence_date, reminder_kind, channel)
    );
  `);

  // patient_treatments
  await pool.query(`
    CREATE TABLE IF NOT EXISTS patient_treatments (
      id TEXT PRIMARY KEY,
      patient_id TEXT NOT NULL,
      name TEXT NOT NULL,
      treatment_type TEXT DEFAULT '',
      frequency_value INTEGER DEFAULT 1,
      frequency_unit TEXT DEFAULT 'weeks',
      start_date TEXT,
      last_treatment_date TEXT,
      notes TEXT DEFAULT '',
      is_active BOOLEAN DEFAULT TRUE,
      active_block_count INTEGER DEFAULT 0,
      break_count INTEGER DEFAULT 1,
      break_unit TEXT DEFAULT 'weeks',
      duration_days INTEGER DEFAULT 1,
      pause_start_date TEXT DEFAULT NULL,
      pause_end_date TEXT DEFAULT NULL,
      display_mode TEXT DEFAULT 'standard',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await pool.query(`
    ALTER TABLE patient_treatments
    ADD COLUMN IF NOT EXISTS active_block_count INTEGER DEFAULT 0;
  `);

  await pool.query(`
    ALTER TABLE patient_treatments
    ADD COLUMN IF NOT EXISTS break_count INTEGER DEFAULT 1;
  `);

  await pool.query(`
    ALTER TABLE patient_treatments
    ADD COLUMN IF NOT EXISTS break_unit TEXT DEFAULT 'weeks';
  `);

  await pool.query(`
    ALTER TABLE patient_treatments
    ADD COLUMN IF NOT EXISTS duration_days INTEGER DEFAULT 1;
  `);

  await pool.query(`
    ALTER TABLE patient_treatments
    ADD COLUMN IF NOT EXISTS pause_start_date TEXT DEFAULT NULL;
  `);

  await pool.query(`
    ALTER TABLE patient_treatments
    ADD COLUMN IF NOT EXISTS pause_end_date TEXT DEFAULT NULL;
  `);

  await pool.query(`
    ALTER TABLE patient_treatments
    ADD COLUMN IF NOT EXISTS display_mode TEXT DEFAULT 'standard';
  `);

  // treatment_reminder_rules
  await pool.query(`
    CREATE TABLE IF NOT EXISTS treatment_reminder_rules (
      id TEXT PRIMARY KEY,
      treatment_id TEXT NOT NULL,
      trigger_type TEXT NOT NULL,
      offset_value INTEGER DEFAULT 0,
      offset_unit TEXT DEFAULT 'days',
      message TEXT DEFAULT '',
      repeat_each_cycle BOOLEAN DEFAULT TRUE,
      is_active BOOLEAN DEFAULT TRUE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // treatment_reminder_occurrences
  await pool.query(`
    CREATE TABLE IF NOT EXISTS treatment_reminder_occurrences (
      id TEXT PRIMARY KEY,
      rule_id TEXT NOT NULL,
      occurrence_date TEXT NOT NULL,
      dismissed_at TIMESTAMP,
      UNIQUE(rule_id, occurrence_date)
    );
  `);

  // push_subscriptions — one row per patient phone/browser that allowed notifications
  await pool.query(`
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      endpoint     TEXT PRIMARY KEY,
      patient_id   TEXT NOT NULL,
      subscription TEXT NOT NULL,
      created_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_push_subscriptions_patient
    ON push_subscriptions(patient_id);
  `);

  // therapist_push_subscriptions — the therapist's own phones (e.g. "a patient forgot their code")
  await pool.query(`
    CREATE TABLE IF NOT EXISTS therapist_push_subscriptions (
      endpoint     TEXT PRIMARY KEY,
      therapist_id TEXT NOT NULL,
      subscription TEXT NOT NULL,
      created_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Patient login code: a 4-digit code the patient chooses (stored hashed only).
  await pool.query(`ALTER TABLE patients ADD COLUMN IF NOT EXISTS pin_hash TEXT DEFAULT NULL;`);
  await pool.query(`ALTER TABLE patients ADD COLUMN IF NOT EXISTS pin_reset_requested_at TIMESTAMP DEFAULT NULL;`);

  // "Plan updated" message: set when the therapist presses the notify button,
  // cleared (seen) when the patient closes the message in the app.
  await pool.query(`
    ALTER TABLE patients ADD COLUMN IF NOT EXISTS plan_updated_at TIMESTAMP DEFAULT NULL;
  `);

  await pool.query(`
    ALTER TABLE patients ADD COLUMN IF NOT EXISTS plan_seen_at TIMESTAMP DEFAULT NULL;
  `);

  // ===== INDEXES =====

  // exercises
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_exercises_patient_day
    ON exercises(patient_id, day_key);
  `);

  // reports
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_reports_patient
    ON reports(patient_id);
  `);

  // patients
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_patients_therapist
    ON patients(therapist_id);
  `);

  // share_pages
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_share_pages_patient
    ON share_pages(patient_id);
  `);

  // patient_events
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_patient_events_patient
    ON patient_events(patient_id);
  `);

  // patient_event_occurrences
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_patient_event_occurrences_event
    ON patient_event_occurrences(event_id);
  `);

  // patient_treatments
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_patient_treatments_patient
    ON patient_treatments(patient_id);
  `);

  // treatment_reminder_rules
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_treatment_reminder_rules_treatment
    ON treatment_reminder_rules(treatment_id);
  `);

  // treatment_reminder_occurrences
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_treatment_reminder_occurrences_rule
    ON treatment_reminder_occurrences(rule_id);
  `);

  // day_plans
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_day_plans_patient
    ON day_plans(patient_id);
  `);

  // usage_events — how patients use the app (routes/usage.js): a fixed action name,
  // an optional fixed detail word and seconds. No free text.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS usage_events (
      id          BIGSERIAL PRIMARY KEY,
      patient_id  TEXT NOT NULL,
      at          TIMESTAMPTZ NOT NULL,
      action      TEXT NOT NULL,
      detail      TEXT,
      secs        INTEGER,
      received_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_usage_events_patient_at ON usage_events(patient_id, at);`);
  // The phone gives each record a random id, so a batch that is sent twice is saved once.
  await pool.query(`ALTER TABLE usage_events ADD COLUMN IF NOT EXISTS client_id TEXT;`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_usage_events_client ON usage_events(patient_id, client_id);`);

  // Exercise photos are sent by link (services/images.js): img_hash is the photo's SHA-256,
  // kept up to date by a trigger whenever img_data changes.
  // True when the photo holds the start and end positions side by side (patient sees them play in turn).
  await pool.query(`ALTER TABLE exercises ADD COLUMN IF NOT EXISTS img_split BOOLEAN NOT NULL DEFAULT FALSE;`);
  await pool.query(`ALTER TABLE exercises ADD COLUMN IF NOT EXISTS img_hash TEXT;`);
  // Each exercise photo once, by its SHA-256 (see services/images.js).
  await pool.query(`
    CREATE TABLE IF NOT EXISTS exercise_images (
      hash TEXT PRIMARY KEY,
      img_data TEXT NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_exercises_img_hash ON exercises(img_hash);`);
  await pool.query(`
    CREATE OR REPLACE FUNCTION exercises_set_img_hash() RETURNS trigger AS $$
    BEGIN
      -- A new photo: keep it once in exercise_images and leave only its hash on the row.
      -- No photo in the row: keep the hash the row was given (a copy of another exercise),
      -- or none when the save cleared it.
      IF NEW.img_data IS NOT NULL AND NEW.img_data <> '' THEN
        NEW.img_hash := encode(sha256(convert_to(NEW.img_data, 'UTF8')), 'hex');
        INSERT INTO exercise_images (hash, img_data) VALUES (NEW.img_hash, NEW.img_data) ON CONFLICT (hash) DO NOTHING;
        NEW.img_data := NULL;
      END IF;
      RETURN NEW;
    END $$ LANGUAGE plpgsql;
  `);
  await pool.query(`DROP TRIGGER IF EXISTS trg_exercises_img_hash ON exercises;`);
  await pool.query(`
    CREATE TRIGGER trg_exercises_img_hash BEFORE INSERT OR UPDATE OF img_data ON exercises
    FOR EACH ROW EXECUTE FUNCTION exercises_set_img_hash();
  `);



  // The therapist's exercise library (routes/library.js); its photo hash is kept like the exercises'.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS exercise_library (
      id TEXT PRIMARY KEY,
      therapist_id TEXT NOT NULL,
      type TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      equipment TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      link TEXT,
      body_area TEXT DEFAULT '',
      aerobic_equipment TEXT,
      img_data TEXT,
      img_hash TEXT,
      img_split BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);
  // More than one type for a library exercise (e.g. Strength and Stretching): the first is `type`, the rest here
  await pool.query(`ALTER TABLE exercise_library ADD COLUMN IF NOT EXISTS extra_types TEXT;`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_library_therapist ON exercise_library(therapist_id);`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_library_img_hash ON exercise_library(img_hash);`);
  // Same trigger function as exercises (defined in pg.js): keeps img_hash = SHA-256 of img_data.
  await pool.query(`DROP TRIGGER IF EXISTS trg_library_img_hash ON exercise_library;`);
  await pool.query(`
    CREATE TRIGGER trg_library_img_hash BEFORE INSERT OR UPDATE OF img_data ON exercise_library
    FOR EACH ROW EXECUTE FUNCTION exercises_set_img_hash();
  `);

  // Exercises the therapist removed from the library or said "Not now" to: never offered again from plans.
  // key = 'h:' + picture SHA-256, or 'n:' + name without capitals, spaces and punctuation.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS library_dismissed (
      therapist_id TEXT NOT NULL,
      key TEXT NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (therapist_id, key)
    );
  `);

  await moveImagesToSharedStore();

  console.log('✅ Tables ready');
}

// Photos that rows still hold themselves go to exercise_images once, and the rows keep only
// the hash. Safe to run on every start: it only touches rows that still hold a photo, and a
// row is cleared only when its photo is in the shared store.
async function moveImagesToSharedStore() {
  let moved = 0;
  for (const table of ['exercises', 'exercise_library']) {
    await pool.query(`
      INSERT INTO exercise_images (hash, img_data)
      SELECT DISTINCT ON (h) h, img_data FROM (
        SELECT encode(sha256(convert_to(img_data, 'UTF8')), 'hex') AS h, img_data
          FROM ${table} WHERE img_data IS NOT NULL AND img_data <> '') x
      ON CONFLICT (hash) DO NOTHING;
    `);
    const r = await pool.query(`
      UPDATE ${table} t SET img_hash = i.hash, img_data = NULL
        FROM exercise_images i
       WHERE t.img_data IS NOT NULL AND t.img_data <> ''
         AND i.hash = encode(sha256(convert_to(t.img_data, 'UTF8')), 'hex') AND i.img_data = t.img_data;
    `);
    moved += r.rowCount;
  }
  if (moved) {
    console.log(`🖼️ Moved ${moved} exercise photos to the shared store`);
    // Give the freed space back (short lock; only after a move).
    await pool.query('VACUUM FULL exercises');
    await pool.query('VACUUM FULL exercise_library');
  }
}

// ===== TEST CONNECTION =====
async function testPgConnection() {
  try {
    await initDB();
    const result = await pool.query('SELECT NOW() AS now');
    console.log('✅ Postgres connected:', result.rows[0].now);
  } catch (err) {
    console.error('❌ Postgres error:', err.message);
    process.exit(1);
  }
}

module.exports = { pool, testPgConnection, moveImagesToSharedStore };
