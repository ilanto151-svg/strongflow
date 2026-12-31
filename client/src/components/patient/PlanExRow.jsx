import { TYPE_META } from '../../constants';
import Icon from '../shared/Icon';

// One exercise in the patient's Plan, like the Today cards: icon, name, big numbers.
export default function PlanExRow({ ex }) {
  const meta = TYPE_META[ex.type] || TYPE_META.other;
  const stats = [];
  if (ex.sets) stats.push([ex.sets, 'Sets']);
  if (ex.reps) stats.push([ex.reps, 'Reps']);
  if (ex.duration) stats.push([ex.duration, 'Time']);
  return (
    <div className="plan-ex">
      <span className="plan-ex-icon" style={{ color: meta.color }}><Icon name={meta.iconName} size={20} /></span>
      <div className="plan-ex-body">
        <div className="plan-ex-name">{ex.name}</div>
        {(stats.length > 0 || ex.equipment) && (
          <div className="plan-ex-stats">
            {stats.map(([v, l]) => (
              <span key={l} className="plan-ex-stat" style={{ '--st': meta.color }}><b>{v}</b><small>{l}</small></span>
            ))}
            {ex.equipment && <span className="plan-ex-stat equip"><b>{ex.equipment}</b><small>Equipment</small></span>}
          </div>
        )}
      </div>
    </div>
  );
}
