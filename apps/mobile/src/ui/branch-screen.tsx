import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import type { BranchMembershipSummaryV1 } from "@super-restaurant/shared-types";

import type { MobileBranchScope } from "../mobile-client.js";
import { failureMessage, type MobileFailure, type MobileResource } from "../mobile-state.js";
import {
  AppBar,
  Badge,
  Banner,
  Body,
  BrandMark,
  Button,
  EmptyState,
  Heading,
  LoadingBlock,
  Monogram,
  Overline,
  Subheading,
  useFocusRing,
} from "./components.js";
import { colors, elevation, radius, spacing, states, touchTarget, typography } from "./theme.js";
import { formatRoleBadge } from "./ui-helpers.js";

export function BranchScreen({ branchFailure, memberships, notice, onRetry, onSelect, onSignOut, pendingScope }: {
  readonly branchFailure: MobileFailure | undefined;
  readonly memberships: MobileResource<readonly BranchMembershipSummaryV1[]>;
  readonly notice: string | undefined;
  readonly onRetry: () => void;
  readonly onSelect: (scope: MobileBranchScope) => void;
  readonly onSignOut: () => void;
  readonly pendingScope: MobileBranchScope | undefined;
}): React.JSX.Element {
  const list = memberships.value ?? [];

  return <View style={styles.screen}>
    <AppBar
      eyebrow="superRestaurant"
      leading={<BrandMark compact onDark />}
      title="Sucursales"
      trailing={<Button label="Salir" onPress={onSignOut} size="sm" variant="onDark" />}
    />

    <View style={styles.body}>
      <View style={styles.container}>
        <View style={styles.intro}>
          <Heading>Elige tu sucursal</Heading>
          <Body tone="muted">Selecciona el restaurante y la sucursal en la que vas a operar hoy.</Body>
        </View>

        {notice === undefined ? null : <Banner message={notice} tone="info" />}
        {branchFailure === undefined || branchFailure === "authorization"
          ? null
          : <Banner message={failureMessage(branchFailure)} tone="error" />}

        {memberships.status === "loading" || memberships.status === "idle"
          ? <LoadingBlock label="Consultando tus sucursales…" />
          : null}

        {memberships.status === "failed"
          ? <EmptyState
            action={{ label: "Reintentar", onPress: onRetry }}
            description={failureMessage(memberships.failure ?? "unavailable")}
            title="No se pudieron cargar tus sucursales"
            tone="error"
          />
          : null}

        {memberships.status === "ready" && list.length === 0
          ? <EmptyState
            action={{ label: "Actualizar", onPress: onRetry }}
            description="Tu cuenta no tiene sucursales asignadas o su acceso fue revocado. Solicita autorización a un supervisor."
            title="Sin sucursales asignadas"
          />
          : null}

        {memberships.status === "ready" && list.length > 0
          ? <FlatList
            accessibilityLabel="Sucursales autorizadas"
            contentContainerStyle={styles.list}
            data={list}
            keyExtractor={(item) => `${item.scope.restaurantId}:${item.scope.branchId}`}
            renderItem={({ item }) => <MembershipRow
              busy={pendingScope !== undefined}
              membership={item}
              onSelect={onSelect}
              pending={pendingScope !== undefined
                && pendingScope.restaurantId === item.scope.restaurantId
                && pendingScope.branchId === item.scope.branchId}
            />}
          />
          : null}
      </View>
    </View>
  </View>;
}

function MembershipRow({ busy, membership, onSelect, pending }: {
  readonly busy: boolean;
  readonly membership: BranchMembershipSummaryV1;
  readonly onSelect: (scope: MobileBranchScope) => void;
  readonly pending: boolean;
}): React.JSX.Element {
  const focus = useFocusRing();
  return <Pressable
    accessibilityHint="Revalida tu acceso con el servidor antes de abrir la sucursal"
    accessibilityLabel={`${membership.restaurantName}, ${membership.branchName}`}
    accessibilityRole="button"
    accessibilityState={{ busy: pending, disabled: busy }}
    disabled={busy}
    onPress={() => { onSelect({ branchId: membership.scope.branchId, restaurantId: membership.scope.restaurantId }); }}
    {...focus.handlers}
    style={(pressState) => [
      styles.row,
      pending && styles.rowPending,
      pressState.pressed && !busy && styles.rowPressed,
      focus.focused && styles.rowFocused,
      busy && !pending && styles.rowInactive,
    ]}
  >
    <Monogram label={membership.restaurantName} tone={pending ? "brand" : "accent"} />
    <View style={styles.rowText}>
      <Overline numberOfLines={1}>{membership.restaurantName}</Overline>
      <Subheading numberOfLines={1}>{membership.branchName}</Subheading>
      <View style={styles.roles}>
        {membership.roles.map((role) => <Badge key={role} label={formatRoleBadge(role)} tone="neutral" />)}
      </View>
    </View>
    <View style={[styles.rowActionPill, pending && styles.rowActionPillPending]}>
      <Text style={[styles.rowStatus, pending && styles.rowStatusPending]}>
        {pending ? "Validando…" : "Abrir ›"}
      </Text>
    </View>
  </Pressable>;
}

const styles = StyleSheet.create({
  body: { alignItems: "center", flex: 1, paddingHorizontal: spacing.md, paddingTop: spacing.lg },
  container: { flex: 1, gap: spacing.md, maxWidth: 720, width: "100%" },
  intro: { gap: spacing.xs },
  list: { gap: spacing.sm + 4, paddingBottom: spacing.xl },
  roles: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, marginTop: spacing.xxs },
  row: {
    alignItems: "center",
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.card,
    borderWidth: 1,
    flexDirection: "row",
    gap: spacing.md,
    justifyContent: "space-between",
    minHeight: touchTarget.large + 20,
    padding: spacing.md,
    ...elevation.sm,
  },
  rowActionPill: {
    backgroundColor: colors.brandSurface,
    borderColor: colors.brandBorder,
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
  },
  rowActionPillPending: { backgroundColor: colors.accentSurface, borderColor: colors.accentBorder },
  rowFocused: { borderColor: colors.focus, borderWidth: states.focusBorderWidth },
  rowInactive: { opacity: states.disabledOpacity },
  rowPending: { borderColor: colors.brand },
  rowPressed: { backgroundColor: colors.surfacePressed },
  rowStatus: { ...typography.label, color: colors.brandDark, fontWeight: "700" },
  rowStatusPending: { color: colors.accent },
  rowText: { flexGrow: 1, flexShrink: 1, gap: spacing.xxs, minWidth: 0 },
  screen: { backgroundColor: colors.background, flex: 1 },
});
