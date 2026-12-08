import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import * as Speech from 'expo-speech';
import { Devotional } from '../types';

export type CloudTtsProvider = 'proxy' | 'openai' | 'elevenlabs' | 'google';

export interface CloudTtsConfig {
    provider: CloudTtsProvider;
    voiceLabel: string;
}

const OPENAI_API_KEY = process.env.EXPO_PUBLIC_OPENAI_API_KEY?.trim() || '';
const OPENAI_MODEL = process.env.EXPO_PUBLIC_OPENAI_TTS_MODEL?.trim() || 'gpt-4o-mini-tts';
const OPENAI_VOICE = process.env.EXPO_PUBLIC_OPENAI_TTS_VOICE?.trim() || 'sage';

const ELEVENLABS_API_KEY = process.env.EXPO_PUBLIC_ELEVENLABS_API_KEY?.trim() || '';
const ELEVENLABS_VOICE_ID =
    process.env.EXPO_PUBLIC_ELEVENLABS_VOICE_ID?.trim() || 'JBFqnCBsd6RMkjVDRZzb';

const GOOGLE_TTS_API_KEY = process.env.EXPO_PUBLIC_GOOGLE_TTS_API_KEY?.trim() || '';
const GOOGLE_TTS_VOICE =
    process.env.EXPO_PUBLIC_GOOGLE_TTS_VOICE?.trim() || 'en-US-Neural2-J';

const TTS_PROXY_URL = process.env.EXPO_PUBLIC_TTS_API_URL?.trim() || '';

/**
 * Returns the active Cloud AI TTS provider if configured via environment variables.
 */
export function getActiveCloudTtsConfig(): CloudTtsConfig | null {
    if (TTS_PROXY_URL) {
        return { provider: 'proxy', voiceLabel: 'Cloud AI Voice' };
    }
    if (OPENAI_API_KEY) {
        return { provider: 'openai', voiceLabel: `OpenAI AI (${OPENAI_VOICE})` };
    }
    if (ELEVENLABS_API_KEY) {
        return { provider: 'elevenlabs', voiceLabel: 'ElevenLabs AI Voice' };
    }
    if (GOOGLE_TTS_API_KEY) {
        return { provider: 'google', voiceLabel: 'Google Neural AI Voice' };
    }
    return null;
}

/**
 * Formats a devotional into natural, well-paced spoken prose for AI narration.
 */
export function buildDevotionalNarrationText(devotional: Devotional): string {
    const parts: string[] = [];

    if (devotional.title?.trim()) {
        parts.push(`${devotional.title.trim()}.`);
    }

    if (devotional.scriptureReference?.trim()) {
        const ref = devotional.scriptureReference.trim();
        const text = devotional.scriptureText?.trim();
        parts.push(
            text
                ? `Scripture reading from ${ref}. ${text}`
                : `Scripture reading from ${ref}.`
        );
    } else if (devotional.scriptureText?.trim()) {
        parts.push(devotional.scriptureText.trim());
    }

    const paragraphs = (devotional.body || '')
        .split(/\n\s*\n/)
        .map((p) => p.replace(/\s+/g, ' ').trim())
        .filter(Boolean);

    if (paragraphs.length > 0) {
        parts.push(...paragraphs);
    }

    if (devotional.prayer?.trim()) {
        parts.push(`Closing prayer. ${devotional.prayer.trim()}`);
    }

    return parts.join('\n\n');
}

function stableHash(input: string): string {
    let h = 2166136261;
    for (let i = 0; i < input.length; i += 1) {
        h ^= input.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
}

/**
 * Splits long text into chunks under maxChars at sentence/paragraph boundaries.
 */
function splitTextForTts(text: string, maxChars: number): string[] {
    if (text.length <= maxChars) return [text];

    const chunks: string[] = [];
    const paragraphs = text.split(/\n\s*\n/);
    let current = '';

    const pushCurrent = () => {
        const trimmed = current.trim();
        if (trimmed) chunks.push(trimmed);
        current = '';
    };

    for (const para of paragraphs) {
        if ((current ? `${current}\n\n${para}` : para).length <= maxChars) {
            current = current ? `${current}\n\n${para}` : para;
            continue;
        }

        if (current) pushCurrent();

        if (para.length <= maxChars) {
            current = para;
            continue;
        }

        // Split oversized paragraph by sentence
        const sentences = para.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g) || [para];
        for (const sentence of sentences) {
            const s = sentence.trim();
            if (!s) continue;
            if ((current ? `${current} ${s}` : s).length <= maxChars) {
                current = current ? `${current} ${s}` : s;
            } else {
                if (current) pushCurrent();
                if (s.length <= maxChars) {
                    current = s;
                } else {
                    for (let i = 0; i < s.length; i += maxChars) {
                        chunks.push(s.slice(i, i + maxChars));
                    }
                }
            }
        }
    }

    pushCurrent();
    return chunks;
}

function concatUint8Arrays(arrays: Uint8Array[]): Uint8Array {
    if (arrays.length === 1) return arrays[0];
    const total = arrays.reduce((sum, arr) => sum + arr.byteLength, 0);
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const arr of arrays) {
        merged.set(arr, offset);
        offset += arr.byteLength;
    }
    return merged;
}

function decodeBase64ToBytes(base64: string): Uint8Array {
    const clean = base64.replace(/[^A-Za-z0-9+/=]/g, '');
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const lookup = new Uint8Array(256);
    for (let i = 0; i < chars.length; i += 1) {
        lookup[chars.charCodeAt(i)] = i;
    }

    let padding = 0;
    if (clean.endsWith('==')) padding = 2;
    else if (clean.endsWith('=')) padding = 1;

    const byteLength = Math.floor((clean.length * 3) / 4) - padding;
    const bytes = new Uint8Array(byteLength);

    let p = 0;
    for (let i = 0; i < clean.length; i += 4) {
        const a = lookup[clean.charCodeAt(i)];
        const b = lookup[clean.charCodeAt(i + 1)];
        const c = lookup[clean.charCodeAt(i + 2)];
        const d = lookup[clean.charCodeAt(i + 3)];

        const triple = (a << 18) | (b << 12) | (c << 6) | d;
        if (p < byteLength) bytes[p++] = (triple >> 16) & 0xff;
        if (p < byteLength) bytes[p++] = (triple >> 8) & 0xff;
        if (p < byteLength) bytes[p++] = triple & 0xff;
    }
    return bytes;
}

async function synthesizeChunkBytes(
    chunkText: string,
    devotionalId: string,
    provider: CloudTtsProvider
): Promise<Uint8Array> {
    if (provider === 'proxy') {
        const res = await fetch(TTS_PROXY_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                text: chunkText,
                devotionalId,
                voice: OPENAI_VOICE,
            }),
        });
        if (!res.ok) {
            throw new Error(`TTS service returned HTTP ${res.status}`);
        }
        const contentType = res.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
            const data = (await res.json()) as { audioUrl?: string; url?: string; audioContent?: string };
            if (data.audioContent) {
                return decodeBase64ToBytes(data.audioContent);
            }
            const audioUrl = data.audioUrl || data.url;
            if (audioUrl) {
                const audioRes = await fetch(audioUrl);
                if (!audioRes.ok) throw new Error(`Could not download audio (${audioRes.status})`);
                return new Uint8Array(await audioRes.arrayBuffer());
            }
            throw new Error('TTS service JSON response did not contain audio.');
        }
        return new Uint8Array(await res.arrayBuffer());
    }

    if (provider === 'openai') {
        const payload: Record<string, unknown> = {
            model: OPENAI_MODEL,
            input: chunkText,
            voice: OPENAI_VOICE,
            response_format: 'mp3',
        };
        if (OPENAI_MODEL === 'gpt-4o-mini-tts') {
            payload.instructions =
                'Read in a warm, calm, unhurried, reverent pastoral tone suitable for a daily Christian devotional. Pause naturally at sentence and paragraph breaks.';
        }

        const res = await fetch('https://api.openai.com/v1/audio/speech', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${OPENAI_API_KEY}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(payload),
        });
        if (!res.ok) {
            const errText = await res.text().catch(() => '');
            throw new Error(`OpenAI TTS error (${res.status}): ${errText.slice(0, 140)}`);
        }
        return new Uint8Array(await res.arrayBuffer());
    }

    if (provider === 'elevenlabs') {
        const res = await fetch(
            `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(ELEVENLABS_VOICE_ID)}?output_format=mp3_44100_128`,
            {
                method: 'POST',
                headers: {
                    'xi-api-key': ELEVENLABS_API_KEY,
                    'Content-Type': 'application/json',
                    Accept: 'audio/mpeg',
                },
                body: JSON.stringify({
                    text: chunkText,
                    model_id: 'eleven_flash_v2_5',
                    voice_settings: {
                        stability: 0.55,
                        similarity_boost: 0.75,
                        style: 0.25,
                    },
                }),
            }
        );
        if (!res.ok) {
            const errText = await res.text().catch(() => '');
            throw new Error(`ElevenLabs TTS error (${res.status}): ${errText.slice(0, 140)}`);
        }
        return new Uint8Array(await res.arrayBuffer());
    }

    // Google Cloud Text-to-Speech
    const languageCode = GOOGLE_TTS_VOICE.split('-').slice(0, 2).join('-') || 'en-US';
    const res = await fetch(
        `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(GOOGLE_TTS_API_KEY)}`,
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                input: { text: chunkText },
                voice: {
                    languageCode,
                    name: GOOGLE_TTS_VOICE,
                },
                audioConfig: {
                    audioEncoding: 'MP3',
                    speakingRate: 0.96,
                },
            }),
        }
    );
    if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(`Google TTS error (${res.status}): ${errText.slice(0, 140)}`);
    }
    const json = (await res.json()) as { audioContent?: string };
    if (!json.audioContent) {
        throw new Error('Google TTS returned empty audio.');
    }
    return decodeBase64ToBytes(json.audioContent);
}

const webBlobCache = new Map<string, string>();
const inFlightCache = new Map<string, Promise<string>>();

/**
 * Generates (or returns cached) natural Cloud AI audio URI for a devotional.
 * Returns `null` if no Cloud AI TTS provider is configured.
 */
export async function getOrGenerateCloudTtsUri(
    devotional: Devotional
): Promise<{ uri: string; voiceLabel: string } | null> {
    const config = getActiveCloudTtsConfig();
    if (!config) return null;

    const fullText = buildDevotionalNarrationText(devotional);
    if (!fullText.trim()) return null;

    const safeId = devotional.id.replace(/[^a-zA-Z0-9_-]/g, '_');
    const signature = stableHash(`${config.provider}:${config.voiceLabel}:${fullText}`);
    const cacheKey = `tts_${safeId}_${signature}`;

    if (Platform.OS === 'web') {
        const cachedUrl = webBlobCache.get(cacheKey);
        if (cachedUrl) {
            return { uri: cachedUrl, voiceLabel: config.voiceLabel };
        }
    } else {
        const ttsDir = new Directory(Paths.cache, 'devotional-tts');
        const cachedFile = new File(ttsDir, `${cacheKey}.mp3`);
        if (cachedFile.exists && cachedFile.size > 512) {
            return { uri: cachedFile.uri, voiceLabel: config.voiceLabel };
        }
    }

    let pending = inFlightCache.get(cacheKey);
    if (!pending) {
        pending = (async () => {
            const maxChars = config.provider === 'google' ? 3800 : 3900;
            const chunks = splitTextForTts(fullText, maxChars);
            const byteChunks: Uint8Array[] = [];

            for (const chunk of chunks) {
                const bytes = await synthesizeChunkBytes(chunk, devotional.id, config.provider);
                byteChunks.push(bytes);
            }

            const merged = concatUint8Arrays(byteChunks);

            if (Platform.OS === 'web') {
                const blobBuffer = merged.buffer.slice(
                    merged.byteOffset,
                    merged.byteOffset + merged.byteLength
                ) as ArrayBuffer;
                const url = URL.createObjectURL(new Blob([blobBuffer], { type: 'audio/mpeg' }));
                webBlobCache.set(cacheKey, url);
                return url;
            }

            const ttsDir = new Directory(Paths.cache, 'devotional-tts');
            if (!ttsDir.exists) {
                ttsDir.create({ idempotent: true, intermediates: true });
            }
            const targetFile = new File(ttsDir, `${cacheKey}.mp3`);
            await targetFile.write(merged);
            return targetFile.uri;
        })();

        inFlightCache.set(cacheKey, pending);
        void pending.finally(() => {
            inFlightCache.delete(cacheKey);
        });
    }

    const uri = await pending;
    return { uri, voiceLabel: config.voiceLabel };
}

/**
 * Picks the clearest available English voice on the device for fallback `expo-speech`
 * when neither `audioUrl` nor Cloud AI TTS is available.
 */
export async function pickBestDeviceEnglishVoice(): Promise<string | undefined> {
    if (Platform.OS === 'web') return undefined;
    try {
        let voices = await Speech.getAvailableVoicesAsync();
        // Android TTS engine sometimes binds asynchronously on first query
        if (!voices || voices.length === 0) {
            await new Promise((r) => setTimeout(r, 250));
            voices = await Speech.getAvailableVoicesAsync();
        }
        const english = voices.filter((v) =>
            (v.language || '').toLowerCase().startsWith('en')
        );
        if (english.length === 0) return undefined;

        const scoreVoice = (v: Speech.Voice): number => {
            const id = (v.identifier || '').toLowerCase();
            const name = (v.name || '').toLowerCase();
            const lang = (v.language || '').toLowerCase();
            let score = 0;
            if (v.quality === Speech.VoiceQuality.Enhanced) score += 50;
            if (id.includes('neural') || name.includes('neural')) score += 45;
            if (id.includes('wavenet') || id.includes('studio')) score += 40;
            if (id.includes('network')) score += 20;
            // Google's newer natural Android voice packs (e.g. en-us-x-tpf / sfg / iob)
            if (id.includes('en-us-x-') || id.includes('en-gb-x-')) score += 25;
            if (id.includes('samantha') || id.includes('daniel') || id.includes('ava') || id.includes('zoe')) {
                score += 30;
            }
            if (id.includes('compact') || id.includes('espeak')) score -= 40;
            if (lang === 'en-us' || lang === 'en-gb') score += 10;
            return score;
        };

        english.sort((a, b) => scoreVoice(b) - scoreVoice(a));
        return english[0]?.identifier;
    } catch {
        return undefined;
    }
}
