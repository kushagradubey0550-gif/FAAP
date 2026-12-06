import Slider from '@react-native-community/slider';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ReadingDirection, ReadingMode } from '../../api/types';
import { colors, font, radius, spacing } from '../../theme';

interface Props {
  visible: boolean;
  title: string;
  subtitle: string;
  page: number; // 0-based
  total: number;
  mode: ReadingMode;
  direction: ReadingDirection;
  brightness: number | null;
  onBack: () => void;
  onSeek: (index: number) => void;
  onToggleMode: () => void;
  onToggleDirection: () => void;
  onBrightness: (value: number) => void;
  onPrevEpisode?: () => void;
  onNextEpisode?: () => void;
}

export function ReaderOverlay(p: Props) {
  const insets = useSafeAreaInsets();
  const [preview, setPreview] = useState<number | null>(null);
  const [showBrightness, setShowBrightness] = useState(false);
  if (!p.visible) return null;

  const shownPage = (preview ?? p.page) + 1;
  // In RTL page mode the slider runs right-to-left like the pages do.
  const sliderInverted = p.mode === 'horizontal' && p.direction === 'rtl';

  return (
    <>
      <Animated.View
        entering={FadeIn.duration(150)}
        exiting={FadeOut.duration(150)}
        style={[
          styles.top,
          {
            paddingTop: insets.top + spacing.sm,
            paddingLeft: insets.left + spacing.md,
            paddingRight: insets.right + spacing.md,
          },
        ]}
      >
        <Pressable onPress={p.onBack} hitSlop={12} style={styles.iconBtn}>
          <Text style={styles.icon}>‹</Text>
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.title} numberOfLines={1}>
            {p.title}
          </Text>
          <Text style={styles.subtitle} numberOfLines={1}>
            {p.subtitle}
          </Text>
        </View>
        <Pressable onPress={() => setShowBrightness((s) => !s)} hitSlop={8} style={styles.iconBtn}>
          <Text style={styles.iconSmall}>☀︎</Text>
        </Pressable>
      </Animated.View>

      <Animated.View
        entering={FadeIn.duration(150)}
        exiting={FadeOut.duration(150)}
        style={[
          styles.bottom,
          {
            paddingBottom: insets.bottom + spacing.md,
            paddingLeft: insets.left + spacing.lg,
            paddingRight: insets.right + spacing.lg,
          },
        ]}
      >
        {showBrightness && (
          <View style={styles.sliderRow}>
            <Text style={styles.smallLabel}>☀︎</Text>
            <Slider
              style={{ flex: 1 }}
              minimumValue={0.05}
              maximumValue={1}
              value={p.brightness ?? 0.6}
              onValueChange={p.onBrightness}
              minimumTrackTintColor={colors.warning}
              maximumTrackTintColor={colors.textFaint}
              thumbTintColor={colors.warning}
            />
          </View>
        )}

        <View style={styles.sliderRow}>
          <Text style={styles.counter}>
            {shownPage} / {p.total}
          </Text>
          <Slider
            style={{ flex: 1 }}
            minimumValue={0}
            maximumValue={Math.max(0, p.total - 1)}
            step={1}
            value={p.page}
            inverted={sliderInverted}
            onValueChange={(v) => setPreview(v)}
            onSlidingComplete={(v) => {
              setPreview(null);
              p.onSeek(v);
            }}
            minimumTrackTintColor={colors.accent}
            maximumTrackTintColor={colors.textFaint}
            thumbTintColor={colors.accent}
          />
        </View>

        <View style={styles.actions}>
          <ActionButton label="‹ Prev ep" disabled={!p.onPrevEpisode} onPress={p.onPrevEpisode} />
          <ActionButton label={p.mode === 'vertical' ? '↕ Scroll' : '↔ Pages'} onPress={p.onToggleMode} />
          {p.mode === 'horizontal' && (
            <ActionButton label={p.direction === 'rtl' ? 'RTL' : 'LTR'} onPress={p.onToggleDirection} />
          )}
          <ActionButton label="Next ep ›" disabled={!p.onNextEpisode} onPress={p.onNextEpisode} />
        </View>
      </Animated.View>
    </>
  );
}

function ActionButton({ label, onPress, disabled }: { label: string; onPress?: () => void; disabled?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.action,
        disabled && { opacity: 0.35 },
        pressed && { backgroundColor: colors.surfaceAlt },
      ]}
    >
      <Text style={styles.actionText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  top: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: colors.overlay,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingBottom: spacing.md,
  },
  bottom: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: colors.overlay,
    paddingTop: spacing.md,
    gap: spacing.sm,
  },
  iconBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  icon: { color: colors.text, fontSize: 34, lineHeight: 36, marginTop: -4 },
  iconSmall: { color: colors.text, fontSize: 20 },
  title: { color: colors.text, fontSize: font.md, fontWeight: '700' },
  subtitle: { color: colors.textMuted, fontSize: font.xs },
  sliderRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  counter: { color: colors.text, fontSize: font.sm, fontWeight: '700', minWidth: 56, fontVariant: ['tabular-nums'] },
  smallLabel: { color: colors.warning, fontSize: font.md, minWidth: 56, textAlign: 'center' },
  actions: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
  action: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: spacing.sm + 2,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  actionText: { color: colors.text, fontSize: font.sm, fontWeight: '600' },
});
