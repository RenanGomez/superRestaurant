import { FlatList, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import type { DiningLayoutV1, DiningLayoutZoneV1, DiningTableV1, TableBoardV1 } from "@super-restaurant/shared-types";

import { failureMessage, type MobileResource } from "../mobile-state.js";
import {
  Badge,
  Banner,
  Body,
  Caption,
  EmptyState,
  LoadingBlock,
  SectionHeader,
  Subheading,
  useFocusRing,
} from "./components.js";
import { colors, elevation, radius, spacing, states, tabletBreakpoint, touchTarget, typography } from "./theme.js";
import { summarizeTableOccupancy } from "./ui-helpers.js";

const SHAPES: Readonly<Record<DiningTableV1["shape"], string>> = Object.freeze({
  rectangle: "Rectangular",
  round: "Redonda",
  square: "Cuadrada",
});

/** Zones and tables with server-reported occupancy. */
export function TablesScreen({ board, boardFailed, onRetryBoard, layout, onRetry, onSelectTable, selectedTableId }: {
  readonly board: TableBoardV1 | undefined;
  readonly boardFailed: boolean;
  readonly onRetryBoard: () => void;
  readonly layout: MobileResource<DiningLayoutV1>;
  readonly onRetry: () => void;
  readonly onSelectTable: (table: DiningTableV1) => void;
  readonly selectedTableId: string | undefined;
}): React.JSX.Element {
  const { width } = useWindowDimensions();
  const columns = width >= 1024 ? 3 : width >= tabletBreakpoint ? 2 : 2;

  if (layout.status === "idle" || layout.status === "loading") {
    return <LoadingBlock label="Cargando mesas de la sucursal…" />;
  }
  if (layout.status === "failed" || layout.value === undefined) {
    return <EmptyState
      action={{ label: "Reintentar", onPress: onRetry }}
      description={failureMessage(layout.failure ?? "unavailable")}
      title="No se pudieron cargar las mesas"
      tone="error"
    />;
  }
  if (layout.value.zones.length === 0) {
    return <EmptyState
      action={{ label: "Actualizar", onPress: onRetry }}
      description="Esta sucursal todavía no tiene zonas ni mesas configuradas. El plano se administra desde la web."
      title="Sin zonas configuradas"
    />;
  }

  const summary = summarizeTableOccupancy(layout.value, board);

  const header = <View style={styles.boardHeader}>
    {boardFailed
      ? <Banner
        action={{ label: "Reintentar", onPress: onRetryBoard }}
        compact
        message="No se pudo consultar la ocupación."
        title="Ocupación no disponible"
        tone="warning"
      />
      : board === undefined
        ? <LoadingBlock compact label="Consultando ocupación…" />
        : <View style={styles.summaryStrip}>
          <View style={styles.summaryBadges}>
            <Badge label={`${summary.total} ${summary.total === 1 ? "mesa" : "mesas"}`} tone="neutral" />
            <Badge dot label={`Libres: ${summary.free}`} tone="success" />
            <Badge dot label={`Ocupadas: ${summary.occupied}`} tone="brand" />
            {summary.unknown > 0 ? <Badge label={`Sin estado: ${summary.unknown}`} tone="neutral" /> : null}
          </View>
          <Caption>Ocupación consultada en el servidor.</Caption>
        </View>}
  </View>;

  return <FlatList
    accessibilityLabel="Zonas y mesas de la sucursal"
    contentContainerStyle={styles.list}
    data={layout.value.zones}
    keyExtractor={(zone) => zone.zoneId}
    ListHeaderComponent={header}
    renderItem={({ item }) => <ZoneSection
      board={board}
      columns={columns}
      onSelectTable={onSelectTable}
      selectedTableId={selectedTableId}
      zone={item}
    />}
  />;
}

function ZoneSection({ board, columns, onSelectTable, selectedTableId, zone }: {
  readonly board: TableBoardV1 | undefined;
  readonly columns: number;
  readonly onSelectTable: (table: DiningTableV1) => void;
  readonly selectedTableId: string | undefined;
  readonly zone: DiningLayoutZoneV1;
}): React.JSX.Element {
  return <View style={styles.zone}>
    <SectionHeader
      badge={zone.tables.length === 1 ? "1 mesa" : `${zone.tables.length} mesas`}
      title={zone.name}
    />
    {zone.tables.length === 0
      ? <Body tone="muted">Esta zona no tiene mesas.</Body>
      : <View style={styles.tables}>
        {zone.tables.map((table) => <View key={table.tableId} style={[styles.tableSlot, { width: `${100 / columns}%` }]}>
          <TableButton
            occupancy={board?.tables.find((entry) => entry.tableId === table.tableId)?.status}
            onSelect={onSelectTable}
            selected={selectedTableId === table.tableId}
            table={table}
            zoneName={zone.name}
          />
        </View>)}
      </View>}
  </View>;
}

function TableButton({ occupancy, onSelect, selected, table, zoneName }: {
  readonly occupancy: "free" | "occupied" | undefined;
  readonly onSelect: (table: DiningTableV1) => void;
  readonly selected: boolean;
  readonly table: DiningTableV1;
  readonly zoneName: string;
}): React.JSX.Element {
  const focus = useFocusRing();
  const capacity = table.capacity === 1 ? "1 persona" : `${table.capacity} personas`;
  const accentStripe = occupancy === "free"
    ? colors.success
    : occupancy === "occupied"
      ? colors.brand
      : colors.borderStrong;
  const occupancyLabel = occupancy === "free"
    ? "Libre"
    : occupancy === "occupied"
      ? "Ocupada"
      : "Ocupación desconocida";
  const occupancyTone = occupancy === "free"
    ? "success"
    : occupancy === "occupied"
      ? "brand"
      : "neutral";

  return <Pressable
    accessibilityHint="Abre el borrador de comanda de esta mesa en este dispositivo"
    accessibilityLabel={`${zoneName}, ${table.name}, ${capacity}`}
    accessibilityRole="button"
    accessibilityState={{ selected }}
    onPress={() => { onSelect(table); }}
    {...focus.handlers}
    style={(pressState) => [
      styles.table,
      { borderTopColor: accentStripe },
      selected && styles.tableSelected,
      pressState.pressed && styles.tablePressed,
      focus.focused && styles.tableFocused,
    ]}
  >
    <View style={styles.tableTop}>
      <Subheading numberOfLines={2} style={styles.tableName}>{table.name}</Subheading>
      <Badge dot={occupancy !== undefined} label={occupancyLabel} tone={occupancyTone} />
    </View>
    <View style={styles.tableMeta}>
      <Caption numberOfLines={1}>{`${capacity} · ${SHAPES[table.shape]}`}</Caption>
    </View>
    <View style={styles.tableFooter}>
      <Text style={[styles.tableAction, selected && styles.tableActionSelected]}>
        {selected ? "Abierta" : "Comanda ›"}
      </Text>
    </View>
  </Pressable>;
}

const styles = StyleSheet.create({
  boardHeader: { marginBottom: spacing.xs },
  list: { gap: spacing.lg, paddingBottom: spacing.xl },
  summaryBadges: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs + 2 },
  summaryStrip: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.card,
    borderWidth: 1,
    gap: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    ...elevation.sm,
  },
  table: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.card,
    borderTopWidth: 4,
    borderWidth: 1,
    flexGrow: 1,
    gap: spacing.sm,
    justifyContent: "space-between",
    minHeight: touchTarget.large + 68,
    padding: spacing.sm + 4,
    ...elevation.sm,
  },
  tableAction: { ...typography.label, color: colors.brandDark, fontWeight: "700" },
  tableActionSelected: { color: colors.accent },
  tableFocused: { borderColor: colors.focus, borderWidth: states.focusBorderWidth },
  tableFooter: {
    alignItems: "center",
    borderTopColor: colors.surfaceMuted,
    borderTopWidth: 1,
    flexDirection: "row",
    justifyContent: "flex-end",
    paddingTop: spacing.xs + 2,
  },
  tableMeta: { gap: spacing.xxs },
  tableName: { flexShrink: 1 },
  tablePressed: { backgroundColor: colors.surfacePressed },
  tableSelected: { borderColor: colors.accent, borderWidth: 2 },
  tableSlot: { flexDirection: "column", padding: spacing.xs },
  tableTop: { alignItems: "flex-start", gap: spacing.xs },
  tables: { flexDirection: "row", flexWrap: "wrap", marginHorizontal: -spacing.xs },
  zone: { gap: spacing.sm },
});
