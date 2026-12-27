// Psyko: käyttöliittymä, Spotify-kirjautuminen ja OpenRouter-yhdistäminen.
import { normalizeItem, parsePastedList, analyzeLocally } from './analysis.js?v=5';
import { analyzeWithAi, OPENROUTER } from './ai.js?v=5';

const SPOTIFY_API = 'https://api.spotify.com/v1';
const SPOTIFY_AUTH = 'https://accounts.spotify.com';
const SCOPES = 'playlist-read-private playlist-read-collaborative';
const DEFAULT_CLIENT_ID = '52ad63161c934c75ba145d6ab53e2275';
// Spotify vaatii täsmälleen saman osoitteen kuin dashboardissa, joten /index.html siivotaan pois.
const REDIRECT_URI = location.origin + location.pathname.replace(/index\.html$/, '');

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let playlists = [];
let current = null; // { id, name, description, image, url, owner, tracks, result, aiError, aiBusy }
let openSeq = 0;

// ── Näkymät ────────────────────────────────────────────────

function showView(id) {
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + id));
  scrollTo(0, 0);
}
function showLoading(text) { $('loadingText').textContent = text; showView('loading'); }
function showMessage(text, type = 'error') {
  $('message').innerHTML = text ? `<div class="banner banner-${type}">${esc(text)}</div>` : '';
}

// ── PKCE (sama kaava Spotifylle ja OpenRouterille) ─────────

const base64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomString = () => base64url(crypto.getRandomValues(new Uint8Array(48)));

async function startPkce(provider, extra = {}) {
  const verifier = randomString();
  const state = provider + '.' + randomString();
  sessionStorage.setItem('psyko_pkce', JSON.stringify({ verifier, state, ...extra }));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return { state, challenge: base64url(digest) };
}

// ── Spotify ────────────────────────────────────────────────

const getClientId = () => localStorage.getItem('spotify_client_id') || DEFAULT_CLIENT_ID;
function getTokens() {
  try { return JSON.parse(localStorage.getItem('spotify_tokens')); } catch { return null; }
}

class SpotifyError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

async function spotifyLogin() {
  const { state, challenge } = await startPkce('spotify');
  location.href = `${SPOTIFY_AUTH}/authorize?` + new URLSearchParams({
    client_id: getClientId(), response_type: 'code', redirect_uri: REDIRECT_URI,
    code_challenge_method: 'S256', code_challenge: challenge, scope: SCOPES, state,
  });
}

async function requestToken(params) {
  const res = await fetch(`${SPOTIFY_AUTH}/api/token`, {
    method: 'POST', body: new URLSearchParams({ client_id: getClientId(), ...params }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new SpotifyError(`Spotify-kirjautuminen epäonnistui: ${data.error_description || data.error || res.status}`,
      data.error === 'invalid_grant' ? 401 : res.status);
  }
  localStorage.setItem('spotify_tokens', JSON.stringify({
    access_token: data.access_token,
    refresh_token: data.refresh_token || params.refresh_token,
    expires_at: Date.now() + (data.expires_in - 60) * 1000,
  }));
  return data.access_token;
}

async function getAccessToken(force) {
  const t = getTokens();
  if (!t) throw new SpotifyError('Kirjaudu ensin Spotifyhin.', 401);
  if (!force && Date.now() < t.expires_at) return t.access_token;
  if (!t.refresh_token) throw new SpotifyError('Istunto vanheni. Kirjaudu uudelleen.', 401);
  return requestToken({ grant_type: 'refresh_token', refresh_token: t.refresh_token });
}

async function spotifyGet(url) {
  let force = false;
  for (let attempt = 0; attempt < 4; attempt++) {
    const token = await getAccessToken(force);
    const res = await fetch(url.startsWith('http') ? url : SPOTIFY_API + url, { headers: { Authorization: `Bearer ${token}` } });
    if (res.ok) return res.json();
    if (res.status === 401 && !force) { force = true; continue; }
    if (res.status === 429) {
      const wait = Number(res.headers.get('Retry-After')) || 2;
      if (wait <= 15) { await sleep(wait * 1000); continue; }
      throw new SpotifyError('Spotify rajoittaa pyyntöjä juuri nyt. Kokeile myöhemmin uudelleen.', 429);
    }
    const body = await res.text();
    let detail = body;
    try { detail = JSON.parse(body).error.message; } catch { /* Spotify vastaa joskus pelkällä tekstillä */ }
    throw new SpotifyError(`Spotify vastasi virheellä ${res.status}: ${String(detail).slice(0, 200)}`, res.status);
  }
  throw new SpotifyError('Spotify ei vastannut useasta yrityksestä huolimatta.', 429);
}

async function spotifyGetAll(url, onProgress) {
  const all = [];
  while (url) {
    const page = await spotifyGet(url);
    all.push(...(page.items || []));
    onProgress(all.length, page.total);
    url = page.next;
  }
  return all;
}

/** Genret ovat lisämauste: jos Spotify ei anna niitä, analyysi jatkuu ilman. */
async function addGenres(tracks) {
  const ids = [...new Set(tracks.map((t) => t.artistIds[0]).filter(Boolean))].slice(0, 200);
  const genres = new Map();
  try {
    for (let i = 0; i < ids.length; i += 50) {
      const data = await spotifyGet('/artists?ids=' + ids.slice(i, i + 50).join(','));
      for (const a of data.artists || []) if (a) genres.set(a.id, a.genres || []);
    }
  } catch (err) {
    console.warn('Genrejä ei saatu:', err.message);
  }
  for (const t of tracks) t.genres = genres.get(t.artistIds[0]) || [];
}

async function loadPlaylists() {
  showLoading('Haetaan soittolistojasi...');
  try {
    const me = await spotifyGet('/me');
    $('userName').textContent = me.display_name || 'Kirjautunut';
    $('logoutBtn').hidden = false;
    playlists = (await spotifyGetAll('/me/playlists?limit=50', (n) => { $('loadingText').textContent = `Haetaan soittolistoja... (${n})`; })).filter(Boolean);
    $('playlistCount').textContent = `${playlists.length} soittolistaa`;
    renderPlaylists();
    showView('playlists');
  } catch (err) {
    if (err.status === 401) logout(); else showView('login');
    showMessage(err.status === 403
      ? `${err.message}. Tarkista Spotifyn dashboardista, että tilisi on lisätty sovelluksen käyttäjiin.`
      : err instanceof SpotifyError ? err.message : 'Spotifyhin ei saatu yhteyttä. Kokeile uudelleen.');
  }
}

function logout() {
  localStorage.removeItem('spotify_tokens');
  playlists = []; current = null; openSeq++;
  $('userName').textContent = '';
  $('logoutBtn').hidden = true;
  showView('login');
}

const coverOf = (p) => (p.images && p.images[0] ? p.images[0].url : null);
const totalOf = (p) => (p.items && p.items.total) ?? (p.tracks && p.tracks.total);

function renderPlaylists() {
  const q = $('playlistSearch').value.trim().toLowerCase();
  const shown = playlists.filter((p) => `${p.name} ${p.description || ''}`.toLowerCase().includes(q));
  $('playlistEmpty').hidden = shown.length > 0;
  $('playlistGrid').innerHTML = shown.map((p) => {
    const total = totalOf(p);
    return `<button class="playlist-card" data-id="${esc(p.id)}">
      ${coverOf(p) ? `<img class="cover" src="${esc(coverOf(p))}" alt="" loading="lazy">` : '<div class="cover-placeholder">🎵</div>'}
      <div class="pl-name">${esc(p.name)}</div>
      ${total === undefined ? '' : `<div class="pl-meta">${total} biisiä</div>`}
      <div class="pl-owner">${esc(p.owner && p.owner.display_name)}</div>
    </button>`;
  }).join('');
}

async function openSpotifyPlaylist(id) {
  const p = playlists.find((x) => x.id === id);
  if (!p) return;
  const seq = ++openSeq;
  showMessage('');
  showLoading('Haetaan biisejä...');
  try {
    const rows = await spotifyGetAll(`/playlists/${encodeURIComponent(id)}/items?limit=50`,
      (n, total) => { if (seq === openSeq) $('loadingText').textContent = `Haetaan biisejä... (${n}/${total ?? '?'})`; });
    const tracks = rows.map(normalizeItem).filter(Boolean);
    await addGenres(tracks);
    if (seq !== openSeq) return;
    openList({
      id, name: p.name, description: p.description, image: coverOf(p), tracks,
      owner: p.owner && p.owner.display_name, url: 'https://open.spotify.com/playlist/' + encodeURIComponent(id),
    });
  } catch (err) {
    if (seq !== openSeq) return;
    if (err.status === 401) logout(); else showView('playlists');
    showMessage(err.status === 403 || err.status === 404
      ? `Spotify ei anna listan ”${p.name}” biisejä sovelluksille. Näin käy yleensä Spotifyn omilla listoilla. Kopioi biisit omalle listallesi, niin analyysi onnistuu.`
      : err instanceof SpotifyError ? err.message : 'Biisien haku epäonnistui. Kokeile uudelleen.');
  }
}

// ── Analyysi ───────────────────────────────────────────────

function openList(list) {
  showMessage('');
  if (!list.tracks.length) {
    showView(playlists.length ? 'playlists' : 'login');
    showMessage(`Listalla ”${list.name}” ei ole analysoitavia biisejä.`, 'info');
    return;
  }
  current = { ...list, result: analyzeLocally(list.name, list.tracks) };
  renderDetail();
  showView('detail');
  if (getAiKey()) runAi();
}

const getAiKey = () => localStorage.getItem('psyko_openrouter_key');

async function connectAi() {
  // Lista talteen, jotta sama analyysi jatkuu OpenRouterista palatessa.
  const { result, aiBusy, aiError, ...list } = current;
  try { sessionStorage.setItem('psyko_list', JSON.stringify(list)); } catch { sessionStorage.removeItem('psyko_list'); }
  const { state, challenge } = await startPkce('openrouter');
  location.href = `${OPENROUTER}/auth?` + new URLSearchParams({
    callback_url: REDIRECT_URI, code_challenge: challenge, code_challenge_method: 'S256',
    state, key_label: 'Psyko', limit: '1', expiration: '90-days',
  });
}

async function runAi() {
  const target = current;
  if (!target || target.aiBusy) return;
  target.aiBusy = true; target.aiError = null;
  renderAiPanel();
  try {
    target.result = await analyzeWithAi(getAiKey(), analyzeLocally(target.name, target.tracks), target.tracks);
  } catch (err) {
    if (err.status === 401) localStorage.removeItem('psyko_openrouter_key');
    target.aiError = err.message;
  }
  target.aiBusy = false;
  if (current === target) { renderAiPanel(); renderAnalysis(); }
}

function renderAiPanel() {
  const { aiBusy, aiError, result } = current;
  let text, button = '';
  if (aiBusy) text = '🧠 Psyko kirjoittaa syvempää analyysiä. Tämä voi kestää minuutin.';
  else if (!getAiKey()) {
    text = `${aiError ? esc(aiError) + ' ' : ''}Tämä on pika-analyysi. Tekoälyllä saat yksilöllisen: biisien nimet lähetetään silloin OpenRouterille ja sen kielimallille.`;
    button = '<button class="btn btn-analyze btn-sm" data-ai="connect">✨ Yhdistä tekoäly</button>';
  } else {
    text = aiError ? `${esc(aiError)} Alla on pika-analyysi.` : '✨ Tekoälyn kirjoittama analyysi';
    button = `<button class="btn btn-outline btn-sm" data-ai="run">🔄 ${result.source === 'ai' ? 'Uusi tulkinta' : 'Yritä uudelleen'}</button>`;
  }
  $('aiPanel').innerHTML = `<div class="banner ${aiError ? 'banner-error' : 'banner-info'} ai-banner"><span>${text}</span>${button}</div>`;
}

function formatDuration(ms) {
  const min = Math.round(ms / 60000);
  return min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`;
}
const formatMs = (ms) => (ms ? `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}` : '');

function renderDetail() {
  const { name, description, image, url, owner, tracks, result } = current;
  $('detailHeader').innerHTML =
    (image ? `<img class="detail-cover" src="${esc(image)}" alt="">` : '<div class="detail-cover-placeholder">🎵</div>') +
    `<div class="detail-info"><h1>${esc(name)}</h1>
      ${description ? `<p class="desc">${esc(new DOMParser().parseFromString(description, 'text/html').body.textContent)}</p>` : ''}
      <div class="stats"><span>🎵 <strong>${tracks.length}</strong> biisiä</span>
      ${result.stats.totalMs ? `<span>⏱️ <strong>${formatDuration(result.stats.totalMs)}</strong></span>` : ''}
      ${owner ? `<span>👤 ${esc(owner)}</span>` : ''}</div>
      ${url ? `<a class="detail-spotify-link" href="${esc(url)}" target="_blank" rel="noopener">🟢 Avaa Spotifyssa</a>` : ''}</div>`;
  $('trackList').innerHTML = tracks.map((t, i) => {
    const inner = `<span class="track-num">${i + 1}</span>
      ${t.image ? `<img class="track-cover" src="${esc(t.image)}" alt="" loading="lazy">` : ''}
      <div class="track-info"><div class="track-name">${esc(t.name)}</div><div class="track-artist">${esc(t.artists.join(', '))}</div></div>
      <div class="track-album">${esc(t.album)}</div><span class="track-duration">${formatMs(t.ms)}</span>`;
    return t.id
      ? `<a class="track-row" href="https://open.spotify.com/track/${encodeURIComponent(t.id)}" target="_blank" rel="noopener">${inner}</a>`
      : `<div class="track-row" style="cursor:default">${inner}</div>`;
  }).join('');
  renderAiPanel();
  renderAnalysis();
}

const section = (title, body) => (body ? `<div class="analysis-section"><h3>${title}</h3>${body}</div>` : '');
const para = (text) => (text ? `<p>${esc(text)}</p>` : '');

function renderAnalysis() {
  const r = current.result, s = r.stats, b = r.bigFive, ir = r.insanityRating;
  const trait = (label, key) => `<div class="trait-row"><span class="trait-label">${label}</span>
    <div class="trait-bar-wrap"><div class="trait-bar" style="width:${b[key] * 100}%"></div></div>
    <span class="trait-num">${Math.round(b[key] * 100)}</span><span class="trait-desc">${esc(b.labels[key])}</span></div>`;
  const facts = [
    ['Eri artisteja', s.uniqueArtists || null],
    ['Eniten', s.artists[0] && s.artists[0][1] > 1 ? `${s.artists[0][0]} (${s.artists[0][1]})` : null],
    ['Yleisin genre', s.genres[0] && s.genres[0][0]],
    ['Vuodet', s.minYear && (s.minYear === s.maxYear ? s.minYear : `${s.minYear}–${s.maxYear}`)],
    ['Keskipituus', s.avgMs && formatMs(s.avgMs)],
    ['Yöllä lisätty', s.nightShare === null ? null : Math.round(s.nightShare * 100) + ' %'],
  ].filter(([, v]) => v);

  $('analysis').innerHTML = `
    <div class="analysis-card" style="text-align:center">
      <div style="font-size:3rem">${r.mood.emoji}</div>
      <div class="analysis-headline" style="margin-bottom:0">${esc(r.headline)}</div>
    </div>` +
    section('🧠 Hulluusmittari', `<div class="insanity-meter">
      <span class="insanity-emoji">${ir < 30 ? '😊' : ir < 50 ? '🤔' : ir < 70 ? '😬' : '💀'}</span>
      <div class="insanity-bar-wrap"><div class="insanity-bar-fill" style="width:${ir}%"></div></div>
      <span class="insanity-value">${ir}/100</span></div>
      <p class="hint">${ir < 30 ? 'Ihan tervejärkinen. Liiankin ehkä?' : ir < 50 ? 'Pientä omituisuutta havaittavissa.' : ir < 70 ? 'Terapiaa suositellaan lämpimästi.' : 'Soittolistasi on todistusaineisto. Soita äidillesi.'}</p>`) +
    section('🎭 Tunnetila', para(r.emotionalState)) +
    section('📝 Persoonallisuus', para(r.personality)) +
    section('🧬 Big Five', `<div class="big-five">${trait('Avoimuus', 'openness')}${trait('Tunnollisuus', 'conscientiousness')}${trait('Ekstraversio', 'extraversion')}${trait('Sovinnollisuus', 'agreeableness')}${trait('Neuroottisuus', 'neuroticism')}</div>`) +
    section('🔄 Pakkomielteet ja teemat', para(r.obsessiveThemes)) +
    section('🛋️ Freudilainen diagnoosi', `${para(r.freudianDiagnosis)}<p><strong>📌 ${esc(r.freudianStage)}</strong></p>`) +
    section('🎤 Biisit todistajina', r.songs.map((x) => `<div class="song-note"><strong>${esc(x.song)}</strong><br>${esc(x.reveals)}</div>`).join('')) +
    section('📊 Faktat', facts.length ? `<div class="vibe-grid">${facts.map(([k, v]) => `<div class="vibe-item"><div class="vibe-label">${k}</div><div class="vibe-value">${esc(v)}</div></div>`).join('')}</div>` : '') +
    section('🏷️ Kolme sanaa sinusta', `<div class="adjectives">${r.adjectives.map((a) => `<span class="adj-tag">${esc(a)}</span>`).join('')}</div>`) +
    section('⭐ Arvosana ja hoitosuositus', `<div class="stars" role="img" aria-label="${r.playlistRating}/10">${'★'.repeat(r.playlistRating)}${'☆'.repeat(10 - r.playlistRating)}</div>${para(r.recommendation)}`) +
    `<p class="hint" style="text-align:center">${r.source === 'ai' ? `Tekoälyn (${esc(r.model)}) tulkinta` : 'Laskettu biisien tiedoista tässä selaimessa'}. Viihdettä, ei diagnoosi.</p>`;
}

// ── Esimerkki ja liitetty lista ────────────────────────────

const SAMPLE = [
  ['Queen', 'Bohemian Rhapsody', 1975, 'rock'], ['ABBA', 'Dancing Queen', 1976, 'disco'],
  ['Bee Gees', "Stayin' Alive", 1977, 'disco'], ['Gloria Gaynor', 'I Will Survive', 1978, 'disco'],
  ['Joy Division', 'Love Will Tear Us Apart', 1980, 'post-punk'],
  ['Eppu Normaali', 'Murheellisten laulujen maa', 1982, 'suomirock'],
  ['Leonard Cohen', 'Hallelujah', 1984, 'folk'], ['Nirvana', 'Smells Like Teen Spirit', 1991, 'grunge'],
  ['Radiohead', 'Creep', 1992, 'alternative rock'], ['R.E.M.', 'Everybody Hurts', 1992, 'alternative rock'],
  ['Darude', 'Sandstorm', 1999, 'trance'], ['HIM', 'Join Me in Death', 1999, 'gothic rock'],
  ['Nightwish', 'Nemo', 2004, 'symphonic metal'], ['Lordi', 'Hard Rock Hallelujah', 2006, 'hard rock'],
  ['The Weeknd', 'Blinding Lights', 2019, 'pop'], ['Käärijä', 'Cha Cha Cha', 2023, 'pop'],
];

function openSample() {
  const tracks = parsePastedList(SAMPLE.map(([a, n]) => `${a} - ${n}`).join('\n'));
  tracks.forEach((t, i) => { t.year = SAMPLE[i][2]; t.genres = [SAMPLE[i][3]]; });
  openList({ name: 'Esimerkkipotilas', tracks });
}

// ── Paluu kirjautumisista ──────────────────────────────────

async function handleCallback() {
  const params = new URLSearchParams(location.search);
  if (!params.has('code') && !params.has('error')) return false;
  let pkce = null;
  try { pkce = JSON.parse(sessionStorage.getItem('psyko_pkce')); } catch { /* käsitellään alla */ }
  sessionStorage.removeItem('psyko_pkce');
  history.replaceState({}, '', REDIRECT_URI);

  if (!pkce || params.get('state') !== pkce.state) {
    showMessage('Kirjautuminen keskeytyi tai vanheni. Kokeile uudelleen.');
    return false;
  }
  const toAi = pkce.state.startsWith('openrouter.');
  let failure = params.has('error') ? 'Yhdistäminen peruttiin.' : null;
  if (!failure) {
    try {
      if (toAi) {
        const res = await fetch(`${OPENROUTER}/api/v1/auth/keys`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: params.get('code'), code_verifier: pkce.verifier, code_challenge_method: 'S256' }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.key) throw new Error(`Tekoälyn yhdistäminen epäonnistui (${res.status}). Kokeile uudelleen.`);
        localStorage.setItem('psyko_openrouter_key', data.key);
      } else {
        await requestToken({ grant_type: 'authorization_code', code: params.get('code'), redirect_uri: REDIRECT_URI, code_verifier: pkce.verifier });
      }
    } catch (err) {
      failure = err instanceof TypeError ? 'Palveluun ei saatu yhteyttä. Kokeile uudelleen.' : err.message;
    }
  }

  let restored = false;
  if (toAi) {
    try {
      const list = JSON.parse(sessionStorage.getItem('psyko_list'));
      if (list) {
        if (getTokens()) await loadPlaylists(); // takaisin-nappi vie taas omiin listoihin
        openList(list);
        restored = true;
      }
    } catch { /* avataan etusivu */ }
    sessionStorage.removeItem('psyko_list');
  }
  if (failure) showMessage(failure);
  return restored;
}

// ── Käynnistys ─────────────────────────────────────────────

$('loginBtn').onclick = spotifyLogin;
$('logoutBtn').onclick = () => { showMessage(''); logout(); };
$('sampleBtn').onclick = openSample;
$('pasteBtn').onclick = () => {
  const tracks = parsePastedList($('pasteInput').value);
  if (tracks.length) openList({ name: 'Liitetty lista', tracks });
  else showMessage('Liitä ensin vähintään yksi biisi.', 'info');
};
$('backBtn').onclick = () => { current = null; showMessage(''); showView(playlists.length ? 'playlists' : 'login'); };
$('playlistSearch').oninput = renderPlaylists;
$('playlistGrid').onclick = (e) => {
  const card = e.target.closest('[data-id]');
  if (card) openSpotifyPlaylist(card.dataset.id);
};
$('aiPanel').onclick = (e) => {
  const action = e.target.dataset.ai;
  if (action === 'connect') connectAi();
  if (action === 'run') runAi();
};

$('redirectUriDisplay').textContent = REDIRECT_URI;
$('settingsBtn').onclick = () => {
  $('openrouterKeyInput').value = getAiKey() || '';
  $('clientIdInput').value = getClientId();
  $('settings').returnValue = '';
  $('settings').showModal();
};
$('settings').onclose = () => {
  if ($('settings').returnValue !== 'save') return;
  const key = $('openrouterKeyInput').value.trim();
  if (key) localStorage.setItem('psyko_openrouter_key', key); else localStorage.removeItem('psyko_openrouter_key');
  const id = $('clientIdInput').value.trim() || DEFAULT_CLIENT_ID;
  if (id !== getClientId()) {
    // Vanhat tunnisteet kuuluvat toiselle sovellukselle.
    localStorage.setItem('spotify_client_id', id);
    logout();
  } else if (current) renderAiPanel();
};

const wantsSample = location.hash === '#esimerkki';
if (!(await handleCallback())) {
  if (wantsSample) openSample();
  else if (getTokens()) await loadPlaylists();
  else showView('login');
}
