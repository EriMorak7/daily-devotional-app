import React, { useEffect, useRef, useState } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    StyleSheet,
    Animated,
    Keyboard,
    Platform,
    LayoutChangeEvent,
} from 'react-native';
import { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { Colors, Typography } from '../constants/theme';
import { useSettingsStore } from '../store/settingsStore';
import { useAuthStore } from '../store/authStore';
import { toLocalDateKey } from '../lib/date';

export const FLOATING_TAB_BAR_HEIGHT = 68;

export function getFloatingTabBarBottomPadding(bottomInset: number): number {
    return FLOATING_TAB_BAR_HEIGHT + Math.max(bottomInset, 10) + 24;
}

const TAB_ICONS: Record<
    string,
    { active: keyof typeof Ionicons.glyphMap; inactive: keyof typeof Ionicons.glyphMap; label: string }
> = {
    Today: {
        active: 'sunny',
        inactive: 'sunny-outline',
        label: 'Today',
    },
    Archive: {
        active: 'albums',
        inactive: 'albums-outline',
        label: 'Archive',
    },
    Journal: {
        active: 'book',
        inactive: 'book-outline',
        label: 'Journal',
    },
    Profile: {
        active: 'person-circle',
        inactive: 'person-circle-outline',
        label: 'Profile',
    },
};

interface TabItemProps {
    routeName: string;
    isFocused: boolean;
    badgeCount?: number;
    accessibilityLabel?: string;
    darkMode: boolean;
    reducedMotion: boolean;
    onPress: () => void;
    onLongPress: () => void;
}

function WhatsAppTabItem({
    routeName,
    isFocused,
    badgeCount,
    accessibilityLabel,
    darkMode,
    reducedMotion,
    onPress,
    onLongPress,
}: TabItemProps) {
    const colors = darkMode ? Colors.dark : Colors.light;
    const scaleAnim = useRef(new Animated.Value(1)).current;

    const iconSpec = TAB_ICONS[routeName] || {
        active: 'ellipse',
        inactive: 'ellipse-outline',
        label: routeName,
    };

    const handlePress = () => {
        if (!reducedMotion) {
            scaleAnim.setValue(0.88);
            Animated.spring(scaleAnim, {
                toValue: 1,
                friction: 6,
                tension: 190,
                useNativeDriver: true,
            }).start();
        }
        onPress();
    };

    return (
        <TouchableOpacity
            accessibilityRole="button"
            accessibilityState={isFocused ? { selected: true } : {}}
            accessibilityLabel={accessibilityLabel}
            onPress={handlePress}
            onLongPress={onLongPress}
            activeOpacity={0.75}
            style={styles.tabItem}
        >
            <Animated.View
                style={[styles.iconWrap, { transform: [{ scale: scaleAnim }] }]}
            >
                <Ionicons
                    name={isFocused ? iconSpec.active : iconSpec.inactive}
                    size={22}
                    color={isFocused ? colors.primary : colors.textSecondary}
                />
                {badgeCount && badgeCount > 0 ? (
                    <View
                        style={[
                            styles.badge,
                            {
                                backgroundColor: colors.primary,
                                borderColor: darkMode ? '#1D1E26' : '#FFFFFF',
                            },
                        ]}
                    >
                        <Text style={[styles.badgeText, { color: colors.onPrimary }]}>
                            {badgeCount > 9 ? '9+' : badgeCount}
                        </Text>
                    </View>
                ) : null}
            </Animated.View>

            <Text
                style={[
                    styles.label,
                    {
                        color: isFocused ? colors.primary : colors.textSecondary,
                        fontFamily: isFocused
                            ? Typography.fontFamily.semiBold
                            : Typography.fontFamily.medium,
                    },
                ]}
                numberOfLines={1}
            >
                {iconSpec.label}
            </Text>
        </TouchableOpacity>
    );
}

/**
 * Floating iPhone Liquid Glass pill navigation bar (WhatsApp iOS style):
 * - Floating translucent glass pill capsule hovering above the bottom safe-area
 * - Specular top glass sheen rim and soft ambient elevation
 * - Smooth sliding glass selection capsule behind the active tab
 * - Filled vs outlined icons with unread badge pill on Today
 */
export default function WhatsAppTabBar({
    state,
    descriptors,
    navigation,
}: BottomTabBarProps) {
    const insets = useSafeAreaInsets();
    const darkMode = useSettingsStore((s) => s.darkMode);
    const reducedMotion = useSettingsStore((s) => s.reducedMotion);
    const completions = useAuthStore((s) => s.completions);

    const [keyboardVisible, setKeyboardVisible] = useState(false);
    const [trackWidth, setTrackWidth] = useState(0);
    const slideAnim = useRef(new Animated.Value(0)).current;

    const routeCount = Math.max(1, state.routes.length);
    const tabWidth = trackWidth > 0 ? trackWidth / routeCount : 0;

    useEffect(() => {
        if (Platform.OS !== 'android') return;
        const showSub = Keyboard.addListener('keyboardDidShow', () => setKeyboardVisible(true));
        const hideSub = Keyboard.addListener('keyboardDidHide', () => setKeyboardVisible(false));
        return () => {
            showSub.remove();
            hideSub.remove();
        };
    }, []);

    useEffect(() => {
        if (tabWidth <= 0) return;
        const targetX = state.index * tabWidth;
        if (reducedMotion) {
            slideAnim.setValue(targetX);
            return;
        }
        Animated.spring(slideAnim, {
            toValue: targetX,
            damping: 20,
            stiffness: 230,
            mass: 0.85,
            useNativeDriver: true,
        }).start();
    }, [state.index, tabWidth, reducedMotion, slideAnim]);

    if (keyboardVisible) {
        return null;
    }

    const handleTrackLayout = (e: LayoutChangeEvent) => {
        const w = e.nativeEvent.layout.width;
        if (w > 0 && Math.abs(w - trackWidth) > 1) {
            setTrackWidth(w);
            slideAnim.setValue(state.index * (w / routeCount));
        }
    };

    const todayKey = toLocalDateKey();
    const todayIncomplete = !completions[todayKey];

    const glassColors = darkMode
        ? (['rgba(36, 38, 46, 0.86)', 'rgba(16, 17, 22, 0.82)'] as const)
        : (['rgba(255, 255, 255, 0.86)', 'rgba(241, 244, 249, 0.78)'] as const);

    const sheenColors = darkMode
        ? (['rgba(255, 255, 255, 0.18)', 'rgba(255, 255, 255, 0)'] as const)
        : (['rgba(255, 255, 255, 0.85)', 'rgba(255, 255, 255, 0)'] as const);

    const activePillColors = darkMode
        ? (['rgba(255, 255, 255, 0.20)', 'rgba(255, 255, 255, 0.08)'] as const)
        : (['rgba(255, 255, 255, 0.98)', 'rgba(232, 236, 244, 0.86)'] as const);

    return (
        <View
            pointerEvents="box-none"
            style={[
                styles.floatingWrapper,
                {
                    paddingBottom: Math.max(insets.bottom, 10),
                },
            ]}
        >
            <View
                style={[
                    styles.pillShadow,
                    {
                        shadowOpacity: darkMode ? 0.55 : 0.14,
                    },
                ]}
            >
                <LinearGradient
                    colors={[...glassColors]}
                    start={{ x: 0.1, y: 0 }}
                    end={{ x: 0.9, y: 1 }}
                    style={[
                        styles.glassPill,
                        {
                            borderColor: darkMode
                                ? 'rgba(255, 255, 255, 0.22)'
                                : 'rgba(255, 255, 255, 0.94)',
                        },
                    ]}
                >
                    {/* Top specular liquid glass highlight */}
                    <LinearGradient
                        colors={[...sheenColors]}
                        start={{ x: 0.5, y: 0 }}
                        end={{ x: 0.5, y: 1 }}
                        pointerEvents="none"
                        style={styles.topSheen}
                    />

                    <View style={styles.track} onLayout={handleTrackLayout}>
                        {/* Sliding active glass capsule */}
                        {tabWidth > 0 && (
                            <Animated.View
                                pointerEvents="none"
                                style={[
                                    styles.activeCapsuleWrap,
                                    {
                                        width: tabWidth,
                                        transform: [{ translateX: slideAnim }],
                                    },
                                ]}
                            >
                                <LinearGradient
                                    colors={[...activePillColors]}
                                    start={{ x: 0.2, y: 0 }}
                                    end={{ x: 0.8, y: 1 }}
                                    style={[
                                        styles.activeCapsule,
                                        {
                                            borderColor: darkMode
                                                ? 'rgba(255, 255, 255, 0.28)'
                                                : 'rgba(15, 15, 16, 0.07)',
                                        },
                                    ]}
                                />
                            </Animated.View>
                        )}

                        {state.routes.map((route, index) => {
                            const { options } = descriptors[route.key];
                            const isFocused = state.index === index;

                            const onPress = () => {
                                const event = navigation.emit({
                                    type: 'tabPress',
                                    target: route.key,
                                    canPreventDefault: true,
                                });

                                if (!isFocused && !event.defaultPrevented) {
                                    navigation.navigate(route.name, route.params);
                                }
                            };

                            const onLongPress = () => {
                                navigation.emit({
                                    type: 'tabLongPress',
                                    target: route.key,
                                });
                            };

                            const badgeCount =
                                route.name === 'Today' && todayIncomplete ? 1 : undefined;

                            return (
                                <WhatsAppTabItem
                                    key={route.key}
                                    routeName={route.name}
                                    isFocused={isFocused}
                                    badgeCount={badgeCount}
                                    accessibilityLabel={options.tabBarAccessibilityLabel}
                                    darkMode={darkMode}
                                    reducedMotion={reducedMotion}
                                    onPress={onPress}
                                    onLongPress={onLongPress}
                                />
                            );
                        })}
                    </View>
                </LinearGradient>
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    floatingWrapper: {
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        paddingHorizontal: 16,
    },
    pillShadow: {
        borderRadius: 34,
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 10 },
        shadowRadius: 22,
        elevation: 14,
    },
    glassPill: {
        borderRadius: 34,
        borderWidth: 1.2,
        padding: 5,
        overflow: 'hidden',
    },
    topSheen: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        height: 22,
    },
    track: {
        flexDirection: 'row',
        alignItems: 'center',
        height: 54,
        position: 'relative',
    },
    activeCapsuleWrap: {
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: 0,
        padding: 1,
    },
    activeCapsule: {
        flex: 1,
        borderRadius: 28,
        borderWidth: 1,
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.08,
        shadowRadius: 6,
        elevation: 2,
    },
    tabItem: {
        flex: 1,
        height: 54,
        alignItems: 'center',
        justifyContent: 'center',
    },
    iconWrap: {
        width: 36,
        height: 26,
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
    },
    badge: {
        position: 'absolute',
        top: -1,
        right: 0,
        minWidth: 16,
        height: 16,
        borderRadius: 8,
        borderWidth: 1.5,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 3,
    },
    badgeText: {
        fontFamily: Typography.fontFamily.bold,
        fontSize: 9.5,
        lineHeight: 11,
    },
    label: {
        fontSize: 10.5,
        letterSpacing: -0.1,
        marginTop: 1,
    },
});
