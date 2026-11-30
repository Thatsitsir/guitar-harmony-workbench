import { guideMotion, localChanges, sharedTones, type KeyResult } from './harmony.ts';
import { keyLabel, pitch, scaleNotes, spellTone, pretty, type Chord } from './theory.ts';

export function summarizeProgression(chords: Chord[], selected: KeyResult, alternatives: KeyResult[], locked: boolean) {
  const key = keyLabel(selected.key);
  const home = pitch(selected.key.tonic);
  const start = chords[0];
  const end = chords[chords.length - 1];
  const supported = selected.readings.filter((reading) => !reading.outside.length && reading.kind === 'diatonic').length;
  const ranked = [...alternatives].sort((a, b) => b.score - a.score);
  const near = ranked.filter((candidate) => candidate !== selected && Math.abs(candidate.score - selected.score) <= 3).slice(0, 3);
  const compatible = chords.length < 3 || near.length > 0;
  const confidence = locked ? '指定调性' : (ranked[0]?.score ?? selected.score) > selected.score + 3 ? '备选调性' : compatible ? '暂定调性' : '较可能的调性';
  const evidence = [];
  const departures = [];
  evidence.push('音阶为 ' + scaleNotes(selected.key).map(pretty).join('、') + '。' + supported + ' / ' + chords.length + ' 个和弦的构成音与低音全部在调内。');
  if (start.rootPc === home && end.rootPc === home && chords.length > 1) {
    evidence.push('从 ' + start.symbol + ' 出发，末尾回到 ' + end.symbol + '，首尾都用 ' + pretty(selected.key.tonic) + ' 作根音。');
  } else if (end.rootPc === home && chords.length > 1) {
    evidence.push('末尾停在 ' + end.symbol + '，其根音是当前候选的主音。');
  } else if (start.rootPc === home && chords.length > 1) {
    evidence.push('开头以 ' + start.symbol + ' 建立可能的中心，末尾没有回到这个主音，可结合下一句判断。');
  }
  evidence.push(...selected.patterns);
  evidence.push(...localChanges(chords, selected.key));
  if (!selected.patterns.length && chords.length > 1) {
    evidence.push('这段里没有清楚的属到主解决，主音主要依据音集和首尾和弦推断。');
  }
  if (compatible && !locked) {
    evidence.push(chords.length < 3 ? '片段较短，补充后续和弦或旋律的落点可区分调性。' : '几个调性能够解释这些和弦，重拍、旋律落音和下一句可帮助区分。');
  }
  for (const [index, reading] of selected.readings.entries()) {
    if (!reading.outside.length && !['applied', 'tritone'].includes(reading.kind)) continue;
    departures.push({
      index: index + 1, symbol: chords[index].symbol, degree: reading.degree,
      role: reading.role, notes: reading.outside, explanation: reading.explanation,
    });
  }
  return {
    key, confidence, evidence, alternatives: near.map(({ key: candidate }) => keyLabel(candidate)),
    direction: selected.readings.map(({ degree }) => degree).join(' → '), departures,
  };
}

export function progressionPrompt(chords: Chord[], selected: KeyResult, candidates: KeyResult[], locked: boolean) {
  const summary = summarizeProgression(chords, selected, candidates, locked);
  const opening = [
    '请用简体中文详细分析这段吉他和弦进行。先用一段话给出整体听感和调性结论，再逐个和弦解释。',
    '和弦进行：' + chords.map(({ symbol }) => symbol).join(' → '),
    (locked ? '我指定的调性：' : '工作台推断的调性：') + summary.key,
    '工作台级数：' + summary.direction,
    ...(summary.alternatives.length ? ['其他候选：' + summary.alternatives.join('、')] : []),
    '当前判断依据：' + summary.evidence.join(' '),
  ];
  const items = chords.map((chord, index) => {
    const item = selected.readings[index];
    const notes = chord.tones.map(({ pc }) => spellTone(chord, pc)).join('、');
    const next = chords[index + 1];
    const common = next ? sharedTones(chord, next) : [];
    const guides = next ? guideMotion(chord, next) : [];
    return (index + 1) + '. ' + chord.symbol + ' [' + notes + ']' + (chord.bass !== null ? '，指定低音 ' + spellTone(chord, chord.bass) : '') +
      '，' + item.degree + ' / ' + item.role + (item.outside.length ? '，调外音 ' + item.outside.join('、') : '') + '。' + item.explanation +
      (common.length ? ' 与下一和弦的共同音 ' + common.join('、') + '。' : '') +
      (guides.length ? ' 可能的半音导向 ' + guides.join('、') + '。' : '');
  });
  return [...opening, '', '逐和弦数据：', ...items, '',
    '请核对这些判断。说明你根据什么区分副属、调式借用、三全音替代和真正转调。对每个调外和弦指出具体变化音、趋向音及解决目标。若有多种解释，给出可区分的听觉或上下文证据。这里只有和弦顺序，省略未提供的旋律、节奏及真实声部。'].join('\n');
}

