export type TransactionKind =
  | 'mission'
  | 'job'
  | 'shop'
  | 'service'
  | 'reward'
  | 'adjustment';

export interface Transaction {
  id: string;
  at: string;
  kind: TransactionKind;
  label: string;
  amount: number;
  balanceAfter: number;
}

export interface EconomySnapshot {
  rupees: number;
  history: Transaction[];
  rewardKeys: string[];
  inventory: Record<string, number>;
  xp: number;
  completed: Record<string, number>;
  achievements: string[];
}

export const STARTING_RUPEES = 5000;

const MAX_HISTORY = 80;

let sequence = 0;
function nextId(): string {
  sequence += 1;
  return `tx-${Date.now().toString(36)}-${sequence.toString(36)}`;
}

/**
 * Single source of truth for rupees, spending, inventory and job progression.
 * All UI and save/load code reads this instance rather than keeping its own
 * copy of the balance, so a transaction cannot be applied twice.
 */
export class Economy {
  private rupees: number;
  private history: Transaction[] = [];
  private readonly rewardKeys = new Set<string>();
  private readonly inventory = new Map<string, number>();
  private xp = 0;
  private readonly completed = new Map<string, number>();
  private readonly achievements = new Set<string>();

  constructor(initial = STARTING_RUPEES) {
    this.rupees = Math.max(0, Math.floor(initial));
  }

  get balance(): number {
    return this.rupees;
  }

  get experience(): number {
    return this.xp;
  }

  /** 1-based. Every 250 XP grants one level. */
  get level(): number {
    return 1 + Math.floor(this.xp / 250);
  }

  getTransactions(): Transaction[] {
    return [...this.history].reverse();
  }

  getInventory(): Record<string, number> {
    return Object.fromEntries(this.inventory);
  }

  getItemCount(id: string): number {
    return this.inventory.get(id) ?? 0;
  }

  getCompletions(): Record<string, number> {
    return Object.fromEntries(this.completed);
  }

  getCompletionCount(key: string): number {
    return this.completed.get(key) ?? 0;
  }

  getAchievements(): string[] {
    return [...this.achievements];
  }

  hasAchievement(id: string): boolean {
    return this.achievements.has(id);
  }

  private record(kind: TransactionKind, label: string, amount: number): void {
    this.history.push({
      id: nextId(),
      at: new Date().toISOString(),
      kind,
      label,
      amount,
      balanceAfter: this.rupees,
    });
    if (this.history.length > MAX_HISTORY) this.history.splice(0, this.history.length - MAX_HISTORY);
  }

  /** Credits rupees. Returns false and changes nothing when the reward key was already used. */
  credit(amount: number, kind: TransactionKind, label: string, rewardKey?: string): boolean {
    if (!Number.isFinite(amount) || amount <= 0) return false;
    if (rewardKey) {
      if (this.rewardKeys.has(rewardKey)) return false;
      this.rewardKeys.add(rewardKey);
    }
    this.rupees += Math.round(amount);
    this.record(kind, label, Math.round(amount));
    return true;
  }

  debit(amount: number, kind: TransactionKind, label: string): boolean {
    if (!Number.isFinite(amount) || amount <= 0 || this.rupees < amount) return false;
    this.rupees -= Math.round(amount);
    this.record(kind, label, -Math.round(amount));
    return true;
  }

  addItem(id: string, quantity = 1): void {
    if (!id || quantity <= 0) return;
    this.inventory.set(id, (this.inventory.get(id) ?? 0) + quantity);
  }

  consumeItem(id: string): boolean {
    const count = this.inventory.get(id) ?? 0;
    if (count <= 0) return false;
    if (count === 1) this.inventory.delete(id);
    else this.inventory.set(id, count - 1);
    return true;
  }

  addXp(amount: number): void {
    if (Number.isFinite(amount) && amount > 0) this.xp += Math.round(amount);
  }

  recordCompletion(key: string): void {
    this.completed.set(key, (this.completed.get(key) ?? 0) + 1);
  }

  unlockAchievement(id: string): boolean {
    if (this.achievements.has(id)) return false;
    this.achievements.add(id);
    return true;
  }

  snapshot(): EconomySnapshot {
    return {
      rupees: this.rupees,
      history: this.getTransactions(),
      rewardKeys: [...this.rewardKeys],
      inventory: this.getInventory(),
      xp: this.xp,
      completed: this.getCompletions(),
      achievements: this.getAchievements(),
    };
  }

  restore(snapshot?: Partial<EconomySnapshot> | null): void {
    this.reset();
    if (!snapshot) return;
    if (typeof snapshot.rupees === 'number' && Number.isFinite(snapshot.rupees)) {
      this.rupees = Math.max(0, Math.floor(snapshot.rupees));
    }
    if (Array.isArray(snapshot.history)) {
      this.history = snapshot.history
        .filter((t): t is Transaction => Boolean(t && typeof t.amount === 'number' && typeof t.id === 'string'))
        .slice(0, MAX_HISTORY);
    }
    if (Array.isArray(snapshot.rewardKeys)) {
      for (const key of snapshot.rewardKeys) if (typeof key === 'string') this.rewardKeys.add(key);
    }
    if (snapshot.inventory) {
      for (const [id, count] of Object.entries(snapshot.inventory)) {
        if (Number.isFinite(count) && count > 0) this.inventory.set(id, Math.floor(count));
      }
    }
    if (typeof snapshot.xp === 'number' && Number.isFinite(snapshot.xp)) this.xp = Math.max(0, Math.floor(snapshot.xp));
    if (snapshot.completed) {
      for (const [key, count] of Object.entries(snapshot.completed)) {
        if (Number.isFinite(count) && count > 0) this.completed.set(key, Math.floor(count));
      }
    }
    if (Array.isArray(snapshot.achievements)) {
      for (const id of snapshot.achievements) if (typeof id === 'string') this.achievements.add(id);
    }
  }

  reset(): void {
    this.rupees = STARTING_RUPEES;
    this.history = [];
    this.rewardKeys.clear();
    this.inventory.clear();
    this.xp = 0;
    this.completed.clear();
    this.achievements.clear();
  }
}
