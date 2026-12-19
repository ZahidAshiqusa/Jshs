'use strict';

class TtlCache {
    constructor(maxEntries = 300) {
        this.maxEntries = maxEntries;
        this.store = new Map();
        this.hits = 0;
        this.misses = 0;
    }

    get(key) {
        const entry = this.store.get(key);
        if (!entry) {
            this.misses++;
            return null;
        }
        if (Date.now() > entry.expiresAt) {
            this.store.delete(key);
            this.misses++;
            return null;
        }
        // Promote key for simple LRU ordering
        this.store.delete(key);
        this.store.set(key, entry);
        this.hits++;
        return entry.value;
    }

    getStale(key) {
        const entry = this.store.get(key);
        return entry ? entry.value : null;
    }

    set(key, value, ttlMs = 45000) {
        const now = Date.now();
        if (this.store.has(key)) {
            this.store.delete(key);
        }
        this.store.set(key, {
            value,
            expiresAt: now + Math.max(1000, ttlMs),
            storedAt: now,
        });
        while (this.store.size > this.maxEntries) {
            const oldestKey = this.store.keys().next().value;
            this.store.delete(oldestKey);
        }
    }

    prune() {
        const now = Date.now();
        let removed = 0;
        for (const [key, entry] of this.store.entries()) {
            if (now > entry.expiresAt) {
                this.store.delete(key);
                removed++;
            }
        }
        return removed;
    }

    getStats() {
        const total = this.hits + this.misses;
        return {
            entries: this.store.size,
            hits: this.hits,
            misses: this.misses,
            hitRatioPct: total > 0 ? Math.round((this.hits / total) * 1000) / 10 : 0,
        };
    }

    clear() {
        this.store.clear();
        this.hits = 0;
        this.misses = 0;
    }
}

const marketCache = new TtlCache(250);

module.exports = {
    TtlCache,
    marketCache,
};
