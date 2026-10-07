// Share ordinary work; a forced request must run after any ordinary job finishes.
export class Jobs {
  pending = new Map();
  run(key, force, work) {
    const current = this.pending.get(key);
    if (current) {
      if (!force || current.force) return current.promise;
      return current.followup ||= current.promise.catch(() => {}).then(() => this.run(key, true, work));
    }
    const entry = {force};
    entry.promise = Promise.resolve().then(work).finally(() => {
      if (this.pending.get(key) === entry) this.pending.delete(key);
    });
    this.pending.set(key, entry);
    return entry.promise;
  }
  async drain() { while (this.pending.size) await Promise.allSettled([...this.pending.values()].map(job => job.followup || job.promise)); }
}
