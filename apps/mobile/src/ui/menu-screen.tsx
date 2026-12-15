import { useMemo, useState } from "react";
import { FlatList, ScrollView, StyleSheet, View } from "react-native";
import type {
  MenuCatalogStateV1,
  MenuCatalogV1,
  MenuCategoryV1,
  MenuModifierGroupV1,
  MenuProductV1,
} from "@super-restaurant/shared-types";

import { productModifierGroups } from "../order-draft.js";
import { renderMinorAmount } from "../money.js";
import { failureMessage, type MobileResource } from "../mobile-state.js";
import {
  Badge,
  Banner,
  Body,
  Button,
  Caption,
  Card,
  Chip,
  EmptyState,
  Field,
  LoadingBlock,
  PriceText,
  SectionHeader,
  Subheading,
} from "./components.js";
import { colors, radius, spacing } from "./theme.js";
import { filterMenuCatalog } from "./ui-helpers.js";

export function MenuScreen({ menu, onRetry }: {
  readonly menu: MobileResource<MenuCatalogStateV1>;
  readonly onRetry: () => void;
}): React.JSX.Element {
  const [query, setQuery] = useState("");
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | undefined>(undefined);
  const catalog = menu.value?.catalog ?? null;

  const activeCategoryId = useMemo(() => {
    if (catalog === null || selectedCategoryId === undefined) return undefined;
    return catalog.categories.some((category) => category.categoryId === selectedCategoryId)
      ? selectedCategoryId
      : undefined;
  }, [catalog, selectedCategoryId]);

  const sections = useMemo(() => {
    if (catalog === null) return [];
    return filterMenuCatalog(catalog, { categoryId: activeCategoryId, query });
  }, [activeCategoryId, catalog, query]);

  if (menu.status === "idle" || menu.status === "loading") {
    return <LoadingBlock label="Cargando el menú publicado…" />;
  }
  if (menu.status === "failed" || menu.value === undefined) {
    return <EmptyState
      action={{ label: "Reintentar", onPress: onRetry }}
      description={failureMessage(menu.failure ?? "unavailable")}
      title="No se pudo cargar el menú"
      tone="error"
    />;
  }
  if (catalog === null) {
    return <EmptyState
      action={{ label: "Actualizar", onPress: onRetry }}
      description="Esta sucursal todavía no tiene un catálogo publicado. El menú se administra desde la web."
      title="Sin menú publicado"
    />;
  }
  if (catalog.categories.length === 0) {
    return <EmptyState
      action={{ label: "Actualizar", onPress: onRetry }}
      description="El catálogo publicado no tiene categorías visibles."
      title="Menú vacío"
    />;
  }

  const hasFilters = query.trim().length > 0 || activeCategoryId !== undefined;

  const header = <View style={styles.controls}>
    <Banner
      compact
      message={`Solo lectura. Precios en ${catalog.currency}, expresados en unidades menores enteras.`}
      tone="info"
    />
    <View style={styles.searchRow}>
      <View style={styles.searchField}>
        <Field
          autoCapitalize="none"
          autoCorrect={false}
          label="Buscar en el menú"
          onChangeText={setQuery}
          placeholder="Platillo, categoría o SKU…"
          returnKeyType="search"
          value={query}
        />
      </View>
      {query.trim().length === 0
        ? null
        : <View style={styles.clearWrap}>
          <Button label="Limpiar" onPress={() => { setQuery(""); }} size="sm" variant="secondary" />
        </View>}
    </View>
    <ScrollView
      contentContainerStyle={styles.categoryRow}
      horizontal
      showsHorizontalScrollIndicator={false}
    >
      <Chip
        count={catalog.products.length}
        label="Todas"
        onPress={() => { setSelectedCategoryId(undefined); }}
        selected={activeCategoryId === undefined}
      />
      {catalog.categories.map((category) => {
        const count = catalog.products.filter((product) => product.categoryId === category.categoryId).length;
        return <Chip
          count={count}
          key={category.categoryId}
          label={category.active ? category.name : `${category.name} (inactiva)`}
          onPress={() => { setSelectedCategoryId(category.categoryId); }}
          selected={activeCategoryId === category.categoryId}
        />;
      })}
    </ScrollView>
  </View>;

  return <FlatList
    accessibilityLabel="Menú publicado"
    contentContainerStyle={styles.list}
    data={sections}
    keyExtractor={(section) => section.category.categoryId}
    ListEmptyComponent={<EmptyState
      {...(hasFilters ? {
        action: {
          label: "Limpiar filtros",
          onPress: () => { setQuery(""); setSelectedCategoryId(undefined); },
        },
      } : {})}
      description="No hay platillos que coincidan con tu búsqueda o categoría actual."
      title="Sin coincidencias en el menú"
    />}
    ListHeaderComponent={header}
    renderItem={({ item }) => <CategorySection
      catalog={catalog}
      category={item.category}
      products={item.products}
    />}
  />;
}

function CategorySection({ catalog, category, products }: {
  readonly catalog: MenuCatalogV1;
  readonly category: MenuCategoryV1;
  readonly products: readonly MenuProductV1[];
}): React.JSX.Element {
  return <View style={styles.section}>
    <SectionHeader
      badge={`${products.length}`}
      title={category.active ? category.name : `${category.name} (inactiva)`}
    />
    {products.length === 0
      ? <Body tone="muted">Esta categoría no tiene productos publicados.</Body>
      : products.map((product) => <ProductCard
        currency={catalog.currency}
        groups={productModifierGroups(catalog, product.productId)}
        key={product.productId}
        product={product}
      />)}
  </View>;
}

function ProductCard({ currency, groups, product }: {
  readonly currency: string;
  readonly groups: readonly MenuModifierGroupV1[];
  readonly product: MenuProductV1;
}): React.JSX.Element {
  return <Card accentColor={product.active ? colors.accent : colors.borderStrong}>
    <View style={styles.productHeader}>
      <View style={styles.productTitleWrap}>
        <Subheading>{product.active ? product.name : `${product.name} (inactivo)`}</Subheading>
        {product.active ? null : <Badge label="Inactivo" tone="neutral" />}
      </View>
      <PriceText tone="brand">{renderMinorAmount(product.unitPriceMinor, currency)}</PriceText>
    </View>

    <View style={styles.metaRow}>
      <Badge label={`Unidad: ${product.unit}`} tone="neutral" />
      <Badge label={`Estación: ${product.stationId}`} tone="info" />
      {product.sku === null ? null : <Badge label={`SKU: ${product.sku}`} tone="neutral" />}
    </View>

    {product.tax === null
      ? <Caption>Sin impuesto declarado en el catálogo.</Caption>
      : <Caption>
        {`${product.tax.name}: ${product.tax.rateNumerator}/${product.tax.rateDenominator}`}
        {product.tax.inclusion === "included" ? " (incluido)" : " (excluido)"}
      </Caption>}

    {groups.map((group) => <View key={group.groupId} style={styles.group}>
      <View style={styles.groupHeader}>
        <Caption style={styles.groupTitle}>
          {group.active ? group.name : `${group.name} (inactivo)`}
        </Caption>
        <Badge
          label={`Elige ${group.minimumQuantity}–${group.maximumQuantity}`}
          tone={group.minimumQuantity > 0 ? "warning" : "neutral"}
        />
      </View>
      {group.options.map((option) => <View key={option.optionId} style={styles.optionRow}>
        <Body style={styles.optionName}>{`• ${option.name}`}</Body>
        <Caption>{renderMinorAmount(option.unitPriceMinor, currency)}</Caption>
      </View>)}
    </View>)}
  </Card>;
}

const styles = StyleSheet.create({
  categoryRow: { gap: spacing.xs + 2, paddingVertical: spacing.xxs },
  clearWrap: { justifyContent: "flex-end" },
  controls: { gap: spacing.sm + 4, marginBottom: spacing.xs },
  group: {
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.control,
    gap: spacing.xs,
    marginTop: spacing.xs,
    padding: spacing.sm + 2,
  },
  groupHeader: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.xs,
    justifyContent: "space-between",
  },
  groupTitle: { color: colors.text, fontWeight: "700" },
  list: { gap: spacing.lg, paddingBottom: spacing.xl },
  metaRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  optionName: { flexShrink: 1 },
  optionRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: spacing.sm,
    justifyContent: "space-between",
  },
  productHeader: {
    alignItems: "flex-start",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
    justifyContent: "space-between",
  },
  productTitleWrap: { alignItems: "center", flexDirection: "row", flexGrow: 1, flexShrink: 1, flexWrap: "wrap", gap: spacing.xs, minWidth: 0 },
  searchField: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  searchRow: { alignItems: "flex-end", flexDirection: "row", gap: spacing.sm },
  section: { gap: spacing.sm + 2 },
});
