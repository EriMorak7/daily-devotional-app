export type AdminTtsProvider = 'openai' | 'elevenlabs' | 'google';

export interface AdminTtsSettings {
    provider: AdminTtsProvider;
    apiKey: string;
    voice: string;
}

const STORAGE_KEY = 'devotional_admin_cloud_tts_v1';

export const OPENAI_VOICES = [
    { id: 'sage', label: 'Sage (Calm & Warm)' },
    { id: 'onyx', label: 'Onyx (Deep Pastoral)' },
    { id: 'nova', label: 'Nova (Clear & Gentle)' },
    { id: 'coral', label: 'Coral (Expressive)' },
    { id: 'alloy', label: 'Alloy (Balanced)' },
    { id: 'shimmer', label: 'Shimmer (Soft)' },
];

export const DEFAULT_ADMIN_TTS_SETTINGS: AdminTtsSettings = {
    provider: 'openai',
    apiKey: '',
    voice: 'sage',
};

export function loadAdminTtsSettings(): AdminTtsSettings {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw) as Partial<AdminTtsSettings>;
            return {
                provider:
                    parsed.provider === 'elevenlabs' || parsed.provider === 'google'
                        ? parsed.provider
                        : 'openai',
                apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
                voice: typeof parsed.voice === 'string' && parsed.voice ? parsed.voice : 'sage',
            };
        }
    } catch {
        // ignore storage failures
    }
    return { ...DEFAULT_ADMIN_TTS_SETTINGS };
}

export function saveAdminTtsSettings(settings: AdminTtsSettings): void {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
        // ignore storage failures
    }
}

export function buildAdminNarrationScript(input: {
    title: string;
    scriptureReference: string;
    scriptureText: string;
    body: string;
    prayer: string;
}): string {
    const parts: string[] = [];
    if (input.title.trim()) parts.push(`${input.title.trim()}.`);
    if (input.scriptureReference.trim()) {
        parts.push(
            input.scriptureText.trim()
                ? `Scripture reading from ${input.scriptureReference.trim()}. ${input.scriptureText.trim()}`
                : `Scripture reading from ${input.scriptureReference.trim()}.`
        );
    } else if (input.scriptureText.trim()) {
        parts.push(input.scriptureText.trim());
    }

    const bodyParagraphs = input.body
        .split(/\n\s*\n/)
        .map((p) => p.replace(/\s+/g, ' ').trim())
        .filter(Boolean);
    if (bodyParagraphs.length > 0) parts.push(...bodyParagraphs);

    if (input.prayer.trim()) {
        parts.push(`Closing prayer. ${input.prayer.trim()}`);
    }
    return parts.join('\n\n');
}

function splitChunks(text: string, maxChars: number): string[] {
    if (text.length <= maxChars) return [text];
    const chunks: string[] = [];
    let current = '';

    for (const para of text.split(/\n\s*\n/)) {
        const candidate = current ? `${current}\n\n${para}` : para;
        if (candidate.length <= maxChars) {
            current = candidate;
            continue;
        }
        if (current.trim()) chunks.push(current.trim());
        current = '';
        if (para.length <= maxChars) {
            current = para;
        } else {
            const sentences = para.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g) || [para];
            for (const s of sentences) {
                const trimmed = s.trim();
                if (!trimmed) continue;
                const next = current ? `${current} ${trimmed}` : trimmed;
                if (next.length <= maxChars) {
                    current = next;
                } else {
                    if (current.trim()) chunks.push(current.trim());
                    current = trimmed;
                }
            }
        }
    }
    if (current.trim()) chunks.push(current.trim());
    return chunks;
}

function base64ToUint8Array(base64: string): Uint8Array {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
        bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
}

async function synthesizeChunk(
    text: string,
    settings: AdminTtsSettings
): Promise<Uint8Array> {
    const key = settings.apiKey.trim();
    if (!key) {
        throw new Error('Please enter your Cloud TTS API key.');
    }

    if (settings.provider === 'openai') {
        const res = await fetch('https://api.openai.com/v1/audio/speech', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${key}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                model: 'gpt-4o-mini-tts',
                input: text,
                voice: settings.voice || 'sage',
                response_format: 'mp3',
                instructions:
                    'Read in a warm, calm, unhurried, reverent pastoral tone suitable for a daily Christian devotional.',
            }),
        });
        if (!res.ok) {
            const msg = await res.text().catch(() => '');
            throw new Error(`OpenAI TTS error (${res.status}): ${msg.slice(0, 160)}`);
        }
        return new Uint8Array(await res.arrayBuffer());
    }

    if (settings.provider === 'elevenlabs') {
        const voiceId = settings.voice.trim() || 'JBFqnCBsd6RMkjVDRZzb';
        const res = await fetch(
            `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
            {
                method: 'POST',
                headers: {
                    'xi-api-key': key,
                    'Content-Type': 'application/json',
                    Accept: 'audio/mpeg',
                },
                body: JSON.stringify({
                    text,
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
            const msg = await res.text().catch(() => '');
            throw new Error(`ElevenLabs TTS error (${res.status}): ${msg.slice(0, 160)}`);
        }
        return new Uint8Array(await res.arrayBuffer());
    }

    // Google Cloud TTS
    const voiceName = settings.voice.trim() || 'en-US-Neural2-J';
    const languageCode = voiceName.split('-').slice(0, 2).join('-') || 'en-US';
    const res = await fetch(
        `https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(key)}`,
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                input: { text },
                voice: { languageCode, name: voiceName },
                audioConfig: { audioEncoding: 'MP3', speakingRate: 0.96 },
            }),
        }
    );
    if (!res.ok) {
        const msg = await res.text().catch(() => '');
        throw new Error(`Google TTS error (${res.status}): ${msg.slice(0, 160)}`);
    }
    const json = (await res.json()) as { audioContent?: string };
    if (!json.audioContent) throw new Error('Google TTS returned empty audio.');
    return base64ToUint8Array(json.audioContent);
}

export async function generateDevotionalAiAudioFile(
    input: {
        title: string;
        scriptureReference: string;
        scriptureText: string;
        body: string;
        prayer: string;
    },
    settings: AdminTtsSettings
): Promise<File> {
    const script = buildAdminNarrationScript(input);
    if (!script.trim()) {
        throw new Error('Add a devotional title, scripture, or body before generating audio.');
    }

    const chunks = splitChunks(script, settings.provider === 'google' ? 3800 : 3900);
    const buffers: Uint8Array[] = [];
    for (const chunk of chunks) {
        buffers.push(await synthesizeChunk(chunk, settings));
    }

    const blobParts = buffers.map(
        (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
    );
    const blob = new Blob(blobParts, { type: 'audio/mpeg' });
    const slug = (input.title || 'devotional')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40);
    return new File([blob], `${slug || 'devotional'}-ai-voice.mp3`, {
        type: 'audio/mpeg',
    });
}
