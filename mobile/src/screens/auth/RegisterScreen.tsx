import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Text } from 'react-native';
import { Field, FormMessage, FormScreen, PrimaryButton, TextLink, type TextInputHandle } from '../../components/Form';
import type { ScreenProps } from '../../navigation/types';
import { register } from '../../services/account';
import { authStyles } from './styles';

const MIN_PASSWORD = 8;

export function RegisterScreen({ navigation }: ScreenProps<'Register'>) {
  const styles = authStyles();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const emailRef = useRef<TextInputHandle>(null);
  const passwordRef = useRef<TextInputHandle>(null);

  const submit = async () => {
    if (!name.trim() || !email.trim()) return setError('Enter your name and email.');
    if (password.length < MIN_PASSWORD) return setError(`Use at least ${MIN_PASSWORD} characters for the password.`);
    setBusy(true);
    setError(null);
    try {
      await register(name.trim(), email.trim(), password, queryClient);
      navigation.goBack();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <FormScreen>
      <Text style={styles.lead}>
        An account saves where you stopped, your favorites and settings. What you read as a guest on this device comes
        with you.
      </Text>
      <Field
        label="Name"
        value={name}
        onChangeText={setName}
        autoComplete="name"
        textContentType="name"
        returnKeyType="next"
        onSubmitEditing={() => emailRef.current?.focus()}
        maxLength={80}
      />
      <Field
        ref={emailRef}
        label="Email"
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        textContentType="emailAddress"
        returnKeyType="next"
        onSubmitEditing={() => passwordRef.current?.focus()}
      />
      <Field
        ref={passwordRef}
        label="Password"
        hint={`At least ${MIN_PASSWORD} characters`}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="go"
        onSubmitEditing={submit}
      />
      <FormMessage text={error} />
      <Text style={styles.terms}>
        By creating an account you agree to the{' '}
        <Text style={styles.termsLink} onPress={() => navigation.navigate('Page', { key: 'terms' })}>
          Terms of Use
        </Text>{' '}
        and the{' '}
        <Text style={styles.termsLink} onPress={() => navigation.navigate('Page', { key: 'privacy' })}>
          Privacy Policy
        </Text>
        .
      </Text>
      <PrimaryButton label="Create account" onPress={submit} busy={busy} />
      <Text style={styles.alt}>Already have an account?</Text>
      <TextLink label="Sign in" onPress={() => navigation.replace('Login')} />
    </FormScreen>
  );
}
