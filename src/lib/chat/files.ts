export type ChatLimits = { fileBytes: number; voiceBytes: number; voiceSeconds: number };
export type VerifiedChatFile = { name: string; mime: string; kind: 'file' | 'image' | 'voice'; duration_ms: number | null };
export type ChatFilePurpose = 'file' | 'voice';
export const MAX_CHAT_FILE_BYTES = 2 * 1024 * 1024;

function truncateName(value: string, maximum: number) {
  let result = '';
  for (const character of value) {
    if (result.length + character.length > maximum) break;
    const code = character.charCodeAt(0);
    result += character.length === 1 && code >= 0xd800 && code <= 0xdfff ? '_' : character;
  }
  return result;
}

/** A display/download name only; storage objects always use generated paths. */
export function safeGeneralChatName(name: string) {
  const basename = name.normalize('NFKC').split(/[\\/]/).at(-1) ?? '';
  const cleaned = basename.replace(/[\p{Cc}\p{Cf}\u2028\u2029<>:"|?*]/gu, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .replace(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?=\.|$)/i, '_$1') || 'attachment';
  const dot = cleaned.lastIndexOf('.');
  const suffix = dot > 0 && cleaned.length - dot <= 80 ? cleaned.slice(dot) : '';
  return truncateName(suffix ? cleaned.slice(0, dot) : cleaned, 160 - suffix.length) + truncateName(suffix, 80);
}

export function safeChatName(name: string, extension: string) {
  const cleaned = safeGeneralChatName(name);
  return safeGeneralChatName(`${cleaned.replace(/\.[^.]*$/, '') || 'attachment'}.${extension}`);
}

/** Arbitrary documents are opaque downloads, even if the browser claims HTML. */
export function chatStorageContentType(file: Pick<VerifiedChatFile, 'kind' | 'mime'>) {
  if (file.kind === 'image' && file.mime === 'image/jpeg') return 'image/jpeg';
  if (file.kind === 'voice' && ['audio/webm', 'audio/ogg', 'audio/mp4'].includes(file.mime)) return file.mime;
  return 'application/octet-stream';
}

function invalid(): never { throw new Error('The file content is invalid or this recording format is unsupported.'); }
const ascii = (b: Uint8Array, start: number, length: number) => String.fromCharCode(...b.subarray(start, start + length));
const viewOf = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

function jpeg(b: Uint8Array) {
  if (b.length < 20 || b[0] !== 255 || b[1] !== 216 || b[b.length - 2] !== 255 || b[b.length - 1] !== 217) invalid();
  let p = 2, frame = false, scan = false;
  while (p < b.length - 2) {
    if (b[p++] !== 255) invalid();
    while (b[p] === 255) p++;
    const marker = b[p++];
    if (marker === 217) break;
    if (marker === 216 || marker === 0 || p + 2 > b.length) invalid();
    const length = b[p] * 256 + b[p + 1];
    if (length < 2 || p + length > b.length) invalid();
    if ([192, 193, 194].includes(marker)) {
      if (length < 8) invalid();
      const height = b[p + 3] * 256 + b[p + 4], width = b[p + 5] * 256 + b[p + 6];
      if (!height || !width || height * width > 40000000) invalid();
      frame = true;
    }
    p += length;
    if (marker === 218) {
      scan = true;
      // Entropy-coded segments escape FF bytes; only restart markers may occur inside.
      while (p < b.length - 2) {
        if (b[p++] !== 255) continue;
        while (b[p] === 255) p++;
        if (b[p] === 0 || (b[p] >= 208 && b[p] <= 215)) { p++; continue; }
        p--; break;
      }
    }
  }
  if (!frame || !scan || !Number.isFinite(p) || (p !== b.length - 2 && p !== b.length)) invalid();
}

function opusMilliseconds(packet: Uint8Array) {
  if (!packet.length) invalid();
  const config = packet[0] >> 3, code = packet[0] & 3;
  const frame = config >= 16 ? 2.5 * 2 ** (config & 3) : config >= 12 ? 10 * 2 ** (config & 1) : (config & 3) === 3 ? 60 : 10 * 2 ** (config & 3);
  const count = code === 0 ? 1 : code === 3 ? (packet[1] ?? 0) & 63 : 2;
  if (!count || frame * count > 120) invalid();
  return frame * count;
}

function oggDuration(b: Uint8Array) {
  let p = 0, packet: number[] = [], header = false, duration = 0, granule = 0;
  let serial: number | undefined;
  const v = viewOf(b);
  while (p < b.length) {
    if (p + 27 > b.length || ascii(b, p, 4) !== 'OggS' || b[p + 4] !== 0) invalid();
    const stream = v.getUint32(p + 14, true);
    if (serial !== undefined && stream !== serial) invalid();
    serial = stream;
    const samples = v.getBigUint64(p + 6, true);
    if (samples !== BigInt('0xffffffffffffffff')) granule = Math.max(granule, Number(samples) / 48);
    const segments = b[p + 26], table = p + 27;
    if (table + segments > b.length) invalid();
    let data = table + segments;
    for (let i = 0; i < segments; i++) {
      const length = b[table + i];
      if (data + length > b.length || packet.length + length > 131072) invalid();
      for (let k = 0; k < length; k++) packet.push(b[data++]);
      if (length < 255) {
        const bytes = Uint8Array.from(packet);
        if (!header) { if (ascii(bytes, 0, 8) !== 'OpusHead' || bytes.length < 19) invalid(); header = true; }
        else if (ascii(bytes, 0, 8) !== 'OpusTags') duration += opusMilliseconds(bytes);
        packet = [];
      }
    }
    p = data;
  }
  if (!header || packet.length || duration <= 0) invalid();
  return Math.ceil(Math.max(duration, granule));
}

function vint(b: Uint8Array, p: number, keepMarker = false) {
  if (p >= b.length || !b[p]) invalid();
  let length = 1, mask = 128;
  while (!(b[p] & mask)) { mask >>= 1; length++; }
  if (length > 8 || p + length > b.length) invalid();
  let value = keepMarker ? b[p] : b[p] & (mask - 1);
  let unknown = !keepMarker && value === mask - 1;
  for (let i = 1; i < length; i++) { value = value * 256 + b[p + i]; unknown = unknown && b[p + i] === 255; }
  if (!unknown && !Number.isSafeInteger(value)) invalid();
  return { value, length, unknown };
}

function webmDuration(b: Uint8Array) {
  if (ascii(b, 0, 4) !== '\x1aE\xdf\xa3') invalid();
  let scale = 1000000, cluster = 0, total = 0, opus = false, audio = false, blocks = 0, elements = 0;
  const timestamps: { ticks: number; duration: number }[] = [];
  const containers = new Set([0x1a45dfa3, 0x18538067, 0x1549a966, 0x1654ae6b, 0xae, 0x1f43b675, 0xa0]);
  const segmentChildren = new Set([0x114d9b74, 0x1549a966, 0x1654ae6b, 0x1f43b675, 0x1c53bb6b, 0x1941a469, 0x1043a770, 0x1254c367]);
  const parents = new Map<number, number | null>([
    [0x1a45dfa3, null], [0x18538067, null], [0x1549a966, 0x18538067], [0x1654ae6b, 0x18538067],
    [0xae, 0x1654ae6b], [0x1f43b675, 0x18538067], [0xa0, 0x1f43b675],
  ]);
  function read(start: number, end: number, depth: number, parent: number | null = null, unknownParent = false): number {
    if (depth > 10) invalid();
    let p = start;
    while (p < end) {
      const id = vint(b, p, true);
      // Streaming MediaRecorder emits an unknown-size Cluster per timeslice.
      // A Segment child starts its next sibling (RFC 8794 section 6.2), rather
      // than nesting inside the preceding Cluster. Void/CRC remain children.
      if (parent === 0x1f43b675 && unknownParent && segmentChildren.has(id.value)) return p;
      if (++elements > 100000) invalid();
      if ((parents.has(id.value) && parents.get(id.value) !== parent) || (segmentChildren.has(id.value) && parent !== 0x18538067)) invalid();
      p += id.length;
      const size = vint(b, p); p += size.length;
      // WebM permits unknown sizes only for these streaming master elements.
      // A leaf with unknown size must never consume the remaining recording.
      if (size.unknown && id.value !== 0x18538067 && id.value !== 0x1f43b675) invalid();
      const finish = size.unknown ? end : p + size.value;
      if (finish > end || finish < p) invalid();
      if (containers.has(id.value)) { p = read(p, finish, depth + 1, id.value, size.unknown); continue; }
      if ([0x2ad7b1, 0xe7, 0x83].includes(id.value)) {
        if (finish - p > 6) invalid();
        let n = 0; for (let k = p; k < finish; k++) n = n * 256 + b[k];
        if (id.value === 0x2ad7b1) scale = n;
        if (id.value === 0xe7) cluster = n;
        if (id.value === 0x83) { if (n !== 2) invalid(); audio = true; }
      } else if (id.value === 0x86) { if (ascii(b, p, finish - p) !== 'A_OPUS') invalid(); opus = true; }
      else if (id.value === 0xa3 || id.value === 0xa1) {
        const track = vint(b, p), offset = p + track.length;
        if (offset + 3 >= finish || (b[offset + 2] & 6)) invalid(); // No laced or video blocks.
        const time = viewOf(b).getInt16(offset, false);
        const length = opusMilliseconds(b.subarray(offset + 3, finish));
        timestamps.push({ ticks: cluster + time, duration: length });
        total += length; blocks++;
      }
      p = finish;
    }
    return p;
  }
  read(0, b.length, 0);
  if (!opus || !audio || !blocks || scale <= 0 || scale > 1000000000) invalid();
  let latest = 0;
  // Info may follow clusters; apply the final timecode scale to every timestamp.
  for (const stamp of timestamps) latest = Math.max(latest, stamp.ticks * scale / 1000000 + stamp.duration);
  return Math.ceil(Math.max(total, latest));
}

type Box = { type: string; start: number; end: number };
function mp4Duration(b: Uint8Array) {
  const v = viewOf(b);
  function boxes(start: number, end: number): Box[] {
    const result: Box[] = [];
    while (start < end) {
      if (start + 8 > end) invalid();
      let size = v.getUint32(start), header = 8;
      if (size === 1) { if (start + 16 > end) invalid(); size = Number(v.getBigUint64(start + 8)); header = 16; }
      if (size === 0) size = end - start;
      if (!Number.isSafeInteger(size) || size < header || start + size > end) invalid();
      result.push({ type: ascii(b, start + 4, 4), start: start + header, end: start + size }); start += size;
    }
    return result;
  }
  const top = boxes(0, b.length), moov = top.find(x => x.type === 'moov');
  if (top[0]?.type !== 'ftyp' || !moov || !top.some(x => x.type === 'mdat' && x.end > x.start)) invalid();
  const tracks = new Map<number, { scale: number; duration: number; defaultDuration: number }>();
  const children = boxes(moov.start, moov.end);
  for (const trak of children.filter(x => x.type === 'trak')) {
    const parts = boxes(trak.start, trak.end), tkhd = parts.find(x => x.type === 'tkhd'), mdia = parts.find(x => x.type === 'mdia');
    if (!tkhd || !mdia) invalid();
    const media = boxes(mdia.start, mdia.end), hdlr = media.find(x => x.type === 'hdlr'), mdhd = media.find(x => x.type === 'mdhd');
    if (!hdlr || !mdhd || hdlr.start + 12 > hdlr.end || ascii(b, hdlr.start + 8, 4) !== 'soun') invalid();
    const t = tkhd.start + (b[tkhd.start] === 1 ? 20 : 12), m = mdhd.start + (b[mdhd.start] === 1 ? 20 : 12);
    if (t + 4 > tkhd.end || m + (b[mdhd.start] === 1 ? 12 : 8) > mdhd.end) invalid();
    const scale = v.getUint32(m), duration = b[mdhd.start] === 1 ? Number(v.getBigUint64(m + 4)) : v.getUint32(m + 4);
    if (!scale || !Number.isSafeInteger(duration)) invalid();
    let sampleDuration = 0;
    const minf = media.find(x => x.type === 'minf');
    const stbl = minf && boxes(minf.start, minf.end).find(x => x.type === 'stbl');
    if (!stbl) invalid();
    const sampleBoxes = boxes(stbl.start, stbl.end), stsd = sampleBoxes.find(x => x.type === 'stsd');
    if (!stsd || stsd.start + 8 > stsd.end || v.getUint32(stsd.start + 4) !== 1) invalid();
    const descriptions = boxes(stsd.start + 8, stsd.end);
    if (descriptions.length !== 1 || !['mp4a', 'Opus'].includes(descriptions[0].type)) invalid();
    const stts = sampleBoxes.find(x => x.type === 'stts');
    if (stts) {
      if (stts.start + 8 > stts.end) invalid();
      const count = v.getUint32(stts.start + 4);
      if (count > 100000 || stts.start + 8 + count * 8 !== stts.end) invalid();
      for (let p = stts.start + 8; p < stts.end; p += 8) {
        sampleDuration += v.getUint32(p) * v.getUint32(p + 4);
        if (!Number.isSafeInteger(sampleDuration)) invalid();
      }
    }
    tracks.set(v.getUint32(t), { scale, duration: Math.max(duration, sampleDuration), defaultDuration: 0 });
  }
  if (tracks.size !== 1) invalid();
  const mvex = children.find(x => x.type === 'mvex');
  if (mvex) for (const trex of boxes(mvex.start, mvex.end).filter(x => x.type === 'trex')) {
    if (trex.start + 16 > trex.end) invalid();
    const track = tracks.get(v.getUint32(trex.start + 4));
    if (track) track.defaultDuration = v.getUint32(trex.start + 12);
  }
  let fragmentDuration = 0, latestFragmentEnd = 0;
  for (const moof of top.filter(x => x.type === 'moof')) for (const traf of boxes(moof.start, moof.end).filter(x => x.type === 'traf')) {
    const parts = boxes(traf.start, traf.end), tfhd = parts.find(x => x.type === 'tfhd');
    if (!tfhd || tfhd.start + 8 > tfhd.end) invalid();
    const flags = v.getUint32(tfhd.start) & 0xffffff, track = tracks.get(v.getUint32(tfhd.start + 4));
    if (!track) invalid();
    let p = tfhd.start + 8 + ((flags & 1) ? 8 : 0) + ((flags & 2) ? 4 : 0);
    if ((flags & 8) && p + 4 > tfhd.end) invalid();
    const defaultDuration = flags & 8 ? v.getUint32(p) : track.defaultDuration;
    const tfdt = parts.find(x => x.type === 'tfdt');
    let baseTime = 0, trackDuration = 0;
    if (tfdt) {
      const version = b[tfdt.start];
      if (![0, 1].includes(version) || tfdt.start + (version === 1 ? 12 : 8) > tfdt.end) invalid();
      baseTime = version === 1 ? Number(v.getBigUint64(tfdt.start + 4)) : v.getUint32(tfdt.start + 4);
      if (!Number.isSafeInteger(baseTime)) invalid();
    }
    for (const trun of parts.filter(x => x.type === 'trun')) {
      if (trun.start + 8 > trun.end) invalid();
      const f = v.getUint32(trun.start) & 0xffffff, count = v.getUint32(trun.start + 4);
      if (count > 100000) invalid();
      p = trun.start + 8 + ((f & 1) ? 4 : 0) + ((f & 4) ? 4 : 0);
      const stride = [0x100, 0x200, 0x400, 0x800].filter(flag => f & flag).length * 4;
      if (p + count * stride > trun.end) invalid();
      for (let i = 0; i < count; i++, p += stride) {
        const duration = f & 0x100 ? v.getUint32(p) : defaultDuration;
        if (!duration) invalid();
        fragmentDuration += duration * 1000 / track.scale;
        trackDuration += duration;
      }
    }
    latestFragmentEnd = Math.max(latestFragmentEnd, (baseTime + trackDuration) * 1000 / track.scale);
  }
  const duration = Math.max(fragmentDuration, latestFragmentEnd, ...Array.from(tracks.values(), t => t.duration * 1000 / t.scale));
  if (!Number.isFinite(duration) || duration <= 0) invalid();
  return Math.ceil(duration);
}

export async function validateChatFile(bytes: Uint8Array, name: string, claimedMime: string, limits: ChatLimits, purpose?: ChatFilePurpose): Promise<VerifiedChatFile> {
  const mime = claimedMime.toLowerCase().split(';')[0].trim();
  const recordingTypes = ['audio/webm', 'audio/ogg', 'audio/mp4'];
  // Explicit file uploads remain files, including MP3/MP4 and other recordings.
  // The inference preserves legacy recorder requests that predate purpose.
  const requestedPurpose = purpose ?? (recordingTypes.includes(mime) ? 'voice' : 'file');
  if (!['file', 'voice'].includes(requestedPurpose)) invalid();
  const voice = requestedPurpose === 'voice';
  const max = Math.min(MAX_CHAT_FILE_BYTES, voice ? limits.voiceBytes : limits.fileBytes);
  if (!bytes.length || !Number.isFinite(max) || max <= 0 || bytes.length > max) throw new Error('The file is empty or exceeds the configured size limit.');
  if (voice) {
    if (!recordingTypes.includes(mime)) throw new Error('This voice recording format is unsupported.');
    const duration = mime === 'audio/webm' ? webmDuration(bytes) : mime === 'audio/ogg' ? oggDuration(bytes) : mp4Duration(bytes);
    if (!Number.isFinite(limits.voiceSeconds) || limits.voiceSeconds <= 0 || duration > limits.voiceSeconds * 1000) throw new Error('The voice note exceeds the configured duration limit.');
    return { name: safeChatName(name, mime === 'audio/webm' ? 'webm' : mime === 'audio/ogg' ? 'ogg' : 'm4a'), mime, kind: 'voice', duration_ms: duration };
  }
  // A server-validated JPEG is the only selected-file format rendered inline.
  // All other bytes stay opaque downloads. Client MIME claims never enable a preview.
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    try {
      jpeg(bytes);
      return { name: safeChatName(name, 'jpg'), mime: 'image/jpeg', kind: 'image', duration_ms: null };
    } catch { /* Invalid image data is still transferable as an opaque file. */ }
  }
  return {
    name: safeGeneralChatName(name), mime: ascii(bytes, 0, 5) === '%PDF-' ? 'application/pdf' : 'application/octet-stream',
    kind: 'file', duration_ms: null,
  };
}
