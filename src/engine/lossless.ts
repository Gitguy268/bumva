/**
 * Cut and join without re-encoding by copying compressed packets. Video can only
 * start on a keyframe, so starts move back to the one before; the result says where.
 */
import {
  ALL_FORMATS, BlobSource, BufferTarget, EncodedAudioPacketSource, EncodedPacketSink, EncodedVideoPacketSource, FlacOutputFormat, Input,
  MkvOutputFormat, MovOutputFormat, Mp3OutputFormat, Mp4OutputFormat, OggOutputFormat, Output, WavOutputFormat, WebMOutputFormat,
  type EncodedPacket, type OutputFormat,
} from 'mediabunny';

export interface Segment {
  file: Blob;
  name: string;
  /** Seconds. */
  start: number;
  end: number;
}

export interface LosslessResult {
  blob: Blob;
  extension: string;
  /** Where each segment really starts and ends, in source seconds. */
  actual: { requestedStart: number; start: number; end: number }[];
}

/** Keyframe times in seconds. */
export async function keyframes(file: Blob, limit = 5000): Promise<number[]> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) return [];
    const sink = new EncodedPacketSink(track);
    const out: number[] = [];
    let packet = await sink.getFirstPacket({ metadataOnly: true });
    while (packet && out.length < limit) {
      out.push(packet.timestamp);
      packet = await sink.getNextKeyPacket(packet, { metadataOnly: true });
    }
    return out;
  } finally {
    input.dispose();
  }
}

function formatFor(mime: string, hasVideo: boolean): [OutputFormat, string] {
  if (mime.includes('webm')) return [new WebMOutputFormat(), 'webm'];
  if (mime.includes('matroska')) return [new MkvOutputFormat(), 'mkv'];
  if (mime.includes('quicktime')) return [new MovOutputFormat({ fastStart: 'in-memory' }), 'mov'];
  if (!hasVideo) {
    if (mime.includes('mpeg')) return [new Mp3OutputFormat(), 'mp3'];
    if (mime.includes('wav')) return [new WavOutputFormat(), 'wav'];
    if (mime.includes('ogg')) return [new OggOutputFormat(), 'ogg'];
    if (mime.includes('flac')) return [new FlacOutputFormat(), 'flac'];
  }
  return [new Mp4OutputFormat({ fastStart: 'in-memory' }), hasVideo ? 'mp4' : 'm4a'];
}

/** Decoder setup that must match for two streams to share one track. */
const fingerprint = (config: VideoDecoderConfig | AudioDecoderConfig | null) =>
  config && JSON.stringify({ ...config, description: config.description ? [...new Uint8Array(config.description as ArrayBuffer)] : null, colorSpace: undefined });

/**
 * Packets in decode order for [key, end). With B-frames a frame shown before
 * `end` can be stored after one shown later, so late packets wait until needed.
 */
async function* until(sink: EncodedPacketSink, first: EncodedPacket, end: number): AsyncGenerator<EncodedPacket> {
  const held: EncodedPacket[] = [];
  for (let packet: EncodedPacket | null = first; packet; packet = await sink.getNextPacket(packet)) {
    if (packet.timestamp < end - 1e-4) {
      yield* held.splice(0);
      yield packet;
    } else {
      if (packet.type === 'key') return;
      held.push(packet);
      if (held.length > 16) return;
    }
  }
}

export async function losslessCut(segments: Segment[], onProgress?: (fraction: number) => void): Promise<LosslessResult> {
  if (!segments.length) throw new Error('Nothing to cut');
  const inputs = segments.map((s) => new Input({ source: new BlobSource(s.file), formats: ALL_FORMATS }));
  try {
    const tracks = await Promise.all(inputs.map(async (input) => ({ video: await input.getPrimaryVideoTrack(), audio: await input.getPrimaryAudioTrack() })));
    const head = tracks[0]!;
    const videoKey = fingerprint(head.video ? await head.video.getDecoderConfig() : null);
    const audioKey = fingerprint(head.audio ? await head.audio.getDecoderConfig() : null);
    for (let i = 1; i < tracks.length; i++) {
      const t = tracks[i]!;
      if (fingerprint(t.video ? await t.video.getDecoderConfig() : null) !== videoKey || fingerprint(t.audio ? await t.audio.getDecoderConfig() : null) !== audioKey) {
        throw new Error(`${segments[i]!.name} uses different codec settings from ${segments[0]!.name}, so they can't be joined without re-encoding`);
      }
    }
    const [format, extension] = formatFor(await inputs[0]!.getMimeType(), Boolean(head.video));
    const target = new BufferTarget();
    const output = new Output({ format, target });
    const videoCodec = head.video ? await head.video.getCodec() : null;
    const audioCodec = head.audio ? await head.audio.getCodec() : null;
    const video = videoCodec ? new EncodedVideoPacketSource(videoCodec) : null;
    const audio = audioCodec ? new EncodedAudioPacketSource(audioCodec) : null;
    if (!video && !audio) throw new Error('No copyable tracks');
    if (video) output.addVideoTrack(video, { rotation: await head.video!.getRotation() });
    if (audio) output.addAudioTrack(audio);
    await output.start();

    const actual: LosslessResult['actual'] = [];
    let offset = 0;
    let videoMeta: EncodedVideoChunkMetadata | undefined = video ? { decoderConfig: (await head.video!.getDecoderConfig())! } : undefined;
    let audioMeta: EncodedAudioChunkMetadata | undefined = audio ? { decoderConfig: (await head.audio!.getDecoderConfig())! } : undefined;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i]!;
      const t = tracks[i]!;
      let from = seg.start;
      let to = seg.start;
      if (t.video && video) {
        const sink = new EncodedPacketSink(t.video);
        const key = (await sink.getKeyPacket(seg.start, { verifyKeyPackets: true })) ?? (await sink.getFirstKeyPacket({ verifyKeyPackets: true }));
        if (!key) throw new Error(`${seg.name}: no keyframe found`);
        from = key.timestamp;
        for await (const packet of until(sink, key, seg.end)) {
          // Leading frames of an open GOP would land before the cut.
          if (packet.timestamp < from - 1e-4) continue;
          await video.add(packet.clone({ timestamp: offset + packet.timestamp - from }), videoMeta);
          videoMeta = undefined;
          to = Math.max(to, packet.timestamp + packet.duration);
        }
      }
      if (t.audio && audio) {
        const sink = new EncodedPacketSink(t.audio);
        const stop = video ? to : seg.end;
        let packet = (await sink.getPacket(from)) ?? (await sink.getFirstPacket());
        if (packet && !video) from = packet.timestamp;
        let audioEnd = from;
        while (packet && packet.timestamp < stop - 1e-4) {
          if (packet.timestamp >= from - 1e-4) {
            await audio.add(packet.clone({ timestamp: offset + Math.max(0, packet.timestamp - from) }), audioMeta);
            audioMeta = undefined;
            audioEnd = packet.timestamp + packet.duration;
          }
          packet = await sink.getNextPacket(packet);
        }
        if (!video) to = audioEnd;
      }
      actual.push({ requestedStart: seg.start, start: from, end: to });
      offset += to - from;
      onProgress?.((i + 1) / segments.length);
    }
    await output.finalize();
    return { blob: new Blob([target.buffer!], { type: format.mimeType }), extension, actual };
  } finally {
    for (const input of inputs) input.dispose();
  }
}
