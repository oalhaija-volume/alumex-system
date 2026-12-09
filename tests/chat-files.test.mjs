import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as pdfLib from 'pdf-lib';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const { validateChatFile, safeChatName, chatStorageContentType } = typeScriptModules()('lib/chat/files');
const limits = { fileBytes: 5242880, voiceBytes: 5242880, voiceSeconds: 120 };
const fixtures = JSON.parse(fs.readFileSync(new URL('./fixtures/employee-chat-media.json', import.meta.url), 'utf8'));

test('PDF and genuine browser JPEG validate with safe names and accurate metadata', async () => {
  const document = await pdfLib.PDFDocument.create(); document.addPage();
  const pdf = await document.save();
  assert.deepEqual(await validateChatFile(pdf, '../../unsafe\nname.pdf', 'application/pdf', limits), {
    name: 'unsafe_name.pdf', mime: 'application/pdf', kind: 'file', duration_ms: null,
  });
  const image = await validateChatFile(Buffer.from(fixtures.jpeg, 'base64'), 'صورة.jpeg', 'image/jpeg', limits);
  assert.equal(image.kind, 'image'); assert.equal(image.name, 'صورة.jpg');
  assert.doesNotMatch(safeChatName('../a\u202e.exe.jpg', 'jpg'), /[\/\u202e]/);
});

test('content determines safe previews; arbitrary documents remain opaque downloads with configured byte limits', async () => {
  const disguised = await validateChatFile(new TextEncoder().encode('<script>alert(1)</script>'), 'photo.jpg', 'image/jpeg', limits, 'file');
  assert.equal(disguised.kind, 'file'); assert.equal(chatStorageContentType(disguised), 'application/octet-stream');
  const actualImage = await validateChatFile(Buffer.from(fixtures.jpeg, 'base64'), 'image.pdf', 'application/pdf', limits, 'file');
  assert.equal(actualImage.kind, 'image'); assert.equal(actualImage.mime, 'image/jpeg'); assert.equal(actualImage.name, 'image.jpg');
  await assert.rejects(validateChatFile(Buffer.from(fixtures.jpeg, 'base64'), 'photo.jpg', 'image/jpeg', { ...limits, fileBytes: 10 }), /size limit/);
  await assert.rejects(validateChatFile(new Uint8Array(), 'blank.pdf', 'application/pdf', limits));
  const pdf = await pdfLib.PDFDocument.create(); pdf.addPage();
  const nested = pdf.context.obj({ S: 'JavaScript', JS: pdfLib.PDFString.of('app.alert(1)') });
  pdf.catalog.set(pdfLib.PDFName.of('Names'), pdf.context.obj({ hidden: [nested] }));
  const active = await validateChatFile(await pdf.save(), 'active.pdf', 'application/pdf', limits, 'file');
  assert.equal(active.kind, 'file'); assert.equal(active.mime, 'application/pdf');
  assert.equal(chatStorageContentType(active), 'application/octet-stream', 'PDF content is transferred only as an opaque download');
});

for (const [mime, base64] of Object.entries(fixtures).filter(([mime]) => mime.startsWith('audio/'))) {
  test(`genuine browser ${mime} recording validates and duration is measured server-side`, async () => {
    const bytes = Buffer.from(base64, 'base64');
    const note = await validateChatFile(bytes, 'voice-note', mime, limits);
    assert.equal(note.kind, 'voice');
    assert.ok(note.duration_ms >= 100 && note.duration_ms < 2000, `measured ${note.duration_ms} ms`);
    await assert.rejects(validateChatFile(bytes, 'voice-note', mime, { ...limits, voiceSeconds: 0.01 }), /duration limit/);
    await assert.rejects(validateChatFile(bytes, 'voice-note', mime, { ...limits, voiceBytes: 5 }), /size limit/);
    await assert.rejects(validateChatFile(bytes.subarray(0, Math.floor(bytes.length / 2)), 'voice-note', mime, limits));
  });
}

test('Ogg Opus packets determine duration and non-Opus/invalid containers are rejected', async () => {
  function page(packet, samples, sequence) {
    const bytes = Buffer.alloc(28 + packet.length); bytes.write('OggS'); bytes.writeBigUInt64LE(BigInt(samples), 6);
    bytes.writeUInt32LE(1, 14); bytes.writeUInt32LE(sequence, 18); bytes[26] = 1; bytes[27] = packet.length; bytes.set(packet, 28); return bytes;
  }
  const head = Buffer.alloc(19); head.write('OpusHead'); head[8] = 1; head[9] = 1;
  const ogg = Buffer.concat([page(head, 0, 0), page(Buffer.from([0x98, 0]), 960, 1)]);
  const note = await validateChatFile(ogg, 'note.ogg', 'audio/ogg;codecs=opus', limits);
  assert.equal(note.duration_ms, 20);
  await assert.rejects(validateChatFile(Buffer.from('OggSbad'), 'note.ogg', 'audio/ogg', limits));
  await assert.rejects(validateChatFile(Buffer.from('not audio'), 'note.webm', 'audio/webm', limits));
  await assert.rejects(validateChatFile(Buffer.from('not audio'), 'note.mp3', 'audio/mpeg', limits, 'voice'), /unsupported/);
});
