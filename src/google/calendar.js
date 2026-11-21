// Calendar connector: read-only free/busy lookup used by Chronos and the Verifier.
// Uses Google's freeBusy endpoint, which returns busy time ranges only. Event
// titles, attendees, locations and descriptions are never requested or stored.

export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';

export async function listBusy(accessToken, { timeMin, timeMax }) {
  const res = await fetch('https://www.googleapis.com/calendar/v3/freeBusy', {
    method: 'POST',
    headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ timeMin: new Date(timeMin).toISOString(), timeMax: new Date(timeMax).toISOString(), items: [{ id: 'primary' }] }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`calendar ${res.status}: ${text.slice(0, 200)}`);
  }
  const data = await res.json();
  const primary = data.calendars?.primary;
  // A missing calendar or any per-calendar error means availability is unknown.
  if (!primary || (primary.errors || []).length) throw new Error('calendar free/busy unavailable');
  return (primary.busy || [])
    .filter((b) => b && Number.isFinite(Date.parse(b.start)) && Number.isFinite(Date.parse(b.end)))
    .map((b) => ({ start: new Date(b.start).toISOString(), end: new Date(b.end).toISOString() }));
}
