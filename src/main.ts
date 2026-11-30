import './app.css';
import { GuitarAudio } from './audio.ts';
import { analyzeProgression, guideMotion, namedPlayback, normalizeKeyTonic, rankKeyCandidates, sharedTones, type KeyResult } from './harmony.ts';
import { progressionPrompt, summarizeProgression } from './progression-detail.ts';
import { meters, rhythmNotation, rhythms, rhythmTiming, type Meter } from './practice.ts';
import { loadState, saveState, type ProgressEntry } from './state.ts';
import { ascii, catalog, chordAtDegree, chroma, families, frettedNotes, identify, keyLabel, makeChord, midiOf, modes, noteName, parseChord, pitch, pitchNames, pretty, scaleNotes, spellTone, standardTuning, type Candidate, type Chord, type Key } from './theory.ts';
import { button, candidateList, chordDiagram, escapeHtml as h, formulaStrip, fretboard, harmonyDetail, option, scrollPicker, select, voicingList } from './view.ts';
import { representativeFingering, voicingSearch, type Frets, type SearchOptions, type Voicing } from './voicings.ts';

const screens = {
  identify: ['识别和弦', '点出你弹的音，查看和弦名称、构成音和调性解释。'],
  explore: ['探索和弦', '按调内级数或根音与类型找按法，查看和弦音在指板上的位置。'],
  progression: ['分析和弦进行', '输入或组合几个和弦，查看调性候选、级数和每一步的声响关系。'],
};
type Screen = keyof typeof screens;
const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const state = loadState();
const audio = new GuitarAudio();
audio.setLevel(state.volume, state.muted);
window.setTimeout(() => audio.warm(), 0);
const controls = get('mode-controls');
const board = get('board');
const results = get('results');
const progressPane = get('progress-workspace');
const tuningDialog = get<HTMLDialogElement>('tuning-dialog');
const aiDialog = get<HTMLDialogElement>('ai-dialog');
const emptyFrets = (): Frets => new Array(6).fill(null);
const group = (content: string) => '<div class="actions">' + content + '</div>';
const status = (copy: string) => '<p class="status-text">' + h(copy) + '</p>';

function currentScreen(): Screen {
  const name = location.hash.slice(1);
  if (name === 'voicings') return 'explore';
  return Object.hasOwn(screens, name) ? name as Screen : 'identify';
}

let screen = currentScreen();
let focusCell: [number, number] = [5, 0];
let candidates: Candidate[] = [];
let candidateIndex = 0;
let showCandidates = false;
let exploreSource = '';
let exploreFamily = '';
let exploreType = '';
let lookupChord: Chord | null = null;
let showAllTones = false;
let voiceResults: Voicing[] = [];
let voiceIndex = -1;
let voicesVisible = 18;
let voiceLoading = false;
let voiceError = false;
let job = 0;
let lastQuery = '';
const filters: Omit<SearchOptions, 'tuning' | 'bassDegree'> = { from: 0, to: 24, position: null, rootString: null };
let inversion = 'root';
let draft = '';
let progressError = '';
let playingIndex = -1;
let timer: number | undefined;
let clearedProgression: ProgressEntry[] | null = null;
let lastAdded = '';
let feedbackTimer: number | undefined;
let analysisIndex = 0;
let analysisOverride: Key | null = null;
let analysisOverrideOpen = false;
let analysisExpanded = false;
let editingId: number | null = null;
let nextEntryId = Math.max(0, ...state.selection.map(({ id }) => id)) + 1;

function notice(message: string) {
  get('notice').textContent = message;
}

function persist() {
  if (!saveState(state)) notice('浏览器暂时无法保存草稿。本页仍可继续使用。');
}

function updateProgressCount() {
  const count = get('progress-count');
  count.textContent = String(state.selection.length);
  count.hidden = !state.selection.length;
}

function showAddFeedback(symbol: string) {
  lastAdded = symbol;
  updateProgressCount();
  get('add-feedback').textContent = symbol + ' 已加入进行。当前共有 ' + state.selection.length + ' 个和弦。';
  const add = get('board-selection').querySelector<HTMLButtonElement>('[data-action="add-current"]');
  if (add) {
    add.textContent = '✓ 已加入';
    add.classList.add('is-added');
  }
  window.clearTimeout(feedbackTimer);
  feedbackTimer = window.setTimeout(() => {
    lastAdded = '';
    get('add-feedback').textContent = '';
    const current = get('board-selection').querySelector<HTMLButtonElement>('[data-action="add-current"]');
    if (current) {
      current.textContent = '加入进行';
      current.classList.remove('is-added');
    }
  }, 2800);
}

function currentKey(): Key | null {
  return state.keyTonic && state.keyMode ? { tonic: state.keyTonic, mode: state.keyMode } : null;
}

function focusElement(id: string) {
  get(id)?.focus({ preventScroll: true });
}

function selectedChord() {
  if (screen === 'identify') return candidates[candidateIndex]?.chord ?? null;
  return screen === 'explore' ? lookupChord : null;
}

function selectedVoicing() {
  return voiceResults[voiceIndex] ?? null;
}

function boardModel() {
  const edit = screen === 'identify';
  const key = currentKey();
  return { tuning: state.tuning, picked: edit ? state.picked : selectedVoicing()?.frets ?? emptyFrets(), chord: selectedChord(), edit,
    overlay: !edit && showAllTones && !!lookupChord, key, solfege: state.movableDo ? key : null };
}

function renderBoard(focus = false) {
  const model = boardModel();
  board.innerHTML = fretboard({ ...model, active: focusCell });
  get('board-readout').textContent = model.chord?.symbol ?? '';
  if (focus) cellAt(...focusCell)?.focus({ preventScroll: true });
  const switches = [button('label-mode', '首调音名', { pressed: state.movableDo, className: 'quiet', aria: '首调音名' })];
  if (screen === 'explore') switches.push(button('toggle-overlay', '显示所有和弦音', { disabled: !model.chord, pressed: showAllTones, className: 'quiet' }));
  get('board-voicing-nav').innerHTML = switches.join('');
  const notes = frettedNotes(model.picked, model.tuning);
  const chips = [...notes].sort((a, b) => a - b).map((midi) => {
    const pc = chroma(midi);
    const chord = model.chord;
    const isRoot = chord?.rootPc === pc;
    const label = chord ? spellTone(chord, pc) + (Math.floor(midi / 12) - 1) : noteName(midi);
    const tone = chord?.tones.find((item) => item.pc === pc);
    return '<span class="note-chip' + (isRoot ? ' root' : '') + '">' + h(label) + (tone ? ' <small>' + h(tone.degree) + '</small>' : '') + '</span>';
  }).join('');
  const voicing = selectedVoicing();
  const chosen = screen === 'identify' ? !!model.chord : !!voicing;
  const displayed = notes.length ? '<div class="chips" aria-label="已选音">' + chips + '</div>' :
    status(screen === 'identify' ? '点击品格开始标记。' : model.chord ? '选择一张和弦图，在指板上查看对应按法。' : '先选择调内级数或和弦根音。');
  const actions = [
    screen === 'identify' ? button('clear-board', '清空', { disabled: !notes.length, className: 'quiet' }) : '',
    button('strum', '扫弦', { disabled: !notes.length, className: 'quiet' }),
    button('pick', '逐音试听', { disabled: !notes.length, className: 'quiet' }),
    button('add-current', lastAdded ? '✓ 已加入' : '加入进行', { disabled: !chosen, className: lastAdded ? 'primary is-added' : 'primary' }),
  ].join('');
  get('board-selection').innerHTML = displayed + group(actions);
  get('board-hint').textContent = model.solfege ? keyLabel(model.solfege) + '，1 = ' + pretty(model.solfege.tonic) :
    state.movableDo ? '选定主音和调式后，指板会显示首调音级。' :
    screen === 'identify' ? '每根弦可标记一个音，再点一次即可取消。' : '点击任意弦位可试听。';
  get('overlay-legend').hidden = !model.overlay;
  get('outside-legend').hidden = !model.overlay || !keyHasOutsideTones(model.chord, model.key);
}

get('board-tools').innerHTML = '<div class="jump-group"><span class="jump-label">跳到品位</span>' +
  [0, 5, 12, 17, 24].map((value) => button('jump', String(value), { value, aria: '跳到 ' + value + ' 品' })).join('') +
  '</div><div class="legend" aria-label="指板图例">' +
  '<span><i class="root-legend"></i>所选根音</span><span><i class="bass-legend"></i>最低音</span>' +
  '<span><i class="root-bass-legend"></i>根音兼最低音</span><span><i class="tone-legend"></i>已选和弦音</span>' +
  '<span><i class="other-legend"></i>待识别或额外音</span><span id="overlay-legend" hidden><i class="available-legend"></i>其他可用和弦音</span>' +
  '<span id="outside-legend" hidden><i class="outside-legend"></i>调外和弦音</span></div>';

const namedRoots = [...pitchNames.map(ascii), 'C#', 'D#', 'Gb', 'G#', 'A#', 'Cb', 'B#', 'E#', 'Fb'];
const tonicOptions = (tonic: string | null, empty: string) => option('', empty, !tonic) +
  [...new Set(tonic ? [...namedRoots, tonic] : namedRoots)].map((choice) => option(choice, pretty(choice), choice === tonic)).join('');
const modeOptions = (mode: string | null) => (!mode ? option('', '未指定', true) : '') +
  modes.map((choice) => option(choice.id, choice.id === 'major' ? '自然大调' : choice.label, choice.id === mode)).join('');

function keyHasOutsideTones(chord: Chord | null, key: Key | null) {
  if (!chord || !key) return false;
  const scale = new Set(scaleNotes(key).map(pitch));
  return chord.tones.some((tone) => !scale.has(tone.pc));
}

function renderKeyControls() {
  const tonic = state.keyTonic;
  const mode = state.keyMode;
  const section = get('shared-key');
  section.hidden = screen === 'progression';
  if (section.hidden) return;
  section.innerHTML = '<h2 class="shared-key-heading">调性辅助</h2>' +
    '<div class="context-selects">' + select('key-tonic', '主音', tonicOptions(tonic, '未指定')) + select('key-mode', '调式', modeOptions(mode), !tonic) + '</div>';
}

function renderExploreControls() {
  const key = currentKey();
  const scale = key ? scaleNotes(key) : [];
  const scaleChoices = key ? '<optgroup label="当前调式的级数">' + scale.map((name, index) =>
    option('degree:' + (index + 1), (index + 1) + ' 级 · ' + pretty(name), exploreSource === 'degree:' + (index + 1))).join('') + '</optgroup>' : '';
  const roots = [...new Set([...namedRoots, ...scale])];
  const rootChoices = '<optgroup label="和弦根音">' + roots.map((root) => option('root:' + root, pretty(root), exploreSource === 'root:' + root)).join('') + '</optgroup>';
  const currentRoot = explorationRoot();
  const degreeSource = exploreSource.startsWith('degree:');
  const availableFamilies = (degreeSource ? ['调内叠置', ...families] : families)
    .map((family) => option(family, family === '调内叠置' ? '调内三／七和弦' : family, exploreFamily === family)).join('');
  const chordTypes = !currentRoot || !exploreFamily ? '' : exploreFamily === '调内叠置' ?
    option('scale:3', '调内三和弦', exploreType === 'scale:3') + option('scale:4', '调内七和弦', exploreType === 'scale:4') : catalogOptions(currentRoot);
  controls.innerHTML = '<div class="wrap-optional">' +
    select('explore-source', '级数或根音', option('', '请选择', !exploreSource) + scaleChoices + rootChoices) +
    select('explore-family', '和弦类别', option('', '请选择', !exploreFamily) + availableFamilies, !currentRoot) +
    select('explore-type', '和弦类型', option('', '请选择', !exploreType) + chordTypes, !currentRoot || !exploreFamily) + '</div>' +
    (!key ? '<p class="explore-guide">选定主音与调式后，还能按调内级数选择。</p>' : '');
}

function catalogOptions(root: string) {
  return catalog.filter((formula) => formula.family === exploreFamily)
    .map((formula) => option('type:' + formula.suffix, makeChord(root, formula).symbol, exploreType === 'type:' + formula.suffix)).join('') +
    (exploreFamily === '变化和弦' ? option('type:7alt', pretty(root) + '7alt（♭9、♯5 示例）', exploreType === 'type:7alt') : '');
}

function explorationRoot() {
  const [source, value] = exploreSource.split(':');
  const key = currentKey();
  return source === 'degree' && key ? scaleNotes(key)[Number(value) - 1] : source === 'root' ? value : '';
}

function renderHeader() {
  get('page-title').textContent = screens[screen][0];
  get('page-description').textContent = screens[screen][1];
  for (const tab of get('mode-tabs').querySelectorAll('a')) {
    if (tab.hash === '#' + screen) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  updateProgressCount();
  get('tuning-label').textContent = state.tuning.every((note, index) => note === standardTuning[index]) ? '标准' : '自定义';
  get('sound-label').textContent = state.muted ? '已静音' : '声音开启';
  get('sound-button').setAttribute('aria-pressed', String(state.muted));
  renderKeyControls();
  controls.hidden = screen !== 'explore';
  if (screen === 'explore') renderExploreControls();
}

function filterPanel(chord: Chord | null) {
  const bassOptions = option('root', '原位', inversion === 'root') + option('', '所有转位', inversion === '') +
    (chord?.tones.slice(1).map((tone, index) => option(tone.pc, '第 ' + (index + 1) + ' 转位（' + tone.degree + '音）', String(tone.pc) === inversion)).join('') ?? '');
  const positions = [{ value: '', text: '全部把位' }, { value: '0', text: '开放（0–4 品）' },
    ...Array.from({ length: 24 }, (_, index) => ({ value: String(index + 1), text: '第 ' + (index + 1) + ' 把位' }))];
  const strings = [{ value: '', text: '任意弦' }, ...Array.from({ length: 6 }, (_, index) => ({ value: String(index), text: (6 - index) + ' 弦' }))];
  return '<div class="filter-line" aria-label="筛选按法">' + scrollPicker('position', '把位', positions, String(filters.position ?? '')) +
    scrollPicker('root-string', '根音弦', strings, String(filters.rootString ?? '')) + select('inversion', '转位', bassOptions) + '</div>';
}

function renderIdentify() {
  const item = candidates[candidateIndex];
  const notes = frettedNotes(state.picked, state.tuning);
  const count = new Set(notes.map(chroma)).size;
  if (!item) {
    const reason = count < 2 ? '至少选择两个不同的音名。' : '这些音暂未匹配到词典里的和弦，可试着改变一个音。';
    results.innerHTML = '<h2>识别结果</h2><div class="empty-results"><h3>' + (count < 2 ? '等待和弦音' : '未找到匹配') + '</h3>' + status(reason) + '</div>';
    return;
  }
  const chord = item.chord;
  const lowest = Math.min(...notes);
  results.innerHTML = '<div class="result-top"><h2>识别结果</h2><span class="result-cap">' + h(item === candidates[0] ? '首选 · ' + item.match : item.match) +
    '</span></div><div class="chord-hero" aria-live="polite"><strong>' + h(chord.symbol) + '</strong></div><p class="result-detail">最低音 ' +
    h(spellTone(chord, chroma(lowest)) + (Math.floor(lowest / 12) - 1)) + ' · ' + h(chord.formula.family) + '</p>' +
    formulaStrip(chord, notes) + status(item.reason) + harmonyDetail(chord, currentKey()) + candidateList(candidates, item, showCandidates);
}

function renderVoices(focusId?: string) {
  const chord = selectedChord();
  if (!chord) {
    results.innerHTML = '<h2>和弦构成与按法</h2>' + filterPanel(null) + '<div class="empty-results">' + status('选择和弦后，这里会显示它的按法。') + '</div>';
    if (focusId) focusElement(focusId);
    return;
  }
  const voice = selectedVoicing();
  const descriptors = voice ? '最低音 ' + spellTone(chord, chroma(voice.bass)) + (Math.floor(voice.bass / 12) - 1) +
    ' · ' + voice.fingers + ' 个手指' + (voice.barre === null ? '' : ' · 横按 ' + voice.barre + ' 品') +
    (voice.omitted.length ? ' · 省略 ' + voice.omitted.join('、') : '') : '';
  const list = voiceLoading ? status('正在搜索符合条件的按法…') : voiceError ?
    '<p class="form-error" role="status">按法搜索未完成。</p>' + button('retry-voices', '重试', { className: 'result-action quiet' }) :
    voiceResults.length ? voicingList(voiceResults, voicesVisible, voiceIndex) +
      (voiceResults.length > voicesVisible ? button('more-voices', '再显示 ' + Math.min(18, voiceResults.length - voicesVisible) + ' 种', { className: 'result-action quiet' }) : '') :
      status('这个组合没有可弹按法。可以试试全部把位、任意弦或所有转位。');
  const previous = results.querySelector('.voicing-list')?.scrollTop ?? 0;
  results.innerHTML = '<div class="result-top"><h2>和弦构成与按法</h2><span class="result-cap">' +
    (voiceLoading ? '搜索中' : voiceResults.length + ' 种按法') + '</span></div><div class="chord-hero"><strong>' + h(chord.symbol) +
    '</strong></div><p class="result-detail">' + h(chord.formula.family) + '</p>' + formulaStrip(chord) +
    (chord.formula.suffix === '7alt' ? status('当前按法采用 ♭9、♯5 的变化属和弦。') : '') +
    filterPanel(chord) +
    '<div class="result-rule" aria-live="polite" aria-busy="' + voiceLoading + '">' + (descriptors ? '<p class="result-detail">' + h(descriptors) + '</p>' : '') + list + '</div>';
  const scroller = results.querySelector('.voicing-list');
  if (scroller) scroller.scrollTop = previous;
  if (focusId) focusElement(focusId);
}

function updateIdentification(reset = true) {
  candidates = identify(frettedNotes(state.picked, state.tuning), currentKey());
  if (reset) {
    candidateIndex = 0;
    showCandidates = false;
  }
}

function requestVoices() {
  const chord = selectedChord();
  const query = JSON.stringify([screen, chord?.symbol, chord?.tones, filters, inversion, state.tuning]);
  if (query === lastQuery) return;
  lastQuery = query;
  const id = ++job;
  voiceResults = [];
  voiceIndex = -1;
  voicesVisible = 18;
  voiceError = false;
  voiceLoading = !!chord;
  if (!chord) return;
  const bassDegree = inversion === 'root' ? chord.rootPc : inversion ? Number(inversion) : null;
  const search = voicingSearch(chord, { ...filters, bassDegree, tuning: [...state.tuning] });
  const finish = (items: Voicing[], error = false) => {
    voiceLoading = false;
    voiceError = error;
    voiceResults = items;
    voiceIndex = items.length ? 0 : -1;
    if (screen === 'explore') {
      const active = document.activeElement as HTMLElement | null;
      const focusId = active && results.contains(active) ? active.id : undefined;
      renderVoices(focusId);
      renderBoard(board.contains(active));
      moveToVoicing();
    }
  };
  function runSlice() {
    if (id !== job) return;
    try {
      const deadline = performance.now() + 9;
      let next = search.next();
      while (!next.done && performance.now() < deadline) next = search.next();
      if (next.done) finish(next.value);
      else window.setTimeout(runSlice, 0);
    } catch {
      finish([], true);
    }
  }
  window.setTimeout(runSlice, 0);
}

function jump(fret: number) {
  const scroller = get('fret-scroll');
  const target = board.querySelector<HTMLElement>('.fret-row:first-child > :nth-child(' + (fret + 2) + ')');
  const label = board.querySelector<HTMLElement>('.string-label');
  if (target && label) scroller.scrollLeft += target.getBoundingClientRect().left - scroller.getBoundingClientRect().left - label.offsetWidth;
}

function moveToVoicing() {
  const first = selectedVoicing();
  if (!first) return;
  const scroller = get('fret-scroll');
  const last = Math.max(0, ...first.frets.map((fret) => fret ?? 0));
  const lastCell = cellAt(0, last);
  if (first.frets.includes(0) && lastCell && lastCell.getBoundingClientRect().right - scroller.getBoundingClientRect().left + scroller.scrollLeft <= scroller.clientWidth) {
    jump(0);
    return;
  }
  jump(Math.max(0, first.position - 1));
}

function cellAt(stringIndex: number, fret: number) {
  return board.querySelector<HTMLButtonElement>('[data-string="' + stringIndex + '"][data-fret="' + fret + '"]');
}

function renderAll(focusId?: string) {
  renderHeader();
  const progression = screen === 'progression';
  progressPane.hidden = !progression;
  get('workspace').hidden = progression;
  get('voicing-note').hidden = screen !== 'explore';
  if (progression) renderProgression();
  if (screen === 'identify') renderIdentify();
  if (screen === 'explore') {
    requestVoices();
    renderVoices(focusId);
  }
  if (!progression) renderBoard();
  if (focusId) focusElement(focusId);
}

function play(notes: number[], spacing?: number, strings?: number[], strength?: number) {
  return audio.play(notes, spacing, strings, strength).catch(() => notice('当前浏览器未能播放录音。可以换用系统浏览器试听。'));
}

function soundingStrings(frets: Frets) {
  return frets.flatMap((fret, string) => fret === null ? [] : [string]);
}


function splitSymbols(input: string) {
  const names: string[] = [];
  let depth = 0;
  let token = '';
  const flush = () => {
    if (token && token !== '-') names.push(token);
    token = '';
  };
  for (const character of input.replaceAll('->', '→')) {
    if (character === '(') depth++;
    if (character === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && /[\s,，、|;；→–—]/u.test(character)) flush();
    else if (!/\s/u.test(character)) token += character;
  }
  flush();
  return names;
}

function addProgression(chord: Chord, frets: Frets | null, tuning: number[] | null) {
  clearedProgression = null;
  state.selection.push({ id: nextEntryId++, symbol: chord.symbol, frets: frets ? [...frets] : null, tuning: tuning ? [...tuning] : null });
  updateProgressCount();
}

const diagramCache = new Map<string, Frets | null>();

function progressionShape(entry: ProgressEntry, chord: Chord) {
  if (entry.frets && entry.tuning) return { frets: entry.frets, tuning: entry.tuning };
  const id = chord.symbol + ' ' + state.tuning.join(',');
  if (!diagramCache.has(id)) diagramCache.set(id, representativeFingering(chord, state.tuning));
  return { frets: diagramCache.get(id) ?? null, tuning: state.tuning };
}

function stopProgression(refresh = true) {
  window.clearTimeout(timer);
  timer = undefined;
  playingIndex = -1;
  audio.stop();
  if (refresh && screen === 'progression') renderProgression();
}

function playSequence(single?: number) {
  stopProgression(false);
  if (!state.selection.length) return;
  const entries = single === undefined ? state.selection : [state.selection[single]];
  const bars = entries.map((entry) => {
    const chord = parseChord(entry.symbol)!;
    const { frets, tuning } = progressionShape(entry, chord);
    return frets ? { notes: frettedNotes(frets, tuning), strings: soundingStrings(frets) } : { notes: namedPlayback(chord), strings: [] };
  });
  const { barLength, steps } = rhythmTiming(state.rhythm, state.bpm, state.meter);
  let bar = 0;
  let index = 0;
  playingIndex = single ?? 0;
  renderProgression();
  const start = performance.now();
  const tick = () => {
    if (bar >= bars.length) {
      stopProgression();
      return;
    }
    const stroke = steps[index];
    const { notes, strings } = bars[bar];
    playingIndex = single ?? bar;
    for (const row of progressPane.querySelectorAll<HTMLElement>('[data-progress-index]')) {
      row.classList.toggle('is-current', Number(row.dataset.progressIndex) === playingIndex);
    }
    void play(stroke.up ? notes.slice().reverse() : notes, 0.016, stroke.up ? strings.slice().reverse() : strings, stroke.accent ? 1 : 0.75);
    index++;
    if (index === steps.length) {
      bar++;
      index = 0;
    }
    timer = window.setTimeout(tick, Math.max(0, start + bar * barLength + steps[index].at - performance.now()));
  };
  tick();
}

function voiceDescription(previous: ProgressEntry, current: ProgressEntry, before: Chord, after: Chord) {
  if (previous.frets && previous.tuning && current.frets && current.tuning) {
    const priorFrets = previous.frets;
    const nextFrets = current.frets;
    const priorTuning = previous.tuning;
    const nextTuning = current.tuning;
    const movements = priorFrets.flatMap((fret, index) => {
      const next = nextFrets[index];
      if (fret === null || next === null) return [];
      const a = priorTuning[index] + fret;
      const b = nextTuning[index] + next;
      return [(6 - index) + '弦 ' + noteName(a) + (a === b ? ' 保持' : ' → ' + noteName(b))];
    });
    if (movements.length) return '同弦声部 ' + movements.join('、') + '。';
  }
  const shared = sharedTones(before, after);
  const motion = guideMotion(before, after);
  return [shared.length ? '共同音 ' + shared.join('、') + '。' : '',
    motion.length ? '可尝试的半音解决 ' + motion.join('、') + '。' : ''].filter(Boolean).join(' ');
}

let cachedAnalysis = '';
let keyResults: KeyResult[] = [];

function rhythmChoices() {
  const options = (Object.keys(meters) as Meter[]).map((meter) => '<optgroup label="' + h(meters[meter].label) + '">' +
    rhythms.filter((rhythm) => rhythm.meter === meter).map((rhythm) => {
      const notation = rhythmNotation(rhythm).map((beat) => beat.map(({ glyph, direction }) => glyph +
        (direction === 'D' ? '↓' : direction === 'U' ? '↑' : '')).join('')).join(' ');
      return option(rhythm.id, rhythm.meter + ' ' + notation + ' ' + rhythm.label, rhythm.id === state.rhythm);
    }).join('') + '</optgroup>').join('');
  return '<div class="rhythm-controls"><label class="field" for="tempo">BPM<input id="tempo" type="number" min="40" max="220" step="1" value="' + state.bpm +
    '"' + (state.meter === '6/8' ? ' title="BPM 按附点四分音符计"' : '') + '></label>' + select('meter', '拍号与节奏', options) +
    button(playingIndex >= 0 ? 'stop-sequence' : 'play-sequence', playingIndex >= 0 ? '停止' : '播放整段', { className: 'primary' }) + '</div>';
}

function renderProgression(focusedId?: string) {
  const entries = state.selection;
  const chords = entries.map((entry) => parseChord(entry.symbol)!);
  const key = analysisOverride;
  const query = JSON.stringify([entries.map((entry) => entry.symbol), key]);
  if (query !== cachedAnalysis) {
    cachedAnalysis = query;
    keyResults = analyzeProgression(chords, key);
    analysisIndex = 0;
  }
  const selected = keyResults[analysisIndex];
  const entriesHtml = entries.map((entry, index) => {
    if (editingId === entry.id) return '<li class="progress-item"><form class="lookup-form" id="rename-form">' +
      '<label class="field" for="rename-chord">编辑第 ' + (index + 1) + ' 个和弦<input id="rename-chord" maxlength="42" required value="' +
      h(entry.symbol) + '"></label><button type="submit" class="primary">保存</button>' + button('cancel-edit', '取消') + '</form></li>';
    const buttons = [
      button('play-entry', '试听', { value: index, aria: '试听 ' + entry.symbol }),
      button('edit-entry', '编辑', { value: index, aria: '编辑 ' + entry.symbol }),
      button('delete-entry', '移除', { value: index, aria: '移除 ' + entry.symbol }),
    ].join('');
    const { frets } = progressionShape(entry, chords[index]);
    const shape = frets ? '<div class="progress-diagram">' + chordDiagram(frets) + '</div>' : '<p class="diagram-unavailable">当前调弦无匹配按法</p>';
    return '<li data-progress-index="' + index + '" tabindex="0" aria-label="第 ' + (index + 1) + ' 个和弦 ' + h(entry.symbol) +
      (entries.length > 1 ? '，可拖动或使用方向键排序' : '') + '" class="progress-item' + (playingIndex === index ? ' is-current' : '') + '"><div class="progress-item-name">' +
      '<span aria-hidden="true">' + (index + 1) + '</span><b>' + h(entry.symbol) + '</b>' +
      '</div>' + shape + '<div class="row-actions">' + buttons + '</div></li>';
  }).join('');
  const editor = '<section class="panel progress-panel"><h2>和弦进行</h2><form id="progress-form"><label class="field" for="progress-input">批量输入和弦名' +
    '<textarea id="progress-input" spellcheck="false" placeholder="用空格或换行分隔和弦" aria-describedby="progress-error"' +
    (progressError ? ' aria-invalid="true"' : '') + '>' + h(draft) + '</textarea></label>' +
    '<p class="form-error" id="progress-error" role="status">' + h(progressError) + '</p>' +
    '<div class="actions"><button type="submit" class="primary">将输入加入进行</button>' +
    (entries.length ? button('clear-progression', '清空进行', { className: 'quiet' }) : clearedProgression ? button('undo-clear', '撤销清空', { className: 'quiet' }) : '') + '</div></form>' +
    (entries.length ? '<ol class="progress-list">' + entriesHtml + '</ol>' +
      '<div class="result-rule"><h3>节奏试听</h3>' + rhythmChoices() + '</div>' :
      '<div class="result-rule">' + status('也可以从指板或按法结果加入进行。') + '</div>') + '</section>';

  let analysis = '<h2>进行分析</h2><div class="empty-results">' + status('添加两个或更多和弦，查看它们之间的关系。') + '</div>';
  if (selected) {
    const summary = summarizeProgression(chords, selected, keyResults, !!key && analysisIndex === 0);
    const candOptions = rankKeyCandidates(keyResults).map(({ result, index }) => option(index, keyLabel(result.key), analysisIndex === index)).join('');
    const rows = selected.readings.map((item, index) => {
      const motion = index ? voiceDescription(entries[index - 1], entries[index], chords[index - 1], chords[index]) : '';
      return '<li class="harmony-row"><strong>' + h(chords[index].symbol) + '</strong> <b>' + h(item.degree) + '</b> · ' +
        h(item.role) + '<p>' + h(item.explanation) + '</p>' +
        (item.outside.length ? '<p class="outside-notes">调外音 ' + h(item.outside.join('、')) + '</p>' : '') +
        (motion ? '<p>' + h(motion) + '</p>' : '') + '</li>';
    }).join('');
    const departures = summary.departures.length ? '<ul class="analysis-evidence source-list">' + summary.departures.map((item) =>
      '<li><strong>' + item.index + '. ' + h(item.symbol) + '</strong> ' + h(item.role) +
      (item.notes.length ? '，调外音 ' + h(item.notes.join('、')) : '') + '<p>' + h(item.explanation) + '</p></li>').join('') + '</ul>' :
      status('当前解释下没有调外音。');
    analysis = '<div class="result-top"><h2>进行分析</h2><span class="result-cap">' + h(summary.confidence) + '</span></div>' +
      '<div class="analysis-summary"><h3 class="analysis-key">' + h(summary.key) + '</h3><p class="degree-flow" aria-label="级数走向">' + h(summary.direction) + '</p>' +
      (summary.alternatives.length ? '<p>也可比较 ' + h(summary.alternatives.join('、')) + '</p>' : '') + '</div>' +
      '<div class="analysis-tonality">' + select('key-candidate', '候选调性', candOptions) +
      '<details id="analysis-override"' + (analysisOverrideOpen || key ? ' open' : '') + '><summary>指定其他调性</summary><div class="context-selects">' +
      select('analysis-tonic', '主音', tonicOptions(key?.tonic ?? null, '自动判断')) +
      select('analysis-mode', '调式', modeOptions(key?.mode ?? null), !key) + '</div></details></div>' +
      '<h3 class="analysis-heading">为什么这样判断</h3><ul class="analysis-evidence">' + summary.evidence.map((line) => '<li>' + h(line) + '</li>').join('') + '</ul>' +
      '<h3 class="analysis-heading">调外和弦的来源</h3>' + departures +
      '<div class="result-rule">' + group(button('open-ai', 'AI工具帮助详解', { className: 'primary', disabled: entries.length < 2 })) + '</div>' +
      '<details id="analysis-breakdown"' + (analysisExpanded ? ' open' : '') + '><summary>逐和弦解释</summary>' +
      '<ol class="analysis-list">' + rows + '</ol></details>';
  }
  progressPane.innerHTML = editor + '<section class="panel progress-panel" aria-label="进行分析">' + analysis + '</section>';
  if (focusedId) focusElement(focusedId);
}

progressPane.addEventListener('toggle', (event) => {
  const details = event.target as HTMLDetailsElement;
  if (details.id === 'analysis-breakdown') analysisExpanded = details.open;
  if (details.id === 'analysis-override') analysisOverrideOpen = details.open;
}, true);

function openAiExplanation() {
  const selected = keyResults[analysisIndex];
  if (!selected) return;
  const chords = state.selection.map((entry) => parseChord(entry.symbol)!);
  get<HTMLTextAreaElement>('ai-prompt').value = progressionPrompt(chords, selected, keyResults, !!analysisOverride && analysisIndex === 0);
  get('ai-copy-status').textContent = '';
  aiDialog.showModal();
}

function copyAiExplanation(openChat: boolean) {
  const field = get<HTMLTextAreaElement>('ai-prompt');
  const copied = navigator.clipboard?.writeText(field.value) ?? Promise.reject(new Error('剪贴板不可用'));
  if (openChat) window.open('https://chatgpt.com/', '_blank', 'noopener,noreferrer');
  void copied.then(() => {
    get('ai-copy-status').textContent = openChat ? '已复制，切换到 ChatGPT 后粘贴发送。' : '已复制，可粘贴到你常用的 AI 工具。';
  }).catch(() => {
    field.focus();
    field.select();
    get('ai-copy-status').textContent = '请手动复制选中的内容，再粘贴到 AI 工具。';
  });
}

function openTuning() {
  get('tuning-fields').innerHTML = state.tuning.map((midi, index) => '<label class="field" for="string-' + index + '">' + (6 - index) +
    ' 弦<input id="string-' + index + '" value="' + h(noteName(midi)) + '" maxlength="8" required autocomplete="off" aria-describedby="tuning-error"></label>').join('');
  get<HTMLInputElement>('volume').value = String(Math.round(state.volume * 100));
  get('tuning-error').textContent = '';
  tuningDialog.showModal();
}

function updateFilter(id: string, value: string) {
  if (id === 'position') filters.position = value === '' ? null : Number(value);
  else if (id === 'root-string') filters.rootString = value === '' ? null : Number(value);
  else inversion = value;
  requestVoices();
  renderVoices(id);
  renderBoard();
}

function resolveExploreChord() {
  const root = explorationRoot();
  const key = currentKey();
  let chord: Chord | null = null;
  if (root && exploreType.startsWith('scale:') && key) {
    chord = chordAtDegree(key, Number(exploreSource.split(':')[1]), exploreType === 'scale:4' ? 4 : 3);
  } else if (root && exploreType.startsWith('type:')) {
    const suffix = exploreType.slice(5);
    const formula = catalog.find((item) => item.suffix === suffix);
    chord = formula ? makeChord(root, formula) : suffix === '7alt' ? parseChord(root + suffix) : null;
  }
  lookupChord = chord;
  inversion = 'root';
}

function applySharedKey() {
  if (exploreSource.startsWith('degree:') && !currentKey()) {
    exploreSource = '';
    exploreFamily = '';
    exploreType = '';
    showAllTones = false;
  }
  if (exploreSource.startsWith('degree:') || !exploreSource) resolveExploreChord();
  updateIdentification();
}

function resetExplore() {
  exploreSource = '';
  exploreFamily = '';
  exploreType = '';
  lookupChord = null;
  showAllTones = false;
  inversion = 'root';
  filters.position = null;
  filters.rootString = null;
}

function closePickers() {
  for (const trigger of results.querySelectorAll<HTMLButtonElement>('[data-action="open-filter"][aria-expanded="true"]')) {
    trigger.setAttribute('aria-expanded', 'false');
    get(trigger.id + '-list').hidden = true;
  }
}

let pickerDrag: { y: number; scroll: number; menu: HTMLElement; pointer: number; moved: boolean } | null = null;
let lastPickerDrag = -Infinity;
results.addEventListener('pointerdown', (event) => {
  const menu = (event.target as HTMLElement).closest<HTMLElement>('.picker-menu');
  if (!menu || event.button !== 0) return;
  pickerDrag = { y: event.clientY, scroll: menu.scrollTop, menu, pointer: event.pointerId, moved: false };
});
document.addEventListener('pointermove', (event) => {
  if (!pickerDrag || pickerDrag.pointer !== event.pointerId) return;
  const offset = event.clientY - pickerDrag.y;
  if (Math.abs(offset) < 5 && !pickerDrag.moved) return;
  if (!pickerDrag.moved) pickerDrag.menu.setPointerCapture(event.pointerId);
  pickerDrag.moved = true;
  pickerDrag.menu.scrollTop = pickerDrag.scroll - offset;
});
function endPickerDrag(event: PointerEvent) {
  if (!pickerDrag || pickerDrag.pointer !== event.pointerId) return;
  if (pickerDrag.moved) lastPickerDrag = performance.now();
  pickerDrag = null;
}
document.addEventListener('pointerup', endPickerDrag);
document.addEventListener('pointercancel', endPickerDrag);
results.addEventListener('keydown', (event) => {
  const menu = (event.target as HTMLElement).closest<HTMLElement>('.scroll-picker');
  if (!menu) return;
  if (event.key === 'Escape') {
    closePickers();
    focusElement(menu.dataset.picker!);
    event.preventDefault();
  } else if (['ArrowUp', 'ArrowDown'].includes(event.key)) {
    const choices = [...menu.querySelectorAll<HTMLButtonElement>('.picker-menu button')];
    if (get(menu.dataset.picker! + '-list').hidden) return;
    const index = choices.indexOf(document.activeElement as HTMLButtonElement);
    const next = index < 0 ? choices.find((choice) => choice.getAttribute('aria-pressed') === 'true') :
      choices[Math.max(0, Math.min(choices.length - 1, index + (event.key === 'ArrowUp' ? -1 : 1)))];
    next?.focus();
    event.preventDefault();
  }
});

document.addEventListener('change', (event) => {
  const target = event.target as HTMLInputElement | HTMLSelectElement;
  const { id, value } = target;
  if (id === 'inversion') {
    updateFilter(id, value);
    return;
  }
  if (id === 'tempo' || id === 'meter') {
    if (id === 'tempo') state.bpm = value && Number.isFinite(Number(value)) ? Math.max(40, Math.min(220, Math.round(Number(value)))) : state.bpm;
    else {
      const rhythm = rhythms.find((item) => item.id === value);
      if (rhythm) {
        state.meter = rhythm.meter;
        state.rhythm = rhythm.id;
      }
    }
    stopProgression(false);
    persist();
    renderProgression(id);
    return;
  }
  if (id === 'key-candidate') {
    analysisIndex = Number(value);
    renderProgression(id);
    return;
  }
  if (id === 'analysis-tonic' || id === 'analysis-mode') {
    if (id === 'analysis-tonic') analysisOverride = value ? { tonic: normalizeKeyTonic(value), mode: analysisOverride?.mode ?? 'major' } : null;
    if (id === 'analysis-mode' && analysisOverride && value) analysisOverride = { ...analysisOverride, mode: value };
    renderProgression(id);
    return;
  }
  if (id === 'key-tonic') {
    state.keyTonic = value ? normalizeKeyTonic(value) : null;
    state.keyMode = state.keyTonic ? state.keyMode ?? 'major' : null;
    applySharedKey();
    persist();
  } else if (id === 'key-mode') {
    state.keyMode = value || null;
    applySharedKey();
    persist();
  } else if (id === 'explore-source') {
    exploreSource = value;
    exploreFamily = value.startsWith('degree:') ? '调内叠置' : '';
    exploreType = exploreFamily ? 'scale:3' : '';
    if (!value) showAllTones = false;
    resolveExploreChord();
  } else if (id === 'explore-family') {
    exploreFamily = value;
    exploreType = '';
    resolveExploreChord();
  } else if (id === 'explore-type') {
    exploreType = value;
    resolveExploreChord();
  } else {
    return;
  }
  renderAll(id);
});

document.addEventListener('input', (event) => {
  const target = event.target as HTMLInputElement;
  if (target.id === 'progress-input') draft = target.value;
  if (target.id === 'volume') {
    state.volume = Number(target.value) / 100;
    audio.setLevel(state.volume, state.muted);
    persist();
  }
});

document.addEventListener('submit', (event) => {
  const form = event.target as HTMLFormElement;
  event.preventDefault();
  if (form.id === 'progress-form') {
    const symbols = splitSymbols(draft);
    const parsed = symbols.map(parseChord);
    const invalid = symbols.filter((_, index) => !parsed[index]);
    if (!symbols.length || invalid.length) {
      progressError = invalid.length ? '无法识别 ' + invalid.join('、') + '。请检查后再添加。' : '请先填写至少一个和弦名。';
      renderProgression('progress-input');
      return;
    }
    stopProgression(false);
    for (const chord of parsed) if (chord) addProgression(chord, null, null);
    draft = '';
    progressError = '';
    renderProgression('progress-input');
  } else if (form.id === 'rename-form') {
    const chord = parseChord(get<HTMLInputElement>('rename-chord').value);
    if (!chord) {
      const input = get<HTMLInputElement>('rename-chord');
      input.setCustomValidity('请检查和弦符号，例如 Dm7 或 G7。');
      input.reportValidity();
      input.addEventListener('input', () => input.setCustomValidity(''), { once: true });
      return;
    }
    const entry = state.selection.find(({ id }) => id === editingId);
    if (entry && entry.symbol !== chord.symbol) {
      entry.symbol = chord.symbol;
      entry.frets = null;
      entry.tuning = null;
    }
    editingId = null;
    renderProgression();
  } else if (form.id === 'tuning-form') {
    const inputs = Array.from({ length: 6 }, (_, index) => get<HTMLInputElement>('string-' + index));
    const tuning = inputs.map((input) => midiOf(input.value));
    const invalidIndex = tuning.findIndex((midi) => midi === null || !Number.isInteger(midi) || midi < 12 || midi > 96);
    for (const input of inputs) input.removeAttribute('aria-invalid');
    if (invalidIndex >= 0) {
      inputs[invalidIndex].setAttribute('aria-invalid', 'true');
      get('tuning-error').textContent = '第 ' + (6 - invalidIndex) + ' 弦需要一个 C0 至 C7 的音高，例如 E2。';
      inputs[invalidIndex].focus();
      return;
    }
    state.tuning = tuning as number[];
    persist();
    tuningDialog.close();
    updateIdentification();
    renderAll('tuning-button');
  }
});

function progressionClick(action: string, index: number) {
  if (action === 'play-sequence') {
    playSequence();
    return;
  }
  if (action === 'stop-sequence') {
    stopProgression();
    return;
  }
  if (action === 'clear-progression' || action === 'undo-clear') {
    stopProgression(false);
    if (action === 'clear-progression') {
      clearedProgression = state.selection;
      state.selection = [];
      editingId = null;
      notice('已清空和弦进行。');
    } else if (clearedProgression && !state.selection.length) {
      state.selection = clearedProgression;
      clearedProgression = null;
      notice('已恢复和弦进行。');
    }
    updateProgressCount();
    renderProgression('progress-input');
    return;
  }
  if (action === 'cancel-edit') {
    editingId = null;
    renderProgression();
    return;
  }
  const entry = state.selection[index];
  if (!entry) return;
  if (action === 'play-entry') {
    playSequence(index);
    progressPane.querySelector<HTMLButtonElement>('[data-action="' + action + '"][data-value="' + index + '"]')?.focus({ preventScroll: true });
    return;
  }
  stopProgression(false);
  if (action === 'edit-entry') {
    editingId = entry.id;
    renderProgression('rename-chord');
    return;
  }
  if (action === 'delete-entry') {
    state.selection.splice(index, 1);
    if (editingId === entry.id) editingId = null;
    notice('已移除 ' + entry.symbol + '。');
  }
  updateProgressCount();
  renderProgression();
  if (action === 'delete-entry') {
    const next = Math.min(index, state.selection.length - 1);
    progressPane.querySelector<HTMLButtonElement>('[data-action="play-entry"][data-value="' + next + '"]')?.focus({ preventScroll: true });
    if (next < 0) focusElement('progress-input');
  }
}

function moveProgressEntry(from: number, to: number) {
  if (from === to || !state.selection[from] || to < 0 || to >= state.selection.length) return;
  stopProgression(false);
  const [entry] = state.selection.splice(from, 1);
  state.selection.splice(to, 0, entry);
  notice(entry.symbol + ' 已移至第 ' + (to + 1) + ' 位。');
  renderProgression();
  progressPane.querySelector<HTMLElement>('[data-progress-index="' + to + '"]')?.focus({ preventScroll: true });
}

let drag: { pointer: number; from: number; to: number; row: HTMLElement; target: HTMLElement | null; startX: number; startY: number } | null = null;
progressPane.addEventListener('pointerdown', (event) => {
  const target = event.target as HTMLElement;
  const row = target.closest<HTMLElement>('[data-progress-index]');
  if (!row || target.closest('button, input, select, a') || state.selection.length < 2 || event.button !== 0) return;
  const from = Number(row.dataset.progressIndex);
  drag = { pointer: event.pointerId, from, to: from, row, target: null, startX: event.clientX, startY: event.clientY };
  row.setPointerCapture(event.pointerId);
});

progressPane.addEventListener('pointermove', (event) => {
  if (!drag || event.pointerId !== drag.pointer || Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 5) return;
  const rows = [...progressPane.querySelectorAll<HTMLElement>('[data-progress-index]')];
  const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-progress-index]') ?? rows.reduce((nearest, row) => {
    const distance = (item: HTMLElement) => {
      const rect = item.getBoundingClientRect();
      return Math.hypot(Math.max(rect.left - event.clientX, event.clientX - rect.right, 0), Math.max(rect.top - event.clientY, event.clientY - rect.bottom, 0));
    };
    return distance(row) < distance(nearest) ? row : nearest;
  }, drag.row);
  if (!target) return;
  drag.row.classList.add('dragging');
  drag.target?.classList.remove('drop-before', 'drop-after');
  const bounds = target.getBoundingClientRect();
  const after = event.clientY > bounds.bottom || (event.clientY >= bounds.top && event.clientX >= bounds.left + bounds.width / 2);
  const insertion = Number(target.dataset.progressIndex) + Number(after);
  drag.to = insertion - Number(insertion > drag.from);
  drag.target = target;
  if (drag.to !== drag.from) target.classList.add(after ? 'drop-after' : 'drop-before');
  if (event.clientY > innerHeight - 52) window.scrollBy(0, 18);
  else if (event.clientY < 52) window.scrollBy(0, -18);
});

function endDrag(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.pointer) return;
  const { row, target, from, to } = drag;
  drag = null;
  row.classList.remove('dragging');
  target?.classList.remove('drop-before', 'drop-after');
  if (event.type === 'pointerup') moveProgressEntry(from, to);
}

progressPane.addEventListener('pointerup', endDrag);
progressPane.addEventListener('pointercancel', endDrag);
progressPane.addEventListener('lostpointercapture', endDrag);
progressPane.addEventListener('keydown', (event) => {
  const card = event.target as HTMLElement;
  if (card.dataset.progressIndex === undefined || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
  event.preventDefault();
  const from = Number(card.dataset.progressIndex);
  moveProgressEntry(from, from + (['ArrowUp', 'ArrowLeft'].includes(event.key) ? -1 : 1));
});

function selectVoicing(index: number) {
  if (!voiceResults[index]) return;
  voiceIndex = index;
  voicesVisible = Math.max(voicesVisible, Math.ceil((index + 1) / 18) * 18);
  renderVoices();
  renderBoard();
  moveToVoicing();
}

document.addEventListener('click', (event) => {
  const element = event.target as HTMLElement;
  if (!element.closest('.scroll-picker')) closePickers();
  const target = element.closest<HTMLButtonElement>('[data-action]');
  if (!target || target.disabled) return;
  const { action, value } = target.dataset;
  if (!action) return;
  const index = Number(value);
  switch (action) {
    case 'open-ai': openAiExplanation(); break;
    case 'close-ai': aiDialog.close(); break;
    case 'copy-ai': copyAiExplanation(true); break;
    case 'copy-ai-content': copyAiExplanation(false); break;
    case 'open-filter': {
      const menu = get(target.id + '-list');
      const open = menu.hidden;
      closePickers();
      if (open) {
        menu.hidden = false;
        target.setAttribute('aria-expanded', 'true');
        const selected = menu.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
        if (selected) menu.scrollTop = selected.offsetTop - menu.clientHeight / 2;
      }
      break;
    }
    case 'filter-choice': {
      if (performance.now() - lastPickerDrag < 240) break;
      const picker = target.closest<HTMLElement>('[data-picker]');
      if (!picker?.dataset.picker) break;
      const id = picker.dataset.picker;
      closePickers();
      updateFilter(id, value ?? '');
      break;
    }
    case 'label-mode':
      state.movableDo = !state.movableDo;
      persist();
      renderBoard();
      if (state.movableDo && !currentKey()) {
        get('shared-key').scrollIntoView({ block: 'nearest' });
        focusElement(!state.keyTonic ? 'key-tonic' : 'key-mode');
      } else get('board-voicing-nav').querySelector<HTMLButtonElement>('[data-action="label-mode"]')?.focus({ preventScroll: true });
      break;
    case 'toggle-overlay':
      showAllTones = !showAllTones;
      renderBoard();
      get('board-voicing-nav').querySelector<HTMLButtonElement>('[data-action="toggle-overlay"]')?.focus({ preventScroll: true });
      break;
    case 'open-tuning': openTuning(); break;
    case 'close-tuning': tuningDialog.close(); break;
    case 'standard-tuning':
      standardTuning.forEach((midi, stringIndex) => { get<HTMLInputElement>('string-' + stringIndex).value = noteName(midi); });
      get('tuning-error').textContent = '';
      break;
    case 'mute':
      state.muted = !state.muted;
      audio.setLevel(state.volume, state.muted);
      get('sound-label').textContent = state.muted ? '已静音' : '声音开启';
      target.setAttribute('aria-pressed', String(state.muted));
      persist();
      break;
    case 'jump': jump(index); break;
    case 'clear-board':
      state.picked = emptyFrets();
      updateIdentification();
      renderIdentify();
      renderBoard(true);
      break;
    case 'fret': {
      const stringIndex = Number(target.dataset.string);
      const fret = Number(target.dataset.fret);
      focusCell = [stringIndex, fret];
      const midi = boardModel().tuning[stringIndex] + fret;
      void play([midi], undefined, [stringIndex]);
      if (screen === 'identify') {
        state.picked[stringIndex] = state.picked[stringIndex] === fret ? null : fret;
        updateIdentification();
        renderIdentify();
        renderBoard(true);
      } else {
        board.querySelector('button[tabindex="0"]')?.setAttribute('tabindex', '-1');
        target.tabIndex = 0;
        target.classList.add('is-sounding');
        window.setTimeout(() => target.classList.remove('is-sounding'), 250);
      }
      break;
    }
    case 'candidate':
      candidateIndex = index;
      renderIdentify();
      renderBoard();
      results.querySelector<HTMLButtonElement>('[data-action="candidate"][data-value="' + index + '"]')?.focus({ preventScroll: true });
      break;
    case 'candidate-more':
      showCandidates = !showCandidates;
      if (!showCandidates && candidateIndex > 4) candidateIndex = 0;
      renderIdentify();
      renderBoard();
      results.querySelector<HTMLButtonElement>('[data-action="candidate-more"]')?.focus();
      break;
    case 'voicing':
      selectVoicing(index);
      results.querySelector<HTMLButtonElement>('[data-action="voicing"][data-value="' + index + '"]')?.focus({ preventScroll: true });
      break;
    case 'more-voices': {
      const firstNew = voicesVisible;
      voicesVisible += 18;
      renderVoices();
      results.querySelector<HTMLButtonElement>('[data-action="voicing"][data-value="' + firstNew + '"]')?.focus();
      break;
    }
    case 'retry-voices':
      lastQuery = '';
      requestVoices();
      renderVoices();
      break;
    case 'strum':
    case 'pick': {
      const { picked, tuning } = boardModel();
      void play(frettedNotes(picked, tuning), action === 'pick' ? 0.32 : 0.04, soundingStrings(picked));
      break;
    }
    case 'add-current': {
      const model = boardModel();
      if (!model.chord) break;
      addProgression(model.chord, model.picked, model.tuning);
      showAddFeedback(model.chord.symbol);
      break;
    }
    default: progressionClick(action, index);
  }
});

board.addEventListener('keydown', (event) => {
  const target = event.target as HTMLButtonElement;
  const { string, fret } = target.dataset;
  if (string === undefined || fret === undefined) return;
  let stringIndex = Number(string);
  let number = Number(fret);
  switch (event.key) {
    case 'ArrowUp': stringIndex++; break;
    case 'ArrowDown': stringIndex--; break;
    case 'ArrowLeft': number--; break;
    case 'ArrowRight': number++; break;
    case 'Home': number = 0; break;
    case 'End': number = 24; break;
    default: return;
  }
  event.preventDefault();
  focusCell = [Math.max(0, Math.min(5, stringIndex)), Math.max(0, Math.min(24, number))];
  const next = cellAt(...focusCell);
  if (next) {
    target.tabIndex = -1;
    next.tabIndex = 0;
    next.focus({ preventScroll: true });
    const viewport = get('fret-scroll').getBoundingClientRect();
    const cellBounds = next.getBoundingClientRect();
    const label = board.querySelector('.string-label')?.getBoundingClientRect();
    if (cellBounds.left < (label?.right ?? viewport.left) || cellBounds.right > viewport.right) jump(focusCell[1]);
  }
});

window.addEventListener('hashchange', () => {
  const next = currentScreen();
  if (next === screen) return;
  stopProgression(false);
  screen = next;
  if (screen === 'explore') resetExplore();
  notice('');
  renderAll();
  window.scrollTo(0, 0);
  jump(0);
  if (screen === 'explore') moveToVoicing();
});

window.addEventListener('pagehide', () => stopProgression(false));
window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return;
  // A browser back/forward restoration can reuse the old document instead of reloading it.
  stopProgression(false);
  if (aiDialog.open) aiDialog.close();
  if (tuningDialog.open) tuningDialog.close();
  state.picked = emptyFrets();
  state.selection = [];
  draft = '';
  progressError = '';
  editingId = null;
  clearedProgression = null;
  analysisOverride = null;
  analysisOverrideOpen = false;
  analysisExpanded = false;
  cachedAnalysis = '';
  analysisIndex = 0;
  nextEntryId = 1;
  focusCell = [5, 0];
  resetExplore();
  job++;
  lastQuery = '';
  window.clearTimeout(feedbackTimer);
  lastAdded = '';
  get('add-feedback').textContent = '';
  notice('');
  updateIdentification();
  renderAll();
  window.scrollTo(0, 0);
  jump(0);
});

get('workspace').before(progressPane);
updateIdentification();
renderAll();


