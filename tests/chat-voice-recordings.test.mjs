import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const { validateChatFile } = typeScriptModules()('lib/chat/files');
const limits = { fileBytes: 2097152, voiceBytes: 2097152, voiceSeconds: 120 };
const fixture = JSON.parse(readFileSync(new URL('./fixtures/employee-chat-recordings-5s.json', import.meta.url), 'utf8'));

for (const [mime, recording] of Object.entries(fixture.recordings)) {
  test(`native five-second ${mime} recording with 250 ms timeslices validates and measures its encoded timeline`, async () => {
    const bytes = Buffer.from(recording.base64, 'base64');
    assert.equal(fixture.timeslice_ms, 250);
    assert.ok(recording.chunks.length > 10, 'The capture must span enough timeslices to exercise repeated container boundaries');
    assert.equal(bytes.length, recording.bytes);
    const result = await validateChatFile(bytes, 'voice-note', mime, limits, 'voice');
    assert.equal(result.kind, 'voice');
    assert.ok(result.duration_ms > 4500 && result.duration_ms < 5500, `Measured ${result.duration_ms} ms`);
    assert.ok(Math.abs(result.duration_ms - recording.decoded_duration_ms) < 150, 'Server timing agrees with independently decoded browser audio');
    await assert.rejects(validateChatFile(bytes, 'voice-note', mime, { ...limits, voiceSeconds: 4 }, 'voice'), /duration limit/);
    await assert.rejects(validateChatFile(bytes, 'voice-note', mime, { ...limits, voiceBytes: bytes.length - 1 }, 'voice'), /size limit/);
    await assert.rejects(validateChatFile(bytes.subarray(0, bytes.length - 1), 'voice-note', mime, limits, 'voice'), /invalid|unsupported/);
  });
}

const webm = Buffer.from(fixture.recordings['audio/webm;codecs=opus'].base64, 'base64');
const clusterId = Buffer.from([0x1f, 0x43, 0xb6, 0x75]);

test('unknown-size WebM clusters are siblings and all cluster timestamps still enforce the duration ceiling', async () => {
  const clusters = [];
  for (let offset = 0; (offset = webm.indexOf(clusterId, offset)) !== -1; offset += clusterId.length) clusters.push(offset);
  assert.ok(clusters.length > 10, 'Regression capture contains more than ten unknown-size sibling Clusters');
  const last = clusters.at(-1);
  // The browser uses an eight-byte unknown Cluster size followed by a finite
  // Timecode element. Move the last Cluster beyond the maximum voice duration.
  assert.deepEqual([...webm.subarray(last + 4, last + 12)], [1, 255, 255, 255, 255, 255, 255, 255]);
  assert.equal(webm[last + 12], 0xe7); assert.equal(webm[last + 13], 0x82);
  const late = Buffer.concat([webm.subarray(0, last + 13), Buffer.from([0x83, 0x01, 0xd4, 0xc0]), webm.subarray(last + 16)]);
  await assert.rejects(validateChatFile(late, 'late-cluster.webm', 'audio/webm', limits, 'voice'), /duration limit/);

  const first = clusters[0], second = clusters[1];
  const withVoid = Buffer.concat([webm.subarray(0, second), Buffer.from([0xec, 0x80]), webm.subarray(second)]);
  assert.equal((await validateChatFile(withVoid, 'with-void.webm', 'audio/webm', limits, 'voice')).duration_ms, 4980, 'Global Void elements do not end an unknown-size Cluster');

  // Reuse genuinely encoded Opus packets to exercise hundreds of sibling
  // Clusters without waiting two minutes or exceeding the 2 MiB byte ceiling.
  // Resetting container timestamps must not hide their combined audio length.
  const repeated = Buffer.concat([webm.subarray(0, first), ...Array.from({ length: 25 }, () => webm.subarray(first))]);
  assert.ok(repeated.length < limits.voiceBytes);
  await assert.rejects(validateChatFile(repeated, 'long-packets.webm', 'audio/webm', limits, 'voice'), /duration limit/);
});

test('unknown-size WebM leaves, unsupported master sizes and truncated blocks remain invalid', async () => {
  const cluster = webm.indexOf(clusterId), timecode = cluster + 12;
  assert.equal(webm[timecode], 0xe7);
  const leaf = Buffer.from(webm); leaf[timecode + 1] = 0xff;
  await assert.rejects(validateChatFile(leaf, 'unknown-leaf.webm', 'audio/webm', limits, 'voice'), /invalid|unsupported/);
  const header = Buffer.from(webm); header[4] = 0xff;
  await assert.rejects(validateChatFile(header, 'unknown-header.webm', 'audio/webm', limits, 'voice'), /invalid|unsupported/);
  const tracks = webm.indexOf(Buffer.from([0x16, 0x54, 0xae, 0x6b]));
  const unknownTracks = Buffer.from(webm); unknownTracks[tracks + 4] = 0xff;
  await assert.rejects(validateChatFile(unknownTracks, 'unknown-tracks.webm', 'audio/webm', limits, 'voice'), /invalid|unsupported/);
  const nested = Buffer.from(webm);
  // Declaring one finite Cluster that contains all the following Clusters is
  // malformed. Only an unknown-size Cluster may terminate at its sibling.
  nested.writeBigUInt64BE((1n << 56n) | BigInt(webm.length - cluster - 12), cluster + 4);
  await assert.rejects(validateChatFile(nested, 'nested-clusters.webm', 'audio/webm', limits, 'voice'), /invalid|unsupported/);
  await assert.rejects(validateChatFile(webm.subarray(0, webm.length - 10), 'truncated.webm', 'audio/webm', limits, 'voice'), /invalid|unsupported/);
});
