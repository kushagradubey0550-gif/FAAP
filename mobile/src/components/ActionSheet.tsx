import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { font, makeStyles, radius, spacing } from '../theme';

export interface SheetOption {
  label: string;
  onPress: () => void;
  destructive?: boolean;
}

/** Bottom sheet with a list of choices (Android alerts allow only three buttons). */
export function ActionSheet(props: { visible: boolean; title?: string; options: SheetOption[]; onClose: () => void }) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={props.visible} transparent animationType="fade" onRequestClose={props.onClose} statusBarTranslucent navigationBarTranslucent>
      <Pressable style={styles.backdrop} onPress={props.onClose} accessibilityLabel="Close menu" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.sm }]}>
        {props.title ? <Text style={styles.title}>{props.title}</Text> : null}
        {props.options.map((o) => (
          <Pressable
            key={o.label}
            style={({ pressed }) => [styles.option, pressed && styles.pressed]}
            onPress={() => {
              props.onClose();
              o.onPress();
            }}
            accessibilityRole="button"
          >
            <Text style={[styles.optionText, o.destructive && styles.destructive]}>{o.label}</Text>
          </Pressable>
        ))}
        <Pressable style={({ pressed }) => [styles.option, pressed && styles.pressed]} onPress={props.onClose}>
          <Text style={[styles.optionText, styles.cancel]}>Cancel</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' },
    sheet: {
      backgroundColor: c.surface,
      borderTopLeftRadius: radius.lg,
      borderTopRightRadius: radius.lg,
      paddingTop: spacing.sm,
    },
    title: {
      color: c.textMuted,
      fontSize: font.sm,
      textAlign: 'center',
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.lg,
    },
    option: { paddingVertical: spacing.md + 2, paddingHorizontal: spacing.xl },
    pressed: { backgroundColor: c.surfaceAlt },
    optionText: { color: c.text, fontSize: font.md, fontWeight: '600' },
    destructive: { color: c.danger },
    cancel: { color: c.textMuted },
  }),
);
