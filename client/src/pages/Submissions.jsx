import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Empty, ErrorBox, SubmissionRow } from '../ui.jsx';

const VERDICTS = [
  'Accepted', 'Partially Accepted', 'Wrong Answer',
  'Compilation Error', 'Runtime Error', 'Time Limit Exceeded', 'Memory Limit Exceeded',
];

const PAGE = 25;

export default function Submissions() {
  const [data, setData] = useState(null);
  const [verdict, setVerdict] = useState('');
  const [topic, setTopic] = useState('');
  const [meta, setMeta] = useState(null);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState(null);

  useEffect(() => {
    api('/meta').then(setMeta).catch(() => {});
  }, []);

  useEffect(() => {
    const params = new URLSearchParams({ limit: String(PAGE), offset: String(offset) });
    if (verdict) params.set('verdict', verdict);
    if (topic) params.set('topic', topic);
    setData(null);
    api(`/submissions?${params}`).then(setData).catch((e) => setError(e.message));
  }, [verdict, topic, offset]);

  const changeFilter = (setter) => (e) => {
    setOffset(0);
    setter(e.target.value);
  };

  return (
    <div className="page">
      <div className="page-head">
        <h1>Submissions</h1>
        <p>Every solution you have submitted, with its verdict and score.</p>
      </div>

      <ErrorBox error={error} />

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="row">
          <div style={{ minWidth: 220 }}>
            <label htmlFor="s-verdict">Verdict</label>
            <select id="s-verdict" value={verdict} onChange={changeFilter(setVerdict)}>
              <option value="">All verdicts</option>
              {VERDICTS.map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          </div>
          <div style={{ minWidth: 220 }}>
            <label htmlFor="s-topic">Topic</label>
            <select id="s-topic" value={topic} onChange={changeFilter(setTopic)}>
              <option value="">All topics</option>
              {meta?.topics.map((t) => <option key={t.slug} value={t.slug}>{t.name}</option>)}
            </select>
          </div>
          <span className="spacer" />
          {data ? (
            <span style={{ color: 'var(--text-dim)' }}>
              {data.total} submission{data.total === 1 ? '' : 's'} in total
            </span>
          ) : null}
        </div>
      </div>

      <div className="card">
        {!data ? (
          <div className="skeleton" style={{ height: 200 }} />
        ) : data.submissions.length === 0 ? (
          <Empty>No submissions match this filter.</Empty>
        ) : (
          <>
            <table>
              <thead>
                <tr>
                  <th>Problem</th><th>Topic</th><th>Difficulty</th>
                  <th>Language</th><th>Verdict</th><th>Score</th><th>When</th>
                </tr>
              </thead>
              <tbody>
                {data.submissions.map((s) => <SubmissionRow key={s.id} s={s} />)}
              </tbody>
            </table>

            <div className="row between" style={{ marginTop: 14 }}>
              <button className="sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
                ← Newer
              </button>
              <span style={{ color: 'var(--text-faint)', fontSize: 12.5 }}>
                Showing {offset + 1}–{Math.min(offset + PAGE, data.total)} of {data.total}
              </span>
              <button className="sm" disabled={offset + PAGE >= data.total} onClick={() => setOffset(offset + PAGE)}>
                Older →
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
