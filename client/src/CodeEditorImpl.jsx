import Editor, { DiffEditor } from '@monaco-editor/react';
import './monacoSetup.js';
import { useTheme } from './theme.jsx';

const BASE_OPTIONS = {
  fontSize: 13.5,
  fontFamily: 'ui-monospace, "Cascadia Mono", Consolas, monospace',
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  automaticLayout: true,
  tabSize: 4,
  renderLineHighlight: 'line',
  smoothScrolling: true,
  padding: { top: 10 },
};

export default function CodeEditorImpl({ height = '100%', language, value, onChange, options }) {
  const theme = useTheme();
  return (
    <Editor
      height={height}
      theme={theme?.theme === 'dark' ? 'vs-dark' : 'vs'}
      language={language ?? 'plaintext'}
      value={value}
      onChange={onChange}
      options={{ ...BASE_OPTIONS, ...options }}
    />
  );
}

export function CodeDiffEditorImpl({ height = '100%', language, original, modified, options }) {
  const theme = useTheme();
  return (
    <DiffEditor
      height={height}
      theme={theme?.theme === 'dark' ? 'vs-dark' : 'vs'}
      language={language ?? 'plaintext'}
      original={original}
      modified={modified}
      options={{ ...BASE_OPTIONS, readOnly: true, renderSideBySide: true, ...options }}
    />
  );
}
