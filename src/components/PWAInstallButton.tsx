import { useState } from 'react';
import { Download, Smartphone } from 'lucide-react';
import { usePWAInstall } from '../lib/usePWAInstall';

export default function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { isInstallable, isInstalled, isIOS, isAndroid, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={
          compact
            ? 'ml-auto inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800'
            : 'mt-2 flex w-full items-center gap-2 rounded-lg bg-emerald-700 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-600'
        }
      >
        <Download size={15} />
        Install App
      </button>
    );
  }

  if (isIOS || isAndroid) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className={
            compact
              ? 'ml-auto inline-flex items-center gap-1.5 rounded-lg border border-emerald-700 px-2.5 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-50'
              : 'mt-2 flex w-full items-center gap-2 rounded-lg border border-emerald-700 bg-emerald-800/60 px-3 py-2 text-xs font-medium text-emerald-100 hover:bg-emerald-800'
          }
        >
          <Smartphone size={15} />
          {isAndroid ? 'Install on Android' : 'Install on iOS'}
        </button>

        {showGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 text-slate-800">
            <div className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl">
              <h3 className="text-base font-semibold text-slate-900">
                {isAndroid ? 'Install PoultryPro on Android' : 'Install on iPhone / iPad'}
              </h3>
              {isAndroid ? (
                <p className="mt-2 text-sm text-slate-600">
                  1. Open this app directly in <strong>Chrome</strong> on your Android phone.
                  <br />
                  2. Tap the <strong>⋮ Menu</strong> in the top-right corner.
                  <br />
                  3. Tap <strong>Add to Home screen</strong> → <strong>Install</strong> to run offline.
                </p>
              ) : (
                <p className="mt-2 text-sm text-slate-600">
                  1. Tap the <strong>Share</strong> button in Safari toolbar.
                  <br />
                  2. Scroll down and tap <strong>Add to Home Screen</strong>.
                </p>
              )}
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="mt-4 w-full rounded-lg bg-slate-100 py-2 text-sm font-medium text-slate-800 hover:bg-slate-200"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
