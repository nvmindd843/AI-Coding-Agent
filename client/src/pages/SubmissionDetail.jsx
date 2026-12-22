import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import CodeEditor, { CodeDiffEditor } from '../CodeEditor.jsx';
import { api } from '../api.js';
import AttemptHistory from './AttemptHistory.jsx';
import {
  Pill, ErrorBox, ExplainError, Meter, TOPIC_LABEL, STATUS_LABEL, verdictTone,
  fmtScore, fmtMs, fmtMemory, fmtDate,
} from '../ui.jsx';

const MONACO = { python: 'python', javascript: 'javascript', java: 'java', c: 'c' };

/**
 * Renders coaching text: blank-line-separated blocks, where a block may be a
 * ```-fenced code listing and an all-caps first line is a section heading.
 */
function Coaching({ text }) {
  const blocks = String(text ?? '').split(/\n{2,}/);
  return (
    <div className="coaching">
      {blocks.map((block, i) => {
        const fenced = block.match(/^```[\w-]*\n([\s\S]*?)\n?```$/);
        if (fenced) return <pre key={i} className="coaching-code">{fenced[1]}</pre>;

        const [first, ...rest] = block.split('\n');
        // A heading is an all-caps opening line. Trailing detail is allowed to
        // be mixed case — "REFERENCE IMPLEMENTATION (python)" and
        // "WORKED SOLUTION — Count Primes" are both headings — so the
        // parenthetical and anything after an em dash are ignored in the test.
        const headingCore = first.trim().split('—')[0].replace(/\([^)]*\)/g, '').trim();
        const isHeading = headingCore.length >= 4 && headingCore === headingCore.toUpperCase()
          && /[A-Z]/.test(headingCore);
        return (
          <div key={i} style={{ marginBottom: 12 }}>
            {isHeading ? <h4 className="coaching-head">{first.trim()}</h4> : null}
            {(isHeading ? rest : [first, ...rest]).join('\n').trim() ? (
              <p className="coaching-body">{(isHeading ? rest : [first, ...rest]).join('\n').trim()}</p>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

export default function SubmissionDetail() {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [review, setReview] = useState(null);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState(null);
  const [cex, setCex] = useState(null);
  const [cexBusy, setCexBusy] = useState(false);
  const [cexError, setCexError] = useState(null);
  const [compare, setCompare] = useState(null);
  const [compareBusy, setCompareBusy] = useState(false);
  const [compareError, setCompareError] = useState(null);
  const [diversity, setDiversity] = useState(null);
  const [diversityBusy, setDiversityBusy] = useState(false);
  const [diversityError, setDiversityError] = useState(null);
  const [comprehension, setComprehension] = useState(null);
  const [comprehensionError, setComprehensionError] = useState(null);

  useEffect(() => {
    api(`/submissions/${id}`)
      .then((r) => {
        setData(r);
        if (r.submission.feedback?.conceptual) setReview(r.submission.feedback.conceptual);
        if (r.submission.feedback?.counterexample) setCex(r.submission.feedback.counterexample);
      })
      .catch((e) => setError(e.message));
  }, [id]);

  const requestReview = async (revealSolution, answer) => {
    if (revealSolution && !answer && !window.confirm('Show a complete worked solution for this problem?')) return;
    setReviewBusy(true);
    setReviewError(null);
    setComprehensionError(null);
    try {
      const r = await api(`/submissions/${id}/review`, {
        method: 'POST',
        body: { revealSolution, ...(answer ? { comprehensionAnswer: answer } : {}) },
      });
      setReview(r.conceptual);
      setComprehension(null);
    } catch (e) {
      if (e.payload?.requiresComprehensionCheck && !answer) {
        // First attempt at a reveal, and this problem supports a
        // comprehension question: fetch it instead of just erroring, so the
        // "gate" shows up as a quiz to answer, not a dead end.
        try {
          const check = await api(`/submissions/${id}/comprehension-check`);
          if (check.available) setComprehension(check);
          else setReviewError(e.message);
        } catch (e2) {
          setReviewError(e2.message);
        }
      } else {
        setComprehensionError(answer ? 'That is not what the reference solution prints for this input. Try again.' : null);
        if (!answer) setReviewError(e.message);
      }
    } finally {
      setReviewBusy(false);
    }
  };

  const findCounterexample = async () => {
    setCexBusy(true);
    setCexError(null);
    try {
      setCex(await api(`/submissions/${id}/counterexample`, { method: 'POST', body: {} }));
    } catch (e) {
      setCexError(e.message);
    } finally {
      setCexBusy(false);
    }
  };

  const requestCompare = async () => {
    if (!window.confirm('Show the reference solution next to yours?')) return;
    setCompareBusy(true);
    setCompareError(null);
    try {
      setCompare(await api(`/submissions/${id}/compare-solution`, { method: 'POST', body: {} }));
    } catch (e) {
      setCompareError(e.message);
    } finally {
      setCompareBusy(false);
    }
  };

  const loadDiversity = async () => {
    setDiversityBusy(true);
    setDiversityError(null);
    try {
      setDiversity(await api(`/questions/${data.submission.questionId}/solution-diversity`));
    } catch (e) {
      setDiversityError(e.message);
    } finally {
      setDiversityBusy(false);
    }
  };

  if (error) return <div className="page"><ErrorBox error={error} /></div>;
  if (!data) return <div className="page"><div className="skeleton" style={{ height: 260 }} /></div>;

  const s = data.submission;
  const fb = s.feedback;
  const tone = verdictTone(s.verdict);
  const visible = s.results.filter((r) => !r.hidden);
  const hidden = s.results.filter((r) => r.hidden);

  return (
    <div className="page">
      <div className="page-head row between">
        <div>
          <h1>{s.questionTitle}</h1>
          <p>
            Submission <span className="mono">{s.id}</span> · {fmtDate(s.submittedAt)} ·{' '}
            <Pill>{TOPIC_LABEL(s.topic)}</Pill> <Pill tone={s.difficulty}>{s.difficulty}</Pill>{' '}
            <Pill>{s.language}</Pill>
          </p>
        </div>
        <div className="row">
          <Link className="btn" to="/submissions">All submissions</Link>
          <Link className="btn primary" to={`/practice/${s.questionId}`}>Try again</Link>
        </div>
      </div>

      <div className={`verdict-banner ${tone === 'ok' ? 'accepted' : tone === 'warn' ? 'partial' : 'failed'}`}>
        <div className="row">
          <Pill tone={tone}>{s.verdict}</Pill>
          <span className="headline">{fb?.headline}</span>
        </div>
        <div className="score-figures">
          <div><span className="k">Score</span><span className="v">{fmtScore(s.score)}/100</span></div>
          <div><span className="k">Passed</span><span className="v">{s.passed}/{s.total}</span></div>
          <div><span className="k">Failed</span><span className="v">{s.failed}/{s.total}</span></div>
          <div><span className="k">Slowest test</span><span className="v">{fmtMs(s.maxTimeMs)}</span></div>
          <div><span className="k">Total time</span><span className="v">{fmtMs(s.totalTimeMs)}</span></div>
          <div><span className="k">Peak memory</span><span className="v">{fmtMemory(s.maxMemoryKb)}</span></div>
        </div>
      </div>

      <AttemptHistory questionId={s.questionId} currentId={s.id} />

      <div className="grid cols-2" style={{ marginBottom: 14 }}>
        <div className="card">
          <h3>Submitted code</h3>
          <div style={{ border: '1px solid var(--border)', borderRadius: 8, overflow: 'hidden' }}>
            <CodeEditor
              height="420px"
              language={MONACO[s.language] ?? 'plaintext'}
              value={s.code}
              options={{ readOnly: true, fontSize: 13, padding: { top: 8 } }}
            />
          </div>
        </div>

        <div>
          <div className="card" style={{ marginBottom: 14 }}>
            <h3>Test case results</h3>
            <div className="card-sub">
              Hidden tests show their category and cost only — never their input or expected output.
            </div>
            <table>
              <thead>
                <tr><th>#</th><th>Kind</th><th>Category</th><th>Result</th><th>Weight</th><th>Time</th><th>Memory</th></tr>
              </thead>
              <tbody>
                {[...visible, ...hidden].map((r, i) => (
                  <tr key={i}>
                    <td className="mono">{r.ordinal}</td>
                    <td>{r.hidden ? <Pill tone="info">hidden</Pill> : <Pill>sample</Pill>}</td>
                    <td>{r.category}</td>
                    <td>
                      <Pill tone={r.status === 'passed' ? 'ok' : 'bad'}>
                        {STATUS_LABEL[r.status] ?? r.status}
                      </Pill>
                    </td>
                    <td>{r.weight}</td>
                    <td>{fmtMs(r.timeMs)}</td>
                    <td>{fmtMemory(r.memoryKb, r.memoryKb > 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {fb ? (
            <div className="card">
              <h3>Feedback</h3>

              {fb.failedCategories?.length > 0 ? (
                <>
                  <h4 style={{ fontSize: 12, color: 'var(--text-faint)', margin: '0 0 6px' }}>
                    FAILED CATEGORIES
                  </h4>
                  {fb.failedCategories.map((c) => (
                    <div key={c.category} style={{ marginBottom: 8 }}>
                      <strong>{c.summary}</strong>
                      {c.hint ? <div style={{ color: 'var(--text-dim)' }}>These cover {c.hint}.</div> : null}
                    </div>
                  ))}
                </>
              ) : null}

              {s.compileOutput ? (
                <>
                  <h4 style={{ fontSize: 12, color: 'var(--text-faint)', margin: '14px 0 6px' }}>COMPILER OUTPUT</h4>
                  <pre>{s.compileOutput}</pre>
                </>
              ) : null}

              {fb.errorExcerpt ? (
                <>
                  <h4 style={{ fontSize: 12, color: 'var(--text-faint)', margin: '14px 0 6px' }}>ERROR OUTPUT</h4>
                  <pre>{fb.errorExcerpt}</pre>
                </>
              ) : null}

              <ExplainError e={fb.errorExplanation} />

              {fb.errorHistory ? (
                <div className="alert warn" style={{ margin: '10px 0 0' }}>
                  <strong>You've hit this before.</strong> {fb.errorHistory.label} has shown up{' '}
                  {fb.errorHistory.count} time{fb.errorHistory.count === 1 ? '' : 's'} in {TOPIC_LABEL(s.topic)} in
                  the last {fb.errorHistory.sinceDays} days, most recently on{' '}
                  {fb.errorHistory.recent[0]?.questionTitle}.
                </div>
              ) : null}

              <h4 style={{ fontSize: 12, color: 'var(--text-faint)', margin: '14px 0 6px' }}>COMPLEXITY</h4>
              <p style={{ margin: 0 }}>
                Measured <strong>{fb.complexity.time}</strong> time / <strong>{fb.complexity.space}</strong> space
                {' '}({fb.complexity.confidence} confidence). Expected{' '}
                <span className="mono">{s.expectedComplexity.time}</span> /{' '}
                <span className="mono">{s.expectedComplexity.space}</span>.
              </p>
              <div style={{ color: 'var(--text-faint)', fontSize: 12, marginTop: 4 }}>{fb.complexity.note}</div>

              <h4 style={{ fontSize: 12, color: 'var(--text-faint)', margin: '14px 0 6px' }}>SUGGESTIONS</h4>
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {fb.suggestions.map((x, i) => <li key={i} style={{ marginBottom: 5 }}>{x}</li>)}
              </ul>
            </div>
          ) : null}
        </div>
      </div>

      {s.verdict !== 'Accepted' ? (
        <div className="card" style={{ marginBottom: 14 }}>
          <h3>Find a failing input</h3>
          <div className="card-sub">
            Your feedback says which <em>kinds</em> of test failed. This finds an actual small input where your
            code and the correct answer differ, so you can trace it by hand.
          </div>

          <ErrorBox error={cexError} />

          {!cex ? (
            <div className="row">
              <button className="primary" onClick={findCounterexample} disabled={cexBusy}>
                {cexBusy ? <span className="spin" /> : null}
                {cexBusy ? 'Searching…' : 'Find a failing input'}
              </button>
              <span style={{ color: 'var(--text-faint)', fontSize: 12 }}>
                Runs your code and the reference solution over freshly generated inputs.
              </span>
            </div>
          ) : cex.found ? (
            <>
              <div className="row" style={{ marginBottom: 10 }}>
                <Pill tone="bad">{STATUS_LABEL[cex.kind] ?? cex.kind.replace('_', ' ')}</Pill>
                <span style={{ color: 'var(--text-dim)', fontSize: 13 }}>{cex.note}</span>
              </div>
              <div className="ex-grid cex-grid">
                <div className="ex-cell"><div className="k">Input</div><pre>{cex.input}</pre></div>
                <div className="ex-cell"><div className="k">Correct answer</div><pre>{cex.expected || '(nothing)'}</pre></div>
                <div className="ex-cell">
                  <div className="k">{cex.kind === 'crash' ? 'Your error' : 'Your output'}</div>
                  <pre>{cex.actual || '(nothing printed)'}</pre>
                </div>
              </div>
              <div style={{ color: 'var(--text-faint)', fontSize: 12, marginTop: 8 }}>{cex.provenance}</div>
            </>
          ) : (
            <div className="alert" style={{ marginBottom: 0 }}>{cex.note}</div>
          )}
        </div>
      ) : null}

      {s.verdict === 'Accepted' ? (
        <div className="card" style={{ marginBottom: 14 }}>
          <h3>How others solved this</h3>
          <div className="card-sub">
            A structural breakdown of every solver's best submission — recursion, containers, sorting,
            loop shape — bucketed into one approach each, so you can see there was more than one way to
            do this, not just a tidier version of your own.
          </div>

          <ErrorBox error={diversityError} />

          {!diversity ? (
            <button onClick={loadDiversity} disabled={diversityBusy}>
              {diversityBusy ? <span className="spin" /> : null}
              {diversityBusy ? 'Loading…' : 'See how others approached it'}
            </button>
          ) : !diversity.available ? (
            <div style={{ color: 'var(--text-dim)' }}>
              Only {diversity.solvers} student{diversity.solvers === 1 ? ' has' : 's have'} solved this so far —
              too few to break down meaningfully (needs at least {diversity.minSolvers}).
            </div>
          ) : (
            <>
              <div style={{ color: 'var(--text-faint)', fontSize: 12, marginBottom: 10 }}>
                Across {diversity.solvers} solvers' best submissions.
              </div>
              {diversity.approaches.map((a) => (
                <div key={a.approach} style={{ marginBottom: 8 }}>
                  <div className="row between" style={{ fontSize: 13, marginBottom: 3 }}>
                    <span>{a.approach}</span>
                    <span style={{ color: 'var(--text-faint)' }}>{a.share}% ({a.count})</span>
                  </div>
                  <Meter value={a.share} />
                </div>
              ))}
            </>
          )}
        </div>
      ) : null}

      <div className="card" style={{ marginBottom: 14 }}>
        <h3>Compare with the reference solution</h3>
        <div className="card-sub">
          Your code side by side with the reference, plus a structural comparison — loop depth,
          recursion, containers, sorting — computed the same way for both. Only shown after you ask.
        </div>

        <ErrorBox error={compareError} />

        {!compare ? (
          <div className="row">
            <button onClick={requestCompare} disabled={compareBusy}>
              {compareBusy ? <span className="spin" /> : null}
              {compareBusy ? 'Loading…' : 'Compare with reference'}
            </button>
          </div>
        ) : (
          <>
            <table style={{ marginBottom: 14 }}>
              <thead>
                <tr><th></th><th>Yours</th><th>Reference</th></tr>
              </thead>
              <tbody>
                <tr><td>Lines</td><td>{compare.yourAnalysis.codeLineCount}</td><td>{compare.referenceAnalysis.codeLineCount}</td></tr>
                <tr><td>Max loop depth</td><td>{compare.yourAnalysis.maxLoopDepth}</td><td>{compare.referenceAnalysis.maxLoopDepth}</td></tr>
                <tr><td>Loop count</td><td>{compare.yourAnalysis.loopCount}</td><td>{compare.referenceAnalysis.loopCount}</td></tr>
                <tr>
                  <td>Recursion</td>
                  <td>{compare.yourAnalysis.recursion ? <Pill tone="info">yes</Pill> : 'no'}</td>
                  <td>{compare.referenceAnalysis.recursion ? <Pill tone="info">yes</Pill> : 'no'}</td>
                </tr>
                <tr>
                  <td>Containers</td>
                  <td>{compare.yourAnalysis.containers.length ? compare.yourAnalysis.containers.join(', ') : '—'}</td>
                  <td>{compare.referenceAnalysis.containers.length ? compare.referenceAnalysis.containers.join(', ') : '—'}</td>
                </tr>
                <tr>
                  <td>Sorts</td>
                  <td>{compare.yourAnalysis.sorts ? 'yes' : 'no'}</td>
                  <td>{compare.referenceAnalysis.sorts ? 'yes' : 'no'}</td>
                </tr>
              </tbody>
            </table>

            {compare.sameLanguage ? (
              <div style={{ border: '1px solid var(--border)', borderRadius: 8, overflow: 'hidden' }}>
                <CodeDiffEditor
                  height="420px"
                  language={MONACO[compare.yourLanguage] ?? 'plaintext'}
                  original={compare.referenceCode}
                  modified={compare.yourCode}
                />
              </div>
            ) : (
              <>
                <div className="alert" style={{ marginBottom: 10 }}>
                  Your submission and the reference are in different languages
                  ({compare.yourLanguage} vs {compare.referenceLanguage}), so a line-by-line diff would not
                  mean much — shown side by side instead.
                </div>
                <div className="grid cols-2">
                  <div>
                    <div className="card-sub" style={{ marginBottom: 6 }}>Yours ({compare.yourLanguage})</div>
                    <div style={{ border: '1px solid var(--border)', borderRadius: 8, overflow: 'hidden' }}>
                      <CodeEditor height="360px" language={MONACO[compare.yourLanguage] ?? 'plaintext'} value={compare.yourCode} options={{ readOnly: true, fontSize: 13 }} />
                    </div>
                  </div>
                  <div>
                    <div className="card-sub" style={{ marginBottom: 6 }}>Reference ({compare.referenceLanguage})</div>
                    <div style={{ border: '1px solid var(--border)', borderRadius: 8, overflow: 'hidden' }}>
                      <CodeEditor height="360px" language={MONACO[compare.referenceLanguage] ?? 'plaintext'} value={compare.referenceCode} options={{ readOnly: true, fontSize: 13 }} />
                    </div>
                  </div>
                </div>
              </>
            )}
          </>
        )}
      </div>

      <div className="card">
        <h3>Coaching</h3>
        <div className="card-sub">
          A review of your approach, or a full worked solution. The grade above is already final
          and is not affected by either — it was decided by executing your code.
        </div>

        <ErrorBox error={reviewError} />

        {review ? (
          <div style={{ marginBottom: 12 }}><Coaching text={review} /></div>
        ) : null}
        {comprehension ? (
          <div className="alert" style={{ marginBottom: 12 }} role="group" aria-label="Comprehension check">
            <div style={{ fontWeight: 650, marginBottom: 6 }}>Prove you understand it first</div>
            <div style={{ marginBottom: 10 }}>
              What does the reference solution print for this input?
              <pre style={{ marginTop: 6 }}>{comprehension.exampleInput}</pre>
            </div>
            <ErrorBox error={comprehensionError} />
            <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
              {comprehension.options.map((opt) => (
                <button
                  key={opt}
                  className="sm"
                  disabled={reviewBusy}
                  onClick={() => requestReview(true, opt)}
                >
                  <pre style={{ margin: 0, fontSize: 'inherit' }}>{opt}</pre>
                </button>
              ))}
            </div>
          </div>
        ) : review ? null : (
          <p style={{ color: 'var(--text-dim)', marginTop: 0 }}>
            {data.reviewSource === 'model'
              ? 'Not requested yet. This server has model credentials, so the review will be written by the model.'
              : 'Not requested yet. This server has no model credentials, so the review is computed locally from your code structure and the recorded test results, and a worked solution shows the reference implementation.'}
          </p>
        )}

        <div className="row">
          <button onClick={() => requestReview(false)} disabled={reviewBusy}>
            {reviewBusy ? <span className="spin" /> : null}
            {review ? 'Regenerate review' : 'Review my approach'}
          </button>
          {!comprehension ? (
            <button className="ghost" onClick={() => requestReview(true)} disabled={reviewBusy}>
              {reviewBusy ? <span className="spin" /> : null} Show a worked solution
            </button>
          ) : null}
          <span style={{ color: 'var(--text-faint)', fontSize: 12 }}>
            A full solution is only shown when you explicitly ask for one.
          </span>
        </div>
      </div>
    </div>
  );
}
