'use client';

// Android has no Tauri updater. Each release on GitHub also carries the Android app
// (SiriAdmin_<version>_android.apk, built and signed by .github/workflows/release.yml). On open, and every
// 6 hours, this asks GitHub for the latest release; if it is newer than this app, a banner offers to install
// it. "Install" hands the APK's link to the tablet's browser, which downloads it; tapping the download opens
// Android's installer. The APK is signed with the same release key every time, so it installs over this one.
import { useEffect, useState } from 'react';
import { isAndroid } from '@/lib/api-base';

const LATEST_RELEASE = 'https://api.github.com/repos/mahiprime2001/billing-app/releases/latest';
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const APK_SUFFIX = '_android.apk';

interface Offer {
  version: string;
  url: string;
}

/** "0.8.30" > "0.8.29" (numeric, part by part). */
export function isNewer(candidate: string, current: string): boolean {
  const parts = (v: string) => v.replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  const a = parts(candidate);
  const b = parts(current);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return false;
}

async function findOffer(): Promise<Offer | null> {
  const { getVersion } = await import('@tauri-apps/api/app');
  const current = await getVersion();
  const r = await fetch(LATEST_RELEASE, { headers: { Accept: 'application/vnd.github+json' } });
  if (!r.ok) return null;
  const release = await r.json();
  const version = String(release?.tag_name ?? '').replace(/^v/, '');
  const apk = (release?.assets ?? []).find((a: any) => String(a?.name ?? '').endsWith(APK_SUFFIX));
  if (!version || !apk?.browser_download_url || !isNewer(version, current)) return null;
  return { version, url: apk.browser_download_url };
}

export default function AndroidUpdateBanner() {
  const [offer, setOffer] = useState<Offer | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    if (!isAndroid || typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;
    let stopped = false;
    const check = () => {
      findOffer()
        .then((o) => { if (!stopped) setOffer(o); })
        .catch(() => { /* no internet / GitHub busy: try again later */ });
    };
    check();
    const id = setInterval(check, CHECK_EVERY_MS);
    return () => { stopped = true; clearInterval(id); };
  }, []);

  if (!offer || dismissed === offer.version) return null;

  const install = async () => {
    setOpening(true);
    try {
      const { openUrl } = await import('@tauri-apps/plugin-opener');
      await openUrl(offer.url);
    } finally {
      setOpening(false);
    }
  };

  return (
    <div
      role="status"
      className="fixed inset-x-0 bottom-0 z-[100] flex items-center gap-3 border-t border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900 shadow-lg"
    >
      <span className="flex-1">
        <strong>Update available: v{offer.version}</strong>
        <span className="block text-xs text-blue-800">
          Tap Install, then open the download and tap Install again.
        </span>
      </span>
      <button
        type="button"
        onClick={() => setDismissed(offer.version)}
        className="rounded-md px-3 py-2 text-blue-800 hover:bg-blue-100"
      >
        Later
      </button>
      <button
        type="button"
        onClick={install}
        disabled={opening}
        className="rounded-md bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 disabled:opacity-60"
      >
        {opening ? 'Opening…' : 'Install'}
      </button>
    </div>
  );
}
