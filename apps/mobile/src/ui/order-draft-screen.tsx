import { Fragment } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ViewStyle,
} from "react-native";
import type {
  ActiveTableOrderListV2,
  ActiveTableOrderSummaryV2,
  DiningTableV1,
  MenuCatalogStateV1,
  MenuCatalogV1,
  MenuModifierGroupV1,
  MenuProductV1,
  SimplePaymentMethodV1,
} from "@super-restaurant/shared-types";

import type { openRegisters } from "../register-selection.js";
import { renderMinorAmount } from "../money.js";
import {
  canSubmitMobilePayment,
  failureMessage,
  paymentFailureMessage,
  paymentMethodLabel,
  type MobilePaymentFields,
  type MobilePaymentState,
  type MobileResource,
} from "../mobile-state.js";
import { ActiveOrdersPanel, type ActiveOrdersRealtimeConfig } from "./active-orders-panel.js";
import {
  DRAFT_MAX_GROUPS,
  DRAFT_MAX_NOTE_LENGTH,
  DRAFT_MAX_QUANTITY,
  DRAFT_MIN_QUANTITY,
  activeProductGroups,
  draftLineIssues,
  findOption,
  findProduct,
  orderableCategories,
  orderableGroups,
  orderableProducts,
  orderDraftFailureMessage,
  orderDraftHasContent,
  remainingOptionCapacity,
  selectedGroupQuantity,
  selectedOptionQuantity,
  type OrderDraftConfirmation,
  type OrderDraftEvent,
  type OrderDraftLine,
  type OrderDraftState,
} from "../order-draft.js";
import {
  Badge,
  Banner,
  Body,
  Button,
  Caption,
  Card,
  Chip,
  Divider,
  EmptyState,
  Field,
  Heading,
  Label,
  LoadingBlock,
  Overline,
  PriceText,
  SectionHeader,
  SegmentedControl,
  Stepper,
  Subheading,
  Title,
  useFocusRing,
} from "./components.js";
import {
  orderDraftColumnsMinHeight,
  orderDraftLayout,
  orderDraftPaneBox,
  paneOwnsScroller,
  screenOwnsScroller,
  type OrderDraftLayout,
} from "./order-draft-layout.js";
import { colors, elevation, radius, spacing, states, touchTarget, typography } from "./theme.js";

/**
 * Visual composer for one table's draft.
 *
 * Everything on this screen is local to the device. It reads the published
 * catalog, offers the products, modifiers and quantities the contract allows,
 * and hands the finished draft to `onSubmit`. It does not create an order, does
 * not read an active one, and adds up nothing: the only amounts shown are the
 * unit prices the catalog delivered, each with the currency it carries.
 */
export function OrderDraftScreen({
  activeOrders,
  selectedOrderId, onSelectOrder, onSendKitchen, kitchenState,
  category,
  draft,
  menu,
  onBackToTables,
  onCategorySelected,
  onCollectOrder,
  onEvent,
  onPaymentClose,
  onPaymentFieldChange,
  onPaymentRetry,
  onPaymentSubmit,
  onRetryActiveOrders,
  onRetryMenu,
  onSubmit,
  offline,
  offlineCash,
  cashBlockedNotice,
  payment,
  registers, registerId, onRegisterSelect, onRegisterRetry,
  realtime,
  sentMessage,
  syncNotice,
  table,
  zoneName,
}: {
  /** What the server already holds for this table; never recalculated here. */
  readonly activeOrders: MobileResource<ActiveTableOrderListV2>;
  readonly selectedOrderId: string | undefined;
  readonly onSelectOrder: (orderId: string | undefined) => void;
  readonly onSendKitchen: (order: ActiveTableOrderSummaryV2) => void;
  readonly kitchenState: "idle" | "sending" | "failed";
  readonly category: string | undefined;
  readonly draft: OrderDraftState;
  readonly menu: MobileResource<MenuCatalogStateV1>;
  readonly onBackToTables: () => void;
  readonly onCategorySelected: (categoryId: string) => void;
  readonly onCollectOrder: (orderId: string) => void;
  readonly onEvent: (event: OrderDraftEvent) => void;
  readonly onPaymentClose: () => void;
  readonly onPaymentFieldChange: (patch: Partial<MobilePaymentFields>) => void;
  readonly onPaymentRetry: () => void;
  readonly onPaymentSubmit: () => void;
  readonly onRetryActiveOrders: () => void;
  readonly onRetryMenu: () => void;
  readonly onSubmit: () => void;
  /**
   * Offline order capture. Present only while the device has no connection.
   * When `canQueue` is false the matrix refused the operation and `message`
   * explains why; there is no button in that case.
   */
  readonly offline?: {
    readonly canQueue: boolean;
    readonly message: string;
    readonly onQueue: () => void;
    readonly queued: boolean;
  } | undefined;
  /** Offline cash collection, present only while the device has no connection. */
  readonly offlineCash?: {
    readonly allowed: boolean;
    readonly busy: boolean;
    readonly message: string;
    readonly onQueue: () => void;
  } | undefined;
  /** Non-network block: sync is blocked, so a collection has to wait. */
  readonly cashBlockedNotice?: string | undefined;
  readonly payment: MobilePaymentState;
  readonly registers: { readonly status: "loading" | "failed" | "ready"; readonly entries: ReturnType<typeof openRegisters> };
  readonly registerId: string | undefined;
  readonly onRegisterSelect: (id: string) => void;
  readonly onRegisterRetry: () => void;
  readonly realtime?: ActiveOrdersRealtimeConfig | undefined;
  /** Message shown after a successful submit; overridden for an offline queue. */
  readonly sentMessage?: string | undefined;
  /** Result of an offline action (queued or refused) shown as a banner. */
  readonly syncNotice?: string | undefined;
  readonly table: DiningTableV1;
  readonly zoneName: string;
}): React.JSX.Element {
  const { width } = useWindowDimensions();
  const layout = orderDraftLayout(width);
  const catalog = menu.value?.catalog ?? null;
  const busy = draft.submission.status === "sending";
  const hasContent = orderDraftHasContent(draft);

  const head = <View style={styles.headWrap}>
    <Card padding="sm" style={styles.tableHeaderCard}>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Overline>{zoneName}</Overline>
          <View style={styles.tableHeadingRow}>
            <Heading numberOfLines={1}>{table.name}</Heading>
            <Badge
              label={table.capacity === 1 ? "1 persona" : `${table.capacity} personas`}
              tone="neutral"
            />
          </View>
          <Caption>Borrador local, sin orden creada</Caption>
        </View>
        <View style={styles.headerActions}>
          <Button
            accessibilityHint={hasContent
              ? "Pide confirmación dentro de la pantalla: volver al plano descarta este borrador"
              : "Vuelve al plano de mesas; no hay nada compuesto que perder"}
            disabled={busy}
            label="Volver a mesas"
            onPress={onBackToTables}
            size="sm"
            variant="secondary"
          />
          <Button
            accessibilityHint="Pide confirmación dentro de la pantalla antes de vaciar el borrador y seguir en esta mesa"
            disabled={busy || !hasContent}
            label="Descartar borrador"
            onPress={() => { onEvent({ intent: "discardDraft", type: "confirmationRequested" }); }}
            size="sm"
            variant="dangerOutline"
          />
        </View>
      </View>
    </Card>

    <Banner
      compact
      message={"Los importes provienen del catálogo publicado y son unitarios. Este dispositivo no calcula subtotales, "
        + "impuestos, descuentos, propinas ni total. Las órdenes activas se muestran aparte, tal como las entrega el servidor."}
      tone="info"
    />

    {draft.pendingConfirmation === undefined
      ? null
      : <DraftLossConfirmation
        composing={draft.composer !== undefined}
        intent={draft.pendingConfirmation}
        lineCount={draft.lines.length}
        onCancel={() => { onEvent({ type: "confirmationCancelled" }); }}
        onConfirm={() => { onEvent({ type: "confirmationConfirmed" }); }}
      />}
  </View>;

  const catalogPane = <CatalogPane
    busy={busy}
    category={category}
    catalog={catalog}
    draft={draft}
    layout={layout}
    menu={menu}
    onCategorySelected={onCategorySelected}
    onEvent={onEvent}
    onRetryMenu={onRetryMenu}
  />;
  const draftPane = <DraftPane
    activeOrders={activeOrders}
    selectedOrderId={selectedOrderId}
    onSelectOrder={onSelectOrder}
    onSendKitchen={onSendKitchen}
    kitchenState={kitchenState}
    catalog={catalog}
    draft={draft}
    layout={layout}
    onCollectOrder={onCollectOrder}
    onEvent={onEvent}
    onPaymentClose={onPaymentClose}
    onPaymentFieldChange={onPaymentFieldChange}
    onPaymentRetry={onPaymentRetry}
    onPaymentSubmit={onPaymentSubmit}
    onRetryActiveOrders={onRetryActiveOrders}
    onSubmit={onSubmit}
    offline={offline}
    offlineCash={offlineCash}
    cashBlockedNotice={cashBlockedNotice}
    payment={payment}
    registers={registers}
    registerId={registerId}
    onRegisterSelect={onRegisterSelect}
    onRegisterRetry={onRegisterRetry}
    realtime={realtime}
    sentMessage={sentMessage}
    syncNotice={syncNotice}
  />;

  // On a phone the header and the notice already claim most of the column, so
  // two panes flexing over what is left get a few pixels each and the catalog
  // ends up under the draft. The screen scrolls instead, and both panes keep
  // the height their content needs.
  if (screenOwnsScroller(layout)) {
    return <ScrollView contentContainerStyle={styles.stack} style={styles.screen}>
      {head}
      {catalogPane}
      {draftPane}
    </ScrollView>;
  }

  // The header can take most of a short tablet viewport, so the screen scrolls
  // as a whole and the columns keep a useful minimum height instead of
  // collapsing to what is left; each column still scrolls its own list.
  return <ScrollView contentContainerStyle={styles.columnsScreen} style={styles.screen}>
    {head}
    <View style={styles.columnsWide}>
      <View style={styles.column}>{catalogPane}</View>
      <View style={styles.column}>{draftPane}</View>
    </View>
  </ScrollView>;
}

/** The pane box for one arrangement: a flex share only where there is one. */
function paneStyle(layout: OrderDraftLayout): ViewStyle {
  return layout === "columns" ? styles.pane : styles.paneStacked;
}

/**
 * The scrolling region of a pane. Where the pane owns the scroller it is a
 * real `ScrollView`; where the screen owns it this is a plain box, because a
 * scroller nested in an auto-height parent resolves to zero height and hides
 * its own rows behind whatever follows.
 */
function PaneList({ children, layout }: {
  readonly children: React.ReactNode;
  readonly layout: OrderDraftLayout;
}): React.JSX.Element {
  return paneOwnsScroller(layout)
    ? <ScrollView contentContainerStyle={styles.paneContent} style={styles.paneScroll}>{children}</ScrollView>
    : <View style={styles.paneContent}>{children}</View>;
}

/** Catalog side: categories, products, and the configurator of one product. */
function CatalogPane({ busy, category, catalog, draft, layout, menu, onCategorySelected, onEvent, onRetryMenu }: {
  readonly busy: boolean;
  readonly category: string | undefined;
  readonly catalog: MenuCatalogV1 | null;
  readonly draft: OrderDraftState;
  readonly layout: OrderDraftLayout;
  readonly menu: MobileResource<MenuCatalogStateV1>;
  readonly onCategorySelected: (categoryId: string) => void;
  readonly onEvent: (event: OrderDraftEvent) => void;
  readonly onRetryMenu: () => void;
}): React.JSX.Element {
  if (menu.status === "idle" || menu.status === "loading") {
    return <LoadingBlock label="Cargando el menú publicado…" />;
  }
  if (menu.status === "failed" || menu.value === undefined) {
    return <EmptyState
      action={{ label: "Reintentar", onPress: onRetryMenu }}
      description={failureMessage(menu.failure ?? "unavailable")}
      title="No se pudo cargar el menú"
      tone="error"
    />;
  }
  if (catalog === null) {
    return <EmptyState
      action={{ label: "Actualizar", onPress: onRetryMenu }}
      description="Esta sucursal todavía no tiene un catálogo publicado, así que no hay productos que comandar."
      title="Sin menú publicado"
    />;
  }

  const categories = orderableCategories(catalog);
  if (categories.length === 0) {
    return <EmptyState
      action={{ label: "Actualizar", onPress: onRetryMenu }}
      description="El catálogo publicado no tiene productos activos en ninguna categoría."
      title="Sin productos disponibles"
    />;
  }

  const composer = draft.composer;
  if (composer !== undefined) {
    const product = findProduct(catalog, composer.productId);
    if (product === undefined) {
      return <EmptyState
        action={{ label: "Volver al catálogo", onPress: () => { onEvent({ type: "composerClosed" }); } }}
        description="El catálogo publicado ya no incluye este producto. Elige otro."
        title="Producto no disponible"
      />;
    }
    return <ProductComposer catalog={catalog} draft={draft} layout={layout} onEvent={onEvent} product={product} />;
  }

  const selected = categories.find((entry) => entry.categoryId === category) ?? categories[0];
  const products = selected === undefined ? [] : orderableProducts(catalog, selected.categoryId);

  return <View style={paneStyle(layout)}>
    <SectionHeader badge={`${products.length}`} title="Catálogo" />
    <View accessibilityRole="tablist" style={styles.chips}>
      {categories.map((entry) => <Chip
        key={entry.categoryId}
        label={entry.name}
        onPress={() => { onCategorySelected(entry.categoryId); }}
        selected={entry.categoryId === selected?.categoryId}
      />)}
    </View>
    <PaneList layout={layout}>
      {products.map((product) => <ProductRow
        busy={busy}
        currency={catalog.currency}
        key={product.productId}
        onPress={() => { onEvent({ productId: product.productId, type: "productOpened" }); }}
        product={product}
      />)}
    </PaneList>
  </View>;
}

function ProductRow({ busy, currency, onPress, product }: {
  readonly busy: boolean;
  readonly currency: string;
  readonly onPress: () => void;
  readonly product: MenuProductV1;
}): React.JSX.Element {
  const focus = useFocusRing();
  return <Pressable
    accessibilityHint="Abre la configuración de cantidad y modificadores"
    accessibilityLabel={`${product.name}, ${renderMinorAmount(product.unitPriceMinor, currency)}`}
    accessibilityRole="button"
    accessibilityState={{ disabled: busy }}
    disabled={busy}
    onPress={onPress}
    {...focus.handlers}
    style={(pressState) => [
      styles.row,
      pressState.pressed && !busy && styles.rowPressed,
      focus.focused && styles.rowFocused,
      busy && styles.inactive,
    ]}
  >
    <View style={styles.rowText}>
      <Subheading numberOfLines={2}>{product.name}</Subheading>
      <View style={styles.productMeta}>
        <PriceText tone="brand">{renderMinorAmount(product.unitPriceMinor, currency)}</PriceText>
        <Caption>{`· ${product.unit}`}</Caption>
      </View>
    </View>
    <View style={styles.addPill}>
      <Text style={styles.rowAction}>+ Agregar</Text>
    </View>
  </Pressable>;
}

/** Quantity and modifiers of one product, bounded by what the contract allows. */
function ProductComposer({ catalog, draft, layout, onEvent, product }: {
  readonly catalog: MenuCatalogV1;
  readonly draft: OrderDraftState;
  readonly layout: OrderDraftLayout;
  readonly onEvent: (event: OrderDraftEvent) => void;
  readonly product: MenuProductV1;
}): React.JSX.Element {
  const composer = draft.composer;
  if (composer === undefined) return <View />;
  // Rendered from the bounded list, judged by the same fail-closed check the
  // hand-over uses. If the catalog requires something this screen cannot show,
  // the operator is told here rather than after a rejected send.
  const groups = orderableGroups(catalog, product.productId);
  const hidden = activeProductGroups(catalog, product.productId).length - groups.length;
  const issues = draftLineIssues(catalog, composer);
  const editing = composer.replacingLineId !== undefined;

  return <View style={paneStyle(layout)}>
    <PaneList layout={layout}>
      <Card accentColor={colors.brand} variant="elevated">
        <View style={styles.composerHeader}>
          <View style={styles.composerTitleWrap}>
            <Overline>{editing ? "EDITAR LÍNEA" : "CONFIGURAR PLATILLO"}</Overline>
            <Title>{editing ? `Editar ${product.name}` : product.name}</Title>
            <PriceText tone="brand">{`Unitario: ${renderMinorAmount(product.unitPriceMinor, catalog.currency)}`}</PriceText>
          </View>
        </View>

        <Divider />

        <View style={styles.quantityRow}>
          <View style={styles.rowText}>
            <Label>Cantidad</Label>
            <Caption>{`Unidad: ${product.unit}`}</Caption>
          </View>
          <Stepper
            decreaseHint="Resta una unidad al producto"
            increaseHint="Suma una unidad al producto"
            label="Cantidad"
            max={DRAFT_MAX_QUANTITY}
            min={DRAFT_MIN_QUANTITY}
            onStep={(delta) => { onEvent({ delta, type: "composerQuantityStepped" }); }}
            value={composer.quantity}
          />
        </View>

        {groups.length === 0
          ? <Caption>Este producto no publica modificadores.</Caption>
          : groups.map((group) => <ModifierGroup
            currency={catalog.currency}
            group={group}
            key={group.groupId}
            onEvent={onEvent}
            selections={composer.modifierGroups}
          />)}

        {hidden > 0
          ? <Banner
            compact
            message={`El catálogo publica ${hidden === 1 ? "1 grupo más" : `${hidden} grupos más`} de los que una comanda `
              + `admite; esta pantalla muestra los primeros ${DRAFT_MAX_GROUPS}.`}
            tone="warning"
          />
          : null}

        <View style={styles.group}>
          <Field
            helperText={(composer.note ?? "").length > 0
              ? `${(composer.note ?? "").trim().length}/${DRAFT_MAX_NOTE_LENGTH} caracteres`
              : "Indicaciones especiales para la estación."}
            label="Nota de cocina (opcional)"
            maxLength={DRAFT_MAX_NOTE_LENGTH}
            onChangeText={(note) => { onEvent({ note, type: "composerNoteSet" }); }}
            placeholder="Ej. sin cebolla, salsa aparte"
            value={composer.note ?? ""}
          />
        </View>

        {issues.length === 0
          ? null
          : <View accessibilityLiveRegion="polite" style={styles.issues}>
            {issues.map((issue) => <Banner compact key={issue} message={issue} tone="warning" />)}
          </View>}

        <View style={styles.composerActions}>
          <Button
            disabled={issues.length > 0}
            fullWidth
            label={editing ? "Guardar línea" : "Agregar al borrador"}
            onPress={() => { onEvent({ type: "composerCommitted" }); }}
            size="lg"
            variant="primary"
          />
          <Button
            fullWidth
            label="Cancelar"
            onPress={() => { onEvent({ type: "composerClosed" }); }}
            size="md"
            variant="secondary"
          />
        </View>
      </Card>
    </PaneList>
  </View>;
}

function ModifierGroup({ currency, group, onEvent, selections }: {
  readonly currency: string;
  readonly group: MenuModifierGroupV1;
  readonly onEvent: (event: OrderDraftEvent) => void;
  readonly selections: readonly import("@super-restaurant/shared-types").ModifierGroupSelectionV1[];
}): React.JSX.Element {
  const chosen = selectedGroupQuantity(selections, group.groupId);
  const satisfied = chosen >= group.minimumQuantity;
  return <View style={styles.modifierBox}>
    <View style={styles.modifierHeader}>
      <Subheading>{group.name}</Subheading>
      <Badge
        label={group.minimumQuantity > 0
          ? satisfied ? `Listo (${chosen}/${group.maximumQuantity})` : `Obligatorio (${chosen}/${group.minimumQuantity})`
          : `Opcional (${chosen}/${group.maximumQuantity})`}
        tone={group.minimumQuantity > 0 ? (satisfied ? "success" : "warning") : "neutral"}
      />
    </View>
    <Caption>
      {`Elige de ${group.minimumQuantity} a ${group.maximumQuantity} · elegidas ${chosen}`}
    </Caption>
    {group.options.length === 0
      ? <Caption>Este grupo no tiene opciones activas.</Caption>
      : group.options.map((option) => {
        const quantity = selectedOptionQuantity(selections, group.groupId, option.optionId);
        const capacity = remainingOptionCapacity(group, option, selections);
        return <View key={option.optionId} style={styles.option}>
          <View style={styles.rowText}>
            <Body style={styles.optionLabel}>{option.name}</Body>
            <Caption>{`Unitario: ${renderMinorAmount(option.unitPriceMinor, currency)}`}</Caption>
          </View>
          <Stepper
            decreaseHint={`Quita una unidad de ${option.name}`}
            disableIncrease={capacity === 0}
            increaseHint={`Agrega una unidad de ${option.name}`}
            label={option.name}
            max={quantity + capacity}
            min={0}
            onStep={(delta) => {
              onEvent({
                delta,
                groupId: group.groupId,
                maximum: quantity + capacity,
                optionId: option.optionId,
                type: "composerOptionStepped",
              });
            }}
            value={quantity}
          />
        </View>;
      })}
  </View>;
}

/**
 * Draft side: what the server already holds for this table, then the lines being
 * composed, then the single primary action. The two are kept visibly separate —
 * one is the server's, one is local and unsent — so nothing suggests the draft
 * is part of an order until it has been accepted.
 */
function DraftPane({
  activeOrders,
  selectedOrderId, onSelectOrder, onSendKitchen, kitchenState,
  catalog,
  draft,
  layout,
  onCollectOrder,
  onEvent,
  onPaymentClose,
  onPaymentFieldChange,
  onPaymentRetry,
  onPaymentSubmit,
  onRetryActiveOrders,
  onSubmit,
  offline,
  offlineCash,
  cashBlockedNotice,
  payment,
  registers, registerId, onRegisterSelect, onRegisterRetry,
  realtime,
  sentMessage,
  syncNotice,
}: {
  readonly activeOrders: MobileResource<ActiveTableOrderListV2>;
  readonly selectedOrderId: string | undefined;
  readonly onSelectOrder: (orderId: string | undefined) => void;
  readonly onSendKitchen: (order: ActiveTableOrderSummaryV2) => void;
  readonly kitchenState: "idle" | "sending" | "failed";
  readonly catalog: MenuCatalogV1 | null;
  readonly draft: OrderDraftState;
  readonly layout: OrderDraftLayout;
  readonly onCollectOrder: (orderId: string) => void;
  readonly onEvent: (event: OrderDraftEvent) => void;
  readonly onPaymentClose: () => void;
  readonly onPaymentFieldChange: (patch: Partial<MobilePaymentFields>) => void;
  readonly onPaymentRetry: () => void;
  readonly onPaymentSubmit: () => void;
  readonly onRetryActiveOrders: () => void;
  readonly onSubmit: () => void;
  readonly offline?: {
    readonly canQueue: boolean;
    readonly message: string;
    readonly onQueue: () => void;
    readonly queued: boolean;
  } | undefined;
  readonly offlineCash?: {
    readonly allowed: boolean;
    readonly busy: boolean;
    readonly message: string;
    readonly onQueue: () => void;
  } | undefined;
  /** Non-network block: sync is blocked, so a collection has to wait. */
  readonly cashBlockedNotice?: string | undefined;
  readonly payment: MobilePaymentState;
  readonly registers: { readonly status: "loading" | "failed" | "ready"; readonly entries: ReturnType<typeof openRegisters> };
  readonly registerId: string | undefined;
  readonly onRegisterSelect: (id: string) => void;
  readonly onRegisterRetry: () => void;
  readonly realtime?: ActiveOrdersRealtimeConfig | undefined;
  readonly sentMessage?: string | undefined;
  readonly syncNotice?: string | undefined;
}): React.JSX.Element {
  const busy = draft.submission.status === "sending";
  return <View style={paneStyle(layout)}>
    <ActiveOrdersPanel
      activeOrders={activeOrders}
      selectedOrderId={selectedOrderId}
      onSelectOrder={busy ? undefined : onSelectOrder}
      onSendKitchen={onSendKitchen}
      kitchenBusy={busy || kitchenState === "sending"}
      collectingOrderId={payment.orderId}
      onCollectOrder={onCollectOrder}
      onRetry={onRetryActiveOrders}
      realtime={realtime}
    />

    {kitchenState === "failed" ? <Banner message="No se confirmó el envío a cocina. Reintenta sin cambiar la orden." tone="error" /> : null}

    {payment.orderId === undefined
      ? null
      : <PaymentCollectionCard
        onClose={onPaymentClose}
        onFieldChange={onPaymentFieldChange}
        onRetry={onPaymentRetry}
        onSubmit={onPaymentSubmit}
        offlineCash={offlineCash}
        cashBlockedNotice={cashBlockedNotice}
        payment={payment}
        registers={registers}
        registerId={registerId}
        onRegisterSelect={onRegisterSelect}
        onRegisterRetry={onRegisterRetry}
      />}

    <SectionHeader
      badge={draft.lines.length === 1 ? "1 línea" : `${draft.lines.length} líneas`}
      subtitle={selectedOrderId === undefined
        ? "Las líneas se guardarán en una orden nueva."
        : `Agregar a orden ${selectedOrderId.slice(0, 8)}`}
      title="Borrador"
    />

    {draft.submission.status === "sending" ? <LoadingBlock compact label="Enviando la comanda…" /> : null}
    {draft.submission.status === "sent"
      ? <Banner
        message={sentMessage ?? "Las líneas se guardaron en la orden. Envía los pendientes a cocina desde la tarjeta de la orden."}
        tone="success"
      />
      : null}
    {draft.submission.status === "failed" && draft.submission.failure !== undefined
      ? <Banner message={orderDraftFailureMessage(draft.submission.failure)} tone="error" />
      : null}

    {draft.lines.length === 0
      ? <EmptyState
        description="Elige un producto del catálogo para empezar la comanda de esta mesa."
        title={draft.submission.status === "sent" ? "Sin líneas pendientes" : "Borrador vacío"}
      />
      : <PaneList layout={layout}>
        {draft.lines.map((line) => <DraftLineCard
          busy={busy}
          catalog={catalog}
          key={line.draftLineId}
          line={line}
          onEvent={onEvent}
        />)}
      </PaneList>}

    {syncNotice === undefined ? null : <Banner compact message={syncNotice} tone="info" />}
    {offline === undefined
      ? null
      : <Banner compact message={offline.message} tone={offline.canQueue ? "warning" : "error"} />}

    {offline === undefined
      ? <Button
        accessibilityHint="Guarda las líneas en la orden seleccionada o crea una nueva"
        busy={busy}
        disabled={draft.lines.length === 0 || draft.composer !== undefined}
        fullWidth
        label="Guardar líneas en orden"
        onPress={onSubmit}
        size="lg"
        variant="primary"
      />
      : offline.canQueue
        ? <Button
          accessibilityHint="Guarda el pedido en este dispositivo; se enviará al servidor cuando vuelva la conexión"
          disabled={offline.queued || draft.lines.length === 0 || draft.composer !== undefined}
          fullWidth
          label={offline.queued ? "Guardado en este dispositivo" : "Guardar pedido sin conexión"}
          onPress={offline.onQueue}
          size="lg"
          variant="primary"
        />
        : null}
  </View>;
}

function DraftLineCard({ busy, catalog, line, onEvent }: {
  readonly busy: boolean;
  readonly catalog: MenuCatalogV1 | null;
  readonly line: OrderDraftLine;
  readonly onEvent: (event: OrderDraftEvent) => void;
}): React.JSX.Element {
  const product = catalog === null ? undefined : findProduct(catalog, line.productId);
  // Name lookup, not a render list: resolve against every active group so a
  // selection past the presentation cap still shows its real name.
  const groups = catalog === null ? [] : activeProductGroups(catalog, line.productId);
  return <Card accentColor={colors.brand} padding="sm">
    <View style={styles.draftLineHeader}>
      <View style={styles.draftQtyPill}>
        <Text style={styles.draftQtyText}>{`${line.quantity}×`}</Text>
      </View>
      <View style={styles.rowText}>
        <Subheading numberOfLines={2}>{product?.name ?? "Producto no disponible"}</Subheading>
        {product === undefined || catalog === null
          ? <Caption tone="danger">El catálogo publicado ya no incluye este producto; edítalo o elimínalo.</Caption>
          : <Caption>{`Unitario: ${renderMinorAmount(product.unitPriceMinor, catalog.currency)}`}</Caption>}
      </View>
    </View>

    {line.modifierGroups.map((selection) => {
      const group = groups.find((candidate) => candidate.groupId === selection.groupId);
      return <Fragment key={selection.groupId}>
        {selection.selections.map((option) => {
          const catalogOption = group === undefined ? undefined : findOption(group, option.optionId);
          return <Caption key={option.optionId}>
            {`• ${option.quantity} × ${catalogOption?.name ?? "Opción no disponible"}`}
            {catalogOption === undefined || catalog === null
              ? ""
              : ` — ${renderMinorAmount(catalogOption.unitPriceMinor, catalog.currency)}`}
          </Caption>;
        })}
      </Fragment>;
    })}

    {line.note === undefined ? null : <View style={styles.notePill}>
      <Caption style={styles.noteText}>{`Nota: ${line.note}`}</Caption>
    </View>}

    <View style={styles.lineActions}>
      <Button
        disabled={busy}
        label="Editar"
        onPress={() => { onEvent({ draftLineId: line.draftLineId, type: "lineEditRequested" }); }}
        size="sm"
        variant="secondary"
      />
      <Button
        disabled={busy}
        label="Eliminar"
        onPress={() => { onEvent({ draftLineId: line.draftLineId, type: "lineRemoved" }); }}
        size="sm"
        variant="dangerOutline"
      />
    </View>
  </Card>;
}

const PAYMENT_METHODS: readonly SimplePaymentMethodV1[] = Object.freeze(["cash", "card_manual", "transfer"]);

function PaymentCollectionCard({ onClose, onFieldChange, onRetry, onSubmit, offlineCash, cashBlockedNotice, payment, registers, registerId, onRegisterSelect, onRegisterRetry }: {
  readonly registers: { readonly status: "loading" | "failed" | "ready"; readonly entries: ReturnType<typeof openRegisters> };
  readonly registerId: string | undefined;
  readonly onRegisterSelect: (id: string) => void;
  readonly onRegisterRetry: () => void;
  readonly onClose: () => void;
  readonly onFieldChange: (patch: Partial<MobilePaymentFields>) => void;
  readonly onRetry: () => void;
  readonly onSubmit: () => void;
  readonly offlineCash?: {
    readonly allowed: boolean;
    readonly busy: boolean;
    readonly message: string;
    readonly onQueue: () => void;
  } | undefined;
  /** Non-network block: sync is blocked, so a collection has to wait. */
  readonly cashBlockedNotice?: string | undefined;
  readonly payment: MobilePaymentState;
}): React.JSX.Element {
  const busy = payment.submission.status === "sending";
  const checkout = payment.checkout.value;
  const quote = payment.quote.value;
  const receipt = payment.submission.receipt;
  return <Card accentColor={colors.accent} variant="elevated">
    <View style={styles.paymentHeader}>
      <View style={styles.rowText}>
        <Overline>COBRO EN CAJA</Overline>
        <Title>{`Orden ${(payment.orderId ?? "").slice(0, 8)}`}</Title>
      </View>
      <Button disabled={busy} label="Cerrar" onPress={onClose} size="sm" variant="secondary" />
    </View>

    {registers.status === "loading" ? <LoadingBlock compact label="Consultando cajas abiertas..." />
      : registers.status === "failed" ? <EmptyState
        action={{ label: "Reintentar", onPress: onRegisterRetry }}
        description="No fue posible obtener las cajas autorizadas. Solicita acceso al reporte a un supervisor."
        title="No se pudieron consultar las cajas"
        tone="error"
      />
      : registers.entries.length === 0 ? <Banner compact message="No se encontraron cajas abiertas en este turno." tone="warning" />
      : <View style={styles.group}>
        <Label>Selecciona una caja abierta</Label>
        <View style={styles.registerList}>
          {registers.entries.map((entry) => <Button
            disabled={busy}
            key={entry.cashRegisterSessionId}
            label={`Caja ${entry.registerId.slice(0, 8)} - Cajero ${entry.cashierId.slice(0, 8)}`}
            onPress={() => { onRegisterSelect(entry.registerId); }}
            size="sm"
            variant={registerId === entry.registerId ? "accent" : "secondary"}
          />)}
        </View>
      </View>}

    {registerId !== undefined && registers.status === "ready" && (payment.checkout.status === "idle" || payment.checkout.status === "loading"
      ? <LoadingBlock compact label="Consultando saldo y caja en el servidor…" />
      : payment.checkout.status === "failed" || checkout === undefined
        ? <EmptyState
          action={{ label: "Reintentar", onPress: onRetry }}
          description={paymentFailureMessage(payment.checkoutFailure ?? "unavailable")}
          title="No se pudo iniciar el cobro"
          tone="error"
        />
        : receipt !== undefined && payment.submission.status === "collected"
          ? <View style={styles.group}>
            <Banner
              message={`Cobro registrado (${paymentMethodLabel(receipt.method)}): ${renderMinorAmount(receipt.amountMinor, receipt.currency)}`
                + (receipt.tipMinor > 0 ? ` · Propina: ${renderMinorAmount(receipt.tipMinor, receipt.currency)}` : "")
                + (receipt.changeMinor !== null ? ` · Cambio: ${renderMinorAmount(receipt.changeMinor, receipt.currency)}` : "")
                + (receipt.transferReference !== null ? ` · Ref. ${receipt.transferReference}` : "")
                + (receipt.remainingBalanceMinor === 0 ? " · Cuenta liquidada." : ` · Saldo pendiente: ${renderMinorAmount(receipt.remainingBalanceMinor, receipt.currency)}.`)}
              title="Cobro confirmado"
              tone="success"
            />
            <View style={styles.lineActions}>
              {receipt.remainingBalanceMinor > 0
                ? <Button label="Cobrar saldo restante" onPress={onRetry} variant="primary" />
                : null}
              <Button label="Listo" onPress={onClose} variant="secondary" />
            </View>
          </View>
          : <View style={styles.group}>
            <Card padding="sm" variant="tinted">
              <Overline>SALDO PENDIENTE (SERVIDOR)</Overline>
              <Text style={styles.paymentTotal}>{renderMinorAmount(checkout.remainingBalanceMinor, checkout.currency)}</Text>
              <Caption>
                {`Total (servidor): ${renderMinorAmount(checkout.orderTotalMinor, checkout.currency)} · Pagado: ${renderMinorAmount(checkout.capturedAmountMinor, checkout.currency)}`}
              </Caption>
            </Card>

            <SegmentedControl
              accessibilityLabel="Método de pago"
              onChange={(method) => { onFieldChange({ method }); }}
              options={PAYMENT_METHODS.map((method) => ({ label: paymentMethodLabel(method), value: method }))}
              role="radiogroup"
              value={payment.method}
            />

            <Field
              editable={!busy}
              inputMode="decimal"
              label={`Importe a cobrar (${checkout.currency})`}
              onChangeText={(amountInput) => { onFieldChange({ amountInput }); }}
              placeholder="0.00"
              value={payment.amountInput}
            />

            {payment.method === "cash"
              ? <View style={styles.cashRow}>
                <Field
                  editable={!busy}
                  inputMode="decimal"
                  label={`Efectivo recibido (${checkout.currency})`}
                  onChangeText={(receivedInput) => { onFieldChange({ receivedInput }); }}
                  placeholder="0.00"
                  value={payment.receivedInput}
                />
                {payment.tipInput.trim() === "" && payment.amountInput.trim() !== ""
                  ? <Button
                    disabled={busy}
                    label="Monto exacto"
                    onPress={() => { onFieldChange({ receivedInput: payment.amountInput }); }}
                    size="sm"
                    variant="secondary"
                  />
                  : null}
              </View>
              : payment.method === "card_manual"
                ? <View style={styles.group}>
                  <Banner
                    compact
                    message="Registra solo una operación ya confirmada en terminal externa. No captures datos de tarjeta."
                    tone="info"
                  />
                  <Field
                    editable={!busy}
                    label="Proveedor de terminal"
                    maxLength={120}
                    onChangeText={(cardProvider) => { onFieldChange({ cardProvider }); }}
                    placeholder="Ej. Clip, BBVA, Mercado Pago"
                    value={payment.cardProvider}
                  />
                  <Field
                    editable={!busy}
                    label="Terminal"
                    maxLength={100}
                    onChangeText={(terminalId) => { onFieldChange({ terminalId }); }}
                    placeholder="Ej. Terminal 1"
                    value={payment.terminalId}
                  />
                  <Field
                    editable={!busy}
                    label="Referencia (mínimo 6 caracteres)"
                    maxLength={200}
                    onChangeText={(cardReference) => { onFieldChange({ cardReference }); }}
                    placeholder="Folio o autorización"
                    value={payment.cardReference}
                  />
                  <Chip
                    disabled={busy}
                    displayLabel={payment.cardExternalConfirmed ? "✓ Confirmado en terminal" : "Confirmado en terminal"}
                    label="Confirmado en terminal"
                    onPress={() => { onFieldChange({ cardExternalConfirmed: !payment.cardExternalConfirmed }); }}
                    role="checkbox"
                    selected={payment.cardExternalConfirmed}
                  />
                </View>
                : <View style={styles.group}>
                  <Banner compact message="Confirma que el depósito ya se acreditó. Sin cambio ni terminal." tone="info" />
                  <Field
                    editable={!busy}
                    label="Referencia bancaria (opcional)"
                    maxLength={64}
                    onChangeText={(transferReference) => { onFieldChange({ transferReference }); }}
                    placeholder="Clave de rastreo o folio"
                    value={payment.transferReference}
                  />
                </View>}

            <Field
              editable={!busy}
              inputMode="decimal"
              label={`Propina opcional (${checkout.currency})`}
              onChangeText={(tipInput) => { onFieldChange({ tipInput }); }}
              placeholder="0.00"
              value={payment.tipInput}
            />

            {payment.quote.status === "loading" ? <Caption>Consultando cambio y saldo en el servidor…</Caption> : null}
            {payment.quote.status === "ready" && quote !== undefined
              ? <Banner
                compact
                message={(quote.changeMinor !== null ? `Cambio (servidor): ${renderMinorAmount(quote.changeMinor, quote.currency)} · ` : "")
                  + `Saldo después (servidor): ${renderMinorAmount(quote.remainingAfterMinor, quote.currency)}`}
                tone="success"
              />
              : null}
            {payment.quote.status === "failed" && payment.quoteFailure !== undefined
              ? <Banner message={paymentFailureMessage(payment.quoteFailure)} tone="error" />
              : null}
            {busy ? <LoadingBlock compact label="Registrando cobro en el servidor…" /> : null}
            {payment.submission.status === "failed" && payment.submission.failure !== undefined
              ? <Banner message={paymentFailureMessage(payment.submission.failure)} tone="error" />
              : null}
            {cashBlockedNotice === undefined
              ? null
              : <Banner message={cashBlockedNotice} tone="error" />}
            {offlineCash === undefined
              ? null
              : <Banner message={offlineCash.message} tone={offlineCash.allowed ? "warning" : "error"} />}
            {offlineCash === undefined
              ? <Button
                busy={busy}
                disabled={!canSubmitMobilePayment(payment)}
                fullWidth
                label="Confirmar cobro"
                onPress={onSubmit}
                size="lg"
                variant="primary"
              />
              : payment.method === "cash" && offlineCash.allowed
                ? <Button
                  busy={offlineCash.busy}
                  disabled={offlineCash.busy}
                  fullWidth
                  label="Registrar efectivo sin conexión"
                  onPress={offlineCash.onQueue}
                  size="lg"
                  variant="primary"
                />
                : null}
          </View>)}
  </Card>;
}

/**
 * In-screen confirmation for both ways of losing the draft. Never uses
 * `alert`/`confirm`/`prompt`, and each destination names itself explicitly.
 */
function DraftLossConfirmation({ composing, intent, lineCount, onCancel, onConfirm }: {
  readonly composing: boolean;
  readonly intent: OrderDraftConfirmation;
  readonly lineCount: number;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}): React.JSX.Element {
  const leaving = intent === "leaveTable";
  const lines = lineCount === 1 ? "1 línea" : `${lineCount} líneas`;
  const lost = lineCount === 0
    ? "el producto que estás configurando"
    : `${lines}${composing ? " y el producto que estás configurando" : ""}`;
  return <View accessibilityLiveRegion="polite" accessibilityRole="alert" style={styles.confirm}>
    <Badge dot label="Confirmación requerida" tone="danger" />
    <Subheading>{leaving ? "¿Volver a mesas y descartar el borrador?" : "¿Descartar el borrador?"}</Subheading>
    <Body tone="muted">
      {`Se perderá ${lost} de esta mesa en este dispositivo. `
        + (leaving
          ? "Volverás al plano de mesas y la mesa quedará sin borrador. "
          : "Seguirás en esta mesa, con el borrador vacío. ")
        + "No afecta ninguna orden del servidor."}
    </Body>
    <View style={styles.confirmActions}>
      <Button
        label={leaving ? "Sí, descartar y volver a mesas" : "Sí, descartar y seguir aquí"}
        onPress={onConfirm}
        variant="danger"
      />
      <Button label="Conservar borrador" onPress={onCancel} variant="secondary" />
    </View>
  </View>;
}

const styles = StyleSheet.create({
  addPill: {
    backgroundColor: colors.brandSurface,
    borderColor: colors.brandBorder,
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
  },
  cashRow: { gap: spacing.sm },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs + 2 },
  column: { flexBasis: 0, flexGrow: 1, flexShrink: 1, minHeight: 0, minWidth: 0 },
  columnsScreen: { flexGrow: 1, gap: spacing.md, paddingBottom: spacing.lg },
  columnsWide: { flexDirection: "row", flexGrow: 1, gap: spacing.md, minHeight: orderDraftColumnsMinHeight },
  composerActions: { gap: spacing.sm, marginTop: spacing.xs },
  composerHeader: { flexDirection: "row", justifyContent: "space-between" },
  composerTitleWrap: { flexShrink: 1, gap: spacing.xxs, minWidth: 0 },
  confirm: {
    backgroundColor: colors.dangerSurface,
    borderColor: colors.dangerBorder,
    borderLeftColor: colors.danger,
    borderLeftWidth: 4,
    borderRadius: radius.card,
    borderWidth: 1,
    gap: spacing.sm,
    padding: spacing.md,
  },
  confirmActions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  draftLineHeader: { alignItems: "flex-start", flexDirection: "row", gap: spacing.sm },
  draftQtyPill: {
    backgroundColor: colors.brandSurface,
    borderColor: colors.brandBorder,
    borderRadius: radius.sm + 2,
    borderWidth: 1,
    minWidth: 36,
    paddingHorizontal: spacing.xs + 2,
    paddingVertical: spacing.xs,
  },
  draftQtyText: { ...typography.label, color: colors.brandDark, fontWeight: "700", textAlign: "center" },
  group: { gap: spacing.sm },
  headWrap: { gap: spacing.sm },
  header: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
    justifyContent: "space-between",
  },
  headerActions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs + 2 },
  headerText: { flexGrow: 1, flexShrink: 1, gap: spacing.xxs, minWidth: 160 },
  inactive: { opacity: states.disabledOpacity },
  issues: { gap: spacing.xs },
  lineActions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.xs },
  modifierBox: {
    backgroundColor: colors.surfaceMuted,
    borderColor: colors.border,
    borderRadius: radius.control,
    borderWidth: 1,
    gap: spacing.sm,
    padding: spacing.sm + 4,
  },
  modifierHeader: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
    justifyContent: "space-between",
  },
  notePill: {
    backgroundColor: colors.warningSurface,
    borderColor: colors.warningBorder,
    borderRadius: radius.sm + 2,
    borderWidth: 1,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  noteText: { color: colors.warning, fontWeight: "600" },
  option: {
    alignItems: "center",
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.control,
    borderWidth: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
    justifyContent: "space-between",
    padding: spacing.sm,
  },
  optionLabel: { fontWeight: "600" },
  pane: { ...orderDraftPaneBox.columns, gap: spacing.sm + 2 },
  paneContent: { gap: spacing.sm, paddingBottom: spacing.lg },
  paneScroll: { flexGrow: 1, flexShrink: 1, minHeight: 0 },
  paneStacked: { ...orderDraftPaneBox.stacked, gap: spacing.sm + 2 },
  paymentHeader: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
    justifyContent: "space-between",
  },
  paymentTotal: { ...typography.display, color: colors.text },
  productMeta: { alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  quantityRow: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
    justifyContent: "space-between",
  },
  registerList: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs + 2 },
  row: {
    alignItems: "center",
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: radius.card,
    borderWidth: 1,
    flexDirection: "row",
    gap: spacing.sm,
    justifyContent: "space-between",
    minHeight: touchTarget.large + 12,
    padding: spacing.md,
    ...elevation.sm,
  },
  rowAction: { ...typography.label, color: colors.brandDark, fontWeight: "700" },
  rowFocused: { borderColor: colors.focus, borderWidth: states.focusBorderWidth },
  rowPressed: { backgroundColor: colors.surfacePressed },
  rowText: { flexGrow: 1, flexShrink: 1, gap: spacing.xxs, minWidth: 0 },
  screen: { flex: 1, minHeight: 0 },
  stack: { gap: spacing.md, paddingBottom: spacing.xl },
  tableHeaderCard: { borderLeftColor: colors.accent, borderLeftWidth: 4 },
  tableHeadingRow: { alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
});
