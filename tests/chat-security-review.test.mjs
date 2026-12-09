import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as pdfLib from 'pdf-lib';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const { validateChatFile } = typeScriptModules({ 'pdf-lib': pdfLib })('lib/chat/files');
const media = JSON.parse(fs.readFileSync(new URL('./fixtures/employee-chat-media.json', import.meta.url),'utf8'));
const source = Buffer.from(media['audio/mp4'],'base64');
const limits = { fileBytes:2097152, voiceBytes:2097152, voiceSeconds:120 };

function boxes(bytes) {
  const result = [];
  for (let p=0;p<bytes.length;) {
    const size=bytes.readUInt32BE(p);
    assert.ok(size>=8 && p+size<=bytes.length);
    result.push({type:bytes.toString('ascii',p+4,p+8),payload:bytes.subarray(p+8,p+size),bytes:bytes.subarray(p,p+size)});
    p+=size;
  }
  return result;
}
function box(type,payload) {
  const header=Buffer.alloc(8); header.writeUInt32BE(payload.length+8); header.write(type,4); return Buffer.concat([header,payload]);
}
function integers(...values) { const b=Buffer.alloc(values.length*4); values.forEach((n,i)=>b.writeUInt32BE(n,i*4)); return b; }

test('MP4 fragment decode timestamps cannot hide a recording beyond the duration limit',async()=>{
  const bytes=Buffer.from(source);
  // Keep the first fragment at time zero and move the second fragment beyond
  // 120 seconds. Summing sample durations alone incorrectly reports 220 ms.
  const type=bytes.lastIndexOf(Buffer.from('tfdt'));
  assert.ok(type>0); assert.equal(bytes[type+4],1);
  bytes.writeBigUInt64BE(48000n*1000n,type+8);
  await assert.rejects(validateChatFile(bytes,'long-gap.m4a','audio/mp4',limits),/duration limit/);
});

test('MP4 sample timing enforces the duration limit when declared mdhd duration is forged',async()=>{
  const top=boxes(source), moov=top.find(x=>x.type==='moov');
  const firstAudio=top.find(x=>x.type==='mdat').payload.subarray(0,959);
  // Repeat a genuine encoded audio sample in a regular (nonfragmented) MP4.
  // Its stts timeline exceeds 120 seconds; mdhd falsely declares one ms.
  const samples=2100, delta=2880;
  function rewrite(container,offset) {
    return Buffer.concat(boxes(container).filter(x=>x.type!=='mvex').map(part=>{
      if (['trak','mdia','minf','stbl'].includes(part.type)) return box(part.type,rewrite(part.payload,offset));
      if(part.type==='mdhd') {
        const payload=Buffer.from(part.payload); assert.equal(payload[0],1);
        payload.writeBigUInt64BE(48n,24); return box(part.type,payload);
      }
      if(part.type==='stts') return box('stts',integers(0,1,samples,delta));
      if(part.type==='stsc') return box('stsc',integers(0,1,1,samples,1));
      if(part.type==='stsz') return box('stsz',integers(0,firstAudio.length,samples));
      if(part.type==='stco') return box('stco',integers(0,1,offset));
      return part.bytes;
    }));
  }
  const ftyp=top.find(x=>x.type==='ftyp').bytes;
  let rewritten=box('moov',rewrite(moov.payload,0));
  rewritten=box('moov',rewrite(moov.payload,ftyp.length+rewritten.length+8));
  const payload=Buffer.alloc(firstAudio.length*samples);
  for(let i=0;i<samples;i++)firstAudio.copy(payload,i*firstAudio.length);
  const bytes=Buffer.concat([ftyp,rewritten,box('mdat',payload)]);
  assert.ok(bytes.length<limits.voiceBytes);
  await assert.rejects(validateChatFile(bytes,'forged-short.m4a','audio/mp4',limits),/duration limit/);
});
