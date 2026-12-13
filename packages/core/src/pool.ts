import type { AgentId, Slot } from './types.ts';
import { Store, type SlotState } from './store.ts';

export type Outcome = 'ok' | 'quota' | 'login' | 'error';

export interface Lease { slot: Slot; agent: AgentId }

export class PoolExhausted extends Error {
  agent: AgentId;
  retryAt: number | null;
  constructor(agent: AgentId, retryAt: number | null, msg: string) { super(msg); this.agent = agent; this.retryAt = retryAt; }
}

export interface PoolOptions {
  now?: () => number;
  /** First quota cooldown; doubles per consecutive failure up to maxCooldownMs. */
  baseCooldownMs?: number;
  maxCooldownMs?: number;
  /** A slot that needs login stays out until `reset()` or a successful ping. */
  loginCooldownMs?: number;
}

interface Waiter { agent: AgentId; resolve: (l: Lease) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> | null }

/**
 * Slots of the same agent (e.g. AGY accounts 1..5) share one brain and differ only in
 * quota. The pool hands out the least-recently-used healthy free slot so parallel work
 * spreads across accounts, and remembers cooldowns across runs.
 */
export class SlotPool {
  private busy = new Set<string>();
  private waiters: Waiter[] = [];
  private mem = new Map<string, SlotState>();
  private readonly now: () => number;
  private readonly base: number; private readonly max: number; private readonly loginMs: number;

  private slots: Partial<Record<AgentId, Slot[]>>;
  private store: Store | undefined;

  constructor(slots: Partial<Record<AgentId, Slot[]>>, store?: Store, o: PoolOptions = {}) {
    this.slots = slots; this.store = store;
    this.now = o.now ?? Date.now;
    this.base = o.baseCooldownMs ?? 5 * 60_000;
    this.max = o.maxCooldownMs ?? 2 * 3_600_000;
    this.loginMs = o.loginCooldownMs ?? 24 * 3_600_000;
  }

  private state(id: string): SlotState {
    let s = this.mem.get(id) ?? this.store?.getSlot(id);
    if (!s) s = { slotId: id, cooldownUntil: 0, fails: 0, reason: '', lastUsed: 0, uses: 0 };
    this.mem.set(id, s);
    return s;
  }
  private save(s: SlotState) { this.mem.set(s.slotId, s); this.store?.putSlot(s); }

  private usable(slot: Slot): boolean { return this.state(slot.id).cooldownUntil <= this.now(); }

  /** Earliest time any slot of this agent comes back, or null if none ever will without intervention. */
  private nextAvailable(agent: AgentId): number | null {
    const list = this.slots[agent] ?? [];
    const times = list.map((s) => this.state(s.id)).filter((s) => s.reason !== 'login').map((s) => s.cooldownUntil);
    return times.length ? Math.min(...times) : null;
  }

  private pick(agent: AgentId): Slot | undefined {
    return (this.slots[agent] ?? [])
      .filter((s) => !this.busy.has(s.id) && this.usable(s))
      .sort((a, b) => this.state(a.id).lastUsed - this.state(b.id).lastUsed || a.id.localeCompare(b.id, undefined, { numeric: true }))[0];
  }

  /**
   * Get a slot. Waits for a busy slot to free up, and for a cooling slot to recover
   * if that happens within maxWaitMs; otherwise throws PoolExhausted.
   */
  acquire(agent: AgentId, maxWaitMs = 0): Promise<Lease> {
    if (!(this.slots[agent]?.length)) return Promise.reject(new PoolExhausted(agent, null, `no slots for agent "${agent}"`));
    const slot = this.pick(agent);
    if (slot) return Promise.resolve(this.take(agent, slot));

    const anyBusyHealthy = (this.slots[agent] ?? []).some((s) => this.busy.has(s.id));
    const next = this.nextAvailable(agent);
    const coolingWait = next === null ? Infinity : Math.max(0, next - this.now());
    if (!anyBusyHealthy && coolingWait > maxWaitMs) {
      return Promise.reject(new PoolExhausted(agent, next,
        next === null ? `every ${agent} slot needs login` : `every ${agent} slot is cooling down (back in ${Math.ceil(coolingWait / 1000)}s)`));
    }
    return new Promise<Lease>((resolve, reject) => {
      const w: Waiter = { agent, resolve, reject, timer: null };
      // Wake up when the earliest cooldown expires even if nothing is released.
      if (!anyBusyHealthy && next !== null) w.timer = setTimeout(() => this.drain(), coolingWait + 5);
      this.waiters.push(w);
    });
  }

  private take(agent: AgentId, slot: Slot): Lease {
    this.busy.add(slot.id);
    const s = this.state(slot.id);
    this.save({ ...s, lastUsed: this.now(), uses: s.uses + 1 });
    return { slot, agent };
  }

  release(lease: Lease, outcome: Outcome): void {
    this.busy.delete(lease.slot.id);
    const s = this.state(lease.slot.id);
    if (outcome === 'ok') this.save({ ...s, fails: 0, reason: '', cooldownUntil: 0 });
    else if (outcome === 'quota') {
      const fails = s.fails + 1;
      this.save({ ...s, fails, reason: 'quota', cooldownUntil: this.now() + Math.min(this.max, this.base * 2 ** (fails - 1)) });
    } else if (outcome === 'login') this.save({ ...s, fails: s.fails + 1, reason: 'login', cooldownUntil: this.now() + this.loginMs });
    this.drain();
  }

  private drain(): void {
    for (const w of [...this.waiters]) {
      const slot = this.pick(w.agent);
      if (slot) {
        this.waiters.splice(this.waiters.indexOf(w), 1);
        if (w.timer) clearTimeout(w.timer);
        w.resolve(this.take(w.agent, slot));
      } else if (!(this.slots[w.agent] ?? []).some((s) => this.busy.has(s.id)) && this.nextAvailable(w.agent) === null) {
        this.waiters.splice(this.waiters.indexOf(w), 1);
        if (w.timer) clearTimeout(w.timer);
        w.reject(new PoolExhausted(w.agent, null, `every ${w.agent} slot needs login`));
      }
    }
  }

  /** Clear cooldown/login state for one slot id or everything. */
  reset(slotId?: string): void {
    for (const list of Object.values(this.slots)) for (const sl of list ?? [])
      if (!slotId || sl.id === slotId) this.save({ ...this.state(sl.id), fails: 0, reason: '', cooldownUntil: 0 });
    this.drain();
  }

  status(): { slot: Slot; agent: AgentId; busy: boolean; state: SlotState }[] {
    const out: { slot: Slot; agent: AgentId; busy: boolean; state: SlotState }[] = [];
    for (const [agent, list] of Object.entries(this.slots) as [AgentId, Slot[]][])
      for (const slot of list) out.push({ slot, agent, busy: this.busy.has(slot.id), state: this.state(slot.id) });
    return out;
  }
}
