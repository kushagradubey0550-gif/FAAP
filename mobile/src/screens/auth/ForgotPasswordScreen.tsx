import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Text } from 'react-native';
import { Field, FormMessage, FormScreen, PrimaryButton, TextLink, type TextInputHandle } from '../../components/Form';
import type { ScreenProps } from '../../navigation/types';
import { requestResetCode, resetPassword } from '../../services/account';
import { authStyles } from './styles';

const MIN_PASSWORD = 8;

/** Two steps: email → 6-digit code from the email + new password (signs in on success). */
export function ForgotPasswordScreen({ route, navigation }: ScreenProps<'ForgotPassword'>) {
  const styles = authStyles();
  const queryClient = useQueryClient();
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState(route.params?.email ?? '');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const passwordRef = useRef<TextInputHandle>(null);

  const sendCode = async () => {
    if (!email.trim()) return setError('Enter your email.');
    setBusy(true);
    setError(null);
    try {
      await requestResetCode(email.trim());
      setStep('code');
      setInfo(`If an account exists for ${email.trim()}, we've emailed it a 6-digit code. It expires in 15 minutes.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    if (!/^\d{6}$/.test(code.trim())) return setError('Enter the 6-digit code from the email.');
    if (password.length < MIN_PASSWORD) return setError(`Use at least ${MIN_PASSWORD} characters for the password.`);
    setBusy(true);
    setError(null);
    try {
      await resetPassword(email.trim(), code.trim(), password, queryClient);
      navigation.popTo('Tabs');
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  if (step === 'email') {
    return (
      <FormScreen>
        <Text style={styles.lead}>Enter your account email and we&apos;ll send you a code to set a new password.</Text>
        <Field
          label="Email"
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          textContentType="emailAddress"
          returnKeyType="send"
          onSubmitEditing={sendCode}
        />
        <FormMessage text={error} />
        <PrimaryButton label="Send code" onPress={sendCode} busy={busy} />
      </FormScreen>
    );
  }

  return (
    <FormScreen>
      <FormMessage text={info} tone="info" />
      <Field
        label="Code"
        value={code}
        onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))}
        keyboardType="number-pad"
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        returnKeyType="next"
        onSubmitEditing={() => passwordRef.current?.focus()}
        style={styles.code}
      />
      <Field
        ref={passwordRef}
        label="New password"
        hint={`At least ${MIN_PASSWORD} characters. You'll be signed out on your other devices.`}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="go"
        onSubmitEditing={submit}
      />
      <FormMessage text={error} />
      <PrimaryButton label="Set password and sign in" onPress={submit} busy={busy} />
      <TextLink label="Send a new code" onPress={sendCode} />
      <TextLink
        label="Use a different email"
        onPress={() => {
          setStep('email');
          setCode('');
          setError(null);
        }}
      />
    </FormScreen>
  );
}
