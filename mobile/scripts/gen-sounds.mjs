// Sinh các file âm ngắn (WAV) cho máy thật, cùng nốt với bản mẫu chạy Web Audio. Chạy: node scripts/gen-sounds.mjs
import { writeFileSync } from 'node:fs';

const RATE = 22050;
// [tần số, bắt đầu (s), dài (s), dạng sóng, âm lượng]
const SONGS = {
  tap: [[520, 0, 0.05, 'triangle', 0.05]],
  like: [
    [660, 0, 0.12],
    [990, 0.07, 0.16],
  ],
  follow: [
    [523, 0, 0.1],
    [784, 0.08, 0.18],
  ],
  add: [
    [392, 0, 0.09, 'triangle'],
    [587, 0.09, 0.14, 'triangle'],
  ],
  send: [
    [880, 0, 0.07],
    [1175, 0.05, 0.1],
  ],
  cash: [523, 659, 784, 1047].map((f, i) => [f, i * 0.09, 0.28]),
};

for (const [name, notes] of Object.entries(SONGS)) {
  const length = Math.ceil(Math.max(...notes.map(([, t, d]) => t + d + 0.02)) * RATE);
  const mix = new Float64Array(length);
  for (const [f, t, d, type = 'sine', v = 0.13] of notes) {
    const from = Math.floor(t * RATE);
    for (let i = 0; i < d * RATE && from + i < length; i++) {
      const s = i / RATE;
      // Vào 12ms rồi tắt dần theo hàm mũ, giống exponentialRampToValueAtTime.
      const env = s < 0.012 ? v * (s / 0.012) : v * (0.0001 / v) ** ((s - 0.012) / (d - 0.012));
      const phase = (f * s) % 1;
      const wave =
        type === 'triangle' ? 4 * Math.abs(phase - 0.5) - 1 : Math.sin(2 * Math.PI * phase);
      mix[from + i] += wave * env;
    }
  }
  const data = Buffer.alloc(44 + length * 2);
  data.write('RIFF', 0);
  data.writeUInt32LE(36 + length * 2, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20); // PCM
  data.writeUInt16LE(1, 22); // mono
  data.writeUInt32LE(RATE, 24);
  data.writeUInt32LE(RATE * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(length * 2, 40);
  mix.forEach((x, i) =>
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x)) * 32767), 44 + i * 2),
  );
  writeFileSync(new URL(`../assets/sounds/${name}.wav`, import.meta.url), data);
}
