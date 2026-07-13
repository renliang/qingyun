/**
 * WAV(RIFF/PCM) 极简解析与组装（原生视频管线）
 *
 * 移植 ops/mpt-patches/voice.py 的 _parse_wav_pcm/_build_wav：
 * 火山 TTS 必须要 wav 不能 mp3——mp3 帧填充使真实解码时长比标称多 ~100ms，
 * 逐句累计后字幕漂移 1s+（2026-07-13 silencedetect 实测）；PCM 按样本数计时零误差。
 */

export interface WavPcm {
  pcm: Buffer;
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
}

/** 解析 WAV：走 chunk 链找 fmt/data（兼容 chunk 奇数长度补位）；非法返回 null */
export function parseWavPcm(buf: Buffer): WavPcm | null {
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    return null;
  }
  let pos = 12;
  let fmt: { sampleRate: number; channels: number; bitsPerSample: number } | null = null;
  let pcm: Buffer | null = null;
  while (pos + 8 <= buf.length) {
    const chunkId = buf.toString("ascii", pos, pos + 4);
    const chunkSize = buf.readUInt32LE(pos + 4);
    const bodyEnd = Math.min(pos + 8 + chunkSize, buf.length);
    if (chunkId === "fmt " && bodyEnd - (pos + 8) >= 16) {
      fmt = {
        channels: buf.readUInt16LE(pos + 10),
        sampleRate: buf.readUInt32LE(pos + 12),
        bitsPerSample: buf.readUInt16LE(pos + 22),
      };
    } else if (chunkId === "data") {
      pcm = buf.subarray(pos + 8, bodyEnd);
    }
    pos += 8 + chunkSize + (chunkSize & 1);
  }
  if (!fmt || !pcm) return null;
  return { pcm, ...fmt };
}

/** PCM → 标准 44 字节头 WAV */
export function buildWav(pcm: Buffer, sampleRate: number, channels: number, bitsPerSample: number): Buffer {
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVEfmt ", 8, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}
