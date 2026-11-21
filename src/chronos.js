// Chronos: deterministic calendar math. No LLM involved.

function ms(date) { return new Date(date).getTime(); }

export function overlaps(aStart, aEnd, bStart, bEnd) {
  return ms(aStart) < ms(bEnd) && ms(bStart) < ms(aEnd);
}

// busy: [{start, end}] ISO strings. Returns [{start, end, with}] conflicts.
export function detectConflicts(proposed, busy) {
  const conflicts = [];
  for (const p of proposed) {
    for (const b of busy) {
      if (overlaps(p.start, p.end, b.start, b.end)) {
        conflicts.push({ start: p.start, end: p.end, with: b });
      }
    }
  }
  return conflicts;
}

function dayWindow(dayStartUtcMs, workStartHour, workEndHour, tzOffsetMin) {
  // Work hours expressed in the user's local offset, returned as UTC ms.
  const localDay = new Date(dayStartUtcMs + tzOffsetMin * 60000);
  localDay.setUTCHours(0, 0, 0, 0);
  const dayBaseUtc = localDay.getTime() - tzOffsetMin * 60000;
  return {
    start: dayBaseUtc + workStartHour * 3600000,
    end: dayBaseUtc + workEndHour * 3600000,
  };
}

// Find up to `count` free slots of durationMin inside [windowStart, windowEnd],
// within local working hours, avoiding busy ranges plus a buffer on each side.
export function findFreeSlots({
  busy = [],
  durationMin = 30,
  windowStart,
  windowEnd,
  workStartHour = 9,
  workEndHour = 21,
  tzOffsetMin = 330,
  count = 3,
  bufferMin = 0,
}) {
  const slots = [];
  const sortedBusy = busy
    .map((b) => ({ start: ms(b.start) - bufferMin * 60000, end: ms(b.end) + bufferMin * 60000 }))
    .sort((a, b) => a.start - b.start);

  const startMs = ms(windowStart);
  const endMs = ms(windowEnd);
  let cursorDay = startMs - (startMs % 86400000);

  while (cursorDay < endMs && slots.length < count) {
    const { start: dayStart, end: dayEnd } = dayWindow(cursorDay, workStartHour, workEndHour, tzOffsetMin);
    let cursor = Math.max(dayStart, startMs);
    const limit = Math.min(dayEnd, endMs);

    for (const b of sortedBusy) {
      if (b.end <= cursor) continue;
      if (b.start >= limit) break;
      if (b.start - cursor >= durationMin * 60000) {
        slots.push({ start: new Date(cursor).toISOString(), end: new Date(cursor + durationMin * 60000).toISOString() });
        if (slots.length >= count) break;
      }
      cursor = Math.max(cursor, b.end);
    }
    if (slots.length < count && limit - cursor >= durationMin * 60000) {
      slots.push({ start: new Date(cursor).toISOString(), end: new Date(cursor + durationMin * 60000).toISOString() });
    }
    cursorDay += 86400000;
  }
  return slots;
}

// Merge overlapping busy ranges (calendar hygiene before slot math).
export function mergeBusy(busy) {
  const sorted = busy.map((b) => ({ start: ms(b.start), end: ms(b.end) })).sort((a, b) => a.start - b.start);
  const out = [];
  for (const b of sorted) {
    const last = out[out.length - 1];
    if (last && b.start <= last.end) last.end = Math.max(last.end, b.end);
    else out.push({ ...b });
  }
  return out.map((b) => ({ start: new Date(b.start).toISOString(), end: new Date(b.end).toISOString() }));
}
