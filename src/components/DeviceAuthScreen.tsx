import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cloud,
  Loader2,
  ShieldCheck,
  Store,
} from 'lucide-react';
import { CloudUserInfo, signInWithGoogle } from '../services/firestoreLedger';

interface DeviceAuthScreenProps {
  authError?: string | null;
  onSignedIn?: (user: CloudUserInfo) => void;
}

export const DeviceAuthScreen: React.FC<DeviceAuthScreenProps> = ({
  authError,
  onSignedIn,
}) => {
  const [signingIn, setSigningIn] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setLocalError(null);
    try {
      const user = await signInWithGoogle();
      onSignedIn?.(user);
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (code === 'auth/popup-closed-by-user') {
        setLocalError('Sign-in window was closed before completing Google login.');
      } else if (code === 'auth/popup-blocked') {
        setLocalError(
          'Browser blocked the Google sign-in popup. Allow popups for this site and click Sign in with Google again.'
        );
      } else if (code === 'auth/unauthorized-domain') {
        setLocalError(
          `This domain (${window.location.hostname}) is not authorized in Firebase Authentication yet. Add it under Firebase Console → Authentication → Settings → Authorized domains.`
        );
      } else {
        setLocalError(
          err instanceof Error ? err.message : 'Unable to sign in with Google right now.'
        );
      }
    } finally {
      setSigningIn(false);
    }
  };

  const displayError = localError || authError;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-emerald-500 to-teal-400 flex items-center justify-center shadow-lg shadow-emerald-500/20 shrink-0">
            <Store className="w-6 h-6 text-slate-950" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold tracking-tight text-white">
              DX Cashbook &bull; CashLedger Pro
            </h1>
            <p className="text-xs text-slate-400">
              Desert Extreme Adventure &bull; Firebase Cloud Sync
            </p>
          </div>
        </div>

        <div className="bg-slate-800/60 border border-slate-700/80 rounded-2xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center gap-2 text-emerald-300 text-sm font-bold">
            <Cloud className="w-4 h-4 shrink-0" />
            <span>Sign In Once for Live Multi-PC Sync</span>
          </div>
          <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
            Sign in with your Google account to access your Ticket Counter, Supermarket, and Bank Payment cashbooks with automatic cloud backup across all your computers.
          </p>
          <ul className="space-y-1.5 text-xs text-slate-300 pt-1">
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>Real-time Firebase Firestore sync across PCs</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>Works offline and syncs automatically when reconnected</span>
            </li>
            <li className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>No manual database URLs or setup passwords required</span>
            </li>
          </ul>
        </div>

        {displayError && (
          <div className="bg-rose-950/70 border border-rose-700/70 rounded-2xl p-4 text-xs text-rose-200 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>{displayError}</span>
          </div>
        )}

        <button
          type="button"
          disabled={signingIn}
          onClick={() => void handleGoogleSignIn()}
          className="w-full py-3.5 px-5 rounded-2xl bg-white hover:bg-slate-100 disabled:opacity-60 text-slate-900 font-bold text-sm shadow-lg inline-flex items-center justify-center gap-3 transition"
        >
          {signingIn ? (
            <Loader2 className="w-5 h-5 animate-spin text-slate-700" />
          ) : (
            <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
              />
            </svg>
          )}
          <span>{signingIn ? 'Signing in with Google...' : 'Sign in with Google'}</span>
        </button>

        <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-400">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
          <span>Protected by Firebase Authentication &amp; Firestore Security Rules</span>
        </div>
      </div>
    </div>
  );
};
