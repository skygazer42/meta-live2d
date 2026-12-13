declare module 'lamejs' {
  export class Mp3Encoder {
    constructor(channels: number, sampleRate: number, kbps: number);
    encodeBuffer(left: Int16Array, right?: Int16Array): Int8Array;
    flush(): Int8Array;
  }

  export class WavHeader {
    static readHeader(data: DataView): WavHeader | undefined;
    channels: number;
    sampleRate: number;
    dataOffset: number;
    dataLen: number;
  }
}

declare module 'lamejs/src/js/MPEGMode.js';
declare module 'lamejs/src/js/Lame.js';
declare module 'lamejs/src/js/BitStream.js';
