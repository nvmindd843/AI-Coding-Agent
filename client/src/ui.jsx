/** Small shared presentational pieces used across pages. */
import { Link } from 'react-router-dom';

export const TOPIC_LABEL = (slug) =>
  String(slug ?? '')
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

export const ROLE_LABEL = {
  student: 'Student',
  instructor: 'Faculty / Mentor',
  admin: 'Administrator',
};

export const STATUS_LABEL = {
  passed: 'Passed',
  wrong_answer: 'Wrong Answer',
  compile_error: 'Compilation Error',
  runtime_error: 'Runtime Error',
  tle: 'Time Limit Exceeded',
  mle: 'Memory Limit Exceeded',
};

export const verdictTone = (verdict) => {
  if (verdict === 'Accepted') return 'ok';
  if (verdict === 'Partially Accepted') return 'warn';
  return 'bad';
};

export function Pill({ tone, children }) {
  return <span className={`pill ${tone ?? ''}`}>{children}</span>;
}

export function Stat({ label, value, hint }) {
  return (
    <div className="card stat">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {hint ? <div className="hint">{hint}</div> : null}
    </div>
  );
}

export function Meter({ value, max = 100 }) {
  const pct = Math.max(0, Math.min(100, (Number(value) / max) * 100));
  const tone = pct >= 75 ? 'ok' : pct >= 50 ? '' : pct >= 25 ? 'warn' : 'bad';
  return (
    <div className={`meter ${tone}`} role="meter" aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.round(Number(value) || 0)}>
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Empty({ children, action }) {
  return (
    <div className="empty">
      <div>{children}</div>
      {action ? <div style={{ marginTop: 12 }}>{action}</div> : null}
    </div>
  );
}

export function Loading({ rows = 3 }) {
  return (
    <div className="grid cols-3">
      {Array.from({ length: rows }, (_, i) => (
        <div className="skeleton" key={i} />
      ))}
    </div>
  );
}

export function ErrorBox({ error, onRetry }) {
  if (!error) return null;
  return (
    <div className="alert error" role="alert">
      <div>{error}</div>
      {onRetry ? (
        <button className="sm ghost" style={{ marginTop: 8 }} onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

/**
 * "Explain this error" — a deterministic pattern match on the raw error
 * text shown alongside it, from server/src/evaluation/explainError.js.
 * Renders nothing when the server found no match (`e` is null/undefined),
 * since a guess dressed up as an explanation is worse than no explanation.
 */
export function ExplainError({ e }) {
  if (!e) return null;
  return (
    <div className="alert" style={{ borderColor: 'var(--info-border)', background: 'var(--info-bg)', margin: '10px 0 0' }}>
      <div style={{ fontWeight: 650, color: 'var(--info)', marginBottom: 4 }}>
        Explain this error — {e.title}
      </div>
      <div style={{ color: 'var(--text)' }}>{e.explanation}</div>
    </div>
  );
}

export const fmtScore = (n) => (n == null ? '—' : `${Math.round(Number(n) * 10) / 10}`);

export const fmtMs = (ms) => {
  if (ms == null) return '—';
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`;
};

export const fmtMemory = (kb, sampled = true) => {
  if (!kb || !sampled) return 'not measured';
  return kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.round(kb)} KB`;
};

export const fmtDate = (iso) => {
  if (!iso) return '—';
  // SQLite writes "YYYY-MM-DD HH:MM:SS" in UTC.
  const d = new Date(iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
};

export function SubmissionRow({ s }) {
  return (
    <tr>
      <td>
        <Link to={`/submissions/${s.id}`}>{s.questionTitle ?? s.title}</Link>
        {/* Identical to an earlier submission, so it is shown but not counted. */}
        {s.isRepeat ? <> <Pill>repeat</Pill></> : null}
        <div style={{ color: 'var(--text-faint)', fontSize: 12 }}>{s.id}</div>
      </td>
      <td>
        <Pill>{TOPIC_LABEL(s.topic)}</Pill>
      </td>
      <td>
        <Pill tone={s.difficulty}>{s.difficulty}</Pill>
      </td>
      <td className="mono">{s.language}</td>
      <td>
        <Pill tone={verdictTone(s.verdict)}>{s.verdict}</Pill>
      </td>
      <td>
        <strong>{fmtScore(s.score)}</strong>
        <span style={{ color: 'var(--text-faint)' }}>
          {' '}
          ({s.passed}/{s.total})
        </span>
      </td>
      <td style={{ color: 'var(--text-dim)', whiteSpace: 'nowrap' }}>{fmtDate(s.submittedAt ?? s.at)}</td>
    </tr>
  );
}

/**
 * Shared chart system, so every visualisation reads as one family.
 *
 * `series` is a FIXED order — hues are assigned by position and never cycled or
 * reassigned when a filter changes the series count, so a colour always means
 * the same entity. The four steps were validated against the white chart
 * surface for the OKLCH lightness band, chroma floor, adjacent-pair
 * colour-vision separation, and 3:1 contrast.
 *
 * Status colours (pass/fail/verdict) are deliberately NOT drawn from this list —
 * they are reserved and always ship with a text label beside them.
 */
export const CHART = {
  // Structural tones (axes, grid, tooltip chrome) read CSS custom properties
  // rather than fixed hex, so a chart repaints correctly for dark mode with
  // no page-by-page changes — Recharts applies these as real inline style /
  // SVG presentation-attribute values, which resolve var() against whatever
  // [data-theme] is active exactly as a stylesheet rule would.
  surface: 'var(--bg-elev)',
  grid: 'var(--border-soft)',
  axis: 'var(--text-faint)',
  // Data-series colours are deliberately NOT theme tokens — a chart's marks
  // should stay the same vivid, identifiable hue whether the page is light
  // or dark, the same way a brand colour does.
  series: ['#3b82f6', '#d97706', '#8b5cf6', '#0d9488'],
  /** Ordinal ramp for difficulty — one hue, three steps, light to dark. */
  ordinal: ['#7fb0fb', '#3b82f6', '#1d4ed8'],
  axisProps: {
    stroke: 'var(--text-faint)',
    tick: { fill: 'var(--text-faint)', fontSize: 11 },
    tickLine: false,
    axisLine: { stroke: 'var(--border-soft)' },
  },
  gridProps: { stroke: 'var(--border-soft)', strokeDasharray: '3 3', vertical: false },
  /** Hover highlight behind a bar; kept very faint so the mark stays dominant. */
  barCursor: { fill: 'var(--text)', fillOpacity: 0.05 },
  tooltip: {
    cursor: { stroke: 'var(--accent)', strokeWidth: 1, strokeDasharray: '3 3' },
    contentStyle: {
      background: 'var(--bg-elev)',
      border: '1px solid var(--border)',
      borderRadius: 8,
      color: 'var(--text)',
      fontSize: 12,
      padding: '8px 10px',
      boxShadow: 'var(--shadow-md)',
    },
    labelStyle: { color: 'var(--text-dim)', marginBottom: 4 },
  },
  legendStyle: { fontSize: 12, color: 'var(--text-dim)' },
  /** Fixed verdict colours for scatter/point charts — matches the --ok/--warn/--bad tokens. */
  verdict: {
    Accepted: '#15803d',
    'Partially Accepted': '#b45309',
  },
  verdictFallback: '#b91c1c',
};
