// One place for "may this user see this patient?" (used by every patient route).
const { pool } = require('../pg');

// True when the patient belongs to this therapist.
async function isTherapistsPatient(therapistId, patientId) {
  if (!therapistId || !patientId) return false;
  const { rows } = await pool.query(
    'SELECT 1 FROM patients WHERE id = $1 AND therapist_id = $2 LIMIT 1',
    [patientId, therapistId]
  );
  return rows.length > 0;
}

// Therapist: only their own patients. Patient: only themselves.
async function canAccessPatient(user, patientId) {
  if (!user) return false;
  if (user.role === 'therapist') return isTherapistsPatient(user.id, patientId);
  return user.role === 'patient' && user.id === patientId;
}

module.exports = { isTherapistsPatient, canAccessPatient };
