import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { DataProvider } from './context/DataContext';
import PublicTic0059Application, { isPublic0059ApplicationRoute } from './components/PublicTic0059Application';
import ClientPortalApp, { detectExternalPortalMode } from './components/ClientPortalApp';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class PortalErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected error occurred while loading the portal.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('[Portal ErrorBoundary]', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-100 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 shadow-lg p-8 text-center space-y-4">
            <img
              src="/amp_compliance_cms_logo.png"
              alt="AMPCG Foundation"
              className="h-12 w-auto mx-auto object-contain"
            />
            <h1 className="text-lg font-bold text-slate-900">Portal temporarily unavailable</h1>
            <p className="text-xs text-slate-600 leading-relaxed">
              {this.state.message}
            </p>
            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg"
              >
                Reload Portal
              </button>
              <a
                href="/?portal=client"
                className="px-4 py-2 border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-semibold rounded-lg"
              >
                Client Sign In
              </a>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const externalPortalMode = detectExternalPortalMode();

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <PortalErrorBoundary>
      {isPublic0059ApplicationRoute() ? (
        <PublicTic0059Application />
      ) : externalPortalMode ? (
        <ClientPortalApp initialMode={externalPortalMode} />
      ) : (
        <DataProvider>
          <App />
        </DataProvider>
      )}
    </PortalErrorBoundary>
  </React.StrictMode>
);