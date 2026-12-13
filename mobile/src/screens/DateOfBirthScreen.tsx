import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Alert, Text } from 'react-native';
import { DateOfBirthField } from '../components/DateOfBirthField';
import { FormMessage, FormScreen, PrimaryButton } from '../components/Form';
import type { ScreenProps } from '../navigation/types';
import { addDateOfBirth, setShowMature } from '../services/account';
import { ADULT_AGE, EMPTY_DOB, parseDob } from '../utils/age';
import { authStyles } from './auth/styles';

/**
 * Asked once, for accounts created before signup collected it, when the reader turns on
 * "Show mature content". Readers can't change it afterwards (an admin can correct it).
 */
export function DateOfBirthScreen({ navigation }: ScreenProps<'DateOfBirth'>) {
  const styles = authStyles();
  const queryClient = useQueryClient();
  const [dob, setDob] = useState(EMPTY_DOB);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    const birth = parseDob(dob);
    if ('error' in birth) return setError(birth.error);
    setBusy(true);
    setError(null);
    try {
      const user = await addDateOfBirth(birth.iso);
      if (user.isAdult) {
        await setShowMature(true, queryClient);
        Alert.alert('Mature content is on', 'Mature series show up with blurred covers. Tap a cover to show it.');
      } else {
        Alert.alert('Saved', `Mature content is only available from age ${ADULT_AGE}.`);
      }
      navigation.goBack();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  const confirmSave = () => {
    const birth = parseDob(dob);
    if ('error' in birth) return setError(birth.error);
    Alert.alert('Is this right?', `${birth.iso}\n\nYou can't change your date of birth later.`, [
      { text: 'Edit', style: 'cancel' },
      { text: 'Save', onPress: () => void save() },
    ]);
  };

  return (
    <FormScreen>
      <Text style={styles.lead}>
        Some series are for adults ({ADULT_AGE}+). Add your date of birth to turn them on. You can only add it once; if
        it ever needs correcting, contact us (Profile → Contact & feedback).
      </Text>
      <DateOfBirthField value={dob} onChange={setDob} onSubmitEditing={confirmSave} />
      <FormMessage text={error} />
      <PrimaryButton label="Save" onPress={confirmSave} busy={busy} />
    </FormScreen>
  );
}
