import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { inboxKey, useUnreadCount } from '../services/inbox';
import { font, useColors } from '../theme';

/** Header bell with the unread count; opens the inbox. */
export function NotificationBell() {
  const navigation = useNavigation();
  const c = useColors();
  const unread = useUnreadCount();
  const qc = useQueryClient();

  // Check for new items whenever Home is shown or the app comes back to the foreground (if the
  // cached inbox is older than its stale time), not only on the 5-minute timer.
  useFocusEffect(
    useCallback(() => {
      const refresh = () => void qc.refetchQueries({ queryKey: inboxKey, stale: true });
      refresh();
      const sub = AppState.addEventListener('change', (s) => s === 'active' && refresh());
      return () => sub.remove();
    }, [qc]),
  );

  return (
    <Pressable
      onPress={() => navigation.navigate('Notifications')}
      hitSlop={10}
      style={styles.button}
      accessibilityRole="button"
      accessibilityLabel={unread ? `Notifications, ${unread} unread` : 'Notifications'}
    >
      <Ionicons name={unread ? 'notifications' : 'notifications-outline'} size={23} color={c.text} />
      {unread > 0 && (
        <View style={[styles.badge, { backgroundColor: c.accent, borderColor: c.bg }]}>
          <Text style={styles.badgeText}>{unread > 9 ? '9+' : unread}</Text>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { marginRight: 16, padding: 2 },
  badge: {
    position: 'absolute',
    top: -4,
    right: -6,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: '#fff', fontSize: font.xs - 1, fontWeight: '800' },
});
