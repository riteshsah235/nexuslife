// Durable, read-only work queue. No provider writes are allowed in handlers.
import crypto from 'node:crypto';

const iso = n => new Date(n).toISOString();
export class WorkQueue {
  constructor({ store, handlers = {}, canRun = async () => true, now = () => Date.now(), leaseMs = 300000, maxAttempts = 3 }) {
    Object.assign(this, { store, handlers, canRun, now, leaseMs, maxAttempts });
    this.running = false;
  }
  async enqueue(userId, kind, key, payload = {}) {
    if (!userId || !['sync', 'event'].includes(kind)) throw new Error('Unsupported work');
    return this.store.mutate(async tx => {
      const existing = (await tx.findBy('jobs', { userId, kind, key })).find(j => kind === 'event' || key.startsWith('hourly-') || ['queued','running'].includes(j.status));
      if (existing) return existing;
      return tx.insert('jobs', { id: 'job-' + crypto.randomUUID(), userId, kind, key, payload,
        status: 'queued', attempts: 0, createdAt: iso(this.now()), availableAt: iso(this.now()) });
    });
  }
  async claim() {
    return this.store.mutate(async tx => {
      const now = this.now();
      const jobs = await tx.all('jobs');
      const activeOwners = new Set(jobs.filter(j=>j.status==='running' && Date.parse(j.leaseUntil)>now).map(j=>j.userId));
      const lastClaim = new Map();
      for(const j of jobs) if(j.startedAt) lastClaim.set(j.userId,Math.max(lastClaim.get(j.userId)||0,j.claimOrder || Date.parse(j.startedAt)||0));
      const nextClaimOrder=Math.max(0,...jobs.map(j=>j.claimOrder || Date.parse(j.startedAt)||0))+1;
      const candidates = jobs.filter(j => !activeOwners.has(j.userId) && (
        (j.status === 'queued' && Date.parse(j.availableAt) <= now) ||
        (j.status === 'running' && Date.parse(j.leaseUntil) <= now)))
        .sort((a,b)=>(lastClaim.get(a.userId)||0)-(lastClaim.get(b.userId)||0) || Date.parse(a.createdAt)-Date.parse(b.createdAt));
      for (const j of candidates) {
        // Trusted configuration pause is not a failed attempt. Do not claim,
        // reserve quota or change checkpoints until the dispatcher can resume.
        if (!await this.canRun(j,tx)) continue;
        if (j.attempts >= this.maxAttempts) {
          await tx.update('jobs', j.id, { status: 'failed', error: 'Retry limit reached. Review before retrying.', finishedAt: iso(now) });
          continue;
        }
        return tx.update('jobs', j.id, { status: 'running', attempts: j.attempts + 1,
          claimId: crypto.randomUUID(), claimOrder:nextClaimOrder, startedAt: iso(now), leaseUntil: iso(now + this.leaseMs) });
      }
      return null;
    });
  }
  async settle(job, patch) {
    return this.store.mutate(async tx => {
      const current = await tx.get('jobs', job.id);
      if (current?.status !== 'running' || current.claimId !== job.claimId) return false;
      await tx.update('jobs', job.id, { ...patch, leaseUntil: null, claimId: null });
      return true;
    });
  }
  async tick({ limit = 12 } = {}) {
    if (this.running) return 0;
    this.running = true;
    let completed = 0;
    try {
      for (let i = 0; i < limit; i++) {
        const job = await this.claim();
        if (!job) break;
        try {
          if (!this.handlers[job.kind]) throw new Error('Handler unavailable');
          const result = await this.handlers[job.kind](job);
          await this.settle(job, { status: 'done', result, error: null, finishedAt: iso(this.now()) });
          completed++;
        } catch {
          // Do not persist provider errors, message bodies, tokens or URLs.
          const failed = job.attempts >= this.maxAttempts;
          await this.settle(job, { status: failed ? 'failed' : 'queued',
            error: failed ? 'Work failed after bounded retries. Reconnect Gmail or retry later.' : 'Temporary failure. A bounded retry is scheduled.',
            availableAt: iso(this.now() + Math.min(3600000, 60000 * 5 ** (job.attempts - 1))),
            ...(failed ? { finishedAt: iso(this.now()) } : {}) });
        }
      }
    } finally { this.running = false; }
    return completed;
  }
  async retry(userId, id) {
    return this.store.mutate(async tx => {
      const job = await tx.get('jobs', id);
      if (!job || job.userId !== userId || job.status !== 'failed') return null;
      return tx.update('jobs', id, { status: 'queued', attempts: 0, availableAt: iso(this.now()), error: null, finishedAt: null });
    });
  }
  async cancel(userId) {
    return this.store.mutate(async tx => {
      for (const j of await tx.findBy('jobs', { userId })) {
        if (['queued','running'].includes(j.status)) await tx.update('jobs', j.id, { status: 'cancelled', claimId: null, leaseUntil: null });
      }
    });
  }
}
