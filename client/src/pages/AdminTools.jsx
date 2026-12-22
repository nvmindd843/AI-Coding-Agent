import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, downloadFile } from '../api.js';
import { Pill, Stat, Empty, ErrorBox, Loading, fmtDate } from '../ui.jsx';

const fmtBytes = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const pct = (x) => `${(x * 100).toFixed(1)}%`;
const fmtUptime = (s) => (s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 60)}m ${s % 60}s`);

/** Platform health: execution queue, run times and error rates (auto-refreshing). */
export function HealthPanel() {
  const [h, setH] = useState(null);
  const [error, setError] = useState(null);

  const load = () => api('/admin/health').then((r) => { setH(r); setError(null); }).catch((e) => setError(e.message));
  useEffect(() => {
    load();
    const id = setInterval(load, 10_000);
    return () => clearInterval(id);
  }, []);

  if (!h) return <>{error ? <ErrorBox error={error} /> : <Loading rows={3} />}</>;
  const total = Math.max(1, h.last24h.submissions);
  const hot = h.queue.saturation >= 1 || h.queue.queued > 0;
  const maxRuns = Math.max(1, ...h.last24h.hourly.map((x) => x.runs));

  return (
    <>
      <ErrorBox error={error} />
      <div className="grid cols-4" style={{ marginBottom: 14 }}>
        <Stat label="Executing now" value={`${h.queue.active} / ${h.queue.limit}`} hint={hot ? 'at capacity' : 'capacity available'} />
        <Stat label="Queue depth" value={h.queue.queued} hint={h.queue.queued ? 'runs waiting for a slot' : 'nothing waiting'} />
        <Stat label="Runs (24 h)" value={h.last24h.submissions} />
        <Stat label="Fault rate (24 h)" value={pct(h.last24h.faultRate)} hint="runtime / compile / time / memory errors" />
      </div>

      <div className="grid cols-2" style={{ marginBottom: 14 }}>
        <div className="card">
          <h3>Run times (24 h)</h3>
          <table>
            <tbody>
              <tr><td style={{ color: 'var(--text-dim)' }}>Average per submission</td><td className="mono">{h.last24h.avgMs} ms</td></tr>
              <tr><td style={{ color: 'var(--text-dim)' }}>95th percentile</td><td className="mono">{h.last24h.p95Ms} ms</td></tr>
            </tbody>
          </table>
          <h4 style={{ margin: '14px 0 6px' }}>Verdict mix</h4>
          {Object.keys(h.last24h.verdicts).length === 0 ? (
            <Empty>No submissions in the last 24 hours.</Empty>
          ) : (
            <table>
              <tbody>
                {Object.entries(h.last24h.verdicts).sort((a, b) => b[1] - a[1]).map(([v, n]) => (
                  <tr key={v}><td>{v}</td><td className="mono">{n}</td><td className="mono" style={{ color: 'var(--text-faint)' }}>{pct(n / total)}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="card">
          <h3>Server</h3>
          <table>
            <tbody>
              <tr><td style={{ color: 'var(--text-dim)' }}>Uptime</td><td className="mono">{fmtUptime(h.process.uptimeSeconds)}</td></tr>
              <tr><td style={{ color: 'var(--text-dim)' }}>Memory (RSS)</td><td className="mono">{h.process.rssMb} MB</td></tr>
              <tr><td style={{ color: 'var(--text-dim)' }}>Node</td><td className="mono">{h.process.node}</td></tr>
              <tr><td style={{ color: 'var(--text-dim)' }}>Database size</td><td className="mono">{fmtBytes(h.database.sizeBytes)}</td></tr>
              <tr>
                <td style={{ color: 'var(--text-dim)' }}>Backups</td>
                <td className="mono">
                  {h.backups.managed
                    ? `Managed (${h.backups.provider ?? 'PostgreSQL'})`
                    : `${h.backups.count}${h.backups.latest ? ` · latest ${fmtDate(h.backups.latest)}` : ''}`}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <h3>Submissions per hour</h3>
        {h.last24h.hourly.length === 0 ? (
          <Empty>No activity in the last 24 hours.</Empty>
        ) : (
          <table>
            <caption className="sr-only">Submissions and faults per hour, UTC</caption>
            <thead><tr><th scope="col">Hour (UTC)</th><th scope="col">Runs</th><th scope="col">Faults</th><th scope="col" style={{ width: '50%' }}>Volume</th></tr></thead>
            <tbody>
              {h.last24h.hourly.map((x) => (
                <tr key={x.hour}>
                  <td className="mono">{x.hour}</td>
                  <td className="mono">{x.runs}</td>
                  <td className="mono">{x.faults}</td>
                  <td>
                    <div className="goal-bar" aria-hidden="true"><span style={{ width: `${(x.runs / maxRuns) * 100}%` }} /></div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

/** Database backups: take one now, see the schedule, stage a restore. */
export function BackupsPanel() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(null);

  const load = () => api('/admin/backups').then(setData).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  const act = async (fn, okMessage) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const r = await fn();
      if (okMessage) setNotice(typeof okMessage === 'function' ? okMessage(r) : okMessage);
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card">
      <h3>Database backups</h3>
      {data?.managed ? (
        <>
          <div className="card-sub">
            {data.message ?? 'Database backups are managed automatically by Supabase / PostgreSQL.'}
          </div>
          <div className="alert ok" role="status">
            Provider: <strong>{data.provider ?? 'Supabase / PostgreSQL'}</strong> — use your Supabase dashboard for automated daily backups and point-in-time recovery.
          </div>
        </>
      ) : (
        <>
          <div className="card-sub">
            {data?.schedule?.intervalHours
              ? `Automatic snapshot every ${data.schedule.intervalHours} h, keeping the newest ${data.schedule.keep}.`
              : 'Automatic backups are off (set BACKUP_INTERVAL_HOURS to enable).'}
            {' '}A restore is applied the next time the server starts, and the data it replaces is kept first.
          </div>

          <ErrorBox error={error} />
          {notice ? <div className="alert ok" role="status">{notice}</div> : null}

          {data?.pendingRestore ? (
            <div className="alert warn" role="status">
              Restore of <code>{data.pendingRestore}</code> is staged and will be applied on the next server restart.
              <div style={{ marginTop: 8 }}>
                <button className="sm" disabled={busy} onClick={() => act(() => api('/admin/backups/restore-pending', { method: 'DELETE' }), 'Pending restore cancelled.')}>Cancel restore</button>
              </div>
            </div>
          ) : null}

          <button className="primary" style={{ marginBottom: 14 }} disabled={busy} onClick={() => act(() => api('/admin/backups', { method: 'POST', body: {} }), (r) => `Backup created: ${r.name}`)}>
            {busy ? <span className="spin" /> : null} Back up now
          </button>

          {!data ? (
            <Loading rows={3} />
          ) : data.backups.length === 0 ? (
            <Empty>No backups yet.</Empty>
          ) : (
            <div className="table-scroll">
              <table>
                <thead><tr><th scope="col">File</th><th scope="col">Taken</th><th scope="col">Size</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {data.backups.map((b) => (
                    <tr key={b.name}>
                      <td className="mono" style={{ fontSize: 12 }}>{b.name}</td>
                      <td>{fmtDate(b.createdAt)}</td>
                      <td className="mono">{fmtBytes(b.sizeBytes)}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {confirming === b.name ? (
                          <>
                            <span style={{ marginRight: 8, fontSize: 12.5 }}>Replace current data on next start?</span>
                            <button className="sm bad" disabled={busy} onClick={() => { setConfirming(null); act(() => api(`/admin/backups/${b.name}/restore`, { method: 'POST', body: { confirm: true } }), (r) => r.message); }}>Yes, stage restore</button>{' '}
                            <button className="sm ghost" onClick={() => setConfirming(null)}>No</button>
                          </>
                        ) : (
                          <>
                            <button className="sm" disabled={busy} onClick={() => setConfirming(b.name)}>Restore…</button>{' '}
                            <button className="sm ghost" disabled={busy} aria-label={`Delete ${b.name}`} onClick={() => act(() => api(`/admin/backups/${b.name}`, { method: 'DELETE' }), 'Backup deleted.')}>Delete</button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

const SAMPLE = 'Name,SRN,RollNo,Mobile no,Email Id,Division,Semester,Course\n'
  + 'Asha Rao,SRN2026001,07,9876543210,asha.rao@example.edu,A,5,B.Tech CSE\n'
  + 'Vikram Shah,SRN2026002,12,9876501234,vikram.shah@example.edu,B,5,B.Tech CSE\n';

const fileToBase64 = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
  reader.onerror = () => reject(reader.error ?? new Error('Could not read the file.'));
  reader.readAsDataURL(file);
});

/**
 * Bulk import (CSV paste, or an uploaded .csv/.xlsx file, with a dry run) and
 * export of accounts. The recognised columns include the roster fields asked
 * for: Name, SRN, Roll No, Mobile no, Email Id, Division, Semester, Course.
 */
export function ImportExportPanel({ onChange }) {
  const [csv, setCsv] = useState('');
  const [xlsxFile, setXlsxFile] = useState(null); // { name, base64 }
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const fileRef = useRef(null);

  const onFile = async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setResult(null);
    setError(null);
    if (/\.(xlsx|xls)$/i.test(f.name)) {
      try {
        setXlsxFile({ name: f.name, base64: await fileToBase64(f) });
        setCsv('');
      } catch (err) {
        setError(err.message);
      }
    } else {
      setCsv(await f.text());
      setXlsxFile(null);
    }
  };

  const clearFile = () => {
    setXlsxFile(null);
    if (fileRef.current) fileRef.current.value = '';
  };

  const send = async (dryRun) => {
    setBusy(true);
    setError(null);
    try {
      const body = xlsxFile ? { xlsxBase64: xlsxFile.base64, dryRun } : { csv, dryRun };
      const r = await api('/admin/users/import', { method: 'POST', body });
      setResult(r);
      if (!dryRun) onChange?.();
    } catch (e) {
      setError(e.message);
      setResult(null);
    } finally {
      setBusy(false);
    }
  };

  const exportUsers = () => downloadFile('/admin/users/export.csv', 'students.csv').catch((e) => setError(e.message));
  const temp = result?.created.filter((c) => c.temporaryPassword) ?? [];
  const downloadTemp = () => {
    const body = ['email,name,role,temporary_password', ...temp.map((c) => [c.email, c.name, c.role, c.temporaryPassword].join(','))].join('\r\n');
    const url = URL.createObjectURL(new Blob([body], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'temporary-passwords.csv'; a.click();
    URL.revokeObjectURL(url);
  };

  const canSend = Boolean(xlsxFile) || csv.trim().length > 0;

  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <h3>Bulk import &amp; export</h3>
      <div className="card-sub">
        Upload a student roster as an Excel file (.xlsx) or CSV — columns Name, SRN, Roll No, Mobile no, Email Id,
        Division, Semester, Course (role and password are optional; a random temporary password is generated and
        shown once). Division, semester and course are stored as plain text for reference and do not affect
        Classes. Administrators are never created in bulk.
      </div>
      <ErrorBox error={error} />

      {xlsxFile ? (
        <div className="row" style={{ marginBottom: 10 }}>
          <span>Spreadsheet selected: <strong>{xlsxFile.name}</strong></span>
          <button className="sm ghost" onClick={clearFile}>Remove</button>
        </div>
      ) : (
        <div className="field">
          <label htmlFor="import-csv">CSV</label>
          <textarea id="import-csv" rows={5} className="mono" value={csv} onChange={(e) => { setCsv(e.target.value); setResult(null); }} placeholder={SAMPLE} />
        </div>
      )}
      <div className="row" style={{ marginBottom: 10 }}>
        <input ref={fileRef} type="file" accept=".csv,text/csv,.xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={onFile} aria-label="Choose a CSV or Excel file" style={{ maxWidth: 280 }} />
        <button disabled={busy || !canSend} onClick={() => send(true)}>Check (dry run)</button>
        <button className="primary" disabled={busy || !canSend} onClick={() => send(false)}>{busy ? <span className="spin" /> : null} Import</button>
        <span className="spacer" />
        <button onClick={exportUsers}>Export all students (CSV)</button>
      </div>

      {result ? (
        <div role="status">
          <div className={`alert ${result.skipped.length ? 'warn' : 'ok'}`}>
            {result.dryRun ? 'Dry run — nothing was created. ' : ''}
            {result.created.length} account{result.created.length === 1 ? '' : 's'} {result.dryRun ? 'would be created' : 'created'}
            {result.skipped.length ? `, ${result.skipped.length} skipped` : ''}.
          </div>
          {!result.dryRun && temp.length ? (
            <div className="alert" style={{ marginBottom: 10 }}>
              {temp.length} temporary password{temp.length === 1 ? '' : 's'} generated. They are shown only now — download and share them securely.{' '}
              <button className="sm" onClick={downloadTemp}>Download passwords (CSV)</button>
            </div>
          ) : null}
          {result.skipped.length ? (
            <table>
              <thead><tr><th scope="col">Line</th><th scope="col">Email</th><th scope="col">Why it was skipped</th></tr></thead>
              <tbody>{result.skipped.map((s, i) => <tr key={i}><td className="mono">{s.line}</td><td className="mono">{s.email}</td><td>{s.reason}</td></tr>)}</tbody>
            </table>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export { Pill };

const EMPTY_PROFILE = {
  srn: '', rollNo: '', mobile: '', division: '', semester: '', course: '',
  department: '', designation: '', academicYear: '', courseCode: '', userId: '',
};

/**
 * Create a single account of any role, with a chosen or generated password.
 * The extra fields shown depend on the role: a student gets roster fields
 * (SRN, roll number, division, semester, course), faculty gets the record
 * fields the admin asked for (department, designation, course code, etc).
 * All of it is plain descriptive text -- nothing here is validated against a
 * master list and none of it changes how Classes or join codes work.
 */
export function CreateAccountPanel({ onChange }) {
  const [form, setForm] = useState({ displayName: '', email: '', role: 'student', password: '' });
  const [profile, setProfile] = useState(EMPTY_PROFILE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [created, setCreated] = useState(null);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setP = (k) => (e) => setProfile((p) => ({ ...p, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setCreated(null);
    try {
      const profileToSend = Object.fromEntries(Object.entries(profile).filter(([, v]) => v.trim()));
      const r = await api('/admin/users', {
        method: 'POST',
        body: { ...form, password: form.password || undefined, profile: Object.keys(profileToSend).length ? profileToSend : undefined },
      });
      setCreated({ email: r.user.email, password: r.temporaryPassword ?? null });
      setForm({ displayName: '', email: '', role: form.role, password: '' });
      setProfile(EMPTY_PROFILE);
      onChange?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const isStudent = form.role === 'student';
  const isFaculty = form.role === 'instructor';

  return (
    <details className="card" style={{ marginBottom: 14 }}>
      <summary style={{ cursor: 'pointer', fontWeight: 650 }}>Add an account</summary>
      <form onSubmit={submit} style={{ marginTop: 12 }}>
        <div className="grid cols-2">
          <div className="field"><label htmlFor="ca-name">Name</label><input id="ca-name" value={form.displayName} onChange={set('displayName')} required maxLength={80} /></div>
          <div className="field"><label htmlFor="ca-email">Email</label><input id="ca-email" type="email" value={form.email} onChange={set('email')} required /></div>
          <div className="field">
            <label htmlFor="ca-role">Role</label>
            <select id="ca-role" value={form.role} onChange={set('role')}>
              <option value="student">Student</option>
              <option value="instructor">Faculty / Mentor</option>
              <option value="admin">Administrator</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="ca-pass">Password (optional)</label>
            <input id="ca-pass" type="text" className="mono" value={form.password} onChange={set('password')} minLength={8} placeholder="Leave blank to generate one" autoComplete="off" />
          </div>
        </div>

        {isStudent ? (
          <>
            <h4 style={{ margin: '4px 0 8px', fontSize: 12.5, color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Student record (optional)</h4>
            <div className="grid cols-2">
              <div className="field"><label htmlFor="ca-srn">SRN</label><input id="ca-srn" value={profile.srn} onChange={setP('srn')} maxLength={120} /></div>
              <div className="field"><label htmlFor="ca-roll">Roll No</label><input id="ca-roll" value={profile.rollNo} onChange={setP('rollNo')} maxLength={120} /></div>
              <div className="field"><label htmlFor="ca-mobile">Mobile no</label><input id="ca-mobile" value={profile.mobile} onChange={setP('mobile')} maxLength={120} /></div>
              <div className="field"><label htmlFor="ca-division">Division</label><input id="ca-division" value={profile.division} onChange={setP('division')} maxLength={120} /></div>
              <div className="field"><label htmlFor="ca-semester">Semester</label><input id="ca-semester" value={profile.semester} onChange={setP('semester')} maxLength={120} /></div>
              <div className="field"><label htmlFor="ca-course">Course</label><input id="ca-course" value={profile.course} onChange={setP('course')} maxLength={120} /></div>
            </div>
          </>
        ) : null}

        {isFaculty ? (
          <>
            <h4 style={{ margin: '4px 0 8px', fontSize: 12.5, color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Faculty record (optional)</h4>
            <div className="grid cols-2">
              <div className="field"><label htmlFor="ca-dept">Department</label><input id="ca-dept" value={profile.department} onChange={setP('department')} maxLength={120} /></div>
              <div className="field"><label htmlFor="ca-mobile2">Mobile no</label><input id="ca-mobile2" value={profile.mobile} onChange={setP('mobile')} maxLength={120} /></div>
              <div className="field"><label htmlFor="ca-userid">User Id</label><input id="ca-userid" value={profile.userId} onChange={setP('userId')} maxLength={120} /></div>
              <div className="field"><label htmlFor="ca-designation">Designation</label><input id="ca-designation" value={profile.designation} onChange={setP('designation')} maxLength={120} /></div>
              <div className="field"><label htmlFor="ca-course2">Course</label><input id="ca-course2" value={profile.course} onChange={setP('course')} maxLength={120} /></div>
              <div className="field"><label htmlFor="ca-year">Academic year</label><input id="ca-year" value={profile.academicYear} onChange={setP('academicYear')} maxLength={120} placeholder="e.g. 2026-27" /></div>
              <div className="field"><label htmlFor="ca-coursecode">Course code</label><input id="ca-coursecode" value={profile.courseCode} onChange={setP('courseCode')} maxLength={120} /></div>
              <div className="field"><label htmlFor="ca-semester2">Semester</label><input id="ca-semester2" value={profile.semester} onChange={setP('semester')} maxLength={120} /></div>
              <div className="field"><label htmlFor="ca-division2">Division</label><input id="ca-division2" value={profile.division} onChange={setP('division')} maxLength={120} /></div>
            </div>
          </>
        ) : null}

        <ErrorBox error={error} />
        {created ? (
          <div className="alert ok" role="status">
            Created <strong>{created.email}</strong>.{' '}
            {created.password ? <>Temporary password (shown once): <code className="mono" style={{ userSelect: 'all', fontWeight: 700 }}>{created.password}</code></> : 'They can sign in with the password you set.'}
          </div>
        ) : null}
        <button className="primary" disabled={busy}>{busy ? <span className="spin" /> : null} Create account</button>
      </form>
    </details>
  );
}

/** Per-account management menu: progress, edit name/email, sessions, temporary password, delete. */
export function UserManage({ u, onChange }) {
  const [mode, setMode] = useState(null); // null | 'edit' | 'delete'
  const [name, setName] = useState(u.displayName);
  const [email, setEmail] = useState(u.email);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [note, setNote] = useState(null);

  const run = async (fn, doneNote) => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await fn();
      if (doneNote) setNote(doneNote);
      onChange();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const saveEdit = (e) => {
    e.preventDefault();
    return run(async () => {
      if (name.trim() !== u.displayName) await api(`/admin/users/${u.id}`, { method: 'PATCH', body: { displayName: name.trim() } });
      if (email.trim().toLowerCase() !== u.email) await api(`/admin/users/${u.id}/email`, { method: 'PATCH', body: { email: email.trim() } });
      setMode(null);
    });
  };

  return (
    <div style={{ minWidth: 210 }}>
      {mode === 'edit' ? (
        <form onSubmit={saveEdit}>
          <label className="sr-only" htmlFor={`en-${u.id}`}>Name</label>
          <input id={`en-${u.id}`} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required style={{ marginBottom: 6, padding: '5px 8px' }} />
          <label className="sr-only" htmlFor={`ee-${u.id}`}>Email</label>
          <input id={`ee-${u.id}`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required style={{ marginBottom: 6, padding: '5px 8px' }} />
          <div className="row" style={{ gap: 6 }}>
            <button className="sm primary" disabled={busy}>Save</button>
            <button type="button" className="sm ghost" onClick={() => { setMode(null); setName(u.displayName); setEmail(u.email); }}>Cancel</button>
          </div>
          <div style={{ color: 'var(--text-faint)', fontSize: 11.5, marginTop: 4 }}>Changing the email signs the user out.</div>
        </form>
      ) : mode === 'delete' ? (
        <div>
          <div style={{ fontSize: 12.5, marginBottom: 6 }}>Permanently delete {u.displayName} and all their work?</div>
          <button className="sm bad" disabled={busy} onClick={() => run(async () => { await api(`/admin/users/${u.id}`, { method: 'DELETE', body: { confirm: true } }); })}>Yes, delete</button>{' '}
          <button className="sm ghost" onClick={() => setMode(null)}>No</button>
        </div>
      ) : (
        <div className="row" style={{ gap: 6 }}>
          <Link to={`/admin/users/${u.id}`} aria-label={`View progress of ${u.displayName}`}>Progress</Link>
          <button className="sm" onClick={() => setMode('edit')} disabled={busy} aria-label={`Edit ${u.displayName}`}>Edit</button>
          <button className="sm" disabled={busy} aria-label={`Sign ${u.displayName} out everywhere`}
            onClick={() => run(() => api(`/admin/users/${u.id}/sign-out`, { method: 'POST', body: {} }), 'Signed out everywhere.')}>Sign out</button>
          <button className="sm" disabled={busy} aria-label={`Generate a temporary password for ${u.displayName}`}
            onClick={async () => {
              setBusy(true); setError(null); setNote(null);
              try { const r = await api(`/admin/users/${u.id}/temporary-password`, { method: 'POST', body: {} }); setNote(`Temporary password: ${r.temporaryPassword}`); } catch (e) { setError(e.message); } finally { setBusy(false); }
            }}>Temp password</button>
          <button className="sm ghost" disabled={busy} onClick={() => setMode('delete')} aria-label={`Delete ${u.displayName}`}>Delete</button>
        </div>
      )}
      {error ? <div style={{ color: 'var(--bad)', fontSize: 12, marginTop: 4 }} role="alert">{error}</div> : null}
      {note ? <div style={{ fontSize: 12, marginTop: 4 }} role="status">{note.startsWith('Temporary') ? <>Temporary password (shown once): <code className="mono" style={{ userSelect: 'all', fontWeight: 700 }}>{note.replace('Temporary password: ', '')}</code></> : note}</div> : null}
    </div>
  );
}
