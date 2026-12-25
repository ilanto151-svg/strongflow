// Target session RPE per exercise type.
// New plans keep one target per type ({ resistance: 7, aerobic: 4 }); older plans
// have one target for the whole day, which then counts for every type.
export function targetForType(single, types, type) {
  const v = types?.[type];
  if (v !== undefined && v !== null && v !== '') return Number(v);
  return single != null ? Number(single) : null;
}

// The types to set targets for on a day: those it has, or strength + aerobic when empty.
export function targetTypesForDay(dayExercises) {
  const seen = [];
  dayExercises.forEach(e => { if (!seen.includes(e.type)) seen.push(e.type); });
  return seen.length ? seen : ['resistance', 'aerobic'];
}
