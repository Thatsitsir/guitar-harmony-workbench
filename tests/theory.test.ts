import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyzeChord, analyzeProgression, localChanges, rankKeyCandidates, roman, sharedTones } from '../src/harmony.ts';
import { setLanguage } from '../src/i18n.ts';
import { progressionPrompt, summarizeProgression } from '../src/progression-detail.ts';
import { catalog, chordAtDegree, chroma, frettedNotes, identify, makeChord, modes, parseChord, pitchMask, scaleNotes, standardTuning } from '../src/theory.ts';
import { fingering, representativeFingering, searchVoicings } from '../src/voicings.ts';
import { movableNumber, rhythmNotation, rhythmOf, rhythmTiming } from '../src/practice.ts';

const C = { tonic: 'C', mode: 'major' };
const named = (symbol: string) => {
  const chord = parseChord(symbol);
  assert.ok(chord, symbol);
  return chord;
};

test('candidate order follows fit instead of letting a manual override imply a higher likelihood', () => {
  const chords = ['C', 'F', 'G7', 'C'].map(named);
  const override = { tonic: 'F#', mode: 'minor' };
  const results = analyzeProgression(chords, override);
  const ranked = rankKeyCandidates(results);
  assert.equal(ranked[0]?.result.key.tonic, 'C');
  assert.equal(results[0]?.key.tonic, override.tonic);
  assert.ok(ranked.slice(1).every(({ result }, index) => result.score <= ranked[index].result.score));
});

test('scale degrees accept enharmonic roots and cadences follow the final tonic quality', () => {
  assert.equal(roman(named('Dbm'), { tonic: 'A', mode: 'major' }), 'iii');
  assert.equal(roman(named('Db'), C), '♭II');
  assert.notEqual(analyzeChord(named('Cmaj7#11'), C, named('Fm7b5')).kind, 'applied');
  assert.equal(analyzeChord(named('G7'), C, named('Cmaj7')).directed, true);
  const major = analyzeProgression(['Dm7b5', 'G7', 'Cmaj7'].map(named), C)[0];
  assert.ok(major.patterns.some((pattern) => pattern.includes('iiø7–V–I')));
  const minor = analyzeProgression(['Dm7b5', 'G7', 'Cm'].map(named), { tonic: 'C', mode: 'minor' })[0];
  assert.ok(minor.patterns.some((pattern) => pattern.includes('iiø7–V–i')));
});

test('complete recognition preserves ambiguous names, octaves and inversions', () => {
  const candidates = identify([48, 52, 55, 57, 64], C);
  assert.ok(candidates.some(({ chord, match }) => chord.symbol === 'C6' && match === '完整'));
  assert.ok(candidates.some(({ chord, match }) => chord.symbol === 'Am7/C' && match === '完整'));
  assert.equal(identify([42, 50, 57, 62], null)[0]?.chord.symbol, 'D/F♯');
  assert.equal(identify([40, 52, 64], null).length, 0);
  assert.ok(identify([41, 48, 52, 55], C).some(({ chord, match }) => chord.symbol === 'C/F' && match === '额外低音'));
});

test('custom tuning detects the lowest actual pitch across string order', () => {
  const notes = frettedNotes([0, 0, 0, null, null, null], [57, 50, 54, 55, 59, 64]);
  assert.equal(identify(notes, null)[0]?.chord.symbol, 'D');
  assert.equal(named('C6/9').bass, null);
  assert.equal(named('D/E').bass, 4);
  assert.equal(named('C13').tones.filter(({ optional }) => optional).map(({ degree }) => degree).join(','), '5,9,11');
  assert.ok(named('C7(b9,#9)').tones.some(({ degree }) => degree === '♭9'));
  assert.ok(named('C7(b9,#9)').tones.some(({ degree }) => degree === '♯9'));
});

test('diatonic chords stack correctly in all supported modes', () => {
  assert.equal(chordAtDegree(C, 7, 4).symbol, 'Bm7♭5');
  assert.equal(chordAtDegree(C, 4, 3).symbol, 'F');
  assert.deepEqual(scaleNotes({ tonic: 'F#', mode: 'major' }), ['F#', 'G#', 'A#', 'B', 'C#', 'D#', 'E#']);
  for (const mode of modes) for (const tonic of ['C', 'F#', 'Ab']) {
    const key = { tonic, mode: mode.id };
    for (let degree = 1; degree <= 7; degree++) {
      const chord = chordAtDegree(key, degree, 4);
      assert.equal(chord.tones.length, 4, key.mode + ' degree ' + degree);
      assert.equal(named(chord.symbol).mask, chord.mask, chord.symbol);
      assert.equal(analyzeChord(chord, key).outside.length, 0);
    }
  }
});

test('every displayed chord type round-trips through the chord-name input', () => {
  for (const formula of catalog) for (const root of ['C', 'C#', 'Db']) {
    const chord = makeChord(root, formula);
    assert.equal(named(chord.symbol).mask, chord.mask, chord.symbol);
  }
});

test('harmonic analysis explains applied chords, borrowing and tritone substitutions', () => {
  assert.equal(analyzeChord(named('D7'), C, named('G7')).degree, 'V7/V');
  assert.equal(analyzeChord(named('Fm'), C).kind, 'mixture');
  const substitution = analyzeChord(named('Db7'), C, named('Cmaj7'));
  assert.equal(substitution.kind, 'tritone');
  assert.equal(substitution.degree, 'subV7');
  assert.equal(analyzeChord(named('G7'), { tonic: 'C', mode: 'minor' }, named('Cm')).kind, 'minor-dominant');
  assert.equal(roman(named('F/Bb'), C), 'IV/B♭');
  assert.deepEqual(sharedTones(named('Dm7'), named('G7')), ['D', 'F']);
  assert.equal(analyzeProgression(['Dm7', 'Db7', 'Cmaj7'].map(named), C)[0].patterns.length, 1);
  assert.ok(analyzeProgression(['C', 'Am'].map(named), null).length > 1);
  assert.equal(localChanges(['C', 'A7', 'Dm'].map(named), C).length, 0);
  assert.equal(localChanges(['C', 'A7', 'D', 'G', 'D'].map(named), C).length, 1);
});

test('progression summary and AI handoff use the same key evidence and outside notes', () => {
  const chords = ['Dm7', 'Db7', 'Cmaj7'].map(named);
  const [selected, ...alternatives] = analyzeProgression(chords, C);
  const summary = summarizeProgression(chords, selected, alternatives, true);
  assert.equal(summary.key, 'C 大调');
  assert.equal(summary.direction, 'ii7 → subV7 → Imaj7');
  assert.equal(summary.departures[0]?.role, '三全音替代');
  assert.ok(summary.departures[0]?.notes.includes('D♭'));
  assert.ok(summary.evidence.some((line) => line.includes('末尾停在 Cmaj7')));
  const prompt = progressionPrompt(chords, selected, alternatives, true);
  assert.match(prompt, /D♭7 \[D♭、F、A♭、C♭\]/u);
  assert.match(prompt, /我指定的调性：C 大调/u);
});

test('switching languages translates the analysis and AI prompt while preserving ranked keys', () => {
  const chords = ['Dm7', 'Db7', 'Cmaj7'].map(named);
  const signature = (results: ReturnType<typeof analyzeProgression>) => results.map(({ key, score, readings }) => ({
    key, score, degrees: readings.map(({ degree }) => degree),
  }));
  const chinese = analyzeProgression(chords, C);
  setLanguage('en');
  try {
    const english = analyzeProgression(chords, C);
    assert.deepEqual(signature(english), signature(chinese));
    const summary = summarizeProgression(chords, english[0], english, true);
    assert.equal(summary.key, 'C Major');
    assert.equal(summary.departures[0]?.role, 'Tritone substitution');
    const prompt = progressionPrompt(chords, english[0], english, true);
    assert.match(prompt, /Key I specified: C Major/u);
    assert.doesNotMatch(prompt, /\p{Script=Han}/u);
  } finally {
    setLanguage('zh-CN');
  }
});

test('optimized search equals brute force across a small fret range', () => {
  const chord = named('D/F#');
  const options = { tuning: standardTuning, from: 0, to: 4, rootString: 2, bassDegree: 6 };
  const expected = new Set<string>();
  const choices = [null, 0, 1, 2, 3, 4];
  for (let n = 0; n < choices.length ** 6; n++) {
    const frets = Array.from({ length: 6 }, (_, index) => choices[Math.floor(n / choices.length ** index) % choices.length]);
    const rootFret = frets[options.rootString];
    if (rootFret === null || chroma(options.tuning[options.rootString] + rootFret) !== chord.rootPc) continue;
    const notes = frettedNotes(frets, options.tuning);
    const mask = pitchMask(notes);
    if (chroma(Math.min(...notes)) !== chord.bass || (mask & chord.required) !== chord.required || mask & ~chord.mask) continue;
    const hand = fingering(frets);
    if (hand.fingers <= 4 && hand.span <= 4) expected.add(frets.join(','));
  }
  const actual = searchVoicings(chord, options);
  assert.ok(actual.length > 0);
  assert.deepEqual(new Set(actual.map((voicing) => voicing.frets.join(','))), expected);
  assert.equal(new Set(actual.map((voicing) => voicing.frets.join(','))).size, actual.length);
});

test('barre can cross higher frets, while open strings split the modeled barre', () => {
  assert.deepEqual(fingering([1, 3, 3, 2, 1, 1]), { fingers: 4, barre: 1, span: 2, position: 1 });
  assert.deepEqual(fingering([null, null, 2, 0, 2, null]), { fingers: 2, barre: null, span: 0, position: 2 });
});

test('fixed fret positions combine with root strings and bass filters', () => {
  const chord = named('C');
  const options = { tuning: standardTuning, from: 0, to: 24, rootString: 1, bassDegree: 0 };
  const third = searchVoicings(chord, { ...options, position: 3 });
  assert.ok(third.length);
  assert.ok(third.every(({ position, frets, bass }) => position === 3 && frets[1] === 3 && chroma(bass) === 0));
  const open = searchVoicings(chord, { ...options, position: 0 });
  assert.ok(open.length);
  assert.ok(open.every(({ frets }) => frets.includes(0) && frets.every((fret) => fret === null || fret <= 4)));
});

test('representative diagrams prefer known standard grips and preserve slash bass', () => {
  assert.deepEqual(representativeFingering(named('C'), standardTuning), [null, 3, 2, 0, 1, 0]);
  assert.deepEqual(representativeFingering(named('Am'), standardTuning), [null, 0, 2, 2, 1, 0]);
  const chord = named('D/F#');
  const frets = representativeFingering(chord, standardTuning);
  assert.ok(frets);
  assert.equal(chroma(Math.min(...frettedNotes(frets, standardTuning))), chord.bass);
});

test('voicings put common guitar grips first and then prefer more sounding strings', () => {
  const options = { from: 0, to: 24, rootString: null, bassDegree: 0, tuning: standardTuning };
  assert.deepEqual(searchVoicings(named('C'), options)[0]?.frets, [null, 3, 2, 0, 1, 0]);
  assert.deepEqual(searchVoicings(named('Cadd9'), options)[0]?.frets, [null, 3, 2, 0, 3, 3]);
  const extension = searchVoicings(named('Cmaj7#11'), options);
  assert.ok(extension.length > 1);
  assert.deepEqual(extension.map(({ notes }) => notes.length), extension.map(({ notes }) => notes.length).sort((a, b) => b - a));
});

test('movable numbers follow the chosen tonic and spell modal alterations', () => {
  assert.equal(movableNumber(62, 'D', { tonic: 'D', mode: 'major' }), '1');
  assert.equal(movableNumber(63, 'E♭', { tonic: 'C', mode: 'minor' }), '♭3');
  assert.equal(movableNumber(70, 'B♭', { tonic: 'C', mode: 'minor' }), '♭7');
  assert.equal(movableNumber(66, 'F♯', { tonic: 'C', mode: 'lydian' }), '♯4');
  assert.equal(movableNumber(61, 'D♭', { tonic: 'C', mode: 'phrygian' }), '♭2');
});

test('rhythm offsets follow BPM and preserve rests and strum direction', () => {
  assert.deepEqual(rhythmTiming('first', 60), { steps: [{ at: 0, up: false, accent: true }], barLength: 4000 });
  assert.deepEqual(rhythmNotation(rhythmOf('first')).map((beat) => beat[0].glyph), ['♩','𝄽','𝄽','𝄽']);
  assert.deepEqual(rhythmTiming('quarter', 120).steps.map(({ at }) => at), [0, 500, 1000, 1500]);
  assert.deepEqual(rhythmTiming('pop', 120).steps.map(({ at, up }) => [at, up]),
    [[0, false], [500, false], [750, true], [1250, true], [1500, false], [1750, true]]);
  assert.equal(rhythmTiming('waltz', 60, '3/4').barLength, 3000);
  assert.equal(rhythmTiming('compound-beats', 60, '6/8').barLength, 2000);
  assert.deepEqual(rhythmTiming('compound-beats', 60, '6/8').steps.map(({ at }) => at), [0, 1000]);
});

