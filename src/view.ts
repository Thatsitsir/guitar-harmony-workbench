import { chroma, noteName, pitch, pitchNames, scaleNotes, spellTone, type Candidate, type Chord } from './theory.ts';
import { analyzeChord } from './harmony.ts';
import { movableNumber } from './practice.ts';
import type { Frets, Voicing } from './voicings.ts';
import type { Key } from './theory.ts';

export const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (character) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);

export function option(value: string | number, label: string | number, selected: boolean) {
  return '<option value="' + escapeHtml(value) + '"' + (selected ? ' selected' : '') + '>' + escapeHtml(label) + '</option>';
}

export function select(id: string, label: string, options: string, disabled = false) {
  return '<label class="field" for="' + id + '">' + label + '<select id="' + id + '"' + (disabled ? ' disabled' : '') + '>' + options + '</select></label>';
}

export function button(action: string, text: string, config: { value?: string | number; className?: string; disabled?: boolean; aria?: string; pressed?: boolean } = {}) {
  return '<button type="button" data-action="' + action + '"' + (config.value === undefined ? '' : ' data-value="' + escapeHtml(config.value) + '"') +
    (config.className ? ' class="' + config.className + '"' : '') + (config.disabled ? ' disabled' : '') +
    (config.aria ? ' aria-label="' + escapeHtml(config.aria) + '"' : '') +
    (config.pressed === undefined ? '' : ' aria-pressed="' + config.pressed + '"') + '>' + escapeHtml(text) + '</button>';
}

const fretNumbers = Array.from({ length: 25 }, (_, n) => n);
const stringIndexes = [5, 4, 3, 2, 1, 0];
const inlays = [3, 5, 7, 9, 12, 15, 17, 19, 21, 24];

interface BoardOptions {
  tuning: number[];
  picked: Frets;
  chord: Chord | null;
  edit: boolean;
  overlay: boolean;
  key: Key | null;
  solfege: Key | null;
  active: [number, number];
}

export function fretboard({ tuning, picked, chord, edit, overlay, key, solfege, active }: BoardOptions) {
  const pitches = picked.flatMap((fret, index) => fret === null ? [] : [tuning[index] + fret]);
  const bass = Math.min(...pitches);
  const scale = key ? new Set(scaleNotes(key).map(pitch)) : null;
  const labels = new Map<string, string>();
  function displayName(midi: number, name: string) {
    if (!solfege) return name;
    const cached = labels.get(name);
    if (cached) return cached;
    const value = movableNumber(midi, name, solfege);
    labels.set(name, value);
    return value;
  }
  const columnLabels = '<div class="fret-row" role="row"><span class="string-label" role="columnheader">弦</span>' +
    fretNumbers.map((fret) => '<span class="fret-number' + (inlays.includes(fret) ? ' inlay' : '') +
      '" role="columnheader" aria-label="' + (fret === 0 ? '空弦' : fret + ' 品') + '"><span aria-hidden="true">' +
      (fret === 0 ? '空弦' : fret) + '</span></span>').join('') + '</div>';
  const rows = stringIndexes.map((index) => {
    const parts = fretNumbers.map((fret) => {
      const midi = tuning[index] + fret;
      const pc = chroma(midi);
      const selected = picked[index] === fret;
      const tone = chord?.tones.find((item) => item.pc === pc);
      const visible = selected || (overlay && !!tone);
      const root = visible && chord?.rootPc === pc;
      const lowest = selected && midi === bass;
      const outside = overlay && !!tone && !!scale && !scale.has(pc);
      const pitchLabel = tone && chord ? spellTone(chord, pc) : pitchNames[pc];
      const display = displayName(midi, pitchLabel);
      const mark = [12, 24].includes(fret) ? index === 4 || index === 2 : inlays.includes(fret) && index === 3;
      const position = (6 - index) + '弦 ' + (fret ? fret + '品 ' : '空弦 ') + pitchLabel + (Math.floor(midi / 12) - 1);
      const label = position + (solfege ? '，首调 ' + display : '') + (tone ? ' ' + tone.degree + '音' : '') + (root ? ' 根音' : '') + (lowest ? ' 最低音' : '') + (outside ? ' 调外音' : '') +
        (edit ? (selected ? '，取消选择' : '，选择此音') : '，试听');
      const classes = ['fret-cell', selected ? 'is-picked' : '', root ? 'is-root' : '', lowest ? 'is-bass' : '',
        selected && !tone ? 'is-other' : '', visible && !selected ? 'is-overlay' : '', outside && !selected ? 'is-outside' : '', mark ? 'has-inlay' : ''].filter(Boolean);
      return '<button type="button" role="gridcell" class="' + classes.join(' ') + '" data-action="fret" data-string="' + index + '" data-fret="' + fret +
        '" tabindex="' + (active[0] === index && active[1] === fret ? '0' : '-1') + '" aria-selected="' + selected +
        '" aria-label="' + escapeHtml(label) + '" title="' + escapeHtml(position) + '">' +
        (visible ? '<span class="fret-dot" aria-hidden="true">' + escapeHtml(display) + '</span>' : '') + '</button>';
    }).join('');
    return '<div class="fret-row" role="row"><span class="string-label" role="rowheader">' + escapeHtml(noteName(tuning[index])) +
      '<small>' + (6 - index) + ' 弦</small></span>' + parts + '</div>';
  });
  return '<div role="grid" aria-label="六弦吉他指板，按方向键移动">' + columnLabels + rows.join('') + '</div>';
}

export function chordDiagram(frets: Frets) {
  const pressed = frets.filter((fret): fret is number => fret !== null && fret > 0);
  const position = pressed.length ? Math.min(...pressed) : 1;
  const base = position <= 1 ? 1 : position;
  const last = pressed.length ? Math.max(...pressed) : base;
  const rows = Math.max(4, last - base + 1);
  const label = '六弦到一弦 ' + frets.map((fret) => fret === null ? '闷弦' : fret === 0 ? '空弦' : fret + '品').join('、');
  const head = frets.map((fret) => '<span>' + (fret === null ? '×' : fret === 0 ? '○' : '') + '</span>').join('');
  const cells = Array.from({ length: rows }, (_, index) => {
    const fret = base + index;
    return '<span class="diagram-row">' + frets.map((pressedFret) => '<span>' + (pressedFret === fret ? '<i></i>' : '') + '</span>').join('') + '</span>';
  }).join('');
  return '<span class="chord-diagram" role="img" aria-label="' + escapeHtml(label) + '"><span class="diagram-position" aria-hidden="true">' +
    (base === 1 ? '' : base + '品') + '</span><span class="diagram-matrix" aria-hidden="true"><span class="diagram-head">' + head +
    '</span><span class="diagram-neck' + (base === 1 ? ' at-nut' : '') + '">' + cells + '</span></span></span>';
}

export function scrollPicker(id: string, label: string, choices: { value: string; text: string }[], current: string) {
  const selected = choices.find(({ value }) => value === current) ?? choices[0];
  return '<div class="field scroll-picker" data-picker="' + id + '"><span id="' + id + '-label">' + escapeHtml(label) + '</span>' +
    '<button type="button" id="' + id + '" data-action="open-filter" data-value="' + id + '" title="' + escapeHtml(selected.text) + '" aria-expanded="false" aria-controls="' + id +
    '-list" aria-labelledby="' + id + '-label ' + id + '-selected"><span id="' + id + '-selected">' + escapeHtml(selected.text) + '</span><span aria-hidden="true">▾</span></button>' +
    '<div class="picker-menu" id="' + id + '-list" aria-labelledby="' + id + '-label" role="group" hidden>' + choices.map(({ value, text }) =>
      button('filter-choice', text, { value, pressed: selected.value === value })).join('') + '</div></div>';
}

export function formulaStrip(chord: Chord, played?: number[]) {
  return '<div class="formula-strip" aria-label="和弦构成">' + chord.tones.map((tone) =>
    '<span class="formula-tone"><b>' + escapeHtml(tone.degree) + '</b><small>' + escapeHtml(spellTone(chord, tone.pc)) +
    (played && !played.some((note) => chroma(note) === tone.pc) ? ' 缺' : '') + '</small></span>').join('') + '</div>';
}

export function harmonyDetail(chord: Chord, key: Key | null) {
  if (!key) return '';
  const item = analyzeChord(chord, key);
  return '<div class="result-rule"><h3>' + escapeHtml(item.degree) + ' · ' + escapeHtml(item.role) +
    '</h3><p class="result-detail">' + escapeHtml(item.explanation) + '</p>' + (item.outside.length ?
    '<p class="outside-notes">调外音 ' + escapeHtml(item.outside.join('、')) + '</p>' : '') + '</div>';
}

export function candidateList(candidates: Candidate[], selected: Candidate, showAll: boolean) {
  const visible = showAll ? candidates : candidates.slice(0, 5);
  return '<div class="result-rule"><h3>可能的和弦</h3><div class="candidate-list">' +
    visible.map((entry, index) => button('candidate', entry.chord.symbol, { value: index, className: 'candidate-row', pressed: entry === selected })
      .replace('>' + escapeHtml(entry.chord.symbol) + '</button>', '><b>' + escapeHtml(entry.chord.symbol) + '</b><span>' +
        escapeHtml(entry.match + (index > 0 && candidates[0].score - entry.score <= 5 ? ' · 证据接近' : '')) + '</span></button>')).join('') +
    '</div>' + (candidates.length > 5 ? button('candidate-more', showAll ? '收起其他候选' : '显示其余 ' + (candidates.length - 5) + ' 个候选', { className: 'result-action quiet' }) : '') + '</div>';
}

export function voicingList(results: Voicing[], count: number, active: number) {
  return '<div class="voicing-list" id="voicing-list">' + results.slice(0, count).map((result, index) => {
    const fingering = result.frets.map((fret) => fret === null ? '×' : fret).join(' ');
    const meta = result.position ? result.position + ' 把位' : '空弦';
    return '<button type="button" class="voicing-row" data-action="voicing" data-value="' + index + '" aria-pressed="' +
      (active === index) + '" aria-label="按法 ' + (index + 1) + '，六弦到一弦 ' + escapeHtml(fingering) + '">' +
      chordDiagram(result.frets) + '<span class="diagram-meta">' + escapeHtml(meta) + '</span></button>';
  }).join('') + '</div>';
}

