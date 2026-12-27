# 🎧 SpotifyPlaylistTherapist

> Hae Spotify-soittolista ja tee sen biiseistä psykoanalyysi — tunnetilat, persoonallisuuspiirteet, toistuvat teemat.

**Käytössä:** https://samppafin.github.io/SpotifyPlaylistTherapist/

## Mitä se tekee

1. Kirjaudu Spotifyhin, kokeile esimerkkilistaa tai liitä biisit tekstinä.
2. **Pika-analyysi** tulee heti ja ilman avaimia. Se lasketaan selaimessa biisien nimistä, artisteista, julkaisuvuosista, lisäysajoista ja genreistä (jos Spotify antaa ne).
3. **Tekoälyanalyysi** on valinnainen. "Yhdistä tekoäly" kirjaa sinut OpenRouteriin, ja analyysin kirjoittaa ilmainen kielimalli. Silloin biisien nimet lähetetään OpenRouterille.

Analyysi on viihdettä, ei psykologinen arvio.

## Rakenne

| Tiedosto | Sisältö |
|---|---|
| `public/index.html` | Sivu ja tyylit |
| `public/app.js` | Käyttöliittymä, Spotify- ja OpenRouter-kirjautuminen (PKCE) |
| `public/analysis.js` | Pika-analyysi |
| `public/ai.js` | Tekoälyn kehote, kutsu ja vastauksen tarkistus |
| `src/` | Aiempi TypeScript-kokeilu, jota sivu ei käytä |

Build-vaihetta ei ole. `public/` julkaistaan GitHub Pagesiin, kun `main` päivittyy. Kun muutat JS-tiedostoja, kasvata `?v=`-numeroa, ettei selain käytä vanhaa versiota.

## Kehitys

```bash
npm install
npm run demo       # http://127.0.0.1:5555/
npm test           # yksikkötestit
npx playwright install chromium && npm run test:e2e   # selaintestit, Spotify ja OpenRouter jäljiteltyinä
```

## Spotify-asetukset

- [Dashboardissa](https://developer.spotify.com/dashboard) Redirect URI:n pitää olla täsmälleen `https://samppafin.github.io/SpotifyPlaylistTherapist/`. Paikalliseen kehitykseen lisää myös `http://127.0.0.1:5555/`.
- Spotifyn omien listojen biisejä ei välttämättä saa rajapinnasta. Kopioi ne omalle listalle.
- Älä koskaan tallenna API-avaimia tähän repoon. Kaikki `public/`-kansiossa on julkista.

---

*"Tell me what you listen to, and I'll tell you who you are."* — 🎧 Psyko
