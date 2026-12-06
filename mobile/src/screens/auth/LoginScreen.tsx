import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Text } from 'react-native';
import { Field, FormMessage, FormScreen, PrimaryButton, TextLink, type TextInputHandle } from '../../components/Form';
import type { ScreenProps } from '../../navigation/types';
import { signIn } from '../../services/account';
import { authStyles } from './styles';

export function LoginScreen({ navigation }: ScreenProps<'Login'>) {
  const styles = authStyles();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const passwordRef = useRef<TextInputHandle>(null);

  const submit = async () => {
    if (!email.trim() || !password) return setError('Enter your email and password.');
    setBusy(true);
    setError(null);
    try {
      await signIn(email.trim(), password, queryClient);
      navigation.goBack();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <FormScreen>
      <Text style={styles.lead}>Sign in to keep your progress and favorites in sync on all your devices.</Text>
      <Field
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
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="current-password"
        textContentType="password"
        returnKeyType="go"
        onSubmitEditing={submit}
      />
      <FormMessage text={error} />
      <PrimaryButton label="Sign in" onPress={submit} busy={busy} />
      <TextLink label="Forgot password?" onPress={() => navigation.navigate('ForgotPassword', { email: email.trim() })} />
      <Text style={styles.alt}>New here?</Text>
      <TextLink label="Create an account" onPress={() => navigation.replace('Register')} />
    </FormScreen>
  );
}
