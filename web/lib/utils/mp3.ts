import lamejs from 'lamejs';
import MPEGMode from 'lamejs/src/js/MPEGMode.js';
import Lame from 'lamejs/src/js/Lame.js';
import BitStream from 'lamejs/src/js/BitStream.js';

// The distributed lamejs encoder resolves these three modules as globals.
Object.assign(globalThis, { MPEGMode, Lame, BitStream });

function encodeMono(samples: Int16Array, sampleRate: number) {
  const chunks: BlobPart[] = [];
  const encoder = new lamejs.Mp3Encoder(1, sampleRate, 128);
  const frameSize = 1152;
  for (let i = 0; i < samples.length; i += frameSize) {
    const chunk = encoder.encodeBuffer(samples.subarray(i, i + frameSize));
    if (chunk.length) chunks.push(chunk);
  }
  const tail = encoder.flush();
  if (tail.length) chunks.push(tail);
  return new Blob(chunks, { type: 'audio/mp3' });
}

// The push-to-talk recorder provides mono, 16-bit PCM with its actual capture rate.
export function encodeRecording(wav: DataView) {
  const header = lamejs.WavHeader.readHeader(wav);
  if (header?.channels !== 1 || wav.getUint16(34, true) !== 16) throw new Error('Expected a mono PCM16 recording');
  const { sampleRate, dataOffset, dataLen } = header;
  const samples = new Int16Array(wav.buffer, wav.byteOffset + dataOffset, dataLen / 2);
  return encodeMono(samples, sampleRate);
}

export function convertFloat32ArrayToMp3(audio: Float32Array) {
  const samples = new Int16Array(audio.length);
  for (let i = 0; i < audio.length; i++) {
    const sample = Math.max(-1, Math.min(1, audio[i]));
    samples[i] = sample * (sample < 0 ? 0x8000 : 0x7fff);
  }
  return encodeMono(samples, 16000);
}
