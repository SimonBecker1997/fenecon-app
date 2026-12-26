// Prüft beim Start der installierten App, ob auf GitHub ein neueres Release liegt.
const REPO = 'SimonBecker1997/fenecon-app';

const parts = v => String(v).replace(/^v/, '').split('.').map(n => parseInt(n, 10) || 0);
export function isNewer(candidate, installed) {
  const a = parts(candidate), b = parts(installed);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d) return d > 0;
  }
  return false;
}

/** Liefert { version, url, page } oder null. Ohne Internet oder Release passiert einfach nichts. */
export async function findUpdate(cap = globalThis.Capacitor, fetchImpl = globalThis.fetch) {
  if (!cap?.isNativePlatform?.()) return null;
  try {
    const { version } = await cap.nativePromise('Updater', 'getVersion', {});
    const r = await fetchImpl(`https://api.github.com/repos/${REPO}/releases/latest`,
      { headers: { accept: 'application/vnd.github+json' }, cache: 'no-store', signal: AbortSignal.timeout(10000) });
    if (!r.ok) return null;
    const release = await r.json();
    if (!isNewer(release.tag_name, version)) return null;
    // Android installiert die APK selbst; iOS erlaubt das nicht, dort hilft nur die Release-Seite.
    const ending = cap.getPlatform() === 'android' ? '.apk' : '.ipa';
    const file = release.assets?.find(a => a.name.endsWith(ending));
    return file ? { version: release.tag_name.replace(/^v/, ''), url: file.browser_download_url, page: release.html_url } : null;
  } catch { return null; }
}

/** Lädt die APK und öffnet den Android-Installer. Wirft mit code 'PERMISSION', wenn die Freigabe fehlt. */
export const installUpdate = (update, cap = globalThis.Capacitor) => cap.nativePromise('Updater', 'install', { url: update.url });
