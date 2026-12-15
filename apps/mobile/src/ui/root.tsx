import { useMemo } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";

import type { MobileAuthPort } from "../auth-port.js";
import { readMobileConfig, type MobileConfig } from "../config.js";
import type { MobileDeviceIdentity } from "../device-identity.js";
import { createExpoDeviceIdentity, expoRandomUuid } from "../expo-device-identity.js";
import type { MobileLifecyclePort } from "../lifecycle.js";
import { createMobileAuth } from "../supabase-auth.js";
import { App } from "./app.js";
import { NativeSecureStoreDiagnostics } from "./native-secure-store-diagnostics.js";
import { createAppStateLifecycle } from "./app-state-lifecycle.js";
import { Badge, Body, BrandMark, Caption, Card, Heading } from "./components.js";
import { colors, spacing } from "./theme.js";

/**
 * Expo only inlines `process.env.EXPO_PUBLIC_*` when each variable is read by
 * name, so the three public variables are listed explicitly here.
 */
function readEnvironment(): Readonly<Record<string, string | undefined>> {
  return {
    EXPO_PUBLIC_API_BASE_URL: process.env.EXPO_PUBLIC_API_BASE_URL,
    EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    EXPO_PUBLIC_SUPABASE_URL: process.env.EXPO_PUBLIC_SUPABASE_URL,
  };
}

/** Root component: fails closed when the public configuration is unusable. */
export function Root(): React.JSX.Element {
  const diagnosticsEnabled = process.env.EXPO_PUBLIC_ENABLE_NATIVE_DIAGNOSTICS === "1";
  const bootstrap = useMemo((): {
    readonly auth: MobileAuthPort;
    readonly config: MobileConfig;
    readonly deviceIdentity: MobileDeviceIdentity;
    readonly lifecycle: MobileLifecyclePort;
  } | undefined => {
    try {
      const config = readMobileConfig(readEnvironment());
      return {
        auth: createMobileAuth(config),
        config,
        deviceIdentity: createExpoDeviceIdentity(),
        lifecycle: createAppStateLifecycle(),
      };
    } catch {
      return undefined;
    }
  }, []);

  return <SafeAreaProvider>
    <StatusBar style="light" />
    <SafeAreaView style={styles.safeArea}>
      {diagnosticsEnabled
        ? <NativeSecureStoreDiagnostics />
        : bootstrap === undefined
        ? <ConfigurationErrorScreen />
        : <App
          auth={bootstrap.auth}
          config={bootstrap.config}
          deviceIdentity={bootstrap.deviceIdentity}
          lifecycle={bootstrap.lifecycle}
          randomUuid={expoRandomUuid}
          />}
    </SafeAreaView>
  </SafeAreaProvider>;
}

function ConfigurationErrorScreen(): React.JSX.Element {
  return <ScrollView contentContainerStyle={styles.errorContent}>
    <View style={styles.errorWrap}>
      <BrandMark />
      <Card accentColor={colors.danger} padding="lg" variant="elevated">
        <Badge dot label="Inicio bloqueado" tone="danger" />
        <Heading>Configuración no válida</Heading>
        <Body tone="muted">
          La aplicación no puede iniciar porque su configuración pública es incorrecta o falta. No se realizará ninguna
          llamada al servidor.
        </Body>
        <Card padding="sm" variant="tinted">
          <Caption>
            Se requieren EXPO_PUBLIC_SUPABASE_URL, EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY y EXPO_PUBLIC_API_BASE_URL. La
            clave debe ser publishable; nunca una clave secreta o de servicio.
          </Caption>
        </Card>
      </Card>
    </View>
  </ScrollView>;
}

const styles = StyleSheet.create({
  errorContent: {
    alignItems: "center",
    flexGrow: 1,
    justifyContent: "center",
    padding: spacing.lg,
  },
  errorWrap: { gap: spacing.lg, maxWidth: 480, width: "100%" },
  safeArea: { backgroundColor: colors.background, flex: 1 },
});
