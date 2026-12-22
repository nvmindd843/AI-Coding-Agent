import { lazy, Suspense } from 'react';

/**
 * Monaco is ~4.5 MB and is only needed on the two pages that show code, so it
 * is split into its own chunk and loaded on demand. Importing it eagerly would
 * make the dashboard pay for an editor it never renders.
 */
const MonacoEditor = lazy(() => import('./CodeEditorImpl.jsx'));
const MonacoDiffEditor = lazy(() =>
  import('./CodeEditorImpl.jsx').then((m) => ({ default: m.CodeDiffEditorImpl })),
);

const Fallback = ({ height }) => (
  <div
    style={{
      height,
      display: 'grid',
      placeItems: 'center',
      background: 'var(--bg)',
      color: 'var(--text-faint)',
      fontSize: 13,
      gap: 8,
    }}
  >
    <span className="spin" />
    Loading editor…
  </div>
);

export default function CodeEditor(props) {
  return (
    <Suspense fallback={<Fallback height={props.height ?? '100%'} />}>
      <MonacoEditor {...props} />
    </Suspense>
  );
}

export function CodeDiffEditor(props) {
  return (
    <Suspense fallback={<Fallback height={props.height ?? '100%'} />}>
      <MonacoDiffEditor {...props} />
    </Suspense>
  );
}
