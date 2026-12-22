import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { Pill, Empty, ErrorBox, Loading, fmtDate } from '../ui.jsx';

/** Every class on the platform: open its dashboard, rename it, hand it to another faculty member, or remove it. */
export function AdminClasses() {
  const [classes, setClasses] = useState(null);
  const [faculty, setFaculty] = useState([]);
  const [error, setError] = useState(null);
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState(null); // { id, name, instructorId }
  const [confirmDel, setConfirmDel] = useState(null);
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState('');
  const [newOwner, setNewOwner] = useState('');
  const [created, setCreated] = useState(null);

  const load = () => {
    setError(null);
    api('/admin/classes').then((r) => setClasses(r.classes)).catch((e) => setError(e.message));
  };
  useEffect(() => {
    load();
    Promise.all([api('/admin/users?role=instructor&limit=500'), api('/admin/users?role=admin&limit=50')])
      .then(([a, b]) => setFaculty([...a.users, ...b.users]))
      .catch((e) => setError(e.message));
  }, []);

  const shown = useMemo(() => {
    if (!classes) return null;
    const t = q.trim().toLowerCase();
    return t ? classes.filter((c) => `${c.name} ${c.instructor.name} ${c.instructor.email}`.toLowerCase().includes(t)) : classes;
  }, [classes, q]);

  const createClass = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setCreated(null);
    try {
      const r = await api('/classes', { method: 'POST', body: { name: newName.trim() } });
      // POST /classes makes the caller the owner. An admin usually wants the
      // class to belong to a faculty member, so hand it over if one was chosen.
      if (newOwner) {
        await api(`/admin/classes/${r.class.id}`, { method: 'PATCH', body: { instructorId: Number(newOwner) } });
      }
      setCreated({ name: r.class.name, joinCode: r.class.joinCode });
      setNewName('');
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const run = async (fn) => {
    setBusy(true);
    setError(null);
    try { await fn(); load(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  const save = () => run(async () => {
    const orig = classes.find((c) => c.id === editing.id);
    const body = {};
    if (editing.name.trim() && editing.name.trim() !== orig.name) body.name = editing.name.trim();
    if (Number(editing.instructorId) !== orig.instructor.id) body.instructorId = Number(editing.instructorId);
    if (Object.keys(body).length) await api(`/admin/classes/${editing.id}`, { method: 'PATCH', body });
    setEditing(null);
  });

  const remove = (id) => run(async () => {
    await api(`/admin/classes/${id}`, { method: 'DELETE', body: { confirm: true } });
    setConfirmDel(null);
  });

  return (
    <div className="page wide">
      <div className="page-head">
        <h1>Classes</h1>
        <p>Every class on the platform. Open one to see its students' progress; you have the same rights as its faculty owner.</p>
      </div>

      <details className="card" style={{ marginBottom: 14 }}>
        <summary style={{ cursor: 'pointer', fontWeight: 650 }}>Create a class</summary>
        <form onSubmit={createClass} style={{ marginTop: 12 }}>
          <div className="grid cols-2">
            <div className="field">
              <label htmlFor="cls-new-name">Class name</label>
              <input id="cls-new-name" value={newName} onChange={(e) => setNewName(e.target.value)} required maxLength={80} placeholder="e.g. CSE 5A - Data Structures" />
            </div>
            <div className="field">
              <label htmlFor="cls-new-owner">Faculty member</label>
              <select id="cls-new-owner" value={newOwner} onChange={(e) => setNewOwner(e.target.value)}>
                <option value="">Me (I will own this class)</option>
                {faculty.map((f) => <option key={f.id} value={f.id}>{f.displayName} ({f.email})</option>)}
              </select>
            </div>
          </div>
          {created ? (
            <div className="alert ok" role="status">
              Created <strong>{created.name}</strong>. Join code: <code className="mono" style={{ userSelect: 'all', fontWeight: 700 }}>{created.joinCode}</code>
            </div>
          ) : null}
          <button className="primary" disabled={busy || !newName.trim()}>
            {busy ? <span className="spin" /> : null} Create class
          </button>
        </form>
      </details>

      <div className="card">
        <div style={{ maxWidth: 320, marginBottom: 14 }}>
          <label htmlFor="cls-q">Search</label>
          <input id="cls-q" placeholder="Class or faculty name" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <ErrorBox error={error} />
        {!shown ? (
          <Loading rows={5} />
        ) : shown.length === 0 ? (
          <Empty>No classes match.</Empty>
        ) : (
          <div className="table-scroll">
            <table>
              <caption className="sr-only">Classes</caption>
              <thead>
                <tr><th scope="col">Class</th><th scope="col">Faculty</th><th scope="col">Students</th><th scope="col">Problems</th><th scope="col">Avg score</th><th scope="col">Join code</th><th scope="col">Created</th><th scope="col"><span className="sr-only">Actions</span></th></tr>
              </thead>
              <tbody>
                {shown.slice(0, 200).map((c) => (
                  <tr key={c.id}>
                    {editing?.id === c.id ? (
                      <>
                        <td><input aria-label="Class name" value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} maxLength={120} /></td>
                        <td>
                          <select aria-label="Faculty owner" value={editing.instructorId} onChange={(e) => setEditing({ ...editing, instructorId: e.target.value })}>
                            {faculty.map((f) => <option key={f.id} value={f.id}>{f.displayName} ({f.email})</option>)}
                          </select>
                        </td>
                        <td colSpan={5} />
                        <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                          <button className="sm primary" disabled={busy} onClick={save}>Save</button>{' '}
                          <button className="sm ghost" onClick={() => setEditing(null)}>Cancel</button>
                        </td>
                      </>
                    ) : (
                      <>
                        <td><Link to={`/classes/${c.id}`}>{c.name}</Link></td>
                        <td>{c.instructor.name}<div className="mono" style={{ color: 'var(--text-faint)', fontSize: 11.5 }}>{c.instructor.email}</div></td>
                        <td className="mono">{c.members}</td>
                        <td className="mono">{c.problems}</td>
                        <td className="mono">{c.averageScore ?? '—'}</td>
                        <td className="mono">{c.joinCode}</td>
                        <td style={{ color: 'var(--text-dim)', whiteSpace: 'nowrap' }}>{fmtDate(c.createdAt)}</td>
                        <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                          {confirmDel === c.id ? (
                            <>
                              <span style={{ fontSize: 12.5, marginRight: 6 }}>Delete class and its enrolments?</span>
                              <button className="sm bad" disabled={busy} onClick={() => remove(c.id)}>Yes, delete</button>{' '}
                              <button className="sm ghost" onClick={() => setConfirmDel(null)}>No</button>
                            </>
                          ) : (
                            <>
                              <button className="sm" onClick={() => setEditing({ id: c.id, name: c.name, instructorId: c.instructor.id })} aria-label={`Edit ${c.name}`}>Edit</button>{' '}
                              <button className="sm ghost" onClick={() => setConfirmDel(c.id)} aria-label={`Delete ${c.name}`}>Delete</button>
                            </>
                          )}
                        </td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {shown.length > 200 ? <div style={{ color: 'var(--text-faint)', fontSize: 12.5, marginTop: 8 }}>Showing 200 of {shown.length} — narrow the search.</div> : null}
          </div>
        )}
      </div>
    </div>
  );
}

/** Faculty-authored problems: who wrote them, where they're used, visibility, and safe deletion. */
export function AdminProblems() {
  const [problems, setProblems] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [q, setQ] = useState('');
  const [confirmDel, setConfirmDel] = useState(null);

  const load = () => {
    setError(null);
    api('/admin/problems').then((r) => setProblems(r.problems)).catch((e) => setError(e.message));
  };
  useEffect(load, []);

  const act = async (fn, msg) => {
    setError(null);
    setNotice(null);
    try { await fn(); if (msg) setNotice(msg); load(); } catch (e) { setError(e.message); }
  };

  const shown = problems?.filter((p) => `${p.title} ${p.author?.name ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <div className="page wide">
      <div className="page-head">
        <h1>Problems</h1>
        <p>Problems written by faculty. Make one public or private; delete it only if no one has submitted to it.</p>
      </div>
      <div className="card">
        <div style={{ maxWidth: 320, marginBottom: 14 }}>
          <label htmlFor="prob-q">Search</label>
          <input id="prob-q" placeholder="Title or author" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <ErrorBox error={error} />
        {notice ? <div className="alert ok" role="status">{notice}</div> : null}
        {!shown ? (
          <Loading rows={5} />
        ) : shown.length === 0 ? (
          <Empty>No faculty-authored problems.</Empty>
        ) : (
          <div className="table-scroll">
            <table>
              <caption className="sr-only">Faculty-authored problems</caption>
              <thead><tr><th scope="col">Title</th><th scope="col">Author</th><th scope="col">Level</th><th scope="col">Classes</th><th scope="col">Submissions</th><th scope="col">Visibility</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {shown.map((p) => (
                  <tr key={p.id}>
                    <td><Link to={`/practice/${p.id}`}>{p.title}</Link><div style={{ color: 'var(--text-faint)', fontSize: 11.5 }}>{fmtDate(p.createdAt)}</div></td>
                    <td>{p.author ? <Link to={`/admin/users/${p.author.id}`}>{p.author.name}</Link> : <span style={{ color: 'var(--text-faint)' }}>deleted account</span>}</td>
                    <td><Pill tone={p.difficulty}>{p.difficulty}</Pill></td>
                    <td className="mono">{p.classes}</td>
                    <td className="mono">{p.submissions}</td>
                    <td><Pill tone={p.isPublic ? 'ok' : ''}>{p.isPublic ? 'public' : 'private'}</Pill></td>
                    <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                      <button className="sm" onClick={() => act(() => api(`/admin/problems/${p.id}/visibility`, { method: 'PATCH', body: { isPublic: !p.isPublic } }))}>
                        Make {p.isPublic ? 'private' : 'public'}
                      </button>{' '}
                      {confirmDel === p.id ? (
                        <>
                          <button className="sm bad" onClick={() => { setConfirmDel(null); act(() => api(`/admin/problems/${p.id}`, { method: 'DELETE', body: { confirm: true } }), `Deleted “${p.title}”.`); }}>Confirm delete</button>{' '}
                          <button className="sm ghost" onClick={() => setConfirmDel(null)}>No</button>
                        </>
                      ) : (
                        <button className="sm ghost" onClick={() => setConfirmDel(p.id)} aria-label={`Delete ${p.title}`}>Delete</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
