'use client';

// Android has no Tauri updater. Each release on GitHub also carries the Android app
// (SiriAdmin_<version>_android.apk, built and signed by .github/workflows/release.yml). This asks GitHub for the
// latest release when the app opens, whenever it comes back to the front, every 30 minutes, and when someone taps
// "Check for Updates" (requestAndroidUpdateCheck). If it is newer than this app, a banner offers to install it.
// "Update" downloads it inside the app (window.SiriApkUpdater, src-tauri/gen/android/.../ApkUpdater.kt) with a
// progress bar, then Android's installer opens: one tap on Install. (Builds before v0.8.34 have no
// SiriApkUpdater; there the link goes to the browser instead.) The APK is signed with the same release key
// every time, so it installs over this one.
import { useCallback, useEffect, useRef, useState } from 'react';
import { isAndroid } from '@/lib/api-base';

const LATEST_RELEASE = 'https://api.github.com/repos/mahiprime2001/billing-app/releases/latest';
const CHECK_EVERY_MS = 30 * 60 * 1000;
const APK_SUFFIX = '_android.apk';
const CHECK_EVENT = 'siri:check-android-update';

/** The Android side of the in-app update (ApkUpdater.kt); missing in builds before v0.8.34. */
interface NativeUpdater {
  start(url: string): boolean;
  progress(): string;
  install(): string;
}
type Download =
  | { step: 'downloading'; percent: number | null }
  | { step: 'installing' }
  | { step: 'permission' }
  | { step: 'failed'; error: string };

function nativeUpdater(): NativeUpdater | null {
  const n = (window as unknown as { SiriApkUpdater?: NativeUpdater }).SiriApkUpdater;
  return n && typeof n.start === 'function' ? n : null;
}

interface Offer {
  version: string;
  url: string;
}

type Banner =
  | { kind: 'offer'; offer: Offer }
  | { kind: 'checking' }
  | { kind: 'latest'; version: string }
  | { kind: 'failed' };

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

/** True inside the Android app (the only place this banner and the GitHub check are used). */
export function isAndroidApp(): boolean {
  return isAndroid && typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/** For the "Check for Updates" buttons on Android: run the check now and show the answer in the banner. */
export function requestAndroidUpdateCheck(): void {
  window.dispatchEvent(new Event(CHECK_EVENT));
}

/** The newer release on offer (null when this app is the latest). Throws when GitHub can't be reached. */
async function findOffer(): Promise<{ offer: Offer | null; current: string }> {
  const { getVersion } = await import('@tauri-apps/api/app');
  const current = await getVersion();
  const r = await fetch(LATEST_RELEASE, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
  if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
  const release = await r.json();
  const version = String(release?.tag_name ?? '').replace(/^v/, '');
  const apk = (release?.assets ?? []).find((a: any) => String(a?.name ?? '').endsWith(APK_SUFFIX));
  if (!version || !apk?.browser_download_url || !isNewer(version, current)) return { offer: null, current };
  return { offer: { version, url: apk.browser_download_url }, current };
}

export default function AndroidUpdateBanner() {
  const [banner, setBanner] = useState<Banner | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [download, setDownload] = useState<Download | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const progressTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => { if (progressTimer.current) clearInterval(progressTimer.current); }, []);

  // asked = the button was tapped, so every outcome is shown; on the automatic checks only an update is
  const check = useCallback(async (asked: boolean) => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    if (asked) setBanner({ kind: 'checking' });
    try {
      const { offer, current } = await findOffer();
      if (offer) {
        if (asked) setDismissed(null);
        setBanner({ kind: 'offer', offer });
      } else if (asked) {
        setBanner({ kind: 'latest', version: current });
        hideTimer.current = setTimeout(() => setBanner(null), 5000);
      }
    } catch {
      if (asked) {
        setBanner({ kind: 'failed' });
        hideTimer.current = setTimeout(() => setBanner(null), 6000);
      }
      // automatic check: no internet / GitHub busy -- the next one tries again
    }
  }, []);

  useEffect(() => {
    if (!isAndroidApp()) return;
    void check(false);
    const id = setInterval(() => void check(false), CHECK_EVERY_MS);
    const onVisible = () => { if (!document.hidden) void check(false); };
    const onAsked = () => void check(true);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(CHECK_EVENT, onAsked);
    return () => {
      clearInterval(id);
      if (hideTimer.current) clearTimeout(hideTimer.current);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener(CHECK_EVENT, onAsked);
    };
  }, [check]);

  if (!banner) return null;
  if (banner.kind === 'offer' && dismissed === banner.offer.version) return null;

  const bar = 'fixed inset-x-0 bottom-0 z-[100] flex items-center gap-3 border-t px-4 py-3 text-sm shadow-lg';

  if (banner.kind !== 'offer') {
    const text =
      banner.kind === 'checking' ? 'Checking for updates…'
        : banner.kind === 'latest' ? `You're on the latest version (v${banner.version}).`
          : "Couldn't check for updates. Check the internet and try again.";
    return (
      <div role="status" className={`${bar} border-gray-200 bg-white text-gray-800`}>
        <span className="flex-1">{text}</span>
        {banner.kind !== 'checking' && (
          <button type="button" onClick={() => setBanner(null)} className="rounded-md px-3 py-2 hover:bg-gray-100">
            OK
          </button>
        )}
      </div>
    );
  }

  const { offer } = banner;
  const inBrowser = async () => {
    setOpening(true);
    try {
      const { openUrl } = await import('@tauri-apps/plugin-opener');
      await openUrl(offer.url);
    } finally {
      setOpening(false);
    }
  };

  const watchDownload = (n: NativeUpdater) => {
    if (progressTimer.current) clearInterval(progressTimer.current);
    progressTimer.current = setInterval(() => {
      let p: { state?: string; done?: number; total?: number; error?: string } = {};
      try { p = JSON.parse(n.progress()); } catch { /* keep the last step */ }
      if (p.state === 'downloading') {
        const total = Number(p.total);
        setDownload({ step: 'downloading', percent: total > 0 ? Math.floor((Number(p.done) / total) * 100) : null });
      } else if (p.state === 'ready') {
        if (progressTimer.current) clearInterval(progressTimer.current);
        setDownload({ step: 'installing' }); // the app opened Android's installer (or the allow screen)
      } else if (p.state === 'failed') {
        if (progressTimer.current) clearInterval(progressTimer.current);
        setDownload({ step: 'failed', error: p.error || 'download failed' });
      }
    }, 500);
  };

  const update = () => {
    const n = nativeUpdater();
    if (!n) { void inBrowser(); return; }
    if (!n.start(offer.url)) { void inBrowser(); return; }
    setDownload({ step: 'downloading', percent: null });
    watchDownload(n);
  };

  const installAgain = () => {
    const n = nativeUpdater();
    if (!n) return;
    const answer = n.install();
    if (answer === 'permission') setDownload({ step: 'permission' });
    else if (answer === 'missing') update();
    else setDownload({ step: 'installing' });
  };

  if (download) {
    const text =
      download.step === 'downloading'
        ? `Downloading v${offer.version}…${download.percent !== null ? ` ${download.percent}%` : ''}`
        : download.step === 'installing'
          ? 'Tap Install on the Android screen. Closed it? Tap Install here.'
          : download.step === 'permission'
            ? 'Turn on "Allow from this source" for Siri Admin, come back, then tap Install.'
            : `Update didn't download (${download.error}). Check the internet and try again.`;
    return (
      <div role="status" className={`${bar} border-blue-200 bg-blue-50 text-blue-900`}>
        <span className="flex-1">
          <strong>Update v{offer.version}</strong>
          <span className="block text-xs text-blue-800">{text}</span>
          {download.step === 'downloading' && (
            <span className="mt-1 block h-1.5 w-full overflow-hidden rounded bg-blue-100">
              <span
                className="block h-full bg-blue-600 transition-all"
                style={{ width: `${download.percent ?? 5}%` }}
              />
            </span>
          )}
        </span>
        {download.step === 'failed' && (
          <>
            <button type="button" onClick={() => setDownload(null)} className="rounded-md px-3 py-2 text-blue-800 hover:bg-blue-100">
              Later
            </button>
            <button type="button" onClick={update} className="rounded-md bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700">
              Try again
            </button>
          </>
        )}
        {(download.step === 'installing' || download.step === 'permission') && (
          <button type="button" onClick={installAgain} className="rounded-md bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700">
            Install
          </button>
        )}
      </div>
    );
  }

  return (
    <div role="status" className={`${bar} border-blue-200 bg-blue-50 text-blue-900`}>
      <span className="flex-1">
        <strong>Update available: v{offer.version}</strong>
        <span className="block text-xs text-blue-800">
          {nativeUpdater()
            ? 'Tap Update: it downloads here, then tap Install on the Android screen.'
            : 'Tap Install, then open the download and tap Install again.'}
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
        onClick={update}
        disabled={opening}
        className="rounded-md bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 disabled:opacity-60"
      >
        {opening ? 'Opening…' : nativeUpdater() ? 'Update' : 'Install'}
      </button>
    </div>
  );
}
