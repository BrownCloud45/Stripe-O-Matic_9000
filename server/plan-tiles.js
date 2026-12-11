// Background preparation of PDF plan sheets as image tile pyramids (MuPDF + sharp in worker threads).
// The browser then pans and zooms plans like map imagery instead of re-rendering vectors with pdf.js.
import { Worker } from 'node:worker_threads';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const VERSION = 1;

export class PlanTiler {
  constructor(dataDir) {
    this.base = path.join(dataDir, 'plans');
    const cores = (os.availableParallelism?.() || os.cpus().length || 2);
    // PLAN_TILE_WORKERS caps the renderers (each can use ~400 MB on a big sheet) — set 1 on small cloud servers
    this.size = Number(process.env.PLAN_TILE_WORKERS) || Math.max(1, Math.min(3, Math.floor(cores / 3)));
    this.threads = Math.max(1, Math.floor(cores / this.size));
    this.workers = [];
    this.queue = [];
    this.inflight = new Map();   // key -> job
    this.failed = new Map();     // key -> message
    this.counts = new Map();     // planKey -> page count
    this.metas = new Map();      // key -> meta
    this.available = null;       // null = unknown until the first worker starts
    this.seq = 0;
  }

  dir(projectId, planId, n) { return path.join(this.base, path.basename(projectId), `${path.basename(planId)}.tiles`, `p${Number(n)}`); }
  pdf(projectId, planId) { return path.join(this.base, path.basename(projectId), `${path.basename(planId)}.pdf`); }

  meta(projectId, planId, n) {
    const key = `${projectId}/${planId}/${n}`;
    if (this.metas.has(key)) return this.metas.get(key);
    try {
      const m = JSON.parse(fs.readFileSync(path.join(this.dir(projectId, planId, n), 'meta.json'), 'utf8'));
      if (m.v !== VERSION) return null;
      this.metas.set(key, m);
      return m;
    } catch { return null; }
  }

  // ---------- worker pool ----------
  startWorkers() {
    if (this.workers.length || this.available === false) return;
    for (let i = 0; i < this.size; i++) this.startOne();
  }
  startOne() {
    const w = new Worker(new URL('./plan-tile-worker.js', import.meta.url), { workerData: { threads: this.threads } });
    const slot = { w, busy: null, ready: false, dead: false };
    w.on('message', msg => this.onMessage(slot, msg));
    w.on('error', e => { console.error('Plan tile worker error:', e.message); this.onCrash(slot); });
    w.on('exit', code => { if (code !== 0) this.onCrash(slot); });
    this.workers.push(slot);
  }
  onCrash(slot) {
    if (slot.dead) return;
    slot.dead = true;
    const job = slot.busy;
    slot.busy = null;
    this.workers = this.workers.filter(s => s !== slot);
    if (job) this.finish(job, null, 'The renderer stopped while preparing this sheet (out of memory?).');
    if (this.available !== false) setTimeout(() => { if (this.workers.length < this.size) this.startOne(); }, 1000);
  }
  onMessage(slot, msg) {
    if (msg.type === 'ready') { slot.ready = true; this.available = true; this.pump(); return; }
    if (msg.type === 'unavailable') {
      if (this.available !== true) {
        this.available = false;
        console.warn(`PDF plan tiles disabled (${msg.error}). Run "npm install" to add mupdf and sharp; plans still work with in-browser rendering.`);
        for (const s of this.workers) s.w.terminate();
        this.workers = [];
        for (const j of this.queue) j.reject?.(new Error('unavailable'));
        this.queue = [];
      }
      return;
    }
    const job = slot.busy;
    slot.busy = null;
    if (job && msg.id === job.id) this.finish(job, msg.type === 'done' ? msg.result : null, msg.type === 'error' ? msg.error : null);
    this.pump();
  }
  finish(job, result, error) {
    this.inflight.delete(job.key);
    if (error) {
      if (job.kind === 'page') { this.failed.set(job.key, error); console.warn(`Plan sheet ${job.key}: ${error}`); }
      job.reject?.(new Error(error));
    } else {
      if (job.kind === 'page' && !fs.existsSync(job.pdfPath)) {
        fs.rmSync(path.dirname(job.outDir), { recursive: true, force: true }); // plan was removed meanwhile
        return;
      }
      if (job.kind === 'page') this.metas.set(job.key, result);
      job.resolve?.(result);
    }
  }
  pump() {
    for (const slot of this.workers) {
      if (!slot.ready || slot.busy) continue;
      this.queue.sort((a, b) => b.prio - a.prio || a.seq - b.seq);
      const job = this.queue.shift();
      if (!job) return;
      slot.busy = job;
      this.inflight.set(job.key, job);
      slot.w.postMessage({ id: job.id, kind: job.kind, pdfPath: job.pdfPath, page: job.page, outDir: job.outDir });
    }
  }
  enqueue(job) {
    this.startWorkers();
    job.id = ++this.seq;
    job.seq = job.id;
    this.queue.push(job);
    this.pump();
    return job;
  }

  // ---------- public ----------
  async pageCount(projectId, planId) {
    const pk = `${projectId}/${planId}`;
    if (this.counts.has(pk)) return this.counts.get(pk);
    const pending = this.queue.find(j => j.key === `${pk}/count`) || this.inflight.get(`${pk}/count`);
    const p = pending?.promise || (() => {
      const job = { kind: 'count', key: `${pk}/count`, pdfPath: this.pdf(projectId, planId), prio: 1000 };
      job.promise = new Promise((resolve, reject) => { job.resolve = resolve; job.reject = reject; });
      this.enqueue(job);
      return job.promise;
    })();
    const r = await p;
    this.counts.set(pk, r.pages);
    return r.pages;
  }

  /** Queue every page that has no tiles yet; `focus` pages jump the queue. */
  async status(projectId, planId, focus = []) {
    if (!fs.existsSync(this.pdf(projectId, planId))) return { available: this.available !== false, pages: [] };
    if (this.available === false) return { available: false, pages: [] };
    let count;
    try { count = await this.pageCount(projectId, planId); } catch (e) { return { available: this.available !== false, error: e.message, pages: [] }; }
    const pages = [];
    for (let n = 1; n <= count; n++) {
      const key = `${projectId}/${planId}/${n}`;
      const meta = this.meta(projectId, planId, n);
      if (meta) { pages.push({ n, state: 'ready', meta }); continue; }
      if (this.failed.has(key)) { pages.push({ n, state: 'failed', error: this.failed.get(key) }); continue; }
      const prio = focus.includes(n) ? 100 - focus.indexOf(n) : 0;
      if (this.inflight.has(key)) { pages.push({ n, state: 'working' }); continue; }
      const queued = this.queue.find(j => j.key === key);
      if (queued) queued.prio = Math.max(queued.prio, prio);
      else this.enqueue({ kind: 'page', key, projectId, planId, page: n, pdfPath: this.pdf(projectId, planId), outDir: this.dir(projectId, planId, n), prio });
      pages.push({ n, state: 'queued' });
    }
    this.pump();
    return { available: this.available !== false, pages };
  }

  /** Drop queued work and cached state for a removed plan (files are deleted by the caller). */
  forget(projectId, planId) {
    const pk = `${projectId}/${planId}`;
    this.queue = this.queue.filter(j => !j.key.startsWith(pk + '/'));
    for (const k of [...this.metas.keys()]) if (k.startsWith(pk + '/')) this.metas.delete(k);
    for (const k of [...this.failed.keys()]) if (k.startsWith(pk + '/')) this.failed.delete(k);
    this.counts.delete(pk);
  }
  reset() { this.queue = []; this.metas.clear(); this.failed.clear(); this.counts.clear(); }
  forgetProject(projectId) {
    this.queue = this.queue.filter(j => !j.key.startsWith(projectId + '/'));
    for (const m of [this.metas, this.failed, this.counts]) for (const k of [...m.keys()]) if (k.startsWith(projectId + '/')) m.delete(k);
  }
}
