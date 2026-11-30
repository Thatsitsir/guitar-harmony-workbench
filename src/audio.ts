const sampleStrings = [
  [40, 45, 50, 55, 60], [45, 50, 55, 60, 65], [50, 55, 60, 65, 70],
  [55, 60, 65, 70, 75], [59, 64, 69, 74, 79], [64, 69, 74, 79, 84],
];
const recordings = sampleStrings.map((string, index) => string.map((midi) => ({
  midi, url: import.meta.env.BASE_URL + 'guitar-samples/' + index + '-' + midi + '.mp3',
})));
const allRecordings = recordings.flat();
const warmQueue = sampleStrings[0].flatMap((_, offset) => recordings.map((string) => string[offset]));

function recordingFor(midi: number, stringIndex?: number) {
  const options = (stringIndex === undefined ? null : recordings[stringIndex]) ?? allRecordings;
  return options.reduce((best, sample) => Math.abs(sample.midi - midi) < Math.abs(best.midi - midi) ? sample : best);
}

function engine() {
  return window.AudioContext ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
}

export class GuitarAudio {
  private context: AudioContext | null = null;
  private output: GainNode | null = null;
  private sounds = new Map<number, AudioBuffer>();
  private samples = new Map<string, AudioBuffer>();
  private sampleJobs = new Map<string, Promise<void>>();
  private preloadMedia = new Map<string, HTMLAudioElement>();
  private voices = new Map<AudioBufferSourceNode, GainNode>();
  private strings = new Map<number, AudioBufferSourceNode>();
  private stringRequests = new Map<number, number>();
  private nextRequest = 0;
  private media = new Set<HTMLAudioElement>();
  private stopVersion = 0;
  muted = false;
  volume = 0.65;

  warm() {
    const Offline = window.OfflineAudioContext;
    if (engine() && Offline) {
      try {
        const decoder = new Offline(1, 1, 44100);
        let index = 0;
        const next = async () => {
          while (index < warmQueue.length) {
            const { url } = warmQueue[index++];
            await this.decode(decoder, url);
          }
        };
        for (let channel = 0; channel < 5; channel++) void next();
        return;
      } catch {
        // Playback can decode a requested recording on the interactive context.
      }
    }
    if (!engine()) {
      for (const { url } of warmQueue.slice(0, 6)) {
        const element = new Audio(url);
        element.preload = 'auto';
        this.preloadMedia.set(url, element);
      }
    }
  }

  private async ready() {
    const AudioEngine = engine();
    if (!AudioEngine) throw new Error('浏览器不支持 Web Audio');
    if (!this.context) {
      this.context = new AudioEngine({ latencyHint: 'interactive' });
      this.output = this.context.createGain();
      this.output.connect(this.context.destination);
    }
    if (this.context.state !== 'running') await this.context.resume();
    return this.context;
  }

  private createSound(context: AudioContext, midi: number) {
    const frequency = 440 * 2 ** ((midi - 69) / 12);
    const period = Math.max(2, Math.round(context.sampleRate / frequency));
    const buffer = context.createBuffer(1, Math.floor(context.sampleRate * 1.7), context.sampleRate);
    const samples = buffer.getChannelData(0);
    const angle = 2 * Math.PI * frequency / context.sampleRate;
    const decay = Math.max(0.23, 0.62 - (midi - 40) * 0.004);
    for (let index = 0; index < samples.length; index++) {
      const time = index / context.sampleRate;
      const attack = Math.min(1, index / 75);
      const tail = Math.exp(-time / decay) * Math.min(1, (samples.length - index) / 1800);
      const transient = index < period * 4 ? (Math.random() - 0.5) * Math.exp(-time * 180) * 0.15 : 0;
      samples[index] = attack * tail * (Math.sin(index * angle) * 0.45 +
        Math.sin(index * angle * 2) * 0.27 * Math.exp(-time * 4) +
        Math.sin(index * angle * 3) * 0.12 * Math.exp(-time * 8) +
        Math.sin(index * angle * 5) * 0.06 * Math.exp(-time * 16) + transient);
    }
    this.sounds.set(midi, buffer);
    return buffer;
  }

  private decode(context: BaseAudioContext, url: string) {
    if (this.samples.has(url)) return Promise.resolve();
    let job = this.sampleJobs.get(url);
    if (!job) {
      job = fetch(url).then((response) => {
        if (!response.ok) throw new Error('录音加载失败');
        return response.arrayBuffer();
      }).then((buffer) => context.decodeAudioData(buffer)).then((sample) => {
        this.samples.set(url, sample);
      }).catch(() => {}).finally(() => {
        this.sampleJobs.delete(url);
      });
      this.sampleJobs.set(url, job);
    }
    return job;
  }

  private playMedia(notes: number[], stringIndices: number[]) {
    return Promise.all(notes.map((midi, index) => {
      const sample = recordingFor(midi, stringIndices[index]);
      const warm = this.preloadMedia.get(sample.url);
      const element = warm && !this.media.has(warm) ? warm : new Audio(sample.url);
      if (element.readyState > 0) element.currentTime = 0;
      element.preservesPitch = false;
      element.volume = Math.min(1, this.volume / Math.sqrt(notes.length));
      element.playbackRate = 2 ** ((midi - sample.midi) / 12);
      this.media.add(element);
      element.addEventListener('ended', () => this.media.delete(element), { once: true });
      return element.play().catch((error: unknown) => {
        this.media.delete(element);
        throw error;
      });
    }));
  }

  async play(notes: number[], spacing = 0.045, stringIndices: number[] = [], strength = 1) {
    if (this.muted || !notes.length) return;
    if (!engine()) {
      await this.playMedia(notes, stringIndices);
      return;
    }
    const version = this.stopVersion;
    const request = ++this.nextRequest;
    for (const string of stringIndices) this.stringRequests.set(string, request);
    const context = this.context?.state === 'running' ? this.context : await this.ready();
    if (this.muted || !this.output || version !== this.stopVersion) return;
    const voices = notes.map((midi, index) => {
      const string = stringIndices[index];
      const sample = recordingFor(midi, string);
      const recording = this.samples.get(sample.url);
      if (recording) return { buffer: recording, rate: 2 ** ((midi - sample.midi) / 12), string, recorded: true };
      void this.decode(context, sample.url);
      return { buffer: this.sounds.get(midi) ?? this.createSound(context, midi), rate: 1, string, recorded: false };
    });
    this.setLevel(this.volume, this.muted);
    const start = context.currentTime + 0.003;
    for (const [index, voice] of voices.entries()) {
      if (voice.string !== undefined && this.stringRequests.get(voice.string) !== request) continue;
      const source = context.createBufferSource();
      const envelope = context.createGain();
      envelope.gain.value = strength * (voice.recorded ? 1.4 : 0.9) / Math.sqrt(notes.length) * (1 - 0.035 * index);
      source.buffer = voice.buffer;
      source.playbackRate.value = voice.rate;
      source.connect(envelope).connect(this.output);
      const time = start + index * spacing;
      if (voice.string !== undefined) {
        const previous = this.strings.get(voice.string);
        const priorGain = previous && this.voices.get(previous);
        if (previous && priorGain) {
          priorGain.gain.setTargetAtTime(0, time, 0.008);
          previous.stop(time + 0.045);
        }
        this.strings.set(voice.string, source);
      }
      this.voices.set(source, envelope);
      source.onended = () => {
        source.disconnect();
        envelope.disconnect();
        this.voices.delete(source);
        if (voice.string !== undefined && this.strings.get(voice.string) === source) this.strings.delete(voice.string);
      };
      source.start(time);
    }
  }

  setLevel(volume: number, muted: boolean) {
    this.volume = volume;
    this.muted = muted;
    if (this.output && this.context) {
      this.output.gain.setTargetAtTime(muted ? 0 : volume, this.context.currentTime, 0.01);
    }
    for (const element of this.media) element.muted = muted;
  }

  stop() {
    this.stopVersion++;
    for (const source of this.voices.keys()) source.stop();
    this.voices.clear();
    this.strings.clear();
    for (const element of this.media) element.pause();
    this.media.clear();
  }
}

