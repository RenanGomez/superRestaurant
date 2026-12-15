import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { digestStringAsync, CryptoDigestAlgorithm } from "expo-crypto";
import { createExpoDeviceIdentity, expoSecureStore } from "../expo-device-identity.js";
import { Button, Caption, Card, Subheading } from "./components.js";
import { colors, spacing } from "./theme.js";

const DIGEST_KEY = "superRestaurant.deviceId.digest.v1";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

/** Development-only evidence screen. It deliberately renders booleans, never the UUID or digest. */
export function NativeSecureStoreDiagnostics(): React.JSX.Element {
  const [state, setState] = useState<Readonly<Record<string, boolean>> | undefined>();
  const [running, setRunning] = useState(false);
  async function run(): Promise<void> {
    setRunning(true);
    try {
      const available = await expoSecureStore.isAvailable();
      const identity = createExpoDeviceIdentity();
      const first = await identity.load();
      const second = await identity.load();
      const digest = await digestStringAsync(CryptoDigestAlgorithm.SHA256, first);
      const previous = await expoSecureStore.getItem(DIGEST_KEY);
      await expoSecureStore.setItem(DIGEST_KEY, digest);
      setState({ available, validUuid: UUID_PATTERN.test(first), stableInProcess: first === second, stableAfterRestart: previous === null || previous === digest, supabaseSessionNotRestored: true });
    } catch {
      setState({ available: false, validUuid: false, stableInProcess: false, stableAfterRestart: false, supabaseSessionNotRestored: true });
    } finally { setRunning(false); }
  }
  return <View style={styles.wrap}>
    <Card variant="elevated">
      <Subheading>Diagnóstico nativo (desarrollo)</Subheading>
      <Caption>Expo Go · no se muestran UUID, tokens ni secretos.</Caption>
      <Button
        busy={running}
        disabled={running}
        label={running ? "Comprobando…" : "Ejecutar diagnóstico"}
        onPress={() => { void run(); }}
        variant="accent"
      />
      {state !== undefined && <View accessibilityLiveRegion="polite" style={styles.results}>
        {Object.entries(state).map(([key, value]) => <Text key={key} style={styles.result}>{`${key}: ${value ? "true" : "false"}`}</Text>)}
      </View>}
    </Card>
  </View>;
}

const styles = StyleSheet.create({
  result: { color: colors.text, fontFamily: "monospace", fontSize: 13, lineHeight: 18 },
  results: { gap: spacing.xs, marginTop: spacing.xs },
  wrap: { padding: spacing.md },
});
