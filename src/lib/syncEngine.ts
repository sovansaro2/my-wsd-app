import { getOutboxItems, isBrowserOnline, type OutboxItem } from './offlineStore';
import { accountId, offlineScope } from './offlineScope';
import { deliver, dependsOn, exclusive } from './mutationQueue';
import { api } from './apiClient';

export interface SyncResult {
  total: number;
  success: number;
  failed: number;
}

class SyncEngine {
  private isRunning: boolean = false;
  private syncTimeout: any = null;

  /**
   * Check if synchronization is currently in progress
   */
  public isSyncing(): boolean {
    return this.isRunning;
  }

  /**
   * Trigger synchronization of all pending outbox items
   */
  public async syncNow(manual = true): Promise<SyncResult> {
    const result = { total: 0, success: 0, failed: 0 };
    if (this.isRunning || !isBrowserOnline() || !accountId()) return result;
    const owner = offlineScope();
    this.isRunning = true;
    try {
      await exclusive(owner, async () => {
        const pending = await getOutboxItems();
        const blocked: OutboxItem[] = [];
        result.total = pending.length;
        if (pending.length) this.dispatchStatus(true);
        for (const item of pending) {
          if (owner !== offlineScope() || !isBrowserOnline()) break;
          if (
            item.review ||
            dependsOn(item, blocked) ||
            (!manual && (item.status === 'failed' || (item.nextAttempt || 0) > Date.now()))
          ) {
            blocked.push(item);
            continue;
          }
          this.dispatchProgress(result.success + result.failed + 1, pending.length);
          try {
            await deliver(item, api.rawFetch);
            result.success++;
          } catch {
            blocked.push(item);
            result.failed++;
          }
        }
      });
    } catch {
      result.failed++;
    } finally {
      this.isRunning = false;
      this.dispatchStatus(false);
    }
    if (owner === offlineScope() && (result.success || result.failed)) {
      window.dispatchEvent(new CustomEvent('wsd-sync-completed', { detail: result }));
      if (result.success) window.dispatchEvent(new CustomEvent('wsd-data-refreshed'));
    }
    return result;
  }

  private dispatchStatus(isSyncing: boolean): void {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('wsd-sync-status', { detail: { isSyncing } }));
    }
  }

  private dispatchProgress(current: number, total: number): void {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('wsd-sync-status', { detail: { isSyncing: true, progress: { current, total } } }),
      );
    }
  }

  /**
   * Listen to online events and auto-sync in background
   */
  public startBackgroundSyncListener(): () => void {
    if (typeof window === 'undefined') return () => {};

    const handleOnline = () => {
      console.info('[SyncEngine] Online detected. Scheduling background sync...');
      if (this.syncTimeout) clearTimeout(this.syncTimeout);
      // Wait 1.5 seconds for connection to stabilize
      this.syncTimeout = setTimeout(() => {
        this.syncNow(false).catch((e) => console.error('[SyncEngine] Auto sync error:', e));
      }, 1500);
    };

    window.addEventListener('online', handleOnline);

    // Initial check on startup if already online
    if (isBrowserOnline()) {
      handleOnline();
    }

    // Periodic heartbeat sync every 60s
    const interval = setInterval(() => {
      if (isBrowserOnline() && !this.isRunning) {
        this.syncNow(false).catch(() => {});
      }
    }, 60000);

    return () => {
      window.removeEventListener('online', handleOnline);
      if (this.syncTimeout) clearTimeout(this.syncTimeout);
      clearInterval(interval);
    };
  }
}

export const syncEngine = new SyncEngine();
