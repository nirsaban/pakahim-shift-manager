'use client';

import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { he } from '@/lib/he';
import { Button } from './ui/Button';

/**
 * Lets an installed PWA pick up a new release.
 *
 * In standalone mode there is no address bar and (on iOS) no pull-to-refresh,
 * so a worker who installed the app can keep running an old build for days.
 * Two pieces fix that:
 *  - RefreshAppButton: always-available manual reload in the dashboard header.
 *  - UpdateBanner: polls /api/version and, when the server reports a build id
 *    different from the one this page was built with, offers a one-tap update.
 */

const CLIENT_BUILD_ID = process.env.NEXT_PUBLIC_APP_BUILD_ID;
const CHECK_INTERVAL_MS = 5 * 60 * 1000;

async function reloadApp() {
  try {
    // Fetch the latest sw.js too, so a changed service worker is not left
    // waiting behind the old page.
    const registration = await navigator.serviceWorker?.getRegistration();
    await registration?.update();
    // sw.js caches nothing today; clearing is cheap insurance if that changes.
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    }
  } catch {
    // A failed cleanup must never block the reload itself.
  }
  window.location.reload();
}

export function RefreshAppButton() {
  const [busy, setBusy] = useState(false);

  return (
    <Button
      variant="secondary"
      size="md"
      aria-label={he.pwa.refresh}
      title={busy ? he.pwa.refreshing : he.pwa.refresh}
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void reloadApp();
      }}
    >
      <RefreshCw size={15} className={busy ? 'animate-spin' : undefined} />
    </Button>
  );
}

export function UpdateBanner() {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!CLIENT_BUILD_ID) return;
    let cancelled = false;

    async function check() {
      if (document.visibilityState !== 'visible') return;
      try {
        const res = await fetch('/api/version', { cache: 'no-store' });
        if (!res.ok) return;
        const { buildId } = (await res.json()) as { buildId: string | null };
        if (!cancelled && buildId && buildId !== CLIENT_BUILD_ID) setUpdateAvailable(true);
      } catch {
        // Offline or mid-deploy - try again on the next tick.
      }
    }

    void check();
    const timer = window.setInterval(check, CHECK_INTERVAL_MS);
    // Reopening an installed PWA resumes the old page rather than reloading it,
    // so check the moment it comes back to the foreground.
    document.addEventListener('visibilitychange', check);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);

  if (!updateAvailable) return null;

  return (
    <div
      role="status"
      className="sticky top-0 z-50 flex items-center justify-center gap-3 bg-primary-600 px-4 py-2 text-sm text-white"
      style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top))' }}
    >
      <span>{he.pwa.updateAvailable}</span>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void reloadApp();
        }}
        className="inline-flex items-center gap-1.5 rounded-md bg-white/15 px-3 py-1 font-semibold hover:bg-white/25 disabled:opacity-60"
      >
        <RefreshCw size={14} className={busy ? 'animate-spin' : undefined} />
        {busy ? he.pwa.refreshing : he.pwa.updateNow}
      </button>
    </div>
  );
}
