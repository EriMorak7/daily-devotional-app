import React, { useEffect, useRef } from 'react';
import {
    Animated,
    StyleSheet,
    Text,
    TouchableWithoutFeedback,
    View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { Colors, Typography } from '../constants/theme';

interface WelcomeOverlayProps {
    darkMode: boolean;
    reducedMotion: boolean;
    onFinish: () => void;
}

/**
 * Editorial opening welcome screen displayed briefly when the app launches.
 */
export default function WelcomeOverlay({
    darkMode,
    reducedMotion,
    onFinish,
}: WelcomeOverlayProps) {
    const colors = darkMode ? Colors.dark : Colors.light;
    const containerOpacity = useRef(new Animated.Value(1)).current;
    const contentOpacity = useRef(new Animated.Value(reducedMotion ? 1 : 0)).current;
    const contentTranslate = useRef(new Animated.Value(reducedMotion ? 0 : 12)).current;
    const finishedRef = useRef(false);

    const dismiss = () => {
        if (finishedRef.current) return;
        finishedRef.current = true;
        if (reducedMotion) {
            onFinish();
            return;
        }
        Animated.timing(containerOpacity, {
            toValue: 0,
            duration: 360,
            useNativeDriver: true,
        }).start(() => onFinish());
    };

    useEffect(() => {
        if (!reducedMotion) {
            Animated.parallel([
                Animated.timing(contentOpacity, {
                    toValue: 1,
                    duration: 420,
                    useNativeDriver: true,
                }),
                Animated.timing(contentTranslate, {
                    toValue: 0,
                    duration: 420,
                    useNativeDriver: true,
                }),
            ]).start();
        }

        const timer = setTimeout(() => {
            dismiss();
        }, 1450);

        return () => clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [reducedMotion]);

    return (
        <TouchableWithoutFeedback onPress={dismiss} accessibilityLabel="Welcome to Sufficient Grace">
            <Animated.View
                style={[
                    styles.overlay,
                    {
                        backgroundColor: colors.background,
                        opacity: containerOpacity,
                    },
                ]}
            >
                <LinearGradient
                    colors={
                        darkMode
                            ? ['rgba(255,255,255,0.06)', 'rgba(6,6,8,0)']
                            : ['rgba(255,255,255,0.9)', 'rgba(242,244,248,0)']
                    }
                    start={{ x: 0.5, y: 0 }}
                    end={{ x: 0.5, y: 0.65 }}
                    style={StyleSheet.absoluteFill}
                />

                <Animated.View
                    style={[
                        styles.centerContent,
                        {
                            opacity: contentOpacity,
                            transform: [{ translateY: contentTranslate }],
                        },
                    ]}
                >
                    <View
                        style={[
                            styles.emblem,
                            {
                                backgroundColor: colors.surface,
                                borderColor: colors.border,
                            },
                        ]}
                    >
                        <Ionicons name="sunny-outline" size={28} color={colors.primary} />
                    </View>

                    <Text style={[styles.eyebrow, { color: colors.textTertiary }]}>
                        WELCOME TO
                    </Text>

                    <Text style={[styles.title, { color: colors.text }]}>
                        Sufficient Grace
                    </Text>

                    <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
                        Daily Devotional
                    </Text>
                </Animated.View>
            </Animated.View>
        </TouchableWithoutFeedback>
    );
}

const styles = StyleSheet.create({
    overlay: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 100,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 32,
    },
    centerContent: {
        alignItems: 'center',
    },
    emblem: {
        width: 64,
        height: 64,
        borderRadius: 32,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 20,
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 8 },
        shadowOpacity: 0.08,
        shadowRadius: 16,
        elevation: 4,
    },
    eyebrow: {
        fontFamily: Typography.fontFamily.semiBold,
        fontSize: Typography.sizes.micro,
        letterSpacing: 2.2,
        marginBottom: 8,
    },
    title: {
        fontFamily: Typography.fontFamily.serifBold,
        fontSize: 34,
        lineHeight: 42,
        textAlign: 'center',
        letterSpacing: -0.4,
    },
    subtitle: {
        fontFamily: Typography.fontFamily.serifItalic,
        fontSize: Typography.sizes.body,
        marginTop: 8,
    },
});
