export type AdminTtsProvider = 'openai' | 'gemini' | 'elevenlabs' | 'google';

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

export const GEMINI_VOICES = [
    { id: 'Sulafat', label: 'Sulafat (Warm & Gentle)' },
    { id: 'Kore', label: 'Kore (Firm & Clear)' },
    { id: 'Charon', label: 'Charon (Deep & Calm)' },
    { id: 'Aoede', label: 'Aoede (Breezy & Natural)' },
    { id: 'Zephyr', label: 'Zephyr (Bright)' },
    { id: 'Puck', label: 'Puck (Upbeat)' },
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
                    parsed.provider === 'gemini' ||
                    parsed.provider === 'elevenlabs' ||
                    parsed.provider === 'google'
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

function wrapPcmAsWav(pcmChunks: Uint8Array[], sampleRate = 24000): Uint8Array {
    const totalLen = pcmChunks.reduce((sum, c) => sum + c.byteLength, 0);
    const mergedPcm = new Uint8Array(totalLen);
    let offset = 0;
    for (const c of pcmChunks) {
        mergedPcm.set(c, offset);
        offset += c.byteLength;
    }
    if (
        mergedPcm.byteLength >= 12 &&
        mergedPcm[0] === 0x52 &&
        mergedPcm[1] === 0x49 &&
        mergedPcm[2] === 0x46 &&
        mergedPcm[3] === 0x46
    ) {
        return mergedPcm;
    }

    const numChannels = 1;
    const bitsPerSample = 16;
    const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
    const blockAlign = (numChannels * bitsPerSample) / 8;
    const header = new ArrayBuffer(44);
    const view = new DataView(header);
    view.setUint32(0, 0x52494646, false);
    view.setUint32(4, 36 + totalLen, true);
    view.setUint32(8, 0x57415645, false);
    view.setUint32(12, 0x666d7420, false);
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, byteRate, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, bitsPerSample, true);
    view.setUint32(36, 0x64617461, false);
    view.setUint32(40, totalLen, true);

    const out = new Uint8Array(44 + totalLen);
    out.set(new Uint8Array(header), 0);
    out.set(mergedPcm, 44);
    return out;
}

async function synthesizeChunk(
    text: string,
    settings: AdminTtsSettings,
    effectiveProvider: AdminTtsProvider
): Promise<Uint8Array> {
    const key = settings.apiKey.trim();
    if (!key) {
        throw new Error('Please enter your Cloud TTS API key.');
    }

    if (effectiveProvider === 'openai') {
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

    if (effectiveProvider === 'elevenlabs') {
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

    if (effectiveProvider === 'gemini') {
        const geminiVoice = GEMINI_VOICES.some((v) => v.id === settings.voice)
            ? settings.voice
            : 'Sulafat';
        const res = await fetch(
            'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent',
            {
                method: 'POST',
                headers: {
                    'x-goog-api-key': key,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    contents: [
                        {
                            parts: [
                                {
                                    text: `Read the following Christian devotional aloud in a warm, clear, calm, unhurried pastoral voice. Articulate every word distinctly, pronounce biblical names and Scripture references naturally, and pause briefly at commas, periods, and paragraph breaks. Read only the text below without adding extra commentary:\n\n${text}`,
                                },
                            ],
                        },
                    ],
                    generationConfig: {
                        responseModalities: ['AUDIO'],
                        speechConfig: {
                            voiceConfig: {
                                prebuiltVoiceConfig: {
                                    voiceName: geminiVoice,
                                },
                            },
                        },
                    },
                }),
            }
        );
        if (!res.ok) {
            const msg = await res.text().catch(() => '');
            throw new Error(`Gemini TTS error (${res.status}): ${msg.slice(0, 160)}`);
        }
        const json = (await res.json()) as {
            candidates?: {
                content?: {
                    parts?: {
                        inlineData?: { data?: string };
                    }[];
                };
            }[];
        };
        const audioData = json.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)
            ?.inlineData?.data;
        if (!audioData) throw new Error('Gemini TTS returned empty audio.');
        return base64ToUint8Array(audioData);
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

    // Route AQ.* Google AI Studio keys to Gemini TTS automatically
    const effectiveProvider: AdminTtsProvider =
        settings.provider === 'google' && settings.apiKey.trim().startsWith('AQ.')
            ? 'gemini'
            : settings.provider;

    const maxChars =
        effectiveProvider === 'gemini' ? 2400 : effectiveProvider === 'google' ? 3800 : 3900;
    const chunks = splitChunks(script, maxChars);
    const buffers: Uint8Array[] = [];
    for (const chunk of chunks) {
        buffers.push(await synthesizeChunk(chunk, settings, effectiveProvider));
    }

    const slug = (input.title || 'devotional')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40);

    if (effectiveProvider === 'gemini') {
        const wavBytes = wrapPcmAsWav(buffers, 24000);
        const wavBuffer = wavBytes.buffer.slice(
            wavBytes.byteOffset,
            wavBytes.byteOffset + wavBytes.byteLength
        ) as ArrayBuffer;
        const wavBlob = new Blob([wavBuffer], { type: 'audio/wav' });
        return new File([wavBlob], `${slug || 'devotional'}-ai-voice.wav`, {
            type: 'audio/wav',
        });
    }

    const blobParts = buffers.map(
        (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
    );
    const blob = new Blob(blobParts, { type: 'audio/mpeg' });
    return new File([blob], `${slug || 'devotional'}-ai-voice.mp3`, {
        type: 'audio/mpeg',
    });
}
