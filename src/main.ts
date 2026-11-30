import { setLanguage, staticTranslations, t, type Language } from './i18n.ts';
import './app.css';
import { GuitarAudio } from './audio.ts';
import { analyzeProgression, guideMotion, namedPlayback, normalizeKeyTonic, rankKeyCandidates, sharedTones, type KeyResult } from './harmony.ts';
import { progressionPrompt, summarizeProgression } from './progression-detail.ts';
import { meters, rhythmNotation, rhythms, rhythmTiming, type Meter } from './practice.ts';
import { loadState, saveState, type ProgressEntry } from './state.ts';
import { ascii, catalog, chordAtDegree, chroma, families, familyLabel, frettedNotes, identify, keyLabel, makeChord, matchLabel, midiOf, modes, noteName, parseChord, pitch, pitchNames, pretty, scaleNotes, spellTone, standardTuning, type Candidate, type Chord, type Key } from './theory.ts';
import { button, candidateList, chordDiagram, escapeHtml as h, formulaStrip, fretboard, harmonyDetail, option, scrollPicker, select, stringLabel, voicingList } from './view.ts';
import { representativeFingering, voicingSearch, type Frets, type SearchOptions, type Voicing } from './voicings.ts';

const screens = {
  identify: () => [t('识别和弦', 'Identify chords'), t('点出你弹的音，查看和弦名称、构成音和调性解释。', 'Select the notes you play to see chord names, chord tones, and their relationship to a key.')],
  explore: () => [t('探索和弦', 'Explore chords'), t('按调内级数或根音与类型找按法，查看和弦音在指板上的位置。', 'Find voicings by scale degree or by root and type, and see where chord tones lie on the fretboard.')],
  progression: () => [t('分析和弦进行', 'Analyze progressions'), t('输入或组合几个和弦，查看调性候选、级数和每一步的声响关系。', 'Enter or build a chord progression to compare likely keys, Roman numerals, and how the chords connect.')],
};
type Screen = keyof typeof screens;
const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const state = loadState();
const renderStaticCopy = staticTranslations();
setLanguage(state.language);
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
let progressError: string[] | null = null;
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
  if (!saveState(state)) notice(t('浏览器暂时无法保存草稿。本页仍可继续使用。', 'Your browser could not save preferences. You can keep using this page.'));
}

function updateProgressCount() {
  const count = get('progress-count');
  count.textContent = String(state.selection.length);
  count.hidden = !state.selection.length;
}

function showAddFeedback(symbol: string) {
  lastAdded = symbol;
  updateProgressCount();
  renderAddFeedback();
  const add = get('board-selection').querySelector<HTMLButtonElement>('[data-action="add-current"]');
  if (add) {
    add.textContent = t('✓ 已加入', '✓ Added');
    add.classList.add('is-added');
  }
  window.clearTimeout(feedbackTimer);
  feedbackTimer = window.setTimeout(() => {
    lastAdded = '';
    get('add-feedback').textContent = '';
    const current = get('board-selection').querySelector<HTMLButtonElement>('[data-action="add-current"]');
    if (current) {
      current.textContent = t('加入进行', 'Add to progression');
      current.classList.remove('is-added');
    }
  }, 2800);
}

function renderAddFeedback() {
  const count = state.selection.length;
  get('add-feedback').textContent = lastAdded ?
    t(`${lastAdded} 已加入进行。当前共有 ${count} 个和弦。`, `${lastAdded} added to the progression. Chords: ${count}.`) : '';
}

function renderLanguage() {
  renderStaticCopy();
  const button = get('language-button');
  button.textContent = t('English', '中文');
  button.lang = t('en', 'zh-CN');
  renderBoardTools();
}

function switchLanguage() {
  const editing = get<HTMLInputElement>('rename-chord');
  state.language = state.language === 'en' ? 'zh-CN' : 'en';
  setLanguage(state.language);
  notice('');
  persist();
  renderLanguage();
  updateIdentification(false);
  renderAll();
  const replacement = get<HTMLInputElement>('rename-chord');
  if (editing && replacement) replacement.value = editing.value;
  renderAddFeedback();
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
  const switches = [button('label-mode', t('首调音名', 'Scale degrees'), { pressed: state.movableDo, className: 'quiet', aria: t('首调音名', 'Scale degrees') })];
  if (screen === 'explore') switches.push(button('toggle-overlay', t('显示所有和弦音', 'Show all chord tones'), { disabled: !model.chord, pressed: showAllTones, className: 'quiet' }));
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
  const displayed = notes.length ? t('<div class="chips" aria-label="已选音">', '<div class="chips" aria-label="Selected notes">') + chips + '</div>' :
    status(screen === 'identify' ? t('点击品格开始标记。', 'Tap a fret to select a note.') : model.chord ? t('选择一张和弦图，在指板上查看对应按法。', 'Choose a chord diagram to see the corresponding voicing.') : t('先选择调内级数或和弦根音。', 'Choose a scale degree or chord root first.'));
  const actions = [
    screen === 'identify' ? button('clear-board', t('清空', 'Clear'), { disabled: !notes.length, className: 'quiet' }) : '',
    button('strum', t('扫弦', 'Strum'), { disabled: !notes.length, className: 'quiet' }),
    button('pick', t('逐音试听', 'Play note by note'), { disabled: !notes.length, className: 'quiet' }),
    button('add-current', lastAdded ? t('✓ 已加入', '✓ Added') : t('加入进行', 'Add to progression'), { disabled: !chosen, className: lastAdded ? 'primary is-added' : 'primary' }),
  ].join('');
  get('board-selection').innerHTML = displayed + group(actions);
  get('board-hint').textContent = model.solfege ? keyLabel(model.solfege) + t('，1 = ', ', 1 = ') + pretty(model.solfege.tonic) :
    state.movableDo ? t('选定主音和调式后，指板会显示首调音级。', 'Choose a tonic and mode to show movable scale degrees.') :
    screen === 'identify' ? t('每根弦可标记一个音，再点一次即可取消。', 'Select one note per string. Tap it again to deselect.') : t('点击任意弦位可试听。', 'Tap any string and fret to hear the note.');
  get('overlay-legend').hidden = !model.overlay;
  get('outside-legend').hidden = !model.overlay || !keyHasOutsideTones(model.chord, model.key);
}

function renderBoardTools() {
  get('board-tools').innerHTML = t('<div class="jump-group"><span class="jump-label">跳到品位</span>', '<div class="jump-group"><span class="jump-label">Jump to fret</span>') +
  [0, 5, 12, 17, 24].map((value) => button('jump', String(value), { value, aria: t('跳到 ', 'Jump to fret ') + value + t(' 品', '') })).join('') +
  t('</div><div class="legend" aria-label="指板图例">', '</div><div class="legend" aria-label="Fretboard legend">') +
  t('<span><i class="root-legend"></i>所选根音</span><span><i class="bass-legend"></i>最低音</span>', '<span><i class="root-legend"></i>Selected root</span><span><i class="bass-legend"></i>Bass note</span>') +
  t('<span><i class="root-bass-legend"></i>根音兼最低音</span><span><i class="tone-legend"></i>已选和弦音</span>', '<span><i class="root-bass-legend"></i>Root and bass</span><span><i class="tone-legend"></i>Selected chord tone</span>') +
  t('<span><i class="other-legend"></i>待识别或额外音</span><span id="overlay-legend" hidden><i class="available-legend"></i>其他可用和弦音</span>', '<span><i class="other-legend"></i>Unidentified or extra note</span><span id="overlay-legend" hidden><i class="available-legend"></i>Other chord tones</span>') +
  t('<span id="outside-legend" hidden><i class="outside-legend"></i>调外和弦音</span></div>', '<span id="outside-legend" hidden><i class="outside-legend"></i>Out-of-key chord tone</span></div>');
}

const namedRoots = [...pitchNames.map(ascii), 'C#', 'D#', 'Gb', 'G#', 'A#', 'Cb', 'B#', 'E#', 'Fb'];
const tonicOptions = (tonic: string | null, empty: string) => option('', empty, !tonic) +
  [...new Set(tonic ? [...namedRoots, tonic] : namedRoots)].map((choice) => option(choice, pretty(choice), choice === tonic)).join('');
const modeOptions = (mode: string | null) => (!mode ? option('', t('未指定', 'Unspecified'), true) : '') +
  modes.map((choice) => option(choice.id, choice.id === 'major' ? t('自然大调', 'Natural major') : choice.label, choice.id === mode)).join('');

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
  section.innerHTML = t('<h2 class="shared-key-heading">调性辅助</h2>', '<h2 class="shared-key-heading">Key context</h2>') +
    '<div class="context-selects">' + select('key-tonic', t('主音', 'Tonic'), tonicOptions(tonic, t('未指定', 'Unspecified'))) + select('key-mode', t('调式', 'Mode'), modeOptions(mode), !tonic) + '</div>';
}

function renderExploreControls() {
  const key = currentKey();
  const scale = key ? scaleNotes(key) : [];
  const scaleChoices = key ? t('<optgroup label="当前调式的级数">', '<optgroup label="Scale degrees in the current mode">') + scale.map((name, index) =>
    option('degree:' + (index + 1), (index + 1) + t(' 级 · ', ' · ') + pretty(name), exploreSource === 'degree:' + (index + 1))).join('') + '</optgroup>' : '';
  const roots = [...new Set([...namedRoots, ...scale])];
  const rootChoices = t('<optgroup label="和弦根音">', '<optgroup label="Chord roots">') + roots.map((root) => option('root:' + root, pretty(root), exploreSource === 'root:' + root)).join('') + '</optgroup>';
  const currentRoot = explorationRoot();
  const degreeSource = exploreSource.startsWith('degree:');
  const availableFamilies = (degreeSource ? option('调内叠置', t('调内三／七和弦', 'Diatonic triads and sevenths'), exploreFamily === '调内叠置') : '') +
    families.map((family) => option(family, familyLabel(family), exploreFamily === family)).join('');
  const chordTypes = !currentRoot || !exploreFamily ? '' : exploreFamily === '调内叠置' ?
    option('scale:3', t('调内三和弦', 'Diatonic triad'), exploreType === 'scale:3') + option('scale:4', t('调内七和弦', 'Diatonic seventh chord'), exploreType === 'scale:4') : catalogOptions(currentRoot);
  controls.innerHTML = '<div class="wrap-optional">' +
    select('explore-source', t('级数或根音', 'Scale degree or root'), option('', t('请选择', 'Choose'), !exploreSource) + scaleChoices + rootChoices) +
    select('explore-family', t('和弦类别', 'Chord family'), option('', t('请选择', 'Choose'), !exploreFamily) + availableFamilies, !currentRoot) +
    select('explore-type', t('和弦类型', 'Chord type'), option('', t('请选择', 'Choose'), !exploreType) + chordTypes, !currentRoot || !exploreFamily) + '</div>' +
    (!key ? t('<p class="explore-guide">选定主音与调式后，还能按调内级数选择。</p>', '<p class="explore-guide">Choose a tonic and mode to explore chords by scale degree.</p>') : '');
}

function catalogOptions(root: string) {
  return catalog.filter((formula) => formula.family === exploreFamily)
    .map((formula) => option('type:' + formula.suffix, makeChord(root, formula).symbol, exploreType === 'type:' + formula.suffix)).join('') +
    (exploreFamily === '变化和弦' ? option('type:7alt', pretty(root) + t('7alt（♭9、♯5 示例）', '7alt (♭9, ♯5 example)'), exploreType === 'type:7alt') : '');
}

function explorationRoot() {
  const [source, value] = exploreSource.split(':');
  const key = currentKey();
  return source === 'degree' && key ? scaleNotes(key)[Number(value) - 1] : source === 'root' ? value : '';
}

function renderHeader() {
  const [title, description] = screens[screen]();
  get('page-title').textContent = title;
  get('page-description').textContent = description;
  for (const tab of get('mode-tabs').querySelectorAll('a')) {
    if (tab.hash === '#' + screen) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  updateProgressCount();
  get('tuning-label').textContent = state.tuning.every((note, index) => note === standardTuning[index]) ? t('标准', 'Standard') : t('自定义', 'Custom');
  get('sound-label').textContent = state.muted ? t('已静音', 'Muted') : t('声音开启', 'Sound on');
  get('sound-button').setAttribute('aria-pressed', String(state.muted));
  renderKeyControls();
  controls.hidden = screen !== 'explore';
  if (screen === 'explore') renderExploreControls();
}

function filterPanel(chord: Chord | null) {
  const bassOptions = option('root', t('原位', 'Root position'), inversion === 'root') + option('', t('所有转位', 'All inversions'), inversion === '') +
    (chord?.tones.slice(1).map((tone, index) => option(tone.pc, t(`第 ${index + 1} 转位（${tone.degree}音）`, `Inversion ${index + 1} (${tone.degree} in bass)`), String(tone.pc) === inversion)).join('') ?? '');
  const positions = [{ value: '', text: t('全部把位', 'All positions') }, { value: '0', text: t('开放（0–4 品）', 'Open (frets 0–4)') },
    ...Array.from({ length: 24 }, (_, index) => ({ value: String(index + 1), text: t(`第 ${index + 1} 把位`, `Position ${index + 1}`) }))];
  const strings = [{ value: '', text: t('任意弦', 'Any string') }, ...Array.from({ length: 6 }, (_, index) => ({ value: String(index), text: stringLabel(index) }))];
  return t('<div class="filter-line" aria-label="筛选按法">', '<div class="filter-line" aria-label="Filter voicings">') + scrollPicker('position', t('把位', 'Position'), positions, String(filters.position ?? '')) +
    scrollPicker('root-string', t('根音弦', 'Root string'), strings, String(filters.rootString ?? '')) + select('inversion', t('转位', 'Inversion'), bassOptions) + '</div>';
}

function renderIdentify() {
  const item = candidates[candidateIndex];
  const notes = frettedNotes(state.picked, state.tuning);
  const count = new Set(notes.map(chroma)).size;
  if (!item) {
    const reason = count < 2 ? t('至少选择两个不同的音名。', 'Select at least two distinct pitch classes.') : t('这些音暂未匹配到词典里的和弦，可试着改变一个音。', 'These notes do not match a chord in the catalog. Try changing one note.');
    results.innerHTML = t('<h2>识别结果</h2><div class="empty-results"><h3>', '<h2>Chord identification</h2><div class="empty-results"><h3>') + (count < 2 ? t('等待和弦音', 'Waiting for notes') : t('未找到匹配', 'No match')) + '</h3>' + status(reason) + '</div>';
    return;
  }
  const chord = item.chord;
  const lowest = Math.min(...notes);
  results.innerHTML = t('<div class="result-top"><h2>识别结果</h2><span class="result-cap">', '<div class="result-top"><h2>Chord identification</h2><span class="result-cap">') + h((item === candidates[0] ? t('首选 · ', 'Top match · ') : '') + matchLabel(item.match)) +
    '</span></div><div class="chord-hero" aria-live="polite"><strong>' + h(chord.symbol) + t('</strong></div><p class="result-detail">最低音 ', '</strong></div><p class="result-detail">Bass: ') +
    h(spellTone(chord, chroma(lowest)) + (Math.floor(lowest / 12) - 1)) + ' · ' + h(familyLabel(chord.formula.family)) + '</p>' +
    formulaStrip(chord, notes) + status(item.reason) + harmonyDetail(chord, currentKey()) + candidateList(candidates, item, showCandidates);
}

function renderVoices(focusId?: string) {
  const chord = selectedChord();
  if (!chord) {
    results.innerHTML = t('<h2>和弦构成与按法</h2>', '<h2>Chord tones and voicings</h2>') + filterPanel(null) + '<div class="empty-results">' + status(t('选择和弦后，这里会显示它的按法。', 'Choose a chord to see its voicings.')) + '</div>';
    if (focusId) focusElement(focusId);
    return;
  }
  const voice = selectedVoicing();
  const descriptors = voice ? t('最低音 ', 'Bass: ') + spellTone(chord, chroma(voice.bass)) + (Math.floor(voice.bass / 12) - 1) +
    ' · ' + voice.fingers + t(' 个手指', ' fingers') + (voice.barre === null ? '' : t(' · 横按 ', ' · Barre at fret ') + voice.barre + t(' 品', '')) +
    (voice.omitted.length ? t(' · 省略 ', ' · Omitted: ') + voice.omitted.join(t('、', ', ')) : '') : '';
  const list = voiceLoading ? status(t('正在搜索符合条件的按法…', 'Searching for matching voicings…')) : voiceError ?
    t('<p class="form-error" role="status">按法搜索未完成。</p>', '<p class="form-error" role="status">The voicing search could not finish.</p>') + button('retry-voices', t('重试', 'Retry'), { className: 'result-action quiet' }) :
    voiceResults.length ? voicingList(voiceResults, voicesVisible, voiceIndex) +
      (voiceResults.length > voicesVisible ? button('more-voices', t('再显示 ', 'Show ') + Math.min(18, voiceResults.length - voicesVisible) + t(' 种', ' more'), { className: 'result-action quiet' }) : '') :
      status(t('这个组合没有可弹按法。可以试试全部把位、任意弦或所有转位。', 'This combination has no playable voicing. Try all positions, any string, or all inversions.'));
  const previous = results.querySelector('.voicing-list')?.scrollTop ?? 0;
  results.innerHTML = t('<div class="result-top"><h2>和弦构成与按法</h2><span class="result-cap">', '<div class="result-top"><h2>Chord tones and voicings</h2><span class="result-cap">') +
    (voiceLoading ? t('搜索中', 'Searching') : voiceResults.length + t(' 种按法', ' voicings')) + '</span></div><div class="chord-hero"><strong>' + h(chord.symbol) +
    '</strong></div><p class="result-detail">' + h(familyLabel(chord.formula.family)) + '</p>' + formulaStrip(chord) +
    (chord.formula.suffix === '7alt' ? status(t('当前按法采用 ♭9、♯5 的变化属和弦。', 'These voicings use an altered dominant chord with ♭9 and ♯5.')) : '') +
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
  return audio.play(notes, spacing, strings, strength).catch(() => notice(t('当前浏览器未能播放录音。可以换用系统浏览器试听。', 'The recording could not play in this browser. Try opening the site in your device browser.')));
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
      return [stringLabel(index) + t(' ', ': ') + noteName(a) + (a === b ? t(' 保持', ' held') : ' → ' + noteName(b))];
    });
    if (movements.length) return t('同弦声部 ', 'Same-string voice motion: ') + movements.join(t('、', ', ')) + t('。', '.');
  }
  const shared = sharedTones(before, after);
  const motion = guideMotion(before, after);
  return [shared.length ? t('共同音 ', 'Common tones: ') + shared.join(t('、', ', ')) + t('。', '.') : '',
    motion.length ? t('可尝试的半音解决 ', 'Possible semitone resolutions: ') + motion.join(t('、', ', ')) + t('。', '.') : ''].filter(Boolean).join(' ');
}

let cachedAnalysis = '';
let analysisLanguage: Language = state.language;
let keyResults: KeyResult[] = [];

function rhythmChoices() {
  const options = (Object.keys(meters) as Meter[]).map((meter) => '<optgroup label="' + h(meters[meter].label) + '">' +
    rhythms.filter((rhythm) => rhythm.meter === meter).map((rhythm) => {
      const notation = rhythmNotation(rhythm).map((beat) => beat.map(({ glyph, direction }) => glyph +
        (direction === 'D' ? '↓' : direction === 'U' ? '↑' : '')).join('')).join(' ');
      return option(rhythm.id, rhythm.meter + ' ' + notation + ' ' + rhythm.label, rhythm.id === state.rhythm);
    }).join('') + '</optgroup>').join('');
  return '<div class="rhythm-controls"><label class="field" for="tempo">BPM<input id="tempo" type="number" min="40" max="220" step="1" value="' + state.bpm +
    '"' + (state.meter === '6/8' ? t(' title="BPM 按附点四分音符计"', ' title="BPM uses dotted quarter notes"') : '') + '></label>' + select('meter', t('拍号与节奏', 'Meter and rhythm'), options) +
    button(playingIndex >= 0 ? 'stop-sequence' : 'play-sequence', playingIndex >= 0 ? t('停止', 'Stop') : t('播放整段', 'Play progression'), { className: 'primary' }) + '</div>';
}

function renderProgression(focusedId?: string) {
  const entries = state.selection;
  const chords = entries.map((entry) => parseChord(entry.symbol)!);
  const key = analysisOverride;
  const query = JSON.stringify([entries.map((entry) => entry.symbol), key]);
  if (query !== cachedAnalysis || analysisLanguage !== state.language) {
    if (query !== cachedAnalysis) analysisIndex = 0;
    cachedAnalysis = query;
    analysisLanguage = state.language;
    keyResults = analyzeProgression(chords, key);
  }
  const selected = keyResults[analysisIndex];
  const entriesHtml = entries.map((entry, index) => {
    if (editingId === entry.id) return '<li class="progress-item"><form class="lookup-form" id="rename-form">' +
      t('<label class="field" for="rename-chord">编辑第 ', '<label class="field" for="rename-chord">Edit chord ') + (index + 1) + t(' 个和弦<input id="rename-chord" maxlength="42" required value="', '<input id="rename-chord" maxlength="42" required value="') +
      h(entry.symbol) + t('"></label><button type="submit" class="primary">保存</button>', '"></label><button type="submit" class="primary">Save</button>') + button('cancel-edit', t('取消', 'Cancel')) + '</form></li>';
    const buttons = [
      button('play-entry', t('试听', 'Play'), { value: index, aria: t('试听 ', 'Play ') + entry.symbol }),
      button('edit-entry', t('编辑', 'Edit'), { value: index, aria: t('编辑 ', 'Edit ') + entry.symbol }),
      button('delete-entry', t('移除', 'Remove'), { value: index, aria: t('移除 ', 'Remove ') + entry.symbol }),
    ].join('');
    const { frets } = progressionShape(entry, chords[index]);
    const shape = frets ? '<div class="progress-diagram">' + chordDiagram(frets) + '</div>' : t('<p class="diagram-unavailable">当前调弦无匹配按法</p>', '<p class="diagram-unavailable">No voicing in the current tuning</p>');
    return '<li data-progress-index="' + index + t('" tabindex="0" aria-label="第 ', '" tabindex="0" aria-label="Chord ') + (index + 1) + t(' 个和弦 ', ' ') + h(entry.symbol) +
      (entries.length > 1 ? t('，可拖动或使用方向键排序', ', drag or use the arrow keys to reorder') : '') + '" class="progress-item' + (playingIndex === index ? ' is-current' : '') + '"><div class="progress-item-name">' +
      '<span aria-hidden="true">' + (index + 1) + '</span><b>' + h(entry.symbol) + '</b>' +
      '</div>' + shape + '<div class="row-actions">' + buttons + '</div></li>';
  }).join('');
  const invalidSymbols = progressError?.join(t('、', ', '));
  const error = progressError === null ? '' : invalidSymbols ?
    t(`无法识别 ${invalidSymbols}。请检查后再添加。`, `Unrecognized chord symbols: ${invalidSymbols}. Check the symbols and try again.`) :
    t('请先填写至少一个和弦名。', 'Enter at least one chord symbol.');
  const editor = t('<section class="panel progress-panel"><h2>和弦进行</h2><form id="progress-form"><label class="field" for="progress-input">批量输入和弦名', '<section class="panel progress-panel"><h2>Chord progression</h2><form id="progress-form"><label class="field" for="progress-input">Enter chord symbols') +
    t('<textarea id="progress-input" spellcheck="false" placeholder="用空格或换行分隔和弦" aria-describedby="progress-error"', '<textarea id="progress-input" spellcheck="false" placeholder="Separate chords with spaces or line breaks" aria-describedby="progress-error"') +
    (progressError ? ' aria-invalid="true"' : '') + '>' + h(draft) + '</textarea></label>' +
    '<p class="form-error" id="progress-error" role="status">' + h(error) + '</p>' +
    t('<div class="actions"><button type="submit" class="primary">将输入加入进行</button>', '<div class="actions"><button type="submit" class="primary">Add entered chords</button>') +
    (entries.length ? button('clear-progression', t('清空进行', 'Clear progression'), { className: 'quiet' }) : clearedProgression ? button('undo-clear', t('撤销清空', 'Undo clear'), { className: 'quiet' }) : '') + '</div></form>' +
    (entries.length ? '<ol class="progress-list">' + entriesHtml + '</ol>' +
      t('<div class="result-rule"><h3>节奏试听</h3>', '<div class="result-rule"><h3>Rhythm playback</h3>') + rhythmChoices() + '</div>' :
      '<div class="result-rule">' + status(t('也可以从指板或按法结果加入进行。', 'You can also add chords from the fretboard or the voicing results.')) + '</div>') + '</section>';

  let analysis = t('<h2>进行分析</h2><div class="empty-results">', '<h2>Progression analysis</h2><div class="empty-results">') + status(t('添加两个或更多和弦，查看它们之间的关系。', 'Add two or more chords to see how they relate.')) + '</div>';
  if (selected) {
    const summary = summarizeProgression(chords, selected, keyResults, !!key && analysisIndex === 0);
    const candOptions = rankKeyCandidates(keyResults).map(({ result, index }) => option(index, keyLabel(result.key), analysisIndex === index)).join('');
    const rows = selected.readings.map((item, index) => {
      const motion = index ? voiceDescription(entries[index - 1], entries[index], chords[index - 1], chords[index]) : '';
      return '<li class="harmony-row"><strong>' + h(chords[index].symbol) + '</strong> <b>' + h(item.degree) + '</b> · ' +
        h(item.role) + '<p>' + h(item.explanation) + '</p>' +
        (item.outside.length ? t('<p class="outside-notes">调外音 ', '<p class="outside-notes">Out-of-key notes: ') + h(item.outside.join(t('、', ', '))) + '</p>' : '') +
        (motion ? '<p>' + h(motion) + '</p>' : '') + '</li>';
    }).join('');
    const departures = summary.departures.length ? '<ul class="analysis-evidence source-list">' + summary.departures.map((item) =>
      '<li><strong>' + item.index + '. ' + h(item.symbol) + '</strong> ' + h(item.role) +
      (item.notes.length ? t('，调外音 ', ', out-of-key notes: ') + h(item.notes.join(t('、', ', '))) : '') + '<p>' + h(item.explanation) + '</p></li>').join('') + '</ul>' :
      status(t('当前解释下没有调外音。', 'All notes are in the key for this interpretation.'));
    analysis = t('<div class="result-top"><h2>进行分析</h2><span class="result-cap">', '<div class="result-top"><h2>Progression analysis</h2><span class="result-cap">') + h(summary.confidence) + '</span></div>' +
      '<div class="analysis-summary"><h3 class="analysis-key">' + h(summary.key) + t('</h3><p class="degree-flow" aria-label="级数走向">', '</h3><p class="degree-flow" aria-label="Roman-numeral progression">') + h(summary.direction) + '</p>' +
      (summary.alternatives.length ? t('<p>也可比较 ', '<p>Also consider ') + h(summary.alternatives.join(t('、', ', '))) + '</p>' : '') + '</div>' +
      '<div class="analysis-tonality">' + select('key-candidate', t('候选调性', 'Candidate keys'), candOptions) +
      '<details id="analysis-override"' + (analysisOverrideOpen || key ? ' open' : '') + t('><summary>指定其他调性</summary><div class="context-selects">', '><summary>Choose another key</summary><div class="context-selects">') +
      select('analysis-tonic', t('主音', 'Tonic'), tonicOptions(key?.tonic ?? null, t('自动判断', 'Detect automatically'))) +
      select('analysis-mode', t('调式', 'Mode'), modeOptions(key?.mode ?? null), !key) + '</div></details></div>' +
      t('<h3 class="analysis-heading">为什么这样判断</h3><ul class="analysis-evidence">', '<h3 class="analysis-heading">Evidence for this key</h3><ul class="analysis-evidence">') + summary.evidence.map((line) => '<li>' + h(line) + '</li>').join('') + '</ul>' +
      t('<h3 class="analysis-heading">调外和弦的来源</h3>', '<h3 class="analysis-heading">Sources of out-of-key chords</h3>') + departures +
      '<div class="result-rule">' + group(button('open-ai', t('AI工具帮助详解', 'Explain with AI'), { className: 'primary', disabled: entries.length < 2 })) + '</div>' +
      '<details id="analysis-breakdown"' + (analysisExpanded ? ' open' : '') + t('><summary>逐和弦解释</summary>', '><summary>Chord-by-chord analysis</summary>') +
      '<ol class="analysis-list">' + rows + '</ol></details>';
  }
  progressPane.innerHTML = editor + t('<section class="panel progress-panel" aria-label="进行分析">', '<section class="panel progress-panel" aria-label="Progression analysis">') + analysis + '</section>';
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
  const copied = navigator.clipboard?.writeText(field.value) ?? Promise.reject(new Error(t('剪贴板不可用', 'Clipboard unavailable')));
  if (openChat) window.open('https://chatgpt.com/', '_blank', 'noopener,noreferrer');
  void copied.then(() => {
    get('ai-copy-status').textContent = openChat ? t('已复制，切换到 ChatGPT 后粘贴发送。', 'Copied. Paste it into ChatGPT and send it.') : t('已复制，可粘贴到你常用的 AI 工具。', 'Copied. Paste it into your preferred AI tool.');
  }).catch(() => {
    field.focus();
    field.select();
    get('ai-copy-status').textContent = t('请手动复制选中的内容，再粘贴到 AI 工具。', 'Copy the selected text, then paste it into your AI tool.');
  });
}

function openTuning() {
  get('tuning-fields').innerHTML = state.tuning.map((midi, index) => '<label class="field" for="string-' + index + '">' + stringLabel(index) +
    '<input id="string-' + index + '" value="' + h(noteName(midi)) + '" maxlength="8" required autocomplete="off" aria-describedby="tuning-error"></label>').join('');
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
      progressError = invalid;
      renderProgression('progress-input');
      return;
    }
    stopProgression(false);
    for (const chord of parsed) if (chord) addProgression(chord, null, null);
    draft = '';
    progressError = null;
    renderProgression('progress-input');
  } else if (form.id === 'rename-form') {
    const chord = parseChord(get<HTMLInputElement>('rename-chord').value);
    if (!chord) {
      const input = get<HTMLInputElement>('rename-chord');
      input.setCustomValidity(t('请检查和弦符号，例如 Dm7 或 G7。', 'Check the chord symbol. Try Dm7 or G7.'));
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
      get('tuning-error').textContent = t(`第 ${6 - invalidIndex} 弦需要一个 C0 至 C7 的音高，例如 E2。`,
        `String ${6 - invalidIndex} needs a pitch from C0 to C7, such as E2.`);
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
      notice(t('已清空和弦进行。', 'Progression cleared.'));
    } else if (clearedProgression && !state.selection.length) {
      state.selection = clearedProgression;
      clearedProgression = null;
      notice(t('已恢复和弦进行。', 'Progression restored.'));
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
    notice(t('已移除 ', 'Removed ') + entry.symbol + t('。', '.'));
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
  notice(entry.symbol + t(' 已移至第 ', ' moved to position ') + (to + 1) + t(' 位。', '.'));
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
    case 'language': switchLanguage(); break;
    case 'close-tuning': tuningDialog.close(); break;
    case 'standard-tuning':
      standardTuning.forEach((midi, stringIndex) => { get<HTMLInputElement>('string-' + stringIndex).value = noteName(midi); });
      get('tuning-error').textContent = '';
      break;
    case 'mute':
      state.muted = !state.muted;
      audio.setLevel(state.volume, state.muted);
      get('sound-label').textContent = state.muted ? t('已静音', 'Muted') : t('声音开启', 'Sound on');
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
  progressError = null;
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
renderLanguage();
updateIdentification();
renderAll();


