import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from "react-native";

import type { MobileSignInResult } from "../auth-port.js";
import { Banner, Body, BrandMark, Button, Caption, Card, Field, Heading } from "./components.js";
import { colors, spacing } from "./theme.js";

const MESSAGES: Readonly<Record<Exclude<MobileSignInResult, "ok">, string>> = Object.freeze({
  rejected: "Correo o contraseña incorrectos.",
  unavailable: "No se pudo contactar al servicio de acceso. Revisa la red e inténtalo de nuevo.",
});

export function SignInScreen({ notice, onSignIn }: {
  readonly notice: string | undefined;
  readonly onSignIn: (email: string, password: string) => Promise<MobileSignInResult>;
}): React.JSX.Element {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Exclude<MobileSignInResult, "ok"> | undefined>(undefined);

  const submit = (): void => {
    if (busy || email.trim().length === 0 || password.length === 0) return;
    setBusy(true);
    setFailure(undefined);
    // A rejected port is reported as a service failure instead of leaving the
    // form stuck on "Ingresando…".
    void onSignIn(email.trim(), password)
      .catch((): MobileSignInResult => "unavailable")
      .then((result) => { if (result !== "ok") setFailure(result); })
      .finally(() => { setBusy(false); });
  };

  return <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.flex}>
    <View style={styles.topBand} />
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.shell}>
        <View style={styles.brandHeader}>
          <BrandMark />
        </View>

        <Card padding="lg" variant="elevated">
          <View style={styles.intro}>
            <Heading>Acceso de operación</Heading>
            <Body tone="muted">Ingresa con tu cuenta para ver las mesas y el menú de tu sucursal.</Body>
          </View>

          {notice === undefined ? null : <Banner message={notice} tone="info" />}
          {failure === undefined ? null : <Banner message={MESSAGES[failure]} title="No se pudo ingresar" tone="error" />}

          <View style={styles.form}>
            <Field
              autoCapitalize="none"
              autoComplete="email"
              autoCorrect={false}
              inputMode="email"
              label="Correo"
              onChangeText={setEmail}
              placeholder="operador@restaurante.mx"
              returnKeyType="next"
              textContentType="username"
              value={email}
            />
            <Field
              autoCapitalize="none"
              autoComplete="current-password"
              autoCorrect={false}
              label="Contraseña"
              onChangeText={setPassword}
              onSubmitEditing={submit}
              placeholder="Tu contraseña"
              returnKeyType="go"
              secureTextEntry
              textContentType="password"
              value={password}
            />
            <View style={styles.submitWrap}>
              <Button
                accessibilityHint="Valida tus credenciales con el servicio de acceso"
                busy={busy}
                disabled={email.trim().length === 0 || password.length === 0}
                fullWidth
                label={busy ? "Ingresando…" : "Ingresar"}
                onPress={submit}
                size="lg"
                variant="primary"
              />
            </View>
          </View>
        </Card>

        <Card padding="sm" variant="tinted">
          <Caption>La sesión se guarda solo en memoria: al cerrar la aplicación deberás ingresar de nuevo.</Caption>
        </Card>
      </View>
    </ScrollView>
  </KeyboardAvoidingView>;
}

const styles = StyleSheet.create({
  brandHeader: { alignItems: "flex-start" },
  content: {
    alignItems: "center",
    flexGrow: 1,
    justifyContent: "center",
    padding: spacing.lg,
  },
  flex: { backgroundColor: colors.background, flex: 1 },
  form: { gap: spacing.md, marginTop: spacing.xs, width: "100%" },
  intro: { gap: spacing.xs },
  shell: { gap: spacing.md, maxWidth: 460, width: "100%" },
  submitWrap: { marginTop: spacing.xs },
  topBand: { backgroundColor: colors.headerBg, height: 6, width: "100%" },
});
