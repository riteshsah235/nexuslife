import{boundedResponseText}from'../boundedResponse.js';
// Calendar connector: read-only free/busy lookup used by Chronos and the Verifier.
// Uses Google's freeBusy endpoint, which returns busy time ranges only. Event
// titles, attendees, locations and descriptions are never requested or stored.

export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';

export async function listBusy(accessToken, { timeMin, timeMax }) {
  const start=Date.parse(timeMin),end=Date.parse(timeMax);
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start||end-start>7*86400000)throw Error('Calendar read outside bounded window');
  const res = await fetch('https://www.googleapis.com/calendar/v3/freeBusy', {
    method: 'POST',redirect:'error',
    headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ timeMin: new Date(timeMin).toISOString(), timeMax: new Date(timeMax).toISOString(), items: [{ id: 'primary' }] }),
    signal: AbortSignal.timeout(30000),
  });
  if(!res.ok)throw Error('Calendar free/busy unavailable');
  const data=JSON.parse(await boundedResponseText(res,200000));
  const primary = data.calendars?.primary;
  // A missing calendar or any per-calendar error means availability is unknown.
  if (!primary || (primary.errors || []).length) throw new Error('calendar free/busy unavailable');
  return (primary.busy || [])
    .filter((b) => b && Number.isFinite(Date.parse(b.start)) && Number.isFinite(Date.parse(b.end)))
    .map((b) => ({ start: new Date(b.start).toISOString(), end: new Date(b.end).toISOString() }));
}
