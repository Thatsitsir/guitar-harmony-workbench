import { t } from './i18n.ts';
import { ascii, chroma, pitch, scaleNotes, type Key } from './theory.ts';

const majorSteps = [0, 2, 4, 5, 7, 9, 11];
const letters = 'CDEFGAB';

export function movableNumber(note: number, spelling: string, key: Key) {
  const tonic = pitch(key.tonic);
  const pc = chroma(note);
  const modeNote = scaleNotes(key).find((candidate) => pitch(candidate) === pc);
  const noteLetter = ascii(modeNote ?? spelling)[0];
  const degree = (letters.indexOf(noteLetter) - letters.indexOf(key.tonic[0]) + 7) % 7;
  const semitones = chroma(pc - tonic);
  const accidental = chroma(semitones - majorSteps[degree] + 6) - 6;
  return (accidental > 0 ? '♯' : '♭').repeat(Math.abs(accidental)) + (degree + 1);
}

export type Meter = '4/4' | '3/4' | '6/8';
export const meters: Record<Meter, { label: string; subdivisions: number; beats: number }> = {
  '4/4': { get label() { return t('4/4 四拍子', '4/4 Common time'); }, subdivisions: 2, beats: 4 },
  '3/4': { get label() { return t('3/4 三拍子', '3/4 Triple meter'); }, subdivisions: 2, beats: 3 },
  '6/8': { get label() { return t('6/8 六拍子', '6/8 Compound duple'); }, subdivisions: 3, beats: 2 },
};

interface Rhythm {
  id: string;
  label: string;
  strokes: string;
  meter: Meter;
}

export const rhythms: Rhythm[] = [
  { id: 'first', get label() { return t('第一拍下扫', 'First-beat downstroke'); }, strokes: 'D-------', meter: '4/4' },
  { id: 'quarter', get label() { return t('四拍全下扫', 'Downstroke on every beat'); }, strokes: 'D-D-D-D-', meter: '4/4' },
  { id: 'eighth', get label() { return t('八分上下扫', 'Alternating eighth notes'); }, strokes: 'DUDUDUDU', meter: '4/4' },
  { id: 'pop', get label() { return t('流行切分', 'Syncopated pop'); }, strokes: 'D-DU-UDU', meter: '4/4' },
  { id: 'waltz', get label() { return t('华尔兹三拍扫', 'Waltz downstrokes'); }, strokes: 'D-D-D-', meter: '3/4' },
  { id: 'waltz-eighth', get label() { return t('三拍末拍上下扫', 'Waltz with a final upstroke'); }, strokes: 'D-D-DU', meter: '3/4' },
  { id: 'first-three', get label() { return t('第一拍下扫', 'First-beat downstroke'); }, strokes: 'D-----', meter: '3/4' },
  { id: 'compound-beats', get label() { return t('六八拍双重拍下扫', 'Downstrokes on both main beats'); }, strokes: 'D--D--', meter: '6/8' },
  { id: 'compound-eighth', get label() { return t('六八拍连续上下扫', 'Alternating 6/8 eighth notes'); }, strokes: 'DUDUDU', meter: '6/8' },
  { id: 'compound-swell', get label() { return t('六八拍分组扫弦', 'Grouped 6/8 strumming'); }, strokes: 'D-UD-U', meter: '6/8' },
];

export function rhythmOf(id: string, meter: Meter = '4/4') {
  return (rhythms.find((rhythm) => rhythm.id === id && rhythm.meter === meter) ?? rhythms.find((rhythm) => rhythm.meter === meter))!;
}

export function rhythmTiming(id: string, bpm: number, meter: Meter = '4/4') {
  const { subdivisions, beats } = meters[meter];
  const pulse = 60000 / Math.max(40, Math.min(220, bpm));
  const steps = [...rhythmOf(id, meter).strokes].flatMap((stroke, index) => stroke === '-' ? [] : [{
    at: index * pulse / subdivisions, up: stroke === 'U', accent: index === 0 || (meter === '6/8' && index === 3) || (meter === '4/4' && index === 4),
  }]);
  return { steps, barLength: pulse * beats };
}

export function rhythmNotation(rhythm: Rhythm) {
  const { subdivisions, beats } = meters[rhythm.meter];
  return Array.from({ length: beats }, (_, index) => {
    const group = rhythm.strokes.slice(index * subdivisions, (index + 1) * subdivisions);
    if (/^[DU]-+$/.test(group)) return [{ glyph: subdivisions === 2 ? '♩' : '♩.', direction: group[0] }];
    if (/^-+$/.test(group)) return [{ glyph: subdivisions === 2 ? '𝄽' : '𝄽.', direction: '' }];
    return [...group].map((direction) => ({ glyph: direction === '-' ? '𝄾' : '♪', direction: direction === '-' ? '' : direction }));
  });
}

