import test from 'node:test';
import assert from 'node:assert/strict';
import { typeScriptModules } from './helpers/load-typescript-module.mjs';

const { ChatIncomingTracker } = typeScriptModules()('components/chat/notificationState');
const snapshot = (seq, actor = 'alice') => ({ userId: actor, conversations: [{ id: 'thread', last_incoming_id: `message-${seq}`, last_incoming_seq: seq }] });
const incoming = (seq, sender = 'bob') => ({ conversation_id: 'thread', id: `message-${seq}`, seq, sender_id: sender });

test('saved history, own messages and read-state refreshes remain silent', () => {
  const tracker = new ChatIncomingTracker();
  assert.deepEqual(tracker.snapshot(snapshot(12)), []);
  assert.equal(tracker.incoming(incoming(13, 'alice')), null);
  assert.deepEqual(tracker.snapshot({ ...snapshot(12), unreadCount: 0 }), []);
  assert.equal(tracker.incoming(incoming(12)), null);
});

test('realtime and polling share one sequence watermark in either arrival order', () => {
  const tracker = new ChatIncomingTracker(); tracker.snapshot(snapshot(12));
  assert.equal(tracker.incoming(incoming(13)).seq, 13);
  assert.deepEqual(tracker.snapshot(snapshot(13)), []);
  assert.deepEqual(tracker.snapshot(snapshot(12)), []);
  assert.equal(tracker.incoming(incoming(13)), null);
  assert.equal(tracker.snapshot(snapshot(14))[0].seq, 14);
  assert.equal(tracker.incoming(incoming(14)), null);
});

test('account changes seed a fresh silent baseline; missing metadata does not replay history', () => {
  const tracker = new ChatIncomingTracker(); tracker.snapshot(snapshot(12));
  assert.deepEqual(tracker.snapshot(snapshot(50, 'bob')), []);
  assert.equal(tracker.incoming(incoming(51, 'bob')), null);
  tracker.reset(); assert.equal(tracker.incoming(incoming(52)), null);
  tracker.snapshot({ userId: 'alice', conversations: [{ id: 'thread' }] });
  assert.equal(tracker.incoming(incoming(52)), null);
  assert.deepEqual(tracker.snapshot(snapshot(52)), []);
  assert.equal(tracker.incoming(incoming(53)).seq, 53);
});

test('new conversations notify, while malformed or stale incoming events are ignored', () => {
  const tracker = new ChatIncomingTracker(); tracker.snapshot({ userId: 'alice', conversations: [] });
  for (const value of [null, {}, incoming(-1), incoming(1.5), { ...incoming(1), sender_id: null }, { ...incoming(1), id: '' }]) assert.equal(tracker.incoming(value), null);
  assert.equal(tracker.incoming(incoming(1)).seq, 1);
  assert.equal(tracker.incoming(incoming(1)), null);
});
