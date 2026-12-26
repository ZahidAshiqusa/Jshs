'use strict';

/**
 * Allowlisted asset universe for the web-only /signals terminal.
 * Strictly separated from WhatsApp bot commands and login flows.
 */
const SIGNAL_PAIRS = [
    // Crypto 24/7 (Binance public klines + Twelve Data when available)
    {
        id: 'BTCUSD',
        symbol: 'BTC/USD',
        name: 'Bitcoin / US Dollar',
        group: 'crypto',
        decimals: 2,
        twelveSymbol: 'BTC/USD',
        binanceSymbol: 'BTCUSDT',
        krakenPair: 'XBTUSD',
    },
    {
        id: 'ETHUSD',
        symbol: 'ETH/USD',
        name: 'Ethereum / US Dollar',
        group: 'crypto',
        decimals: 2,
        twelveSymbol: 'ETH/USD',
        binanceSymbol: 'ETHUSDT',
        krakenPair: 'ETHUSD',
    },
    {
        id: 'SOLUSD',
        symbol: 'SOL/USD',
        name: 'Solana / US Dollar',
        group: 'crypto',
        decimals: 3,
        twelveSymbol: 'SOL/USD',
        binanceSymbol: 'SOLUSDT',
        krakenPair: 'SOLUSD',
    },
    {
        id: 'XRPUSD',
        symbol: 'XRP/USD',
        name: 'Ripple / US Dollar',
        group: 'crypto',
        decimals: 4,
        twelveSymbol: 'XRP/USD',
        binanceSymbol: 'XRPUSDT',
        krakenPair: 'XRPUSD',
    },
    {
        id: 'BNBUSD',
        symbol: 'BNB/USD',
        name: 'BNB / US Dollar',
        group: 'crypto',
        decimals: 2,
        twelveSymbol: 'BNB/USD',
        binanceSymbol: 'BNBUSDT',
        krakenPair: null,
    },
    {
        id: 'DOGEUSD',
        symbol: 'DOGE/USD',
        name: 'Dogecoin / US Dollar',
        group: 'crypto',
        decimals: 5,
        twelveSymbol: 'DOGE/USD',
        binanceSymbol: 'DOGEUSDT',
        krakenPair: 'XDGUSD',
    },
    {
        id: 'LTCUSD',
        symbol: 'LTC/USD',
        name: 'Litecoin / US Dollar',
        group: 'crypto',
        decimals: 2,
        twelveSymbol: 'LTC/USD',
        binanceSymbol: 'LTCUSDT',
        krakenPair: 'LTCUSD',
    },
    {
        id: 'ADAUSD',
        symbol: 'ADA/USD',
        name: 'Cardano / US Dollar',
        group: 'crypto',
        decimals: 4,
        twelveSymbol: 'ADA/USD',
        binanceSymbol: 'ADAUSDT',
        krakenPair: 'ADAUSD',
    },

    // Forex & Gold (Twelve Data real-time 1m feeds when TWELVE_DATA_API_KEY is set & market open)
    {
        id: 'EURUSD',
        symbol: 'EUR/USD',
        name: 'Euro / US Dollar',
        group: 'forex',
        decimals: 5,
        twelveSymbol: 'EUR/USD',
        binanceSymbol: null,
        krakenPair: 'EURUSD',
    },
    {
        id: 'GBPUSD',
        symbol: 'GBP/USD',
        name: 'British Pound / US Dollar',
        group: 'forex',
        decimals: 5,
        twelveSymbol: 'GBP/USD',
        binanceSymbol: null,
        krakenPair: 'GBPUSD',
    },
    {
        id: 'USDJPY',
        symbol: 'USD/JPY',
        name: 'US Dollar / Japanese Yen',
        group: 'forex',
        decimals: 3,
        twelveSymbol: 'USD/JPY',
        binanceSymbol: null,
        krakenPair: 'USDJPY',
    },
    {
        id: 'AUDUSD',
        symbol: 'AUD/USD',
        name: 'Australian Dollar / US Dollar',
        group: 'forex',
        decimals: 5,
        twelveSymbol: 'AUD/USD',
        binanceSymbol: null,
        krakenPair: null,
    },
    {
        id: 'USDCAD',
        symbol: 'USD/CAD',
        name: 'US Dollar / Canadian Dollar',
        group: 'forex',
        decimals: 5,
        twelveSymbol: 'USD/CAD',
        binanceSymbol: null,
        krakenPair: 'USDCAD',
    },
    {
        id: 'USDCHF',
        symbol: 'USD/CHF',
        name: 'US Dollar / Swiss Franc',
        group: 'forex',
        decimals: 5,
        twelveSymbol: 'USD/CHF',
        binanceSymbol: null,
        krakenPair: 'USDCHF',
    },
    {
        id: 'EURJPY',
        symbol: 'EUR/JPY',
        name: 'Euro / Japanese Yen',
        group: 'forex',
        decimals: 3,
        twelveSymbol: 'EUR/JPY',
        binanceSymbol: null,
        krakenPair: null,
    },
    {
        id: 'GBPJPY',
        symbol: 'GBP/JPY',
        name: 'British Pound / Japanese Yen',
        group: 'forex',
        decimals: 3,
        twelveSymbol: 'GBP/JPY',
        binanceSymbol: null,
        krakenPair: null,
    },
    {
        id: 'XAUUSD',
        symbol: 'XAU/USD',
        name: 'Gold Spot / US Dollar',
        group: 'commodity',
        decimals: 2,
        twelveSymbol: 'XAU/USD',
        binanceSymbol: 'PAXGUSDT',
        krakenPair: 'PAXGUSD',
    },
];

const PAIR_BY_ID = new Map(SIGNAL_PAIRS.map((p) => [p.id, p]));

function normalizePairId(raw) {
    const clean = String(raw || '')
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');
    return PAIR_BY_ID.has(clean) ? clean : null;
}

function getPairById(raw) {
    const id = normalizePairId(raw);
    return id ? PAIR_BY_ID.get(id) : null;
}

function normalizeTimeframe(raw) {
    const clean = String(raw || '1m').trim().toLowerCase();
    if (clean === '5m' || clean === '5min' || clean === '5') return '5m';
    return '1m';
}

function isForexMarketOpen(date = new Date()) {
    // Global spot FX runs Sunday 22:00 UTC -> Friday 22:00 UTC
    const day = date.getUTCDay();
    const hour = date.getUTCHours();
    if (day === 6) return false;
    if (day === 5 && hour >= 22) return false;
    if (day === 0 && hour < 22) return false;
    return true;
}

function formatPrice(value, decimals = 5) {
    if (!Number.isFinite(value)) return '—';
    return value.toFixed(decimals);
}

module.exports = {
    SIGNAL_PAIRS,
    PAIR_BY_ID,
    normalizePairId,
    getPairById,
    normalizeTimeframe,
    isForexMarketOpen,
    formatPrice,
};
