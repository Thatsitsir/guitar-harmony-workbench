import { t, type Translation } from './i18n.ts';
import { ChordType, Interval, Note } from 'tonal';

export const pitchNames = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
export const standardTuning = [40, 45, 50, 55, 59, 64];
export const chroma = (midi: number) => (midi % 12 + 12) % 12;
export const ascii = (value: string) => value.replaceAll('♭', 'b').replaceAll('♯', '#').replaceAll('𝄫', 'bb').replaceAll('𝄪', '##');
export const pretty = (value: string) => value.replaceAll('#', '♯').replace(/b(?=[\d/]|$)/g, '♭').replace(/(?<=[A-G])b/g, '♭');
export const pitch = (name: string) => Note.get(ascii(name)).chroma;
export const noteName = (midi: number) => pitchNames[chroma(midi)] + (Math.floor(midi / 12) - 1);
export const midiOf = (name: string) => Note.get(ascii(name.trim())).midi;
export const bit = (pc: number) => 1 << chroma(pc);
export const pitchMask = (notes: number[]) => notes.reduce((mask, note) => mask | bit(note), 0);

export type Family = '三和弦' | '挂留与加音' | '六和弦' | '七和弦' | '延伸和弦' | '变化和弦';
export const families: Family[] = ['三和弦', '七和弦', '挂留与加音', '六和弦', '延伸和弦', '变化和弦'];
const familyNames: Record<Family, string> = {
  三和弦: 'Triads',
  七和弦: 'Seventh chords',
  挂留与加音: 'Suspended and added-tone chords',
  六和弦: 'Sixth chords',
  延伸和弦: 'Extended chords',
  变化和弦: 'Altered chords',
};
export const familyLabel = (family: Family) => t(family, familyNames[family]);
export interface Tone {
  interval: string;
  degree: string;
  pc: number;
  optional: boolean;
}
export interface Formula {
  suffix: string;
  family: Family;
  intervals: string[];
  aliases: string[];
  common: boolean;
}
export interface Chord {
  root: string;
  rootPc: number;
  symbol: string;
  formula: Formula;
  tones: Tone[];
  mask: number;
  required: number;
  bass: number | null;
  bassName: string | null;
}
export interface Key {
  tonic: string;
  mode: string;
}

const commonFormulas: [string, Family, string, string?][] = [
  ['', '三和弦', '1P 3M 5P', 'M maj major'],
  ['m', '三和弦', '1P 3m 5P', 'min - minor'],
  ['dim', '三和弦', '1P 3m 5d', '° o'],
  ['aug', '三和弦', '1P 3M 5A', '+'],
  ['5', '三和弦', '1P 5P'],
  ['sus2', '挂留与加音', '1P 2M 5P'],
  ['sus4', '挂留与加音', '1P 4P 5P', 'sus'],
  ['add9', '挂留与加音', '1P 3M 5P 9M', 'add2'],
  ['madd9', '挂留与加音', '1P 3m 5P 9M', 'madd2'],
  ['add11', '挂留与加音', '1P 3M 5P 11P'],
  ['6', '六和弦', '1P 3M 5P 6M', 'maj6'],
  ['m6', '六和弦', '1P 3m 5P 6M'],
  ['6/9', '六和弦', '1P 3M 5P 6M 9M', '69 6add9'],
  ['m6/9', '六和弦', '1P 3m 5P 6M 9M', 'm69 m6add9'],
  ['maj7', '七和弦', '1P 3M 5P 7M', 'M7 Δ Δ7'],
  ['m7', '七和弦', '1P 3m 5P 7m', '-7 min7'],
  ['7', '七和弦', '1P 3M 5P 7m', 'dom7'],
  ['m7b5', '七和弦', '1P 3m 5d 7m', 'ø ø7 h7'],
  ['dim7', '七和弦', '1P 3m 5d 7d', '°7 o7'],
  ['mMaj7', '七和弦', '1P 3m 5P 7M', 'mM7 m(maj7) mΔ'],
  ['7sus4', '七和弦', '1P 4P 5P 7m', '7sus'],
  ['9', '延伸和弦', '1P 3M 5P 7m 9M'],
  ['maj9', '延伸和弦', '1P 3M 5P 7M 9M', 'M9 Δ9'],
  ['m9', '延伸和弦', '1P 3m 5P 7m 9M'],
  ['11', '延伸和弦', '1P 3M 5P 7m 9M 11P'],
  ['m11', '延伸和弦', '1P 3m 5P 7m 9M 11P'],
  ['13', '延伸和弦', '1P 3M 5P 7m 9M 11P 13M'],
  ['maj13', '延伸和弦', '1P 3M 5P 7M 9M 11P 13M', 'M13'],
  ['m13', '延伸和弦', '1P 3m 5P 7m 9M 11P 13M'],
  ['7b9', '变化和弦', '1P 3M 5P 7m 9m'],
  ['7#9', '变化和弦', '1P 3M 5P 7m 9A'],
  ['7b5', '变化和弦', '1P 3M 5d 7m'],
  ['7#5', '变化和弦', '1P 3M 5A 7m', '7+'],
  ['7#11', '变化和弦', '1P 3M 5P 7m 11A'],
  ['maj7#11', '变化和弦', '1P 3M 5P 7M 11A'],
  ['7b13', '变化和弦', '1P 3M 7m 13m'],
  ['7(b9,#5)', '变化和弦', '1P 3M 5A 7m 9m', '7b9#5 7#5b9'],
  ['7(#9,#5)', '变化和弦', '1P 3M 5A 7m 9A', '7#9#5 7#5#9'],
];

export function intervalDegree(interval: string) {
  const match = /^(\d+)(.+)$/.exec(interval);
  if (!match) return interval;
  const [, number, quality] = match;
  const perfect = [1, 4, 5].includes((Number(number) - 1) % 7 + 1);
  if (quality === 'm') return '♭' + number;
  if (quality.startsWith('A')) return '♯'.repeat(quality.length) + number;
  if (quality.startsWith('d')) return '♭'.repeat(quality.length + Number(!perfect)) + number;
  return number;
}

function formulaFamily(intervals: string[], suffix: string): Family {
  if (intervals.some((interval) => /^(5[A]|5d|9[mA]|11A|13[mA])/.test(interval)) && !/^(dim|m7b5)/.test(suffix)) return '变化和弦';
  if (suffix.includes('sus') || suffix.includes('add')) return '挂留与加音';
  if (intervals.some((interval) => /^(9|11|13)/.test(interval))) return '延伸和弦';
  if (intervals.some((interval) => /^7/.test(interval))) return '七和弦';
  if (intervals.includes('6M')) return '六和弦';
  return '三和弦';
}

const known = commonFormulas.map(([suffix, family, intervals, aliases]): Formula => ({
  suffix, family, intervals: intervals.split(' '), aliases: aliases?.split(' ') ?? [], common: true,
}));
const signature = (list: string[]) => [...list].sort().join(',');
const registry = new Map(known.map((formula) => [signature(formula.intervals), formula]));
const distinctSymbols: Record<string, string> = {
  '11': '11(no3)', '13': '13(no11)', maj13: 'maj13(no11)', m13: 'm13(no11)', b9sus: '7b9sus4',
};

for (const type of ChordType.all()) {
  if (!type.intervals.length || !type.aliases.length) continue;
  const id = signature(type.intervals);
  const existing = registry.get(id);
  if (existing) {
    existing.aliases.push(...type.aliases);
  } else {
    const firstAlias = type.aliases.find((name) => /^[\w#/+()-]+$/.test(name)) ?? type.aliases[0];
    const suffix = distinctSymbols[firstAlias] ?? firstAlias;
    registry.set(id, {
      suffix, family: formulaFamily(type.intervals, suffix), intervals: type.intervals,
      aliases: type.aliases, common: false,
    });
  }
}

export const catalog = [...registry.values()];
const bySuffix = new Map<string, Formula>();
for (const formula of catalog) {
  for (const alias of [formula.suffix, ...formula.aliases]) {
    if (!bySuffix.has(alias)) bySuffix.set(alias, formula);
  }
}
for (const formula of known) bySuffix.set(formula.suffix, formula);

function optionalInterval(formula: Formula, interval: string) {
  if (interval === '5P') return formula.intervals.length >= 4;
  if (interval === '9M' || interval === '11P') {
    return /^(maj|m)?13(?:\(no11\))?$/.test(formula.suffix) || (interval === '9M' && /^(m)?11(?:\(no3\))?$/.test(formula.suffix));
  }
  return false;
}

export function makeChord(root: string, formula: Formula, bassName: string | null = null): Chord {
  const cleanRoot = ascii(root);
  const rootPc = pitch(cleanRoot);
  const bass = bassName ? pitch(bassName) : null;
  const tones = formula.intervals.map((interval): Tone => ({
    interval, degree: intervalDegree(interval), pc: chroma(rootPc + Interval.get(interval).semitones),
    optional: optionalInterval(formula, interval),
  }));
  return {
    root: cleanRoot, rootPc, formula, tones, bass, bassName,
    mask: pitchMask(tones.map(({ pc }) => pc)),
    required: pitchMask(tones.filter(({ optional }) => !optional).map(({ pc }) => pc)) | (bass === null ? 0 : bit(bass)),
    symbol: pretty(cleanRoot + formula.suffix + (bassName ? '/' + bassName : '')),
  };
}

function modifiedFormula(suffix: string): Formula | undefined {
  const match = /^(.*?)(?:\(([^()]+)\)|((?:(?:add|no|omit)?[b#]?(?:3|5|9|11|13)){1,4}))$/.exec(suffix);
  if (!match) return;
  const base = bySuffix.get(match[1]);
  if (!base) return;
  const tokens = (match[2] ?? match[3]).match(/(?:add|no|omit)?[b#]?(?:13|11|9|5|3)/g) ?? [];
  if (tokens.join('') !== (match[2] ?? match[3]).replaceAll(',', '')) return;
  let intervals = [...base.intervals];
  const replaced = new Set<string>();
  for (const token of tokens) {
    const part = /^(add|no|omit)?([b#]?)(\d+)$/.exec(token);
    if (!part) return;
    const [, action, accidental, number] = part;
    const perfect = number === '5' || number === '11';
    if (action !== 'add' && (!replaced.has(number) || action === 'no' || action === 'omit')) {
      intervals = intervals.filter((interval) => parseInt(interval, 10) !== Number(number));
      replaced.add(number);
    }
    if (action === 'no' || action === 'omit') continue;
    const quality = accidental === '#' ? 'A' : accidental === 'b' ? (perfect ? 'd' : 'm') : perfect ? 'P' : 'M';
    if (!intervals.includes(number + quality)) intervals.push(number + quality);
  }
  return { suffix, intervals: intervals.sort((a, b) => parseInt(a, 10) - parseInt(b, 10)), family: formulaFamily(intervals, suffix), common: false, aliases: [] };
}

export function parseChord(symbol: string): Chord | null {
  const text = ascii(symbol.trim().replaceAll(' ', '').replaceAll('−', '-'));
  const match = /^([A-Ga-g](?:#{1,2}|b{1,2})?)(.*?)(?:\/([A-Ga-g](?:#{1,2}|b{1,2})?))?$/.exec(text);
  if (!match) return null;
  const normalize = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);
  const [, root, suffix, bass] = match;
  let formula = bySuffix.get(suffix) ?? modifiedFormula(suffix);
  if (suffix === '7alt') {
    const variant = bySuffix.get('7(b9,#5)')!;
    formula = { ...variant, suffix };
  }
  return formula ? makeChord(normalize(root), formula, bass ? normalize(bass) : null) : null;
}

export const majorSteps = [0, 2, 4, 5, 7, 9, 11];
const rotate = (pattern: number[], index: number) => pattern.map((_, offset) => chroma(pattern[(index + offset) % 7] - pattern[index]));
const modeFamily = (pattern: number[], ids: string[], labels: Translation[], short: number) => ids.map((id, index) => ({
  id, get label() { return t(...labels[index]); }, steps: rotate(pattern, index), prior: index === 0 ? 0 : short,
}));

export const modes = [
  ...modeFamily(majorSteps, ['major', 'dorian', 'phrygian', 'lydian', 'mixolydian', 'minor', 'locrian'],
    [['大调', 'Major'], ['多利亚', 'Dorian'], ['弗里几亚', 'Phrygian'], ['利底亚', 'Lydian'], ['混合利底亚', 'Mixolydian'], ['自然小调', 'Natural minor'], ['洛克里亚', 'Locrian']], 1),
  ...modeFamily([0, 2, 3, 5, 7, 8, 11], ['harmonic-minor', 'locrian6', 'ionian-aug', 'dorian-sharp4', 'phrygian-dominant', 'lydian-sharp2', 'super-locrian-bb7'],
    [['和声小调', 'Harmonic minor'], ['洛克里亚 ♮6', 'Locrian ♮6'], ['伊奥尼亚 ♯5', 'Ionian ♯5'], ['多利亚 ♯4', 'Dorian ♯4'], ['弗里几亚属音', 'Phrygian dominant'], ['利底亚 ♯2', 'Lydian ♯2'], ['超洛克里亚 ♭♭7', 'Super Locrian ♭♭7']], 3),
  ...modeFamily([0, 2, 3, 5, 7, 9, 11], ['melodic-minor', 'dorian-b2', 'lydian-aug', 'lydian-dominant', 'mixolydian-b6', 'locrian-natural2', 'altered'],
    [['爵士旋律小调', 'Jazz melodic minor'], ['多利亚 ♭2', 'Dorian ♭2'], ['利底亚 ♯5', 'Lydian ♯5'], ['利底亚属音', 'Lydian dominant'], ['混合利底亚 ♭6', 'Mixolydian ♭6'], ['洛克里亚 ♮2', 'Locrian ♮2'], ['变化音阶', 'Altered']], 3),
];
modes.find((mode) => mode.id === 'minor')!.prior = 0;

export function modeOf(id: string) {
  return modes.find((mode) => mode.id === id) ?? modes[0];
}

export function keyLabel(key: Key) {
  return pretty(key.tonic) + ' ' + modeOf(key.mode).label;
}

export function scaleNotes(key: Key) {
  return modeOf(key.mode).steps.map((step, index) => {
    const delta = step - majorSteps[index];
    const perfect = [0, 3, 4].includes(index);
    const quality = delta > 0 ? 'A'.repeat(delta) : delta === 0 ? (perfect ? 'P' : 'M') : (delta === -1 && !perfect ? 'm' : 'd'.repeat(-delta - Number(!perfect)));
    return Note.transpose(key.tonic, (index + 1) + quality);
  });
}

export function chordAtDegree(key: Key, degree: number, size: 3 | 4): Chord {
  const notes = scaleNotes(key);
  const root = notes[degree - 1];
  const intervals = Array.from({ length: size }, (_, offset) => {
    const interval = Note.distance(root, notes[(degree - 1 + offset * 2) % 7]);
    return interval;
  });
  const exact = registry.get(signature(intervals));
  const formula = exact ?? {
    suffix: '(' + intervals.slice(1).map(intervalDegree).map(ascii).join(',') + ')',
    family: size === 3 ? '三和弦' as const : '七和弦' as const,
    intervals, aliases: [], common: false,
  };
  return makeChord(root, formula);
}

export function spellTone(chord: Chord, pc: number) {
  const tone = chord.tones.find((item) => item.pc === pc);
  if (tone) return pretty(Note.transpose(chord.root, tone.interval));
  return chord.bass === pc && chord.bassName ? pretty(chord.bassName) : pitchNames[pc];
}

export function nameInKey(pc: number, key: Key | null) {
  if (!key) return pitchNames[pc];
  const note = scaleNotes(key).find((name) => pitch(name) === pc);
  return note ? pretty(note) : pitchNames[pc];
}

export interface Candidate {
  chord: Chord;
  match: '完整' | '省音' | '额外低音' | '省音及额外低音';
  missing: Tone[];
  score: number;
  reason: string;
}

const matchNames: Record<Candidate['match'], string> = {
  完整: 'Exact match',
  省音: 'Omitted tones',
  额外低音: 'Extra bass note',
  省音及额外低音: 'Omitted tones and extra bass',
};
export const matchLabel = (match: Candidate['match']) => t(match, matchNames[match]);

export function identify(notes: number[], key: Key | null): Candidate[] {
  const played = pitchMask(notes);
  if (new Set(notes.map(chroma)).size < 2) return [];
  const bass = chroma(Math.min(...notes));
  const scale = key ? pitchMask(scaleNotes(key).map(pitch)) : 0;
  const result: Candidate[] = [];
  for (let root = 0; root < 12; root++) {
    if (!(played & bit(root))) continue;
    for (const formula of catalog) {
      let chord = makeChord(nameInKey(root, key), formula);
      const extras = played & ~chord.mask;
      const missing = chord.tones.filter((tone) => !(played & bit(tone.pc)));
      if ((extras && (extras !== bit(bass) || new Set(notes.map(chroma)).size < 4)) || missing.some((tone) => !tone.optional)) continue;
      if (bass !== root) chord = makeChord(chord.root, formula, spellTone(chord, bass) === pitchNames[bass] ? nameInKey(bass, key) : spellTone(chord, bass));
      const match = extras ? (missing.length ? '省音及额外低音' : '额外低音') : missing.length ? '省音' : '完整';
      const rank = match === '完整' ? 100 : match === '省音' ? 65 : match === '额外低音' ? 45 : 25;
      const score = rank - missing.length * 4 + (formula.common ? 7 : 0) + (root === bass ? 4 : 0) +
        (key && !(chord.mask & ~scale) ? 5 : 0) + (key && root === pitch(key.tonic) ? 1 : 0);
      const reason = [match === '完整' ? t('全部选音均匹配', 'All selected notes match') : '', missing.length ? t('省略 ', 'Omitted: ') + missing.map((tone) => tone.degree).join(t('、', ', ')) : '',
        extras ? pitchNames[bass] + t(' 是额外低音', ' is an extra bass note') : root === bass ? t('低音是根音', 'The root is in the bass') : t('最低音为 ', 'Lowest note: ') + spellTone(chord, bass),
        key && !(chord.mask & ~scale) ? t('和弦音在当前调式内', 'The chord tones fit the current mode') : ''].filter(Boolean).join(' · ');
      result.push({ chord, match, missing, score, reason });
    }
  }
  return result.sort((a, b) => b.score - a.score || a.chord.symbol.localeCompare(b.chord.symbol));
}

export function frettedNotes(frets: (number | null)[], tuning: number[]) {
  return frets.flatMap((fret, index) => fret === null ? [] : [tuning[index] + fret]);
}

