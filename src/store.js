import fs from 'node:fs';
import path from 'node:path';

// Minimal JSON document store: one file per collection, in-memory cache,
// atomic writes (tmp file + rename). Single-user MVP storage; the README
// documents the Postgres migration path.

export class Store {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.collections = new Map();
    this.mutationQueue = Promise.resolve();
  }

  // Demo storage only. Serialize async read-modify-write work in one process.
  mutate(work) {
    const task = this.mutationQueue.then(() => work(this));
    this.mutationQueue = task.catch(() => {});
    return task;
  }

  _file(name) {
    return path.join(this.dir, `${name}.json`);
  }

  _load(name) {
    if (this.collections.has(name)) return this.collections.get(name);
    let docs = [];
    try {
      docs = JSON.parse(fs.readFileSync(this._file(name), 'utf8'));
    } catch { /* missing or empty file */ }
    this.collections.set(name, docs);
    return docs;
  }

  _save(name) {
    const docs = this.collections.get(name) || [];
    const tmp = this._file(name) + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(docs, null, 1));
    fs.renameSync(tmp, this._file(name));
  }

  all(name) {
    return [...this._load(name)];
  }

  get(name, id) {
    return this._load(name).find((d) => d.id === id) || null;
  }

  findBy(name, match) { return this._load(name).filter(d => Object.entries(match).every(([k,v]) => d[k] === v)); }

  find(name, predicate) {
    return this._load(name).filter(predicate);
  }

  findOne(name, predicate) {
    return this._load(name).find(predicate) || null;
  }

  insert(name, doc) {
    const docs = this._load(name);
    docs.push(doc);
    this._save(name);
    return doc;
  }

  update(name, id, patch) {
    const docs = this._load(name);
    const idx = docs.findIndex((d) => d.id === id);
    if (idx === -1) return null;
    docs[idx] = { ...docs[idx], ...(typeof patch === 'function' ? patch(docs[idx]) : patch) };
    this._save(name);
    return docs[idx];
  }

  upsertBy(name, key, doc) {
    const existing = this.findOne(name, (d) => Object.entries(key).every(([k, v]) => d[k] === v));
    if (existing) return this.update(name, existing.id, doc);
    return this.insert(name, doc);
  }

  remove(name, predicate) {
    const docs = this._load(name);
    const kept = docs.filter((d) => !predicate(d));
    this.collections.set(name, kept);
    this._save(name);
    return docs.length - kept.length;
  }

  // Idempotency: insert only when no doc matches the key. Returns [doc, created].
  insertOnce(name, key, doc) {
    const existing = this.findOne(name, (d) => Object.entries(key).every(([k, v]) => d[k] === v));
    if (existing) return [existing, false];
    return [this.insert(name, doc), true];
  }
}
