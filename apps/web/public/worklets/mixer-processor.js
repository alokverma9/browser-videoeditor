/**
 * FrameForge AudioWorkletProcessor: mixes scheduled PCM buffers and reports
 * sample-accurate master clock position back to the main thread.
 */
class FrameForgeMixerProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.playing = false;
    this.playbackRate = 1;
    this.currentSample = 0;
    this.clips = [];

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "play") {
        this.playing = true;
        this.playbackRate = typeof msg.rate === "number" ? msg.rate : 1;
      } else if (msg.type === "pause") {
        this.playing = false;
      } else if (msg.type === "seek") {
        this.currentSample = typeof msg.sample === "number" ? Math.max(0, msg.sample) : 0;
      } else if (msg.type === "set-clips") {
        this.clips = Array.isArray(msg.clips) ? msg.clips : [];
      }
    };
  }

  process(_inputs, outputs) {
    const output = outputs[0];
    if (!output || output.length === 0) return true;
    const outL = output[0];
    const outR = output[1] ?? outL;
    const blockSize = outL.length;

    outL.fill(0);
    if (outR !== outL) outR.fill(0);

    if (this.playing && this.playbackRate === 1) {
      const blockStart = this.currentSample;
      const blockEnd = blockStart + blockSize;
      for (const clip of this.clips) {
        const clipEnd = clip.startSample + clip.durationSamples;
        if (clipEnd <= blockStart || clip.startSample >= blockEnd) continue;
        const chL = clip.left;
        const chR = clip.right ?? chL;
        if (!chL) continue;
        const start = Math.max(blockStart, clip.startSample);
        const end = Math.min(blockEnd, clipEnd);
        for (let s = start; s < end; s++) {
          const li = s - clip.startSample;
          const oi = s - blockStart;
          if (li >= 0 && li < chL.length) {
            outL[oi] += chL[li] * clip.linearGain;
            if (outR !== outL) outR[oi] += chR[li] * clip.linearGain;
          }
        }
      }
      this.currentSample += blockSize;
    } else if (this.playing) {
      this.currentSample = Math.max(
        0,
        Math.round(this.currentSample + blockSize * this.playbackRate),
      );
    }

    return true;
  }
}

registerProcessor("frameforge-mixer", FrameForgeMixerProcessor);
