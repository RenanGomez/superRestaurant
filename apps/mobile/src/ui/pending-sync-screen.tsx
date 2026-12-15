import { ScrollView, StyleSheet, View } from "react-native";
import {
  formatSyncClock,
  syncAttentionCount,
  syncConnectivityLabel,
  syncItemDetail,
  syncItemTitle,
  syncPendingCount,
  visibleSyncQueue,
  type MobileSyncSnapshot,
} from "../mobile-state.js";

import {
  Badge,
  Banner,
  Body,
  Button,
  Caption,
  Card,
  EmptyState,
  Heading,
  Overline,
  Subheading,
  Title,
} from "./components.js";
import { colors, spacing } from "./theme.js";

/**
 * Pending-sync queue of the active branch.
 *
 * It lists every local change that has not been confirmed yet, together with
 * what the operator can do about it. Nothing here says a payment was charged:
 * a queued cash collection is evidence waiting for the server, and a rejected
 * one is a problem a supervisor has to review.
 */
export function PendingSyncScreen({
  onClose,
  onRetryAll,
  retrying,
  snapshot,
}: {
  readonly onClose: () => void;
  readonly onRetryAll: () => void;
  readonly retrying: boolean;
  readonly snapshot: MobileSyncSnapshot;
}): React.JSX.Element {
  const items = visibleSyncQueue(snapshot);
  const pending = syncPendingCount(snapshot);
  const attention = syncAttentionCount(snapshot);
  const clock = formatSyncClock(snapshot.lastConfirmedSyncAt);
  const connectivityLabel = syncConnectivityLabel(snapshot.connectivity);
  const connectivityTone = snapshot.connectivity === "online"
    ? snapshot.storageAvailable ? "success" : "info"
    : snapshot.connectivity === "offline" || snapshot.connectivity === "sync_blocked"
      ? "danger"
      : "warning";

  return <ScrollView contentContainerStyle={styles.screen}>
    <View style={styles.container}>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <View style={styles.titleRow}>
            <Heading>Sincronización</Heading>
            <Badge dot label={connectivityLabel} tone={connectivityTone} />
          </View>
          <Caption>{`${connectivityLabel} · ${pending === 0 ? "sin pendientes" : `pendientes: ${pending}`}`}</Caption>
          <Caption>{clock === null ? "Última sincronización: sin confirmar" : `Última sincronización: ${clock}`}</Caption>
        </View>
        <Button label="Volver" onPress={onClose} size="sm" variant="secondary" />
      </View>

      <View style={styles.metrics}>
        <Card padding="sm" style={styles.metricCard}>
          <Overline>Pendientes</Overline>
          <Title tone={pending > 0 ? "brand" : "default"}>{pending}</Title>
          <Caption>{pending === 0 ? "Todo confirmado" : "Esperando servidor"}</Caption>
        </Card>
        <Card padding="sm" style={styles.metricCard}>
          <Overline>Última sincronización</Overline>
          <Title tone={clock === null ? "muted" : "success"}>{clock ?? "—"}</Title>
          <Caption>{clock === null ? "Sin confirmar" : "Confirmada"}</Caption>
        </Card>
      </View>

      {snapshot.storageAvailable
        ? null
        : <Banner
          message="Este dispositivo no tiene almacenamiento local disponible. Los cambios no se pueden guardar para enviarlos después; reconecta para operar con el servidor."
          title="Sin almacenamiento local"
          tone="error"
        />}

      {attention > 0
        ? <Banner
          message="Hay cambios que el servidor rechazó o que necesitan revisión de un supervisor. Reintentar no los corrige por sí solo."
          title={`Requiere revisión (${attention})`}
          tone="error"
        />
        : null}

      {items.length === 0
        ? <EmptyState
          description="No hay cambios esperando llegar al servidor. Lo que ya se confirmó no aparece en esta lista."
          title="Sin pendientes"
          tone="info"
        />
        : <View style={styles.list}>
          {items.map((item) => {
            const needsReview = item.localState === "rejected"
              || item.localState === "conflict"
              || item.localState === "manual_review";
            return <Card
              accentColor={needsReview ? colors.danger : item.financial ? colors.brand : colors.info}
              key={item.eventId}
            >
              <View style={styles.itemHeader}>
                <Subheading>{syncItemTitle(item)}</Subheading>
                <View style={styles.itemBadges}>
                  {item.financial ? <Badge label="Dinero" tone="brand" /> : null}
                  {needsReview
                    ? <Badge label="Revisión" tone="danger" />
                    : <Badge label="Pendiente" tone="info" />}
                </View>
              </View>
              <Body tone="muted">{syncItemDetail(item)}</Body>
              <Caption>{`Registrado: ${formatSyncClock(item.occurredAt) ?? "hora no disponible"}`}</Caption>
            </Card>;
          })}
        </View>}

      {items.length === 0
        ? null
        : <View style={styles.footer}>
          <Button
            busy={retrying}
            disabled={retrying || pending === 0}
            fullWidth
            label="Reintentar pendientes"
            onPress={onRetryAll}
            size="lg"
            variant="primary"
          />
        </View>}
    </View>
  </ScrollView>;
}

const styles = StyleSheet.create({
  container: { alignSelf: "center", gap: spacing.md, maxWidth: 760, width: "100%" },
  footer: { marginTop: spacing.xs },
  header: {
    alignItems: "flex-start",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.md,
    justifyContent: "space-between",
  },
  headerText: { flexGrow: 1, flexShrink: 1, gap: spacing.xxs, minWidth: 0 },
  itemBadges: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  itemHeader: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
    justifyContent: "space-between",
  },
  list: { gap: spacing.sm },
  metricCard: { flexBasis: 140, flexGrow: 1 },
  metrics: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  screen: { flexGrow: 1, paddingHorizontal: spacing.md, paddingVertical: spacing.md },
  titleRow: { alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
});
