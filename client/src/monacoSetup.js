/**
 * Self-host the Monaco editor, with only the languages this platform supports.
 *
 * Two reasons this file exists rather than the default setup:
 *
 *  1. @monaco-editor/react fetches Monaco from a CDN by default. This platform
 *     is local-first and must work with no internet connection, so we bundle it.
 *  2. Importing the `monaco-editor` barrel pulls in every language Monaco ships
 *     (~4.6 MB). We register only Python, JavaScript and Java — the languages
 *     the execution engine can actually run.
 */
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js';
import { loader } from '@monaco-editor/react';

// Core editor features (find, folding, suggestions, bracket matching, …).
// Paths follow monaco-editor 0.56's layout, which moved languages under
// vs/languages/definitions/ and features under vs/features/.
import 'monaco-editor/esm/vs/features/register.all.js';

// Syntax highlighting for the supported languages only. JavaScript's tokenizer
// is defined in terms of TypeScript's, so that definition is required too.
import 'monaco-editor/esm/vs/languages/definitions/python/register.js';
import 'monaco-editor/esm/vs/languages/definitions/typescript/register.js';
import 'monaco-editor/esm/vs/languages/definitions/javascript/register.js';
import 'monaco-editor/esm/vs/languages/definitions/java/register.js';

// The .js extension is required: monaco-editor's exports map only exposes
// "./*.js" and "./*". The Vite alias in vite.config.js lets the "?worker"
// query through.
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker.js?worker';

self.MonacoEnvironment = {
  // Only the base worker is needed: the basic-languages contributions provide
  // tokenization, and we deliberately do not load the TypeScript or JSON
  // language services (no IntelliSense against a project we don't have).
  getWorker: () => new editorWorker(),
};

loader.config({ monaco });
