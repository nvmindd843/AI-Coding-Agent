import { Fragment, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { Pill, Empty, ErrorBox, Loading, fmtDate } from '../ui.jsx';

/**
 * Classes, for either role.
 *
 * Faculty/Mentors create classes and hand out join codes. Students join with a
 * code — and are told, before they do, exactly what their Faculty/Mentor will
 * be able to see. Consent that is not informed is not consent.
 */
export default function Classes() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  const load = () => {
    setError(null);
    api('/classes').then(setData).catch((e) => setError(e.message));
  };
  useEffect(load, []);

  if (error && !data) return <div className="page"><ErrorBox error={error} onRetry={load} /></div>;
  if (!data) return <div className="page"><Loading rows={3} /></div>;

  const isInstructor = data.role === 'instructor';

  return (
    <div className="page" style={{ maxWidth: 980 }}>
      <div className="page-head">
        <h1>{isInstructor ? 'My classes' : 'Classes'}</h1>
        <p>
          {isInstructor
            ? 'Create a class, share its join code with your students, and follow their progress from its dashboard.'
            : 'Find your class below and join it with one click.'}
        </p>
      </div>

      {isInstructor ? <Teaching classes={data.teaching} onChange={load} /> : null}

      {/* Faculty teach classes; they do not enrol in them. */}
      {isInstructor ? null : <Enrolled classes={data.enrolled} onChange={load} isInstructor={false} />}
    </div>
  );
}

function Teaching({ classes, onChange }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [importingFor, setImportingFor] = useState(null);

  const create = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/classes', { method: 'POST', body: { name } });
      setName('');
      onChange();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <h3>Classes you teach</h3>

      <form className="row" onSubmit={create} style={{ marginBottom: 14, alignItems: 'flex-end' }}>
        <div className="field" style={{ margin: 0, flex: 1, minWidth: 220 }}>
          <label htmlFor="class-name">New class name</label>
          <input
            id="class-name"
            value={name}
            maxLength={80}
            placeholder="e.g. CS101 — Section A, 2026"
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <button className="primary" disabled={busy || !name.trim()}>
          {busy ? <span className="spin" /> : null} Create class
        </button>
      </form>
      <ErrorBox error={error} />

      {classes.length === 0 ? (
        <Empty>No classes yet. Create one, then give its join code to your students.</Empty>
      ) : (
        <table>
          <thead>
            <tr><th>Class</th><th>Students</th><th>Join code</th><th>Created</th><th /></tr>
          </thead>
          <tbody>
            {classes.map((c) => (
              <Fragment key={c.id}>
                <tr>
                  <td><Link to={`/classes/${c.id}`}>{c.name}</Link></td>
                  <td>{c.members}</td>
                  <td><span className="join-code">{c.joinCode}</span></td>
                  <td>{fmtDate(c.createdAt)}</td>
                  <td style={{ textAlign: 'right' }}>
                    <button
                      className="sm ghost"
                      style={{ marginRight: 6 }}
                      onClick={() => setImportingFor(importingFor === c.id ? null : c.id)}
                    >
                      {importingFor === c.id ? 'Close import' : 'Import roster'}
                    </button>
                    <Link className="btn sm primary" to={`/classes/${c.id}`}>Open dashboard</Link>
                  </td>
                </tr>
                {importingFor === c.id ? (
                  <tr>
                    <td colSpan={5} style={{ background: 'var(--bg)' }}>
                      <RosterImport classId={c.id} onDone={() => { onChange(); }} />
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** Parse pasted or uploaded CSV text into {email, displayName} rows. */
function parseRosterCsv(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return [];
  const splitLine = (l) => l.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
  const first = splitLine(lines[0]);
  const hasHeader = first.some((c) => /email/i.test(c));
  const rows = hasHeader ? lines.slice(1) : lines;
  const emailCol = hasHeader ? first.findIndex((c) => /email/i.test(c)) : 0;
  const nameCol = hasHeader ? first.findIndex((c) => /name/i.test(c)) : 1;
  return rows
    .map(splitLine)
    .filter((cols) => cols[emailCol])
    .map((cols) => ({
      email: cols[emailCol],
      displayName: nameCol >= 0 ? cols[nameCol] : undefined,
    }));
}

/**
 * Bulk CSV roster import: the instructor pastes or uploads a two-column
 * sheet (email, name — name optional, header row optional) and this
 * creates an account for every email not yet registered, with a
 * server-generated temporary password shown once, here, since the platform
 * has no email service to deliver it another way.
 */
function RosterImport({ classId, onDone }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);

  const rows = parseRosterCsv(text);

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setText(await file.text());
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const r = await api(`/classes/${classId}/roster`, { method: 'POST', body: { rows } });
      setResult(r);
      onDone();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ padding: '12px 4px' }}>
      <div className="card-sub" style={{ margin: '0 0 10px' }}>
        Paste or upload a CSV with an <code>email</code> column and an optional <code>name</code> column
        (a header row is optional too). Anyone not already registered gets a new account with a temporary
        password, shown once below — there's no email service here to send it for you.
      </div>
      <ErrorBox error={error} />

      {!result ? (
        <>
          <textarea
            rows={5}
            placeholder={'email,name\nava@example.com,Ava Patel\nben@example.com,Ben Ortiz'}
            className="mono"
            value={text}
            onChange={(e) => setText(e.target.value)}
            style={{ marginBottom: 8 }}
          />
          <div className="row">
            <input type="file" accept=".csv,text/csv,text/plain" onChange={onFile} style={{ width: 'auto' }} />
            <span style={{ color: 'var(--text-faint)', fontSize: 12 }}>
              {rows.length} row{rows.length === 1 ? '' : 's'} detected
            </span>
            <span className="spacer" />
            <button className="primary" onClick={submit} disabled={busy || rows.length === 0}>
              {busy ? <span className="spin" /> : null} Import {rows.length || ''} student{rows.length === 1 ? '' : 's'}
            </button>
          </div>
        </>
      ) : (
        <>
          {result.created.length > 0 ? (
            <>
              <h4 style={{ fontSize: 12, color: 'var(--text-faint)', margin: '0 0 6px' }}>
                NEW ACCOUNTS — SHARE THESE PASSWORDS, THEY WON'T BE SHOWN AGAIN
              </h4>
              <table style={{ marginBottom: 12 }}>
                <thead><tr><th>Email</th><th>Name</th><th>Temporary password</th></tr></thead>
                <tbody>
                  {result.created.map((r) => (
                    <tr key={r.email}>
                      <td className="mono">{r.email}</td>
                      <td>{r.displayName}</td>
                      <td className="mono">{r.temporaryPassword}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : null}
          {result.joined.length > 0 ? (
            <div style={{ marginBottom: 10, fontSize: 12.5 }}>
              <Pill tone="ok">{result.joined.length} already-registered student{result.joined.length === 1 ? '' : 's'} added</Pill>
            </div>
          ) : null}
          {result.skipped.length > 0 ? (
            <>
              <h4 style={{ fontSize: 12, color: 'var(--text-faint)', margin: '0 0 6px' }}>SKIPPED</h4>
              <ul style={{ margin: '0 0 10px', paddingLeft: 18, fontSize: 12.5 }}>
                {result.skipped.map((s, i) => <li key={i}>{s.email} — {s.reason}</li>)}
              </ul>
            </>
          ) : null}
          <button onClick={() => { setResult(null); setText(''); }}>Import more</button>
        </>
      )}
    </div>
  );
}

function Enrolled({ classes, onChange, isInstructor }) {
  const [available, setAvailable] = useState(null);
  const [q, setQ] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState(null);
  const [joined, setJoined] = useState(null);
  const [code, setCode] = useState('');
  const [codeBusy, setCodeBusy] = useState(false);

  const loadAvailable = () => {
    api(`/classes/available?q=${encodeURIComponent(q.trim())}`)
      .then((r) => setAvailable(r.classes))
      .catch((e) => setError(e.message));
  };

  useEffect(() => {
    const t = setTimeout(loadAvailable, q ? 250 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const joinListed = async (c) => {
    setBusyId(c.id);
    setError(null);
    setJoined(null);
    try {
      const res = await api(`/classes/${c.id}/join`, { method: 'POST', body: {} });
      setJoined(res.class.name);
      onChange();
      loadAvailable();
    } catch (err) {
      setError(err.message);
      loadAvailable();
    } finally {
      setBusyId(null);
    }
  };

  const joinWithCode = async (e) => {
    e.preventDefault();
    setCodeBusy(true);
    setError(null);
    setJoined(null);
    try {
      const res = await api('/classes/join', { method: 'POST', body: { code } });
      setJoined(res.class.name);
      setCode('');
      onChange();
      loadAvailable();
    } catch (err) {
      setError(err.message);
    } finally {
      setCodeBusy(false);
    }
  };

  const leave = async (c) => {
    if (!window.confirm(`Leave ${c.name}? Your Faculty/Mentor will no longer see your progress.`)) return;
    try {
      await api(`/classes/${c.id}/membership`, { method: 'DELETE' });
      onChange();
      loadAvailable();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <>
      <div className="card" style={{ marginBottom: 14 }}>
        <h3>Available classes</h3>
        <div className="card-sub">Pick your class and press Join. No code needed.</div>

        <div className="consent" style={{ marginBottom: 12 }}>
          Joining lets the class Faculty/Mentor see your progress: problems attempted and solved, scores,
          learning-path progress, understanding-check results, hints used, and the code you submit —
          including anything you submitted before joining. You can leave at any time, which removes
          their access.
        </div>

        <ErrorBox error={error} />
        {joined ? <div className="alert ok" role="status" style={{ marginBottom: 12 }}>You joined <strong>{joined}</strong>.</div> : null}

        <div style={{ maxWidth: 320, marginBottom: 12 }}>
          <label htmlFor="class-search">Search by class or faculty name</label>
          <input id="class-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. Data Structures" autoComplete="off" />
        </div>

        {!available ? (
          <Loading rows={3} />
        ) : available.length === 0 ? (
          <Empty>
            {q.trim() ? 'No available class matches your search.' : 'No classes are open to join right now. If your faculty gave you a join code, use the option below.'}
          </Empty>
        ) : (
          <div className="table-scroll">
            <table>
              <caption className="sr-only">Classes you can join</caption>
              <thead>
                <tr><th scope="col">Class</th><th scope="col">Faculty / Mentor</th><th scope="col">Students</th><th scope="col">Problems</th><th scope="col"><span className="sr-only">Join</span></th></tr>
              </thead>
              <tbody>
                {available.map((c) => (
                  <tr key={c.id}>
                    <td style={{ fontWeight: 600 }}>{c.name}</td>
                    <td>
                      {c.faculty.name}
                      <div className="mono" style={{ color: 'var(--text-faint)', fontSize: 11.5 }}>{c.faculty.email}</div>
                    </td>
                    <td className="mono">{c.members}</td>
                    <td className="mono">{c.problems}</td>
                    <td style={{ textAlign: 'right' }}>
                      <button className="primary sm" disabled={busyId === c.id} onClick={() => joinListed(c)} aria-label={`Join ${c.name}`}>
                        {busyId === c.id ? <span className="spin" /> : null} Join class
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <details style={{ marginTop: 14 }}>
          <summary style={{ cursor: 'pointer', color: 'var(--text-dim)' }}>My class isn't listed — I have a join code</summary>
          <form onSubmit={joinWithCode} style={{ marginTop: 10 }}>
            <div className="row" style={{ alignItems: 'flex-end' }}>
              <div className="field" style={{ margin: 0 }}>
                <label htmlFor="join-code">Join code from your faculty</label>
                <input
                  id="join-code"
                  className="mono"
                  value={code}
                  maxLength={12}
                  autoComplete="off"
                  spellCheck={false}
                  style={{ textTransform: 'uppercase', letterSpacing: '0.12em', width: 160 }}
                  onChange={(e) => setCode(e.target.value)}
                />
              </div>
              <button className="primary" disabled={codeBusy || code.trim().length < 4}>
                {codeBusy ? <span className="spin" /> : null} Join with code
              </button>
            </div>
          </form>
        </details>
      </div>

      <div className="card">
        <h3>{isInstructor ? 'Classes you have joined as a student' : 'Your classes'}</h3>
        {classes.length === 0 ? (
          <Empty>You have not joined a class yet.</Empty>
        ) : (
          <table>
            <thead>
              <tr><th>Class</th><th>Faculty / Mentor</th><th>Joined</th><th /></tr>
            </thead>
            <tbody>
              {classes.map((c) => (
                <tr key={c.id}>
                  <td>{c.name} <Pill tone="info">member</Pill></td>
                  <td>{c.instructor}</td>
                  <td>{fmtDate(c.joinedAt)}</td>
                  <td style={{ textAlign: 'right' }}>
                    <button className="sm ghost" onClick={() => leave(c)}>Leave</button>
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
