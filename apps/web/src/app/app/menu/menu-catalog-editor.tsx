"use client";

import { MENU_CATEGORY_COLORS, MENU_PRODUCT_MAX_VARIANTS } from "@super-restaurant/shared-types";
import type {
  MenuCategoryV1,
  MenuCatalogDraftV1,
  MenuCatalogStateV1,
  MenuModifierGroupV1,
  MenuModifierOptionV1,
  MenuProductV1,
  MenuProductVariantV1,
  MenuProductPackageV1,
  MenuSizePresetV1,
  MenuProductFractionV1,
} from "@super-restaurant/shared-types";
import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type ReactNode, type RefObject } from "react";
import { CheckField, FieldHint } from "../../../components/field-hint";
import { MENU_DEFAULT_UNIT, MENU_FIELD_AUXILIARY_CLASS, MENU_FIELD_CONTROL_CLASS, MENU_FIELD_LABEL_CLASS, MENU_OTHER_STATION, MENU_STATION_MAX_LENGTH, stationValues, unitOptions } from "../../../lib/menu-fields";
import { applyRemoval, removalNeedsConfirmation, unassignAllGroups, unassignGroup, type Removal } from "../../../lib/menu-removal";
import { formatMinorUnits } from "../../../lib/branch-order-work-tray";
import { DEFAULT_PESO_CURRENCY, formatMinorForMoneyInput, parseMoneyInputToMinor } from "../../../lib/capture-payment";
import { currencyFractionDigits } from "../../../lib/money-scale";
import { isMenuImageContentType, menuImageAttempt, menuImagePublicUrl, validateMenuImageFile, type MenuImageAttempt } from "../../../lib/menu-images";
import { editorProductFraction, legacyFractionNotice, migrateLegacyFraction } from "../../../lib/menu-fraction";
import { variantValidationError } from "../../../lib/menu-variants";
import { reorder, reorderSubset } from "../../../lib/menu-reorder";
import { duplicateProduct } from "../../../lib/menu-duplicate";
import { splitArchivedProducts } from "../../../lib/menu-archived";
import { assignAllGroups, duplicateGroup, groupAssignmentCount, groupsForProduct, isIncludedChoiceGroup, makeIncludedChoiceGroup, toggleGroupAssignment, withDerivedAssignments, withLegacyOwners } from "../../../lib/menu-groups";
import { menuDraftKey, menuDraftKeyPrefix, menuDraftSnapshot, parseMenuDraft, serializeMenuDraft, withoutSizePresetIds, type LocalMenuDraft } from "../../../lib/menu-draft-storage";
import { MENU_CATEGORY_COLOR_LABELS, menuCategoryColorClasses } from "../../../lib/menu-category-color";
import { DEFAULT_MENU_TAB, MENU_TAB_LABELS, MENU_TABS, menuTabHref, parseMenuTab, readStoredMenuTab, writeStoredMenuTab, type MenuTab } from "../../../lib/menu-tabs";
import { uiButton, uiOption } from "../../../lib/ui-classes";
import { collectUsedImagePaths, imagePathsOfEntity, retainImagePaths } from "../../../lib/menu-used-images";
import { DragReorderList, ReorderHandle, reorderRowProps } from "./reorder-controls";
import {
  MenuIconArrowDown, MenuIconArrowUp, MenuIconCamera, MenuIconChecklist, MenuIconChevron, MenuIconLayers,
  MenuIconPizza, MenuIconPlus, MenuIconReceipt, MenuIconRuler, MenuIconSearch, MenuIconSliders, MenuIconTrash,
} from "./menu-icons";
import { PhotoCropDialog, type CroppedMenuPhoto } from "./photo-crop-dialog";
import { PizzaV2Editor } from "./pizza-v2-editor";
import { ProductActionsMenu } from "./product-actions-menu";
import { pizzaProductIssue, recipeChoiceIssue, setPizzaMode, withImplicitPizzaConfig, withoutLegacyFractionForPizza } from "../../../lib/menu-pizza";
import { applyPackageConfig, freeGroupQuantityMap, hasPizzaAndPackage, newPackageFreeGroup, newPackageSlot, normalizePackageCatalog, normalizePackageProduct, packageConfigOf, packageDraftIssue, packageGeneratedGroupIds } from "../../../lib/menu-packages";

import { copyMenuImageAction, menuProductUsageAction, publishMenuDraftAction, saveMenuDraftAction, uploadMenuImageAction } from "./actions";

interface Draft {
  readonly categories: readonly MenuCategoryV1[];
  readonly currency: string;
  readonly expectedVersion: number;
  readonly modifierGroups: readonly MenuModifierGroupV1[];
  readonly products: readonly MenuProductV1[];
  readonly sizePresets: readonly MenuSizePresetV1[];
}

type ProductDetailTab = "tamanos" | "grupos" | "receta" | "paquete" | "impuesto";

interface MenuSourceParts {
  readonly modifierGroups: readonly MenuModifierGroupV1[];
  readonly products: readonly MenuProductV1[];
}

function initialMenuProducts(source: MenuSourceParts | null | undefined, normalizePackages: boolean): readonly MenuProductV1[] {
  const products = withDerivedAssignments(source?.products ?? [], source?.modifierGroups ?? []).map((product) =>
    withoutLegacyFractionForPizza({
      ...product,
      variants: product.variants?.map((variant) => ({ ...variant })) ?? [],
      tax: product.tax === null ? null : { ...product.tax },
    }),
  );
  return normalizePackages ? products.map((product) => normalizePackageProduct(product)) : products;
}

export function MenuCatalogEditor({ branchId, canManage, initialDraft, initialTab, restaurantId, state, supabaseUrl }: {
  readonly branchId: string;
  readonly canManage: boolean;
  readonly initialDraft: MenuCatalogDraftV1 | null;
  readonly initialTab?: MenuTab | undefined;
  readonly restaurantId: string;
  readonly state: MenuCatalogStateV1;
  readonly supabaseUrl: string;
}): ReactNode {
  const source = initialDraft ?? state.catalog;
  const currency = source?.currency ?? state.catalog?.currency ?? DEFAULT_PESO_CURRENCY;
  const [activeTab, setActiveTab] = useState<MenuTab>(() => initialTab ?? DEFAULT_MENU_TAB);
  const [tabResolved, setTabResolved] = useState(() => initialTab !== undefined);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [groupFilter, setGroupFilter] = useState("");
  const initialRaw = useMemo(() => ({
    categories: source?.categories.map((category) => ({ ...category })) ?? [],
    groups: source?.modifierGroups.map((group) => ({
      ...group,
      options: group.options.map((option) => ({ ...option })),
    })) ?? [],
    products: initialMenuProducts(source, false),
  }), [source]);
  const initialNormalizedCatalog = useMemo(() => normalizePackageCatalog(initialRaw.products, initialRaw.groups), [initialRaw]);
  const [categories, setCategories] = useState<readonly MenuCategoryV1[]>(() => initialRaw.categories);
  const [products, setProducts] = useState<readonly MenuProductV1[]>(() => initialNormalizedCatalog.products);
  const [groups, setGroups] = useState<readonly MenuModifierGroupV1[]>(() => initialNormalizedCatalog.groups);
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [productFilter, setProductFilter] = useState("");
  const [collapsedProductCategories, setCollapsedProductCategories] = useState<readonly string[]>([]);
  const [productDetailTab, setProductDetailTab] = useState<ProductDetailTab>("tamanos");
  const productEditorRef = useRef<HTMLElement>(null);
  const pendingProductEditorScroll = useRef(false);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const groupEditorRef = useRef<HTMLElement>(null);
  const pendingGroupEditorScroll = useRef(false);
  const publishedSizePresets = initialDraft?.sizePresets ?? state.catalog?.sizePresets;
  const [removal, setRemoval] = useState<Removal | null>(null);
  // Legacy per-size halves move to the product on save (the server rejects both at once); validate and send that shape.
  const savedCatalog = useMemo(() => {
    const migrated = withoutSizePresetIds(products.map((product) =>
      withImplicitPizzaConfig(normalizePackageProduct(migrateLegacyFraction(product, groups)), groups)));
    return normalizePackageCatalog(migrated, groups);
  }, [products, groups]);
  const savedProducts = savedCatalog.products;
  // Older clients read the legacy single owner: send it only while exactly one product offers the group.
  const savedGroups = useMemo(() => withLegacyOwners(savedProducts, savedCatalog.groups), [savedProducts, savedCatalog.groups]);
  const variantIssue = savedProducts.map((product) => variantValidationError(product.productId, product.variants ?? [], new Set(product.modifierGroupIds ?? []), product.fraction)).find((issue) => issue !== null) ?? null;
  const variantError = variantIssue === null ? null : `${products.find((product) => product.productId === variantIssue.productId)?.name || "Producto sin nombre"}: ${variantIssue.message}`;
  const pizzaIssueProduct = savedProducts.find((product) => pizzaProductIssue(product, groups) !== null);
  const pizzaError = pizzaIssueProduct === undefined ? null : `${pizzaIssueProduct.name || "Producto sin nombre"}: ${pizzaProductIssue(pizzaIssueProduct, groups)}`;
  const unfinishedChoice = products.find((product) => recipeChoiceIssue(product, groups) !== null);
  const choiceError = unfinishedChoice === undefined ? null
    : `${unfinishedChoice.name || "Producto sin nombre"}: ${recipeChoiceIssue(unfinishedChoice, groups)}`;
  const publishBlocker = variantError ?? pizzaError ?? choiceError;
  const [pendingUploads, setPendingUploads] = useState(0);
  const onUploadPendingChange = (pending: boolean): void => setPendingUploads((current) => current + (pending ? 1 : -1));
  const expectedVersion = state.catalog?.version ?? 0;
  const draftJson = useMemo(() => JSON.stringify({ categories, currency, expectedVersion, modifierGroups: savedGroups, products: savedProducts, sizePresets: publishedSizePresets ?? [] } satisfies Draft), [categories, currency, expectedVersion, publishedSizePresets, savedGroups, savedProducts]);

  // Tab sync with URL (?tab=) and localStorage
  useEffect(() => {
    const urlTab = parseMenuTab(new URL(window.location.href).searchParams.get("tab"));
    if (urlTab !== undefined) {
      setActiveTab(urlTab);
      writeStoredMenuTab(window.localStorage, urlTab);
    } else {
      const stored = readStoredMenuTab(window.localStorage);
      if (stored !== null) {
        setActiveTab(stored);
        window.history.replaceState(null, "", menuTabHref(stored, window.location.search));
      }
    }
    setTabResolved(true);

    const onPopState = (): void => {
      const popTab = parseMenuTab(new URL(window.location.href).searchParams.get("tab"));
      if (popTab !== undefined) {
        setActiveTab(popTab);
        setTabResolved(true);
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const selectTab = (tab: MenuTab): void => {
    setActiveTab(tab);
    setTabResolved(true);
    writeStoredMenuTab(window.localStorage, tab);
    window.history.replaceState(null, "", menuTabHref(tab, window.location.search));
  };

  const onTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, currentTab: MenuTab): void => {
    const currentIndex = MENU_TABS.indexOf(currentTab);
    if (currentIndex === -1) return;
    let targetIndex = -1;
    if (event.key === "ArrowRight") {
      event.preventDefault();
      targetIndex = (currentIndex + 1) % MENU_TABS.length;
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      targetIndex = (currentIndex - 1 + MENU_TABS.length) % MENU_TABS.length;
    } else if (event.key === "Home") {
      event.preventDefault();
      targetIndex = 0;
    } else if (event.key === "End") {
      event.preventDefault();
      targetIndex = MENU_TABS.length - 1;
    }
    if (targetIndex !== -1) {
      const nextTab = MENU_TABS[targetIndex];
      if (nextTab !== undefined) {
        selectTab(nextTab);
        tabRefs.current[nextTab]?.focus();
      }
    }
  };

  // Groups generated by the package builder belong to their product; they are edited from Paquete,
  // never listed as reusable catalog groups or offered to other products.
  const packageGroupIds = useMemo(() => packageGeneratedGroupIds(products), [products]);
  const editableGroups = useMemo(() => groups.filter((group) => !packageGroupIds.has(group.groupId)), [groups, packageGroupIds]);
  const normalizedGroupFilter = groupFilter.trim().toLocaleLowerCase("es-MX");
  const filteredGroups = useMemo(() => normalizedGroupFilter === "" ? editableGroups : editableGroups.filter((group) => group.name.toLocaleLowerCase("es-MX").includes(normalizedGroupFilter)), [editableGroups, normalizedGroupFilter]);

  // Server draft workflow: Guardar cambios persists the editable draft on the server,
  // Publicar turns that saved draft into the next live immutable catalog version.
  const snapshot = useMemo(() => menuDraftSnapshot({ categories, groups, products }), [categories, groups, products]);
  const initialSnapshotRef = useRef(snapshot);
  const [baseline, setBaseline] = useState(() => menuDraftSnapshot(initialRaw));
  const dirty = snapshot !== baseline;
  const [legacyRecovery, setLegacyRecovery] = useState<{ readonly key: string; readonly draft: LocalMenuDraft } | null>(null);
  useEffect(() => {
    if (!canManage) return;
    try {
      const prefix = menuDraftKeyPrefix(restaurantId, branchId);
      let best: { readonly key: string; readonly draft: LocalMenuDraft } | null = null;
      for (const key of Object.keys(window.localStorage)) {
        if (!key.startsWith(prefix)) continue;
        const versionText = key.slice(prefix.length);
        if (!/^\d+$/u.test(versionText)) continue;
        const draft = parseMenuDraft(window.localStorage.getItem(key), Number(versionText));
        if (draft !== null && (best === null || draft.expectedVersion > best.draft.expectedVersion)) best = { key, draft };
      }
      if (best !== null && menuDraftSnapshot(best.draft) !== initialSnapshotRef.current) setLegacyRecovery(best);
    } catch { /* localStorage unavailable */ }
  }, [branchId, canManage, restaurantId]);
  const clearLegacyLocalDrafts = (): void => {
    try {
      const prefix = menuDraftKeyPrefix(restaurantId, branchId);
      for (const key of Object.keys(window.localStorage)) if (key.startsWith(prefix)) window.localStorage.removeItem(key);
    } catch { /* ignore */ }
  };
  const recoverLegacyDraft = (): void => {
    if (legacyRecovery === null) return;
    const restored = normalizePackageCatalog(
      initialMenuProducts({ modifierGroups: legacyRecovery.draft.groups, products: legacyRecovery.draft.products }, true),
      legacyRecovery.draft.groups,
    );
    setCategories(legacyRecovery.draft.categories);
    setProducts(restored.products);
    setGroups(restored.groups);
    setLegacyRecovery(null);
    setActionNotice({ kind: "success", text: "Borrador local recuperado. Pulsa Guardar cambios para conservarlo en el servidor." });
  };
  const discardLegacyDraft = (): void => {
    if (legacyRecovery !== null) {
      try { window.localStorage.removeItem(legacyRecovery.key); } catch { /* ignore */ }
    }
    setLegacyRecovery(null);
  };
  // Emergency browser backup only: the server draft is the durable copy, and a successful
  // "Guardar cambios" clears this key. If the page reloads with unsaved edits, the recovery
  // banner above lets the operator bring them back and save them to the server.
  useEffect(() => {
    if (!canManage) return;
    const key = menuDraftKey(restaurantId, branchId, expectedVersion);
    const timer = window.setTimeout(() => {
      try {
        if (snapshot === baseline) window.localStorage.removeItem(key);
        else window.localStorage.setItem(key, serializeMenuDraft({ categories, expectedVersion, groups, products }));
      } catch { /* localStorage unavailable */ }
    }, 500);
    return () => window.clearTimeout(timer);
  }, [baseline, branchId, canManage, categories, expectedVersion, groups, products, restaurantId, snapshot]);
  const [hasServerDraft, setHasServerDraft] = useState(initialDraft !== null);
  const [savedRevision, setSavedRevision] = useState(initialDraft?.revision ?? 0);
  const [pendingAction, setPendingAction] = useState<"save" | "publish" | null>(null);
  const [actionNotice, setActionNotice] = useState<{ readonly kind: "error" | "success"; readonly text: string } | null>(() => {
    const productsChanged = initialNormalizedCatalog.products.some((product, index) => product !== initialRaw.products[index]);
    const groupsChanged = initialNormalizedCatalog.groups.length !== initialRaw.groups.length
      || initialNormalizedCatalog.groups.some((group, index) => group !== initialRaw.groups[index]);
    if (!productsChanged && !groupsChanged) return null;
    return {
      kind: "success",
      text: initialRaw.products.some(hasPizzaAndPackage)
        ? "Se limpió la configuración de pizza de los productos con paquete. Guarda y publica para aplicarlo."
        : "Se actualizaron los cupos gratis de los paquetes y se quitaron los grupos gratuitos duplicados. Guarda y publica para aplicarlo.",
    };
  });
  const handleSaveDraft = async (): Promise<void> => {
    if (!canManage || pendingAction !== null || pendingUploads > 0) return;
    // The draft contract rejects an unfinished choice; saving without it would lose it unnoticed.
    if (choiceError !== null) {
      setActionNotice({ kind: "error", text: `No se guardó. ${choiceError}` });
      return;
    }
    const snapshotAtStart = snapshot;
    setPendingAction("save");
    setActionNotice(null);
    try {
      const result = await saveMenuDraftAction({
        draft: draftJson,
        expectedRevision: hasServerDraft ? savedRevision : 0,
      });
      if (!result.ok) {
        setActionNotice({ kind: "error", text: result.message });
        return;
      }
      setHasServerDraft(true);
      setSavedRevision(result.draft.revision);
      setBaseline(snapshotAtStart);
      clearLegacyLocalDrafts();
      setActionNotice({ kind: "success", text: "Cambios guardados en el servidor. Todavía no se publican; pulsa Publicar cuando quieras que queden live." });
    } catch {
      setActionNotice({ kind: "error", text: "No se pudo guardar en el servidor. Tus cambios siguen en esta pantalla; inténtalo de nuevo." });
    } finally {
      setPendingAction(null);
    }
  };
  const handlePublish = async (): Promise<void> => {
    if (!canManage || pendingAction !== null || pendingUploads > 0 || dirty || !hasServerDraft || publishBlocker !== null) return;
    setPendingAction("publish");
    setActionNotice(null);
    try {
      const result = await publishMenuDraftAction(savedRevision);
      if (!result.ok) {
        setActionNotice({ kind: "error", text: result.message });
        setPendingAction(null);
        return;
      }
      window.location.assign(menuTabHref(activeTab, "?menuStatus=published"));
    } catch {
      setActionNotice({ kind: "error", text: "No se pudo publicar. Tus cambios guardados siguen intactos; vuelve a intentarlo." });
      setPendingAction(null);
    }
  };

  // Photos in use now plus the ones removed during this session, so a mistaken «Quitar» can be undone.
  const currentImagePaths = useMemo(() => collectUsedImagePaths(products, groups, categories), [products, groups, categories]);
  const [retainedImagePaths, setRetainedImagePaths] = useState<readonly string[]>([]);
  useEffect(() => { setRetainedImagePaths((previous) => retainImagePaths(previous, currentImagePaths)); }, [currentImagePaths]);
  const usedImagePaths = useMemo(() => retainImagePaths(retainedImagePaths, currentImagePaths), [retainedImagePaths, currentImagePaths]);
  const { active: activeProducts, archived: archivedProducts } = useMemo(() => splitArchivedProducts(products), [products]);
  const normalizedProductFilter = productFilter.trim().toLocaleLowerCase("es-MX");
  const visibleActiveProducts = useMemo(() => normalizedProductFilter === "" ? activeProducts : activeProducts.filter((product) => product.name.toLocaleLowerCase("es-MX").includes(normalizedProductFilter)), [activeProducts, normalizedProductFilter]);
  const visibleArchivedProducts = useMemo(() => normalizedProductFilter === "" ? archivedProducts : archivedProducts.filter((product) => product.name.toLocaleLowerCase("es-MX").includes(normalizedProductFilter)), [archivedProducts, normalizedProductFilter]);
  const selectedProduct = products.find((product) => product.productId === selectedProductId) ?? activeProducts[0] ?? archivedProducts[0] ?? products[0] ?? null;
  const selectedGroup = filteredGroups.find((group) => group.groupId === selectedGroupId) ?? filteredGroups[0] ?? null;
  useEffect(() => {
    if (!pendingProductEditorScroll.current || activeTab !== "productos" || selectedProduct === null) return;
    pendingProductEditorScroll.current = false;
    const frame = window.requestAnimationFrame(() => {
      productEditorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeTab, selectedProduct]);
  useEffect(() => {
    if (!pendingGroupEditorScroll.current || activeTab !== "modificadores" || selectedGroup === null) return;
    pendingGroupEditorScroll.current = false;
    const frame = window.requestAnimationFrame(() => {
      groupEditorRef.current?.scrollIntoView({ behavior: "smooth", block: window.matchMedia("(max-width: 1023px)").matches ? "start" : "nearest" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeTab, selectedGroup]);

  const [copiedProductIds, setCopiedProductIds] = useState<readonly string[]>([]);
  const [pizzaSnapshots, setPizzaSnapshots] = useState<Readonly<Record<string, MenuProductV1>>>({});
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [removalNotice, setRemovalNotice] = useState<{ readonly id: number; readonly text: string } | null>(null);
  const removalNoticeSequence = useRef(0);
  const showRemovalNotice = (text: string): void => {
    removalNoticeSequence.current += 1;
    setRemovalNotice({ id: removalNoticeSequence.current, text });
  };
  useEffect(() => {
    if (removalNotice === null) return;
    const timer = window.setTimeout(() => setRemovalNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [removalNotice]);
  const focusAfterCopy = useRef<string | null>(null);
  // Archiving lowers the product into the folded «Archivados» section: focus its summary after the move.
  const archivedSummaryRef = useRef<HTMLElement>(null);
  const focusArchivedAfterArchive = useRef(false);
  useEffect(() => {
    if (!focusArchivedAfterArchive.current) return;
    focusArchivedAfterArchive.current = false;
    archivedSummaryRef.current?.focus();
  }, [products]);
  useEffect(() => {
    const productId = focusAfterCopy.current;
    if (productId === null || activeTab !== "productos") return;
    const card = document.querySelector<HTMLElement>(`[data-product-id="${CSS.escape(productId)}"]`);
    if (card === null) return;
    const archivedSection = card.closest("details");
    if (archivedSection !== null && !archivedSection.open) {
      archivedSection.open = true;
      setArchivedOpen(true);
    }
    focusAfterCopy.current = null;
    card.scrollIntoView({ block: "center" });
    card.querySelector<HTMLInputElement>("input:not([type=hidden]):not([type=file])")?.focus({ preventScroll: true });
  }, [activeTab, products]);
  const copyProduct = async (productId: string): Promise<void> => {
    const source = products.find((entry) => entry.productId === productId);
    if (source === undefined) return;
    // The copy lists the same shared groups; no group is cloned, so only the product's own photo is copied.
    const copy = duplicateProduct(source, () => crypto.randomUUID(), nextDisplayOrder(products.filter((entry) => entry.categoryId === source.categoryId)));
    focusAfterCopy.current = copy.product.productId;
    setProducts((current) => [...current, copy.product]);
    setSelectedProductId(copy.product.productId);
    setProductFilter("");
    setCollapsedProductCategories((current) => current.filter((categoryId) => categoryId !== copy.product.categoryId));
    pendingProductEditorScroll.current = true;
    if (source.imagePath === null) return;
    onUploadPendingChange(true);
    try {
      const result = await copyMenuImageAction("product", copy.product.productId, source.imagePath);
      if (result.imagePath !== undefined) {
        const copiedPath = result.imagePath;
        setProducts((current) => current.map((entry) => entry.productId === copy.product.productId ? { ...entry, imagePath: copiedPath } : entry));
      } else {
        setCopiedProductIds((current) => current.includes(copy.product.productId) ? current : [...current, copy.product.productId]);
      }
    } finally {
      onUploadPendingChange(false);
    }
  };
  const copyGroup = (groupId: string): void => {
    const source = groups.find((entry) => entry.groupId === groupId);
    if (source === undefined) return;
    const copy = duplicateGroup(source, () => crypto.randomUUID(), nextDisplayOrder(groups));
    setGroups((current) => [...current, copy]);
    setSelectedGroupId(copy.groupId);
    setGroupFilter("");
    pendingGroupEditorScroll.current = true;
  };
  const selectProduct = (productId: string): void => {
    setSelectedProductId(productId);
    window.requestAnimationFrame(() => {
      productEditorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };
  const selectGroup = (groupId: string): void => {
    setSelectedGroupId(groupId);
    pendingGroupEditorScroll.current = true;
  };
  const archiveProduct = (productId: string): void => {
    focusArchivedAfterArchive.current = true;
    setProducts((current) => current.map((entry) => entry.productId === productId ? { ...entry, active: false } : entry));
  };
  const unarchiveProduct = (productId: string): void => {
    // The card moves back under its category; reuse the copy focus hook to land on it.
    focusAfterCopy.current = productId;
    setProducts((current) => current.map((entry) => entry.productId === productId
      ? { ...entry, active: true, displayOrder: nextDisplayOrder(current.filter((other) => other.active && other.categoryId === entry.categoryId)) }
      : entry));
  };

  const addCategory = (): void => {
    setCategories((current) => [...current, {
      active: true,
      categoryId: crypto.randomUUID(),
      color: null,
      displayOrder: nextDisplayOrder(current),
      imagePath: null,
      name: "Nueva categoría",
    }]);
  };
  const addProduct = (): void => {
    const category = categories[0];
    if (category === undefined) return;
    const productId = crypto.randomUUID();
    setProducts((current) => [...current, {
      active: true,
      categoryId: category.categoryId,
      displayOrder: nextDisplayOrder(current),
      imagePath: null,
      modifierGroupIds: [],
      name: "Nuevo producto",
      productId,
      sku: null,
      stationId: "general",
      tax: null,
      unit: MENU_DEFAULT_UNIT,
      unitPriceMinor: 0,
      variants: [],
    }]);
    setSelectedProductId(productId);
    setProductFilter("");
    setCollapsedProductCategories((current) => current.filter((categoryId) => categoryId !== category.categoryId));
    setProductDetailTab("tamanos");
    pendingProductEditorScroll.current = true;
  };
  const addGroup = (): void => {
    const groupId = crypto.randomUUID();
    setGroups((current) => [...current, {
      active: true,
      displayOrder: nextDisplayOrder(current),
      groupId,
      maximumQuantity: 1,
      minimumQuantity: 0,
      name: "Nuevo grupo",
      options: [{ active: true, imagePath: null, maximumQuantity: null, name: "Nueva opción", optionId: crypto.randomUUID(), unitPriceMinor: 0 }],
      productId: null,
    }]);
    setSelectedGroupId(groupId);
    setGroupFilter("");
    pendingGroupEditorScroll.current = true;
  };
  const addOption = (groupId: string): void => {
    setGroups((current) => current.map((group) => group.groupId === groupId ? {
      ...group,
      options: [...group.options, {
        active: true,
        imagePath: null,
        maximumQuantity: null,
        name: "Nueva opción",
        optionId: crypto.randomUUID(),
        unitPriceMinor: 0,
      }],
    } : group));
  };

  const performRemoval = (target: Removal): void => {
    const next = applyRemoval({ categories, groups, products }, target);
    setCategories(next.categories);
    setProducts(next.products);
    setGroups(next.groups);
  };
  const requestRemoval = (request: Removal): void => {
    if (removalNeedsConfirmation(request)) setRemoval(request);
    else performRemoval(request);
  };
  const confirmRemoval = (): void => {
    if (removal === null) return;
    performRemoval(removal);
    setRemoval(null);
  };
  const requestProductRemoval = async (product: MenuProductV1): Promise<void> => {
    setRemovalNotice(null);
    const usage = await menuProductUsageAction({
      schemaVersion: 1, scope: { restaurantId, branchId }, productIds: [product.productId],
    }).catch(() => undefined);
    if (usage?.ok === true && usage.usedProductIds.includes(product.productId)) {
      showRemovalNotice(`«${product.name.trim() || "Producto"}» ya aparece en pedidos y no se puede remover. Archívalo para ocultarlo sin borrar su historial.`);
      return;
    }
    if (usage?.ok !== true) {
      showRemovalNotice("No se pudo verificar si el producto tiene pedidos. Reintenta antes de removerlo.");
      return;
    }
    requestRemoval({ id: product.productId, kind: "product", label: product.name });
  };
  const startPizzaConfig = (product: MenuProductV1): void => {
    setPizzaSnapshots((current) => ({ ...current, [product.productId]: product }));
    setProducts((current) => current.map((entry) => entry.productId === product.productId
      ? setPizzaMode(entry, "specialty") : entry));
  };
  const cancelPizzaConfig = (productId: string): void => {
    const snapshot = pizzaSnapshots[productId];
    if (snapshot === undefined) return;
    setProducts((current) => current.map((entry) => entry.productId === productId ? snapshot : entry));
    setPizzaSnapshots((current) => {
      const next = { ...current };
      delete next[productId];
      return next;
    });
  };

  const statusText = pendingUploads > 0
    ? "Esperando fotos…"
    : pendingAction === "save"
      ? "Guardando cambios…"
      : pendingAction === "publish"
        ? "Publicando…"
        : dirty
          ? (hasServerDraft ? "Cambios sin guardar sobre tu borrador" : "Cambios sin guardar")
          : hasServerDraft
            ? "Borrador guardado en el servidor · pendiente de publicar"
            : "Todo publicado";
  const saveDisabled = pendingAction !== null || pendingUploads > 0 || !dirty;
  const publishDisabled = pendingAction !== null || pendingUploads > 0 || dirty || !hasServerDraft || publishBlocker !== null;
  return (
    <form onSubmit={(event) => { event.preventDefault(); void handleSaveDraft(); }} className="flex min-w-0 flex-col gap-5">
      <section className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-xl border border-border bg-surface/95 px-3 py-1.5 shadow-sm backdrop-blur">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-text-muted">Versión actual</p>
            <p className="font-heading text-[14px] font-bold">{expectedVersion === 0 ? "Sin publicar" : `v${expectedVersion}`}</p>
            {hasServerDraft && <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent-hover">Borrador guardado</span>}
          </div>
          <p className="text-[12px] text-text-muted">
            {categories.length} categorías · {products.length} productos · {editableGroups.length} grupos
          </p>
        </div>
        {canManage ? (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <p role="status" className={`mr-1 text-[12px] ${dirty ? "font-semibold text-accent-hover" : "text-text-muted"}`}>{statusText}</p>
            <button type="submit" disabled={saveDisabled}
              className="min-h-11 rounded-lg border border-accent bg-surface px-4 py-2 text-[13px] font-semibold text-accent hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50">
              {pendingAction === "save" ? "Guardando…" : "Guardar cambios"}
            </button>
            <button type="button" disabled={publishDisabled} onClick={() => { void handlePublish(); }}
              title={dirty ? "Guarda los cambios antes de publicar" : !hasServerDraft ? "Guarda los cambios para crear un borrador" : publishBlocker ?? undefined}
              className="min-h-11 rounded-xl bg-accent px-5 py-2.5 text-[13px] font-semibold text-white hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50">
              {pendingAction === "publish" ? "Publicando…" : "Publicar"}
            </button>
          </div>
        ) : (
          <p className="rounded-lg bg-bg px-3 py-2 text-[12px] text-text-muted">Vista de solo lectura</p>
        )}
      </section>
      {publishBlocker !== null && <p role="alert" className="text-sm text-error">{publishBlocker}</p>}
      {actionNotice !== null && (
        <p role={actionNotice.kind === "error" ? "alert" : "status"}
          className={`rounded-xl border px-3.5 py-2.5 text-[13px] ${actionNotice.kind === "error" ? "border-error bg-error-bg text-error" : "border-accent bg-accent-soft text-accent-hover"}`}>
          {actionNotice.text}
        </p>
      )}
      {legacyRecovery !== null && canManage && (
        <section role="status" aria-label="Borrador local anterior" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-accent bg-accent-soft p-4">
          <p className="min-w-0 text-[13px]">Hay un borrador local anterior guardado en este navegador. Recupéralo para guardarlo en el servidor antes de publicar.</p>
          <div className="flex gap-2">
            <button type="button" onClick={recoverLegacyDraft} className="min-h-11 rounded-lg bg-accent px-4 py-2 text-[13px] font-semibold text-white hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">Recuperar borrador local</button>
            <button type="button" onClick={discardLegacyDraft} className="min-h-11 rounded-lg border border-border bg-surface px-4 py-2 text-[13px] font-semibold focus-visible:outline-2 focus-visible:outline-accent">Descartar</button>
          </div>
        </section>
      )}
      {removalNotice !== null && (
        <div role="alert" aria-live="assertive" aria-atomic="true" data-testid="menu-removal-notice"
          className="fixed bottom-20 right-4 z-[60] flex w-[min(24rem,calc(100vw-2rem))] items-start gap-3 rounded-xl border border-error bg-error-bg p-3 text-sm text-error shadow-xl sm:bottom-4">
          <p className="min-w-0 flex-1 break-words">{removalNotice.text}</p>
          <button type="button" aria-label="Cerrar notificación" title="Cerrar notificación" onClick={() => setRemovalNotice(null)}
            className="inline-flex size-9 min-h-9 min-w-9 shrink-0 items-center justify-center rounded-lg text-error hover:bg-surface/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </div>
      )}
      {removal !== null && <RemovalDialog removal={removal} onCancel={() => setRemoval(null)} onConfirm={confirmRemoval} />}

      <nav role="tablist" aria-label="Secciones del menú" className="flex flex-wrap items-center gap-2 border-b border-border pb-3">
        {MENU_TABS.map((tab) => {
          const isSelected = activeTab === tab;
          return (
            <button
              key={tab}
              ref={(el) => { tabRefs.current[tab] = el; }}
              type="button"
              role="tab"
              id={`menu-tab-${tab}`}
              aria-selected={isSelected}
              aria-controls={`menu-panel-${tab}`}
              tabIndex={isSelected ? 0 : -1}
              onClick={() => selectTab(tab)}
              onKeyDown={(event) => onTabKeyDown(event, tab)}
              className={uiOption(isSelected, "min-w-28 text-center")}
            >
              {MENU_TAB_LABELS[tab]} <span className="ml-1 rounded-full bg-bg px-1.5 py-0.5 text-[11px] text-text">{tab === "categorias" ? categories.length : tab === "productos" ? products.length : editableGroups.length}</span>
            </button>
          );
        })}
      </nav>

      {!tabResolved && (
        <section aria-hidden="true" className="flex min-h-64 flex-col gap-4 rounded-2xl border border-border bg-surface p-6 animate-pulse">
          <div className="h-6 w-44 rounded bg-border/60" />
          <div className="h-4 w-72 rounded bg-border/40" />
          <div className="mt-4 flex flex-col gap-3">
            <div className="h-16 rounded-xl bg-border/20" />
            <div className="h-16 rounded-xl bg-border/20" />
          </div>
        </section>
      )}

      <div
        role="tabpanel"
        id="menu-panel-categorias"
        aria-labelledby="menu-tab-categorias"
        tabIndex={0}
        hidden={!tabResolved || activeTab !== "categorias"}
        className={tabResolved && activeTab === "categorias" ? "flex flex-col gap-5 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" : "hidden"}
      >
        {tabResolved && (
          <section className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
            <SectionHeader title="Categorías" description="Organizan la carta y controlan su orden de aparición.">
              {canManage && <AddButton label="Agregar categoría" onClick={addCategory} />}
            </SectionHeader>
            {categories.length === 0 ? <EmptyText text="Agrega una categoría para comenzar el menú." /> : (
              <DragReorderList className="mt-3 flex flex-col divide-y divide-border rounded-xl border border-border" disabled={!canManage} getKey={(category) => category.categoryId} items={categories} itemLabel={(category) => category.name} label="Categorías" onMove={(from, to) => setCategories((current) => reorder(current, from, to))}
                renderRow={(category, _index, handle) => (
                  <article className="flex min-w-0 flex-wrap items-center gap-1 px-2 py-1">
                    {handle}
                    <MenuPhoto canManage={canManage} imagePath={category.imagePath} name={category.name} supabaseUrl={supabaseUrl} target="category" targetId={category.categoryId} usedImagePaths={usedImagePaths}
                      onChange={(imagePath) => setCategories((current) => current.map((entry) => entry.categoryId === category.categoryId ? { ...entry, imagePath } : entry))} onUploadPendingChange={onUploadPendingChange} />
                    <CategoryColorPicker disabled={!canManage} name={category.name} value={category.color} onChange={(color) => setCategories((current) => current.map((entry) => entry.categoryId === category.categoryId ? { ...entry, color } : entry))} />
                    <div className="flex min-w-0 flex-1 items-center gap-2 [&>div:first-child>span:first-child]:sr-only">
                      <TextInput width="w-full max-w-sm" disabled={!canManage} label="Nombre" maxLength={80} value={category.name} onChange={(name) => setCategories((current) => current.map((entry) => entry.categoryId === category.categoryId ? { ...entry, name } : entry))} />
                      <EditorRowActions className="!mt-0 ml-auto">
                        <div className="flex items-center justify-end gap-2">
                          <ActiveInput disabled={!canManage} checked={category.active} onChange={(active) => setCategories((current) => current.map((entry) => entry.categoryId === category.categoryId ? { ...entry, active } : entry))} />
                          {canManage && <RemoveButton label={`Quitar ${category.name}`} onClick={() => setRemoval({ id: category.categoryId, kind: "category", label: category.name })} />}
                        </div>
                      </EditorRowActions>
                    </div>
                  </article>
                )} />
            )}
          </section>
        )}
      </div>

      <div
        role="tabpanel"
        id="menu-panel-productos"
        aria-labelledby="menu-tab-productos"
        tabIndex={0}
        hidden={!tabResolved || activeTab !== "productos"}
        className={tabResolved && activeTab === "productos" ? "flex flex-col gap-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" : "hidden"}
      >
        {tabResolved && (
          <>
            <MenuTabHeader description="Precios y grupos de cada producto." icon={<MenuIconPizza size={44} />} title="Productos" />
            <div className="grid min-w-0 gap-5 lg:grid-cols-[20rem_minmax(0,1fr)] xl:grid-cols-[22rem_minmax(0,1fr)]">
              <aside className="flex min-w-0 flex-col gap-4 rounded-2xl border border-border bg-[oklch(98.2%_0.006_230)] p-4 shadow-sm sm:p-5" aria-label="Lista de productos">
                <h2 className="font-heading text-[20px] font-bold text-text">Productos</h2>
                {canManage && (
                  <button type="button" disabled={categories.length === 0} onClick={addProduct}
                    className={uiButton("primary", "flex min-h-12 w-full items-center justify-center gap-2 text-[14px]")}>
                    <MenuIconPlus size={20} /> Agregar producto
                  </button>
                )}
                <div className="relative">
                  <span aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-muted"><MenuIconSearch size={20} /></span>
                  <input type="search" aria-label="Buscar producto" placeholder="Buscar producto..." value={productFilter}
                    onChange={(event) => setProductFilter(event.target.value)}
                    className="h-11 min-h-11 w-full rounded-lg border border-border bg-surface pl-10 pr-3 text-[14px] text-text placeholder:text-text-muted focus-visible:outline-2 focus-visible:outline-accent" />
                </div>
                {products.length === 0 ? <p className="rounded-xl border border-dashed border-border p-4 text-center text-[13px] text-text-muted">No hay productos en este borrador. Agrega uno para comenzar.</p> : (
                  <div className="flex min-w-0 flex-col gap-3">
                    {categories.map((category) => {
                      const inCategory = visibleActiveProducts.filter((entry) => entry.categoryId === category.categoryId);
                      if (inCategory.length === 0) return null;
                      const collapsed = normalizedProductFilter === "" && collapsedProductCategories.includes(category.categoryId);
                      const categoryName = category.name.trim() === "" ? "Categoría sin nombre" : category.name;
                      return (
                        <div key={category.categoryId} className="flex min-w-0 flex-col gap-1">
                          <button type="button" aria-expanded={!collapsed} onClick={() => setCollapsedProductCategories((current) => current.includes(category.categoryId) ? current.filter((id) => id !== category.categoryId) : [...current, category.categoryId])}
                            className="flex min-h-11 items-center gap-2 rounded-lg px-1 text-left font-heading text-[14px] font-bold text-text hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent">
                            <MenuIconChevron direction={collapsed ? "right" : "down"} size={18} className="text-text-muted" />
                            <span className="min-w-0 truncate">{categoryName} <span className="font-semibold">({inCategory.length})</span></span>
                          </button>
                          {!collapsed && (
                            <DragReorderList className="flex flex-col gap-1" disabled={!canManage || normalizedProductFilter !== ""} getKey={(entry) => entry.productId}
                              items={inCategory} itemLabel={(entry) => entry.name} label={`Productos de ${categoryName}`}
                              onMove={(from, to) => setProducts((current) => reorderSubset(current, (entry) => entry.active && entry.categoryId === category.categoryId, from, to))}
                              renderRow={(product, _index, handle) => (
                                <ProductListRow currency={currency} groupCount={groupsForProduct(product, groups).length} handle={handle}
                                  product={product} selected={selectedProduct?.productId === product.productId} supabaseUrl={supabaseUrl}
                                  onSelect={() => selectProduct(product.productId)} />
                              )} />
                          )}
                        </div>
                      );
                    })}
                    {visibleActiveProducts.length === 0 && normalizedProductFilter !== "" && (
                      <p role="status" className="rounded-xl border border-dashed border-border p-4 text-center text-[13px] text-text-muted">No hay productos que coincidan con la búsqueda.</p>
                    )}
                    {visibleArchivedProducts.length > 0 && (
                      <details open={archivedOpen} onToggle={(event) => setArchivedOpen(event.currentTarget.open)} className="rounded-xl border border-border bg-surface/60">
                        <summary ref={archivedSummaryRef} className="flex min-h-11 cursor-pointer items-center gap-2 px-3 text-[13px] font-semibold text-text-muted focus-visible:outline-2 focus-visible:outline-accent">
                          Archivados <span className="text-[12px] font-normal">({visibleArchivedProducts.length})</span>
                        </summary>
                        <div className="flex flex-col gap-1 border-t border-border p-2">
                          <p className="px-1 pb-1 text-[12px] text-text-muted">No aparecen en la captura. Usa el menú del producto para desarchivarlo.</p>
                          {visibleArchivedProducts.map((product) => (
                            <ProductListRow key={product.productId} currency={currency} groupCount={groupsForProduct(product, groups).length} handle={null}
                              product={product} selected={selectedProduct?.productId === product.productId} supabaseUrl={supabaseUrl}
                              onSelect={() => selectProduct(product.productId)} />
                          ))}
                        </div>
                      </details>
                    )}
                  </div>
                )}
              </aside>
              <div className="min-w-0">
                {selectedProduct === null
                  ? <section className="rounded-2xl border border-dashed border-border bg-surface p-6"><EmptyText text="Selecciona un producto o agrega uno para editarlo." /></section>
                  : (
                    <ProductEditor canManage={canManage} categories={categories} catalogGroups={groups} allProducts={products}
                      copyNotice={copiedProductIds.includes(selectedProduct.productId)} currency={currency} editorRef={productEditorRef}
                      groups={groupsForProduct(selectedProduct, groups)} product={selectedProduct} productTab={productDetailTab}
                      supabaseUrl={supabaseUrl} usedImagePaths={usedImagePaths} usedStations={products.map((entry) => entry.stationId)}
                      variantInvalid={variantIssue?.productId === selectedProduct.productId}
                      onApplyPackage={(nextProduct, nextGroups) => {
                        setGroups(nextGroups);
                        setProducts((current) => current.map((entry) => entry.productId === nextProduct.productId ? nextProduct : entry));
                      }}
                      onArchive={() => archiveProduct(selectedProduct.productId)}
                      onCancelPizzaConfig={pizzaSnapshots[selectedProduct.productId] === undefined ? undefined : () => cancelPizzaConfig(selectedProduct.productId)}
                      onDuplicate={() => { void copyProduct(selectedProduct.productId); }}
                      onManageGroups={() => selectTab("modificadores")}
                      onProductChange={(changed) => setProducts((current) => current.map((entry) => entry.productId === changed.productId ? changed : entry))}
                      onProductImageChange={(imagePath) => setProducts((current) => current.map((entry) => entry.productId === selectedProduct.productId ? { ...entry, imagePath } : entry))}
                      onRemove={requestRemoval}
                      onRemoveProduct={() => { void requestProductRemoval(selectedProduct); }}
                      onStartPizzaConfig={() => startPizzaConfig(selectedProduct)}
                      onTabChange={setProductDetailTab}
                      onUnarchive={() => unarchiveProduct(selectedProduct.productId)}
                      onUploadPendingChange={onUploadPendingChange} />
                  )}
              </div>
            </div>
          </>
        )}
      </div>

      <div
        role="tabpanel"
        id="menu-panel-modificadores"
        aria-labelledby="menu-tab-modificadores"
        tabIndex={0}
        hidden={!tabResolved || activeTab !== "modificadores"}
        className={tabResolved && activeTab === "modificadores" ? "flex flex-col gap-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" : "hidden"}
      >
        {tabResolved && (
          <>
            <MenuTabHeader description="Grupos y opciones para tus productos." icon={<MenuIconSliders size={44} />} title="Modificadores" />
            <div className="grid min-w-0 gap-5 lg:grid-cols-[20rem_minmax(0,1fr)] xl:grid-cols-[22rem_minmax(0,1fr)]">
              <aside className="flex min-w-0 flex-col gap-4 rounded-2xl border border-border bg-[oklch(98.2%_0.006_230)] p-4 shadow-sm sm:p-5" aria-label="Grupos de modificadores">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-heading text-[20px] font-bold text-text">Grupos</h2>
                  {normalizedGroupFilter !== "" && <span className="text-[12px] text-text-muted">{filteredGroups.length} de {editableGroups.length}</span>}
                </div>
                {canManage && (
                  <button type="button" onClick={addGroup}
                    className={uiButton("primary", "flex min-h-12 w-full items-center justify-center gap-2 text-[14px]")}>
                    <MenuIconPlus size={20} /> Agregar grupo
                  </button>
                )}
                <div className="relative">
                  <span aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-muted"><MenuIconSearch size={20} /></span>
                  <input type="search" aria-label="Buscar grupo por nombre" placeholder="Buscar grupo por nombre..." value={groupFilter}
                    onChange={(event) => setGroupFilter(event.target.value)}
                    className="h-11 min-h-11 w-full rounded-lg border border-border bg-surface pl-10 pr-3 text-[14px] text-text placeholder:text-text-muted focus-visible:outline-2 focus-visible:outline-accent" />
                </div>
                {editableGroups.length === 0 ? <p className="rounded-xl border border-dashed border-border p-4 text-center text-[13px] text-text-muted">Aún no hay grupos de modificadores. Crea uno y asígnalo a tus productos.</p>
                  : filteredGroups.length === 0 ? <p role="status" className="rounded-xl border border-dashed border-border p-4 text-center text-[13px] text-text-muted">No hay grupos que coincidan con la búsqueda.</p>
                  : (
                    <DragReorderList className="flex flex-col gap-1" disabled={!canManage || normalizedGroupFilter !== ""} getKey={(group) => group.groupId}
                      items={filteredGroups} itemLabel={(group) => group.name} label="Grupos de modificadores"
                      onMove={(from, to) => setGroups((current) => reorderSubset(current, (group) => !packageGroupIds.has(group.groupId), from, to))}
                      renderRow={(group, _index, handle) => (
                        <ModifierGroupListRow assignedCount={groupAssignmentCount(products, group)} group={group} handle={handle} supabaseUrl={supabaseUrl}
                          selected={selectedGroup?.groupId === group.groupId} onSelect={() => selectGroup(group.groupId)} />
                      )} />
                  )}
              </aside>
              <div className="min-w-0">
                {selectedGroup === null
                  ? <section className="rounded-2xl border border-dashed border-border bg-surface p-6"><EmptyText text="Selecciona un grupo o agrega uno para editarlo." /></section>
                  : (
                    <ModifierGroupEditor key={selectedGroup.groupId}
                      canManage={canManage} currency={currency} editorRef={groupEditorRef} group={selectedGroup}
                      assignedProductCount={groupAssignmentCount(products, selectedGroup)}
                      groupCount={editableGroups.length} groupIndex={editableGroups.findIndex((entry) => entry.groupId === selectedGroup.groupId)}
                      supabaseUrl={supabaseUrl} usedImagePaths={usedImagePaths}
                      onAddOption={() => addOption(selectedGroup.groupId)}
                      onChange={(changed) => setGroups((current) => current.map((entry) => entry.groupId === changed.groupId ? changed : entry))}
                      onDuplicate={() => copyGroup(selectedGroup.groupId)}
                      onMoveGroup={(from, to) => setGroups((current) => reorderSubset(current, (group) => !packageGroupIds.has(group.groupId), from, to))}
                      onOptionImageChange={(optionId, imagePath) => setGroups((current) => current.map((entry) => entry.groupId === selectedGroup.groupId ? { ...entry, options: entry.options.map((option) => option.optionId === optionId ? { ...option, imagePath } : option) } : entry))}
                      onRemove={requestRemoval} onUploadPendingChange={onUploadPendingChange} />
                  )}
              </div>
            </div>
          </>
        )}
      </div>
    </form>
  );
}

/**
 * Confirmation pinned to the bottom of the viewport. It used to render at the top of the form, so with the
 * list scrolled down the «×» seemed to do nothing: the question was open but off screen.
 */
function RemovalDialog({ removal, onCancel, onConfirm }: { readonly removal: Removal; readonly onCancel: () => void; readonly onConfirm: () => void }): ReactNode {
  // Initial focus on the safe choice: an accidental Enter cancels instead of removing.
  const cancelButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { cancelButton.current?.focus(); }, [removal]);
  return (
    <section role="alertdialog" aria-labelledby="remove-title" aria-describedby="remove-description"
      onKeyDown={(event) => { if (event.key === "Escape") onCancel(); }}
      className="fixed inset-x-3 bottom-3 z-50 mx-auto max-w-lg rounded-xl border border-[oklch(80%_0.09_45)] bg-[oklch(97%_0.025_70)] p-4 shadow-xl">
      <h2 id="remove-title" className="font-heading text-[14px] font-semibold">¿Quitar “{removal.label}” del borrador?</h2>
      <p id="remove-description" className="mt-1 text-[12px] text-text-muted">La publicación anterior seguirá intacta. {removal.kind === "group" ? "El grupo también dejará de ofrecerse en todos los productos que lo tienen asignado." : "Si contiene elementos dependientes, también se quitarán de esta nueva versión."}</p>
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={onConfirm} className="min-h-11 rounded-lg bg-error px-4 py-2 text-[13px] font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">Sí, quitar</button>
        <button ref={cancelButton} type="button" onClick={onCancel} className="min-h-11 rounded-lg border border-border bg-surface px-4 py-2 text-[13px] font-semibold focus-visible:outline-2 focus-visible:outline-accent">Cancelar</button>
      </div>
    </section>
  );
}

/**
 * Selected product editor: header with photo and actions, compact main fields and tabs for
 * sizes, modifier groups, recipe and tax. Mirrors the reference layout while keeping every
 * existing menu capability.
 */
function ProductEditor({ copyNotice, editorRef, usedStations, usedImagePaths, variantInvalid, canManage, categories, currency, catalogGroups, allProducts, groups, product, productTab, supabaseUrl, onApplyPackage, onArchive, onCancelPizzaConfig, onDuplicate, onManageGroups, onProductChange, onProductImageChange, onRemove, onRemoveProduct, onStartPizzaConfig, onTabChange, onUnarchive, onUploadPendingChange }: {
  readonly copyNotice: boolean;
  readonly editorRef: RefObject<HTMLElement | null>;
  readonly usedStations: readonly string[];
  readonly usedImagePaths: readonly string[];
  readonly variantInvalid: boolean;
  readonly canManage: boolean;
  readonly categories: readonly MenuCategoryV1[];
  readonly currency: string;
  /** Every group of the restaurant catalog (the multiselect lists them all). */
  readonly catalogGroups: readonly MenuModifierGroupV1[];
  /** Every product of the draft (the package builder picks its component products here). */
  readonly allProducts: readonly MenuProductV1[];
  /** The groups this product currently offers. */
  readonly groups: readonly MenuModifierGroupV1[];
  readonly product: MenuProductV1;
  readonly productTab: ProductDetailTab;
  readonly supabaseUrl: string;
  readonly onApplyPackage: (product: MenuProductV1, groups: readonly MenuModifierGroupV1[]) => void;
  readonly onArchive: () => void;
  readonly onCancelPizzaConfig?: (() => void) | undefined;
  readonly onDuplicate: () => void;
  readonly onManageGroups?: (() => void) | undefined;
  readonly onProductChange: (product: MenuProductV1) => void;
  readonly onProductImageChange: (imagePath: string | null) => void;
  readonly onRemove: (removal: Removal) => void;
  readonly onRemoveProduct: () => void;
  readonly onStartPizzaConfig: () => void;
  readonly onTabChange: (tab: ProductDetailTab) => void;
  readonly onUnarchive: () => void;
  readonly onUploadPendingChange: (pending: boolean) => void;
}): ReactNode {
  const change = (patch: Partial<MenuProductV1>): void => onProductChange({ ...product, ...patch });
  const tax = product.tax;
  const variants = product.variants ?? [];
  const fraction = editorProductFraction(product);
  const changeVariant = (variantId: string, patch: Partial<MenuProductVariantV1>): void =>
    change({ variants: variants.map((variant) => variant.variantId === variantId ? { ...variant, ...patch } : variant) });
  const addVariant = (): void => change({ variants: [...variants, {
    active: true, displayOrder: nextDisplayOrder(variants), name: "", sku: null,
    unitPriceMinor: 0, variantId: crypto.randomUUID(),
  }] });
  const moveVariant = (from: number, to: number): void => change({ variants: reorder(variants, from, to) });
  const packageManagedProduct = product.package !== undefined;
  const activeTab = productTab === "impuesto" && tax === null
    ? "tamanos"
    : productTab === "receta" && packageManagedProduct ? "tamanos" : productTab;
  const freeGroupQuotas = freeGroupQuantityMap(product);
  const packageGroupIds = useMemo(() => packageGeneratedGroupIds(allProducts), [allProducts]);
  const reusableCatalogGroups = useMemo(() => catalogGroups.filter((group) => !packageGroupIds.has(group.groupId)), [catalogGroups, packageGroupIds]);
  const packageManagedGroupIds = useMemo(() => new Set(packageManagedProduct ? [
    ...(product.package?.slots.map((slot) => slot.groupId) ?? []),
    ...(product.package?.freeGroups.map((entry) => entry.sourceGroupId) ?? []),
    ...(product.package?.freeGroups.filter((entry) => entry.groupId !== entry.sourceGroupId).map((entry) => entry.groupId) ?? []),
  ] : []), [packageManagedProduct, product.package]);
  const selectableReusableGroups = useMemo(
    () => reusableCatalogGroups.filter((group) => !packageManagedGroupIds.has(group.groupId)),
    [reusableCatalogGroups, packageManagedGroupIds],
  );
  const visibleGroups = packageManagedProduct
    ? groups.filter((group) => !packageGroupIds.has(group.groupId) && !packageManagedGroupIds.has(group.groupId))
    : groups;
  const assignedReusableGroups = groupsForProduct(product, selectableReusableGroups).length;
  const clearAllGroups = (): void => {
    if (packageManagedProduct) {
      let next = product;
      for (const group of groupsForProduct(product, selectableReusableGroups)) next = unassignGroup(next, group.groupId);
      onProductChange(next);
      return;
    }
    onProductChange(unassignAllGroups(product, catalogGroups));
  };
  const productLabel = product.name.trim() || "este producto";
  const tabs: readonly { readonly id: ProductDetailTab; readonly icon: ReactNode; readonly label: string }[] = [
    { id: "tamanos", icon: <MenuIconRuler size={20} />, label: `Tamaños (${variants.length})` },
    { id: "grupos", icon: <MenuIconLayers size={20} />, label: `Grupos (${visibleGroups.length})` },
    ...(packageManagedProduct ? [] : [{ id: "receta" as const, icon: <MenuIconPizza size={20} />, label: "Receta" }]),
    { id: "paquete", icon: <MenuIconChecklist size={20} />, label: "Paquete" },
    ...(tax !== null ? [{ id: "impuesto" as const, icon: <MenuIconReceipt size={20} />, label: "Impuesto" }] : []),
  ];
  return (
    <article ref={editorRef} data-product-id={product.productId} className="flex min-w-0 scroll-mt-32 flex-col gap-5 rounded-2xl border border-border bg-surface p-4 shadow-sm sm:p-5 lg:p-6">
      <header className="flex min-w-0 flex-wrap items-start gap-3">
        <MenuPhoto variant="hero" heading={
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="break-words font-heading text-[22px] font-bold leading-tight text-text">{product.name.trim() || "Producto sin nombre"}</h2>
            {!product.active && <span className="rounded-full bg-bg px-2.5 py-1 text-[11px] font-semibold text-text-muted">Archivado</span>}
          </div>
        } canManage={canManage} imagePath={product.imagePath} name={product.name} supabaseUrl={supabaseUrl} target="product" targetId={product.productId} usedImagePaths={usedImagePaths}
          onChange={onProductImageChange} onUploadPendingChange={onUploadPendingChange} />
        {canManage && <div className="ml-auto shrink-0"><ProductActionsMenu label={`Opciones de ${productLabel}`} actions={[
          { label: product.active ? "Archivar" : "Desarchivar", onSelect: product.active ? onArchive : onUnarchive },
          { danger: true, label: "Remover", onSelect: onRemoveProduct },
          { label: "Duplicar", onSelect: onDuplicate },
        ]} /></div>}
      </header>

      {copyNotice && <p role="status" className="rounded-lg bg-accent-soft px-3 py-2 text-[12px]">Copia de otro producto. La foto no se copia; súbela de nuevo.</p>}
      {!product.active && <p role="status" className="rounded-lg bg-bg px-3 py-2 text-[12px] text-text-muted">Producto archivado: no aparece en la captura de pedidos. Usa el menú ⋮ para desarchivarlo.</p>}

      <div className="grid grid-cols-1 items-start gap-x-4 gap-y-3 md:grid-cols-2 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,0.9fr)_minmax(0,1.05fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <TextInput disabled={!canManage} label="Nombre del producto" inputAriaLabel="Producto" maxLength={120} value={product.name} onChange={(name) => change({ name })} />
        <div className="flex min-w-0 flex-col gap-1">
          <MoneyInput key={product.productId} hint="Precio de venta por unidad en la moneda del restaurante. Si el producto tiene tamaños, cada tamaño usa su propio precio." disabled={!canManage} currency={currency}
            value={product.unitPriceMinor} onChange={(unitPriceMinor) => change({ unitPriceMinor })} />
          <CheckField className="flex min-h-11 items-center gap-1.5 text-[13px] font-medium text-text" labelClassName="cursor-pointer whitespace-nowrap"
            hint="Marca si este producto causa IVA u otro impuesto. El impuesto se calcula siempre en el servidor con la regla indicada aquí." label="Aplicar impuesto">{(id) =>
            <input id={id} disabled={!canManage} type="checkbox" className="size-5 shrink-0 accent-accent" checked={tax !== null}
              onChange={(event) => change({ tax: event.target.checked ? { inclusion: "included", name: "IVA", rateDenominator: 100, rateNumerator: 16, taxId: "iva", taxRuleVersion: "1" } : null })} />}
          </CheckField>
        </div>
        <EditorField hint="Unidad con la que se vende este producto; se muestra en la captura y la comanda." label="Unidad">
          {(id) => (
            <select id={id} disabled={!canManage} value={product.unit} onChange={(event) => change({ unit: event.target.value })} className={MENU_FIELD_CONTROL_CLASS}>
              {unitOptions(product.unit).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          )}
        </EditorField>
        <EditorField hint="Sección de la carta donde aparece este producto; el operador navega por categorías." label="Categoría">
          {(id) => (
            <select id={id} disabled={!canManage} value={product.categoryId} onChange={(event) => change({ categoryId: event.target.value })} className={MENU_FIELD_CONTROL_CLASS}>
              {categories.map((category) => <option key={category.categoryId} value={category.categoryId}>{category.name}</option>)}
            </select>
          )}
        </EditorField>
        <StationSelect width="w-full" disabled={!canManage} usedStations={usedStations} value={product.stationId} onChange={(stationId) => change({ stationId })} />
      </div>

      <div className="border-t border-border pt-1">
        <div role="tablist" aria-label={`Configuración de ${productLabel}`} className="flex flex-wrap items-center gap-x-2 border-b border-border">
          {tabs.map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <button key={tab.id} type="button" role="tab" id={`product-tab-${product.productId}-${tab.id}`} aria-selected={selected}
                aria-controls={`product-panel-${product.productId}-${tab.id}`} tabIndex={selected ? 0 : -1} onClick={() => onTabChange(tab.id)}
                className={`inline-flex min-h-11 items-center gap-2 rounded-t-lg border-b-2 px-3 text-[14px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent ${selected ? "border-accent text-accent" : "border-transparent text-text-muted hover:text-text"}`}>
                {tab.icon}{tab.label}
              </button>
            );
          })}
        </div>

        <div className="pt-4" role="tabpanel" id={`product-panel-${product.productId}-${activeTab}`} aria-labelledby={`product-tab-${product.productId}-${activeTab}`}>
          {activeTab === "tamanos" && (
            <div className="flex flex-col gap-3">
              <div className="flex justify-end">
                {canManage && <AddButton label="Añadir tamaño" disabled={variants.length >= MENU_PRODUCT_MAX_VARIANTS} onClick={addVariant} />}
              </div>
              {variants.length === 0 ? (
                <p role="status" className="rounded-xl border border-dashed border-border p-5 text-center text-[13px] text-text-muted">Sin tamaños. Se cobra el precio del producto.</p>
              ) : (
                <div className="overflow-hidden rounded-xl border border-border">
                  <div className="hidden items-center gap-3 bg-accent-soft/60 px-4 py-3 text-[13px] font-semibold text-text lg:grid lg:grid-cols-[2.5rem_minmax(0,1fr)_minmax(9rem,14rem)_5rem_3rem]">
                    <span aria-hidden="true" />
                    <span className="inline-flex items-center gap-1.5">Nombre del tamaño <FieldHint label="Nombre del tamaño" text="Cómo se llama esta presentación, por ejemplo Chica, Mediana o Familiar. No se puede repetir en el mismo producto." /></span>
                    <span className="inline-flex items-center gap-1.5">Precio del tamaño <FieldHint label="Precio del tamaño" text="Precio de venta de esta presentación en la moneda del restaurante." /></span>
                    <span>Activo</span>
                    <span className="sr-only">Eliminar</span>
                  </div>
                  {variants.map((variant, variantIndex) => (
                    <div key={variant.variantId} {...reorderRowProps(`variants-${product.productId}`, variantIndex)}
                      className="group grid grid-cols-1 gap-3 border-t border-border bg-surface px-4 py-3 first:border-t-0 lg:grid-cols-[2.5rem_minmax(0,1fr)_minmax(9rem,14rem)_5rem_3rem] lg:items-center">
                      <span className="inline-flex items-center lg:opacity-40 lg:focus-within:opacity-100 lg:group-hover:opacity-100">
                        {canManage && <ReorderHandle count={variants.length} disabled={!canManage} index={variantIndex} listKey={`variants-${product.productId}`} onMove={moveVariant} />}
                      </span>
                      <TextInput disabled={!canManage} label="Nombre del tamaño" labelClassName="lg:sr-only" invalid={variantInvalid} maxLength={80} value={variant.name}
                        onChange={(name) => changeVariant(variant.variantId, { name })} />
                      <MoneyInput key={variant.variantId} disabled={!canManage} label="Precio del tamaño" labelClassName="lg:sr-only" currency={currency}
                        value={variant.unitPriceMinor} onChange={(unitPriceMinor) => changeVariant(variant.variantId, { unitPriceMinor })} />
                      <div className="flex min-h-11 items-center lg:justify-center">
                        <TableCheckbox ariaLabel={`Activo: ${variant.name || "tamaño"}`} disabled={!canManage} checked={variant.active}
                          onChange={(active) => changeVariant(variant.variantId, { active })} />
                      </div>
                      <div className="flex min-h-11 items-center justify-end lg:justify-center">
                        {canManage && <IconTrashButton label={`Quitar tamaño ${variant.name || "nuevo"}`}
                          onClick={() => onRemove({ id: variant.variantId, groupId: product.productId, kind: "variant", label: variant.name || "tamaño nuevo", unnamed: variant.name.trim() === "" })} />}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === "grupos" && (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-heading text-[16px] font-bold text-text">Grupos de modificadores</h3>
                  <p className="mt-1 text-[13px] text-text-muted">
                    {packageManagedProduct
                      ? "Agrega grupos reutilizables adicionales si los necesitas. Los componentes y grupos gratis del paquete se configuran en la pestaña «Paquete»."
                      : "Elige los grupos que se ofrecerán al capturar este producto."}
                  </p>
                  {!packageManagedProduct && (product.freeIngredientCount ?? 0) > 0 && (product.freeModifierGroupCounts ?? []).length === 0 && (
                    <p className="mt-1 text-[12px] font-semibold text-success">Ingredientes gratis (N): {product.freeIngredientCount} en los grupos base.</p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <GroupMultiSelect canManage={canManage} catalogGroups={selectableReusableGroups} product={product} onManageGroups={onManageGroups}
                    onChange={(groupId, assigned) => onProductChange(assigned
                      ? toggleGroupAssignment(product, groupId, true, selectableReusableGroups)
                      : unassignGroup(product, groupId))} />
                  {canManage && <>
                    <button type="button"
                      aria-label="Agregar todos los grupos de modificadores al producto"
                      disabled={selectableReusableGroups.length === 0 || assignedReusableGroups >= selectableReusableGroups.length}
                      onClick={() => onProductChange(assignAllGroups(product, selectableReusableGroups))}
                      className={uiButton("secondary", "min-h-11 px-3 text-[12px]")}>Agregar todos</button>
                    <button type="button"
                      aria-label="Quitar todos los grupos de modificadores del producto"
                      disabled={visibleGroups.length === 0}
                      onClick={clearAllGroups}
                      className={uiButton("secondary", "min-h-11 px-3 text-[12px]")}>Quitar todos</button>
                  </>}
                </div>
              </div>
              {visibleGroups.length === 0 ? (
                <p role="status" className="rounded-xl border border-dashed border-border p-4 text-center text-[13px] text-text-muted">
                  {packageManagedProduct
                    ? "Sin grupos reutilizables adicionales. Los grupos del paquete se configuran en la pestaña «Paquete»."
                    : "Sin grupos asignados. Usa el botón de grupos para agregar los que necesite este producto."}
                </p>
              ) : (
                <ul className="grid gap-2 sm:grid-cols-2">
                  {visibleGroups.map((group) => {
                    const initial = group.name.trim().charAt(0).toLocaleUpperCase("es-MX") || "G";
                    const freeQuantity = packageManagedProduct ? undefined : freeGroupQuotas.get(group.groupId);
                    const includedChoice = !packageManagedProduct && isIncludedChoiceGroup(group);
                    return <li key={group.groupId} className="flex min-w-0 items-center gap-3 rounded-xl border border-border bg-surface px-3 py-2.5">
                      <span aria-hidden="true" className="flex size-9 min-h-9 min-w-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[13px] font-bold text-accent-hover">{initial}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-semibold text-text">{group.name.trim() || "Grupo sin nombre"}</span>
                        <span className="block text-[12px] text-text-muted">{group.options.length} {group.options.length === 1 ? "opción" : "opciones"}
                          {freeQuantity !== undefined && freeQuantity > 0 && <> · <span className="font-semibold text-success">{freeQuantity} gratis</span></>}
                          {includedChoice && <> · <span className="font-semibold text-accent-hover">1 obligatoria</span></>}
                        </span>
                      </span>
                      <span className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-semibold ${group.active ? "bg-success-bg text-success" : "bg-bg text-text-muted"}`}>{group.active ? "Activo" : "Inactivo"}</span>
                    </li>;
                  })}
                </ul>
              )}
              {fraction.enabled && (
                <section className="rounded-xl border border-border bg-bg/30 p-4">
                  <FractionEditor canManage={canManage} groups={visibleGroups} notice={legacyFractionNotice(product)} productName={product.name}
                    fraction={fraction} onChange={(next) => change({ fraction: next })} />
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[12px] text-text-muted">Mitades por sabores (modelo anterior)</span>
                    {canManage && <button type="button" className={uiButton("secondary")}
                      onClick={() => change({ fraction: { ...fraction, enabled: false } })}>Desactivar</button>}
                  </div>
                </section>
              )}
            </div>
          )}

          {activeTab === "receta" && (product.pizzaMode !== undefined
            ? <PizzaV2Editor canManage={canManage} currency={currency} groups={groups} product={product} supabaseUrl={supabaseUrl}
                onCancel={onCancelPizzaConfig}
                onChange={onProductChange} />
            : <div className="flex flex-col items-start gap-3">
                <h3 className="font-heading text-[18px] font-bold text-text">Receta de la especialidad</h3>
                <p className="text-[13px] text-text-muted">Este producto todavía no usa el modelo de especialidades de pizza. Configúralo para marcar ingredientes de la receta y extras cobrados.</p>
                {canManage && <button type="button" className={uiButton("secondary")} onClick={onStartPizzaConfig}>Configurar especialidades</button>}
              </div>)}

          {activeTab === "paquete" && (
            <PackageBuilder key={product.productId} allProducts={allProducts} canManage={canManage} categories={categories} catalogGroups={catalogGroups}
              product={product} supabaseUrl={supabaseUrl} onApply={onApplyPackage} />
          )}

          {activeTab === "impuesto" && tax !== null && (
            <div className="flex flex-col gap-2">
              <div className="grid gap-3 sm:grid-cols-2">
                <TextInput disabled={!canManage} hint="Nombre que se imprime en el ticket, por ejemplo IVA." label="Nombre fiscal" maxLength={80} value={tax.name} onChange={(name) => change({ tax: { ...tax, name } })} />
                <p className="self-end py-2 text-[12px] text-text-muted">Tasa: {tax.rateDenominator === 0 ? "--" : `${tax.rateNumerator / tax.rateDenominator * 100} %`}</p>
              </div>
              <details className="mt-2" onInvalidCapture={(event) => { event.currentTarget.open = true; }}>
                <summary className="min-h-11 cursor-pointer py-3 text-[12px] font-semibold lg:min-h-9 lg:py-2">Avanzado</summary>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
                  <TextInput disabled={!canManage} hint="Identificador corto del impuesto, por ejemplo iva. Sirve para agrupar impuestos en reportes." label="Clave" maxLength={64} value={tax.taxId} onChange={(taxId) => change({ tax: { ...tax, taxId } })} />
                  <TextInput disabled={!canManage} hint="Versión de la regla de cálculo. Cámbiala sólo si el impuesto cambia; las ventas anteriores conservan la suya." label="Versión regla" maxLength={64} value={tax.taxRuleVersion} onChange={(taxRuleVersion) => change({ tax: { ...tax, taxRuleVersion } })} />
                  <NumberInput disabled={!canManage} hint="Parte de arriba de la tasa como fracción. Para 16 % escribe 16." label="Numerador" min={0} max={1_000_000} value={tax.rateNumerator} onChange={(rateNumerator) => change({ tax: { ...tax, rateNumerator } })} />
                  <NumberInput disabled={!canManage} hint="Parte de abajo de la tasa como fracción. Para 16 % escribe 100." label="Denominador" min={1} max={1_000_000} value={tax.rateDenominator} onChange={(rateDenominator) => change({ tax: { ...tax, rateDenominator } })} />
                  <EditorField hint="Incluido: el precio ya trae el impuesto. Adicional: el impuesto se suma al precio al cobrar." label="Tratamiento">{(id) =>
                    <select id={id} disabled={!canManage} value={tax.inclusion} onChange={(event) => change({ tax: { ...tax, inclusion: event.target.value as "excluded" | "included" } })} className={MENU_FIELD_CONTROL_CLASS}>
                      <option value="included">Incluido</option><option value="excluded">Adicional</option>
                    </select>}</EditorField>
                </div>
              </details>
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

function PackageThumb({ className = "size-10", imagePath, label, supabaseUrl }: {
  readonly className?: string;
  readonly imagePath: string | null | undefined;
  readonly label: string;
  readonly supabaseUrl: string;
}): ReactNode {
  const url = menuImagePublicUrl(supabaseUrl, imagePath ?? null);
  const initial = label.trim().charAt(0).toLocaleUpperCase("es-MX") || "?";
  return <span aria-hidden="true" data-package-thumb={url === null ? "fallback" : "image"} className={`inline-flex ${className} shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-accent-soft text-[12px] font-bold text-accent-hover`}>
    {url === null ? initial : <img src={url} alt="" loading="lazy" className="size-full object-cover" />}
  </span>;
}

function PackageBuilder({ allProducts, canManage, categories, catalogGroups, product, supabaseUrl, onApply }: {
  readonly allProducts: readonly MenuProductV1[];
  readonly canManage: boolean;
  readonly categories: readonly MenuCategoryV1[];
  readonly catalogGroups: readonly MenuModifierGroupV1[];
  readonly product: MenuProductV1;
  readonly supabaseUrl: string;
  readonly onApply: (product: MenuProductV1, groups: readonly MenuModifierGroupV1[]) => void;
}): ReactNode {
  const willConvertPizza = product.package === undefined && product.pizzaMode !== undefined;
  const [draft, setDraft] = useState<MenuProductPackageV1>(() => {
    const current = packageConfigOf(product);
    return {
      freeGroups: current.freeGroups.map((entry) => ({ ...entry })),
      slots: current.slots.map((slot) => ({ ...slot, productIds: [...slot.productIds] })),
    };
  });
  const [notice, setNotice] = useState<string | null>(null);
  const hasExistingPackage = product.package !== undefined;
  const clearing = draft.slots.length === 0 && draft.freeGroups.length === 0;
  const issue = clearing && hasExistingPackage ? null : packageDraftIssue(draft);
  const generatedIds = packageGeneratedGroupIds(allProducts);
  const selectableProducts = allProducts.filter((entry) => entry.active && entry.productId !== product.productId && entry.package === undefined);
  const sourceGroups = catalogGroups.filter((group) => group.active && !generatedIds.has(group.groupId) && group.options.some((option) => option.active));
  const usedSources = new Set(draft.freeGroups.map((entry) => entry.sourceGroupId));
  const nextFreeSource = sourceGroups.find((group) => !usedSources.has(group.groupId));
  const updateSlot = (slotId: string, patch: Partial<MenuProductPackageV1["slots"][number]>): void => {
    setNotice(null);
    setDraft((current) => ({
      ...current,
      slots: current.slots.map((slot) => slot.slotId === slotId ? { ...slot, ...patch } : slot),
    }));
  };
  const updateFreeGroup = (groupId: string, patch: Partial<MenuProductPackageV1["freeGroups"][number]>): void => {
    setNotice(null);
    setDraft((current) => ({
      ...current,
      freeGroups: current.freeGroups.map((entry) => {
        if (entry.groupId !== groupId) return entry;
        const sourceGroupId = patch.sourceGroupId ?? entry.sourceGroupId;
        return { ...entry, groupId: sourceGroupId, ...patch, sourceGroupId };
      }),
    }));
  };
  const removeSlot = (slotId: string): void => {
    setNotice(null);
    setDraft((current) => ({ ...current, slots: current.slots.filter((entry) => entry.slotId !== slotId) }));
  };
  const apply = (): void => {
    if (issue !== null) return;
    const applied = applyPackageConfig(product, allProducts, catalogGroups, draft);
    onApply(applied.product, applied.groups);
    setNotice(clearing && hasExistingPackage
      ? "Paquete quitado del borrador. Guarda los cambios y publica para que quede en línea."
      : "Paquete aplicado al borrador. Los componentes y cupos gratis quedaron configurados; guarda los cambios y publica para que queden en línea.");
  };
  return <div className="grid gap-4" data-testid="package-builder">
    {willConvertPizza && <p role="note" className="rounded-xl border border-border bg-accent-soft/50 px-3.5 py-2.5 text-[12px] text-text">
      Este producto usa la Receta de pizza. Al aplicar el paquete se convertirá en paquete y la Receta dejará de usarse.
    </p>}
    <section className="grid gap-3 rounded-xl border border-border bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-heading text-[16px] font-bold text-text">Componentes del paquete</h3>
          <p className="mt-1 text-[12px] text-text-muted">Cada componente se elige una vez al tomar el pedido. Los productos elegidos van incluidos en el precio del paquete; su precio individual no se suma.</p>
        </div>
        {canManage && <button type="button" disabled={selectableProducts.length === 0 || draft.slots.length >= 30}
          onClick={() => { setNotice(null); setDraft((current) => ({ ...current, slots: [...current.slots, newPackageSlot()] })); }}
          className={uiButton("secondary", "min-h-11")}>Agregar componente</button>}
      </div>
      {draft.slots.length === 0 && <p role="status" className="rounded-lg border border-dashed border-border p-3 text-[13px] text-text-muted">Sin componentes. Agrega uno para elegir, por ejemplo, refresco o papas.</p>}
      {draft.slots.map((slot, index) => <article key={slot.slotId} className="grid gap-3 rounded-xl border border-border bg-bg/30 p-3">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[12rem] flex-1">
            <TextInput disabled={!canManage} label={`Nombre del componente ${index + 1}`} maxLength={80} value={slot.name}
              onChange={(name) => updateSlot(slot.slotId, { name })} />
          </div>
          {canManage && <button type="button" aria-label={`Quitar componente ${slot.name || index + 1}`}
            onClick={() => removeSlot(slot.slotId)}
            className={uiButton("secondary", "min-h-11 text-[12px]")}>Quitar componente</button>}
        </div>
        <fieldset className="grid gap-2">
          <legend className="text-[12px] font-semibold text-text">Productos que puede elegir el operador</legend>
          {selectableProducts.length === 0
            ? <p role="status" className="text-[12px] text-text-muted">No hay otros productos activos en el borrador.</p>
            : <PackageComponentPicker canManage={canManage} categories={categories} products={selectableProducts}
              selectedIds={slot.productIds} supabaseUrl={supabaseUrl}
              onToggle={(productId, checked) => updateSlot(slot.slotId, {
                productIds: checked
                  ? [...slot.productIds, productId]
                  : slot.productIds.filter((id) => id !== productId),
              })} />}
        </fieldset>
      </article>)}
    </section>
    <section className="grid gap-3 rounded-xl border border-border bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-heading text-[16px] font-bold text-text">Cupos gratis por grupo</h3>
          <p className="mt-1 text-[12px] text-text-muted">Elige un grupo de modificadores y cuántas opciones van gratis en el paquete. El grupo conserva sus precios: las primeras opciones elegidas no cobran y las adicionales cuestan su precio normal.</p>
        </div>
        {canManage && <button type="button" disabled={nextFreeSource === undefined || draft.freeGroups.length >= 30}
          onClick={() => {
            if (nextFreeSource === undefined) return;
            setNotice(null);
            setDraft((current) => ({ ...current, freeGroups: [...current.freeGroups, newPackageFreeGroup(nextFreeSource.groupId)] }));
          }}
          className={uiButton("secondary", "min-h-11")}>Agregar cupo gratis</button>}
      </div>
      {sourceGroups.length === 0 && <p role="status" className="rounded-lg border border-dashed border-border p-3 text-[13px] text-text-muted">No hay grupos de modificadores activos con opciones para agregar un cupo gratis.</p>}
      {draft.freeGroups.map((entry) => {
        const selectedSource = sourceGroups.find((group) => group.groupId === entry.sourceGroupId);
        return <div key={entry.groupId} className="flex flex-wrap items-end gap-2 rounded-xl border border-border bg-bg/30 p-3">
          <div className="flex min-w-[12rem] flex-1 items-end gap-2">
            <PackageThumb imagePath={selectedSource?.imagePath ?? null} label={selectedSource?.name ?? "Grupo"} supabaseUrl={supabaseUrl} />
            <label className="grid min-w-0 flex-1 gap-1">
              <span className="text-[12px] font-semibold text-text">Grupo de modificadores</span>
              <select disabled={!canManage} value={entry.sourceGroupId}
                onChange={(event) => updateFreeGroup(entry.groupId, { sourceGroupId: event.target.value })}
                className={MENU_FIELD_CONTROL_CLASS}>
                {sourceGroups.filter((group) => group.groupId === entry.sourceGroupId
                  || !draft.freeGroups.some((other) => other.groupId !== entry.groupId && other.sourceGroupId === group.groupId))
                  .map((group) => <option key={group.groupId} value={group.groupId}>{group.name.trim() || "Grupo sin nombre"}</option>)}
              </select>
            </label>
          </div>
          <label className="grid w-32 gap-1">
            <span className="text-[12px] font-semibold text-text">Opciones gratis</span>
            <input type="number" inputMode="numeric" min={1} max={1_000} step={1} disabled={!canManage} value={entry.freeQuantity}
              onChange={(event) => updateFreeGroup(entry.groupId, { freeQuantity: event.target.valueAsNumber })}
              className={MENU_FIELD_CONTROL_CLASS} />
          </label>
          {canManage && <button type="button" aria-label="Quitar cupo gratis del grupo"
            onClick={() => { setNotice(null); setDraft((current) => ({ ...current, freeGroups: current.freeGroups.filter((other) => other.groupId !== entry.groupId) })); }}
            className={uiButton("secondary", "min-h-11 text-[12px]")}>Quitar</button>}
        </div>;
      })}
    </section>
    {issue !== null && <p role="status" className="rounded-lg bg-bg px-3 py-2 text-[12px] text-text-muted">{issue}</p>}
    {notice !== null && <p role="status" className="rounded-lg bg-accent-soft px-3 py-2 text-[12px] text-text">{notice}</p>}
    {canManage && <div className="flex justify-end">
      <button type="button" disabled={issue !== null} onClick={apply}
        className={uiButton("primary", "min-h-11")}>{clearing && hasExistingPackage ? "Quitar paquete" : "Aplicar paquete"}</button>
    </div>}
  </div>;
}

function PackageComponentPicker({ canManage, categories, products, selectedIds, supabaseUrl, onToggle }: {
  readonly canManage: boolean;
  readonly categories: readonly MenuCategoryV1[];
  readonly products: readonly MenuProductV1[];
  readonly selectedIds: readonly string[];
  readonly supabaseUrl: string;
  readonly onToggle: (productId: string, checked: boolean) => void;
}): ReactNode {
  const id = useId();
  const groups = useMemo(() => {
    const knownCategories = new Set(categories.map((category) => category.categoryId));
    const grouped = categories.map((category) => ({
      id: category.categoryId,
      name: category.name.trim() === "" ? "Categoría sin nombre" : category.name.trim(),
      products: products.filter((product) => product.categoryId === category.categoryId),
    })).filter((entry) => entry.products.length > 0);
    const uncategorized = products.filter((product) => !knownCategories.has(product.categoryId));
    if (uncategorized.length > 0) grouped.push({ id: "__uncategorized__", name: "Otros", products: uncategorized });
    return grouped;
  }, [categories, products]);
  const [expandedIds, setExpandedIds] = useState<readonly string[]>(() => groups
    .filter((group) => group.products.some((product) => selectedIds.includes(product.productId)))
    .map((group) => group.id));
  const toggle = (groupId: string): void => {
    setExpandedIds((current) => current.includes(groupId)
      ? current.filter((entry) => entry !== groupId)
      : [...current, groupId]);
  };
  return <div className="grid gap-2">
    {groups.map((group) => {
      const expanded = expandedIds.includes(group.id);
      const selectedCount = group.products.filter((product) => selectedIds.includes(product.productId)).length;
      const panelId = `${id}-${group.id}`;
      return <div key={group.id} className="overflow-hidden rounded-xl border border-border bg-surface">
        <button type="button" aria-expanded={expanded} aria-controls={panelId} onClick={() => toggle(group.id)}
          className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-[13px] font-semibold text-text hover:bg-bg focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
          <MenuIconChevron direction={expanded ? "down" : "right"} size={18} className="shrink-0 text-text-muted" />
          <span className="min-w-0 flex-1 truncate">{group.name}</span>
          {selectedCount > 0 && <span className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent-hover">{selectedCount} seleccionado{selectedCount === 1 ? "" : "s"}</span>}
          <span className="shrink-0 rounded-full bg-bg px-2 py-0.5 text-[11px] font-semibold text-text-muted">{group.products.length}</span>
        </button>
        {expanded && <div id={panelId} className="grid gap-1 border-t border-border p-2 sm:grid-cols-2">
          {group.products.map((candidate) => {
            const selected = selectedIds.includes(candidate.productId);
            return <label key={candidate.productId} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 text-[13px] ${selected ? "border-accent bg-accent-soft" : "border-border bg-surface"}`}>
              <PackageThumb className="size-8" imagePath={candidate.imagePath} label={candidate.name} supabaseUrl={supabaseUrl} />
              <input type="checkbox" className="size-5 shrink-0 accent-accent" disabled={!canManage} checked={selected}
                onChange={(event) => onToggle(candidate.productId, event.target.checked)} />
              <span className="min-w-0 flex-1 truncate">{candidate.name.trim() || "Producto sin nombre"}</span>
              <span className="shrink-0 text-[11px] text-text-muted">incluido</span>
            </label>;
          })}
        </div>}
      </div>;
    })}
  </div>;
}

const GROUP_CHOICE_HINTS = {
  flavors: "Cada opción del grupo es un sabor: una combinación ya definida con su precio fijo (por ejemplo Hawaiana). El operador elige un sabor por mitad.",
  ingredients: "Sus opciones sirven para armar una mitad ingrediente por ingrediente y como extras de una mitad con sabor; cada ingrediente cuesta media porción. Déjalo vacío si no ofreces armar ni extras.",
} as const;

/**
 * «Permitir mitades» once per product (every size, or the product itself without sizes): switch, flavor group,
 * ingredient group (to build a half and for extras) and removable ingredients.
 */
function FractionEditor({ canManage, fraction, groups, notice, onChange }: {
  readonly canManage: boolean;
  readonly fraction: MenuProductFractionV1;
  readonly groups: readonly MenuModifierGroupV1[];
  readonly notice: string | null;
  readonly productName: string;
  readonly onChange: (fraction: MenuProductFractionV1) => void;
}): ReactNode {
  const update = (patch: Partial<MenuProductFractionV1>): void => onChange({ ...fraction, ...patch });
  const groupName = (group: MenuModifierGroupV1): string => group.name || "Grupo sin nombre";
  const flavorEligible = groups.filter((group) => group.groupId !== fraction.extraGroupId);
  const usedAsIngredients = groups.find((group) => group.groupId === fraction.extraGroupId);
  const select = MENU_FIELD_CONTROL_CLASS;
  return <div className="grid gap-3 sm:col-span-full">
    <h3 className="font-heading text-[13px] font-semibold">Mitades</h3>
    {notice !== null && <p role="status" className="rounded-lg bg-accent-soft px-3 py-2 text-[12px]">{notice}</p>}
    {fraction.enabled && <div className="grid gap-3 sm:grid-cols-[minmax(0,20rem)_minmax(0,20rem)]">
      {groups.length === 0 && <p role="status" className="text-[12px] text-text-muted sm:col-span-2">Primero asigna a este producto un grupo con los sabores (campo «Grupos de modificadores»).</p>}
      <EditorField hint={GROUP_CHOICE_HINTS.flavors} label="Grupo de sabores"
        help={flavorEligible.length === 0 && usedAsIngredients !== undefined ? `“${groupName(usedAsIngredients)}” ya está usado como ingredientes; crea un grupo de sabores en Modificadores.` : undefined}>
        {(id) => (
          <select id={id} className={select} disabled={!canManage} value={fraction.flavorGroupId ?? ""}
            onChange={(event) => update({ flavorGroupId: event.target.value === "" ? null : event.target.value })}>
            <option value="">Elige un grupo</option>
            {groups.map((group) => {
              const taken = group.groupId === fraction.extraGroupId;
              return <option key={group.groupId} value={group.groupId} disabled={taken}>{groupName(group)}{taken ? " (ya usado como ingredientes)" : ""}</option>;
            })}
          </select>
        )}
      </EditorField>
      <EditorField hint={GROUP_CHOICE_HINTS.ingredients} label="Grupo de ingredientes (para armar y extras, opcional)">
        {(id) => (
          <select id={id} className={select} disabled={!canManage} value={fraction.extraGroupId ?? ""}
            onChange={(event) => {
              const nextExtraGroupId = event.target.value === "" ? null : event.target.value;
              const nextGroup = groups.find((g) => g.groupId === nextExtraGroupId);
              const nextOptionIds = new Set(nextGroup?.options.map((o) => o.optionId) ?? []);
              const prunedLocked = (fraction.lockedIngredientOptionIds ?? []).filter((optId) => nextOptionIds.has(optId));
              update({
                extraGroupId: nextExtraGroupId,
                lockedIngredientOptionIds: prunedLocked,
              });
            }}>
            <option value="">Sin ingredientes</option>
            {groups.map((group) => {
              const taken = group.groupId === fraction.flavorGroupId;
              return <option key={group.groupId} value={group.groupId} disabled={taken}>{groupName(group)}{taken ? " (ya usado como sabores)" : ""}</option>;
            })}
          </select>
        )}
      </EditorField>
    </div>}
  </div>;
}

interface GroupPanelPlacement {
  readonly bottom?: number;
  readonly left: number;
  readonly maxHeight: number;
  readonly top?: number;
  readonly width: number;
}

/** Keeps the group checklist inside the viewport, opening upward when there is no room below. */
function measureGroupPanel(trigger: HTMLButtonElement | null): GroupPanelPlacement | null {
  const rect = trigger?.getBoundingClientRect();
  if (rect === undefined) return null;
  const margin = 8;
  const gap = 4;
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const width = Math.min(288, Math.max(160, viewportWidth - margin * 2));
  const left = Math.min(Math.max(rect.left, margin), Math.max(margin, viewportWidth - width - margin));
  const below = viewportHeight - rect.bottom - margin - gap;
  const above = rect.top - margin - gap;
  if (below < 80 && above < 80) {
    return { left, maxHeight: Math.max(80, viewportHeight - margin * 2), top: margin, width };
  }
  const openBelow = below >= 200 || below >= above;
  const maxHeight = Math.min(288, Math.max(80, openBelow ? below : above));
  return openBelow
    ? { left, maxHeight, top: rect.bottom + gap, width }
    : { bottom: viewportHeight - rect.top + gap, left, maxHeight, width };
}

/**
 * «Grupos de modificadores» of a product: a button that opens a checklist of every group of the catalog. Each row is a
 * 44 px `menuitemcheckbox`; the choice is applied immediately to the draft (nothing is published until «Publicar»).
 */
function GroupMultiSelect({ canManage, catalogGroups, onManageGroups, product, onChange }: {
  readonly canManage: boolean;
  readonly catalogGroups: readonly MenuModifierGroupV1[];
  readonly onManageGroups?: (() => void) | undefined;
  readonly product: MenuProductV1;
  readonly onChange: (groupId: string, assigned: boolean) => void;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const [panelPlacement, setPanelPlacement] = useState<GroupPanelPlacement | null>(null);
  const [query, setQuery] = useState("");
  const panelId = useId();
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const assigned = new Set(groupsForProduct(product, catalogGroups).map((group) => group.groupId));
  const summary = assigned.size === 0 ? "Sin grupos" : assigned.size === 1 ? "1 grupo" : `${assigned.size} grupos`;
  const normalizedQuery = query.trim().toLocaleLowerCase("es-MX");
  const visibleGroups = normalizedQuery === "" ? catalogGroups : catalogGroups.filter((group) => group.name.toLocaleLowerCase("es-MX").includes(normalizedQuery));
  const close = (): void => { setOpen(false); setPanelPlacement(null); setQuery(""); };
  useEffect(() => {
    if (!open) return;
    const updatePlacement = (): void => {
      const next = measureGroupPanel(trigger.current);
      if (next !== null) setPanelPlacement(next);
    };
    updatePlacement();
    const closeOutside = (event: PointerEvent): void => {
      if (container.current !== null && !container.current.contains(event.target as Node)) {
        setOpen(false);
        setPanelPlacement(null);
        setQuery("");
      }
    };
    document.addEventListener("pointerdown", closeOutside);
    window.addEventListener("resize", updatePlacement);
    window.addEventListener("scroll", updatePlacement, true);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("resize", updatePlacement);
      window.removeEventListener("scroll", updatePlacement, true);
    };
  }, [open]);
  const panelStyle = panelPlacement === null ? undefined : {
    left: panelPlacement.left,
    maxHeight: panelPlacement.maxHeight,
    position: "fixed" as const,
    width: panelPlacement.width,
    ...(panelPlacement.top === undefined ? { bottom: panelPlacement.bottom } : { top: panelPlacement.top }),
  };
  return (
    <div ref={container} className="relative inline-flex"
      onKeyDown={(event) => { if (event.key === "Escape" && open) { event.stopPropagation(); close(); trigger.current?.focus(); } }}>
      <button ref={trigger} type="button" disabled={!canManage && assigned.size === 0} aria-haspopup="menu" aria-expanded={open} aria-controls={panelId}
        aria-label={`Grupos de modificadores de ${product.name.trim() === "" ? "este producto" : product.name}: ${summary}`}
        onClick={() => {
          if (open) close();
          else {
            const placement = measureGroupPanel(trigger.current);
            if (placement === null) return;
            setPanelPlacement(placement);
            setOpen(true);
          }
        }}
        className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-[12px] font-semibold hover:border-accent focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60">
        Grupos · {summary} <span aria-hidden="true">▾</span>
      </button>
      {open && panelPlacement !== null && <div id={panelId} role="menu" aria-label="Grupos de modificadores del catálogo" aria-multiselectable="true"
        style={panelStyle}
        className="z-50 flex flex-col overflow-y-auto rounded-xl border border-border bg-surface p-1 shadow-xl">
        {catalogGroups.length > 8 && <input type="search" autoFocus aria-label="Buscar grupo de modificadores" value={query}
          onChange={(event) => setQuery(event.target.value)} placeholder="Buscar grupo…"
          className="mb-1 min-h-11 rounded-lg border border-border bg-bg px-3 text-[13px] focus-visible:outline-2 focus-visible:outline-accent" />}
        {catalogGroups.length === 0
          ? <p role="status" className="p-3 text-[12px] text-text-muted">Aún no hay grupos. Créalos en la sección «Grupos de modificadores».</p>
          : visibleGroups.length === 0 ? <p role="status" className="p-3 text-[12px] text-text-muted">No hay grupos que coincidan.</p>
            : visibleGroups.map((group) => {
            const checked = assigned.has(group.groupId);
            return <button key={group.groupId} type="button" role="menuitemcheckbox" aria-checked={checked} disabled={!canManage}
              onClick={() => onChange(group.groupId, !checked)}
              className="flex min-h-11 items-center gap-2 rounded-lg px-3 text-left text-[13px] hover:bg-bg focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60">
              <span aria-hidden="true" className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border ${checked ? "border-accent bg-accent text-white" : "border-border bg-surface"}`}>{checked ? "✓" : ""}</span>
              <span className="min-w-0 flex-1 truncate">{group.name.trim() === "" ? "Grupo sin nombre" : group.name}{group.active ? "" : " (inactivo)"}</span>
            </button>;
          })}
        {onManageGroups !== undefined && (
          <div className="border-t border-border p-1">
            <button
              type="button"
              onClick={() => { close(); onManageGroups(); }}
              className="flex min-h-11 w-full items-center justify-between rounded-lg px-3 text-left text-[12px] font-semibold text-accent hover:bg-bg focus-visible:outline-2 focus-visible:outline-accent"
            >
              <span>Gestionar grupos</span>
              <span aria-hidden="true">→</span>
            </button>
          </div>
        )}
      </div>}
    </div>
  );
}

function ModifierGroupEditor({ assignedProductCount, canManage, currency, editorRef, group, groupCount, groupIndex, supabaseUrl, usedImagePaths, onAddOption, onChange, onDuplicate, onMoveGroup, onOptionImageChange, onRemove, onUploadPendingChange }: {
  readonly assignedProductCount: number;
  readonly canManage: boolean;
  readonly currency: string;
  readonly editorRef: RefObject<HTMLElement | null>;
  readonly group: MenuModifierGroupV1;
  readonly groupCount: number;
  readonly groupIndex: number;
  readonly supabaseUrl: string;
  readonly usedImagePaths: readonly string[];
  readonly onAddOption: () => void;
  readonly onChange: (group: MenuModifierGroupV1) => void;
  readonly onDuplicate: () => void;
  readonly onMoveGroup: (from: number, to: number) => void;
  readonly onOptionImageChange: (optionId: string, imagePath: string | null) => void;
  readonly onRemove: (removal: Removal) => void;
  readonly onUploadPendingChange: (pending: boolean) => void;
}): ReactNode {
  const change = (patch: Partial<MenuModifierGroupV1>): void => onChange({ ...group, ...patch });
  const changeOption = (optionId: string, patch: Partial<MenuModifierOptionV1>): void =>
    onChange({ ...group, options: group.options.map((option) => option.optionId === optionId ? { ...option, ...patch } : option) });
  /** Unchecked drops the key, so an untouched option keeps the same draft. */
  const setAlwaysCharged = (optionId: string, checked: boolean): void => onChange({ ...group, options: group.options.map((option) => {
    if (option.optionId !== optionId) return option;
    const next = { ...option, alwaysCharged: true };
    if (!checked) Reflect.deleteProperty(next, "alwaysCharged");
    return next;
  }) });
  const moveOption = (fromIndex: number, toIndex: number): void => {
    const next = [...group.options];
    if (!Number.isInteger(fromIndex) || !Number.isInteger(toIndex) || fromIndex < 0 || fromIndex >= next.length || toIndex < 0 || toIndex >= next.length || fromIndex === toIndex) return;
    const [moved] = next.splice(fromIndex, 1);
    if (moved !== undefined) next.splice(toIndex, 0, moved);
    onChange({ ...group, options: next });
  };
  const includedChoice = isIncludedChoiceGroup(group);
  return (
    <article ref={editorRef} data-modifier-group-id={group.groupId} className="flex min-w-0 scroll-mt-32 flex-col rounded-2xl border border-border bg-surface p-4 shadow-sm sm:p-5 lg:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="break-words font-heading text-[22px] font-bold leading-tight text-text">{group.name.trim() || "Grupo sin nombre"}</h2>
          <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${group.active ? "bg-success-bg text-success" : "bg-bg text-text-muted"}`}>{group.active ? "Activo" : "Inactivo"}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" aria-label={`Subir ${group.name || "grupo"}`} title="Mover arriba" disabled={!canManage || groupIndex <= 0}
            onClick={() => onMoveGroup(groupIndex, groupIndex - 1)}
            className="inline-flex size-11 min-h-11 min-w-11 items-center justify-center rounded-lg border border-border bg-surface text-text hover:border-accent focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40">
            <MenuIconArrowUp size={18} />
          </button>
          <button type="button" aria-label={`Bajar ${group.name || "grupo"}`} title="Mover abajo" disabled={!canManage || groupIndex < 0 || groupIndex >= groupCount - 1}
            onClick={() => onMoveGroup(groupIndex, groupIndex + 1)}
            className="inline-flex size-11 min-h-11 min-w-11 items-center justify-center rounded-lg border border-border bg-surface text-text hover:border-accent focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40">
            <MenuIconArrowDown size={18} />
          </button>
          {canManage && <button type="button" onClick={onDuplicate} aria-label={`Duplicar ${group.name}`} title={`Crear una copia de ${group.name}`}
            className="min-h-11 rounded-lg border border-border bg-surface px-4 py-2 text-[13px] font-semibold text-text hover:border-accent focus-visible:outline-2 focus-visible:outline-accent">Duplicar</button>}
          {canManage && <IconTrashButton label={`Quitar ${group.name}`} onClick={() => onRemove({ id: group.groupId, kind: "group", label: group.name })} />}
        </div>
      </header>

      <div className="mt-5 grid grid-cols-1 items-start gap-4 md:grid-cols-2 xl:grid-cols-[auto_minmax(0,1.6fr)_7.5rem_7.5rem_auto]">
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="text-[13px] font-medium text-text">Imagen del grupo</span>
          <div className="flex min-h-11 items-center gap-3">
            <MenuPhoto actionLabel="Agregar imagen" variant="option" canManage={canManage} imagePath={group.imagePath ?? null} name={group.name}
              supabaseUrl={supabaseUrl} target="group" targetId={group.groupId} usedImagePaths={usedImagePaths}
              onChange={(imagePath) => change({ imagePath })} onUploadPendingChange={onUploadPendingChange} />
          </div>
        </div>
        <TextInput disabled={!canManage} label="Nombre del grupo" maxLength={80} value={group.name} onChange={(name) => change({ name })} />
        <NumberInput disabled={!canManage} hint="Cuántas opciones debe elegir el operador como mínimo en este grupo. 0 = la elección es opcional." label="Mínimo total" min={0} max={1_000} value={group.minimumQuantity} onChange={(minimumQuantity) => change({ minimumQuantity })} />
        <NumberInput disabled={!canManage} hint="Cuántas opciones puede elegir como máximo en total, contando repeticiones de una misma opción. 0 = sin máximo." label="Máximo total" min={0} max={1_000} value={group.maximumQuantity} onChange={(maximumQuantity) => change({ maximumQuantity })} help="0 = sin máximo" />
        <div className="flex min-h-11 items-center pb-1"><ActiveInput disabled={!canManage} checked={group.active} onChange={(active) => change({ active })} /></div>
      </div>

      <section className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-bg/30 px-4 py-3" aria-label="Tipo de grupo">
        <div className="min-w-0">
          <p className="text-[13px] font-semibold text-text">{includedChoice ? "Elección obligatoria incluida" : "Opciones como extras con precio"}</p>
          <p className="mt-0.5 max-w-3xl text-[12px] text-text-muted">
            {includedChoice
              ? "El operador debe elegir exactamente 1 opción y todas las opciones cuestan $0 (por ejemplo, elegir sabor BBQ o Buffalo)."
              : "Si este grupo es una elección de sabor, conviértelo para exigir exactamente 1 opción y dejar todas las opciones en $0."}
          </p>
          {assignedProductCount > 1 && <p className="mt-1 text-[12px] font-medium text-text-muted">Se usa en {assignedProductCount} productos; este cambio aplica a todos.</p>}
        </div>
        {canManage && (includedChoice
          ? <button type="button" onClick={() => change({ minimumQuantity: 0 })} className={uiButton("secondary", "min-h-11 shrink-0 text-[12px]")}>Permitir opcional</button>
          : <button type="button" onClick={() => onChange(makeIncludedChoiceGroup(group))} className={uiButton("primary", "min-h-11 shrink-0 text-[12px]")}>Usar como elección obligatoria (1 opción, $0)</button>)}
      </section>

      <section className="mt-6 border-t border-border pt-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="flex items-center gap-2 font-heading text-[18px] font-bold text-text"><MenuIconChecklist size={22} className="text-accent" /> Opciones ({group.options.length})</h3>
          {canManage && <AddButton label="Agregar opción" onClick={onAddOption} />}
        </div>
        {group.options.length === 0 ? (
          <p role="status" className="mt-3 rounded-xl border border-dashed border-border p-4 text-center text-[13px] text-text-muted">Agrega al menos una opción para este grupo.</p>
        ) : (
          <div className="mt-3 overflow-hidden rounded-xl border border-border">
            <div className="hidden grid-cols-[2.5rem_3.5rem_minmax(0,1fr)_7rem_8.5rem_8rem_4.5rem_3rem] items-center gap-3 bg-accent-soft/60 px-3 py-3 text-[13px] font-semibold text-text lg:grid">
              <span aria-hidden="true" />
              <span>Imagen</span>
              <span>Opción</span>
              <span>Precio</span>
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">Máximo opcional <FieldHint label="Máximo opcional" text="Cuántas veces puede repetirse esta opción. Déjalo vacío para usar el máximo total del grupo." /></span>
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">Siempre se cobra <FieldHint label="Siempre se cobra" text="Nunca entra en los gratis." /></span>
              <span>Activo</span>
              <span className="sr-only">Eliminar</span>
            </div>
            {group.options.map((option, optionIndex) => (
              <div key={option.optionId} {...reorderRowProps(`options-${group.groupId}`, optionIndex)}
                className="grid grid-cols-1 gap-3 border-t border-border px-3 py-3 first:border-t-0 lg:grid-cols-[2.5rem_3.5rem_minmax(0,1fr)_7rem_8.5rem_8rem_4.5rem_3rem] lg:items-center">
                <span className="inline-flex items-center">
                  {canManage && <ReorderHandle count={group.options.length} disabled={!canManage} index={optionIndex} listKey={`options-${group.groupId}`} onMove={moveOption} />}
                </span>
                <div className="flex min-h-11 items-center gap-2">
                  <MenuPhoto variant="option" canManage={canManage} imagePath={option.imagePath} name={option.name} supabaseUrl={supabaseUrl} target="option" targetId={option.optionId} usedImagePaths={usedImagePaths}
                    onChange={(imagePath) => onOptionImageChange(option.optionId, imagePath)} onUploadPendingChange={onUploadPendingChange} />
                </div>
                <TextInput disabled={!canManage} label="Opción" labelClassName="lg:sr-only" maxLength={80} value={option.name} onChange={(name) => changeOption(option.optionId, { name })} />
                <MoneyInput disabled={!canManage} label="Precio" labelClassName="lg:sr-only" currency={currency} value={option.unitPriceMinor} onChange={(unitPriceMinor) => changeOption(option.optionId, { unitPriceMinor })} />
                <NullableNumberInput disabled={!canManage} label="Máximo opcional" labelClassName="lg:sr-only" min={1} max={1_000} placeholder="—" value={option.maximumQuantity} onChange={(maximumQuantity) => changeOption(option.optionId, { maximumQuantity })} />
                <div className="flex min-h-11 items-center gap-1 lg:justify-center">
                  <TableCheckbox ariaLabel={`Siempre se cobra: ${option.name || "opción"}`} disabled={!canManage} checked={option.alwaysCharged === true}
                    onChange={(alwaysCharged) => setAlwaysCharged(option.optionId, alwaysCharged)} />
                  <span className="text-[13px] lg:hidden">Siempre se cobra <span className="block text-[12px] text-text-muted">Nunca entra en los gratis.</span></span>
                </div>
                <div className="flex min-h-11 items-center lg:justify-center">
                  <TableCheckbox ariaLabel={`Activo: ${option.name || "opción"}`} disabled={!canManage} checked={option.active} onChange={(active) => changeOption(option.optionId, { active })} />
                </div>
                <div className="flex min-h-11 items-center justify-end lg:justify-center">
                  {canManage && group.options.length > 1 && <IconTrashButton label={`Quitar ${option.name}`} onClick={() => onRemove({ groupId: group.groupId, id: option.optionId, kind: "option", label: option.name })} />}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </article>
  );
}

/**
 * Round photo thumbnail that is itself the control. Without a photo, a click opens the file picker; with one it opens
 * a modal (blurred page behind) with the big photo and «Reemplazar», «Quitar» and «Cancelar». Both show the photos
 * already used in this menu so a removed one can be picked again without uploading it. A path owned by another entity is
 * copied on the server before the new target path is assigned.
 */
/** Compact field with an optional auxiliary message. */
function EditorField({
  children,
  className = "w-full",
  help,
  hint,
  id: fixedId,
  label,
  labelClassName = "",
}: {
  readonly children: (id: string) => ReactNode;
  readonly className?: string;
  readonly help?: ReactNode;
  readonly hint?: string | undefined;
  readonly id?: string | undefined;
  readonly label: string;
  readonly labelClassName?: string | undefined;
}): ReactNode {
  const generatedId = useId();
  const id = fixedId ?? generatedId;
  return (
    <div className={`flex min-w-0 flex-col gap-1.5 text-[13px] font-medium text-text ${className}`}>
      <span className={`${MENU_FIELD_LABEL_CLASS} ${labelClassName}`}>
        <label htmlFor={id} className="truncate">{label}</label>
        {hint !== undefined && <FieldHint label={label} text={hint} />}
      </span>
      {children(id)}
      {help != null && <span className={MENU_FIELD_AUXILIARY_CLASS}>{help}</span>}
    </div>
  );
}

/**
 * Container for row actions and handles, vertically centered with the 44 px inputs
 * in the same row.
 */
function EditorRowActions({
  children,
  className = "",
}: {
  readonly children: ReactNode;
  readonly className?: string;
}): ReactNode {
  return (
    <div className={`flex min-h-11 items-center gap-2 ${className}`}>
      {children}
    </div>
  );
}

function MenuPhoto({ actionLabel, canManage, heading, imagePath, name, supabaseUrl, target, targetId, usedImagePaths, variant = "default", onChange, onUploadPendingChange }: {
  readonly actionLabel?: string | undefined;
  readonly canManage: boolean;
  readonly heading?: ReactNode;
  readonly imagePath: string | null;
  readonly name: string;
  readonly supabaseUrl: string;
  readonly target: "category" | "group" | "option" | "product";
  readonly targetId: string;
  readonly usedImagePaths: readonly string[];
  readonly variant?: "default" | "hero" | "option";
  readonly onChange: (imagePath: string | null) => void;
  readonly onUploadPendingChange: (pending: boolean) => void;
}): ReactNode {
  const fileInput = useRef<HTMLInputElement>(null);
  const attempt = useRef<MenuImageAttempt | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [failedPath, setFailedPath] = useState<string | null>(null);
  const [panel, setPanel] = useState<"photo" | null>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  // The change is already in the draft: tell the operator it is saved before they close.
  const [saved, setSaved] = useState(false);
  const url = menuImagePublicUrl(supabaseUrl, imagePath);
  const entityWord = target === "product" ? "producto" : target === "category" ? "categoría" : target === "group" ? "grupo" : "opción";
  const label = `Foto de ${name.trim() === "" ? `${entityWord} sin nombre` : name}`;
  const showsPhoto = url !== null && failedPath !== imagePath && imagePath !== null;
  const initial = name.trim() === "" ? "+" : name.trim().charAt(0).toLocaleUpperCase("es-MX");

  // A success note fades after a few seconds; errors stay until the next action.
  useEffect(() => {
    if (message === null || message.startsWith("No se pudo") || message === "Subiendo…" || message.startsWith("Reduciendo")) return;
    const timer = window.setTimeout(() => setMessage(null), 6000);
    return () => window.clearTimeout(timer);
  }, [message]);

  const upload = async (selected: MenuImageAttempt): Promise<void> => {
    setMessage("Subiendo…");
    try {
      const result = await uploadMenuImageAction(target, targetId, selected);
      if (result.imagePath === undefined) { setMessage(result.error ?? "No se pudo subir la foto."); return; }
      onChange(result.imagePath);
      setSaved(true);
      setFailedPath(null);
      setMessage("Foto lista. Guarda los cambios y publica para mostrarla en captura.");
    } catch (error: unknown) {
      // The action itself never throws; reaching here means the request did not complete (offline, server restart, body too large).
      const offline = typeof navigator !== "undefined" && !navigator.onLine;
      const detail = error instanceof Error && error.message.length > 0 ? ` (${error.message.slice(0, 120)})` : "";
      setMessage(offline
        ? "No se pudo subir la foto: sin conexión a internet. Revisa la red e inténtalo de nuevo."
        : `No se pudo subir la foto: el servidor no respondió${detail}. Inténtalo de nuevo.`);
    }
  };

  const retry = async (): Promise<void> => {
    if (attempt.current === null) return;
    setBusy(true);
    onUploadPendingChange(true);
    try {
      await upload(attempt.current);
    } finally {
      setBusy(false);
      onUploadPendingChange(false);
    }
  };

  const send = async (source: Blob, contentType: string, identity: { readonly fileName: string; readonly lastModified: number }): Promise<void> => {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("read"));
      reader.onerror = () => reject(new Error("read"));
      reader.readAsDataURL(source);
    });
    const dataBase64 = dataUrl.split(",", 2)[1];
    if (dataBase64 === undefined || !isMenuImageContentType(contentType)) throw new Error("read");
    const selected = menuImageAttempt(attempt.current, { contentType, dataBase64, fileName: identity.fileName, lastModified: identity.lastModified }, () => crypto.randomUUID(), () => new Date().toISOString());
    attempt.current = selected;
    await upload(selected);
  };

  const choose = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) return;
    const validation = validateMenuImageFile(file);
    if (validation !== null) { setMessage(validation); return; }
    setMessage(null);
    setPendingFile(file);
  };

  const confirmCrop = async (cropped: CroppedMenuPhoto): Promise<void> => {
    const file = pendingFile;
    if (file === null) return;
    setPendingFile(null);
    setBusy(true);
    onUploadPendingChange(true);
    try {
      await send(cropped.blob, cropped.contentType, { fileName: file.name, lastModified: file.lastModified });
    } catch {
      setMessage("No se pudo leer la foto. Inténtalo de nuevo.");
    } finally {
      setBusy(false);
      onUploadPendingChange(false);
    }
  };

  const openPicker = (): void => { setMessage(null); fileInput.current?.click(); };
  const onThumbnail = (): void => {
    if (!canManage || busy) return;
    setMessage(null);
    setPanel("photo");
  };
  const assign = (path: string | null, note: string): void => { onChange(path); setSaved(true); setFailedPath(null); setMessage(note); };
  const pickUsed = async (path: string): Promise<void> => {
    if (imagePathsOfEntity([path], targetId).length > 0) {
      assign(path, "Foto elegida. Guarda los cambios y publica para mostrarla en captura.");
      return;
    }
    setBusy(true);
    onUploadPendingChange(true);
    setMessage("Copiando la foto…");
    try {
      const result = await copyMenuImageAction(target, targetId, path);
      if (result.imagePath === undefined) {
        setMessage(result.error ?? "No se pudo copiar la foto.");
        return;
      }
      assign(result.imagePath, "Foto copiada. Guarda los cambios y publica para mostrarla en captura.");
    } catch (error: unknown) {
      const offline = typeof navigator !== "undefined" && !navigator.onLine;
      const detail = error instanceof Error && error.message.length > 0 ? ` (${error.message.slice(0, 120)})` : "";
      setMessage(offline
        ? "No se pudo copiar la foto: sin conexión a internet. Revisa la red e inténtalo de nuevo."
        : `No se pudo copiar la foto: el servidor no respondió${detail}. Inténtalo de nuevo.`);
    } finally {
      setBusy(false);
      onUploadPendingChange(false);
    }
  };

  const thumbSize = variant === "hero"
    ? "size-[72px] min-h-[72px] min-w-[72px]"
    : variant === "option"
      ? "size-11 min-h-11 min-w-11"
      : "size-11 min-h-11 min-w-11 lg:size-8 lg:min-h-8 lg:min-w-8";
  const badgeSize = variant === "hero" ? "size-7 min-h-7 min-w-7" : "size-5 min-h-5 min-w-5";
  const trigger = (
    <button type="button" disabled={!canManage || busy} aria-label={label} title={imagePath === null ? "Tocar para cargar una foto" : "Tocar para ver o cambiar la foto"} onClick={onThumbnail}
      className={`relative inline-flex shrink-0 items-center justify-center rounded-full border border-border bg-accent-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-default disabled:opacity-70 ${thumbSize} ${canManage ? "hover:border-accent" : ""}`}>
      <span className="flex size-full items-center justify-center overflow-hidden rounded-full">
        {showsPhoto
          ? <img key={url} src={url} alt="" loading="lazy" onError={() => setFailedPath(imagePath)} className="size-full object-cover" />
          : busy ? <span aria-hidden="true" className="text-[10px] font-semibold text-accent-hover">…</span>
            : <span aria-hidden="true" className={variant === "hero" ? "text-[24px] font-bold text-accent-hover" : "text-sm font-bold text-accent-hover"}>{initial}</span>}
      </span>
      {variant !== "default" && <span aria-hidden="true" className={`absolute -bottom-0.5 -right-0.5 inline-flex items-center justify-center rounded-full border border-border bg-surface text-accent shadow-sm ${badgeSize}`}><MenuIconCamera size={variant === "hero" ? 15 : 11} /></span>}
    </button>
  );
  const rootClass = variant === "hero" ? "relative flex min-w-0 flex-1 items-start gap-3" : variant === "option" ? "relative inline-flex items-center gap-2" : "relative flex min-w-0 flex-col items-start gap-1";
  return <div className={rootClass}>
    {variant === "hero" ? <>
      {trigger}
      <div className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
        {heading}
        {canManage && <button type="button" disabled={busy} onClick={onThumbnail}
          className="min-h-11 text-[13px] font-semibold text-accent underline decoration-accent/40 underline-offset-2 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60">Cambiar imagen</button>}
      </div>
    </> : <>
      {trigger}
      {canManage && actionLabel !== undefined && <button type="button" disabled={busy} onClick={onThumbnail}
        className="min-h-11 text-left text-[13px] font-semibold text-accent underline decoration-accent/40 underline-offset-2 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60">
        {imagePath === null ? actionLabel : "Cambiar imagen"}
      </button>}
    </>}
    {canManage && <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" tabIndex={-1} aria-hidden="true" className="sr-only" onChange={(event) => { void choose(event); }} />}
    {message !== null && <div role="status" className="absolute left-0 top-full z-30 mt-1 w-56 rounded-lg border border-border bg-surface p-2 text-[12px] text-text-muted shadow-lg">
      <p>{message}</p>
      {attempt.current !== null && message.startsWith("No se pudo subir") && <button type="button" disabled={busy} onClick={() => { void retry(); }} className="mt-1 min-h-11 rounded-lg border border-border bg-surface px-3 text-[13px] font-semibold text-text focus-visible:outline-2 focus-visible:outline-accent">Reintentar</button>}
    </div>}
    {panel !== null && <PhotoDialog title={label} onClose={() => setPanel(null)}>
      {showsPhoto && url !== null && <img src={url} alt={label} className="max-h-[55vh] w-full rounded-xl border border-border bg-bg object-contain" />}
      <div className="flex flex-wrap items-center justify-center gap-2">
        <button type="button" onClick={openPicker} className="min-h-11 rounded-lg bg-accent px-4 py-2 text-[13px] font-semibold text-white hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
          {showsPhoto ? "Reemplazar" : "Cargar foto"}
        </button>
        {showsPhoto && (
          <button type="button" onClick={() => assign(null, "Foto quitada del borrador.")} className="min-h-11 rounded-lg border border-[oklch(85%_0.06_25)] px-4 py-2 text-[13px] font-semibold text-error focus-visible:outline-2 focus-visible:outline-accent">
            Quitar
          </button>
        )}
        <button type="button" autoFocus onClick={() => setPanel(null)} className="min-h-11 rounded-lg border border-border bg-surface px-4 py-2 text-[13px] font-semibold focus-visible:outline-2 focus-visible:outline-accent">
          Listo
        </button>
        {saved && <p role="status" className="text-[12px] font-semibold text-accent-hover">Guardado en el borrador ✓</p>}
      </div>
      <UsedPhotos title="Fotos recientes" paths={usedImagePaths} supabaseUrl={supabaseUrl} onPick={(path) => { void pickUsed(path); }} />
    </PhotoDialog>}
    {pendingFile !== null && <PhotoCropDialog file={pendingFile} label={label} onCancel={() => setPendingFile(null)} onConfirm={(cropped) => { void confirmCrop(cropped); }} />}
  </div>;
}

/**
 * Folded category color picker: a round button showing the current color (or a dashed ring if none).
 * Tapping it opens a popover with the 8 palette swatches; picking one applies it and closes the popover.
 * Clicking the active color swatch clears it back to automatic and closes.
 */
function CategoryColorPicker({ disabled, name, value, onChange }: {
  readonly disabled: boolean;
  readonly name: string;
  readonly value: MenuCategoryV1["color"];
  readonly onChange: (color: MenuCategoryV1["color"]) => void;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
  const categoryName = name.trim() === "" ? "categoría sin nombre" : name;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: globalThis.PointerEvent): void => {
      if (containerRef.current !== null && event.target instanceof Node && !containerRef.current.contains(event.target)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const activeLabel = value !== null && value in MENU_CATEGORY_COLOR_LABELS
    ? `Color ${MENU_CATEGORY_COLOR_LABELS[value]}`
    : "Sin color asignado";

  const colorClasses = menuCategoryColorClasses(value);

  return (
    <div ref={containerRef} className="relative inline-flex">
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={`${activeLabel} para ${categoryName}. Tocar para cambiar color.`}
        title={value !== null ? `Color: ${MENU_CATEGORY_COLOR_LABELS[value]}` : "Elegir color de categoría"}
        onClick={() => setOpen((current) => !current)}
        className={`inline-flex size-11 min-h-11 min-w-11 lg:size-9 lg:min-h-9 lg:min-w-9 items-center justify-center rounded-full transition-colors disabled:opacity-70 ${focus} ${
          colorClasses !== undefined
            ? `border-2 ${colorClasses.swatch}`
            : "border-2 border-dashed border-border bg-surface hover:border-accent"
        }`}
      />
      {open && (
        <div
          role="group"
          aria-label={`Color de ${categoryName}`}
          className="absolute left-0 top-full z-40 mt-1.5 flex flex-wrap items-center gap-1.5 rounded-xl border border-border bg-surface p-2 shadow-xl"
          style={{ width: "max-content", maxWidth: "min(20rem, calc(100vw - 2rem))" }}
        >
          {MENU_CATEGORY_COLORS.map((color) => {
            const selected = value === color;
            return (
              <button
                key={color}
                type="button"
                disabled={disabled}
                aria-pressed={selected}
                aria-label={`Color ${MENU_CATEGORY_COLOR_LABELS[color]}`}
                title={MENU_CATEGORY_COLOR_LABELS[color]}
                onClick={() => {
                  onChange(selected ? null : color);
                  setOpen(false);
                }}
                className={`inline-flex size-11 min-h-11 min-w-11 items-center justify-center rounded-full border-2 disabled:opacity-70 ${focus} ${menuCategoryColorClasses(color)?.swatch ?? ""} ${selected ? "ring-2 ring-accent ring-offset-1" : ""}`}
              >
                {selected && <span aria-hidden="true" className="text-[14px] font-bold">✓</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Modal `<dialog>`: the page behind is blurred and inert, Escape closes. */
function PhotoDialog({ children, title, onClose }: { readonly children: ReactNode; readonly title: string; readonly onClose: () => void }): ReactNode {
  return <dialog aria-label={title} onClose={onClose} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    ref={(element) => { if (element !== null && !element.open) element.showModal(); }}
    className="m-auto w-[min(34rem,calc(100vw-1.5rem))] rounded-2xl border border-border bg-surface p-0 text-text shadow-2xl backdrop:bg-black/40 backdrop:backdrop-blur-md">
    <div className="flex max-h-[calc(100vh-2rem)] flex-col gap-3 overflow-y-auto p-4">
      <h2 className="break-words font-heading text-[14px] font-semibold">{title}</h2>
      {children}
    </div>
  </dialog>;
}

function UsedPhotos({ onPick, paths, supabaseUrl, title }: { readonly onPick: (path: string) => void; readonly paths: readonly string[]; readonly supabaseUrl: string; readonly title: string }): ReactNode {
  if (paths.length === 0) return null;
  return <section aria-label={title} className="border-t border-border pt-3">
    <h3 className="text-[12px] font-semibold">{title}</h3>
    <ul className="mt-2 flex flex-wrap gap-2">
      {paths.map((path, index) => {
        const source = menuImagePublicUrl(supabaseUrl, path);
        return <li key={path}>
          <button type="button" aria-label={`Usar la foto ${index + 1}`} onClick={() => onPick(path)}
            className="inline-flex size-14 min-h-11 min-w-11 items-center justify-center overflow-hidden rounded-xl border border-border bg-bg hover:border-accent focus-visible:outline-2 focus-visible:outline-accent">
            {source === null ? <span aria-hidden="true" className="text-[11px] text-text-muted">?</span> : <img src={source} alt="" loading="lazy" className="size-full object-cover" />}
          </button>
        </li>;
      })}
    </ul>
  </section>;
}

function SectionHeader({ children, description, title }: { readonly children?: ReactNode; readonly description: string; readonly title: string }): ReactNode {
  return <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex flex-wrap items-baseline gap-x-3"><h2 className="font-heading text-[16px] font-semibold">{title}</h2><p className="text-[12px] text-text-muted">{description}</p></div>{children}</div>;
}

function MenuTabHeader({ description, icon, title }: { readonly description: string; readonly icon: ReactNode; readonly title: string }): ReactNode {
  return <header className="flex items-center gap-4 rounded-2xl border border-border bg-surface px-4 py-3.5 shadow-sm sm:px-6">
    <span className="shrink-0 text-accent" aria-hidden="true">{icon}</span>
    <span aria-hidden="true" className="h-8 w-px shrink-0 bg-border" />
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-0.5">
      <h2 className="font-heading text-[22px] font-bold leading-tight text-text">{title}</h2>
      <p className="text-[13px] text-text-muted sm:text-[14px]">{description}</p>
    </div>
  </header>;
}

function ProductListRow({ currency, groupCount, handle, product, selected, supabaseUrl, onSelect }: {
  readonly currency: string;
  readonly groupCount: number;
  readonly handle: ReactNode;
  readonly product: MenuProductV1;
  readonly selected: boolean;
  readonly supabaseUrl: string;
  readonly onSelect: () => void;
}): ReactNode {
  const [failed, setFailed] = useState(false);
  const url = menuImagePublicUrl(supabaseUrl, product.imagePath);
  const showImage = url !== null && !failed && product.imagePath !== null;
  const initial = product.name.trim().charAt(0).toLocaleUpperCase("es-MX") || "+";
  const groupsLabel = groupCount === 1 ? "1 grupo" : `${groupCount} grupos`;
  return <div className={`group flex min-w-0 items-center gap-1 rounded-xl border-l-4 pr-1 transition-colors ${selected ? "border-l-accent bg-accent-soft" : "border-l-transparent hover:bg-surface"}`}>
    {handle !== null && <span className="shrink-0 opacity-40 transition-opacity focus-within:opacity-100 group-hover:opacity-100 lg:opacity-0">{handle}</span>}
    <button type="button" onClick={onSelect} aria-pressed={selected} data-product-row={product.productId}
      className="flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-r-xl px-2 py-2 text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
      <span className="flex size-11 min-h-11 min-w-11 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-surface">
        {showImage
          ? <img key={url} src={url} alt="" loading="lazy" onError={() => setFailed(true)} className="size-full object-cover" />
          : <span aria-hidden="true" className="flex size-full items-center justify-center bg-accent-soft text-[15px] font-bold text-accent-hover">{initial}</span>}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-semibold text-text">{product.name.trim() || "Producto sin nombre"}</span>
        <span className="block truncate text-[12px] text-text-muted">{formatMinorUnits(product.unitPriceMinor, currency)} · {groupsLabel}{!product.active ? " · Archivado" : ""}</span>
      </span>
    </button>
  </div>;
}

function ModifierGroupListRow({ assignedCount, group, handle, selected, supabaseUrl, onSelect }: {
  readonly assignedCount: number;
  readonly group: MenuModifierGroupV1;
  readonly handle: ReactNode;
  readonly selected: boolean;
  readonly supabaseUrl: string;
  readonly onSelect: () => void;
}): ReactNode {
  const [failed, setFailed] = useState(false);
  const imageUrl = menuImagePublicUrl(supabaseUrl, group.imagePath ?? null);
  const showImage = imageUrl !== null && !failed;
  const initial = group.name.trim().charAt(0).toLocaleUpperCase("es-MX") || "G";
  const optionsLabel = `${group.options.length} ${group.options.length === 1 ? "opción" : "opciones"}`;
  const productsLabel = `${assignedCount} ${assignedCount === 1 ? "producto" : "productos"}`;
  return <div className={`group flex min-w-0 items-center gap-1 rounded-xl border-l-4 pr-1 transition-colors ${selected ? "border-l-accent bg-accent-soft" : "border-l-transparent hover:bg-surface"}`}>
    {handle !== null && <span className="shrink-0 focus-within:opacity-100 group-hover:opacity-100">{handle}</span>}
    <button type="button" onClick={onSelect} aria-pressed={selected} data-modifier-group-row={group.groupId}
      className="flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-r-xl px-2 py-2 text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
      <span className="flex size-11 min-h-11 min-w-11 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-accent-soft text-[15px] font-bold text-accent-hover">
        {showImage
          ? <img key={imageUrl} src={imageUrl} alt="" loading="lazy" onError={() => setFailed(true)} className="size-full object-cover" />
          : <span aria-hidden="true">{initial}</span>}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-semibold text-text">{group.name.trim() || "Grupo sin nombre"}</span>
        <span className="block truncate text-[12px] text-text-muted">{optionsLabel} · {productsLabel}</span>
      </span>
      <span className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-semibold ${group.active ? "bg-success-bg text-success" : "bg-bg text-text-muted"}`}>{group.active ? "Activo" : "Inactivo"}</span>
    </button>
  </div>;
}

function TableCheckbox({ ariaLabel, checked, disabled, onChange }: {
  readonly ariaLabel: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onChange: (checked: boolean) => void;
}): ReactNode {
  return <label className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center">
    <input type="checkbox" aria-label={ariaLabel} className="size-5 accent-accent" disabled={disabled} checked={checked} onChange={(event) => onChange(event.target.checked)} />
  </label>;
}

function IconTrashButton({ label, onClick }: { readonly label: string; readonly onClick: () => void }): ReactNode {
  return <button type="button" aria-label={label} title={label} onClick={onClick}
    className="inline-flex size-11 min-h-11 min-w-11 items-center justify-center rounded-lg text-text-muted hover:bg-error-bg hover:text-error focus-visible:outline-2 focus-visible:outline-accent">
    <MenuIconTrash size={20} />
  </button>;
}

function StationSelect({ disabled, onChange, usedStations, value, width = "w-full" }: { readonly disabled: boolean; readonly onChange: (value: string) => void; readonly usedStations: readonly string[]; readonly value: string; readonly width?: string }): ReactNode {
  const [other, setOther] = useState(false);
  const [draft, setDraft] = useState("");
  // The station the product had before «Otra estación…»: an emptied field goes back to it instead of leaving a stray value.
  const [before, setBefore] = useState(value);
  const values = stationValues(usedStations, value);
  return (
    <EditorField className={width} hint="Pantalla de cocina (KDS) donde aparece este producto al enviarlo a preparar; p. ej. cocina, barra, pizzas." label="Estación">
      {(id) => (
        <div className="flex min-w-0 flex-col gap-1">
          <select
            id={id}
            disabled={disabled}
            value={other ? MENU_OTHER_STATION : value}
            onChange={(event) => {
              if (event.target.value === MENU_OTHER_STATION) { setBefore(value); setOther(true); }
              else { setOther(false); setDraft(""); onChange(event.target.value); }
            }}
            className={MENU_FIELD_CONTROL_CLASS}
          >
            {values.map((station) => <option key={station} value={station}>{station}</option>)}
            <option value={MENU_OTHER_STATION}>Otra estación…</option>
          </select>
          {other && (
            <input
              aria-label="Nombre de la nueva estación"
              autoFocus
              required
              disabled={disabled}
              maxLength={MENU_STATION_MAX_LENGTH}
              placeholder="Ej. pizzas"
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value);
                onChange(event.target.value.trim() === "" ? before : event.target.value.trim());
              }}
              className={MENU_FIELD_CONTROL_CLASS}
            />
          )}
        </div>
      )}
    </EditorField>
  );
}

function TextInput({ disabled, help, hint, inputAriaLabel, invalid = false, label, labelClassName, maxLength, onChange, required = true, value, width = "w-full" }: {
  readonly disabled: boolean;
  readonly help?: string;
  readonly hint?: string;
  readonly inputAriaLabel?: string | undefined;
  readonly invalid?: boolean;
  readonly label: string;
  readonly labelClassName?: string | undefined;
  readonly maxLength: number;
  readonly onChange: (value: string) => void;
  readonly required?: boolean;
  readonly value: string;
  readonly width?: string;
}): ReactNode {
  return (
    <EditorField className={width} help={help} hint={hint} label={label} labelClassName={labelClassName}>
      {(id) => (
        <input
          id={id}
          required={required}
          aria-label={inputAriaLabel}
          aria-invalid={invalid || undefined}
          disabled={disabled}
          maxLength={maxLength}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className={MENU_FIELD_CONTROL_CLASS}
        />
      )}
    </EditorField>
  );
}

function MoneyInput({ currency, disabled, hint, label = "Precio", labelClassName, note, onChange, value, width = "w-full" }: {
  readonly currency: string;
  readonly disabled: boolean;
  readonly hint?: string;
  readonly label?: string;
  readonly labelClassName?: string | undefined;
  /** Optional note shown under the field (for example the tax treatment). */
  readonly note?: string | undefined;
  readonly onChange: (value: number) => void;
  readonly value: number;
  readonly width?: string;
}): ReactNode {
  const [text, setText] = useState(() => formatMinorForMoneyInput(value, currency) ?? "");
  useEffect(() => {
    if (parseMoneyInputToMinor(text, currency) === value) return;
    setText(formatMinorForMoneyInput(value, currency) ?? "");
  }, [currency, text, value]);
  const hintId = useId();
  const digits = currencyFractionDigits(currency);
  const parsed = parseMoneyInputToMinor(text, currency);
  const pattern = digits === 0 ? "[0-9]+" : digits === null ? "(?!)" : `[0-9]+([.,][0-9]{1,${digits}})?`;
  const errorText = digits === null ? "La moneda de este catálogo no está admitida; avisa al administrador."
    : `Escribe un precio válido${digits === 0 ? " sin decimales" : ` con máximo ${digits} decimales`}.`;

  const helpElement = parsed === null || note !== undefined ? (
    <span id={hintId} className={parsed === null ? "text-error" : "text-text-muted"}>
      {parsed === null ? errorText : note}
    </span>
  ) : null;

  const prefix = currency === "MXN" ? "$" : currency === "USD" ? "US$" : null;
  const inputClass = prefix === null ? MENU_FIELD_CONTROL_CLASS : MENU_FIELD_CONTROL_CLASS.replace("px-3", "pl-6 pr-3");
  return (
    <EditorField className={width} help={helpElement} hint={hint} label={label} labelClassName={labelClassName}>
      {(id) => (
        <div className="relative min-w-0">
          {prefix !== null && <span aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[14px] text-text">{prefix}</span>}
          <input
            id={id}
            required
            disabled={disabled}
            type="text"
            inputMode="decimal"
            pattern={pattern}
            value={text}
            aria-invalid={parsed === null}
            aria-describedby={helpElement === null ? undefined : hintId}
            onChange={(event) => {
              const next = event.target.value;
              setText(next);
              const amount = parseMoneyInputToMinor(next, currency);
              event.target.setCustomValidity(amount === null ? errorText : "");
              if (amount !== null) onChange(amount);
            }}
            onBlur={() => { if (parsed !== null) setText(formatMinorForMoneyInput(parsed, currency) ?? ""); }}
            className={inputClass}
          />
        </div>
      )}
    </EditorField>
  );
}

function NumberInput({ disabled, help, hint, label, labelClassName, max, min, onChange, value, width = "w-full" }: {
  readonly disabled: boolean;
  readonly help?: string;
  readonly hint?: string;
  readonly label: string;
  readonly labelClassName?: string | undefined;
  readonly max: number;
  readonly min: number;
  readonly onChange: (value: number) => void;
  readonly value: number;
  readonly width?: string;
}): ReactNode {
  return (
    <EditorField className={width} help={help} hint={hint} label={label} labelClassName={labelClassName}>
      {(id) => (
        <input
          id={id}
          required
          disabled={disabled}
          type="number"
          min={min}
          max={max}
          step="1"
          value={value}
          onChange={(event) => onChange(integerFrom(event.target.value, min, max))}
          className={MENU_FIELD_CONTROL_CLASS}
        />
      )}
    </EditorField>
  );
}

function NullableNumberInput({ disabled, help, hint, label, labelClassName, max, min, onChange, placeholder, value, width = "w-full" }: {
  readonly disabled: boolean;
  readonly help?: string;
  readonly hint?: string;
  readonly label: string;
  readonly labelClassName?: string | undefined;
  readonly max: number;
  readonly min: number;
  readonly onChange: (value: number | null) => void;
  readonly placeholder?: string | undefined;
  readonly value: number | null;
  readonly width?: string;
}): ReactNode {
  return (
    <EditorField className={width} help={help} hint={hint} label={label} labelClassName={labelClassName}>
      {(id) => (
        <input
          id={id}
          disabled={disabled}
          type="number"
          min={min}
          max={max}
          step="1"
          placeholder={placeholder}
          value={value ?? ""}
          onChange={(event) => onChange(event.target.value === "" ? null : integerFrom(event.target.value, min, max))}
          className={MENU_FIELD_CONTROL_CLASS}
        />
      )}
    </EditorField>
  );
}

function ActiveInput({ checked, disabled, onChange }: { readonly checked: boolean; readonly disabled: boolean; readonly onChange: (value: boolean) => void }): ReactNode {
  return <CheckField labelClassName="flex min-h-11 cursor-pointer items-center" className="inline-flex min-h-11 items-center gap-2 whitespace-nowrap text-[13px] font-medium text-text" label="Activo">{(id) => <input id={id} type="checkbox" className="size-5 accent-accent" disabled={disabled} checked={checked} onChange={(event) => onChange(event.target.checked)} />}</CheckField>;
}

function AddButton({ disabled = false, label, onClick }: { readonly disabled?: boolean; readonly label: string; readonly onClick: () => void }): ReactNode {
  return <button type="button" disabled={disabled} onClick={onClick} className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-accent bg-surface px-4 py-2 text-[13px] font-semibold text-accent hover:bg-accent-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40"><MenuIconPlus size={18} /> {label}</button>;
}

function RemoveButton({ label, onClick }: { readonly label: string; readonly onClick: () => void }): ReactNode {
  return <button type="button" aria-label={label} title={label} onClick={onClick} className="inline-flex size-11 min-h-11 min-w-11 lg:size-9 lg:min-h-9 lg:min-w-9 items-center justify-center rounded-lg px-2 text-[15px] font-bold text-text-muted hover:bg-error-bg hover:text-error focus-visible:text-error focus-visible:outline-2 focus-visible:outline-accent">×</button>;
}

function EmptyText({ text }: { readonly text: string }): ReactNode {
  return <p className="mt-4 rounded-xl border border-dashed border-border p-5 text-center text-[13px] text-text-muted">{text}</p>;
}

function integerFrom(value: string, minimum: number, maximum: number): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? Math.min(maximum, Math.max(minimum, parsed)) : minimum;
}

function nextDisplayOrder(values: readonly { readonly displayOrder: number }[]): number {
  return values.reduce((maximum, value) => Math.max(maximum, value.displayOrder), 0) + 1;
}
