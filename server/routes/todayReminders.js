// GET /api/reminders/today
// One list for the therapist: today's treatment days, treatment reminders and clinical
// events for all their active patients, each with the patient's name, so they need not
// open every patient to see what is due today.
const router = require('express').Router();
const { pool } = require('../pg');
const { authTherapist } = require('../middleware/auth');
const ev = require('./events').helpers;
const tx = require('./treatments').helpers;

function todayInClinic() {
  const tz = process.env.CLINIC_TIMEZONE || 'Asia/Jerusalem';
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
}

router.get('/today', authTherapist, async (req, res) => {
  try {
    const today = todayInClinic();
    const { rows: patients } = await pool.query(
      "SELECT id, name FROM patients WHERE therapist_id = $1 AND status = 'active'",
      [req.user.id]
    );
    if (!patients.length) return res.json({ date: today, items: [] });
    const ids = patients.map(p => p.id);
    const nameOf = Object.fromEntries(patients.map(p => [p.id, p.name]));
    const items = [];

    // Clinical events: the event day itself, and the before/after reminders set on the event
    const { rows: events } = await pool.query(
      'SELECT * FROM patient_events WHERE patient_id = ANY($1::text[]) AND is_active = true', [ids]);
    for (const raw of events) {
      const e = ev.parseEvent(raw);
      const add = (occurrenceDate, kind, offsetValue, offsetUnit) => items.push({
        patient_id: e.patient_id, patient_name: nameOf[e.patient_id], kind: 'event',
        priority: e.priority || 'info',
        text: ev.reminderText({ title: e.title, occurrenceDate, reminderKind: kind, offsetValue, offsetUnit, eventTime: e.event_time }),
      });
      if (ev.isOccurrenceDate(e, today)) add(today, 'event_day', 0, 'days');
      if (e.pre_reminder_enabled) {
        const occ = ev.addDays(today, ev.offsetDays(e.pre_reminder_offset_value, e.pre_reminder_offset_unit));
        if (occ !== today && ev.isOccurrenceDate(e, occ)) add(occ, 'before', e.pre_reminder_offset_value, e.pre_reminder_offset_unit);
      }
      if (e.post_reminder_enabled) {
        const occ = ev.addDays(today, -ev.offsetDays(e.post_reminder_offset_value, e.post_reminder_offset_unit));
        if (occ !== today && ev.isOccurrenceDate(e, occ)) add(occ, 'after', e.post_reminder_offset_value, e.post_reminder_offset_unit);
      }
    }

    // Treatments: a treatment day today, and reminder rules that fall on today
    const { rows: treatments } = await pool.query(
      'SELECT * FROM patient_treatments WHERE patient_id = ANY($1::text[]) AND is_active = true', [ids]);
    for (const raw of treatments) {
      const t = tx.parseTreatment(raw);
      if (!t.start_date) continue;
      if ((t.display_mode || 'standard') !== 'hidden') {
        const cycles = tx.getCyclesInRange(
          t.start_date, t.frequency_value, t.frequency_unit, t.last_treatment_date || null,
          today, today, t.active_block_count || 0, t.break_count || 0, t.break_unit || 'weeks',
          t.pause_start_date || null, t.pause_end_date || null);
        if (cycles.some(c => !c.isPaused)) {
          items.push({ patient_id: raw.patient_id, patient_name: nameOf[raw.patient_id], kind: 'treatment',
            text: `Treatment day: ${t.name}` });
        }
      }
      const { rows: rules } = await pool.query(
        'SELECT * FROM treatment_reminder_rules WHERE treatment_id = $1', [t.id]);
      if (!rules.length) continue;
      const { rows: dismissed } = await pool.query(
        `SELECT rule_id, occurrence_date FROM treatment_reminder_occurrences
         WHERE rule_id = ANY($1::text[]) AND dismissed_at IS NOT NULL`, [rules.map(r => r.id)]);
      for (const r of tx.computeReminders(t, rules.map(tx.parseRule), today, today, dismissed)) {
        if (r.trigger_type === 'during_week') continue;
        const timing = tx.timingLabel(r.trigger_type, r.offset_value, r.offset_unit);
        items.push({ patient_id: raw.patient_id, patient_name: nameOf[raw.patient_id], kind: 'reminder',
          text: `${r.treatment_name}: ${timing}${r.message ? ' · ' + r.message : ''}` });
      }
    }

    items.sort((a, b) => String(a.patient_name).localeCompare(String(b.patient_name)));
    res.json({ date: today, items });
  } catch (err) {
    console.error('[reminders/today]', err.message);
    res.status(500).json({ error: 'Could not load today\'s reminders' });
  }
});

module.exports = router;
