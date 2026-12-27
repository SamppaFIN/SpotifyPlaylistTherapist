import { describe, it, expect, vi } from 'vitest';
// @ts-ignore selaimen JS-moduuli ilman tyyppejä
import { normalizeItem, parsePastedList, analyzeLocally } from '../../public/analysis.js';
// @ts-ignore
import { analyzeWithAi, extractJson, mergeAi, sampleTracks, buildPrompt } from '../../public/ai.js';

const list = (text: string) => parsePastedList(text);
const answer = (content: string, status = 200) => new Response(
  JSON.stringify(status === 200 ? { model: 'm', choices: [{ message: { content } }] } : { error: { message: content } }), { status });
const good = JSON.stringify({ headline: 'H', personality: 'P', insanityRating: '140', playlistRating: 7,
  songs: [{ number: 2, reveals: 'jotain' }, { number: 99, reveals: 'keksitty' }],
  bigFive: { openness: 0.8, conscientiousness: 0.2, extraversion: 0.5, agreeableness: 0.4, neuroticism: 0.9 } });

describe('Spotify-datan normalisointi', () => {
  const song = { type: 'track', id: '1', name: 'Biisi', duration_ms: 1000, artists: [{ id: 'a', name: 'A' }], album: { name: 'L', release_date: '1999-01-01', images: [] } };
  it('lukee sekä uuden item- että vanhan track-kentän', () => {
    expect(normalizeItem({ item: song }).year).toBe(1999);
    expect(normalizeItem({ track: song }).artists).toEqual(['A']);
  });
  it('ohittaa poistuneet biisit ja podcastit', () => {
    expect(normalizeItem({ item: null })).toBeNull();
    expect(normalizeItem({ item: { type: 'episode', name: 'x' } })).toBeNull();
  });
});

describe('Liitetty lista', () => {
  it('erottaa artistin, siivoaa numeroinnin ja säilyttää väliviivat nimissä', () => {
    const t = list('1. ABBA - Dancing Queen\n\n2) Jay-Z – 99 Problems\n99 Luftballons');
    expect(t.map((x: any) => [x.artists[0], x.name])).toEqual([['ABBA', 'Dancing Queen'], ['Jay-Z', '99 Problems'], [undefined, '99 Luftballons']]);
  });
});

describe('Paikallinen analyysi', () => {
  it('antaa eri listoille eri tuloksen ja samalle saman', () => {
    const sad = list('A - Everybody Hurts\nB - Lonely Tears\nC - Yksin itken');
    const party = list('A - Dance Party\nB - Happy Tonight\nC - Bileet');
    expect(analyzeLocally('x', sad, 2026)).toEqual(analyzeLocally('x', sad, 2026));
    expect(analyzeLocally('x', sad).stats.valence).toBeLessThan(analyzeLocally('x', party).stats.valence);
  });
  it('myöntää, kun tunnelmasta ei ole vihjeitä', () => {
    const r = analyzeLocally('x', list('A - Qwerty'));
    expect(r.stats.valence).toBeNull();
    expect(r.emotionalState).toContain('eivät paljasta');
  });
  it('tunnistaa suosikkiartistin', () => {
    expect(analyzeLocally('x', list('A - q\nA - w\nA - e\nB - r')).headline).toContain('A ei tiedä sinusta');
  });
});

describe('Tekoäly', () => {
  const tracks = list('A - Yksi\nB - Kaksi');
  const local = analyzeLocally('x', tracks);
  it('löytää JSONin tekstin ja koodiaidan seasta', () => {
    expect(extractJson('Tässä:\n```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });
  it('rajaa luvut ja hylkää biisit, joita listalla ei ole', () => {
    const r = mergeAi(local, JSON.parse(good), tracks);
    expect(r.insanityRating).toBe(100);
    expect(r.bigFive.openness).toBe(0.8);
    expect(r.songs).toEqual([{ song: 'B – Kaksi', reveals: 'jotain' }]);
  });
  it('poimii otoksen koko listalta', () => {
    const many = list(Array.from({ length: 300 }, (_, i) => `A - b${i}`).join('\n'));
    expect(sampleTracks(many)).toHaveLength(60);
    expect(buildPrompt(analyzeLocally('x', many), many)).toContain('b295');
  });
  it('vaihtaa mallia, kun ensimmäinen on ruuhkainen tai vastaa katkenneesti', async () => {
    for (const bad of [() => answer('ruuhka', 429), () => answer('{"headline": "kes')]) {
      const f = vi.fn().mockImplementationOnce(async () => bad()).mockImplementationOnce(async () => answer(good));
      expect((await analyzeWithAi('k', local, tracks, f)).headline).toBe('H');
    }
  });
  it('ei yritä uudelleen hylätyllä avaimella', async () => {
    const f = vi.fn(async () => answer('no', 401));
    await expect(analyzeWithAi('k', local, tracks, f)).rejects.toMatchObject({ status: 401 });
    expect(f).toHaveBeenCalledTimes(1);
  });
});
