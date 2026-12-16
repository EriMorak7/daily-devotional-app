import React, { useEffect, useCallback } from 'react';
import { View, ActivityIndicator, StyleSheet, Platform } from 'react-native';
import {
    NavigationContainer,
    DefaultTheme,
    DarkTheme,
    createNavigationContainerRef,
} from '@react-navigation/native';
import * as Notifications from 'expo-notifications';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useSettingsStore } from '../store/settingsStore';
import { useAuthStore } from '../store/authStore';
import { useDevotionalStore } from '../store/devotionalStore';
import { Colors } from '../constants/theme';
import { Devotional } from '../types';
import WhatsAppTabBar from '../components/WhatsAppTabBar';

// Screens
import HomeScreen from '../screens/HomeScreen';
import ArchiveScreen from '../screens/ArchiveScreen';
import NotesScreen from '../screens/NotesScreen';
import ProfileScreen from '../screens/ProfileScreen';
import DevotionalScreen from '../screens/DevotionalScreen';
import ReadingHistoryScreen from '../screens/ReadingHistoryScreen';
import AuthScreen from '../screens/AuthScreen';

export type MainTabParamList = {
    Today: undefined;
    Archive: undefined;
    Journal: undefined;
    Profile: undefined;
};

export type RootStackParamList = {
    Auth: undefined;
    MainTabs: undefined;
    Devotional: {
        devotional?: Devotional;
        focusReflection?: boolean;
        focusCommunity?: boolean;
    };
    ReadingHistory: undefined;
};

const Tab = createBottomTabNavigator<MainTabParamList>();
const Stack = createNativeStackNavigator<RootStackParamList>();
export const navigationRef = createNavigationContainerRef<RootStackParamList>();

function MainTabs() {
    return (
        <Tab.Navigator
            tabBar={(props) => <WhatsAppTabBar {...props} />}
            screenOptions={{
                headerShown: false,
                tabBarHideOnKeyboard: true,
            }}
        >
            <Tab.Screen
                name="Today"
                component={HomeScreen}
                options={{ tabBarAccessibilityLabel: 'Today devotional tab' }}
            />
            <Tab.Screen
                name="Archive"
                component={ArchiveScreen}
                options={{ tabBarAccessibilityLabel: 'Devotional archive tab' }}
            />
            <Tab.Screen
                name="Journal"
                component={NotesScreen}
                options={{ tabBarAccessibilityLabel: 'Personal journal tab' }}
            />
            <Tab.Screen
                name="Profile"
                component={ProfileScreen}
                options={{ tabBarAccessibilityLabel: 'Profile and preferences tab' }}
            />
        </Tab.Navigator>
    );
}

export default function AppNavigator() {
    const darkMode = useSettingsStore((s) => s.darkMode);
    const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
    const isInitializing = useAuthStore((s) => s.isInitializing);
    const colors = darkMode ? Colors.dark : Colors.light;

    const handleNotificationResponse = useCallback(
        (response: Notifications.NotificationResponse | null) => {
            if (!response || !isAuthenticated || !navigationRef.isReady()) return;
            const data = response.notification.request.content.data as
                | { category?: string; devotionalId?: string }
                | undefined;

            const store = useDevotionalStore.getState();
            const target =
                (data?.devotionalId ? store.getDevotionalById(data.devotionalId) : undefined) ||
                store.todayDevotional;

            if (target) {
                store.setCurrentDevotional(target);
                navigationRef.navigate('Devotional', {
                    devotional: target,
                    focusCommunity: data?.category === 'replies' || data?.category === 'community',
                });
            }
        },
        [isAuthenticated]
    );

    useEffect(() => {
        if (Platform.OS === 'web' || !isAuthenticated) return;

        void Notifications.getLastNotificationResponseAsync()
            .then((last) => {
                if (last) handleNotificationResponse(last);
            })
            .catch(() => {});

        const sub = Notifications.addNotificationResponseReceivedListener((response) => {
            handleNotificationResponse(response);
        });

        return () => sub.remove();
    }, [isAuthenticated, handleNotificationResponse]);

    if (isInitializing) {
        return (
            <View style={[styles.splashWait, { backgroundColor: colors.background }]}>
                <ActivityIndicator size="large" color={colors.primary} />
            </View>
        );
    }

    const lightTheme = {
        ...DefaultTheme,
        colors: {
            ...DefaultTheme.colors,
            background: Colors.light.background,
            card: Colors.light.surface,
            text: Colors.light.text,
            border: Colors.light.border,
            primary: Colors.light.primary,
        },
    };

    const darkThemeCustom = {
        ...DarkTheme,
        colors: {
            ...DarkTheme.colors,
            background: Colors.dark.background,
            card: Colors.dark.surface,
            text: Colors.dark.text,
            border: Colors.dark.border,
            primary: Colors.dark.primary,
        },
    };

    return (
        <NavigationContainer ref={navigationRef} theme={darkMode ? darkThemeCustom : lightTheme}>
            <Stack.Navigator screenOptions={{ headerShown: false }}>
                {!isAuthenticated ? (
                    <Stack.Screen
                        name="Auth"
                        component={AuthScreen}
                        options={{ animation: 'fade' }}
                    />
                ) : (
                    <>
                        <Stack.Screen name="MainTabs" component={MainTabs} />
                        <Stack.Screen
                            name="Devotional"
                            component={DevotionalScreen}
                            options={{
                                animation: 'ios_from_right',
                                gestureEnabled: true,
                                fullScreenGestureEnabled: true,
                            }}
                        />
                        <Stack.Screen
                            name="ReadingHistory"
                            component={ReadingHistoryScreen}
                            options={{
                                animation: 'ios_from_right',
                                gestureEnabled: true,
                                fullScreenGestureEnabled: true,
                            }}
                        />
                    </>
                )}
            </Stack.Navigator>
        </NavigationContainer>
    );
}

const styles = StyleSheet.create({
    splashWait: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
    },
});
