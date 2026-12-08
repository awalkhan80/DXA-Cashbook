import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { FIREBASE_PROJECT_ID, FIRESTORE_DATABASE_ID, FirestoreErrorInfo } from '../firebase';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  parsedInfo: FirestoreErrorInfo | null;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      parsedInfo: null,
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let parsedInfo: FirestoreErrorInfo | null = null;
    try {
      const candidate = JSON.parse(error.message);
      if (candidate && typeof candidate === 'object' && 'operationType' in candidate) {
        parsedInfo = candidate as FirestoreErrorInfo;
      }
    } catch {
      parsedInfo = null;
    }

    return {
      hasError: true,
      errorMessage: parsedInfo?.error || error.message || 'An unexpected application error occurred.',
      parsedInfo,
    };
  }

  override componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    console.error('Application ErrorBoundary caught:', error, errorInfo);
  }

  override render() {
    if (this.state.hasError) {
      const isQuotaError =
        this.state.errorMessage.includes('Quota exceeded') ||
        this.state.errorMessage.includes('Free daily');

      return (
        <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 shadow-xl p-6 space-y-4">
            <div className="flex items-center space-x-3">
              <div className="w-11 h-11 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  {isQuotaError ? 'Database Daily Quota Reached' : 'Database Connection Error'}
                </h2>
                <p className="text-xs text-slate-500">Desert Extreme Adventure — CashLedger Pro</p>
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs text-slate-700 space-y-1.5 break-words">
              <p className="font-semibold text-slate-900">{this.state.errorMessage}</p>
              {this.state.parsedInfo?.path && (
                <p className="text-slate-500">
                  Operation: {this.state.parsedInfo.operationType} &bull; Path: {this.state.parsedInfo.path}
                </p>
              )}
              {isQuotaError && (
                <p className="text-amber-700 pt-1">
                  Free-tier daily quota resets at midnight Pacific time. You can review or upgrade your database plan in{' '}
                  <a
                    href={`https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/firestore/databases/${FIRESTORE_DATABASE_ID}/data?openUpgradeDialog=true`}
                    target="_blank"
                    rel="noreferrer"
                    className="underline font-semibold"
                  >
                    Firebase Console
                  </a>
                  .
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full py-2.5 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold text-sm flex items-center justify-center transition"
            >
              <RefreshCw className="w-4 h-4 mr-2" /> Reload Application
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
