// Runs on the audio thread of the live call. The AudioContext runs at 16 kHz, so the browser has already resampled the
// microphone; this cuts it into 40 ms frames of PCM16 and posts each frame to the page, which sends it up the socket.
const FRAME_SAMPLES = 640; // 40 ms at 16 kHz

class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frame = new Int16Array(FRAME_SAMPLES);
    this.filled = 0;
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    for (const sample of channel) {
      const clipped = Math.max(-1, Math.min(1, sample)); // the same rule as encodeWav in src/audio.js
      this.frame[this.filled] = clipped < 0 ? clipped * 0x8000 : clipped * 0x7fff;
      this.filled += 1;
      if (this.filled === FRAME_SAMPLES) {
        this.port.postMessage(this.frame.buffer, [this.frame.buffer]);
        this.frame = new Int16Array(FRAME_SAMPLES);
        this.filled = 0;
      }
    }
    return true;
  }
}

registerProcessor('kaasupesu-capture', CaptureProcessor);
