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
  '4/4': { label: '4/4 四拍子', subdivisions: 2, beats: 4 },
  '3/4': { label: '3/4 三拍子', subdivisions: 2, beats: 3 },
  '6/8': { label: '6/8 六拍子', subdivisions: 3, beats: 2 },
};

interface Rhythm {
  id: string;
  label: string;
  strokes: string;
  meter: Meter;
}

export const rhythms: Rhythm[] = [
  { id: 'first', label: '第一拍下扫', strokes: 'D-------', meter: '4/4' },
  { id: 'quarter', label: '四拍全下扫', strokes: 'D-D-D-D-', meter: '4/4' },
  { id: 'eighth', label: '八分上下扫', strokes: 'DUDUDUDU', meter: '4/4' },
  { id: 'pop', label: '流行切分', strokes: 'D-DU-UDU', meter: '4/4' },
  { id: 'waltz', label: '华尔兹三拍扫', strokes: 'D-D-D-', meter: '3/4' },
  { id: 'waltz-eighth', label: '三拍末拍上下扫', strokes: 'D-D-DU', meter: '3/4' },
  { id: 'first-three', label: '第一拍下扫', strokes: 'D-----', meter: '3/4' },
  { id: 'compound-beats', label: '六八拍双重拍下扫', strokes: 'D--D--', meter: '6/8' },
  { id: 'compound-eighth', label: '六八拍连续上下扫', strokes: 'DUDUDU', meter: '6/8' },
  { id: 'compound-swell', label: '六八拍分组扫弦', strokes: 'D-UD-U', meter: '6/8' },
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

