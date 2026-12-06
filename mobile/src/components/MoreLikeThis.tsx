import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { useRecommendations } from '../api/queries';
import type { RootStackParamList } from '../navigation/types';
import { font, makeStyles, spacing } from '../theme';
import { SeriesCard, SeriesCardSkeleton } from './SeriesCard';

const CARD_WIDTH = 118;

/** "More like this" row under a series' episodes. Hidden when there's nothing to suggest. */
export function MoreLikeThis({ seriesId }: { seriesId: string }) {
  const styles = useStyles();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const recs = useRecommendations(seriesId);
  if (recs.isError || (recs.data && !recs.data.length)) return null;
  return (
    <View style={styles.wrap}>
      <Text style={styles.title} accessibilityRole="header">
        More like this
      </Text>
      {recs.data ? (
        <FlatList
          horizontal
          data={recs.data}
          keyExtractor={(s) => s.id}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.row}
          renderItem={({ item }) => (
            <SeriesCard
              series={item}
              width={CARD_WIDTH}
              onPress={() => navigation.push('SeriesDetails', { seriesId: item.id, title: item.title })}
            />
          )}
        />
      ) : (
        <View style={styles.row}>
          {[0, 1, 2].map((i) => (
            <SeriesCardSkeleton key={i} width={CARD_WIDTH} />
          ))}
        </View>
      )}
    </View>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    wrap: { marginTop: spacing.xl, gap: spacing.md },
    title: { color: c.text, fontSize: font.lg, fontWeight: '800', paddingHorizontal: spacing.lg },
    row: { flexDirection: 'row', gap: spacing.md, paddingHorizontal: spacing.lg },
  }),
);
