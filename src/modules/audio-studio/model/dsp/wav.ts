/**
 * WAV (RIFF, PCM) encoder written in JS: 16-bit or 24-bit integer samples,
 * interleaved channels, little endian. Used to export the mix and to save
 * cleaned or recorded takes as new media (the server reads WAV headers for
 * the duration; it never decodes or encodes audio).
 */
export type WavBitDepth = 16 | 24;

export function encodeWav(channels: readonly Float32Array[], sampleRate: number, bitDepth: WavBitDepth = 16): ArrayBuffer {
  const channelCount = channels.length;
  if (channelCount === 0) throw new Error("Il faut au moins un canal.");
  const frames = Math.min(...channels.map((channel) => channel.length));
  const bytesPerSample = bitDepth / 8;
  const blockAlign = channelCount * bytesPerSample;
  const dataSize = frames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i += 1) view.setUint8(offset + i, value.charCodeAt(i));
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channelCount, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  text(36, "data");
  view.setUint32(40, dataSize, true);
  const max = bitDepth === 16 ? 32767 : 8388607;
  let offset = 44;
  for (let i = 0; i < frames; i += 1) {
    for (let c = 0; c < channelCount; c += 1) {
      const sample = Math.max(-1, Math.min(1, channels[c][i] || 0));
      const value = Math.round(sample < 0 ? sample * (max + 1) : sample * max);
      if (bitDepth === 16) view.setInt16(offset, value, true);
      else {
        view.setUint8(offset, value & 0xff);
        view.setUint8(offset + 1, (value >> 8) & 0xff);
        view.setUint8(offset + 2, (value >> 16) & 0xff);
      }
      offset += bytesPerSample;
    }
  }
  return buffer;
}

/** Reads a PCM WAV written by encodeWav (16/24-bit): used by the tests and to check an export. */
export function decodeWav(buffer: ArrayBuffer): { sampleRate: number; channels: Float32Array[]; bitDepth: number } {
  const view = new DataView(buffer);
  const tag = (offset: number) => String.fromCharCode(...new Uint8Array(buffer, offset, 4));
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error("Ce n'est pas un fichier WAV.");
  let offset = 12;
  let format: { channels: number; sampleRate: number; bitDepth: number } | null = null;
  while (offset + 8 <= buffer.byteLength) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === "fmt ") {
      if (view.getUint16(body, true) !== 1) throw new Error("Seul le WAV PCM est pris en charge.");
      format = { channels: view.getUint16(body + 2, true), sampleRate: view.getUint32(body + 4, true), bitDepth: view.getUint16(body + 14, true) };
    } else if (id === "data" && format) {
      const bytes = format.bitDepth / 8;
      const frames = Math.floor(size / (bytes * format.channels));
      const channels = Array.from({ length: format.channels }, () => new Float32Array(frames));
      let position = body;
      for (let i = 0; i < frames; i += 1) {
        for (let c = 0; c < format.channels; c += 1) {
          let value: number;
          if (format.bitDepth === 16) value = view.getInt16(position, true) / 32768;
          else {
            const raw = view.getUint8(position) | (view.getUint8(position + 1) << 8) | (view.getUint8(position + 2) << 16);
            value = ((raw << 8) >> 8) / 8388608;
          }
          channels[c][i] = value;
          position += bytes;
        }
      }
      return { sampleRate: format.sampleRate, channels, bitDepth: format.bitDepth };
    }
    offset = body + size + (size % 2);
  }
  throw new Error("Aucune donnée PCM dans le fichier WAV.");
}
