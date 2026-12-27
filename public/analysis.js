// Psykon paikallinen analyysimoottori. Ei verkkokutsuja, ei DOMia.
// Kaikki luvut lasketaan soittolistan omista tiedoista: nimet, artistit,
// julkaisuvuodet, kestot, lisäysajat ja (jos saatavilla) artistien genret.

export const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const share = (part, total) => (total ? part / total : 0);
const pct = (v) => Math.round(v * 100) + ' %';

// ── Datan normalisointi ────────────────────────────────────

/** Spotifyn soittolistarivi (uusi `item` tai vanha `track`) → oma biisimuoto. */
export function normalizeItem(row) {
  const t = row && (row.item || row.track);
  if (!t || typeof t !== 'object' || !t.name || (t.type && t.type !== 'track')) return null;
  const year = parseInt((t.album && t.album.release_date) || '', 10);
  const images = (t.album && t.album.images) || [];
  return {
    id: t.id || null,
    name: t.name,
    artists: (t.artists || []).map((a) => a.name).filter(Boolean),
    artistIds: (t.artists || []).map((a) => a.id).filter(Boolean),
    album: (t.album && t.album.name) || '',
    year: year > 1000 ? year : null,
    ms: t.duration_ms || 0,
    explicit: !!t.explicit,
    addedAt: row.added_at || null,
    image: images.length ? images[images.length - 1].url : null,
    genres: [],
  };
}

/** Liitetty tekstilista ("Artisti - Biisi" riveittäin) → biisit. */
export function parsePastedList(text) {
  return String(text).split(/\r?\n/)
    .map((line) => line.trim().replace(/^\d+\s*[.):]\s+/, ''))
    .filter(Boolean)
    .slice(0, 1000)
    .map((line) => {
      const m = line.match(/^(.+?)\s+[-–—]\s+(.+)$/);
      return {
        id: null, name: m ? m[2] : line, artists: m ? [m[1]] : [], artistIds: [],
        album: '', year: null, ms: 0, explicit: false, addedAt: null, image: null, genres: [],
      };
    });
}

// ── Sanasto ja genret ──────────────────────────────────────
// Englanti: kokonaiset sanat. Suomi: sanavartalot (taivutus), haetaan sanan alusta.
// v = vaikutus positiivisuuteen, e = vaikutus energiaan.

const THEMES = [
  { id: 'rakkaus', label: 'rakkaus', emoji: '❤️', v: 0.15, e: 0,
    en: 'love lover loving heart kiss baby darling honey romance', fi: 'rakas rakka sydä suudel kulta armas' },
  { id: 'suru', label: 'suru ja ero', emoji: '💔', v: -0.45, e: -0.2,
    en: 'sad cry crying tears hurt hurts lonely alone broken goodbye sorry pain blue blues creep lost miss apart', fi: 'suru murhe itke kyynel yksin ikävä kaipa hyvästi särky erota' },
  { id: 'juhla', label: 'juhlinta', emoji: '🎉', v: 0.4, e: 0.45,
    en: 'party dance dancing disco club fun happy celebrate tonight jump shake', fi: 'juhla bile tanssi ilo hauska onnelli' },
  { id: 'kuolema', label: 'kuolema', emoji: '💀', v: -0.4, e: 0.05,
    en: 'death die dying dead kill killing grave ghost funeral blood', fi: 'kuole kuolla hauta kalma veri aave' },
  { id: 'raivo', label: 'raivo', emoji: '🔥', v: -0.2, e: 0.45,
    en: 'hate rage angry war fight fire burn burning riot hell enemy break', fi: 'viha raivo sota helvet perkele saatana' },
  { id: 'pyhä', label: 'pyhyys ja pelastus', emoji: '🙏', v: 0.1, e: 0,
    en: 'god heaven hallelujah angel angels pray prayer soul saint jesus survive', fi: 'jumala taiva enkeli rukou sielu pyhä' },
  { id: 'yö', label: 'yö ja pimeys', emoji: '🌙', v: -0.1, e: -0.05,
    en: 'night midnight dark darkness moon dream dreams sleep shadow shadows black', fi: 'yö öinen öitä pime kuuta unelm uneen unta varjo musta' },
  { id: 'vapaus', label: 'pakomatka', emoji: '🛣️', v: 0.15, e: 0.2,
    en: 'free freedom run running road highway fly flying away escape ride drive wild', fi: 'vapa juokse lennä karku pako matka' },
  { id: 'koti', label: 'koti ja kaipuu juurille', emoji: '🏡', v: 0.05, e: -0.15,
    en: 'home mother mama father brother sister family child', fi: 'koti kotiin äiti isä lapsi lapsuu' },
  { id: 'valo', label: 'valo ja kesä', emoji: '☀️', v: 0.35, e: 0.1,
    en: 'sun sunshine summer light lights shine morning beautiful paradise', fi: 'aurin kesä valo aamu kaunis' },
].map((t) => ({ ...t, en: new Set(t.en.split(' ')), fi: t.fi.split(' ') }));

// Ensimmäinen osuma voittaa, joten tarkemmat ennen yleisiä.
const GENRES = [
  [/black metal|death metal|doom|grindcore/, 0.15, 0.85],
  [/metal|hardcore|metalcore/, 0.35, 0.88],
  [/punk/, 0.5, 0.85],
  [/ambient|sleep|meditation|drone/, 0.5, 0.12],
  [/lo-?fi|chill/, 0.55, 0.3],
  [/post-punk|gothic|darkwave|slowcore|shoegaze|sad|emo/, 0.25, 0.5],
  [/grunge/, 0.3, 0.7],
  [/disco|funk|eurodance/, 0.85, 0.8],
  [/techno|trance|drum and bass|dubstep|hardstyle/, 0.5, 0.9],
  [/house|edm|dance|electro/, 0.7, 0.8],
  [/reggae|ska|dancehall|latin|salsa|reggaeton|afrobeat/, 0.8, 0.65],
  [/hip ?hop|rap|trap|drill/, 0.5, 0.68],
  [/classical|orchestra|piano|baroque/, 0.45, 0.22],
  [/jazz|bossa/, 0.6, 0.38],
  [/blues/, 0.38, 0.45],
  [/iskelmä|schlager|tango/, 0.5, 0.42],
  [/folk|singer-songwriter|acoustic/, 0.45, 0.3],
  [/country/, 0.58, 0.5],
  [/soul|r&b/, 0.58, 0.48],
  [/indie|alternative/, 0.45, 0.55],
  [/rock/, 0.55, 0.7],
  [/pop/, 0.65, 0.62],
];

const words = (s) => String(s).toLowerCase().match(/[\p{L}']+/gu) || [];

function matchThemes(title) {
  const ws = words(title);
  return THEMES.filter((t) => ws.some((w) => t.en.has(w) || t.fi.some((f) => w.startsWith(f))));
}

// ── Laskenta ───────────────────────────────────────────────

export function computeStats(tracks) {
  const n = tracks.length;
  const artistCount = new Map();
  const genreCount = new Map();
  const songCount = new Map();
  const themeHits = new Map();
  let v = 0, e = 0, moodWeight = 0, signalTracks = 0;

  for (const t of tracks) {
    const main = t.artists[0];
    if (main) artistCount.set(main, (artistCount.get(main) || 0) + 1);
    const key = `${main || ''}|${t.name}`.toLowerCase();
    songCount.set(key, (songCount.get(key) || 0) + 1);
    for (const g of new Set(t.genres)) genreCount.set(g, (genreCount.get(g) || 0) + 1);

    const themes = matchThemes(t.name);
    for (const th of themes) {
      if (!themeHits.has(th.id)) themeHits.set(th.id, { theme: th, songs: [] });
      themeHits.get(th.id).songs.push(t);
    }

    const genreMoods = t.genres.map((g) => GENRES.find(([re]) => re.test(g.toLowerCase()))).filter(Boolean);
    if (!themes.length && !genreMoods.length) continue;
    signalTracks++;
    // Genre on vahvempi vihje kuin nimen sana.
    const weight = genreMoods.length ? 2 : 1;
    let tv = 0.5, te = 0.5;
    if (genreMoods.length) {
      tv = genreMoods.reduce((s, g) => s + g[1], 0) / genreMoods.length;
      te = genreMoods.reduce((s, g) => s + g[2], 0) / genreMoods.length;
    }
    for (const th of themes) { tv += th.v; te += th.e; }
    v += clamp(tv, 0, 1) * weight;
    e += clamp(te, 0, 1) * weight;
    moodWeight += weight;
  }

  const desc = (map) => [...map.entries()].sort((a, b) => b[1] - a[1]);
  const years = tracks.map((t) => t.year).filter(Boolean).sort((a, b) => a - b);
  const timed = tracks.filter((t) => t.ms > 0);
  const added = tracks.map((t) => new Date(t.addedAt || NaN)).filter((d) => d.getFullYear() > 2005);
  const artists = desc(artistCount);

  return {
    count: n,
    totalMs: timed.reduce((s, t) => s + t.ms, 0),
    avgMs: timed.length ? timed.reduce((s, t) => s + t.ms, 0) / timed.length : null,
    artists,
    uniqueArtists: artists.length,
    diversity: share(artists.length, n),
    topShare: artists.length ? artists[0][1] / n : 0,
    genres: desc(genreCount),
    medianYear: years.length ? years[Math.floor(years.length / 2)] : null,
    minYear: years.length ? years[0] : null,
    maxYear: years.length ? years[years.length - 1] : null,
    explicitShare: share(tracks.filter((t) => t.explicit).length, n),
    nightShare: added.length ? share(added.filter((d) => d.getHours() < 5).length, added.length) : null,
    duplicates: [...songCount.values()].reduce((s, c) => s + c - 1, 0),
    themes: [...themeHits.values()].sort((a, b) => b.songs.length - a.songs.length),
    // null = nimistä ja genreistä ei löytynyt yhtään tunnelmavihjettä
    valence: moodWeight ? v / moodWeight : null,
    energy: moodWeight ? e / moodWeight : null,
    signalShare: share(signalTracks, n),
  };
}

function moodOf(s) {
  if (s.valence === null) return { name: 'arvoituksellinen', emoji: '🕵️' };
  const { valence: v, energy: e } = s;
  if (v >= 0.55 && e >= 0.55) return { name: 'iloinen', emoji: '😄' };
  if (v < 0.45 && e >= 0.55) return { name: 'kiihtynyt', emoji: '😤' };
  if (v < 0.45 && e < 0.45) return { name: 'surumielinen', emoji: '😢' };
  if (v >= 0.55 && e < 0.45) return { name: 'rentoutunut', emoji: '😌' };
  return { name: 'ristiriitainen', emoji: '😐' };
}

const level = (v, low, mid, high) => (v < 0.35 ? low : v > 0.65 ? high : mid);

function bigFiveOf(s, nowYear) {
  const v = s.valence ?? 0.5, e = s.energy ?? 0.5;
  const span = s.minYear ? clamp((s.maxYear - s.minYear) / 50, 0, 1) : 0.4;
  const age = s.medianYear ? clamp((nowYear - s.medianYear) / 40, 0, 1) : 0.4;
  const genreSpread = s.genres.length ? clamp(s.genres.length / 25, 0, 1) : s.diversity;
  const night = s.nightShare ?? 0;
  const theme = (id) => {
    const hit = s.themes.find((t) => t.theme.id === id);
    return hit ? clamp((hit.songs.length / s.count) * 4, 0, 1) : 0;
  };
  const values = {
    openness: 0.1 + s.diversity * 0.4 + span * 0.25 + genreSpread * 0.25,
    conscientiousness: 0.7 - night * 0.4 - clamp(s.duplicates / 5, 0, 1) * 0.3 - s.explicitShare * 0.2 + age * 0.1,
    extraversion: 0.05 + e * 0.5 + v * 0.3 + theme('juhla') * 0.15,
    agreeableness: 0.15 + v * 0.55 + theme('rakkaus') * 0.2 - s.explicitShare * 0.25 - theme('raivo') * 0.1,
    neuroticism: 0.1 + (1 - v) * 0.5 + night * 0.25 + theme('suru') * 0.15 + s.topShare * 0.2,
  };
  for (const k of Object.keys(values)) values[k] = clamp(values[k], 0.03, 0.97);
  return {
    ...values,
    labels: {
      openness: level(values.openness, 'uskollinen vanhalle 🏠', 'varovaisen utelias 🚪', 'kaikkiruokainen 🌌'),
      conscientiousness: level(values.conscientiousness, 'kaaoksen ystävä 🎲', 'riittävän siisti 📋', 'listojen kuningas 📐'),
      extraversion: level(values.extraversion, 'kuulokkeet päässä 🦉', 'tilanteen mukaan 🦊', 'kaiutin parvekkeella 🦚'),
      agreeableness: level(values.agreeableness, 'kapinallinen 🤘', 'diplomaatti 🤝', 'kaikkien kaveri 🥰'),
      neuroticism: level(values.neuroticism, 'viilipytty 🧊', 'tunteva 🌊', 'draaman keskipiste 💥'),
    },
  };
}

const THEME_READINGS = {
  rakkaus: 'Etsit rakkautta kertosäkeistä, koska ne sentään palaavat aina takaisin.',
  suru: 'Tämä ei ole soittolista vaan vertaistukiryhmä.',
  juhla: 'Biisi lupaa bileet. Psyko epäilee, että kuuntelit tätä imuroidessa.',
  kuolema: 'Terve suhtautuminen kuolevaisuuteen, tai sitten vain hyvä riffi.',
  raivo: 'Aggressio on kanavoitu kuulokkeisiin. Naapurit kiittävät.',
  'pyhä': 'Haet lunastusta. Kolme minuuttia riittää yleensä seuraavaan maanantaihin.',
  'yö': 'Parhaat ajatuksesi tulevat näköjään klo 02. Samoin huonoimmat.',
  vapaus: 'Haaveilet lähdöstä, mutta soittolista on ladattu offline-tilaan bussimatkaa varten.',
  koti: 'Kaikki tiet vievät lapsuudenkotiin. Freud nyökyttelee.',
  valo: 'Yrität hoitaa kaamosta musiikilla. Hoitosuositus: jatka.',
};

function songReadings(s) {
  const used = new Set();
  const out = [];
  for (const { theme, songs } of s.themes) {
    const song = songs.find((t) => !used.has(t));
    if (!song) continue;
    used.add(song);
    out.push({ song: songLabel(song), reveals: THEME_READINGS[theme.id] });
    if (out.length === 3) break;
  }
  return out;
}

export const songLabel = (t) => (t.artists.length ? `${t.artists.join(', ')} – ${t.name}` : t.name);

/** Koko paikallinen analyysi. Sama syöte antaa aina saman tuloksen. */
export function analyzeLocally(name, tracks, nowYear = new Date().getFullYear()) {
  if (!tracks.length) throw new Error('Soittolistassa ei ole analysoitavia biisejä.');
  const s = computeStats(tracks);
  const mood = moodOf(s);
  const bigFive = bigFiveOf(s, nowYear);
  const [topArtist, topCount] = s.artists[0] || [null, 0];
  const obsessed = topCount >= 3 && s.topShare >= 0.15;
  const top = s.themes[0];
  const age = s.medianYear ? nowYear - s.medianYear : null;

  const insanity = Math.round(clamp(
    12 + bigFive.neuroticism * 35 + s.topShare * 25 + (s.nightShare ?? 0) * 30 +
    clamp(s.duplicates * 3, 0, 12) + (s.valence === null ? 5 : Math.abs(s.energy - s.valence) * 35), 3, 97));
  const rating = Math.round(clamp(4 + s.diversity * 3 + clamp(s.count / 40, 0, 1) * 2 +
    (s.genres.length >= 5 ? 1 : 0) - clamp(s.duplicates / 3, 0, 1), 1, 10));

  const headline = obsessed
    ? `${topArtist} ei tiedä sinusta, mutta sinä tiedät ${topCount} biisiä`
    : top ? `Potilaan oireena ${top.theme.label} ${top.theme.emoji}`
      : `Diagnoosi: ${mood.name} ${mood.emoji}`;

  const emotionalState = s.valence === null
    ? 'Biisien nimet eivät paljasta tunteista mitään. Psyko tulkitsee tämän torjunnaksi.'
    : `Yleissävy on ${mood.name}. Tunnelmavihjeitä löytyi ${pct(s.signalShare)}:ssa biiseistä: ` +
      `positiivisuus on noin ${pct(s.valence)} ja energia noin ${pct(s.energy)}. ` +
      (s.energy - s.valence > 0.15 ? 'Energiaa on enemmän kuin iloa, eli tanssit tunteitasi karkuun.'
        : s.valence - s.energy > 0.15 ? 'Iloa on enemmän kuin virtaa. Olet onnellinen, kunhan ei tarvitse nousta sohvalta.'
          : 'Ilo ja virta kulkevat käsi kädessä, mikä on melkein epäilyttävän tervettä.');

  const personality = [
    s.uniqueArtists ? `${s.count} biisiin mahtuu ${s.uniqueArtists} eri artistia. ` + (s.diversity > 0.75
      ? 'Et sitoudu kehenkään, vaan pidät kaikki vaihtoehdot auki.'
      : s.diversity > 0.4 ? 'Sinulla on vakiokasvot, mutta päästät uusiakin sisään.'
        : 'Kun löydät jotain hyvää, et päästä irti.') : '',
    age === null ? '' : age > 20 ? `Mediaanibiisi on vuodelta ${s.medianYear}. Aikasi pysähtyi johonkin, ja siellä oli ilmeisesti mukavaa.`
      : age > 7 ? `Mediaanibiisi on vuodelta ${s.medianYear}, eli elät lähimenneisyydessä.`
        : `Mediaanibiisi on vuodelta ${s.medianYear}. Pysyt ajan hermolla, ehkä hermostumiseen asti.`,
    s.nightShare > 0.15 ? `${pct(s.nightShare)} biiseistä on lisätty keskellä yötä. Uni on tärkeää.` : '',
  ].filter(Boolean).join(' ');

  const obsessiveThemes = s.themes.length
    ? 'Biisien nimissä toistuvat: ' + s.themes.slice(0, 4)
      .map((t) => `${t.theme.label} ${t.theme.emoji} (${t.songs.length})`).join(', ') + '.' +
      (s.duplicates ? ` Lisäksi listalla on ${s.duplicates} tuplaa, eli toistat asioita. Toistat asioita.` : '')
    : obsessed ? `Ainoa selvä pakkomielle on ${topArtist}.` : 'Selviä pakkomielteitä ei löytynyt. Se on itsessään epäilyttävää.';

  const [freudianStage, freudianDiagnosis] = obsessed
    ? ['Fiksaatio: kiintymyskohde', `${topArtist} vie ${pct(s.topShare)} listasta. Freud kutsuisi tätä transferenssiksi, levy-yhtiö asiakasuskollisuudeksi.`]
    : age !== null && age > 20
      ? ['Regressio: kaipuu menneeseen', 'Palaat musiikissa aikaan, jolloin joku muu maksoi sähkölaskun.']
      : top && ['suru', 'kuolema'].includes(top.theme.id)
        ? ['Thanatos: kuolemanvietti', 'Käsittelet vaikeita asioita kuuntelemalla, kun joku muu laulaa niistä.']
        : top && top.theme.id === 'rakkaus'
          ? ['Eros: elämänvietti', 'Libido on ohjattu turvallisesti soittolistaan.']
          : s.diversity > 0.75
            ? ['Välttelevä kiintymystyyli', 'Vaihdat artistia ennen kuin kukaan ehtii tulla liian lähelle.']
            : ['Latenssivaihe', 'Alitajunta on hiljaa. Se suunnittelee jotain.'];

  const adjectives = [
    mood.name,
    bigFive.openness > 0.6 ? 'utelias' : 'uskollinen',
    age !== null && age > 15 ? 'nostalginen' : bigFive.extraversion > 0.6 ? 'äänekäs' : 'mietteliäs',
  ];

  const recommendation = obsessed
    ? `Psyko määrää yhden viikon ilman artistia ${topArtist}. Vieroitusoireet ovat normaaleja.`
    : s.valence !== null && s.valence < 0.42 ? 'Psyko määrää yhden kesäbiisin päivässä, ruoan kanssa.'
      : s.diversity > 0.75 ? 'Valitse yksi artisti ja kuuntele kokonainen albumi alusta loppuun. Pystyt siihen.'
        : 'Lisää listalle yksi biisi, jota häpeät. Paraneminen alkaa siitä.';

  return {
    source: 'local', name, mood, stats: s, bigFive,
    headline, emotionalState, personality, obsessiveThemes, freudianDiagnosis, freudianStage,
    adjectives, recommendation, insanityRating: insanity, playlistRating: rating,
    songs: songReadings(s),
  };
}
