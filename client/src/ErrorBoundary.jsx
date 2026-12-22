import { Component } from 'react';

/**
 * Keeps one broken page from blanking the whole application: the sidebar
 * stays usable, and the person is told what happened instead of staring at an
 * empty screen. Mounted with `key={location.pathname}` so navigating away
 * from a crashed page clears the error.
 */
export default class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    // eslint-disable-next-line no-console
    console.error('Page crashed:', error, info?.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="page">
        <div className="card" role="alert" style={{ maxWidth: 560 }}>
          <h3>Something went wrong on this page</h3>
          <div className="card-sub">
            The rest of the app is fine. Try again, or pick another page from the menu.
          </div>
          <div className="row">
            <button className="primary" onClick={() => this.setState({ error: null })}>Try again</button>
            <button onClick={() => window.location.reload()}>Reload</button>
          </div>
          <pre style={{ marginTop: 12, fontSize: 12, whiteSpace: 'pre-wrap' }}>{String(this.state.error?.message ?? this.state.error)}</pre>
        </div>
      </div>
    );
  }
}
