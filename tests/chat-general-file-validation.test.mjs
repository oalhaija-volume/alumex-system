import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const { validateChatFile, safeGeneralChatName, chatStorageContentType, MAX_CHAT_FILE_BYTES } = typeScriptModules()('lib/chat/files');
const limits = { fileBytes: 2 * 1024 * 1024, voiceBytes: 2 * 1024 * 1024, voiceSeconds: 120 };
const fixtures = JSON.parse(fs.readFileSync(new URL('./fixtures/employee-chat-media.json', import.meta.url), 'utf8'));

test('a file of exactly 2 MiB is accepted while one byte over or a smaller configured limit is rejected', async () => {
  assert.equal(MAX_CHAT_FILE_BYTES, 2097152);
  const file = Buffer.alloc(MAX_CHAT_FILE_BYTES); file.set([0x50, 0x4b, 0x03, 0x04]);
  const result = await validateChatFile(file, 'archive.zip', 'application/zip', limits, 'file');
  assert.deepEqual(result, { name: 'archive.zip', mime: 'application/octet-stream', kind: 'file', duration_ms: null });
  await assert.rejects(validateChatFile(Buffer.alloc(MAX_CHAT_FILE_BYTES + 1), 'large.zip', 'application/zip', limits, 'file'), /size limit/);
  await assert.rejects(validateChatFile(file, 'archive.zip', 'application/zip', { ...limits, fileBytes: file.length - 1 }, 'file'), /size limit/);
  await assert.rejects(validateChatFile(Buffer.alloc(MAX_CHAT_FILE_BYTES + 1), 'large.zip', '', { ...limits, fileBytes: MAX_CHAT_FILE_BYTES * 2 }, 'file'), /size limit/);
  await assert.rejects(validateChatFile(new Uint8Array(), 'empty.txt', '', limits, 'file'), /empty/);
});

test('all selected document, archive, media, code and unknown formats preserve their extensions as opaque files', async () => {
  const cases = [
    ['sheet.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    ['document.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['archive.7z', 'application/x-7z-compressed'], ['archive.tar.gz', 'application/gzip'],
    ['recording.mp3', 'audio/mpeg'], ['recording.mp4', 'audio/mp4'], ['recording.webm', 'audio/webm'],
    ['photo.png', 'image/png'], ['animation.gif', 'image/gif'], ['icon.svg', 'image/svg+xml'],
    ['page.html', 'text/html'], ['script.js', 'application/javascript'], ['program.exe', 'application/x-msdownload'],
    ['capture.custom-extension', ''], ['no-extension', ''], ['نموذج.dwg', 'application/octet-stream'],
  ];
  for (const [name, mime] of cases) {
    const result = await validateChatFile(new TextEncoder().encode('<script>synthetic test bytes</script>'), name, mime, limits, 'file');
    assert.deepEqual(result, { name, mime: 'application/octet-stream', kind: 'file', duration_ms: null });
    assert.equal(chatStorageContentType(result), 'application/octet-stream');
  }
});

test('MIME spoofing and invalid JPEG/PDF names never turn arbitrary bytes into an inline preview', async () => {
  const html = new TextEncoder().encode('<svg onload="alert(1)"></svg>');
  for (const [name, mime] of [['danger.jpg', 'image/jpeg'], ['danger.pdf', 'application/pdf'], ['danger.svg', 'image/jpeg'], ['danger.html', 'text/html\r\nX-Injected: true']]) {
    const file = await validateChatFile(html, name, mime, limits, 'file');
    assert.equal(file.kind, 'file'); assert.equal(file.mime, 'application/octet-stream');
    assert.equal(chatStorageContentType(file), 'application/octet-stream');
  }
  const brokenImage = await validateChatFile(Buffer.from([255, 216, 255, 217]), 'broken.jpg', 'image/jpeg', limits, 'file');
  assert.equal(brokenImage.kind, 'file');
  const pdf = await validateChatFile(new TextEncoder().encode('%PDF-1.7\n/Encrypt /JavaScript synthetic download'), 'protected.pdf', '', limits, 'file');
  assert.equal(pdf.mime, 'application/pdf'); assert.equal(pdf.kind, 'file');
  assert.equal(chatStorageContentType(pdf), 'application/octet-stream');
});

test('JPEG bytes are validated for preview even when the upload reservation MIME is generic', async () => {
  const image = await validateChatFile(Buffer.from(fixtures.jpeg, 'base64'), 'site.jpeg', 'application/octet-stream', limits, 'file');
  assert.deepEqual(image, { name: 'site.jpg', mime: 'image/jpeg', kind: 'image', duration_ms: null });
  assert.equal(chatStorageContentType(image), 'image/jpeg');
});

test('display names preserve Unicode and extensions while removing paths, controls and header-breaking characters', () => {
  assert.equal(safeGeneralChatName('../../project/报价.نسخة.xlsx'), '报价.نسخة.xlsx');
  const unsafe = safeGeneralChatName('C:\\folder\\report\u202e"\r\n\u0085\u2028.exe');
  assert.equal(unsafe.endsWith('.exe'), true);
  assert.doesNotMatch(unsafe, /[\\/\p{Cc}\p{Cf}\u2028\u2029"<>:|?*]/u);
  const long = safeGeneralChatName('اسم'.repeat(100) + '.docx');
  assert.ok(long.length <= 160); assert.ok(long.endsWith('.docx'));
  const emoji = safeGeneralChatName('😀'.repeat(100) + '.zip');
  assert.ok(emoji.length <= 160); assert.ok(emoji.endsWith('.zip')); assert.doesNotThrow(() => encodeURIComponent(emoji));
  assert.doesNotThrow(() => encodeURIComponent(safeGeneralChatName('lone\ud800.doc')));
  assert.equal(safeGeneralChatName('..\\..\\'), 'attachment');
  assert.equal(safeGeneralChatName('CON.txt'), '_CON.txt');
});

test('selected audio remains downloadable while voice notes retain byte validation and measured duration', async () => {
  for (const [mime, base64] of Object.entries(fixtures).filter(([mime]) => mime.startsWith('audio/'))) {
    const bytes = Buffer.from(base64, 'base64');
    const selected = await validateChatFile(bytes, 'uploaded-recording.bin', mime, limits, 'file');
    assert.equal(selected.kind, 'file'); assert.equal(selected.duration_ms, null);
    assert.equal(chatStorageContentType(selected), 'application/octet-stream');
    const recorded = await validateChatFile(bytes, 'voice-note', mime, limits, 'voice');
    assert.equal(recorded.kind, 'voice'); assert.ok(recorded.duration_ms > 0);
    assert.equal(chatStorageContentType(recorded), mime.split(';')[0]);
    await assert.rejects(validateChatFile(bytes, 'voice-note', mime, { ...limits, voiceSeconds: 0.01 }, 'voice'), /duration limit/);
  }
  await assert.rejects(validateChatFile(Buffer.from('arbitrary data'), 'voice.webm', 'audio/webm', limits, 'voice'));
  await assert.rejects(validateChatFile(Buffer.from('arbitrary data'), 'voice.mp3', 'audio/mpeg', limits, 'voice'), /unsupported/);
});
