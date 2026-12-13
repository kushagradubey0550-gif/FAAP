import { useRef, type RefObject } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { font, makeStyles, radius, spacing, useColors } from '../theme';
import type { TextInputHandle } from './Form';
import type { DobParts } from '../utils/age';

/**
 * Day / month / year boxes (typed, not a calendar: faster for birth dates and works the same everywhere).
 * Moves to the next box when one is full.
 */
export function DateOfBirthField(props: {
  value: DobParts;
  onChange: (v: DobParts) => void;
  hint?: string;
  onSubmitEditing?: () => void;
}) {
  const styles = useStyles();
  const c = useColors();
  const monthRef = useRef<TextInputHandle>(null);
  const yearRef = useRef<TextInputHandle>(null);
  const { value, onChange } = props;
  const digits = (v: string) => v.replace(/\D/g, '');

  const box = (
    key: keyof DobParts,
    placeholder: string,
    max: number,
    next?: RefObject<TextInputHandle | null>,
    ref?: RefObject<TextInputHandle | null>,
  ) => (
    <TextInput
      ref={ref}
      value={value[key]}
      onChangeText={(t) => {
        const v = digits(t).slice(0, max);
        onChange({ ...value, [key]: v });
        if (v.length === max) next?.current?.focus();
      }}
      placeholder={placeholder}
      placeholderTextColor={c.textFaint}
      keyboardType="number-pad"
      maxLength={max}
      returnKeyType={next ? 'next' : 'done'}
      onSubmitEditing={next ? () => next.current?.focus() : props.onSubmitEditing}
      style={[styles.input, key === 'year' && styles.year]}
      accessibilityLabel={`Birth ${key}`}
    />
  );

  return (
    <View style={styles.field}>
      <Text style={styles.label}>Date of birth</Text>
      <View style={styles.row}>
        {box('day', 'DD', 2, monthRef)}
        <Text style={styles.sep}>/</Text>
        {box('month', 'MM', 2, yearRef, monthRef)}
        <Text style={styles.sep}>/</Text>
        {box('year', 'YYYY', 4, undefined, yearRef)}
      </View>
      {props.hint ? <Text style={styles.hint}>{props.hint}</Text> : null}
    </View>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    field: { gap: spacing.xs },
    label: { color: c.textMuted, fontSize: font.sm, fontWeight: '600' },
    row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    input: {
      width: 64,
      backgroundColor: c.surface,
      borderColor: c.border,
      borderWidth: 1,
      borderRadius: radius.md,
      height: 48,
      color: c.text,
      fontSize: font.md,
      textAlign: 'center',
    },
    year: { width: 92 },
    sep: { color: c.textFaint, fontSize: font.lg },
    hint: { color: c.textFaint, fontSize: font.xs, lineHeight: 16 },
  }),
);
