import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const exports = {};
const source = ts.transpileModule(readFileSync('src/lib/measurements/registrationOpening.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
new Function('exports', source)(exports);
const { registrationRoomTypes, registrationRoomOptions, normalizeRegistrationOpening, normalizeOpeningEdit } = exports;
const rooms = { 'Front facade': 'واجهة امامية', 'Side facade': 'واجهة جانبية', 'Facade kitchen': 'مطبخ واجهة' };
const base = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', floor: 'Ground floor', width: 120, height: 150, quantity: 2, structuralType: 'Window', openingType: 'Sliding', hasArch: false };

test('the three facade locations remain canonical presets with exact Arabic labels in both room pickers', () => {
  const ar = JSON.parse(readFileSync('messages/ar.json', 'utf8'));
  const en = JSON.parse(readFileSync('messages/en.json', 'utf8'));
  for (const [room, arabic] of Object.entries(rooms)) {
    assert.equal(registrationRoomTypes.filter(value => value === room).length, 1);
    assert.equal(registrationRoomOptions.filter(value => value === room).length, 1);
    assert.equal(ar.terms[room], arabic);
    assert.equal(ar.initialStep.rooms[room], arabic);
    assert.equal(en.terms[room], room);
    assert.equal(en.initialStep.rooms[room], room);
  }
  assert.equal(registrationRoomOptions.at(-1), 'Other');
  for (const legacy of ['Hall', 'Lightwell', 'Cold kitchen', 'Hot kitchen', 'Facade hall', 'Facade room', 'Lightwell kitchen', 'Lightwell room', 'Hawli']) {
    assert.ok(registrationRoomOptions.includes(legacy), legacy);
  }
});

test('new room values survive creation, quantity, serialized device payloads and stale-safe edits without custom text', () => {
  for (const room of Object.keys(rooms)) {
    const opening = normalizeRegistrationOpening({ ...base, room, otherRoom: 'discarded stale custom text' });
    assert.ok(opening);
    assert.equal(opening.room, room);
    assert.equal(opening.otherRoom, '');
    assert.equal(opening.quantity, 2);
    assert.deepEqual(normalizeRegistrationOpening(JSON.parse(JSON.stringify(opening))), opening);
    const edit = normalizeOpeningEdit({ previous: opening, opening: { ...opening, width: 135 } });
    assert.ok(edit);
    assert.equal(edit.previous.room, room);
    assert.equal(edit.opening.room, room);
    assert.equal(edit.opening.width, 135);
    assert.equal(edit.previous.width, 120);
    const internal = normalizeRegistrationOpening({ ...base, room, workArea: 'internal' });
    assert.equal(internal.room, room);
  }
});

test('new room choices do not bypass floor, custom-room or unknown-room validation', () => {
  for (const room of Object.keys(rooms)) {
    assert.equal(normalizeRegistrationOpening({ ...base, room, floor: '' }), null);
  }
  for (const room of ['', 'Unknown facade', ...Object.values(rooms)]) {
    assert.equal(normalizeRegistrationOpening({ ...base, room }), null);
  }
  assert.equal(normalizeRegistrationOpening({ ...base, room: 'Other', otherRoom: '' }), null);
  assert.equal(normalizeRegistrationOpening({ ...base, room: 'Other', otherRoom: 'Existing custom location' }).otherRoom, 'Existing custom location');
});
