import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    StyleSheet,
    Animated,
    Easing,
    ActivityIndicator,
} from 'react-native';
import * as Speech from 'expo-speech';
import { useAudioPlayer, useAudioPlayerStatus, setAudioModeAsync } from 'expo-audio';
import { Ionicons } from '@expo/vector-icons';
import { Colors, Typography, Spacing, BorderRadius, TouchTarget } from '../constants/theme';
import { Devotional } from '../types';
import { useSettingsStore } from '../store/settingsStore';
import {
    getActiveCloudTtsConfig,
    getOrGenerateCloudTtsUri,
    pickBestDeviceEnglishVoice,
} from '../services/tts';
import { formatTextForNaturalSpeech } from '../constants/ttsPronunciations';

interface AudioPlayerProps {
    devotional: Devotional;
    darkMode: boolean;
    compact?: boolean;
}

type PlaybackState = 'idle' | 'loading' | 'playing' | 'paused' | 'error';
type SpeedOption = 0.75 | 1 | 1.25 | 1.5;

const SPEED_OPTIONS: SpeedOption[] = [0.75, 1, 1.25, 1.5];

// Deterministic waveform profile (no Math.random())
const WAVE_BASE_HEIGHTS = [10, 18, 13, 22, 15, 20, 12];
const WAVE_PHASE_FACTORS = [0.65, 1.0, 0.8, 0.95, 0.7, 0.9, 0.6];

function formatDuration(seconds: number): string {
    const safe = Math.max(0, Math.floor(seconds || 0));
    const mins = Math.floor(safe / 60);
    const secs = safe % 60;
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

export default function AudioPlayer({ devotional, darkMode, compact = false }: AudioPlayerProps) {
    const colors = darkMode ? Colors.dark : Colors.light;
    const reducedMotion = useSettingsStore((s) => s.reducedMotion);

    const remoteAudioUri = useMemo(() => {
        return devotional.audioUrl && devotional.audioUrl.trim().length > 0
            ? devotional.audioUrl.trim()
            : null;
    }, [devotional.audioUrl]);

    const cloudTtsConfig = useMemo(() => getActiveCloudTtsConfig(), []);
    const [cloudAudioUri, setCloudAudioUri] = useState<string | null>(null);
    const [cloudVoiceLabel, setCloudVoiceLabel] = useState<string | null>(null);
    const [isGeneratingCloudTts, setIsGeneratingCloudTts] = useState(false);

    const activeAudioUri = remoteAudioUri || cloudAudioUri;
    const hasAudioFile = Boolean(activeAudioUri);

    const player = useAudioPlayer(activeAudioUri ? { uri: activeAudioUri } : null);
    const playerStatus = useAudioPlayerStatus(player);

    // Speech (device fallback) chunked by paragraph when neither audioUrl nor Cloud AI TTS is used
    const speechChunks = useMemo(() => {
        const chunks: { label: string; text: string }[] = [
            {
                label: 'Title & Scripture',
                text: formatTextForNaturalSpeech(
                    `${devotional.title}. Scripture reading from ${devotional.scriptureReference}. ${devotional.scriptureText}`
                ),
            },
        ];
        const paragraphs = devotional.body
            .split(/\n\s*\n/)
            .map((p) => p.trim())
            .filter(Boolean);
        paragraphs.forEach((p, idx) => {
            chunks.push({
                label: `Reading (${idx + 1}/${paragraphs.length})`,
                text: formatTextForNaturalSpeech(p),
            });
        });
        if (devotional.prayer) {
            chunks.push({
                label: 'Closing Prayer',
                text: formatTextForNaturalSpeech(`Closing prayer. ${devotional.prayer}`),
            });
        }
        return chunks;
    }, [devotional]);

    const [ttsState, setTtsState] = useState<PlaybackState>('idle');
    const [ttsChunkIndex, setTtsChunkIndex] = useState(0);
    const [speed, setSpeed] = useState<SpeedOption>(1);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [bestVoiceId, setBestVoiceId] = useState<string | undefined>(undefined);

    const ttsStateRef = useRef<PlaybackState>('idle');
    ttsStateRef.current = ttsState;
    const speedRef = useRef<SpeedOption>(1);
    speedRef.current = speed;
    const pendingAutoPlayRef = useRef(false);

    // Ensure audio session plays reliably even if phone ringer switch is muted
    useEffect(() => {
        void setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});
    }, []);

    // Pre-select the clearest available English device voice for fallback speech
    useEffect(() => {
        let active = true;
        if (!remoteAudioUri && !cloudTtsConfig) {
            void pickBestDeviceEnglishVoice().then((voiceId) => {
                if (active && voiceId) setBestVoiceId(voiceId);
            });
        }
        return () => {
            active = false;
        };
    }, [remoteAudioUri, cloudTtsConfig]);

    // Reset player state when devotional changes or component unmounts
    useEffect(() => {
        pendingAutoPlayRef.current = false;
        setCloudAudioUri(null);
        setCloudVoiceLabel(null);
        setIsGeneratingCloudTts(false);
        setTtsState('idle');
        setTtsChunkIndex(0);
        setErrorMessage(null);
        return () => {
            Speech.stop();
        };
    }, [devotional.id]);

    // Auto-start playback once Cloud AI audio finishes generating and loads into expo-audio
    useEffect(() => {
        if (!pendingAutoPlayRef.current || !activeAudioUri) return;
        pendingAutoPlayRef.current = false;
        try {
            player.setPlaybackRate(speedRef.current);
            player.play();
        } catch {
            setErrorMessage('Could not start AI audio playback.');
        }
    }, [player, activeAudioUri]);

    // Deterministic phase animation for waveform bars
    const waveAnim = useRef(new Animated.Value(0)).current;

    const effectiveState: PlaybackState = useMemo(() => {
        if (errorMessage) return 'error';
        if (isGeneratingCloudTts) return 'loading';
        if (hasAudioFile) {
            if (!playerStatus.isLoaded && playerStatus.isBuffering) return 'loading';
            if (playerStatus.playing) return 'playing';
            if (playerStatus.currentTime > 0 && !playerStatus.didJustFinish) return 'paused';
            return 'idle';
        }
        return ttsState;
    }, [errorMessage, isGeneratingCloudTts, hasAudioFile, playerStatus, ttsState]);

    useEffect(() => {
        if (effectiveState === 'playing' && !reducedMotion) {
            const loop = Animated.loop(
                Animated.sequence([
                    Animated.timing(waveAnim, {
                        toValue: 1,
                        duration: 650,
                        easing: Easing.inOut(Easing.sin),
                        useNativeDriver: false,
                    }),
                    Animated.timing(waveAnim, {
                        toValue: 0,
                        duration: 650,
                        easing: Easing.inOut(Easing.sin),
                        useNativeDriver: false,
                    }),
                ])
            );
            loop.start();
            return () => loop.stop();
        } else {
            waveAnim.setValue(0);
        }
    }, [effectiveState, reducedMotion, waveAnim]);

    const speakChunk = useCallback(
        (index: number, rate: SpeedOption) => {
            if (index >= speechChunks.length) {
                setTtsState('idle');
                setTtsChunkIndex(0);
                return;
            }
            setTtsChunkIndex(index);
            setTtsState('playing');
            setErrorMessage(null);

            Speech.speak(speechChunks[index].text, {
                language: 'en-US',
                voice: bestVoiceId,
                pitch: 0.98,
                rate,
                onDone: () => {
                    if (ttsStateRef.current === 'playing') {
                        speakChunk(index + 1, speedRef.current);
                    }
                },
                onError: () => {
                    setTtsState('error');
                    setErrorMessage('Voice narration is unavailable on this device.');
                },
            });
        },
        [speechChunks, bestVoiceId]
    );

    const handlePlayPause = async () => {
        setErrorMessage(null);
        if (isGeneratingCloudTts) return;

        // 1. Play/pause loaded remote audioUrl or already-generated Cloud AI MP3
        if (hasAudioFile) {
            try {
                if (playerStatus.playing) {
                    player.pause();
                } else {
                    if (playerStatus.didJustFinish) {
                        await player.seekTo(0);
                    }
                    player.setPlaybackRate(speedRef.current);
                    player.play();
                }
            } catch {
                setErrorMessage('Could not play the devotional audio.');
            }
            return;
        }

        // 2. Generate natural Cloud AI TTS audio (cached locally via expo-file-system)
        if (cloudTtsConfig) {
            setIsGeneratingCloudTts(true);
            try {
                const generated = await getOrGenerateCloudTtsUri(devotional);
                if (generated) {
                    pendingAutoPlayRef.current = true;
                    setCloudVoiceLabel(generated.voiceLabel);
                    setCloudAudioUri(generated.uri);
                    setIsGeneratingCloudTts(false);
                    return;
                }
            } catch (err) {
                console.warn('Cloud AI TTS failed, falling back to device speech:', err);
                setIsGeneratingCloudTts(false);
            }
            setIsGeneratingCloudTts(false);
        }

        // 3. Fallback: enhanced device voice via expo-speech
        if (ttsState === 'playing') {
            ttsStateRef.current = 'paused';
            setTtsState('paused');
            Speech.stop();
            return;
        }

        const resumeIndex = ttsState === 'paused' ? ttsChunkIndex : 0;
        speakChunk(resumeIndex, speed);
    };

    const handleStop = () => {
        setErrorMessage(null);
        pendingAutoPlayRef.current = false;
        if (hasAudioFile) {
            try {
                player.pause();
                void player.seekTo(0);
            } catch {
                // ignore
            }
            return;
        }
        ttsStateRef.current = 'idle';
        setTtsState('idle');
        setTtsChunkIndex(0);
        Speech.stop();
    };

    const cycleSpeed = () => {
        const nextIndex = (SPEED_OPTIONS.indexOf(speed) + 1) % SPEED_OPTIONS.length;
        const nextSpeed = SPEED_OPTIONS[nextIndex];
        setSpeed(nextSpeed);
        speedRef.current = nextSpeed;

        if (hasAudioFile) {
            try {
                player.setPlaybackRate(nextSpeed);
            } catch {
                // fallback if rate change unsupported
            }
            return;
        }

        if (ttsState === 'playing') {
            Speech.stop();
            setTimeout(() => {
                speakChunk(ttsChunkIndex, nextSpeed);
            }, 60);
        }
    };

    const progressFraction = useMemo(() => {
        if (hasAudioFile) {
            if (!playerStatus.duration || playerStatus.duration <= 0) return 0;
            return Math.min(1, Math.max(0, playerStatus.currentTime / playerStatus.duration));
        }
        if (ttsState === 'idle') return 0;
        return Math.min(1, (ttsChunkIndex + 0.5) / Math.max(1, speechChunks.length));
    }, [hasAudioFile, playerStatus.currentTime, playerStatus.duration, ttsState, ttsChunkIndex, speechChunks.length]);

    const playerTitle = useMemo(() => {
        if (remoteAudioUri) return 'Audio Devotional';
        if (cloudAudioUri || cloudTtsConfig) return 'AI Voice Narration';
        return 'Read Aloud';
    }, [remoteAudioUri, cloudAudioUri, cloudTtsConfig]);

    const statusSubtitle = useMemo(() => {
        if (errorMessage) return errorMessage;
        if (isGeneratingCloudTts) return 'Generating natural AI voice…';
        if (hasAudioFile) {
            if (effectiveState === 'loading') return 'Loading devotional audio…';
            if (playerStatus.duration > 0) {
                const timeStr = `${formatDuration(playerStatus.currentTime)} / ${formatDuration(playerStatus.duration)}`;
                return cloudVoiceLabel ? `${cloudVoiceLabel} · ${timeStr}` : timeStr;
            }
            return cloudVoiceLabel || 'Recorded devotional audio';
        }
        if (cloudTtsConfig) {
            return `Listen with ${cloudTtsConfig.voiceLabel}`;
        }
        if (ttsState === 'playing' || ttsState === 'paused') {
            return speechChunks[ttsChunkIndex]?.label || 'Reading aloud';
        }
        return 'Device voice';
    }, [
        errorMessage,
        isGeneratingCloudTts,
        hasAudioFile,
        effectiveState,
        playerStatus.currentTime,
        playerStatus.duration,
        cloudVoiceLabel,
        cloudTtsConfig,
        ttsState,
        speechChunks,
        ttsChunkIndex,
    ]);

    return (
        <View
            style={[
                styles.container,
                compact && styles.compactContainer,
                {
                    backgroundColor: colors.surfaceElevated,
                    borderColor: colors.border,
                },
            ]}
            accessible
            accessibilityLabel="Devotional audio player"
        >
            <View style={styles.topRow}>
                {/* Play / Pause Button */}
                <TouchableOpacity
                    onPress={() => void handlePlayPause()}
                    style={[styles.playButton, { backgroundColor: colors.primary }]}
                    activeOpacity={0.85}
                    disabled={isGeneratingCloudTts}
                    accessibilityRole="button"
                    accessibilityLabel={effectiveState === 'playing' ? 'Pause audio' : 'Play devotional audio'}
                >
                    {effectiveState === 'loading' ? (
                        <ActivityIndicator size="small" color={colors.onPrimary} />
                    ) : (
                        <Ionicons
                            name={effectiveState === 'playing' ? 'pause' : 'play'}
                            size={18}
                            color={colors.onPrimary}
                        />
                    )}
                </TouchableOpacity>

                {/* Title & Deterministic Waveform */}
                <View style={styles.infoColumn}>
                    <View style={styles.titleRow}>
                        <Text style={[styles.titleText, { color: colors.text }]} numberOfLines={1}>
                            {playerTitle}
                        </Text>
                        <View style={styles.waveRow}>
                            {WAVE_BASE_HEIGHTS.map((baseH, idx) => {
                                const minH = 5;
                                const maxH = baseH * WAVE_PHASE_FACTORS[idx];
                                const animatedHeight = waveAnim.interpolate({
                                    inputRange: [0, 1],
                                    outputRange: idx % 2 === 0 ? [minH, maxH] : [maxH, minH],
                                });
                                return (
                                    <Animated.View
                                        key={idx}
                                        style={[
                                            styles.waveBar,
                                            {
                                                backgroundColor: colors.primary,
                                                opacity: effectiveState === 'playing' ? 0.85 : 0.3,
                                                height: effectiveState === 'playing' ? animatedHeight : 6,
                                            },
                                        ]}
                                    />
                                );
                            })}
                        </View>
                    </View>
                    <Text
                        style={[
                            styles.subtitleText,
                            { color: effectiveState === 'error' ? colors.error : colors.textSecondary },
                        ]}
                        numberOfLines={2}
                    >
                        {statusSubtitle}
                    </Text>
                </View>

                {/* Stop button when active */}
                {effectiveState !== 'idle' && effectiveState !== 'loading' && (
                    <TouchableOpacity
                        onPress={handleStop}
                        style={[styles.secondaryBtn, { backgroundColor: colors.surface }]}
                        accessibilityRole="button"
                        accessibilityLabel="Stop audio"
                    >
                        <Ionicons name="stop" size={16} color={colors.textSecondary} />
                    </TouchableOpacity>
                )}

                {/* Speed Control */}
                <TouchableOpacity
                    onPress={cycleSpeed}
                    style={[styles.speedBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}
                    accessibilityRole="button"
                    accessibilityLabel={`Playback speed ${speed}x. Tap to change.`}
                >
                    <Text style={[styles.speedText, { color: colors.text }]}>{speed}x</Text>
                </TouchableOpacity>
            </View>

            {/* Progress Bar */}
            <View style={[styles.progressTrack, { backgroundColor: colors.border }]}>
                <View
                    style={[
                        styles.progressFill,
                        {
                            backgroundColor: colors.primary,
                            width: `${Math.round(progressFraction * 100)}%`,
                        },
                    ]}
                />
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        borderRadius: BorderRadius.md,
        borderWidth: 1,
        padding: Spacing.md,
    },
    compactContainer: {
        paddingVertical: Spacing.sm,
    },
    topRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: Spacing.md,
    },
    playButton: {
        width: TouchTarget.minWidth,
        height: TouchTarget.minHeight,
        borderRadius: BorderRadius.full,
        alignItems: 'center',
        justifyContent: 'center',
    },
    infoColumn: {
        flex: 1,
        justifyContent: 'center',
    },
    titleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: Spacing.sm,
    },
    titleText: {
        flexShrink: 1,
        fontFamily: Typography.fontFamily.semiBold,
        fontSize: Typography.sizes.caption,
    },
    subtitleText: {
        fontFamily: Typography.fontFamily.regular,
        fontSize: Typography.sizes.micro,
        marginTop: 2,
    },
    waveRow: {
        flexDirection: 'row',
        alignItems: 'center',
        height: 22,
        gap: 3,
    },
    waveBar: {
        width: 3,
        borderRadius: 2,
    },
    secondaryBtn: {
        width: 36,
        height: 36,
        borderRadius: 18,
        alignItems: 'center',
        justifyContent: 'center',
    },
    speedBtn: {
        minHeight: 36,
        paddingHorizontal: Spacing.md,
        borderRadius: BorderRadius.full,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
    },
    speedText: {
        fontFamily: Typography.fontFamily.semiBold,
        fontSize: Typography.sizes.micro,
    },
    progressTrack: {
        height: 3,
        borderRadius: 2,
        marginTop: Spacing.md,
        overflow: 'hidden',
    },
    progressFill: {
        height: '100%',
        borderRadius: 2,
    },
});
