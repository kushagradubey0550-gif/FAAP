import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Series } from '../api/types';
import { font, makeStyles, radius, spacing } from '../theme';
import { confirmMature, CoverImage } from './MatureCover';
import { Skeleton } from './Skeleton';
import { storedImage } from '../utils/imageSource';

export const SeriesCard = memo(function SeriesCard(props: { series: Series; width: number; onPress: () => void }) {
  const { series, width } = props;
  const styles = useStyles();
  return (
    <Pressable
      onPress={() => confirmMature(series, props.onPress)}
      style={({ pressed }) => [{ width }, pressed && { opacity: 0.85 }]}
    >
      <View style={[styles.cover, { width, height: width * 1.5 }]}>
        {series.coverUrl ? (
          <CoverImage
            source={storedImage(series.coverUrl)}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            transition={200}
            seriesId={series.id}
            isMature={series.isMature}
            compact={width < 110}
          />
        ) : (
          <Text style={styles.placeholder}>{series.title.slice(0, 1)}</Text>
        )}
        {series.status === 'completed' && (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>END</Text>
          </View>
        )}
      </View>
      <Text style={styles.title} numberOfLines={2}>
        {series.title}
      </Text>
      <Text style={styles.meta} numberOfLines={1}>
        {series.episodeCount} ep · {series.genres.slice(0, 2).join(', ') || series.status}
      </Text>
    </Pressable>
  );
});

export function SeriesCardSkeleton({ width }: { width: number }) {
  return (
    <View style={{ width, gap: spacing.sm }}>
      <Skeleton style={{ width, height: width * 1.5 }} />
      <Skeleton style={{ width: width * 0.8, height: 14 }} />
      <Skeleton style={{ width: width * 0.5, height: 12 }} />
    </View>
  );
}

const useStyles = makeStyles((colors) =>
  StyleSheet.create({
    cover: {
      borderRadius: radius.md,
      overflow: 'hidden',
      backgroundColor: colors.surfaceAlt,
      alignItems: 'center',
      justifyContent: 'center',
    },
    placeholder: { color: colors.textFaint, fontSize: 48, fontWeight: '800' },
    badge: {
      position: 'absolute',
      top: spacing.sm,
      left: spacing.sm,
      backgroundColor: colors.overlay,
      borderRadius: radius.sm,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    badgeText: { color: colors.success, fontSize: font.xs, fontWeight: '800' },
    title: { color: colors.text, fontSize: font.md, fontWeight: '600', marginTop: spacing.sm },
    meta: { color: colors.textMuted, fontSize: font.xs, marginTop: 2 },
  }),
);
