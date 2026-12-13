/**
 * Mature (18+) covers. The server only sends mature series to adults who turned on "Show mature
 * content"; even then their covers, banners and thumbnails stay blurred until the reader taps and
 * confirms. The choice is remembered per series on this phone (cleared on sign-out or when the
 * setting is turned off).
 */
import Ionicons from '@expo/vector-icons/Ionicons';
import { Image, type ImageProps } from 'expo-image';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { useAppState } from '../store/appState';
import { font, makeStyles, radius, spacing } from '../theme';

/** True while this series is mature and its covers haven't been confirmed on this phone. */
export function useMatureHidden(seriesId: string | null | undefined, isMature: boolean | null | undefined) {
  return useAppState((s) => !!isMature && !!seriesId && !s.revealedMature.includes(seriesId));
}

/**
 * Wraps a tap on something mature: asks once per series, then reveals its covers and runs the action.
 * Not mature, or already confirmed: runs the action straight away.
 */
export function confirmMature(
  series: { id: string | null | undefined; isMature?: boolean | null },
  action?: () => void,
) {
  const id = series.id;
  if (!series.isMature || !id || useAppState.getState().revealedMature.includes(id)) {
    action?.();
    return;
  }
  Alert.alert('Mature content (18+)', 'This series is for adults. Show its covers and open it?', [
    { text: 'Cancel', style: 'cancel' },
    {
      text: 'Show',
      onPress: () => {
        useAppState.getState().revealMature(id);
        action?.();
      },
    },
  ]);
}

/** expo-image `Image`, blurred with an "18+" veil while the series' covers are hidden. */
export function CoverImage({
  seriesId,
  isMature,
  compact,
  ...image
}: ImageProps & { seriesId?: string | null; isMature?: boolean | null; compact?: boolean }) {
  const hidden = useMatureHidden(seriesId, isMature);
  const styles = useStyles();
  return (
    <>
      <Image {...image} blurRadius={hidden ? 60 : image.blurRadius} />
      {hidden && (
        <View style={styles.veil} pointerEvents="none" accessibilityLabel="Mature content, hidden">
          <View style={styles.pill}>
            {!compact && <Ionicons name="eye-off" size={14} color="#fff" />}
            <Text style={styles.text}>18+</Text>
          </View>
          {!compact && <Text style={styles.tap}>Tap to show</Text>}
        </View>
      )}
    </>
  );
}

const useStyles = makeStyles(() =>
  StyleSheet.create({
    veil: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: 'rgba(8, 9, 12, 0.55)',
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.xs,
    },
    pill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: 'rgba(239, 79, 91, 0.9)',
      borderRadius: radius.pill,
      paddingHorizontal: spacing.sm,
      paddingVertical: 2,
    },
    text: { color: '#fff', fontSize: font.xs, fontWeight: '800' },
    tap: { color: 'rgba(255,255,255,0.85)', fontSize: font.xs, fontWeight: '600' },
  }),
);
