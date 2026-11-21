import test from 'node:test';
import assert from 'node:assert/strict';
import { detectConflicts, findFreeSlots, mergeBusy } from '../src/chronos.js';

test('detectConflicts flags overlapping ranges only', () => {
  const busy = [{ start: '2026-11-23T09:00:00Z', end: '2026-11-23T10:00:00Z' }];
  const conflicts = detectConflicts(
    [
      { start: '2026-11-23T09:30:00Z', end: '2026-11-23T10:00:00Z' },
      { start: '2026-11-23T10:30:00Z', end: '2026-11-23T11:00:00Z' },
    ],
    busy,
  );
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].start, '2026-11-23T09:30:00Z');
});

test('findFreeSlots avoids busy ranges and respects working hours (IST)', () => {
  const slots = findFreeSlots({
    busy: [{ start: '2026-11-23T09:00:00Z', end: '2026-11-23T11:00:00Z' }], // 14:30-16:30 IST
    durationMin: 30,
    windowStart: '2026-11-23T03:30:00Z', // 09:00 IST
    windowEnd: '2026-11-24T15:30:00Z',
    workStartHour: 9,
    workEndHour: 18,
    tzOffsetMin: 330,
    count: 3,
  });
  assert.equal(slots.length, 3);
  for (const s of slots) {
    // 09:00 IST = 03:30 UTC. Slot must not overlap the busy block.
    const overlapsBusy = new Date(s.start) < new Date('2026-11-23T11:00:00Z')
      && new Date('2026-11-23T09:00:00Z') < new Date(s.end);
    assert.equal(overlapsBusy, false, `slot ${s.start} overlaps busy`);
  }
  assert.equal(slots[0].start, '2026-11-23T03:30:00.000Z'); // first gap at 09:00 IST
  assert.equal(slots[1].start, '2026-11-23T11:00:00.000Z'); // right after the busy block
});

test('findFreeSlots returns empty when the window is fully busy', () => {
  const slots = findFreeSlots({
    busy: [{ start: '2026-11-23T00:00:00Z', end: '2026-11-30T00:00:00Z' }],
    durationMin: 30,
    windowStart: '2026-11-23T03:30:00Z',
    windowEnd: '2026-11-24T03:30:00Z',
  });
  assert.deepEqual(slots, []);
});

test('mergeBusy merges overlaps', () => {
  const merged = mergeBusy([
    { start: '2026-11-23T09:00:00Z', end: '2026-11-23T10:00:00Z' },
    { start: '2026-11-23T09:30:00Z', end: '2026-11-23T11:00:00Z' },
    { start: '2026-11-23T12:00:00Z', end: '2026-11-23T13:00:00Z' },
  ]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].end, '2026-11-23T11:00:00.000Z');
});
