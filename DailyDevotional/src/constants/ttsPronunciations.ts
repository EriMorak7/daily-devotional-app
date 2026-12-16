/**
 * Custom word & abbreviation pronunciation overrides for Text-to-Speech.
 *
 * Add any word, biblical name, church name, or abbreviation on the left,
 * and write how you want it spoken phonetically on the right.
 *
 * Example:
 *   'Melchizedek': 'Mel-kiz-eh-dek',
 *   'Selah': 'Say-lah',
 */
export const CUSTOM_TTS_PRONUNCIATIONS: Record<string, string> = {
    KJV: 'King James Version',
    NKJV: 'New King James Version',
    NIV: 'New International Version',
    ESV: 'English Standard Version',
    NLT: 'New Living Translation',
    NASB: 'New American Standard Bible',
    AMP: 'Amplified Bible',
};

const BIBLE_BOOK_ABBREVIATIONS: Record<string, string> = {
    gen: 'Genesis',
    ex: 'Exodus',
    exod: 'Exodus',
    lev: 'Leviticus',
    num: 'Numbers',
    deut: 'Deuteronomy',
    josh: 'Joshua',
    judg: 'Judges',
    sam: 'Samuel',
    kgs: 'Kings',
    chr: 'Chronicles',
    chron: 'Chronicles',
    neh: 'Nehemiah',
    est: 'Esther',
    esth: 'Esther',
    ps: 'Psalm',
    psa: 'Psalm',
    prov: 'Proverbs',
    eccl: 'Ecclesiastes',
    eccles: 'Ecclesiastes',
    isa: 'Isaiah',
    jer: 'Jeremiah',
    lam: 'Lamentations',
    ezek: 'Ezekiel',
    dan: 'Daniel',
    hos: 'Hosea',
    obad: 'Obadiah',
    mic: 'Micah',
    nah: 'Nahum',
    hab: 'Habakkuk',
    zeph: 'Zephaniah',
    hag: 'Haggai',
    zech: 'Zechariah',
    mal: 'Malachi',
    matt: 'Matthew',
    mk: 'Mark',
    lk: 'Luke',
    jn: 'John',
    rom: 'Romans',
    cor: 'Corinthians',
    gal: 'Galatians',
    eph: 'Ephesians',
    phil: 'Philippians',
    col: 'Colossians',
    thess: 'Thessalonians',
    thes: 'Thessalonians',
    tim: 'Timothy',
    philem: 'Philemon',
    phlm: 'Philemon',
    heb: 'Hebrews',
    jas: 'James',
    pet: 'Peter',
    rev: 'Revelation',
};

const ORDINAL_PREFIX: Record<string, string> = {
    '1': 'First',
    '2': 'Second',
    '3': 'Third',
};

const PRESERVE_TITLE_CASE_WORDS = new Set([
    'GOD',
    'LORD',
    'JESUS',
    'CHRIST',
    'SPIRIT',
    'HOLY',
    'FATHER',
    'SAVIOR',
    'SAVIOUR',
    'KING',
    'ALMIGHTY',
    'EMMANUEL',
    'IMMANUEL',
    'YAHWEH',
    'JEHOVAH',
]);

const KEEP_ACRONYMS = new Set(['USA', 'UK', 'AM', 'PM', 'AD', 'BC']);

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseEnvPronunciations(): Record<string, string> {
    const raw = process.env.EXPO_PUBLIC_TTS_PRONUNCIATIONS?.trim();
    if (!raw) return {};
    try {
        const parsed = JSON.parse(raw) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            const out: Record<string, string> = {};
            for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
                if (typeof k === 'string' && typeof v === 'string' && k.trim() && v.trim()) {
                    out[k.trim()] = v.trim();
                }
            }
            return out;
        }
    } catch {
        // Ignore malformed JSON in env override
    }
    return {};
}

/**
 * Expands Scripture citations such as "1 Cor. 12:9", "Ps 23:1-3", or "Lamentations 3:22-23"
 * into clear spoken English.
 */
function normalizeScriptureReferences(text: string): string {
    let out = text;

    // Expand numbered Bible books & abbreviations (e.g. "1 Cor. 12:9" -> "First Corinthians 12:9")
    out = out.replace(
        /\b(?:([123])\s+)?([A-Za-z]{2,7})\.?(?=\s+\d{1,3}(?::\d{1,3})?)/g,
        (match, num: string | undefined, abbr: string) => {
            const expanded = BIBLE_BOOK_ABBREVIATIONS[abbr.toLowerCase()];
            if (!expanded && !num) return match;
            const prefix = num ? `${ORDINAL_PREFIX[num]} ` : '';
            return `${prefix}${expanded || abbr}`;
        }
    );

    // Handle full numbered book names like "1 John 4:8" -> "First John 4:8"
    out = out.replace(
        /\b([123])\s+(Samuel|Kings|Chronicles|Corinthians|Thessalonians|Timothy|Peter|John)\b/gi,
        (_m, num: string, book: string) => `${ORDINAL_PREFIX[num]} ${book}`
    );

    // Expand "chapter:verse-verse" (e.g. "3:22-23" -> ", chapter 3, verses 22 through 23")
    out = out.replace(
        /\b(\d{1,3}):(\d{1,3})(?:\s*[-–—]\s*(\d{1,3}))?\b/g,
        (_m, chap: string, vStart: string, vEnd?: string) => {
            if (vEnd) {
                return `, chapter ${chap}, verses ${vStart} through ${vEnd}`;
            }
            return `, chapter ${chap}, verse ${vStart}`;
        }
    );

    return out;
}

/**
 * Converts accidental ALL-CAPS words (e.g. "DESTINY", "TRANSFORMING POWER") to natural casing
 * so TTS engines do not spell them out letter-by-letter.
 */
function normalizeAllCapsWords(text: string): string {
    return text.replace(/\b([A-Z]{3,})\b/g, (word) => {
        if (KEEP_ACRONYMS.has(word) || CUSTOM_TTS_PRONUNCIATIONS[word]) {
            return word;
        }
        if (PRESERVE_TITLE_CASE_WORDS.has(word)) {
            return word.charAt(0) + word.slice(1).toLowerCase();
        }
        return word.toLowerCase();
    });
}

/**
 * Prepares devotional text so Cloud AI TTS & device speech pronounce Scripture,
 * abbreviations, all-caps words, punctuation, and custom words naturally.
 */
export function formatTextForNaturalSpeech(
    input: string,
    extraPronunciations?: Record<string, string>
): string {
    if (!input) return '';

    let text = input
        // Fix missing space after sentence punctuation (e.g. "God.The" -> "God. The")
        .replace(/([.!?;:])([A-Za-z])/g, '$1 $2')
        // Smooth dashes into gentle pauses
        .replace(/\s*[—–]\s*|\s+--\s+/g, ', ')
        // Common prose abbreviations
        .replace(/\be\.g\.,?/gi, 'for example,')
        .replace(/\bi\.e\.,?/gi, 'that is,')
        .replace(/\bvv\.\s*(\d+)/gi, 'verses $1')
        .replace(/\bv\.\s*(\d+)/gi, 'verse $1');

    text = normalizeScriptureReferences(text);
    text = normalizeAllCapsWords(text);

    // Apply custom pronunciation overrides (built-in + env + optional runtime overrides)
    const mergedMap: Record<string, string> = {
        ...CUSTOM_TTS_PRONUNCIATIONS,
        ...parseEnvPronunciations(),
        ...(extraPronunciations || {}),
    };

    const entries = Object.entries(mergedMap).sort((a, b) => b[0].length - a[0].length);
    for (const [word, spoken] of entries) {
        if (!word.trim()) continue;
        const regex = new RegExp(`\\b${escapeRegExp(word.trim())}\\b`, 'gi');
        text = text.replace(regex, spoken.trim());
    }

    // Clean up duplicate commas/spaces introduced by expansions
    return text
        .replace(/,\s*,+/g, ',')
        .replace(/\s+([,.;!?])/g, '$1')
        .replace(/[ \t]{2,}/g, ' ')
        .trim();
}
