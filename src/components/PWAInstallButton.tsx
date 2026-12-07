import React, { useState } from 'react';
import { Smartphone, Download, CheckCircle2, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        onClick={install}
        className="inline-flex items-center px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium text-xs sm:text-sm transition shadow-sm"
      >
        <Download className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-1 sm:mr-1.5" />
        <span>Install</span>
      </button>
    );
  }

  return (
    <div>
      <button
        onClick={() => setShowGuideModal(true)}
        className="inline-flex items-center px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-400 font-medium text-xs sm:text-sm border border-emerald-500/30 transition"
      >
        <Smartphone className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-1 sm:mr-1.5" />
        <span className="sm:hidden">Install</span>
        <span className="hidden sm:inline">{isIOS ? 'Install on iOS' : 'Install on Android'}</span>
      </button>

      {showGuideModal && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 text-slate-900">
          <div className="bg-white rounded-t-2xl sm:rounded-2xl max-w-md w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-6 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center space-x-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                  <Smartphone className="w-5 h-5" />
                </div>
                <h3 className="text-lg font-bold text-slate-900">
                  {isIOS ? 'Install on iPhone / iPad' : 'Install on Samsung Galaxy S22 Ultra'}
                </h3>
              </div>
              <button
                onClick={() => setShowGuideModal(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {isIOS ? (
              <div className="space-y-3 text-sm text-slate-600">
                <p>1. Tap the <strong>Share</strong> button in Safari.</p>
                <p>2. Scroll down and tap <strong>Add to Home Screen</strong>.</p>
              </div>
            ) : (
              <div className="space-y-4 text-sm text-slate-600">
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 text-emerald-900">
                  <div className="font-semibold flex items-center mb-1">
                    <CheckCircle2 className="w-4 h-4 mr-1.5 text-emerald-600" />
                    Install on Samsung Galaxy S22 Ultra
                  </div>
                  <ol className="list-decimal list-inside space-y-1.5 text-xs text-emerald-800">
                    <li>Open the app URL directly in a normal <strong>Chrome</strong> tab on your phone (not inside the AI Studio preview frame).</li>
                    <li>If you open the <strong>Shared URL</strong>, make sure you click <strong>Share / Republish</strong> in AI Studio first so it has the latest update.</li>
                    <li>Tap <strong>Install App</strong> at the top of the page, or Chrome&apos;s menu (<strong>&#8942;</strong>) &rarr; <strong>Add to Home screen</strong> &rarr; <strong>Install</strong>.</li>
                  </ol>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-slate-700">
                  <div className="font-semibold mb-1 text-slate-900">Need a standalone .APK file?</div>
                  <p className="text-xs leading-relaxed">
                    This workspace builds PWAs without an Android SDK, and PWABuilder cannot scan private AI Studio URLs because of Google login. To build an <code>.apk</code> with PWABuilder, first deploy the built app to a public URL without login (e.g. Firebase Hosting, Netlify, or Vercel).
                  </p>
                </div>
              </div>
            )}

            <div className="mt-5 flex justify-end">
              <button
                onClick={() => setShowGuideModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-medium text-sm transition"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
