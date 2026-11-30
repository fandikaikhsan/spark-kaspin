import { SESSION_CODES, type SchedulePreferences, type SessionCode } from "./schedule-preferences";
export type SessionWeights = Partial<Record<SessionCode, number>>;
/** Largest-remainder rounding keeps every automatic allocation at exactly 100.0%. */
function distribute(codes: SessionCode[], total: number, scores: SessionWeights): SessionWeights {
  if (!codes.length) return {};
  const units = Math.round(total * 10), sum = codes.reduce((n, code) => n + Math.max(0, scores[code] || 0), 0);
  const shares = codes.map((code, index) => { const exact = units * (sum ? Math.max(0, scores[code] || 0) / sum : 1 / codes.length); return { code, index, exact, units: Math.floor(exact) }; });
  let remaining = units - shares.reduce((n, share) => n + share.units, 0);
  const ranked = [...shares].sort((a, b) => (b.exact - b.units) - (a.exact - a.units) || a.index - b.index);
  for (const share of ranked) { if (remaining-- > 0) share.units++; }
  return Object.fromEntries(shares.map(share => [share.code, share.units / 10]));
}
export function equalSessionWeights(allowed: SessionCode[]): SessionWeights { return distribute(allowed, 100, {}); }
export function prioritySessionWeights(allowed: SessionCode[], priority: SessionCode[]): SessionWeights {
  return distribute(allowed, 100, Object.fromEntries(allowed.map(code => [code, priority.includes(code) ? 2 : 1])));
}
export function rebalanceSessionWeights(weights: SessionWeights, allowed: SessionCode[], edited: SessionCode, percent: number): SessionWeights {
  if (!allowed.includes(edited) || !Number.isFinite(percent)) return distribute(allowed, 100, weights);
  if (allowed.length === 1) return { [edited]: 100 };
  const value = Math.round(Math.max(0, Math.min(100, percent)) * 10) / 10;
  return { [edited]: value, ...distribute(allowed.filter(code => code !== edited), 100 - value, weights) };
}
export function allowedSessionWeights(weights: SessionWeights, previous: SessionCode[], allowed: SessionCode[]): SessionWeights {
  const added = allowed.filter(code => !previous.includes(code));
  if (!added.length) return distribute(allowed, 100, weights);
  const newShare = 100 / allowed.length;
  return { ...distribute(allowed.filter(code => !added.includes(code)), 100 - newShare * added.length, weights), ...distribute(added, newShare * added.length, {}) };
}
export function initialSessionWeights(p: SchedulePreferences): SessionWeights {
  if (Object.keys(p.session_weights).length) return distribute(p.allowed_sessions, 100, p.session_weights);
  if (p.morning_percent != null) {
    const morning = p.allowed_sessions.filter(code => ["S1", "S2"].includes(code)), later = p.allowed_sessions.filter(code => !morning.includes(code));
    if (morning.length && later.length) return { ...distribute(morning, p.morning_percent, {}), ...distribute(later, 100 - p.morning_percent, {}) };
  }
  return p.preferred_sessions.length ? prioritySessionWeights(p.allowed_sessions, p.preferred_sessions) : equalSessionWeights(p.allowed_sessions);
}
export function sessionWeightsValid(weights: SessionWeights, allowed: SessionCode[]): boolean {
  return Object.keys(weights).length === allowed.length && Object.entries(weights).every(([code, percent]) => SESSION_CODES.includes(code as SessionCode) && allowed.includes(code as SessionCode) && typeof percent === "number" && Number.isFinite(percent) && percent >= 0 && percent <= 100 && Math.abs(percent * 10 - Math.round(percent * 10)) < 1e-7) && Math.abs(Object.values(weights).reduce((n, percent) => n + (percent || 0), 0) - 100) < 1e-7;
}
