import test from 'node:test';
import assert from 'node:assert/strict';
import { findUpdate, isNewer } from '../www/js/update.js';

const cap = (version, platform = 'android') => ({ isNativePlatform: () => true, getPlatform: () => platform, nativePromise: async () => ({ version }) });
const gh = (tag, names = ['Energie.apk', 'Energie.ipa']) => async () => ({ ok: true, json: async () => ({ tag_name: tag, html_url: 'seite',
  assets: names.map(name => ({ name, browser_download_url: `https://x/${name}` })) }) });

test('Versionsvergleich ist numerisch', () => {
  assert.ok(isNewer('v1.2.10', '1.2.9') && isNewer('v1.2.1', '1.1') && isNewer('2.0', '1.9.9'));
  assert.ok(!isNewer('v1.2.9', '1.2.10') && !isNewer('v1.2.0', '1.2'));
});
test('Bietet nur echte Updates mit passender Datei an', async () => {
  assert.deepEqual(await findUpdate(cap('1.2.3'), gh('v1.2.4')), { version: '1.2.4', url: 'https://x/Energie.apk', page: 'seite' });
  assert.equal((await findUpdate(cap('1.2.3', 'ios'), gh('v1.2.4'))).url, 'https://x/Energie.ipa');
  assert.equal(await findUpdate(cap('1.2.4'), gh('v1.2.4')), null);
  assert.equal(await findUpdate(cap('1.2.3'), gh('v1.2.4', ['Energie.ipa'])), null);
});
test('Bleibt still ohne Internet, ohne Release und im Browser', async () => {
  assert.equal(await findUpdate(cap('1.0'), async () => { throw new Error('offline'); }), null);
  assert.equal(await findUpdate(cap('1.0'), async () => ({ ok: false })), null);
  assert.equal(await findUpdate(undefined, gh('v9')), null);
});
