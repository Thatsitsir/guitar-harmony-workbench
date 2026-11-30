# 吉他乐理工作台 · Guitar Harmony Workbench

[在线使用 · Open the app](https://thatsitsir.github.io/guitar-harmony-workbench/)

面向吉他练习和创作的浏览器工具。用同一块可发声的六弦指板辨认你弹出的和弦、比较不同按法，再把喜欢的和弦放进进行里试听和分析。支持触控、自定义调弦、固定音名和数字首调。

A browser-based tool for guitar practice and songwriting. Use a playable six-string fretboard to identify the chords you play, compare voicings, and listen to and analyze the progressions you build. Supports touch input, custom tunings, fixed note names, and movable scale degrees.

## 功能 · Features

- **识别和弦 · Identify chords**  
  点选琴弦和品格即可试听，查看最可能的和弦、其他合理候选及每个音的和弦角色。选择主音和调式后，还能查看级数与调外和弦的可能来源。  
  Tap strings and frets to hear notes and see the most likely chord, plausible alternatives, and each note’s role. Set a tonic and mode to see scale degrees and possible explanations for out-of-key chords.
- **探索和弦 · Explore voicings**  
  按调内级数，或按根音和和弦类型选和弦。可按把位、根音弦和转位筛选，查看和弦图以及整个指板上的对应音位。  
  Choose a chord by its scale degree, or by root and chord type. Filter by fret position, root string, and inversion, then compare chord diagrams and see matching notes across the fretboard.
- **分析进行 · Analyze progressions**  
  批量输入和弦名，或从指板加入具体按法。可拖动排序，用自选速度和扫弦节奏试听，比较可能的调性、级数走向，以及借用和弦和副属和弦等常见和声手法。  
  Enter chord symbols in bulk or add specific voicings from the fretboard. Drag to reorder chords, listen at your chosen tempo and strumming pattern, and compare likely keys, Roman-numeral progressions, and devices such as borrowed chords and secondary dominants.

点击页眉中的 **English** 或 **中文** 切换界面语言。语言、调弦和音量偏好保存在当前浏览器，切换语言时保留已选音和正在编辑的和弦进行。重新打开网页时，指板和进行列表从空白开始。  
Use **English** or **中文** in the header to switch languages. The browser remembers your language, tuning, and volume. Switching languages keeps your selected notes and current progression. The fretboard and progression start empty when you reopen the page.

## 本地运行 · Run locally

需要 Node.js 22.18+ 或 24 和 pnpm 11。  
Requires Node.js 22.18+ or 24 and pnpm 11.

```sh
pnpm install --frozen-lockfile
pnpm dev
pnpm test
pnpm build
```

构建在 `dist/` 生成静态站点。`pnpm preview` 可在本地预览构建输出。  
The build writes the static site to `dist/`. Run `pnpm preview` to preview it locally.

## 分析约定 · Analysis conventions

- 级数的升降记号以同主音大调为基准。例如自然小调的第三度使用 `♭III`。斜线后的数字表示实际低音相对于和弦根音的音级。非和弦低音保留音名。  
  Roman-numeral accidentals are relative to the parallel major scale. For example, natural minor uses `♭III` for the third degree. A number after a slash shows the bass note’s degree relative to the chord root. A non-chord bass keeps its note name.
- 识别先比较完整音组，再考虑允许的省音和额外低音。同音异名、转位和调性上下文可能支持多种解释。  
  Identification ranks exact pitch collections first, then considers allowed omissions and extra bass notes. Enharmonic spellings, inversions, and key context can support more than one reading.
- 按法搜索列出指定品区内符合模型的所有手型。模型允许四指与最多一道连续横按，按弦品号差最多 4，空弦不计。所选根音弦须弹到根音。转位与斜线低音按实际最低音判断。  
  Voicing search lists every shape within the selected fret range that fits the model. It allows up to four fingers and one continuous barre, with a difference of at most four frets between fretted notes. Open strings do not count toward the span. The selected root string must play the root. The actual lowest pitch determines the inversion and slash bass.
- 指板支持固定音名和数字首调。所选主音为 `1`，以同主音大调为基准标记升降音级。进行页以和弦图展示按法，每个和弦播放一小节，支持 4/4、3/4、6/8 拍号。6/8 的 BPM 按附点四分音符计。  
  The fretboard shows fixed note names or movable scale-degree numbers. The chosen tonic is `1`, and accidentals are relative to the parallel major scale. The progression view uses chord diagrams and plays one bar per chord in 4/4, 3/4, or 6/8. In 6/8, BPM is counted in dotted quarter notes.
- 浏览器提前加载钢弦原声吉他录音。点击时优先使用已准备好的采样，采样尚未加载或解码时立即使用本地合成音。具体指法对应琴弦和实际八度。  
  The browser preloads steel-string acoustic guitar recordings. A tap plays the recording when ready and falls back immediately to synthesized sound while it loads or decodes. Playback follows the strings and octaves of the selected fingering.
- 进行分析根据和弦及其上下文生成。AI 入口会整理当前结论和逐和弦资料，供你复制到 ChatGPT 或常用的 AI 工具。  
  Progression analysis uses the chords and their context. The AI dialog prepares the current interpretation and chord-by-chord data for you to copy into ChatGPT or another AI tool.

音名、音程和基础和弦数据来自 [Tonal](https://github.com/tonaljs/tonal)。功能和声规则参考 [Music Theory for the 21st-Century Classroom](https://musictheory.pugetsound.edu/mt21c/)。

Note names, intervals, and basic chord data come from [Tonal](https://github.com/tonaljs/tonal). The functional harmony rules draw on [Music Theory for the 21st-Century Classroom](https://musictheory.pugetsound.edu/mt21c/).

## 许可证 · License

项目源码按 [MIT 许可证](LICENSE) 发布。  
The project’s source code is released under the [MIT License](LICENSE).

`public/guitar-samples/` 中的原声吉他采样来自 [Meta Open Sound 的 Meta Steel Guitar](https://github.com/facebookincubator/Meta-open-sound/tree/main/systems/instruments/meta-steel-guitar)，沿用 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)。本项目使用中等力度采样并裁剪、转码为 MP3。  
The recordings in `public/guitar-samples/` come from [Meta Open Sound’s Meta Steel Guitar](https://github.com/facebookincubator/Meta-open-sound/tree/main/systems/instruments/meta-steel-guitar) and retain their [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) dedication. This project trims the medium-velocity samples and transcodes them to MP3.
