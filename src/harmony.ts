import { t } from './i18n.ts';
import { Note, Interval } from 'tonal';
import { ascii, bit, chroma, keyLabel, majorSteps, modeOf, modes, pitch, pitchMask, pitchNames, pretty, scaleNotes, spellTone, type Chord, type Key } from './theory.ts';

const numerals = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
const letters = 'CDEFGAB';
const has = (chord: Chord, interval: string) => chord.formula.intervals.includes(interval);
const isDominant = (chord: Chord) => has(chord, '3M') && has(chord, '7m');
const isDiminished = (chord: Chord) => has(chord, '3m') && has(chord, '5d');
const isMinor = (chord: Chord) => has(chord, '3m') && !isDiminished(chord);
const isMajor = (chord: Chord) => has(chord, '3M') && has(chord, '5P') && !has(chord, '7m');
const canActAsDominant = (chord: Chord) => isDominant(chord) || (isMajor(chord) && !has(chord, '7M'));
const isStable = (chord: Chord) => isMinor(chord) || isMajor(chord);

interface Context {
  key: Key;
  scale: number;
  tonic: number;
  pcs: number[];
  borrowed: { mode: string; pcs: number }[];
}
export interface HarmonicReading {
  degree: string;
  role: string;
  explanation: string;
  outside: string[];
  kind: 'diatonic' | 'minor-dominant' | 'applied' | 'tritone' | 'mixture' | 'chromatic';
  directed: boolean;
}

function makeContext(key: Key): Context {
  const tonic = pitch(key.tonic);
  const steps = modeOf(key.mode).steps;
  const pcs = steps.map((step) => chroma(tonic + step));
  const borrowed = ['major', 'minor', 'dorian', 'phrygian', 'lydian', 'mixolydian', 'locrian'].filter((mode) => mode !== key.mode).map((mode) => ({
    mode, pcs: pitchMask(modeOf(mode).steps.map((step) => tonic + step)),
  }));
  return { key, scale: pitchMask(pcs), tonic, pcs, borrowed };
}

export function roman(chord: Chord, key: Key) {
  const tonic = pitch(key.tonic);
  const diff = chroma(chord.rootPc - tonic);
  const scaleDegree = modeOf(key.mode).steps.indexOf(diff);
  const letter = (letters.indexOf(chord.root[0]) - letters.indexOf(key.tonic[0]) + 7) % 7;
  // Match a scale tone by pitch first, so enharmonic spelling does not change its function.
  const degree = scaleDegree >= 0 ? scaleDegree : letter;
  const delta = chroma(diff - majorSteps[degree] + 6) - 6;
  const accidental = delta < 0 ? '♭'.repeat(-delta) : '♯'.repeat(delta);
  const numeral = has(chord, '3m') ? numerals[degree].toLowerCase() : numerals[degree];
  let suffix = chord.formula.suffix;
  if (isDiminished(chord)) suffix = has(chord, '7d') ? '°7' : has(chord, '7m') ? 'ø7' : '°';
  else if (isMinor(chord) && suffix.startsWith('m')) suffix = suffix.slice(1);
  else if (suffix === 'aug') suffix = '+';
  return accidental + numeral + pretty(suffix) + (chord.bass === null || chord.bass === chord.rootPc ? '' : '/' + (chord.tones.find((tone) => tone.pc === chord.bass)?.degree ?? pretty(chord.bassName!)));
}

function basicRole(chord: Chord, context: Context) {
  const relative = chroma(chord.rootPc - context.tonic);
  if (relative === 0) return t('主和弦', 'Tonic chord');
  if (chroma(context.tonic - chord.rootPc) === 5 && canActAsDominant(chord)) return t('属和弦', 'Dominant chord');
  if (chroma(context.tonic - chord.rootPc) === 1 && isDiminished(chord)) return t('导音和弦', 'Leading-tone chord');
  if (context.key.mode === 'major' || context.key.mode.includes('minor')) {
    if (relative === 2 || relative === 5) return t('下属区域', 'Predominant area');
  }
  return t('调内色彩', 'Diatonic color');
}

function appliedLabel(chord: Chord, target: Chord, context: Context, diminished: boolean) {
  const targetDegree = roman(target, context.key).match(/^[♭♯]*[IViv]+/)?.[0] ?? roman(target, context.key);
  const numerator = diminished ? (has(chord, '7d') ? 'vii°7' : has(chord, '7m') ? 'viiø7' : 'vii°') :
    'V' + (isDominant(chord) ? pretty(chord.formula.suffix) : '');
  return numerator + '/' + targetDegree;
}

function reading(chord: Chord, context: Context, next?: Chord): HarmonicReading {
  const outside = [...new Set(chord.tones.filter(({ pc }) => !(bit(pc) & context.scale)).map(({ pc }) => spellTone(chord, pc)))];
  if (chord.bass !== null && !(bit(chord.bass) & context.scale)) {
    const bass = spellTone(chord, chord.bass);
    if (!outside.includes(bass)) outside.push(bass);
  }
  const degree = roman(chord, context.key);
  const diatonic = !(chord.mask & ~context.scale);
  const relative = chroma(chord.rootPc - context.tonic);
  const targetStep = next ? chroma(next.rootPc - chord.rootPc) : -1;
  const targetInKey = !!next && context.pcs.includes(next.rootPc);
  const resolvesDominant = targetStep === 5 && canActAsDominant(chord);
  const resolvesLeading = targetStep === 1 && isDiminished(chord) && (has(chord, '7d') || has(chord, '7m') || chord.tones.length === 3);
  const minorContext = context.key.mode.includes('minor');
  const ordinaryMinorDominant = minorContext && !diatonic &&
    ((relative === 7 && canActAsDominant(chord)) || (relative === 11 && isDiminished(chord))) &&
    !(chord.mask & ~pitchMask([0, 2, 3, 5, 7, 8, 11].map((step) => context.tonic + step)));

  if (ordinaryMinorDominant) {
    return { degree, outside, kind: 'minor-dominant', directed: next?.rootPc === context.tonic, role: t('小调属功能', 'Minor-key dominant'),
      explanation: t('使用和声小调的升七级导音，产生回到主音的倾向。', 'The raised seventh from harmonic minor acts as a leading tone back to the tonic.') };
  }
  if (next && !diatonic && targetInKey && !isDiminished(next) && next.rootPc !== context.tonic && (resolvesDominant || resolvesLeading)) {
    return { degree: appliedLabel(chord, next, context, resolvesLeading), outside, kind: 'applied', directed: true,
      role: resolvesLeading ? t('副导和弦', 'Secondary leading-tone chord') : t('副属和弦', 'Secondary dominant'),
      explanation: chord.symbol + t(' 解决到 ', ' resolves to ') + next.symbol + t('，暂时把 ', ', temporarily treating ') + spellTone(next, next.rootPc) + t(' 当作局部主音。', ' as a local tonic.') };
  }
  if (next && targetInKey && isDominant(chord) && targetStep === 11 && isStable(next)) {
    const targetDegree = roman(next, context.key).match(/^[♭♯]*[IViv]+/)?.[0] ?? 'I';
    return { degree: 'subV' + pretty(chord.formula.suffix) + (next.rootPc === context.tonic ? '' : '/' + targetDegree),
      outside, kind: 'tritone', directed: true, role: t('三全音替代', 'Tritone substitution'),
      explanation: chord.symbol + t(' 与 ', ' and ') + pitchNames[chroma(next.rootPc + 7)] + t('7 共享三全音导向音，根音下行半音到 ', '7 share the tritone guide tones. The root descends a semitone to ') + next.symbol + t('。', '.') };
  }
  if (next && next.rootPc === context.tonic && (resolvesDominant || resolvesLeading)) {
    return { degree, outside, kind: diatonic ? 'diatonic' : 'chromatic', directed: true, role: t('属功能', 'Dominant function'),
      explanation: chord.symbol + t(' 含有指向主音的导向音，进行落到 ', ' contains tones that lead to the tonic, and the progression resolves to ') + next.symbol + t('。', '.') };
  }
  if (diatonic) return { degree, outside, kind: 'diatonic', directed: false, role: basicRole(chord, context),
    explanation: outside.length ? t('和弦结构在调内，斜线低音来自调外。', 'The chord tones are diatonic, and the slash bass is outside the key.') : t('和弦音都在当前调式内。', 'All chord tones belong to the current mode.') };
  const implied: string[] = [];
  const mapped = (pc: number) => pitchNames[chroma(pc)];
  if (canActAsDominant(chord) && (isDominant(chord) || relative !== 0)) {
    const target = chroma(chord.rootPc + 5);
    if (context.pcs.includes(target)) implied.push(t('可能指向 ', 'May act as a ') + mapped(target) + t(' 的属功能', ' dominant'));
  }
  if (isDiminished(chord) && context.pcs.includes(chroma(chord.rootPc + 1))) {
    implied.push(t('可能指向 ', 'May act as a ') + mapped(chord.rootPc + 1) + t(' 的副导功能', ' leading-tone chord'));
  }
  if (isDominant(chord) && context.pcs.includes(chroma(chord.rootPc - 1))) {
    implied.push(t('可能是到 ', 'May be a ') + mapped(chord.rootPc - 1) + t(' 的三全音替代', ' tritone substitution'));
  }
  const mixture = context.borrowed.filter(({ pcs }) => (chord.mask & ~pcs) === 0);
  if (mixture.length) {
    return { degree, outside, kind: 'mixture', directed: false, role: t('调式借用候选', 'Possible modal borrowing'),
      explanation: t('与同主音的 ', 'Fits the following parallel modes: ') + mixture.slice(0, 4).map(({ mode }) => modeOf(mode).label).join(t('、', ', ')) + t(' 相容。', '.') +
        (implied.length ? ' ' + implied.join(t('，', '. ')) + t('，可结合后续和弦判断。', '. The following chords help distinguish the possibilities.') : '') };
  }
  return { degree, outside, kind: 'chromatic', directed: false, role: t('调外和声', 'Chromatic harmony'),
    explanation: implied.length ? implied.join(t('，', '. ')) + t('，可结合后续和弦判断。', '. The following chords help distinguish the possibilities.') : t('当前音组含调外音，来源取决于旋律及前后和弦。', 'This sonority contains out-of-key notes. The melody and surrounding chords help explain its source.') };
}

export function analyzeChord(chord: Chord, key: Key, next?: Chord) {
  return reading(chord, makeContext(key), next);
}

export interface KeyResult {
  key: Key;
  score: number;
  readings: HarmonicReading[];
  patterns: string[];
}

export function rankKeyCandidates(candidates: KeyResult[]) {
  return candidates.map((result, index) => ({ result, index })).sort((a, b) => b.result.score - a.result.score);
}
const candidateTonic = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const allKeys = candidateTonic.flatMap((tonic) => modes.map(({ id }) => makeContext({ tonic, mode: id })));

function tonicQuality(chord: Chord, context: Context) {
  return (context.pcs.includes(chroma(context.tonic + 4)) && has(chord, '3M')) ||
    (context.pcs.includes(chroma(context.tonic + 3)) && has(chord, '3m'));
}

function keyResult(chords: Chord[], context: Context): KeyResult {
  const readings = chords.map((chord, index) => reading(chord, context, chords[index + 1]));
  const patterns: string[] = [];
  let score = -modeOf(context.key.mode).prior;
  const points = { 'diatonic': 3, 'minor-dominant': 3, 'applied': 2, 'tritone': 3, 'mixture': 0, 'chromatic': -2 };
  for (const [index, item] of readings.entries()) {
    const chord = chords[index];
    const home = chord.rootPc === context.tonic && tonicQuality(chord, context);
    score += points[item.kind] + (item.directed ? 2 : 0);
    if (item.kind === 'diatonic' && item.outside.length) score -= 1;
    if (home) score += 1 + Number(index === 0) + Number(index === chords.length - 1) * 2;
    if (!home || index < 1) continue;
    const previous = readings[index - 1];
    if (!previous.directed || (previous.kind === 'applied')) continue;
    score += 4;
    const earlier = chords[index - 2];
    if (earlier && earlier.rootPc === chroma(context.tonic + 2) && (isMinor(earlier) || isDiminished(earlier))) {
      score += 3;
      const subdominant = isDiminished(earlier) ? (has(earlier, '7m') ? 'iiø7' : 'ii°') : 'ii';
      const label = subdominant + '–V–' + (isMinor(chord) ? 'i' : 'I');
      const progression = earlier.symbol + ' → ' + chords[index - 1].symbol + ' → ' + chord.symbol;
      patterns.push(previous.kind === 'tritone' ?
        t(`${progression} 构成带三全音替代的 ${label}。`, `${progression} is a ${label} with a tritone substitution.`) :
        t(`${progression} 构成 ${label}。`, `${progression} is a ${label}.`));
    } else {
      patterns.push(chords[index - 1].symbol + ' → ' + chord.symbol + t(' 出现属功能到主和弦的解决。', ' shows a dominant-to-tonic resolution.'));
    }
  }
  return { key: context.key, score, readings, patterns: [...new Set(patterns)] };
}

export function analyzeProgression(chords: Chord[], locked: Key | null) {
  if (!chords.length) return [];
  const ranked = allKeys.map((context) => keyResult(chords, context)).sort((a, b) => b.score - a.score);
  if (!locked) return ranked.filter((item) => item.score >= ranked[0].score - 4).slice(0, 8);
  const selected = keyResult(chords, makeContext(locked));
  return [selected, ...ranked.filter((item) => pitch(item.key.tonic) !== pitch(locked.tonic) || item.key.mode !== locked.mode).slice(0, 4)];
}

export function localChanges(chords: Chord[], main: Key) {
  const messages: string[] = [];
  for (let index = 1; index + 2 < chords.length; index++) {
    const target = chords[index];
    const previous = chords[index - 1];
    const tonic = target.rootPc;
    const dominant = chroma(tonic - previous.rootPc) === 5 && canActAsDominant(previous);
    if (!isStable(target) || !dominant || tonic === pitch(main.tonic)) continue;
    const key = { tonic: target.root, mode: isMinor(target) ? 'minor' : 'major' };
    const context = makeContext(key);
    const supporting = chords.slice(index + 1, index + 3);
    if (!supporting.every((chord) => reading(chord, context).kind === 'diatonic' || reading(chord, context).kind === 'minor-dominant')) continue;
    if (!supporting.some((chord) => chord.rootPc === tonic) || !supporting.some((chord) => chord.rootPc !== tonic)) continue;
    if (supporting.every((chord) => analyzeChord(chord, main).kind === 'diatonic')) continue;
    const followers = supporting.map((chord) => chord.symbol).join(t('、', ', '));
    messages.push(t(`第 ${index + 1} 个和弦落到 ${keyLabel(key)}，后续的 ${followers} 继续支持这个中心，可考虑局部转调。`,
      `Chord ${index + 1} arrives in ${keyLabel(key)}. The following harmony (${followers}) supports that center, suggesting a local modulation.`));
  }
  return [...new Set(messages)];
}

export function sharedTones(first: Chord, second: Chord) {
  return [...new Set(first.tones.filter(({ pc }) => second.mask & bit(pc)).map(({ pc }) => spellTone(first, pc)))];
}

export function guideMotion(first: Chord, second: Chord) {
  if (!isDominant(first)) return [];
  return first.tones.filter(({ degree }) => degree === '3' || degree === '♭7').flatMap(({ pc }) => {
    const other = second.tones.filter((tone) => [1, 11].includes(chroma(tone.pc - pc)));
    return other.map((tone) => spellTone(first, pc) + ' → ' + spellTone(second, tone.pc));
  });
}

export function namedPlayback(chord: Chord): number[] {
  const root = 48 + chord.rootPc;
  const bass = chord.bass === null ? null : 36 + chord.bass;
  const voices = chord.tones.filter((tone) => !tone.optional || tone.interval === '5P')
    .map((tone) => root + Interval.get(tone.interval).semitones);
  return bass === null ? voices : [bass, ...voices];
}

export function normalizeKeyTonic(value: string) {
  const data = Note.get(ascii(value));
  return !data.empty && data.oct === undefined ? data.pc : 'C';
}

