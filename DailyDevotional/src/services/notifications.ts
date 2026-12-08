import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { doc, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import { useSettingsStore } from '../store/settingsStore';
import { useAuthStore } from '../store/authStore';
import { CommunityComment, Devotional, NotificationPreferences } from '../types';
import { getLocalTimezone, toLocalDateKey } from '../lib/date';

export type NotificationCategory =
    | 'dailyDevotional'
    | 'streakReminder'
    | 'newDevotional'
    | 'replies'
    | 'community';

export const NOTIFICATION_CHANNELS: Record<
    NotificationCategory,
    { id: string; name: string; description: string }
> = {
    dailyDevotional: {
        id: 'daily-devotional',
        name: 'Daily Devotional Reminder',
        description: 'Morning invitation to read today’s Scripture and devotional',
    },
    streakReminder: {
        id: 'streak-reminder',
        name: 'Evening Consistency Reminder',
        description: 'Gentle evening reminder when today’s devotional has not been completed yet',
    },
    newDevotional: {
        id: 'new-devotional',
        name: 'New Devotional Published',
        description: 'Alerts when a new devotional series or special entry is published',
    },
    replies: {
        id: 'reflection-activity',
        name: 'Reflection & Comment Replies',
        description: 'Notifications when someone replies to or encourages your reflection',
    },
    community: {
        id: 'community-activity',
        name: 'Church Community Activity',
        description: 'Updates on church-wide devotional reflections and prayer moments',
    },
};

const DAILY_REMINDER_ID = 'daily-devotional-reminder';
const STREAK_REMINDER_ID = 'evening-streak-reminder';
const SEEN_DEVOTIONALS_KEY = '@notif_seen_devotionals_v1';
const SEEN_REPLIES_KEY = '@notif_seen_replies_v1';
const SEEN_COMMUNITY_KEY = '@notif_seen_community_v1';

let channelsReadyPromise: Promise<void> | null = null;

/**
 * Returns true when running inside Expo Go (where Android SDK 53+ blocks remote FCM tokens,
 * while local notifications and channels remain supported).
 */
export function isRunningInExpoGo(): boolean {
    return (
        Constants.executionEnvironment === 'storeClient' ||
        Constants.appOwnership === 'expo'
    );
}

// Configure foreground presentation so banners & sounds appear even while app is open
if (Platform.OS !== 'web') {
    Notifications.setNotificationHandler({
        handleNotification: async () => ({
            shouldShowAlert: true,
            shouldPlaySound: true,
            shouldSetBadge: false,
            shouldShowBanner: true,
            shouldShowList: true,
        }),
    });
}

/**
 * Ensures all 5 Android notification channels exist before any notification is scheduled.
 * Safe to call repeatedly; Android 8+ silently drops notifications targeting missing channels.
 */
export async function ensureAndroidNotificationChannels(): Promise<void> {
    if (Platform.OS !== 'android') return;
    if (!channelsReadyPromise) {
        channelsReadyPromise = (async () => {
            for (const ch of Object.values(NOTIFICATION_CHANNELS)) {
                await Notifications.setNotificationChannelAsync(ch.id, {
                    name: ch.name,
                    description: ch.description,
                    importance: Notifications.AndroidImportance.MAX,
                    enableVibrate: true,
                    vibrationPattern: [0, 200, 150, 200],
                    lightColor: '#9E5A3C',
                    sound: 'default',
                    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
                });
            }
        })().catch((err) => {
            channelsReadyPromise = null;
            console.warn('Could not create Android notification channels:', err);
        });
    }
    await channelsReadyPromise;
}

/**
 * Initializes notification channels early on app launch without triggering Expo Go
 * remote-push errors.
 */
export async function initializeNotifications(): Promise<void> {
    if (Platform.OS === 'web') return;
    await ensureAndroidNotificationChannels();
}

/**
 * Queries current OS permission status, active scheduled notifications, and exact-alarm status.
 */
export async function getNotificationDeviceStatus(): Promise<{
    permissionGranted: boolean;
    canAskAgain: boolean;
    scheduledCount: number;
    expoGo: boolean;
    exactAlarmAllowed: boolean | null;
}> {
    if (Platform.OS === 'web') {
        return {
            permissionGranted: false,
            canAskAgain: false,
            scheduledCount: 0,
            expoGo: false,
            exactAlarmAllowed: null,
        };
    }
    try {
        await ensureAndroidNotificationChannels();
        const [perm, scheduled] = await Promise.all([
            Notifications.getPermissionsAsync(),
            Notifications.getAllScheduledNotificationsAsync(),
        ]);

        let exactAlarmAllowed: boolean | null = null;
        if (Platform.OS === 'android' && typeof Notifications.getExactAlarmPermissionsAsync === 'function') {
            try {
                const exactPerm = await Notifications.getExactAlarmPermissionsAsync();
                exactAlarmAllowed = exactPerm.status === 'granted';
            } catch {
                exactAlarmAllowed = null;
            }
        }

        return {
            permissionGranted: perm.status === 'granted',
            canAskAgain: Boolean(perm.canAskAgain),
            scheduledCount: scheduled.length,
            expoGo: isRunningInExpoGo(),
            exactAlarmAllowed,
        };
    } catch {
        return {
            permissionGranted: false,
            canAskAgain: true,
            scheduledCount: 0,
            expoGo: isRunningInExpoGo(),
            exactAlarmAllowed: null,
        };
    }
}

/**
 * Requests notification permissions and sets up all 5 Android notification channels.
 * Never swallows errors silently — returns `{ granted, error }`.
 */
export async function requestNotificationPermissions(): Promise<{
    granted: boolean;
    error?: string;
}> {
    if (Platform.OS === 'web') {
        return {
            granted: false,
            error: 'Push notifications are only supported on iOS and Android devices.',
        };
    }

    try {
        // Android 8+ requires channels before or alongside permission requests
        await ensureAndroidNotificationChannels();

        const { status: existingStatus } = await Notifications.getPermissionsAsync();
        let finalStatus = existingStatus;

        if (existingStatus !== 'granted') {
            const { status } = await Notifications.requestPermissionsAsync({
                ios: {
                    allowAlert: true,
                    allowBadge: true,
                    allowSound: true,
                },
            });
            finalStatus = status;
        }

        if (finalStatus !== 'granted') {
            const appLabel = isRunningInExpoGo() ? 'Expo Go' : 'DailyDevotional';
            return {
                granted: false,
                error: `Notification permission is disabled. Open your phone’s Settings > Apps > ${appLabel} > Notifications and turn on Allow Notifications.`,
            };
        }

        return { granted: true };
    } catch (err) {
        const message =
            err instanceof Error ? err.message : 'Unable to configure notification permissions.';
        console.error('Notification permission error:', err);
        return { granted: false, error: message };
    }
}

/**
 * Cancels all scheduled local notifications.
 */
export async function cancelAllScheduledNotifications(): Promise<void> {
    if (Platform.OS === 'web') return;
    await Notifications.cancelAllScheduledNotificationsAsync();
}

/**
 * Syncs the user's notification category preferences with scheduled local notifications
 * (in the user's local timezone) and persists preferences to Firestore if signed in.
 */
export async function syncNotificationSchedules(options?: {
    devotionalTitle?: string;
    scriptureReference?: string;
    devotionalId?: string;
    promptPermissionIfNeeded?: boolean;
}): Promise<{ ok: boolean; scheduledCount?: number; error?: string }> {
    const { notificationPrefs } = useSettingsStore.getState();
    const { user, isAuthenticated, isGuest } = useAuthStore.getState();

    // Persist preferences to user profile in Firestore if signed in
    if (isAuthenticated && !isGuest && user) {
        try {
            await setDoc(
                doc(db, 'users', user.uid),
                {
                    notificationPrefs,
                    timezone: getLocalTimezone(),
                    updatedAt: new Date().toISOString(),
                },
                { merge: true }
            );
        } catch (err) {
            console.warn('Could not sync notification prefs to Firestore:', err);
        }
    }

    if (Platform.OS === 'web') {
        return { ok: true, scheduledCount: 0 };
    }

    const anyEnabled =
        notificationPrefs.dailyDevotional ||
        notificationPrefs.streakReminder ||
        notificationPrefs.newDevotional ||
        notificationPrefs.replies ||
        notificationPrefs.community;

    try {
        await ensureAndroidNotificationChannels();

        if (!anyEnabled) {
            await cancelAllScheduledNotifications();
            return { ok: true, scheduledCount: 0 };
        }

        const existingPerm = await Notifications.getPermissionsAsync();
        if (existingPerm.status !== 'granted') {
            if (!options?.promptPermissionIfNeeded) {
                return {
                    ok: false,
                    scheduledCount: 0,
                    error: 'Tap "Enable & Test Notifications" below to grant permission on this phone.',
                };
            }
            const req = await requestNotificationPermissions();
            if (!req.granted) {
                return { ok: false, scheduledCount: 0, error: req.error };
            }
        }

        // Replace only our recurring daily/streak reminders (preserve one-off test/alert notifications)
        await Promise.all([
            Notifications.cancelScheduledNotificationAsync(DAILY_REMINDER_ID).catch(() => {}),
            Notifications.cancelScheduledNotificationAsync(STREAK_REMINDER_ID).catch(() => {}),
        ]);

        const [hourStr, minuteStr] = (notificationPrefs.reminderTime || '07:00').split(':');
        const hour = Math.min(23, Math.max(0, parseInt(hourStr || '7', 10) || 7));
        const minute = Math.min(59, Math.max(0, parseInt(minuteStr || '0', 10) || 0));

        let count = 0;

        // 1. Daily devotional morning reminder (local clock hour/minute)
        if (notificationPrefs.dailyDevotional) {
            const title = options?.devotionalTitle
                ? `Today's Devotional: ${options.devotionalTitle}`
                : 'Your Daily Devotional is Ready';
            const body = options?.scriptureReference
                ? `Begin a quiet moment in ${options.scriptureReference}.`
                : 'Take a few quiet minutes with Scripture and prayer today.';

            await Notifications.scheduleNotificationAsync({
                identifier: DAILY_REMINDER_ID,
                content: {
                    title,
                    body,
                    sound: 'default',
                    data: {
                        category: 'dailyDevotional',
                        devotionalId: options?.devotionalId,
                        timezone: getLocalTimezone(),
                    },
                },
                trigger: {
                    type: Notifications.SchedulableTriggerInputTypes.DAILY,
                    hour,
                    minute,
                    channelId:
                        Platform.OS === 'android'
                            ? NOTIFICATION_CHANNELS.dailyDevotional.id
                            : undefined,
                },
            });
            count += 1;
        }

        // 2. Evening streak / consistency reminder (20:00 local time) if not yet completed today
        if (notificationPrefs.streakReminder) {
            const todayKey = toLocalDateKey();
            const completedToday = Boolean(useAuthStore.getState().completions[todayKey]);

            if (!completedToday) {
                await Notifications.scheduleNotificationAsync({
                    identifier: STREAK_REMINDER_ID,
                    content: {
                        title: 'A Quiet Moment Before Rest',
                        body: 'Spend a few minutes reading and reflecting on today’s devotional.',
                        sound: 'default',
                        data: {
                            category: 'streakReminder',
                            devotionalId: options?.devotionalId,
                            timezone: getLocalTimezone(),
                        },
                    },
                    trigger: {
                        type: Notifications.SchedulableTriggerInputTypes.DAILY,
                        hour: 20,
                        minute: 0,
                        channelId:
                            Platform.OS === 'android'
                                ? NOTIFICATION_CHANNELS.streakReminder.id
                                : undefined,
                    },
                });
                count += 1;
            }
        }

        return { ok: true, scheduledCount: count };
    } catch (err) {
        const message =
            err instanceof Error ? err.message : 'Failed to schedule notifications.';
        console.error('Error scheduling notifications:', err);
        return { ok: false, scheduledCount: 0, error: message };
    }
}

/**
 * Checks for newly published devotionals since the last sync and fires a local
 * notification on the `new-devotional` Android channel when enabled.
 */
export async function checkAndNotifyNewDevotionals(devotionals: Devotional[]): Promise<void> {
    if (Platform.OS === 'web' || devotionals.length === 0) return;
    const { notificationPrefs } = useSettingsStore.getState();

    try {
        const currentIds = devotionals.map((d) => d.id);
        const raw = await AsyncStorage.getItem(SEEN_DEVOTIONALS_KEY);
        if (!raw) {
            await AsyncStorage.setItem(SEEN_DEVOTIONALS_KEY, JSON.stringify(currentIds));
            return;
        }

        const seen = new Set<string>(JSON.parse(raw) as string[]);
        const newlyPublished = devotionals.filter((d) => !seen.has(d.id));
        if (newlyPublished.length === 0) return;

        await AsyncStorage.setItem(SEEN_DEVOTIONALS_KEY, JSON.stringify(currentIds));

        if (!notificationPrefs.newDevotional) return;
        const perm = await Notifications.getPermissionsAsync();
        if (perm.status !== 'granted') return;

        await ensureAndroidNotificationChannels();
        const latest = newlyPublished[newlyPublished.length - 1];
        await Notifications.scheduleNotificationAsync({
            content: {
                title: 'New Devotional Published',
                body: `${latest.title} (${latest.scriptureReference}) is ready to read.`,
                sound: 'default',
                data: {
                    category: 'newDevotional',
                    devotionalId: latest.id,
                },
            },
            trigger:
                Platform.OS === 'android'
                    ? {
                          type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
                          seconds: 1,
                          repeats: false,
                          channelId: NOTIFICATION_CHANNELS.newDevotional.id,
                      }
                    : null,
        });
    } catch (err) {
        console.warn('New devotional notification check skipped:', err);
    }
}

/**
 * Checks for new replies to the user's reflections and church community activity
 * on the current devotional and triggers local alerts when enabled.
 */
export async function checkAndNotifyCommunityActivity(
    devotional: Devotional | null,
    comments: CommunityComment[]
): Promise<void> {
    if (Platform.OS === 'web' || !devotional || comments.length === 0) return;

    const { notificationPrefs } = useSettingsStore.getState();
    const { user, isGuest } = useAuthStore.getState();

    try {
        const perm = await Notifications.getPermissionsAsync();
        const canNotify = perm.status === 'granted';

        // 1. Reflection & Comment Replies to this user's own posts
        if (!isGuest && user) {
            const myCommentIds = new Set(
                comments.filter((c) => c.authorId === user.uid).map((c) => c.id)
            );
            const repliesToMe = comments.filter(
                (c) => c.parentId && myCommentIds.has(c.parentId) && c.authorId !== user.uid
            );

            if (repliesToMe.length > 0) {
                const rawReplies = await AsyncStorage.getItem(SEEN_REPLIES_KEY);
                const seenReplies = new Set<string>(
                    rawReplies ? (JSON.parse(rawReplies) as string[]) : []
                );
                const unseenReplies = repliesToMe.filter((r) => !seenReplies.has(r.id));

                if (unseenReplies.length > 0) {
                    repliesToMe.forEach((r) => seenReplies.add(r.id));
                    await AsyncStorage.setItem(
                        SEEN_REPLIES_KEY,
                        JSON.stringify(Array.from(seenReplies).slice(-200))
                    );

                    // Only notify if we already had a baseline or user already has replies enabled
                    if (rawReplies && notificationPrefs.replies && canNotify) {
                        await ensureAndroidNotificationChannels();
                        const latestReply = unseenReplies[unseenReplies.length - 1];
                        await Notifications.scheduleNotificationAsync({
                            content: {
                                title: `${latestReply.authorName} replied to your reflection`,
                                body: latestReply.content.slice(0, 120),
                                sound: 'default',
                                data: {
                                    category: 'replies',
                                    devotionalId: devotional.id,
                                },
                            },
                            trigger:
                                Platform.OS === 'android'
                                    ? {
                                          type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
                                          seconds: 1,
                                          repeats: false,
                                          channelId: NOTIFICATION_CHANNELS.replies.id,
                                      }
                                    : null,
                        });
                    }
                }
            }
        }

        // 2. Church Community Activity (top-level reflections from other members)
        const otherReflections = comments.filter(
            (c) => !c.parentId && (!user || c.authorId !== user.uid)
        );
        if (otherReflections.length > 0) {
            const rawComm = await AsyncStorage.getItem(SEEN_COMMUNITY_KEY);
            const seenComm = new Set<string>(
                rawComm ? (JSON.parse(rawComm) as string[]) : []
            );
            const unseenComm = otherReflections.filter((c) => !seenComm.has(c.id));

            if (unseenComm.length > 0) {
                otherReflections.forEach((c) => seenComm.add(c.id));
                await AsyncStorage.setItem(
                    SEEN_COMMUNITY_KEY,
                    JSON.stringify(Array.from(seenComm).slice(-200))
                );

                if (rawComm && notificationPrefs.community && canNotify) {
                    await ensureAndroidNotificationChannels();
                    const newest = unseenComm[unseenComm.length - 1];
                    await Notifications.scheduleNotificationAsync({
                        content: {
                            title: 'New Church Reflection',
                            body: `${newest.authorName} shared on "${devotional.title}"`,
                            sound: 'default',
                            data: {
                                category: 'community',
                                devotionalId: devotional.id,
                            },
                        },
                        trigger:
                            Platform.OS === 'android'
                                ? {
                                      type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
                                      seconds: 1,
                                      repeats: false,
                                      channelId: NOTIFICATION_CHANNELS.community.id,
                                  }
                                : null,
                    });
                }
            }
        }
    } catch (err) {
        console.warn('Community notification check skipped:', err);
    }
}

/**
 * Fires a real local test notification 2 seconds from now so the user can verify
 * banner, sound, Android channel, and permission on their physical phone immediately.
 */
export async function sendTestNotification(): Promise<{ ok: boolean; error?: string }> {
    if (Platform.OS === 'web') {
        return { ok: false, error: 'Test notifications require an iOS or Android device.' };
    }

    const perm = await requestNotificationPermissions();
    if (!perm.granted) {
        return { ok: false, error: perm.error };
    }

    try {
        await ensureAndroidNotificationChannels();
        await Notifications.scheduleNotificationAsync({
            content: {
                title: '📖 Daily Devotional Reminder',
                body: 'Notifications are active! Your daily reminder is scheduled in your local timezone.',
                sound: 'default',
                data: { category: 'test' },
            },
            trigger: {
                type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
                seconds: 2,
                repeats: false,
                channelId:
                    Platform.OS === 'android'
                        ? NOTIFICATION_CHANNELS.dailyDevotional.id
                        : undefined,
            },
        });
        // Also ensure regular daily schedules are synced now that permission is granted
        await syncNotificationSchedules({ promptPermissionIfNeeded: false });
        return { ok: true };
    } catch (err) {
        const message =
            err instanceof Error ? err.message : 'Could not trigger test notification.';
        return { ok: false, error: message };
    }
}

/**
 * Updates a single notification preference category and immediately reschedules.
 */
export async function updateNotificationCategoryPreference(
    category: keyof Omit<NotificationPreferences, 'reminderTime'>,
    enabled: boolean
): Promise<{ ok: boolean; error?: string }> {
    useSettingsStore.getState().setNotificationCategory(category, enabled);
    return syncNotificationSchedules({ promptPermissionIfNeeded: enabled });
}

/**
 * Updates the daily reminder time ("HH:MM") in local time and reschedules.
 */
export async function updateNotificationReminderTime(
    reminderTime: string
): Promise<{ ok: boolean; error?: string }> {
    useSettingsStore.getState().setNotificationTime(reminderTime);
    return syncNotificationSchedules({ promptPermissionIfNeeded: true });
}

/**
 * Backwards-compatible wrapper for scheduling today's devotional reminder without throwing.
 */
export async function scheduleDevotionalReminder(
    devotionalTitle: string,
    scripture: string
): Promise<void> {
    await syncNotificationSchedules({
        devotionalTitle,
        scriptureReference: scripture,
        promptPermissionIfNeeded: true,
    });
}
