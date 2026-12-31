// The exercise types the app knows. Balance and stretching are planned like strength
// (sets, reps or hold time, rest); "other" stays time based.
const EXERCISE_TYPES = ['resistance', 'aerobic', 'balance', 'stretching', 'other'];
const TYPE_LABELS = { resistance: 'Resistance', aerobic: 'Aerobic', balance: 'Balance', stretching: 'Stretching', other: 'Other' };
module.exports = { EXERCISE_TYPES, TYPE_LABELS };
