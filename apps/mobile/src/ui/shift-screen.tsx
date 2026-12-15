import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { OperationalShiftListV1, OperationalShiftSummaryV1 } from "@super-restaurant/shared-types";

import { failureMessage, type MobileResource } from "../mobile-state.js";
import {
  AppBar,
  Badge,
  Body,
  BrandMark,
  Button,
  Caption,
  EmptyState,
  Heading,
  LoadingBlock,
  Subheading,
  useFocusRing,
} from "./components.js";
import { colors, elevation, radius, spacing, states, touchTarget, typography } from "./theme.js";
import { formatShiftOpenedAt } from "./ui-helpers.js";

export function ShiftScreen({ branchName, onBack, onRetry, onSelect, shifts }: {
  readonly branchName: string;
  readonly onBack: () => void;
  readonly onRetry: () => void;
  readonly onSelect: (shift: OperationalShiftSummaryV1) => void;
  readonly shifts: MobileResource<OperationalShiftListV1>;
}): React.JSX.Element {
  const list = shifts.value?.shifts ?? [];

  return <View style={styles.screen}>
    <AppBar
      eyebrow="SUCURSAL ACTIVA"
      leading={<BrandMark compact onDark />}
      title={branchName}
      trailing={<Button label="Cambiar sucursal" onPress={onBack} size="sm" variant="onDark" />}
    />

    <ScrollView contentContainerStyle={styles.scrollContent} style={styles.scroll}>
      <View style={styles.container}>
        <View style={styles.intro}>
          <Heading>Elige el turno operativo</Heading>
          <Body tone="muted">El turno agrupa el servicio de la sucursal; no es tu horario laboral ni una caja.</Body>
        </View>

        {shifts.status === "idle" || shifts.status === "loading"
          ? <LoadingBlock label="Consultando turnos abiertos…" />
          : null}

        {shifts.status === "failed"
          ? <EmptyState
            action={{ label: "Reintentar", onPress: onRetry }}
            description={failureMessage(shifts.failure ?? "unavailable")}
            title="No se pudieron cargar los turnos"
            tone="error"
          />
          : null}

        {shifts.status === "ready" && list.length === 0
          ? <EmptyState
            action={{ label: "Actualizar", onPress: onRetry }}
            description="No hay un turno operativo abierto para esta sucursal. Un responsable debe abrirlo antes de operar."
            title="Sin turno abierto"
          />
          : null}

        {shifts.status === "ready" && list.length > 0
          ? <View accessibilityLabel="Turnos operativos abiertos" style={styles.list}>
            {list.map((shift) => <ShiftRow key={shift.shiftId} onSelect={onSelect} shift={shift} />)}
          </View>
          : null}
      </View>
    </ScrollView>
  </View>;
}

function ShiftRow({ onSelect, shift }: {
  readonly onSelect: (shift: OperationalShiftSummaryV1) => void;
  readonly shift: OperationalShiftSummaryV1;
}): React.JSX.Element {
  const focus = useFocusRing();
  return <Pressable
    accessibilityHint="Abre las mesas y el menú dentro de este turno operativo"
    accessibilityLabel={shift.name}
    accessibilityRole="button"
    onPress={() => { onSelect(shift); }}
    {...focus.handlers}
    style={(pressState) => [
      styles.row,
      pressState.pressed && styles.rowPressed,
      focus.focused && styles.rowFocused,
    ]}
  >
    <View style={styles.rowText}>
      <View style={styles.rowTitleLine}>
        <Subheading numberOfLines={1}>{shift.name}</Subheading>
        <Badge dot label="Abierto" tone="success" />
      </View>
      <Caption>{`Abierto ${formatShiftOpenedAt(shift.openedAt)}`}</Caption>
    </View>
    <View style={styles.actionPill}>
      <Text style={styles.rowStatus}>Entrar ›</Text>
    </View>
  </Pressable>;
}

const styles = StyleSheet.create({
  actionPill: {
    backgroundColor: colors.brand,
    borderRadius: radius.control,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  container: { gap: spacing.md, maxWidth: 720, width: "100%" },
  intro: { gap: spacing.xs },
  list: { gap: spacing.sm + 4, paddingBottom: spacing.lg },
  row: {
    alignItems: "center",
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderLeftColor: colors.success,
    borderLeftWidth: 4,
    borderRadius: radius.card,
    borderWidth: 1,
    flexDirection: "row",
    gap: spacing.md,
    justifyContent: "space-between",
    minHeight: touchTarget.large + 20,
    padding: spacing.md,
    ...elevation.sm,
  },
  rowFocused: { borderColor: colors.focus, borderWidth: states.focusBorderWidth },
  rowPressed: { backgroundColor: colors.surfacePressed },
  rowStatus: { ...typography.label, color: colors.brandText, fontWeight: "700" },
  rowText: { flexGrow: 1, flexShrink: 1, gap: spacing.xs, minWidth: 0 },
  rowTitleLine: { alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  screen: { backgroundColor: colors.background, flex: 1 },
  scroll: { flex: 1 },
  scrollContent: { alignItems: "center", paddingHorizontal: spacing.md, paddingVertical: spacing.lg },
});
