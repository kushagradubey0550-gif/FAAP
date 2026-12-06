import { StyleSheet } from 'react-native';
import { font, makeStyles, spacing } from '../../theme';

export const authStyles = makeStyles((c) =>
  StyleSheet.create({
    lead: { color: c.textMuted, fontSize: font.md, lineHeight: 22, marginBottom: spacing.sm },
    code: { fontSize: font.xl, letterSpacing: 8, fontWeight: '700' },
    terms: { color: c.textMuted, fontSize: font.sm, lineHeight: 19 },
    termsLink: { color: c.accent, fontWeight: '700' },
    alt: { color: c.textFaint, fontSize: font.sm, textAlign: 'center', marginTop: spacing.lg },
  }),
);
