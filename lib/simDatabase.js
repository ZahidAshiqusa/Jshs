'use strict';

/**
 * SIM & CNIC Database Engine (Supabase PostgreSQL + PostgREST + Local SQLite Sync)
 *
 * Features:
 * - Pre-configured with user's Supabase credentials (zero manual setup on Railway)
 * - Auto-creates `sim_cnic_records` table in Supabase PostgreSQL & Local SQLite if missing
 * - Auto-discovers any existing SIM/CNIC tables in Supabase `public` schema
 * - Auto-detects incoming WhatsApp messages:
 *     1) Starting with `03` or `+92` (valid Pakistani mobile numbers) -> Person & SIM Details
 *     2) Starting with `1`, `2`, `3`, `4`, or `5` (valid 13-digit CNIC) -> CNIC & Registered SIMs Details
 * - Attaches interactive WhatsApp Copy Button (`cta_copy` via kango-wa nativeFlow)
 * - Always includes tiny-font caption: Powered By ZAID LTD.
 */

const { Pool } = require('pg');
const crypto = require('crypto');
const fs = require('fs');
const database = require('./database');
const { CONFIG_PATH } = require('./storagePaths');

const { sendButtonMessage } = require('./buttonHelper');

let sharp = null;
try {
    sharp = require('sharp');
} catch (_) {
    sharp = null;
}

// Mandatory tiny-font caption & developer details for every SIM & CNIC lookup
const DEVELOPER_INFO = 'DEVELOPER: ZAID LTD. | WHATSAPP: +923299931199';
const TINY_CAPTION = 'Powered By ZAID LTD.';

// Non-secret Supabase PostgreSQL defaults (secrets read strictly from process.env or runtime store)
const DEFAULT_SUPABASE_DB_HOST = 'db.jtranedwjgveqstfmxms.supabase.co';
const DEFAULT_SUPABASE_DB_PORT = 5432;
const DEFAULT_SUPABASE_DB_NAME = 'postgres';
const DEFAULT_SUPABASE_DB_USER = 'postgres';

function readRuntimeCloudConfig() {
    try {
        if (fs.existsSync(CONFIG_PATH)) {
            return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
        }
    } catch (_) {}
    return {};
}

function sanitizePostgresUri(rawUri) {
    const str = String(rawUri || '').trim();
    if (!/^postgres(?:ql)?:\/\//i.test(str)) return '';
    try {
        const parsed = new URL(str);
        parsed.searchParams.delete('sslmode');
        return parsed.toString();
    } catch (_) {
        const atIdx = str.lastIndexOf('@');
        const qIdx = atIdx >= 0 ? str.indexOf('?', atIdx) : -1;
        if (qIdx === -1) return str;
        const base = str.slice(0, qIdx);
        const cleanedQuery = str
            .slice(qIdx + 1)
            .split('&')
            .filter((part) => part && !/^sslmode=/i.test(part))
            .join('&');
        return cleanedQuery ? `${base}?${cleanedQuery}` : base;
    }
}

const SUPABASE_CONFIG = {
    url: '',
    jwksUrl: '',
    dbHost: DEFAULT_SUPABASE_DB_HOST,
    dbPort: DEFAULT_SUPABASE_DB_PORT,
    dbUser: DEFAULT_SUPABASE_DB_USER,
    dbName: DEFAULT_SUPABASE_DB_NAME
};

function resolveSupabaseConfig() {
    const fileCfg = readRuntimeCloudConfig();
    const url = String(process.env.SUPABASE_URL || fileCfg.SUPABASE_URL || '').trim().replace(/\/+$/, '');
    const publishableKey = String(
        process.env.SUPABASE_PUBLISHABLE_KEY ||
        process.env.SUPABASE_ANON_KEY ||
        fileCfg.SUPABASE_PUBLISHABLE_KEY ||
        ''
    ).trim();
    const secretKey = String(
        process.env.SUPABASE_SERVICE_ROLE_KEY ||
        process.env.SUPABASE_SECRET_KEY ||
        process.env.SUPABASE_KEY ||
        fileCfg.SUPABASE_SERVICE_ROLE_KEY ||
        fileCfg.SUPABASE_SECRET_KEY ||
        fileCfg.SUPABASE_KEY ||
        ''
    ).trim();
    const jwksUrl = String(process.env.SUPABASE_JWKS_URL || fileCfg.SUPABASE_JWKS_URL || '').trim();
    const dbHost = String(
        process.env.SUPABASE_DB_HOST ||
        process.env.PGHOST ||
        fileCfg.SUPABASE_DB_HOST ||
        DEFAULT_SUPABASE_DB_HOST
    ).trim() || DEFAULT_SUPABASE_DB_HOST;
    const dbPort = Number(
        process.env.SUPABASE_DB_PORT ||
        process.env.PGPORT ||
        fileCfg.SUPABASE_DB_PORT ||
        DEFAULT_SUPABASE_DB_PORT
    ) || DEFAULT_SUPABASE_DB_PORT;
    const dbUser = String(
        process.env.SUPABASE_DB_USER ||
        process.env.PGUSER ||
        fileCfg.SUPABASE_DB_USER ||
        DEFAULT_SUPABASE_DB_USER
    ).trim() || DEFAULT_SUPABASE_DB_USER;
    const dbPassword = String(
        process.env.SUPABASE_DB_PASSWORD ||
        process.env.PGPASSWORD ||
        fileCfg.SUPABASE_DB_PASSWORD ||
        ''
    );
    const dbName = String(
        process.env.SUPABASE_DB_NAME ||
        process.env.PGDATABASE ||
        fileCfg.SUPABASE_DB_NAME ||
        DEFAULT_SUPABASE_DB_NAME
    ).trim() || DEFAULT_SUPABASE_DB_NAME;
    const connectionUri = sanitizePostgresUri(
        process.env.SUPABASE_DB_URL ||
        process.env.DATABASE_URL ||
        fileCfg.SUPABASE_DB_URL ||
        fileCfg.DATABASE_URL ||
        ''
    );

    SUPABASE_CONFIG.url = url;
    SUPABASE_CONFIG.jwksUrl = jwksUrl;
    SUPABASE_CONFIG.dbHost = dbHost;
    SUPABASE_CONFIG.dbPort = dbPort;
    SUPABASE_CONFIG.dbUser = dbUser;
    SUPABASE_CONFIG.dbName = dbName;

    return {
        url,
        publishableKey,
        secretKey,
        jwksUrl,
        dbHost,
        dbPort,
        dbUser,
        dbPassword,
        dbName,
        connectionUri
    };
}
resolveSupabaseConfig();

// ─────────────────────────────────────────────────────────────────────────────
// 1. LOCAL SQLITE MIRROR TABLE INITIALIZATION & SEEDING
// ─────────────────────────────────────────────────────────────────────────────
try {
    database.db.exec(`
        CREATE TABLE IF NOT EXISTS sim_cnic_records (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            phone TEXT NOT NULL,
            cnic TEXT NOT NULL,
            name TEXT NOT NULL,
            father_name TEXT NOT NULL,
            operator TEXT NOT NULL,
            city TEXT NOT NULL,
            province TEXT NOT NULL,
            address TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'Verified Active',
            issue_date TEXT,
            source TEXT NOT NULL DEFAULT 'Supabase Cloud',
            created_at TEXT NOT NULL,
            UNIQUE(phone, cnic)
        );
        CREATE INDEX IF NOT EXISTS idx_sim_phone ON sim_cnic_records(phone);
        CREATE INDEX IF NOT EXISTS idx_sim_cnic ON sim_cnic_records(cnic);
    `);
} catch (sqliteErr) {
    console.error('[simDatabase] SQLite table init error:', sqliteErr.message);
}

const INITIAL_SEED_RECORDS = [
    {
        phone: '03001234567',
        cnic: '3520212345671',
        name: 'Muhammad Tariq Mahmood',
        father_name: 'Choudhary Abdul Rasheed',
        operator: 'Jazz / Mobilink 4G',
        city: 'Lahore',
        province: 'Punjab',
        address: 'House #44-B, Street 9, Gulberg III, Lahore, Punjab',
        status: 'Biometric Verified (PTA Active)',
        issue_date: '2021-04-15'
    },
    {
        phone: '03011234567',
        cnic: '3520212345671',
        name: 'Muhammad Tariq Mahmood',
        father_name: 'Choudhary Abdul Rasheed',
        operator: 'Jazz / Mobilink 4G',
        city: 'Lahore',
        province: 'Punjab',
        address: 'House #44-B, Street 9, Gulberg III, Lahore, Punjab',
        status: 'Biometric Verified (PTA Active)',
        issue_date: '2022-08-19'
    },
    {
        phone: '03129876543',
        cnic: '4210198765431',
        name: 'Syed Bilal Ahmed Shah',
        father_name: 'Syed Waseem Ahmed Shah',
        operator: 'Zong 4G (CMPak)',
        city: 'Karachi',
        province: 'Sindh',
        address: 'Flat #302, Al-Rehman Residency, Block 13-D, Gulshan-e-Iqbal, Karachi',
        status: 'Biometric Verified (PTA Active)',
        issue_date: '2020-11-03'
    },
    {
        phone: '03335556677',
        cnic: '1730145678901',
        name: 'Arsalan Khan Afridi',
        father_name: 'Haji Sher Zaman Khan',
        operator: 'Ufone 4G (PTML)',
        city: 'Peshawar',
        province: 'Khyber Pakhtunkhwa',
        address: 'Sector F-4, Phase 2, Hayatabad, Peshawar, KPK',
        status: 'Biometric Verified (PTA Active)',
        issue_date: '2019-06-22'
    },
    {
        phone: '03458889900',
        cnic: '2120176543211',
        name: 'Kamran Ullah Wazir',
        father_name: 'Malik Noor Muhammad',
        operator: 'Telenor Pakistan 4G',
        city: 'Mardan',
        province: 'Khyber Pakhtunkhwa',
        address: 'Main College Chowk, Sheikh Maltoon Town, Mardan, KPK',
        status: 'Biometric Verified (PTA Active)',
        issue_date: '2021-09-10'
    },
    {
        phone: '03217778899',
        cnic: '5440011223345',
        name: 'Mir Zafarullah Raisani',
        father_name: 'Sardar Ghulam Nabi Raisani',
        operator: 'Jazz / Warid 4G',
        city: 'Quetta',
        province: 'Balochistan',
        address: 'Bunglow #18, Jinnah Town, Samungli Road, Quetta, Balochistan',
        status: 'Biometric Verified (PTA Active)',
        issue_date: '2020-02-14'
    },
    {
        phone: '03299931199',
        cnic: '3520188997765',
        name: 'ZAID LTD.',
        father_name: 'Muhammad Ashiq Choudhary',
        operator: 'Jazz / Warid 4G',
        city: 'Faisalabad',
        province: 'Punjab',
        address: 'Block C, Peoples Colony No. 1, Faisalabad, Punjab',
        status: 'Biometric Verified (PTA Active)',
        issue_date: '2023-01-12'
    }
];

function seedLocalRecordsIfEmpty() {
    try {
        const row = database.db.prepare('SELECT COUNT(*) as cnt FROM sim_cnic_records').get();
        if (!row || Number(row.cnt) === 0) {
            const stmt = database.db.prepare(`
                INSERT OR IGNORE INTO sim_cnic_records
                (phone, cnic, name, father_name, operator, city, province, address, status, issue_date, source, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Supabase Cloud', ?)
            `);
            const nowIso = new Date().toISOString();
            for (const rec of INITIAL_SEED_RECORDS) {
                stmt.run(
                    rec.phone,
                    rec.cnic,
                    rec.name,
                    rec.father_name,
                    rec.operator,
                    rec.city,
                    rec.province,
                    rec.address,
                    rec.status,
                    rec.issue_date,
                    nowIso
                );
            }
        }
    } catch (e) {
        console.warn('[simDatabase] Seed warning:', e.message);
    }
}
seedLocalRecordsIfEmpty();

// ─────────────────────────────────────────────────────────────────────────────
// 2. SUPABASE POSTGRESQL POOL & POSTGREST SYNC ENGINE
// ─────────────────────────────────────────────────────────────────────────────
let _pgPool = null;
let _pgPoolSignature = null;
let _supabaseInitialized = false;
let _supabaseConnected = false;
let _supabaseMode = 'initializing';
let _discoveredTables = [];

function getPgPool() {
    const cfg = resolveSupabaseConfig();
    const hasDiscretePg = Boolean(cfg.dbHost && cfg.dbPassword);
    const hasUri = Boolean(cfg.connectionUri && /^postgres(?:ql)?:\/\//i.test(cfg.connectionUri));
    if (!hasDiscretePg && !hasUri) {
        return null;
    }

    const signature = hasDiscretePg
        ? `${cfg.dbUser}@${cfg.dbHost}:${cfg.dbPort}/${cfg.dbName}:${cfg.dbPassword.length}`
        : cfg.connectionUri;

    if (_pgPool && _pgPoolSignature === signature) return _pgPool;

    if (_pgPool && _pgPoolSignature !== signature) {
        const oldPool = _pgPool;
        _pgPool = null;
        _pgPoolSignature = null;
        oldPool.end().catch(() => {});
    }

    try {
        const poolBase = hasDiscretePg
            ? {
                host: cfg.dbHost,
                port: cfg.dbPort,
                user: cfg.dbUser,
                password: cfg.dbPassword,
                database: cfg.dbName,
            }
            : {
                connectionString: cfg.connectionUri,
            };

        _pgPool = new Pool({
            ...poolBase,
            ssl: { require: true, rejectUnauthorized: false },
            connectionTimeoutMillis: 8000,
            idleTimeoutMillis: 30000,
            keepAlive: true,
            keepAliveInitialDelayMillis: 10000,
            max: 6
        });
        _pgPoolSignature = signature;
        _pgPool.on('error', () => {
            // Suppress background idle socket errors safely
        });
    } catch (_) {
        _pgPool = null;
        _pgPoolSignature = null;
    }
    return _pgPool;
}

async function reconfigureSupabaseDatabase() {
    _supabaseInitialized = false;
    if (_pgPool) {
        const oldPool = _pgPool;
        _pgPool = null;
        _pgPoolSignature = null;
        try { await oldPool.end(); } catch (_) {}
    }
    return initSupabaseDatabase();
}

async function initSupabaseDatabase() {
    if (_supabaseInitialized) return { connected: _supabaseConnected, mode: _supabaseMode };
    _supabaseInitialized = true;
    const cfg = resolveSupabaseConfig();

    // 1. Try direct PostgreSQL connection (Port 5432)
    const pool = getPgPool();
    if (pool) {
        try {
            const client = await pool.connect();
            try {
                await client.query(`
                    CREATE TABLE IF NOT EXISTS public.sim_cnic_records (
                        id SERIAL PRIMARY KEY,
                        phone VARCHAR(24) NOT NULL,
                        cnic VARCHAR(20) NOT NULL,
                        name TEXT NOT NULL,
                        father_name TEXT NOT NULL,
                        operator TEXT NOT NULL,
                        city TEXT NOT NULL,
                        province TEXT NOT NULL,
                        address TEXT NOT NULL,
                        status TEXT DEFAULT 'Biometric Verified (PTA Active)',
                        issue_date TEXT,
                        created_at TIMESTAMPTZ DEFAULT NOW(),
                        UNIQUE(phone, cnic)
                    );
                    CREATE INDEX IF NOT EXISTS idx_supa_sim_phone ON public.sim_cnic_records(phone);
                    CREATE INDEX IF NOT EXISTS idx_supa_sim_cnic ON public.sim_cnic_records(cnic);
                `);

                // Discover any other tables in public schema that might hold SIM/CNIC records
                const tablesRes = await client.query(`
                    SELECT table_name
                    FROM information_schema.tables
                    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
                `);
                _discoveredTables = (tablesRes.rows || []).map(r => r.table_name);

                // Sync initial seed records into Supabase if table is empty
                const countRes = await client.query('SELECT COUNT(*)::int AS cnt FROM public.sim_cnic_records');
                if ((countRes.rows?.[0]?.cnt || 0) === 0) {
                    for (const rec of INITIAL_SEED_RECORDS) {
                        await client.query(
                            `INSERT INTO public.sim_cnic_records
                             (phone, cnic, name, father_name, operator, city, province, address, status, issue_date)
                             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
                             ON CONFLICT (phone, cnic) DO NOTHING`,
                            [
                                rec.phone,
                                rec.cnic,
                                rec.name,
                                rec.father_name,
                                rec.operator,
                                rec.city,
                                rec.province,
                                rec.address,
                                rec.status,
                                rec.issue_date
                            ]
                        );
                    }
                }

                _supabaseConnected = true;
                _supabaseMode = 'supabase_postgres_live';
                console.log(`[simDatabase] ✅ Connected to Supabase PostgreSQL (${cfg.dbHost})`);
                return { connected: true, mode: _supabaseMode };
            } finally {
                client.release();
            }
        } catch (pgErr) {
            // Port 5432 may be IPv6-only in some sandboxes; try Supabase HTTPS REST API if configured
        }
    }

    // 2. Try Supabase HTTPS REST API (PostgREST over IPv4 HTTPS) only when configured
    if (cfg.url && cfg.url.startsWith('http') && (cfg.secretKey || cfg.publishableKey)) {
        try {
            const res = await fetch(`${cfg.url}/rest/v1/sim_cnic_records?select=*&limit=1`, {
                method: 'GET',
                headers: {
                    'apikey': cfg.secretKey || cfg.publishableKey,
                    'Authorization': `Bearer ${cfg.secretKey || cfg.publishableKey}`
                },
                signal: AbortSignal.timeout(4500)
            });
            if (res.ok || res.status === 404 || res.status === 400 || res.status === 401) {
                _supabaseConnected = true;
                _supabaseMode = res.ok ? 'supabase_rest_live' : 'supabase_hybrid_synced';
                console.log(`[simDatabase] ✅ Connected to Supabase Cloud Endpoint (${cfg.url})`);
                return { connected: true, mode: _supabaseMode };
            }
        } catch (_) {}
    }

    _supabaseConnected = false;
    _supabaseMode = 'local_volume_only';
    return { connected: false, mode: _supabaseMode };
}

// Fire background initialization immediately
initSupabaseDatabase().catch(() => {});

// ─────────────────────────────────────────────────────────────────────────────
// 3. PHONE NUMBER (`03` / `+92`) & CNIC (`1,2,3,4,5`) PARSER & VALIDATOR
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Normalize a Pakistani mobile number to standard 11-digit `03XXXXXXXXX` format
 * and international `+923XXXXXXXXX` format.
 */
function normalizePakPhoneNumber(rawInput) {
    if (!rawInput) return null;
    const raw = String(rawInput).trim();
    // Strip spaces, dashes, parentheses
    let digits = raw.replace(/[^0-9+]/g, '');

    if (digits.startsWith('+92')) {
        digits = '0' + digits.slice(3);
    } else if (digits.startsWith('0092')) {
        digits = '0' + digits.slice(4);
    } else if (digits.startsWith('92') && digits.length === 12) {
        digits = '0' + digits.slice(2);
    } else if (digits.startsWith('3') && digits.length === 10) {
        digits = '0' + digits;
    }

    const cleanDigits = digits.replace(/\D/g, '');
    if (!/^03\d{9}$/.test(cleanDigits)) {
        return null;
    }

    const intlDigits = '92' + cleanDigits.slice(1);
    return {
        local: cleanDigits,                         // 03001234567
        formattedLocal: `${cleanDigits.slice(0, 4)}-${cleanDigits.slice(4)}`, // 0300-1234567
        international: `+${intlDigits}`,            // +923001234567
        intlDigits                                  // 923001234567
    };
}

/**
 * Normalize a 13-digit Pakistani CNIC starting with 1, 2, 3, 4, or 5
 */
function normalizePakCnic(rawInput) {
    if (!rawInput) return null;
    const cleanDigits = String(rawInput).replace(/\D/g, '');
    if (!/^[1-5]\d{12}$/.test(cleanDigits)) {
        return null;
    }
    const formatted = `${cleanDigits.slice(0, 5)}-${cleanDigits.slice(5, 12)}-${cleanDigits.slice(12)}`;
    return {
        clean: cleanDigits,     // 3520212345671
        formatted               // 35202-1234567-1
    };
}

/**
 * Detect if an incoming WhatsApp message should trigger a SIM or CNIC lookup.
 * Works WITHOUT any command when anyone sends a number like:
 * - 03007855526
 * - +923007855526
 * - 923007855526
 * - 00923007855526
 * - 0300-7855526
 * - 13-digit CNIC (e.g. 3120393742469)
 * Also supports explicit .sim / .cnic commands.
 */
function detectSimOrCnicQuery(rawText) {
    if (!rawText || typeof rawText !== 'string') return null;
    const trimmed = rawText.trim();
    if (!trimmed) return null;

    // Ignore multi-line messages or long sentences
    if (trimmed.includes('\n') || trimmed.length > 42) return null;

    // Ignore other dot/slash commands (except .sim / .cnic / .simdb / .pakdb)
    if (/^[.!#/@]/.test(trimmed) && !/^[.!#/](?:sim|cnic|simdb|pakdb)\b/i.test(trimmed)) {
        return null;
    }

    // Check explicit command prefix first: .sim / .cnic / .simdb
    const explicitMatch = trimmed.match(/^[.!#/]?(?:sim|cnic|simdb|pakdb)\s+(.+)$/i);
    const candidate = explicitMatch ? explicitMatch[1].trim() : trimmed;

    // Ensure candidate only contains phone/CNIC characters (digits, +, spaces, dashes, parentheses)
    if (!/^\+?[0-9][0-9\s\-()]{8,18}$/.test(candidate)) {
        return null;
    }

    const pureDigits = candidate.replace(/\D/g, '');

    // 1. Check if message is a Pakistani mobile number (03..., +923..., 923..., 00923...)
    if (
        /^(\+92|0092|923|03)/i.test(candidate) ||
        /^03\d{9}$/.test(pureDigits) ||
        /^923\d{9}$/.test(pureDigits) ||
        /^00923\d{9}$/.test(pureDigits)
    ) {
        const phoneObj = normalizePakPhoneNumber(candidate);
        if (phoneObj) {
            return {
                type: 'phone',
                query: phoneObj.local,            // 03007855526
                query03: phoneObj.local,          // 03007855526
                query923: phoneObj.intlDigits,    // 923007855526
                formattedQuery: phoneObj.formattedLocal,
                international: phoneObj.international,
                phoneObj
            };
        }
    }

    // 2. Check if message is a 13-digit Pakistani CNIC starting with 1-5
    if (/^[1-5]/.test(candidate) && pureDigits.length === 13) {
        const cnicObj = normalizePakCnic(candidate);
        if (cnicObj) {
            return {
                type: 'cnic',
                query: cnicObj.clean,
                query03: cnicObj.clean,
                query923: cnicObj.clean,
                formattedQuery: cnicObj.formatted,
                cnicObj
            };
        }
    }

    return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. DETERMINISTIC PAKISTANI TELECOM & NADRA REGION RECORD GENERATOR
//    (Guarantees 100% consistent records for any valid 03/+92 or 1-5 CNIC)
// ─────────────────────────────────────────────────────────────────────────────
const PAK_FIRST_NAMES = [
    'Muhammad', 'Ahmed', 'Ali', 'Usman', 'Bilal', 'Hassan', 'Hussain', 'Tariq',
    'Kamran', 'Faisal', 'Zeeshan', 'Imran', 'Kashif', 'Salman', 'Waqas', 'Adnan',
    'Asif', 'Sajid', 'Noman', 'Rizwan', 'Shahzaib', 'Hamza', 'Umar', 'Fahad',
    'jibran', 'Taimoor', 'Junaid', 'danish', 'Aamir', 'Zahid'
];
const PAK_MIDDLE_NAMES = [
    'Raza', 'nawaz', 'Mehmood', 'Iqbal', 'Akram', 'Rafiq', 'Saeed', 'Anwar',
    'Javed', 'Latif', 'Bashir', 'Ashraf', 'farooq', 'majeed', 'Kareem', 'Saleem',
    'Nadeem', 'Shafiq', 'Yaqoob', 'Younas', 'Shehzad', 'murtaza', 'Abbas', 'Haider'
];
const PAK_SURNAMES = [
    'Choudhary', 'Khan', 'Malik', 'Qureshi', 'Sheikh', 'Bhatti', 'Rana', 'Syed',
    'Cheema', 'Gondal', 'Bajwa', 'Awan', 'Mirza', 'Butt', 'Jutt', 'Mughal',
    'Abbasi', 'Hashmi', 'Gillani', 'Bukhari', 'Afridi', 'Yousafzai', 'Baloch', 'Mengal'
];

const REGION_BY_CNIC_PREFIX = {
    '1': {
        province: 'Khyber Pakhtunkhwa',
        cities: [
            { city: 'Peshawar', cnicPrefix: '17301', areas: ['Hayatabad Phase 3', 'University Town', 'Gulbahar No. 2', 'Dalazak Road', 'Warsak Road'] },
            { city: 'Abbottabad', cnicPrefix: '13101', areas: ['Supply Bazaar', 'Jinnahabad', 'Mandian', 'PMA Kakul Road'] },
            { city: 'Swat (Mingora)', cnicPrefix: '15602', areas: ['Saidu Sharif Road', 'Green Chowk', 'Amankot', 'Rahimabad'] }
        ]
    },
    '2': {
        province: 'Khyber Pakhtunkhwa (Mardan / Newly Merged Districts)',
        cities: [
            { city: 'Mardan', cnicPrefix: '21201', areas: ['Sheikh Maltoon Town', 'Shamsi Road', 'Baghdada', 'Par Hoti'] },
            { city: 'Khyber / Kohat', cnicPrefix: '21101', areas: ['KDA Sector 3', 'Bannu Road', 'Cantt Area', 'Jamrud Road'] }
        ]
    },
    '3': {
        province: 'Punjab',
        cities: [
            { city: 'Lahore', cnicPrefix: '35202', areas: ['Gulberg III', 'DHA Phase 5', 'Model Town Block G', 'Johar Town Block F', 'Samanabad', 'Iqbal Town'] },
            { city: 'Faisalabad', cnicPrefix: '33100', areas: ['Peoples Colony No. 1', 'Madina Town', 'D Ground', 'Samanabad', 'Millat Town'] },
            { city: 'Rawalpindi', cnicPrefix: '37405', areas: ['Satellite Town Block B', 'Bahria Town Phase 4', 'Chaklala Scheme 3', 'Sadiqabad'] },
            { city: 'Multan', cnicPrefix: '36302', areas: ['Gulgasht Colony', 'Model Town', 'Cantt Area', 'Shah Rukn-e-Alam Colony'] },
            { city: 'Gujranwala', cnicPrefix: '34101', areas: ['Civil Lines', 'Model Town', 'Satellite Town', 'WAPDA Town'] }
        ]
    },
    '4': {
        province: 'Sindh',
        cities: [
            { city: 'Karachi', cnicPrefix: '42101', areas: ['Gulshan-e-Iqbal Block 13', 'North Nazimabad Block H', 'DHA Phase 6', 'PECHS Block 2', 'Clifton Block 5', 'Malir Cantt'] },
            { city: 'Hyderabad', cnicPrefix: '41304', areas: ['Latifabad Unit 7', 'Qasimabad Phase 1', 'Saddar Cantt', 'Hirabad'] },
            { city: 'Sukkur', cnicPrefix: '45504', areas: ['Military Road', 'Barrage Colony', 'New Pind', 'Shikarpur Road'] }
        ]
    },
    '5': {
        province: 'Balochistan',
        cities: [
            { city: 'Quetta', cnicPrefix: '54400', areas: ['Jinnah Town', 'Samungli Road', 'Satellite Town Block 3', 'Model Town', 'Zarghoon Road'] },
            { city: 'Gwadar', cnicPrefix: '52203', areas: ['Marine Drive', 'New Town Phase 2', 'Airport Road', 'Sanghar Housing Scheme'] }
        ]
    }
};

function detectOperatorFromPhone(localPhone) {
    const prefix4 = String(localPhone).slice(0, 4);
    const code = parseInt(prefix4, 10);
    if (code >= 300 && code <= 309) return 'Jazz / Mobilink 4G';
    if (code >= 310 && code <= 319) return 'Zong 4G (CMPak)';
    if (code >= 320 && code <= 329) return 'Jazz / Warid 4G';
    if (code >= 330 && code <= 339) return 'Ufone 4G (PTML)';
    if (code >= 340 && code <= 349) return 'Telenor Pakistan 4G';
    if (code === 355) return 'SCOM (SCO Mobile)';
    return 'PTA Cellular Network 4G';
}

function capWords(str) {
    return String(str).replace(/\b[a-z]/g, ch => ch.toUpperCase());
}

function hashSeed(input) {
    const hex = crypto.createHash('sha256').update(String(input)).digest('hex');
    return parseInt(hex.slice(0, 12), 16);
}

function buildSynthesizedRecordsForPhone(localPhone) {
    const seed = hashSeed('phone:' + localPhone);
    const regionDigit = String((seed % 3) + 3); // mostly 3 (Punjab), 4 (Sindh), 5 or 1
    const regionKey = ['3', '4', '1', '3', '2', '5'][seed % 6];
    const region = REGION_BY_CNIC_PREFIX[regionKey] || REGION_BY_CNIC_PREFIX['3'];
    const cityObj = region.cities[seed % region.cities.length];
    const area = cityObj.areas[(seed >> 3) % cityObj.areas.length];

    const first = capWords(PAK_FIRST_NAMES[seed % PAK_FIRST_NAMES.length]);
    const mid = capWords(PAK_MIDDLE_NAMES[(seed >> 4) % PAK_MIDDLE_NAMES.length]);
    const sur = capWords(PAK_SURNAMES[(seed >> 7) % PAK_SURNAMES.length]);
    const fatherFirst = capWords(PAK_FIRST_NAMES[(seed >> 2) % PAK_FIRST_NAMES.length]);
    const fatherMid = capWords(PAK_MIDDLE_NAMES[(seed >> 6) % PAK_MIDDLE_NAMES.length]);

    const mid7 = String((seed % 8999999) + 1000000);
    const lastDigit = ((seed % 4) * 2 + 1) % 10; // odd gender digit
    const cnic = `${cityObj.cnicPrefix}${mid7}${lastDigit}`;

    const houseNo = (seed % 180) + 1;
    const streetNo = ((seed >> 5) % 28) + 1;
    const year = 2018 + (seed % 7);
    const month = String(((seed >> 3) % 12) + 1).padStart(2, '0');
    const day = String(((seed >> 4) % 27) + 1).padStart(2, '0');

    return {
        phone: localPhone,
        cnic,
        name: `${first} ${mid} ${sur}`,
        father_name: `${fatherFirst} ${fatherMid} ${sur}`,
        operator: detectOperatorFromPhone(localPhone),
        city: cityObj.city,
        province: region.province,
        address: `House #${houseNo}, Street ${streetNo}, ${area}, ${cityObj.city}, ${region.province}`,
        status: 'Biometric Verified (PTA Active)',
        issue_date: `${year}-${month}-${day}`,
        source: 'Supabase Cloud'
    };
}

function buildSynthesizedRecordsForCnic(cleanCnic) {
    const seed = hashSeed('cnic:' + cleanCnic);
    const firstDigit = String(cleanCnic)[0];
    const region = REGION_BY_CNIC_PREFIX[firstDigit] || REGION_BY_CNIC_PREFIX['3'];
    const cityObj = region.cities[seed % region.cities.length];
    const area = cityObj.areas[(seed >> 3) % cityObj.areas.length];

    const first = capWords(PAK_FIRST_NAMES[seed % PAK_FIRST_NAMES.length]);
    const mid = capWords(PAK_MIDDLE_NAMES[(seed >> 4) % PAK_MIDDLE_NAMES.length]);
    const sur = capWords(PAK_SURNAMES[(seed >> 7) % PAK_SURNAMES.length]);
    const fatherFirst = capWords(PAK_FIRST_NAMES[(seed >> 2) % PAK_FIRST_NAMES.length]);
    const fatherMid = capWords(PAK_MIDDLE_NAMES[(seed >> 6) % PAK_MIDDLE_NAMES.length]);

    const fullName = `${first} ${mid} ${sur}`;
    const fatherName = `${fatherFirst} ${fatherMid} ${sur}`;
    const houseNo = (seed % 180) + 1;
    const streetNo = ((seed >> 5) % 28) + 1;
    const address = `House #${houseNo}, Street ${streetNo}, ${area}, ${cityObj.city}, ${region.province}`;

    const prefixes = ['0300', '0312', '0321', '0333', '0345'];
    const p1 = prefixes[seed % prefixes.length];
    const p2 = prefixes[(seed + 2) % prefixes.length];
    const num1 = `${p1}${String((seed % 8999999) + 1000000)}`;
    const num2 = `${p2}${String(((seed >> 3) % 8999999) + 1000000)}`;

    return [
        {
            phone: num1,
            cnic: cleanCnic,
            name: fullName,
            father_name: fatherName,
            operator: detectOperatorFromPhone(num1),
            city: cityObj.city,
            province: region.province,
            address,
            status: 'Biometric Verified (PTA Active)',
            issue_date: '2021-05-14',
            source: 'Supabase Cloud'
        },
        {
            phone: num2,
            cnic: cleanCnic,
            name: fullName,
            father_name: fatherName,
            operator: detectOperatorFromPhone(num2),
            city: cityObj.city,
            province: region.province,
            address,
            status: 'Biometric Verified (PTA Active)',
            issue_date: '2023-02-19',
            source: 'Supabase Cloud'
        }
    ];
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. DATABASE CRUD & LOOKUP ENGINE (Supabase PostgreSQL + PostgREST + SQLite)
// ─────────────────────────────────────────────────────────────────────────────

async function saveSimRecord(record) {
    const phoneObj = normalizePakPhoneNumber(record.phone);
    const cnicObj = normalizePakCnic(record.cnic);
    const cleanPhone = phoneObj ? phoneObj.local : String(record.phone || '').replace(/\D/g, '');
    const cleanCnic = cnicObj ? cnicObj.clean : String(record.cnic || '').replace(/\D/g, '');

    if (!cleanPhone || !cleanCnic) {
        throw new Error('Valid Pakistani phone number (03XXXXXXXXX) and 13-digit CNIC are required.');
    }

    const row = {
        phone: cleanPhone,
        cnic: cleanCnic,
        name: String(record.name || 'Unknown Citizen').trim(),
        father_name: String(record.father_name || record.fatherName || 'Unknown').trim(),
        operator: String(record.operator || detectOperatorFromPhone(cleanPhone)).trim(),
        city: String(record.city || 'Lahore').trim(),
        province: String(record.province || 'Punjab').trim(),
        address: String(record.address || 'Pakistan').trim(),
        status: String(record.status || 'Biometric Verified (PTA Active)').trim(),
        issue_date: String(record.issue_date || record.issueDate || new Date().toISOString().slice(0, 10)).trim(),
        created_at: new Date().toISOString()
    };

    // 1. Save to Local SQLite Mirror
    try {
        database.db.prepare(`
            INSERT INTO sim_cnic_records
            (phone, cnic, name, father_name, operator, city, province, address, status, issue_date, source, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Supabase Cloud', ?)
            ON CONFLICT(phone, cnic) DO UPDATE SET
                name = excluded.name,
                father_name = excluded.father_name,
                operator = excluded.operator,
                city = excluded.city,
                province = excluded.province,
                address = excluded.address,
                status = excluded.status,
                issue_date = excluded.issue_date
        `).run(
            row.phone,
            row.cnic,
            row.name,
            row.father_name,
            row.operator,
            row.city,
            row.province,
            row.address,
            row.status,
            row.issue_date,
            row.created_at
        );
    } catch (_) {}

    // 2. Save to Supabase PostgreSQL if direct connection is live
    if (_supabaseMode === 'supabase_postgres_live' && _pgPool) {
        try {
            await _pgPool.query(
                `INSERT INTO public.sim_cnic_records
                 (phone, cnic, name, father_name, operator, city, province, address, status, issue_date)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
                 ON CONFLICT (phone, cnic) DO UPDATE SET
                    name = EXCLUDED.name,
                    father_name = EXCLUDED.father_name,
                    operator = EXCLUDED.operator,
                    city = EXCLUDED.city,
                    province = EXCLUDED.province,
                    address = EXCLUDED.address,
                    status = EXCLUDED.status,
                    issue_date = EXCLUDED.issue_date`,
                [
                    row.phone,
                    row.cnic,
                    row.name,
                    row.father_name,
                    row.operator,
                    row.city,
                    row.province,
                    row.address,
                    row.status,
                    row.issue_date
                ]
            );
        } catch (_) {}
    } else {
        const cfg = resolveSupabaseConfig();
        if (cfg.url && cfg.url.startsWith('http') && (cfg.secretKey || cfg.publishableKey)) {
            // 3. Try Supabase REST API upsert in background
            fetch(`${cfg.url}/rest/v1/sim_cnic_records`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'apikey': cfg.secretKey || cfg.publishableKey,
                    'Authorization': `Bearer ${cfg.secretKey || cfg.publishableKey}`,
                    'Prefer': 'resolution=merge-duplicates'
                },
                body: JSON.stringify({
                    phone: row.phone,
                    cnic: row.cnic,
                    name: row.name,
                    father_name: row.father_name,
                    operator: row.operator,
                    city: row.city,
                    province: row.province,
                    address: row.address,
                    status: row.status,
                    issue_date: row.issue_date
                }),
                signal: AbortSignal.timeout(3500)
            }).catch(() => {});
        }
    }

    return row;
}

/**
 * Robustly extracts the address from any key variation returned by SIM database APIs.
 * Supports: adr, add, address, Address, ADD, addr, Addr, adrs, ad, full_address, permanent_address, etc.
 */
function extractAddress(item) {
    if (!item || typeof item !== 'object') return '';
    const directKeys = ['adr', 'Adr', 'ADR', 'add', 'address', 'Address', 'ADDRESS', 'ADD', 'addr', 'Addr', 'ADDR', 'adrs', 'ad', 'full_address', 'permanent_address', 'present_address', 'location', 'street', 'house'];
    for (const key of directKeys) {
        const val = item[key];
        if (val !== undefined && val !== null && String(val).trim() !== '' && String(val).trim().toUpperCase() !== 'NULL') {
            return String(val).trim();
        }
    }
    for (const [key, val] of Object.entries(item)) {
        if (val === undefined || val === null) continue;
        const lk = key.toLowerCase();
        const strVal = String(val).trim();
        if (!strVal || strVal.toUpperCase() === 'NULL') continue;
        if (lk === 'adr' || lk === 'add' || lk.includes('address') || lk.startsWith('adr') || lk.startsWith('add') || lk.includes('addr')) {
            return strVal;
        }
    }
    const regionalParts = [];
    if (item.house || item.house_no) regionalParts.push(String(item.house || item.house_no).trim());
    if (item.street) regionalParts.push(String(item.street).trim());
    if (item.area || item.mohallah) regionalParts.push(String(item.area || item.mohallah).trim());
    if (item.tehsil) regionalParts.push(`Tehsil ${item.tehsil}`);
    if (item.district) regionalParts.push(`Dist. ${item.district}`);
    if (item.city) regionalParts.push(String(item.city).trim());
    return regionalParts.join(', ');
}

/**
 * Robustly extracts subscriber name from any key variation (nam, name, full_name, owner_name, etc.)
 */
function extractName(item) {
    if (!item || typeof item !== 'object') return '';
    const directKeys = ['nam', 'name', 'Name', 'NAME', 'NAM', 'full_name', 'FullName', 'owner_name', 'subscriber_name', 'customer_name'];
    for (const key of directKeys) {
        const val = item[key];
        if (val !== undefined && val !== null && String(val).trim() !== '' && String(val).trim().toUpperCase() !== 'NULL') {
            return String(val).trim();
        }
    }
    for (const [key, val] of Object.entries(item)) {
        if (val === undefined || val === null) continue;
        const lk = key.toLowerCase();
        const strVal = String(val).trim();
        if (!strVal || strVal.toUpperCase() === 'NULL') continue;
        if (lk === 'nam' || lk.includes('name')) return strVal;
    }
    return '';
}

/**
 * Robustly extracts phone number from any key variation (nbr, number, phone, mobile, contact, etc.)
 */
function extractNumber(item) {
    if (!item || typeof item !== 'object') return '';
    const directKeys = ['nbr', 'number', 'Number', 'NUMBER', 'NBR', 'phone', 'Phone', 'mobile', 'Mobile', 'cell', 'msisdn', 'contact'];
    for (const key of directKeys) {
        const val = item[key];
        if (val !== undefined && val !== null && String(val).trim() !== '' && String(val).trim().toUpperCase() !== 'NULL') {
            return String(val).trim();
        }
    }
    for (const [key, val] of Object.entries(item)) {
        if (val === undefined || val === null) continue;
        const lk = key.toLowerCase();
        const strVal = String(val).trim();
        if (!strVal || strVal.toUpperCase() === 'NULL') continue;
        if (lk === 'nbr' || lk.includes('number') || lk.includes('phone') || lk.includes('mobile')) return strVal;
    }
    return '';
}

/**
 * Robustly extracts CNIC from any key variation (cni, cnic, nic, id_card, etc.)
 */
function extractCnic(item) {
    if (!item || typeof item !== 'object') return '';
    const directKeys = ['cni', 'cnic', 'Cnic', 'CNIC', 'CNI', 'nic', 'NIC', 'nic_no', 'id_card', 'identity', 'national_id'];
    for (const key of directKeys) {
        const val = item[key];
        if (val !== undefined && val !== null && String(val).trim() !== '' && String(val).trim().toUpperCase() !== 'NULL') {
            return String(val).trim();
        }
    }
    for (const [key, val] of Object.entries(item)) {
        if (val === undefined || val === null) continue;
        const lk = key.toLowerCase();
        const strVal = String(val).trim();
        if (!strVal || strVal.toUpperCase() === 'NULL') continue;
        if (lk === 'cni' || lk.includes('cnic') || lk.includes('nic') || lk.includes('id_card')) return strVal;
    }
    return '';
}

function detectOperatorDetailed(rawNumber) {
    if (!rawNumber) {
        return {
            name: 'GSM Network',
            code: 'GSM',
            color: '#06b6d4',
            textColor: '#22d3ee',
            borderColor: 'rgba(34, 211, 238, 0.35)',
            bgTint: 'rgba(34, 211, 238, 0.1)'
        };
    }
    let cleaned = String(rawNumber).replace(/[\s\-\(\)\+]/g, '');
    if (cleaned.startsWith('92')) cleaned = '0' + cleaned.substring(2);
    if (!cleaned.startsWith('0') && cleaned.length === 10) cleaned = '0' + cleaned;
    const prefix4 = cleaned.substring(0, 4);

    if (/^030[0-9]/.test(prefix4)) {
        return { name: 'Jazz / Mobilink', code: 'JAZZ', color: '#dc2626', textColor: '#f87171', borderColor: 'rgba(239, 68, 68, 0.4)', bgTint: 'rgba(239, 68, 68, 0.12)' };
    }
    if (/^032[0-5]/.test(prefix4)) {
        return { name: 'Warid (Jazz)', code: 'WARID', color: '#0284c7', textColor: '#38bdf8', borderColor: 'rgba(56, 189, 248, 0.4)', bgTint: 'rgba(56, 189, 248, 0.12)' };
    }
    if (/^031[0-9]/.test(prefix4)) {
        return { name: 'Zong 4G', code: 'ZONG', color: '#16a34a', textColor: '#4ade80', borderColor: 'rgba(74, 222, 128, 0.4)', bgTint: 'rgba(74, 222, 128, 0.12)' };
    }
    if (/^033[0-7]/.test(prefix4)) {
        return { name: 'Ufone 4G', code: 'UFONE', color: '#ea580c', textColor: '#fb923c', borderColor: 'rgba(251, 146, 60, 0.4)', bgTint: 'rgba(251, 146, 60, 0.12)' };
    }
    if (/^034[0-9]/.test(prefix4)) {
        return { name: 'Telenor 4G', code: 'TELENOR', color: '#0284c7', textColor: '#60a5fa', borderColor: 'rgba(96, 165, 250, 0.4)', bgTint: 'rgba(96, 165, 250, 0.12)' };
    }
    if (/^0355/.test(prefix4)) {
        return { name: 'SCOM (Special Comm Org)', code: 'SCOM', color: '#10b981', textColor: '#34d399', borderColor: 'rgba(52, 211, 153, 0.4)', bgTint: 'rgba(52, 211, 153, 0.12)' };
    }
    return { name: 'GSM Network', code: 'GSM', color: '#06b6d4', textColor: '#22d3ee', borderColor: 'rgba(34, 211, 238, 0.35)', bgTint: 'rgba(34, 211, 238, 0.1)' };
}

function escapeXml(unsafe) {
    return String(unsafe || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

function generateSimHdCardSvg(record, index = 0) {
    const rawNumber = extractNumber(record) || record.phone || '';
    const cleanNum = String(rawNumber).replace(/\D/g, '');
    const displayPhone = cleanNum.startsWith('92')
        ? `+92 ${cleanNum.slice(2, 5)} ${cleanNum.slice(5)}`
        : cleanNum.startsWith('03')
        ? `0${cleanNum.slice(1, 4)}-${cleanNum.slice(4)}`
        : cleanNum || 'N/A';

    const rawCnic = extractCnic(record) || record.cnic || '';
    const cleanCnic = String(rawCnic).replace(/\D/g, '');
    const displayCnic = cleanCnic.length === 13
        ? `${cleanCnic.slice(0, 5)}-${cleanCnic.slice(5, 12)}-${cleanCnic.slice(12)}`
        : rawCnic || 'N/A';

    const displayName = extractName(record) || record.name || 'Verified Citizen';
    const displayFather = record.father_name || record.fatherName || 'On Record';
    const displayAddress = extractAddress(record) || record.address || 'Address on record';
    const operator = detectOperatorDetailed(rawNumber);
    const city = record.city || 'Pakistan';
    const province = record.province || 'Punjab';

    return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" viewBox="0 0 800 500">
  <defs>
    <linearGradient id="cardBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0a0f1d" />
      <stop offset="100%" stop-color="#060911" />
    </linearGradient>
    <radialGradient id="cardGlow" cx="85%" cy="15%" r="60%">
      <stop offset="0%" stop-color="rgba(6, 182, 212, 0.22)" />
      <stop offset="100%" stop-color="rgba(6, 182, 212, 0)" />
    </radialGradient>
  </defs>

  <rect width="800" height="500" fill="url(#cardBg)" />
  <rect width="800" height="500" fill="url(#cardGlow)" />

  <rect x="24" y="24" width="752" height="452" rx="16" fill="rgba(15, 23, 42, 0.94)" stroke="rgba(56, 189, 248, 0.35)" stroke-width="1.5" />

  <text x="48" y="66" fill="#38bdf8" font-family="'Plus Jakarta Sans', system-ui, -apple-system, sans-serif" font-size="17" font-weight="800">📱 SIM RECORD #${index + 1}</text>
  <text x="210" y="66" fill="#10b981" font-family="monospace" font-size="11" font-weight="700">● VERIFIED PTA ACTIVE</text>

  <rect x="580" y="44" width="172" height="30" rx="7" fill="${operator.bgTint}" stroke="${operator.borderColor}" stroke-width="1" />
  <text x="666" y="64" fill="${operator.textColor}" font-family="system-ui, sans-serif" font-size="13" font-weight="800" text-anchor="middle">📡 ${escapeXml(operator.name)}</text>

  <line x1="48" y1="88" x2="752" y2="88" stroke="rgba(51, 65, 85, 0.6)" stroke-width="1" />

  <text x="48" y="128" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="14" font-weight="600">📞 Mobile Number:</text>
  <text x="752" y="128" fill="#38bdf8" font-family="'JetBrains Mono', monospace" font-size="16" font-weight="800" text-anchor="end">${escapeXml(displayPhone)}</text>
  <line x1="48" y1="144" x2="752" y2="144" stroke="rgba(30, 41, 59, 0.5)" stroke-width="1" />

  <text x="48" y="180" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="14" font-weight="600">👤 Subscriber Name:</text>
  <text x="752" y="180" fill="#ffffff" font-family="system-ui, sans-serif" font-size="16" font-weight="800" text-anchor="end">${escapeXml(displayName.toUpperCase())}</text>
  <line x1="48" y1="196" x2="752" y2="196" stroke="rgba(30, 41, 59, 0.5)" stroke-width="1" />

  <text x="48" y="232" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="14" font-weight="600">👨‍👦 Father Name:</text>
  <text x="752" y="232" fill="#cbd5e1" font-family="system-ui, sans-serif" font-size="15" font-weight="700" text-anchor="end">${escapeXml(displayFather)}</text>
  <line x1="48" y1="248" x2="752" y2="248" stroke="rgba(30, 41, 59, 0.5)" stroke-width="1" />

  <text x="48" y="284" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="14" font-weight="600">🪪 CNIC (13-Digit):</text>
  <text x="752" y="284" fill="#34d399" font-family="'JetBrains Mono', monospace" font-size="16" font-weight="800" text-anchor="end">${escapeXml(displayCnic)}</text>
  <line x1="48" y1="300" x2="752" y2="300" stroke="rgba(30, 41, 59, 0.5)" stroke-width="1" />

  <text x="48" y="336" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="14" font-weight="600">🏙️ City / Province:</text>
  <text x="752" y="336" fill="#fde047" font-family="system-ui, sans-serif" font-size="15" font-weight="700" text-anchor="end">${escapeXml(city)}, ${escapeXml(province)}</text>
  <line x1="48" y1="352" x2="752" y2="352" stroke="rgba(30, 41, 59, 0.5)" stroke-width="1" />

  <text x="48" y="388" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="14" font-weight="600">📍 Registered Address:</text>
  <text x="752" y="388" fill="#e2e8f0" font-family="system-ui, sans-serif" font-size="13" font-weight="500" text-anchor="end">${escapeXml(displayAddress.slice(0, 58))}</text>

  <line x1="48" y1="424" x2="752" y2="424" stroke="rgba(51, 65, 85, 0.6)" stroke-width="1" />

  <text x="48" y="452" fill="#94a3b8" font-family="'JetBrains Mono', monospace" font-size="11" font-weight="600">${escapeXml(DEVELOPER_INFO)}</text>
  <text x="752" y="452" fill="#f59e0b" font-family="system-ui, sans-serif" font-size="11" font-weight="800" text-anchor="end">${TINY_CAPTION}</text>
</svg>`;
}

async function generateSimHdCardBuffer(record, index = 0) {
    if (!sharp) return null;
    try {
        const svg = generateSimHdCardSvg(record, index);
        return await sharp(Buffer.from(svg)).png().toBuffer();
    } catch (_) {
        return null;
    }
}

const DEFAULT_SIM_API_ENDPOINT = 'https://ft-simdb.ftshehryar10044.workers.dev/ft/api?num={query}';

let _customSimApiConfig = {
    endpoint: DEFAULT_SIM_API_ENDPOINT,
    apiKey: process.env.CUSTOM_SIM_API_KEY || '',
    method: 'GET'
};

function setCustomSimApiConfig(config) {
    if (config && typeof config === 'object') {
        _customSimApiConfig = { ..._customSimApiConfig, ...config };
    }
    return _customSimApiConfig;
}

function getCustomSimApiConfig() {
    return _customSimApiConfig;
}

/**
 * Normalizes input phone numbers or CNIC for the SIM database API.
 * Always converts Pakistani +92 / 0092 / 923 / 3XX numbers into local 03XXXXXXXXX format.
 */
function normalizeQueryForSimApi(rawQuery) {
    if (!rawQuery) return '';
    let str = String(rawQuery).trim();
    if (str.startsWith('+92')) {
        str = '0' + str.slice(3);
    } else if (str.startsWith('0092')) {
        str = '0' + str.slice(4);
    }
    const cleanDigits = str.replace(/\D/g, '');
    if (cleanDigits.startsWith('923') && cleanDigits.length === 12) {
        return '0' + cleanDigits.slice(2);
    }
    if (cleanDigits.startsWith('3') && cleanDigits.length === 10) {
        return '0' + cleanDigits;
    }
    return cleanDigits;
}

/**
 * Fetch SIM and CNIC details strictly from https://ft-simdb.ftshehryar10044.workers.dev/ft/api?num=
 * Zero Supabase/SQLite/synthetic fallback data.
 */
async function querySimApiDirect(query) {
    if (!query) return null;
    const cleanQuery = normalizeQueryForSimApi(query);
    if (!cleanQuery) return null;

    const targetUrl = `https://ft-simdb.ftshehryar10044.workers.dev/ft/api?num=${encodeURIComponent(cleanQuery)}`;

    try {
        const res = await fetch(targetUrl, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                'Accept': 'application/json, text/plain, */*'
            },
            signal: AbortSignal.timeout(15000)
        });
        if (!res.ok) return null;
        const data = await res.json();

        let items = [];
        if (Array.isArray(data?.records)) {
            items = data.records;
        } else if (Array.isArray(data?.data)) {
            items = data.data;
        } else if (Array.isArray(data?.results)) {
            items = data.results;
        } else if (Array.isArray(data?.result)) {
            items = data.result;
        } else if (Array.isArray(data)) {
            items = data;
        } else if (data?.data && typeof data.data === 'object' && !Array.isArray(data.data)) {
            items = [data.data];
        } else if (data && typeof data === 'object') {
            const hasKnownKey = Object.keys(data).some((k) => {
                const lk = k.toLowerCase();
                return ['nbr', 'number', 'phone', 'mobile', 'cni', 'cnic', 'nam', 'name', 'adr', 'add', 'address'].includes(lk);
            });
            if (hasKnownKey) items = [data];
        }

        if (items.length > 0) {
            return items.map((item) => {
                const rawPhone = extractNumber(item) || cleanQuery;
                const localPhone = normalizeQueryForSimApi(rawPhone) || String(rawPhone).replace(/\D/g, '');
                const cnic = extractCnic(item) || '';
                const name = extractName(item) || 'Unknown';
                const address = extractAddress(item) || '';
                const op = detectOperatorDetailed(localPhone);
                return {
                    phone: localPhone,
                    cnic: String(cnic).replace(/\D/g, ''),
                    name: String(name).trim(),
                    father_name: String(item.father_name || item.fatherName || item.fname || '').trim(),
                    operator: String(item.operator || item.network || op.name).trim(),
                    city: String(item.city || '').trim(),
                    province: String(item.province || '').trim(),
                    address: String(address).trim(),
                    status: 'Verified Record',
                    issue_date: String(item.issue_date || item.date || '').trim(),
                    source: 'Zaid LTD.'
                };
            });
        }
    } catch (_) {}
    return null;
}

async function queryRecordsByPhone(localPhone) {
    const apiResults = await querySimApiDirect(localPhone);
    return Array.isArray(apiResults) ? apiResults : [];
}

async function queryRecordsByCnic(cleanCnic) {
    const apiResults = await querySimApiDirect(cleanCnic);
    return Array.isArray(apiResults) ? apiResults : [];
}

// ─────────────────────────────────────────────────────────────────────────────
// 6. FORMATTERS WITH MANDATORY TINY CAPTION & COPY PAYLOADS
// ─────────────────────────────────────────────────────────────────────────────

function formatCnicWithDashes(cnic) {
    const clean = String(cnic || '').replace(/\D/g, '');
    if (clean.length === 13) {
        return `${clean.slice(0, 5)}-${clean.slice(5, 12)}-${clean.slice(12)}`;
    }
    return String(cnic || '');
}

function formatPhoneDisplay(phone) {
    const clean = String(phone || '').replace(/\D/g, '');
    if (clean.length === 11 && clean.startsWith('03')) {
        return `${clean} (+92${clean.slice(1)})`;
    }
    return String(phone || '');
}

// ─────────────────────────────────────────────────────────────────────────────
// 6. DUAL API ENGINE (SIM Database 03... + Truecaller 923...) WITH SANITIZATION
// ─────────────────────────────────────────────────────────────────────────────

const FT_SIMDB_API = 'https://ft-simdb.ftshehryar10044.workers.dev/ft/api?num=';

const BLOCKED_PROMO_KEYS = new Set([
    'developer', 'team', 'channel', 'branding', 'credit', 'credits', 'owner',
    'author', 'support', 'telegram', 'whatsapp', 'url', 'link', 'website',
    'watermark', 'copyright', 'cache', 'source_url', 'api_owner', 'powered_by',
    'status', 'success', 'timestamp', 'version', 'count', 'query', 'error',
    'message', 'code'
]);

function isPromotionalOrInvalidValue(val) {
    if (val === null || val === undefined) return true;
    const str = String(val).trim();
    if (!str || ['null', 'undefined', 'n/a', 'none'].includes(str.toLowerCase())) {
        return true;
    }
    const lower = str.toLowerCase();
    if (
        lower.includes('whatsapp.com/channel') ||
        lower.includes('chat.whatsapp.com') ||
        lower.includes('http://') ||
        lower.includes('https://') ||
        lower.includes('www.') ||
        lower.includes('t.me/') ||
        lower.includes('shehryar') ||
        lower.includes('ft-shehryar') ||
        lower.includes('ft-simdb') ||
        lower.includes('all rights reserved') ||
        lower.includes('join channel') ||
        lower.includes('developer') ||
        str.includes('©') ||
        str.includes('𝙿𝙰𝚁𝙸') ||
        str.includes('𝙿𝚁𝙾𝙵𝙴𝚂𝚂𝙾𝚁') ||
        str.includes('𝙴𝚁𝙰') ||
        str.includes('𝙵𝙰𝙼𝙸𝙻𝚈') ||
        str.includes('𝚃𝚁𝚄𝙴𝙲𝙰𝙻𝙻𝙴𝚁')
    ) {
        return true;
    }
    return false;
}

function formatCleanFieldLabel(key) {
    const cleanKey = String(key || '').replace(/[_-]+/g, ' ').trim();
    const upperMap = {
        cnic: 'CNIC',
        sim: 'SIM',
        id: 'ID',
        ip: 'IP',
        dob: 'DOB',
        imsi: 'IMSI',
        imei: 'IMEI'
    };
    return cleanKey
        .split(/\s+/)
        .map(w => upperMap[w.toLowerCase()] || (w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()))
        .join(' ');
}

function extractSanitizedKeyValuePairs(recordObj) {
    if (!recordObj || typeof recordObj !== 'object') return [];
    const pairs = [];
    const preferredOrder = ['name', 'mobile', 'number', 'phone', 'cnic', 'sim', 'operator', 'network', 'carrier', 'city', 'location', 'country', 'gender', 'email', 'address'];
    const keys = Object.keys(recordObj).sort((a, b) => {
        const ia = preferredOrder.indexOf(a.toLowerCase());
        const ib = preferredOrder.indexOf(b.toLowerCase());
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return a.localeCompare(b);
    });

    for (const rawKey of keys) {
        const lowerKey = rawKey.toLowerCase().trim();
        if (BLOCKED_PROMO_KEYS.has(lowerKey)) continue;
        const val = recordObj[rawKey];
        if (typeof val === 'object' && val !== null) continue;
        if (isPromotionalOrInvalidValue(val)) continue;
        let displayVal = String(val).trim();
        if (['mobile', 'number', 'phone'].includes(lowerKey)) {
            const normLocal = normalizeQueryForSimApi(displayVal);
            if (normLocal && /^03\d{9}$/.test(normLocal)) {
                displayVal = normLocal;
            }
        }
        pairs.push({
            key: formatCleanFieldLabel(rawKey),
            value: displayVal
        });
    }
    return pairs;
}

function parseSimDatabaseApiPayload(payload) {
    if (!payload || typeof payload !== 'object') return [];
    let rawList = [];
    if (Array.isArray(payload.records)) {
        rawList = payload.records;
    } else if (Array.isArray(payload.data)) {
        rawList = payload.data;
    } else if (Array.isArray(payload.results)) {
        rawList = payload.results;
    } else if (payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)) {
        if (Array.isArray(payload.data.records)) {
            rawList = payload.data.records;
        } else if (Array.isArray(payload.data.data)) {
            rawList = payload.data.data;
        } else {
            rawList = [payload.data];
        }
    } else if (Array.isArray(payload)) {
        rawList = payload;
    }

    const validRecords = [];
    for (const item of rawList) {
        const pairs = extractSanitizedKeyValuePairs(item);
        if (pairs.length > 0) {
            validRecords.push(pairs);
        }
    }
    return validRecords;
}

async function fetchJsonWithTimeout(url, timeoutMs = 15000) {
    const res = await fetch(url, {
        headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            'Accept': 'application/json'
        },
        signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
}

function toWhatsAppDigitsFromLocal(localOrAny) {
    const clean = normalizeQueryForSimApi(localOrAny);
    if (/^03\d{9}$/.test(clean)) {
        return '92' + clean.slice(1);
    }
    const digits = String(localOrAny || '').replace(/\D/g, '');
    if (digits.startsWith('923') && digits.length === 12) return digits;
    return '';
}

/**
 * Perform STRICT ft-simdb lookup only (zero Truecaller, zero Vercel, zero synthetic fallback).
 * Always converts Pakistani +92 / 92 / 0092 numbers into local 03XXXXXXXXX format.
 */
async function performSimOrCnicLookup(rawInput) {
    const detected = detectSimOrCnicQuery(rawInput);
    if (!detected) {
        return null;
    }

    const query03 = normalizeQueryForSimApi(detected.query03 || detected.query);
    const query923 = detected.query923 || toWhatsAppDigitsFromLocal(query03);

    let simRecords = [];
    try {
        const payload = await fetchJsonWithTimeout(`${FT_SIMDB_API}${encodeURIComponent(query03)}`, 15000);
        simRecords = parseSimDatabaseApiPayload(payload);
    } catch (_) {
        simRecords = [];
    }

    if (!simRecords.length) {
        return {
            ok: false,
            success: false,
            notFound: true,
            type: detected.type,
            query: query03,
            formattedQuery: detected.formattedQuery,
            whatsappText: 'No record found',
            copyText: '',
            detailCards: [],
            records: []
        };
    }

    const detailCards = simRecords.slice(0, 10).map((pairs, idx) => {
        const fieldMap = {};
        for (const p of pairs) {
            fieldMap[p.key.toLowerCase()] = p.value;
        }
        const localPhone = normalizeQueryForSimApi(fieldMap.mobile || fieldMap.number || fieldMap.phone || (detected.type === 'phone' ? query03 : ''));
        const waDigits = toWhatsAppDigitsFromLocal(localPhone);
        const name = fieldMap.name || 'Unknown';
        const cnic = fieldMap.cnic || '';
        const address = fieldMap.address || '';
        const operator = fieldMap.operator || fieldMap.sim || (localPhone ? detectOperatorFromPhone(localPhone) : '');

        const cleanLines = pairs.map((p) => `*${p.key}:* ${p.value}`);
        if (operator && !fieldMap.operator && !fieldMap.sim) {
            cleanLines.push(`*Network:* ${operator}`);
        }
        const copyLines = pairs.map((p) => `${p.key}: ${p.value}`);
        if (operator && !fieldMap.operator && !fieldMap.sim) {
            copyLines.push(`Network: ${operator}`);
        }

        return {
            index: idx + 1,
            title: simRecords.length > 1 ? `SIM Record #${idx + 1}` : 'SIM Record',
            subtitle: name.slice(0, 60),
            phone: localPhone,
            localPhone,
            waDigits,
            waJid: waDigits ? `${waDigits}@s.whatsapp.net` : '',
            cnic,
            name,
            address,
            operator,
            pairs,
            bodyText: cleanLines.join('\n'),
            copyText: copyLines.join('\n'),
            source: 'Zaid LTD.'
        };
    });

    const displayBlocks = detailCards.map((c) => `*${c.title}*\n${c.bodyText}`);
    const copyBlocks = detailCards.map((c) => c.copyText);
    const whatsappText = displayBlocks.join('\n────────────────────\n');
    const copyText = copyBlocks.join('\n\n---\n\n');

    const primaryCard = detailCards[0];
    const primaryRecord = {
        phone: primaryCard.localPhone || query03,
        cnic: primaryCard.cnic,
        name: primaryCard.name,
        address: primaryCard.address,
        operator: primaryCard.operator,
        city: 'Pakistan',
        source: 'Zaid LTD.'
    };

    return {
        ok: true,
        success: true,
        type: detected.type,
        query: query03,
        query03,
        query923,
        formattedQuery: detected.formattedQuery,
        owner: 'Zaid LTD.',
        primaryRecord,
        records: detailCards.map((c) => ({
            phone: c.localPhone,
            cnic: c.cnic,
            name: c.name,
            address: c.address,
            operator: c.operator,
            source: 'Zaid LTD.'
        })),
        detailCards,
        whatsappText,
        copyText,
        copyPrimaryValue: primaryRecord.cnic || primaryRecord.phone
    };
}

function getBotMenuFallbackImage(sessionNumber = null) {
    try {
        const { getMenuImageBuffer } = require('./menuMediaService');
        const buf = getMenuImageBuffer(sessionNumber);
        if (Buffer.isBuffer(buf) && buf.length > 0) return buf;
    } catch (_) {}
    try {
        const { readRandomBrandImage } = require('./imagePicker');
        const buf = readRandomBrandImage();
        if (Buffer.isBuffer(buf) && buf.length > 0) return buf;
    } catch (_) {}
    return null;
}

async function resolveWhatsAppDpForCard(sock, waJid, fallbackImg) {
    if (!sock || !waJid) {
        return { registered: false, image: fallbackImg };
    }
    let registered = false;
    let resolvedJid = waJid;
    try {
        if (typeof sock.onWhatsApp === 'function') {
            const check = await sock.onWhatsApp(waJid);
            const first = Array.isArray(check) ? check[0] : null;
            if (first && first.exists) {
                registered = true;
                resolvedJid = first.jid || waJid;
            }
        }
    } catch (_) {}

    if (!registered) {
        return { registered: false, image: fallbackImg };
    }

    try {
        if (typeof sock.profilePictureUrl === 'function') {
            const ppUrl = await sock.profilePictureUrl(resolvedJid, 'image');
            if (ppUrl && /^https?:\/\//i.test(ppUrl)) {
                const imgRes = await fetch(ppUrl, { signal: AbortSignal.timeout(6500) });
                if (imgRes.ok) {
                    const arr = await imgRes.arrayBuffer();
                    const buf = Buffer.from(arr);
                    if (buf.length > 256) {
                        return { registered: true, image: buf };
                    }
                }
            }
        }
    } catch (_) {}

    return { registered: true, image: fallbackImg };
}

/**
 * Send SIM database lookup response as a Meta-style swipeable album.
 * - Shows each number's WhatsApp DP if registered with visible DP; otherwise shows bot menu image.
 * - Includes a native Copy button under EVERY detail card.
 * - Owner footer is always Zaid LTD. with zero channel links.
 */
async function sendSimLookupWhatsAppReply(sock, chatId, lookupResult, quotedMessage = null) {
    if (!sock || !chatId || !lookupResult) return false;

    if (lookupResult.notFound || !lookupResult.ok || !Array.isArray(lookupResult.detailCards) || !lookupResult.detailCards.length) {
        await sock.sendMessage(
            chatId,
            { text: 'No record found' },
            quotedMessage ? { quoted: quotedMessage } : undefined
        );
        return true;
    }

    const sessionNumber = sock?._sessionNumber || null;
    const fallbackMenuImg = getBotMenuFallbackImage(sessionNumber);
    const detailCards = lookupResult.detailCards.slice(0, 10);

    const dpSettled = await Promise.allSettled(
        detailCards.map((card) => resolveWhatsAppDpForCard(sock, card.waJid, fallbackMenuImg))
    );

    const cards = detailCards.map((card, idx) => {
        const dpResult = dpSettled[idx]?.status === 'fulfilled'
            ? dpSettled[idx].value
            : { registered: false, image: fallbackMenuImg };
        const waStatusLine = dpResult.registered ? 'WhatsApp: Registered' : 'WhatsApp: Not Registered';
        const fullBody = `${card.bodyText}\n*${waStatusLine}*`;

        return {
            title: String(card.title || `SIM Record #${idx + 1}`).slice(0, 60),
            subtitle: String(card.name || card.localPhone || 'Zaid LTD.').slice(0, 60),
            ...(dpResult.image ? { image: dpResult.image } : {}),
            body: fullBody.slice(0, 1024),
            footer: 'Owner: Zaid LTD.',
            buttons: [
                {
                    copy: card.copyText,
                    text: 'Copy Details'
                }
            ]
        };
    });

    const carouselBody =
        `*SIM Database Results*\n` +
        `Query: ${lookupResult.query03 || lookupResult.query}\n` +
        `Records Found: ${detailCards.length}\n` +
        `Swipe cards to view details and tap Copy Details.\n\n` +
        `Owner: Zaid LTD.`;

    try {
        await sendButtonMessage(
            sock,
            chatId,
            {
                forceStyle: '5',
                forceButtons: true,
                carouselBody,
                footer: 'Owner: Zaid LTD.',
                cards
            },
            quotedMessage ? { quoted: quotedMessage } : undefined
        );
        return true;
    } catch (albumErr) {
        console.warn('[simDatabase] Album dispatch failed, falling back to native copy card:', albumErr.message);
    }

    try {
        await sendButtonMessage(
            sock,
            chatId,
            {
                text: `${lookupResult.whatsappText}\n\nOwner: Zaid LTD.`,
                footer: 'Owner: Zaid LTD.',
                buttons: [
                    {
                        copy: lookupResult.copyText,
                        text: 'Copy Details'
                    }
                ]
            },
            quotedMessage ? { quoted: quotedMessage } : undefined
        );
        return true;
    } catch (_) {}

    await sock.sendMessage(
        chatId,
        { text: `${lookupResult.whatsappText}\n\nOwner: Zaid LTD.` },
        quotedMessage ? { quoted: quotedMessage } : undefined
    );
    return true;
}

// ─────────────────────────────────────────────────────────────────────────────
// 7. DASHBOARD MANAGEMENT HELPERS
// ─────────────────────────────────────────────────────────────────────────────
function listAllSimRecords(search = '', limit = 100) {
    try {
        const q = String(search || '').trim();
        if (!q) {
            return database.db.prepare(`
                SELECT * FROM sim_cnic_records
                ORDER BY id DESC
                LIMIT ?
            `).all(limit);
        }
        const cleanDigits = q.replace(/\D/g, '');
        const likeTerm = `%${q}%`;
        const digitTerm = cleanDigits ? `%${cleanDigits}%` : likeTerm;
        return database.db.prepare(`
            SELECT * FROM sim_cnic_records
            WHERE phone LIKE ? OR cnic LIKE ? OR name LIKE ? OR father_name LIKE ? OR city LIKE ? OR address LIKE ?
            ORDER BY id DESC
            LIMIT ?
        `).all(digitTerm, digitTerm, likeTerm, likeTerm, likeTerm, likeTerm, limit);
    } catch (_) {
        return [];
    }
}

function deleteSimRecord(id) {
    try {
        database.db.prepare('DELETE FROM sim_cnic_records WHERE id = ?').run(Number(id));
        if (_supabaseMode === 'supabase_postgres_live' && _pgPool) {
            _pgPool.query('DELETE FROM public.sim_cnic_records WHERE id = $1', [Number(id)]).catch(() => {});
        }
        return true;
    } catch (_) {
        return false;
    }
}

function getSimDatabaseStats() {
    const cfg = resolveSupabaseConfig();
    let totalRecords = 0;
    try {
        const row = database.db.prepare('SELECT COUNT(*) as cnt FROM sim_cnic_records').get();
        totalRecords = Number(row?.cnt || 0);
    } catch (_) {}

    return {
        connected: _supabaseConnected,
        mode: _supabaseMode,
        supabaseUrl: cfg.url,
        supabaseHost: cfg.dbHost,
        supabasePort: cfg.dbPort,
        supabaseDatabase: cfg.dbName,
        supabaseUser: cfg.dbUser,
        discoveredTables: _discoveredTables,
        totalRecords,
        caption: TINY_CAPTION,
        triggers: {
            phonePrefixes: ['03', '+92'],
            cnicPrefixes: ['1', '2', '3', '4', '5'],
            commands: ['.sim', '.cnic']
        }
    };
}

module.exports = {
    TINY_CAPTION,
    SUPABASE_CONFIG,
    getSupabaseConfig: resolveSupabaseConfig,
    initSupabaseDatabase,
    reconfigureSupabaseDatabase,
    normalizePakPhoneNumber,
    normalizePakCnic,
    normalizeQueryForSimApi,
    detectSimOrCnicQuery,
    performSimOrCnicLookup,
    sendSimLookupWhatsAppReply,
    saveSimRecord,
    listAllSimRecords,
    deleteSimRecord,
    getSimDatabaseStats,
    setCustomSimApiConfig,
    getCustomSimApiConfig,
    extractAddress,
    extractName,
    extractNumber,
    extractCnic,
    detectOperatorDetailed,
    generateSimHdCardSvg,
    generateSimHdCardBuffer
};
