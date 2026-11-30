import { bit, chroma, frettedNotes, pitchMask, standardTuning, type Chord } from './theory.ts';

export type Frets = (number | null)[];
export interface SearchOptions {
  from: number;
  to: number;
  rootString: number | null;
  bassDegree: number | null;
  tuning: number[];
  position?: number | null;
}

export interface Voicing {
  frets: Frets;
  notes: number[];
  bass: number;
  position: number;
  fingers: number;
  barre: number | null;
  omitted: string[];
  score: number;
}

export function fingering(frets: Frets) {
  const positions = frets.filter((fret): fret is number => fret !== null && fret > 0);
  if (!positions.length) return { fingers: 0, barre: null, span: 0, position: 0 };
  const position = Math.min(...positions);
  const span = Math.max(...positions) - position;
  let fingers = positions.length;
  let barre: number | null = null;
  for (const fret of new Set(positions)) {
    const first = frets.indexOf(fret);
    const last = frets.lastIndexOf(fret);
    const section = frets.slice(first, last + 1);
    if (section.some((held) => held === null || held < fret)) continue;
    const required = positions.length - section.filter((held) => held === fret).length + 1;
    if (required < fingers) {
      fingers = required;
      barre = fret;
    }
  }
  return { fingers, barre, span, position };
}

export function* voicingSearch(chord: Chord, options: SearchOptions): Generator<void, Voicing[]> {
  const { from, to, tuning, rootString, bassDegree } = options;
  const requiredBass = chord.bass ?? bassDegree;
  const allowed = chord.mask | chord.required;
  const available = tuning.map((open, stringIndex) => {
    const choices: { fret: number | null; midi: number; mask: number }[] = [];
    if (rootString !== stringIndex) choices.push({ fret: null, midi: Infinity, mask: 0 });
    for (let fret = from; fret <= to; fret++) {
      const midi = open + fret;
      const mask = bit(midi);
      if ((allowed & mask) && (rootString !== stringIndex || chroma(midi) === chord.rootPc)) {
        choices.push({ fret, midi, mask });
      }
    }
    return choices;
  });
  const remaining = new Array<number>(7).fill(0);
  for (let index = 5; index >= 0; index--) {
    remaining[index] = available[index].reduce((mask, item) => mask | item.mask, remaining[index + 1]);
  }
  const frets: Frets = new Array(6).fill(null);
  const results: Voicing[] = [];

  function visit(stringIndex: number, mask: number, bass: number, low: number, high: number) {
    if ((chord.required & ~(mask | remaining[stringIndex])) !== 0) return;
    if (stringIndex < 6) {
      for (const item of available[stringIndex]) {
        const pressed = item.fret !== null && item.fret > 0;
        const nextLow = pressed ? Math.min(low, item.fret!) : low;
        const nextHigh = pressed ? Math.max(high, item.fret!) : high;
        if (nextHigh - nextLow > 4) continue;
        frets[stringIndex] = item.fret;
        visit(stringIndex + 1, mask | item.mask, Math.min(bass, item.midi), nextLow, nextHigh);
      }
      return;
    }
    if (requiredBass !== null && chroma(bass) !== requiredBass) return;
    const hand = fingering(frets);
    if (hand.fingers > 4) return;
    if (options.position === 0 && (!frets.includes(0) || frets.some((fret) => fret !== null && fret > 4))) return;
    if (typeof options.position === 'number' && options.position > 0 && hand.position !== options.position) return;
    const active = frets.flatMap((fret, index) => fret === null ? [] : [index]);
    const mutedInside = active[active.length - 1] - active[0] + 1 - active.length;
    const omitted = chord.tones.filter((tone) => !(mask & bit(tone.pc))).map((tone) => tone.degree);
    const score = hand.position * 1.2 + hand.span * 2 + hand.fingers * 2 + Number(hand.barre !== null) * 2 +
      mutedInside * 2 + omitted.length * 4 + Number(chroma(bass) !== chord.rootPc) * 3 - active.length * 0.6;
    results.push({ frets: [...frets], notes: frettedNotes(frets, tuning), bass, position: hand.position, fingers: hand.fingers, barre: hand.barre, omitted, score });
  }

  for (const first of available[0]) {
    frets[0] = first.fret;
    const pressed = first.fret !== null && first.fret > 0 ? first.fret : null;
    visit(1, first.mask, first.midi, pressed ?? Infinity, pressed ?? 0);
    yield;
  }
  const common = commonShapes(chord, tuning);
  return results.sort((a, b) => {
    const aRank = common.get(a.frets.join(',')) ?? Infinity;
    const bRank = common.get(b.frets.join(',')) ?? Infinity;
    return (aRank !== bRank ? aRank - bRank : 0) || b.notes.length - a.notes.length ||
      a.score - b.score || a.position - b.position || a.frets.join(',').localeCompare(b.frets.join(','));
  });
}

export function searchVoicings(chord: Chord, options: SearchOptions): Voicing[] {
  const search = voicingSearch(chord, options);
  let step = search.next();
  while (!step.done) step = search.next();
  return step.value;
}

const standardShapes: Record<string, string> = {
  C: 'x32010', Cm: 'x35543', C7: 'x32310', Cmaj7: 'x32000', Cm7: 'x35343', 'C/E': '032010',
  Cadd9: 'x32033', C6: 'x32210', C9: 'x3233x', Cm9: 'x3133x',
  D: 'xx0232', Dm: 'xx0231', D7: 'xx0212', Dmaj7: 'xx0222', Dm7: 'xx0211', 'D/F♯': '2x0232',
  Dsus2: 'xx0230', Dsus4: 'xx0233', D7sus4: 'xx0213', D9: 'x5455x',
  E: '022100', Em: '022000', E7: '020100', Em7: '022030', Emaj7: '021100', E7sus4: '020200', E9: '020102',
  F: '133211', Fm: '133111', F7: '131211', Fmaj7: 'xx3210', Fm7: '131111',
  G: '320003', Gm: '355333', G7: '320001', Gmaj7: '320002', Gm7: '353333', 'G/B': 'x20033', G6: '320000', Gadd9: '320203',
  A: 'x02220', Am: 'x02210', A7: 'x02020', Amaj7: 'x02120', Am7: 'x02010', Am6: 'x02212', Amadd9: 'x02410',
  Asus2: 'x02200', Asus4: 'x02230', A7sus4: 'x02030', A9: 'x02423',
  B: 'x24442', Bm: 'x24432', B7: 'x21202', Bmaj7: 'x24342', Bm7: 'x24232', B7sus4: 'x22202',
};

const movableShapes: Record<string, [string, string]> = {
  '': ['022100', 'x02220'], m: ['022000', 'x02210'], '7': ['020100', 'x02020'],
  m7: ['020000', 'x02010'], maj7: ['021100', 'x02120'],
};

function commonShapes(chord: Chord, tuning: number[]) {
  const ranks = new Map<string, number>();
  if (!tuning.every((midi, index) => midi === standardTuning[index])) return ranks;
  const exact = standardShapes[chord.symbol];
  const add = (pattern: string, rank: number, offset = 0) => {
    const key = [...pattern].map((item) => item === 'x' ? null : Number(item) + offset).join(',');
    if (!ranks.has(key)) ranks.set(key, rank);
  };
  if (exact) add(exact, 0);
  if (chord.symbol === 'G') add('320033', 1);
  const templates = movableShapes[chord.formula.suffix];
  if (templates) templates.forEach((shape, index) => {
    const offset = chroma(chord.rootPc - tuning[index]);
    add(shape, 2, offset);
  });
  return ranks;
}

export function representativeFingering(chord: Chord, tuning: number[]): Frets | null {
  const known = standardShapes[chord.symbol];
  if (known && tuning.every((midi, index) => midi === standardTuning[index])) {
    const frets = [...known].map((fret) => fret === 'x' ? null : Number(fret));
    const notes = frettedNotes(frets, tuning);
    const mask = pitchMask(notes);
    const bass = chroma(Math.min(...notes));
    if (!(mask & ~(chord.mask | chord.required)) && (mask & chord.required) === chord.required &&
        bass === (chord.bass ?? chord.rootPc)) return frets;
  }
  return searchVoicings(chord, { from: 0, to: 24, rootString: null, bassDegree: chord.bass ?? chord.rootPc, tuning })[0]?.frets ??
    searchVoicings(chord, { from: 0, to: 24, rootString: null, bassDegree: null, tuning })[0]?.frets ?? null;
}

