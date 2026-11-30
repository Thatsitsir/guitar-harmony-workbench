import { t } from './i18n.ts';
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
  const confidence = locked ? t('指定调性', 'Specified key') : (ranked[0]?.score ?? selected.score) > selected.score + 3 ? t('备选调性', 'Alternative key') : compatible ? t('暂定调性', 'Tentative key') : t('较可能的调性', 'Likely key');
  const evidence = [];
  const departures = [];
  const scale = scaleNotes(selected.key).map(pretty).join(t('、', ', '));
  evidence.push(t(`音阶为 ${scale}。${supported} / ${chords.length} 个和弦的构成音与低音全部在调内。`,
    `Scale: ${scale}. All chord tones and the bass are in key for ${supported} of ${chords.length} chords.`));
  if (start.rootPc === home && end.rootPc === home && chords.length > 1) {
    evidence.push(t('从 ', 'The progression starts on ') + start.symbol + t(' 出发，末尾回到 ', ' and returns to ') + end.symbol + t('，首尾都用 ', '. Both chords have ') + pretty(selected.key.tonic) + t(' 作根音。', ' as their root.'));
  } else if (end.rootPc === home && chords.length > 1) {
    evidence.push(t('末尾停在 ', 'The progression ends on ') + end.symbol + t('，其根音是当前候选的主音。', ', whose root is the tonic of this candidate key.'));
  } else if (start.rootPc === home && chords.length > 1) {
    evidence.push(t('开头以 ', 'The opening chord, ') + start.symbol + t(' 建立可能的中心，末尾没有回到这个主音，可结合下一句判断。', ', establishes a possible center. The ending leaves that center open, so listen to what follows.'));
  }
  evidence.push(...selected.patterns);
  evidence.push(...localChanges(chords, selected.key));
  if (!selected.patterns.length && chords.length > 1) {
    evidence.push(t('这段里没有清楚的属到主解决，主音主要依据音集和首尾和弦推断。', 'The progression has no clear dominant-to-tonic resolution. The pitch collection and the first and last chords give the main clues to the tonic.'));
  }
  if (compatible && !locked) {
    evidence.push(chords.length < 3 ? t('片段较短，补充后续和弦或旋律的落点可区分调性。', 'The excerpt is short. More chords or a melodic landing note could help distinguish the possible keys.') : t('几个调性能够解释这些和弦，重拍、旋律落音和下一句可帮助区分。', 'Several keys fit these chords. Strong beats, melodic landing notes, and the next phrase can help distinguish them.'));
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
    t('请用简体中文详细分析这段吉他和弦进行。先用一段话给出整体听感和调性结论，再逐个和弦解释。', 'Analyze this guitar chord progression in detail in English. Start with a short overview of its sound and likely key, then explain each chord.'),
    t('和弦进行：', 'Chord progression: ') + chords.map(({ symbol }) => symbol).join(' → '),
    (locked ? t('我指定的调性：', 'Key I specified: ') : t('工作台推断的调性：', 'Key inferred by the workbench: ')) + summary.key,
    t('工作台级数：', 'Roman numerals: ') + summary.direction,
    ...(summary.alternatives.length ? [t('其他候选：', 'Other candidates: ') + summary.alternatives.join(t('、', ', '))] : []),
    t('当前判断依据：', 'Current evidence: ') + summary.evidence.join(' '),
  ];
  const items = chords.map((chord, index) => {
    const item = selected.readings[index];
    const notes = chord.tones.map(({ pc }) => spellTone(chord, pc)).join(t('、', ', '));
    const next = chords[index + 1];
    const common = next ? sharedTones(chord, next) : [];
    const guides = next ? guideMotion(chord, next) : [];
    return (index + 1) + '. ' + chord.symbol + ' [' + notes + ']' + (chord.bass !== null ? t('，指定低音 ', ', specified bass ') + spellTone(chord, chord.bass) : '') +
      t('，', ', ') + item.degree + ' / ' + item.role + (item.outside.length ? t('，调外音 ', ', out-of-key notes: ') + item.outside.join(t('、', ', ')) : '') + t('。', '.') + item.explanation +
      (common.length ? t(' 与下一和弦的共同音 ', ' Common tones with the next chord: ') + common.join(t('、', ', ')) + t('。', '.') : '') +
      (guides.length ? t(' 可能的半音导向 ', ' Possible semitone voice leading: ') + guides.join(t('、', ', ')) + t('。', '.') : '');
  });
  return [...opening, '', t('逐和弦数据：', 'Chord-by-chord data:'), ...items, '',
    t('请核对这些判断。说明你根据什么区分副属、调式借用、三全音替代和真正转调。对每个调外和弦指出具体变化音、趋向音及解决目标。若有多种解释，给出可区分的听觉或上下文证据。这里只有和弦顺序，省略未提供的旋律、节奏及真实声部。', 'Check these readings. Explain what distinguishes secondary dominants, modal borrowing, tritone substitutions, and modulation. For each out-of-key chord, identify the altered notes, tendency tones, and resolution target. If several readings fit, describe what the listener or the surrounding music could use to distinguish them. Only the chord sequence was supplied, so leave out claims about an unspecified melody, rhythm, or realized voice leading.')].join('\n');
}

