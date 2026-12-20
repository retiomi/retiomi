// The session: which screen the household is on and the Vault behind it (Decision 20, 23). The store's state is the
// Vault's plaintext; every store change is written through. Locking drops the store and the key.

import type { Plan } from '@planner/engine';
import { autoLock, BrowserStore, MemoryStore, parseEnvelope, Vault, type AutoLock, type StorageAdapter, type VaultOptions } from '@planner/storage';
import { emptyPlan } from '../example/household.js';
import { createStore, EarlierVersionError, fromStored, initialState, STORED_VERSION, toStored, type PlanStore } from '../state/store.js';
import type { StoreState } from '../state/types.js';
import type { CheckContext } from '../state/plan-checks.js';

/** Hours without input before the plan locks (Decision 23; 24 on the owner's word, issue 161). The lock screen prints it. */
export const AUTO_LOCK_HOURS = 24;
export const AUTO_LOCK_MS = AUTO_LOCK_HOURS * 60 * 60 * 1000;

export type SessionPhase =
  | { kind: 'landing'; hasStored: boolean }
  | { kind: 'unlocked'; mode: 'saved' | 'ephemeral' }
  | { kind: 'locked' };

export interface SessionDeps {
  adapter?: StorageAdapter;
  memoryAdapter?: () => StorageAdapter;
  vaultOptions?: VaultOptions;
  now?: () => string;
  autoLockMs?: number;
  /** Injected for tests; defaults to setTimeout/clearTimeout. */
  timers?: { setTimer: (cb: () => void, ms: number) => unknown; clearTimer: (h: unknown) => void; now: () => number };
}

export class Session {
  private phase: SessionPhase = { kind: 'landing', hasStored: false };
  private vault: Vault<unknown> | null = null;
  private lock: AutoLock | null = null;
  private storeValue: PlanStore | null = null;
  /** What the store's Accept checks need from the packs (Decision 96); set by the app once the packs have loaded. */
  private checks: CheckContext | undefined;

  setChecks(checks: CheckContext): void {
    this.checks = checks;
  }
  private unsubscribeStore: (() => void) | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly now: () => string;
  private writeChain: Promise<void> = Promise.resolve();
  private lastWriteError: string | null = null;
  private pendingWrites = 0;
  private leaving = false;
  private changedSinceExport = false;

  constructor(private readonly deps: SessionDeps = {}) {
    this.now = deps.now ?? (() => new Date().toISOString());
  }

  getPhase(): SessionPhase {
    return this.phase;
  }

  get store(): PlanStore | null {
    return this.storeValue;
  }

  get writeError(): string | null {
    return this.lastWriteError;
  }

  /** True while a write-through save is still encrypting or saving. */
  get saving(): boolean {
    return this.pendingWrites > 0;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }

  private setPhase(phase: SessionPhase): void {
    this.phase = phase;
    this.emit();
  }

  private savedAdapter(): StorageAdapter {
    return this.deps.adapter ?? new BrowserStore();
  }

  /** The encrypted file carries the application schema version beside the stored household's own (Decision 94). */
  private vaultOptions(): VaultOptions {
    return { schemaVersion: STORED_VERSION, ...(this.deps.vaultOptions ?? {}) };
  }

  /** Opens the store over an unlocked vault. A household this version cannot read is refused: the vault locks again
   *  and nothing is written, so the stored bytes stay as they were. */
  private open(vault: Vault<unknown>, mode: 'saved' | 'ephemeral'): void {
    try {
      this.attach(vault, mode);
    } catch (error) {
      vault.lock();
      throw error;
    }
  }

  /** Looks for a stored household and lands on the right landing state. */
  async boot(): Promise<void> {
    const vault = Vault.open<unknown>(this.savedAdapter(), this.vaultOptions());
    this.vault = vault;
    const hasStored = await vault.exists();
    this.setPhase({ kind: 'landing', hasStored });
  }

  private attach(vault: Vault<unknown>, mode: 'saved' | 'ephemeral'): void {
    const state = fromStored(vault.get());
    const store = createStore(state, { now: this.now, checks: () => this.checks });
    this.storeValue = store;
    this.changedSinceExport = false;
    this.unsubscribeStore = store.subscribe(() => {
      this.changedSinceExport = true;
      // Write-through after every change: the vault encrypts and saves before resolving. Writes are serialised.
      const snapshot = toStored(store.getState());
      this.pendingWrites += 1;
      this.emit();
      this.writeChain = this.writeChain
        .then(() => vault.set(snapshot))
        .then(() => {
          this.lastWriteError = null;
        })
        .catch((error: unknown) => {
          this.lastWriteError = error instanceof Error ? error.message : String(error);
        })
        .finally(() => {
          this.pendingWrites -= 1;
          this.emit();
        });
    });
    const t = this.deps.timers ?? { setTimer: (cb: () => void, ms: number) => setTimeout(cb, ms), clearTimer: (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>), now: () => Date.now() };
    // The lock waits for any in-flight write: locking mid-write would zero the salt the envelope is still reading.
    this.lock = autoLock(vault, {
      afterMs: this.deps.autoLockMs ?? AUTO_LOCK_MS,
      now: t.now,
      clearTimer: t.clearTimer,
      setTimer: (cb, ms) => t.setTimer(() => void this.writeChain.finally(cb), ms),
    });
    vault.onChange((event) => {
      if (event.type === 'lock') this.onLocked();
    });
    this.setPhase({ kind: 'unlocked', mode });
  }

  private onLocked(): void {
    this.unsubscribeStore?.();
    this.unsubscribeStore = null;
    this.storeValue = null;
    this.lock?.stop();
    this.lock = null;
    if (!this.leaving) this.setPhase({ kind: 'locked' });
  }

  /** Any user input: restarts the inactivity countdown. */
  touch(): void {
    this.lock?.touch();
  }

  /** Milliseconds until auto-lock, or null when not counting. */
  remainingMs(): number | null {
    return this.lock?.remainingMs() ?? null;
  }

  async createNew(passphrase: string, seed?: Plan): Promise<void> {
    if (!this.vault) throw new Error('session: boot() first');
    const plan = seed ?? emptyPlan('plan-1', this.now().slice(0, 10));
    await this.vault.create(passphrase, toStored(initialState(plan)));
    this.attach(this.vault, 'saved');
  }

  async unlock(passphrase: string): Promise<void> {
    if (!this.vault) throw new Error('session: boot() first');
    await this.vault.unlock(passphrase);
    this.open(this.vault, 'saved');
  }

  /** Replaces the stored household with the file; the caller has confirmed and offered an export first. */
  async importFile(bytes: Uint8Array, passphrase: string): Promise<void> {
    if (!this.vault) throw new Error('session: boot() first');
    // a file from another version is refused before anything is locked or replaced
    const fileVersion = parseEnvelope(bytes).app.schemaVersion;
    if (fileVersion !== STORED_VERSION) throw new EarlierVersionError(fileVersion);
    if (!this.vault.locked) this.vault.lock();
    // the file's contents are read before anything stored is replaced: one this version cannot open is refused whole
    await this.vault.importFile(bytes, passphrase, (value) => void fromStored(value));
    this.open(this.vault, 'saved');
  }

  /** A MemoryStore vault under a random passphrase: nothing survives the tab. */
  async tryWithoutSaving(seed?: Plan): Promise<void> {
    const adapter = this.deps.memoryAdapter ? this.deps.memoryAdapter() : new MemoryStore();
    const vault = Vault.open<unknown>(adapter, { iterations: 1_000, ...this.vaultOptions() });
    this.vault = vault;
    const random = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    const plan = seed ?? emptyPlan('plan-1', this.now().slice(0, 10));
    await vault.create(random, toStored(initialState(plan)));
    this.attach(vault, 'ephemeral');
  }

  lockNow(): void {
    const vault = this.vault;
    if (!vault) return;
    void this.writeChain.finally(() => vault.lock());
  }

  async exportFile(): Promise<Uint8Array> {
    if (!this.vault) throw new Error('session: boot() first');
    await this.writeChain;
    const bytes = await this.vault.exportFile();
    this.storeValue?.markExported();
    this.changedSinceExport = false;
    return bytes;
  }

  /** Deletes the stored household. Only after the user confirmed in the interface and was offered an export. */
  async clearStored(): Promise<void> {
    if (!this.vault) throw new Error('session: boot() first');
    if (!this.vault.locked) this.vault.lock();
    await this.vault.adapter.clear();
    this.vault = Vault.open<unknown>(this.savedAdapter(), this.vaultOptions());
    this.setPhase({ kind: 'landing', hasStored: false });
  }

  /** True when leaving would lose work: a try-mode plan changed in any way (an edit, a message, a decision) since it
   *  opened or was last exported. */
  leaveLosesWork(): boolean {
    return this.phase.kind === 'unlocked' && this.phase.mode === 'ephemeral' && this.changedSinceExport;
  }

  /** Back to the start page from an open plan: pending saves finish, the vault locks, the landing page shows. A
   *  saved plan stays stored and opens again with its passphrase; a try-mode plan is gone (the caller confirms). */
  async goHome(): Promise<void> {
    if (this.phase.kind === 'landing') return;
    this.leaving = true;
    try {
      await this.writeChain;
      if (this.vault && !this.vault.locked) this.vault.lock();
      await this.boot();
    } finally {
      this.leaving = false;
    }
  }

  /** Back to the landing page from the lock screen without unlocking. */
  async toLanding(): Promise<void> {
    await this.boot();
  }

  /** Resolves when every queued write-through save has finished. */
  async flushWrites(): Promise<void> {
    await this.writeChain;
  }

  /** The current plaintext, for tests and the backup nag. */
  currentState(): StoreState | null {
    return this.storeValue?.getState() ?? null;
  }
}

export function passphraseStrength(passphrase: string): { score: 0 | 1 | 2 | 3; hint: string } {
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(passphrase)).length;
  if (passphrase.length < 8) return { score: 0, hint: 'Too short: use at least 8 characters, 12 or more is better.' };
  if (passphrase.length < 12 && classes < 3) return { score: 1, hint: 'Weak: longer, or mix letters, numbers and symbols.' };
  if (passphrase.length < 16) return { score: 2, hint: 'Fair. A few unrelated words make it stronger.' };
  return { score: 3, hint: 'Strong.' };
}

export const LOST_PASSPHRASE_WARNING =
  'Nobody can recover a lost passphrase: there is no account and no server copy. If you lose it, the plan is lost too, unless you have a backup file whose passphrase you still know.';
