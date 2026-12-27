// Koko käyttöpolku. Spotify ja OpenRouter on korvattu testivastauksilla.
import { test, expect, type Page } from '@playwright/test';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
const json = (body: unknown, status = 200) => ({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(body) });
const song = (i: number) => ({ added_at: '2024-05-01T12:00:00Z', item: { type: 'track', id: 't' + i, name: i ? `Night Drive ${i}` : '<img src=x onerror=alert(1)>', duration_ms: 200000,
  artists: [{ id: 'a' + (i % 9), name: 'Artisti ' + (i % 9) }], album: { name: 'Levy', release_date: '2001', images: [] } } });

async function mock(page: Page) {
  await page.route('https://accounts.spotify.com/authorize**', (r) => {
    const u = new URL(r.request().url()).searchParams;
    return r.fulfill({ status: 302, headers: { Location: `${u.get('redirect_uri')}?code=c&state=${u.get('state')}` } });
  });
  await page.route('https://accounts.spotify.com/api/token', (r) => r.fulfill(json({ access_token: 'at', refresh_token: 'rt', expires_in: 3600 })));
  await page.route('https://api.spotify.com/v1/**', (r) => {
    const u = new URL(r.request().url());
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    if (u.pathname === '/v1/me') return r.fulfill(json({ display_name: 'Testaaja' }));
    if (u.pathname === '/v1/me/playlists') return r.fulfill(json({ next: null, items: [
      { id: 'oma', name: 'Yöajot', images: [], items: { total: 60 }, owner: { display_name: 'Testaaja' } },
      { id: 'kielletty', name: 'Discover Weekly', images: [], owner: { display_name: 'Spotify' } }] }));
    if (u.pathname === '/v1/artists') return r.fulfill(json({ error: { message: 'Forbidden' } }, 403));
    if (u.pathname.includes('kielletty')) return r.fulfill(json({ error: { message: 'Forbidden' } }, 403));
    const from = Number(u.searchParams.get('offset') || 0);
    return r.fulfill(json({ total: 60, items: Array.from({ length: from ? 10 : 50 }, (_, i) => song(from + i)),
      next: from ? null : 'https://api.spotify.com/v1/playlists/oma/items?limit=50&offset=50' }));
  });
  await page.route('https://openrouter.ai/auth**', (r) => {
    const u = new URL(r.request().url()).searchParams;
    return r.fulfill({ status: 302, headers: { Location: `${u.get('callback_url')}?code=o&state=${u.get('state')}` } });
  });
  await page.route('https://openrouter.ai/api/**', (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    if (r.request().url().endsWith('/auth/keys')) return r.fulfill(json({ key: 'sk-testi' }));
    return r.fulfill(json({ model: 'testimalli', choices: [{ message: { content: JSON.stringify({ headline: 'Tekoälyn otsikko', personality: 'Yöeläin.' }) } }] }));
  });
}

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (e) => { throw e; });
  page.on('dialog', () => { throw new Error('XSS'); });
  await mock(page);
});

test('esimerkkilista toimii ilman kirjautumista', async ({ page }) => {
  await page.goto('/demo.html');
  await expect(page.getByRole('heading', { name: 'Esimerkkipotilas' })).toBeVisible();
  await expect(page.locator('.track-row')).toHaveCount(16);
  await expect(page.locator('.trait-row')).toHaveCount(5);
});

test('liitetty lista analysoidaan', async ({ page }) => {
  await page.goto('/');
  await page.getByText('Tai liitä biisit tekstinä').click();
  await page.locator('#pasteInput').fill('ABBA - Dancing Queen\nHIM - Join Me in Death');
  await page.getByRole('button', { name: 'Analysoi' }).click();
  await expect(page.locator('.track-row')).toHaveCount(2);
});

test('Spotify-kirjautuminen, kaikki biisit ja tekoälyn yhdistäminen', async ({ page }) => {
  await page.goto('/index.html');
  await page.getByRole('button', { name: 'Kirjaudu Spotifyhin' }).click();
  await page.getByRole('button', { name: /Yöajot/ }).click();
  await expect(page.locator('.track-row')).toHaveCount(60);
  await expect(page.locator('#analysis')).toContainText('Hulluusmittari');
  await page.getByRole('button', { name: 'Yhdistä tekoäly' }).click();
  await expect(page.locator('.analysis-headline')).toHaveText('Tekoälyn otsikko');
  await page.getByRole('button', { name: 'Takaisin' }).click();
  await expect(page.locator('.playlist-card')).toHaveCount(2);
});

test('estetty lista kertoo syyn', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Kirjaudu Spotifyhin' }).click();
  await page.getByRole('button', { name: /Discover Weekly/ }).click();
  await expect(page.getByRole('alert')).toContainText('Spotify ei anna listan');
  await expect(page.locator('.playlist-card')).toHaveCount(2);
});

test('vanhentunut istunto palauttaa kirjautumiseen', async ({ page }) => {
  await page.route('https://accounts.spotify.com/api/token', (r) => r.fulfill(json({ error: 'invalid_grant', error_description: 'Refresh token revoked' }, 400)));
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('spotify_tokens', JSON.stringify({ access_token: 'x', refresh_token: 'y', expires_at: 0 })));
  await page.reload();
  await expect(page.getByRole('button', { name: 'Kirjaudu Spotifyhin' })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('Refresh token revoked');
});
