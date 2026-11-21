// Calendar connector: read-only busy lookup used by Chronos and the Verifier.

export async function listBusy(accessToken, { timeMin, timeMax }) {
  const params = new URLSearchParams({
    timeMin: new Date(timeMin).toISOString(),
    timeMax: new Date(timeMax).toISOString(),
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: '50',
  });
  const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${params}`, {
    headers: { authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`calendar ${res.status}: ${text.slice(0, 200)}`);
  }
  const data = await res.json();
  return (data.items || [])
    .filter((e) => e.start && e.end && e.transparency !== 'transparent')
    .map((e) => ({
      start: e.start.dateTime || e.start.date,
      end: e.end.dateTime || e.end.date,
      summary: e.summary || '(busy)',
    }));
}
