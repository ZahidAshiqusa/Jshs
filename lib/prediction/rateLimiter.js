'use strict';

const { RATE_LIMIT } = require('./config');

/**
 * Thread/async-safe FIFO Sliding-Window Rate Limiter for Twelve Data.
 * Strictly guarantees at most `maxPerWindow` (default 7) dispatches per `windowMs` (60s)
 * with minimum spacing (~8.57s) between consecutive requests and exponential backoff.
 */
class SlidingWindowRateLimiter {
    constructor(options = {}) {
        this.maxPerWindow = options.maxPerWindow ?? RATE_LIMIT.MAX_TWELVE_DATA_PER_MIN;
        this.windowMs = options.windowMs ?? RATE_LIMIT.WINDOW_MS;
        this.minSpacingMs = options.minSpacingMs ?? Math.ceil(this.windowMs / this.maxPerWindow);
        this.nowFn = options.nowFn || (() => Date.now());
        this.sleepFn = options.sleepFn || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

        this.timestamps = [];
        this.dailyDayKey = this._getDayKey(this.nowFn());
        this.dailyCount = 0;
        this.lastDispatchedAt = 0;
        this.backoffUntil = 0;
        this.consecutive429s = 0;
        this.queue = [];
        this.processing = false;
        this.totalDispatched = 0;
        this.totalThrottled = 0;
    }

    _getDayKey(ts) {
        return new Date(ts).toISOString().slice(0, 10);
    }

    _prune(now) {
        const cutoff = now - this.windowMs;
        while (this.timestamps.length > 0 && this.timestamps[0] <= cutoff) {
            this.timestamps.shift();
        }
        const dayKey = this._getDayKey(now);
        if (dayKey !== this.dailyDayKey) {
            this.dailyDayKey = dayKey;
            this.dailyCount = 0;
        }
    }

    /**
     * Non-blocking check: returns true if a slot is available immediately right now.
     */
    canProceedNow() {
        const now = this.nowFn();
        this._prune(now);
        if (now < this.backoffUntil) return false;
        if (this.timestamps.length >= this.maxPerWindow) return false;
        if (this.lastDispatchedAt > 0 && now - this.lastDispatchedAt < this.minSpacingMs) return false;
        return true;
    }

    /**
     * Milliseconds to wait before the next request slot opens.
     */
    getWaitMs() {
        const now = this.nowFn();
        this._prune(now);

        let waitMs = 0;
        if (now < this.backoffUntil) {
            waitMs = Math.max(waitMs, this.backoffUntil - now);
        }
        if (this.timestamps.length >= this.maxPerWindow) {
            const oldest = this.timestamps[0];
            waitMs = Math.max(waitMs, oldest + this.windowMs - now + 10);
        }
        if (this.lastDispatchedAt > 0) {
            const spacingWait = this.lastDispatchedAt + this.minSpacingMs - now;
            if (spacingWait > 0) waitMs = Math.max(waitMs, spacingWait);
        }
        return Math.max(0, waitMs);
    }

    /**
     * Records an HTTP 429 or transient overload and activates exponential backoff.
     */
    recordRateLimitHit() {
        const now = this.nowFn();
        this.consecutive429s = Math.min(6, this.consecutive429s + 1);
        const delay = Math.min(
            RATE_LIMIT.BACKOFF_MAX_MS,
            RATE_LIMIT.BACKOFF_BASE_MS * Math.pow(2, this.consecutive429s - 1)
        );
        this.backoffUntil = Math.max(this.backoffUntil, now + delay);
        this.totalThrottled++;
        return delay;
    }

    recordSuccess() {
        this.consecutive429s = 0;
    }

    /**
     * Enqueues a task and executes it strictly when a rate-limit slot opens.
     * If `failFastMs` is provided and expected wait exceeds it, rejects immediately with code 'RATE_LIMIT_WAIT'.
     */
    schedule(fn, { failFastMs = 0 } = {}) {
        const projectedWait = this.getWaitMs() + this.queue.length * this.minSpacingMs;
        if (failFastMs > 0 && projectedWait > failFastMs) {
            this.totalThrottled++;
            const err = new Error(`Twelve Data rate limit busy (wait ${Math.ceil(projectedWait / 1000)}s)`);
            err.code = 'RATE_LIMIT_WAIT';
            return Promise.reject(err);
        }

        return new Promise((resolve, reject) => {
            this.queue.push({ fn, resolve, reject });
            this._drain();
        });
    }

    async _drain() {
        if (this.processing) return;
        this.processing = true;

        try {
            while (this.queue.length > 0) {
                const waitMs = this.getWaitMs();
                if (waitMs > 0) {
                    await this.sleepFn(waitMs);
                }

                // Re-check after sleeping to strictly prevent racing above maxPerWindow
                const now = this.nowFn();
                this._prune(now);
                if (this.timestamps.length >= this.maxPerWindow || now < this.backoffUntil) {
                    continue;
                }

                const task = this.queue.shift();
                this.timestamps.push(now);
                this.lastDispatchedAt = now;
                this.dailyCount++;
                this.totalDispatched++;

                try {
                    const result = await task.fn();
                    task.resolve(result);
                } catch (err) {
                    task.reject(err);
                }
            }
        } finally {
            this.processing = false;
        }
    }

    getStats() {
        const now = this.nowFn();
        this._prune(now);
        const waitMs = this.getWaitMs();
        return {
            usedThisMinute: this.timestamps.length,
            limitPerMinute: this.maxPerWindow,
            minSpacingMs: this.minSpacingMs,
            dailyUsed: this.dailyCount,
            dailySoftCap: RATE_LIMIT.DAILY_SOFT_CAP,
            queuedCount: this.queue.length,
            nextSlotInMs: waitMs,
            inBackoff: now < this.backoffUntil,
            backoffRemainingMs: Math.max(0, this.backoffUntil - now),
            totalDispatched: this.totalDispatched,
            totalThrottled: this.totalThrottled,
        };
    }
}

const twelveDataLimiter = new SlidingWindowRateLimiter();

module.exports = {
    SlidingWindowRateLimiter,
    twelveDataLimiter,
};
