import {createHash} from 'node:crypto';
export const fingerprint = value => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');

// Bounded LRU: only immutable parsed rows and calculation results live here.
export class CalculationCache {
  constructor(budget = 64*1024*1024) {
    if(!Number.isSafeInteger(budget)||budget<0)throw new RangeError('CalculationCache budget must be a nonnegative safe integer');
    this.budget=budget; this.entries=new Map(); this.bytes=0; this.hits=0; this.misses=0;
  }
  memo(key, bytes, compute) {
    const cached=this.entries.get(key);
    if(cached){this.hits++;this.entries.delete(key);this.entries.set(key,cached);return cached.value;}
    if(typeof bytes!=='number'||!Number.isFinite(bytes)||bytes<0)throw new RangeError('CalculationCache entry size must be a finite nonnegative number');
    // Even a zero-size estimate occupies an entry; charge at least one byte.
    bytes=Math.max(1,Math.ceil(bytes));
    this.misses++;const value=compute();
    if(this.budget>0&&bytes<=this.budget){
      while(this.bytes+bytes>this.budget&&this.entries.size){const first=this.entries.keys().next().value;this.bytes-=this.entries.get(first).bytes;this.entries.delete(first);}
      this.entries.set(key,{value,bytes});this.bytes+=bytes;
    }
    return value;
  }
  stats(){return {hits:this.hits,misses:this.misses,estimatedBytes:this.bytes,entries:this.entries.size,budgetBytes:this.budget};}
}
