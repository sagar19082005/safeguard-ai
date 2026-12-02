import React from "react";
import { AlertTriangle, RefreshCw, Home } from "lucide-react";

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error("SafeGuard AI Caught Interface Error:", error, errorInfo);
    this.setState({ errorInfo });
  }

  handleReload = () => {
    window.location.reload();
  };

  handleHome = () => {
    window.location.href = "/";
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-[60vh] flex items-center justify-center p-6">
          <div className="w-full max-w-lg rounded-2xl border border-danger/30 bg-surface p-6 shadow-xl text-center space-y-4">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-danger/10 text-danger border border-danger/20">
              <AlertTriangle className="h-7 w-7" />
            </div>

            <div>
              <h2 className="text-lg font-bold text-main">Interface Display Error</h2>
              <p className="text-xs text-muted mt-1">
                A component error was caught while rendering this view.
              </p>
            </div>

            {this.state.error && (
              <div className="rounded-lg bg-bg p-3 text-left font-mono text-[11px] text-danger overflow-x-auto max-h-36 border border-line">
                {this.state.error.toString()}
              </div>
            )}

            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                onClick={this.handleReload}
                className="flex items-center gap-2 rounded-lg bg-accent px-4 py-2 text-xs font-medium text-white hover:bg-accent/90 shadow-sm"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Reload Page</span>
              </button>

              <button
                onClick={this.handleHome}
                className="flex items-center gap-2 rounded-lg border border-line bg-surface-elevated px-4 py-2 text-xs font-medium text-main hover:border-accent shadow-sm"
              >
                <Home className="h-3.5 w-3.5" />
                <span>Go to Dashboard</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
