import { useEffect, useState } from 'react';
import { api, downloadFile } from '../api.js';
import { HealthPanel, BackupsPanel, ImportExportPanel, CreateAccountPanel, UserManage } from './AdminTools.jsx';
import { Pill, Stat, Empty, ErrorBox, Loading, ROLE_LABEL, fmtDate } from '../ui.jsx';

const ROLES = ['student', 'instructor', 'admin'];
const SKILL_LEVELS = ['beginner', 'intermediate', 'advanced', 'expert'];
const APPROVAL_TONE = { approved: 'ok', pending: 'warn', rejected: 'bad' };

/**
 * Platform administration: the one role with access to every account, not
 * just the ones that happen to share a class. Role changes and password
 * resets go straight to the server on each action (no separate "save") so
 * the table always reflects what is actually true right now.
 */
export default function Admin() {
  const [overview, setOverview] = useState(null);
  const [overviewError, setOverviewError] = useState(null);
  const [users, setUsers] = useState(null);
  const [usersError, setUsersError] = useState(null);
  const [q, setQ] = useState(() => new URLSearchParams(window.location.search).get('q') ?? '');
  const [roleFilter, setRoleFilter] = useState('');
  const [tab, setTab] = useState('accounts');

  const loadOverview = () => {
    setOverviewError(null);
    api('/admin/overview').then(setOverview).catch((e) => setOverviewError(e.message));
  };

  const loadUsers = () => {
    setUsersError(null);
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (roleFilter) params.set('role', roleFilter);
    params.set('limit', '200');
    api(`/admin/users?${params}`).then((r) => setUsers(r.users)).catch((e) => setUsersError(e.message));
  };

  useEffect(loadOverview, []);
  useEffect(() => {
    const t = setTimeout(loadUsers, q ? 250 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, roleFilter]);

  return (
    <div className="page wide">
      <div className="page-head">
        <h1>Accounts &amp; platform</h1>
        <p>Create, edit and remove faculty and student accounts, manage credentials, and keep the platform healthy.</p>
      </div>

      <ErrorBox error={overviewError} />

      {!overview ? (
        <Loading rows={2} />
      ) : (
        <div className="grid cols-5" style={{ marginBottom: 14 }}>
          <Stat label="Students" value={overview.users.student} />
          <Stat label="Faculty / mentors" value={overview.users.instructor} />
          <Stat label="Administrators" value={overview.users.admin} />
          <Stat label="Classes" value={overview.classes} />
          <Stat
            label="Pending sign-ups"
            value={overview.pendingSignups}
            hint={overview.pendingSignups > 0 ? 'awaiting approval' : undefined}
          />
        </div>
      )}

      <div className="row" style={{ marginBottom: 14 }}>
        <button className={tab === 'accounts' ? 'primary' : ''} onClick={() => setTab('accounts')}>Accounts</button>
        <button className={tab === 'signups' ? 'primary' : ''} onClick={() => setTab('signups')}>
          Sign-ups{overview?.pendingSignups > 0 ? ` (${overview.pendingSignups})` : ''}
        </button>
        <button className={tab === 'activity' ? 'primary' : ''} onClick={() => setTab('activity')}>Activity log</button>
        <button className={tab === 'health' ? 'primary' : ''} onClick={() => setTab('health')}>Platform health</button>
        <button className={tab === 'backups' ? 'primary' : ''} onClick={() => setTab('backups')}>Backups</button>
      </div>

      {tab === 'signups' ? (
        <SignUps onChange={loadOverview} />
      ) : tab === 'health' ? (
        <HealthPanel />
      ) : tab === 'backups' ? (
        <BackupsPanel />
      ) : tab === 'accounts' ? (
        <>
        <CreateAccountPanel onChange={() => { loadUsers(); loadOverview(); }} />
        <ImportExportPanel onChange={() => { loadUsers(); loadOverview(); }} />
        <div className="card">
          <h3>Accounts</h3>
          <div className="row" style={{ marginBottom: 14 }}>
            <div style={{ minWidth: 240 }}>
              <label htmlFor="q">Search</label>
              <input id="q" placeholder="Name or email" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <div style={{ minWidth: 200 }}>
              <label htmlFor="role-filter">Role</label>
              <select id="role-filter" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
                <option value="">All roles</option>
                {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
              </select>
            </div>
          </div>

          <ErrorBox error={usersError} />

          {!users ? (
            <Loading rows={4} />
          ) : users.length === 0 ? (
            <Empty>No accounts match.</Empty>
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr><th>Account</th><th>Role</th><th>Skill level</th><th>Approval</th><th>Status</th><th>Joined</th><th>Password</th><th>Manage</th></tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <UserRow key={u.id} u={u} onChange={() => { loadUsers(); loadOverview(); }} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        </>
      ) : (
        <ActivityLog />
      )}
    </div>
  );
}

/**
 * New logins and approvals: a platform-wide gate an admin can turn on so
 * self-registration no longer grants immediate access -- a new account sits
 * as 'pending' until an admin here approves or rejects it. Off by default,
 * so nothing changes for a platform that never turns it on.
 */
function SignUps({ onChange }) {
  const [settings, setSettings] = useState(null);
  const [settingsError, setSettingsError] = useState(null);
  const [toggleBusy, setToggleBusy] = useState(false);
  const [pending, setPending] = useState(null);
  const [pendingError, setPendingError] = useState(null);
  const [picked, setPicked] = useState(() => new Set());

  const loadSettings = () => {
    setSettingsError(null);
    api('/admin/settings').then(setSettings).catch((e) => setSettingsError(e.message));
  };
  const loadPending = () => {
    setPendingError(null);
    api('/admin/users?approvalStatus=pending&limit=200').then((r) => setPending(r.users)).catch((e) => setPendingError(e.message));
  };

  useEffect(() => { loadSettings(); loadPending(); }, []);

  const toggleGate = async () => {
    setToggleBusy(true);
    setSettingsError(null);
    try {
      const r = await api('/admin/settings', { method: 'PATCH', body: { requireSignupApproval: !settings.requireSignupApproval } });
      setSettings(r);
    } catch (e) {
      setSettingsError(e.message);
    } finally {
      setToggleBusy(false);
    }
  };

  const togglePick = (id) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const decideMany = async (status) => {
    try {
      await api('/admin/users/bulk-approval', { method: 'POST', body: { ids: [...picked], status } });
      setPicked(new Set());
      loadPending();
      onChange();
    } catch (e) {
      setPendingError(e.message);
    }
  };

  const decide = async (id, approvalStatus) => {
    try {
      await api(`/admin/users/${id}`, { method: 'PATCH', body: { approvalStatus } });
      loadPending();
      onChange();
    } catch (e) {
      setPendingError(e.message);
    }
  };

  return (
    <>
      <div className="card" style={{ marginBottom: 14 }}>
        <h3>Platform setting</h3>
        <ErrorBox error={settingsError} />
        {!settings ? (
          <Loading rows={1} />
        ) : (
          <label className="row" style={{ gap: 10, cursor: 'pointer' }}>
            <input
              type="checkbox"
              style={{ width: 'auto' }}
              checked={settings.requireSignupApproval}
              disabled={toggleBusy}
              onChange={toggleGate}
            />
            <span>
              Require administrator approval for new sign-ups
              <div style={{ color: 'var(--text-faint)', fontSize: 12, fontWeight: 400 }}>
                {settings.requireSignupApproval
                  ? 'On — a new self-registered account cannot sign in until approved below.'
                  : 'Off — self-registration grants immediate access, same as before this setting existed.'}
              </div>
            </span>
          </label>
        )}
      </div>

      <div className="card">
        <h3>Pending approval</h3>
        <div className="card-sub">
          Accounts created while the setting above was on. Bulk-imported roster accounts skip this queue
          entirely — an instructor importing them is already vouching for who they are.
        </div>
        <ErrorBox error={pendingError} />
        {picked.size > 0 ? (
          <div className="row" style={{ marginBottom: 10 }} role="status">
            <strong>{picked.size} selected</strong>
            <button className="sm ok" onClick={() => decideMany('approved')}>Approve selected</button>
            <button className="sm bad" onClick={() => decideMany('rejected')}>Reject selected</button>
          </div>
        ) : null}
        {!pending ? (
          <Loading rows={3} />
        ) : pending.length === 0 ? (
          <Empty>Nothing waiting on approval.</Empty>
        ) : (
          <table>
            <thead>
              <tr>
                <th style={{ width: 28 }}>
                  <input type="checkbox" style={{ width: 'auto' }} aria-label="Select all pending accounts"
                    checked={picked.size === pending.length && pending.length > 0}
                    onChange={(e) => setPicked(e.target.checked ? new Set(pending.map((u) => u.id)) : new Set())} />
                </th>
                <th>Account</th><th>Requested</th><th />
              </tr>
            </thead>
            <tbody>
              {pending.map((u) => (
                <tr key={u.id}>
                  <td>
                    <input type="checkbox" style={{ width: 'auto' }} aria-label={`Select ${u.displayName}`} checked={picked.has(u.id)} onChange={() => togglePick(u.id)} />
                  </td>
                  <td>
                    {u.displayName}
                    <div className="mono" style={{ color: 'var(--text-faint)', fontSize: 12 }}>{u.email}</div>
                  </td>
                  <td style={{ color: 'var(--text-dim)', whiteSpace: 'nowrap' }}>{fmtDate(u.createdAt)}</td>
                  <td style={{ textAlign: 'right' }}>
                    <button className="sm ok" style={{ marginRight: 6 }} onClick={() => decide(u.id, 'approved')}>Approve</button>
                    <button className="sm bad" onClick={() => decide(u.id, 'rejected')}>Reject</button>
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

function ActivityLog() {
  const [entries, setEntries] = useState(null);
  const [error, setError] = useState(null);
  const [kind, setKind] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const filterParams = () => {
    const params = new URLSearchParams();
    if (kind.trim()) params.set('kind', kind.trim());
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    return params;
  };

  const exportLog = () => downloadFile(`/admin/activity/export.csv?${filterParams()}`, 'audit-log.csv').catch((e) => setError(e.message));

  const load = () => {
    setError(null);
    const params = filterParams();
    params.set('limit', '150');
    api(`/admin/activity?${params}`).then((r) => setEntries(r.entries)).catch((e) => setError(e.message));
  };

  useEffect(() => {
    const t = setTimeout(load, kind ? 250 : 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, from, to]);

  return (
    <div className="card">
      <h3>Activity log</h3>
      <div className="card-sub">Every role change, password reset, class action and more — most recent first.</div>
      <div className="row" style={{ marginBottom: 14, alignItems: 'flex-end' }}>
        <div style={{ minWidth: 220 }}>
          <label htmlFor="kind">Filter by kind</label>
          <input id="kind" placeholder="e.g. password_reset" value={kind} onChange={(e) => setKind(e.target.value)} />
        </div>
        <div>
          <label htmlFor="act-from">From</label>
          <input id="act-from" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div>
          <label htmlFor="act-to">To</label>
          <input id="act-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
        </div>
        <button onClick={() => { setKind(''); setFrom(''); setTo(''); }}>Clear</button>
        <span className="spacer" />
        <button onClick={exportLog}>Export CSV</button>
      </div>

      <ErrorBox error={error} />

      {!entries ? (
        <Loading rows={5} />
      ) : entries.length === 0 ? (
        <Empty>No matching activity.</Empty>
      ) : (
        <div className="table-scroll">
          <table>
            <thead><tr><th>When</th><th>Who</th><th>What</th><th>Detail</th></tr></thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id}>
                  <td style={{ whiteSpace: 'nowrap', color: 'var(--text-dim)' }}>{fmtDate(e.createdAt)}</td>
                  <td>
                    {e.actor ? (
                      <>
                        {e.actor.displayName}
                        <div className="mono" style={{ color: 'var(--text-faint)', fontSize: 11.5 }}>{e.actor.email}</div>
                      </>
                    ) : <span style={{ color: 'var(--text-faint)' }}>—</span>}
                  </td>
                  <td><Pill>{e.kind}</Pill></td>
                  <td className="mono" style={{ fontSize: 11.5, color: 'var(--text-dim)' }}>
                    {e.detail && typeof e.detail === 'object' ? JSON.stringify(e.detail) : String(e.detail ?? '')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function UserRow({ u, onChange }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [resetting, setResetting] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [resetDone, setResetDone] = useState(false);

  const patch = async (body) => {
    setBusy(true);
    setError(null);
    try {
      await api(`/admin/users/${u.id}`, { method: 'PATCH', body });
      onChange();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const reset2fa = async () => {
    if (!window.confirm(`Turn off two-factor for ${u.email}? They will be signed out everywhere.`)) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/admin/users/${u.id}/2fa`, { method: 'DELETE' });
      onChange();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const resetPassword = async () => {
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api(`/admin/users/${u.id}/password`, { method: 'PATCH', body: { newPassword } });
      setNewPassword('');
      setResetting(false);
      setResetDone(true);
      setTimeout(() => setResetDone(false), 2500);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <tr>
      <td>
        <div style={{ fontWeight: 600 }}>{u.displayName}</div>
        <div className="mono" style={{ color: 'var(--text-faint)', fontSize: 12 }}>{u.email}</div>
        {error ? <div style={{ color: 'var(--bad)', fontSize: 12, marginTop: 4 }}>{error}</div> : null}
      </td>
      <td>
        <select
          value={u.role}
          disabled={busy}
          onChange={(e) => patch({ role: e.target.value })}
          style={{ width: 'auto' }}
        >
          {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
        </select>
      </td>
      <td>
        <select
          value={u.skillLevel}
          disabled={busy}
          onChange={(e) => patch({ skillLevel: e.target.value })}
          style={{ width: 'auto' }}
        >
          {SKILL_LEVELS.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </td>
      <td>
        <select
          value={u.approvalStatus}
          disabled={busy}
          onChange={(e) => patch({ approvalStatus: e.target.value })}
          style={{ width: 'auto' }}
        >
          <option value="approved">approved</option>
          <option value="pending">pending</option>
          <option value="rejected">rejected</option>
        </select>
        {' '}
        <Pill tone={APPROVAL_TONE[u.approvalStatus]}>{u.approvalStatus}</Pill>
      </td>
      <td>
        {u.suspended ? (
          <button className="sm bad" onClick={() => patch({ suspended: false })} disabled={busy}>
            Reactivate
          </button>
        ) : (
          <button className="sm ghost" onClick={() => patch({ suspended: true })} disabled={busy}>
            Suspend
          </button>
        )}
        {' '}
        <Pill tone={u.suspended ? 'bad' : 'ok'}>{u.suspended ? 'suspended' : 'active'}</Pill>
      </td>
      <td style={{ color: 'var(--text-dim)', whiteSpace: 'nowrap' }}>{fmtDate(u.createdAt)}</td>
      <td>
        {u.twoFactorEnabled ? (
          <div style={{ marginBottom: 6 }}>
            <Pill tone="ok">2FA on</Pill>{' '}
            <button className="sm ghost" disabled={busy} onClick={reset2fa} aria-label={`Reset two-factor for ${u.displayName}`}>Reset 2FA</button>
          </div>
        ) : null}
        {resetDone ? (
          <Pill tone="ok">reset</Pill>
        ) : !resetting ? (
          <button className="sm" onClick={() => setResetting(true)} disabled={busy}>Reset password</button>
        ) : (
          <div className="row" style={{ flexWrap: 'nowrap', gap: 6 }}>
            <input
              type="password"
              placeholder="New password"
              className="mono"
              style={{ width: 160, padding: '5px 8px', fontSize: 12.5 }}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
            <button className="sm primary" onClick={resetPassword} disabled={busy}>
              {busy ? <span className="spin" /> : null} Set
            </button>
            <button className="sm ghost" onClick={() => { setResetting(false); setNewPassword(''); }} disabled={busy}>
              Cancel
            </button>
          </div>
        )}
      </td>
      <td><UserManage u={u} onChange={onChange} /></td>
    </tr>
  );
}
