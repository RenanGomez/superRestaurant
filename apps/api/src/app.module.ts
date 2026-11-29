import { Logger, Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";

import {
  AUTH_PRINCIPAL_VERIFIER,
  SupabaseAuthGuard,
  SupabaseAuthPrincipalVerifier,
} from "./auth/authentication.js";
import {
  MEMBERSHIP_LOOKUP,
  MembershipAuthorizationService,
} from "./auth/membership-authorization.js";
import { PostgresMembershipLookup } from "./auth/postgres-membership-lookup.js";
import {
  MEMBERSHIP_DIRECTORY,
  PostgresMembershipDirectory,
} from "./auth/membership-directory.js";
import { BranchAccessController } from "./access.controller.js";
import { BranchOperationalContextController } from "./branch-operational-context.controller.js";
import {
  BRANCH_OPERATIONAL_CONTEXT_PORT,
  PostgresBranchOperationalContext,
} from "./branch-operational-context.js";
import { AccessMembershipsController } from "./access-memberships.controller.js";
import { readApiConfig } from "./config.js";
import { DATABASE_CLIENT, PostgresDatabaseClient, readDatabaseConfig } from "./database.js";
import { HealthController } from "./health.controller.js";
import { CapturesController } from "./captures.controller.js";
import { CustomerDirectoryController } from "./customer-directory.controller.js";
import { CustomerOrderHistoryController } from "./customer-order-history.controller.js";
import { CustomerSegmentsController } from "./customer-segments.controller.js";
import {
  CUSTOMER_SEGMENTS_PORT,
  CustomerSegmentsService,
  PostgresCustomerSegments,
} from "./customer-segments.js";
import {
  CUSTOMER_DIRECTORY_READER_PORT, CUSTOMER_DIRECTORY_WRITER_PORT,
  CustomerDirectoryQueryService, CustomerDirectoryService,
  PostgresCustomerDirectoryReader, PostgresCustomerDirectoryWriter,
} from "./customer-directory.js";
import {
  CUSTOMER_ORDER_HISTORY_PORT,
  CUSTOMER_ORDER_REPEAT_SOURCE_PORT,
  CUSTOMER_ORDER_REPEAT_CAPTURE_PORT,
  CustomerOrderHistoryService,
  CustomerOpenCapturesService,
  CustomerOrderRepeatPreviewService,
  CustomerOrderRepeatCaptureService,
  PostgresCustomerOrderHistory,
  PostgresCustomerOrderRepeatCapture,
} from "./customer-order-history.js";
import { CAPTURE_ASSIGNMENT_DIRECTORY_PORT, CAPTURE_ATTENTION_PORT, CAPTURE_CONFIRMATION_PORT, CAPTURE_CREATION_PORT, CAPTURE_CUSTOMER_PORT, CAPTURE_DELIVERY_INSTRUCTIONS_PORT, CAPTURE_DELIVERY_QUOTE_COMPUTATION_PORT, CAPTURE_DELIVERY_QUOTE_PORT, CAPTURE_FULFILLMENT_PORT, CAPTURE_NO_SALE_PORT, CAPTURE_PAYMENT_INTENT_PORT, CAPTURE_SELECTION_PLAN_PORT, CAPTURE_TRAY_PORT, CaptureAssignmentDirectoryService, CaptureConfirmationService, CaptureCustomerService, CaptureDeliveryInstructionsService, CaptureDeliveryQuoteService, CapturePaymentIntentService, CaptureFulfillmentService, CaptureAttentionService, CaptureNoSaleService, CaptureSelectionPlanService, CaptureService, CaptureTrayService, PostgresCaptureCreator } from "./captures.js";
import { SessionController } from "./session.controller.js";
import { DiningZonesController } from "./dining-zones.controller.js";
import {
  DINING_ZONE_CREATOR,
  DiningZoneService,
  PostgresDiningZoneCreator,
} from "./dining-zones.js";
import { DiningTablesController } from "./dining-tables.controller.js";
import { DINING_TABLE_PORT, DiningTableService, PostgresDiningTableAdapter } from "./dining-tables.js";
import { MenuCatalogController } from "./menu-catalog.controller.js";
import { MENU_CATALOG_PORT, MenuCatalogService, PostgresMenuCatalogAdapter } from "./menu-catalog.js";
import { MenuCatalogImagesController } from "./menu-catalog-images.controller.js";
import { MenuCatalogImageService } from "./menu-catalog-images.js";
import {
  CATALOG_IMAGE_STORAGE_CONFIG,
  CATALOG_IMAGE_STORAGE_PORT,
  FetchCatalogImageStorageAdapter,
  lazyCatalogImageStorageConfig,
} from "./catalog-image-storage.js";
import { OrderWaiterController } from "./order-waiter.controller.js";
import { ORDER_WAITER_PORT, OrderWaiterService, PostgresOrderWaiterAdapter } from "./order-waiter.js";
import { OrderAccountLabelController } from "./order-account-label.controller.js";
import { ORDER_ACCOUNT_LABEL_PORT, OrderAccountLabelService, PostgresOrderAccountLabelAdapter } from "./order-account-label.js";
import { OrdersController } from "./orders.controller.js";
import {
  ORDER_PERSISTENCE_PORT,
  OrderService,
  PostgresOrderPersistenceAdapter,
  REALTIME_NOTIFICATION_PORT,
} from "./orders.js";
import { RealtimeGateway } from "./realtime.gateway.js";
import { PaymentsController } from "./payments.controller.js";
import { DeliveriesController } from "./deliveries.controller.js";
import { DELIVERY_PORT, DeliveryService, PostgresDeliveryAdapter } from "./deliveries.js";
import { BRANCH_MEMBERS_PORT, BranchMembersController, BranchMembersService, PostgresBranchMembersAdapter } from "./branch-members.js";
import { ORDER_DELIVERY_CONTEXT_PORT, PostgresOrderDeliveryContextAdapter } from "./order-delivery-context.js";
import {
  FINANCIAL_PERSISTENCE_PORT,
  FinancialService,
  PostgresFinancialPersistenceAdapter,
} from "./payments.js";
import { OperationalShiftsController } from "./operational-shifts.controller.js";
import {
  OPERATIONAL_SHIFT_DIRECTORY,
  OPERATIONAL_SHIFT_WRITER,
  OperationalShiftService,
  PostgresOperationalShiftDirectory,
} from "./operational-shifts.js";
import { TableOrderContextController } from "./table-order-context.controller.js";
import {
  PostgresTableOrderContextDirectory,
  TABLE_ORDER_CONTEXT_DIRECTORY,
  TableOrderContextService,
} from "./table-order-context.js";
import { SystemOnboardingController } from "./system-onboarding.controller.js";
import { SYSTEM_ONBOARDING_AUTH, SystemOnboardingService, createSystemOnboardingAuth } from "./system-onboarding.js";
import { OperationalWorkTrayController } from "./operational-work-tray.controller.js";
import {
  OPERATIONAL_WORK_TRAY_PORT,
  OperationalWorkTrayService,
  PostgresOperationalWorkTray,
} from "./operational-work-tray.js";
import { CancelledWorkTrayService, CANCELLED_WORK_TRAY_PORT, PostgresCancelledWorkTray } from "./cancelled-work-tray.js";
import { BranchOrderWorkTrayController } from "./branch-order-work-tray.controller.js";
import {
  BRANCH_ORDER_WORK_TRAY_PORT,
  BranchOrderWorkTrayService,
  PostgresBranchOrderWorkTray,
} from "./branch-order-work-tray.js";
import { DeliveryZonesController } from "./delivery-zones.controller.js";
import {
  DELIVERY_ZONE_LIST_PORT,
  DELIVERY_ZONE_MANUAL_FEE_PORT,
  DELIVERY_ZONE_QUOTE_FACTS_PORT,
  DELIVERY_ZONE_SETTLEMENT_SEARCH_PORT,
  DELIVERY_ZONE_UPSERT_PORT,
  DeliveryZoneService,
  PostgresDeliveryZoneStore,
} from "./delivery-zones.js";
import { TableBoardController } from "./table-board.controller.js";
import { TABLE_BOARD_PORT, PostgresTableBoardAdapter, TableBoardService } from "./table-board.js";
import { ReportsController } from "./reports.controller.js";
import { BRANCH_DAY_SUMMARY_PORT, PostgresBranchDaySummary, ReportsService } from "./reports.js";
import { SERVER_CLOCK_PORT, SystemClock } from "./clock.js";
import { SyncMergeExecutor } from "./sync/sync-merge-executor.js";
import { SyncPushService } from "./sync/sync-push.service.js";
import { SyncController } from "./sync/sync.controller.js";
import { SyncCursor } from "./sync/sync-cursor.js";
import { SyncDeviceService } from "./sync/sync-device.service.js";
import { SyncPullService } from "./sync/sync-pull.service.js";
import { SyncManualReviewService } from "./sync/sync-manual-review.service.js";
import { SyncReviewController } from "./sync/sync-review.controller.js";
import { ItemsController } from "./inventory/items.controller.js";
import { ItemsService } from "./inventory/items.service.js";
import { MovementsController } from "./inventory/movements.controller.js";
import { MovementsService } from "./inventory/movements.service.js";
import { RecipesController } from "./inventory/recipes.controller.js";
import { RecipesService } from "./inventory/recipes.service.js";
import { PurchasingController } from "./inventory/purchasing.controller.js";
import { PurchasingService } from "./inventory/purchasing.service.js";
import { CostingController } from "./inventory/costing.controller.js";
import { CostingService } from "./inventory/costing.service.js";

@Module({
  controllers: [
    HealthController,
    SyncController,
    SyncReviewController,
    CapturesController,
    CustomerDirectoryController,
    CustomerSegmentsController,
    CustomerOrderHistoryController,
    SessionController,
    BranchAccessController,
    BranchOperationalContextController,
    AccessMembershipsController,
    DiningZonesController,
    DiningTablesController,
    MenuCatalogController,
    MenuCatalogImagesController,
    ItemsController,
    MovementsController,
    RecipesController,
    PurchasingController,
    CostingController,
    OrdersController,
    PaymentsController,
    OperationalShiftsController,
    TableOrderContextController,
    OperationalWorkTrayController,
    BranchOrderWorkTrayController,
    ReportsController,
    SystemOnboardingController,
    DeliveryZonesController,
    TableBoardController,
    OrderWaiterController,
    OrderAccountLabelController,
    DeliveriesController,
    BranchMembersController,
  ],
  providers: [
    {
      provide: AUTH_PRINCIPAL_VERIFIER,
      useFactory: () => new SupabaseAuthPrincipalVerifier(readApiConfig(process.env)),
    },
    {
      provide: DATABASE_CLIENT,
      useFactory: () => new PostgresDatabaseClient(readDatabaseConfig(process.env)),
    },
    SyncMergeExecutor,
    { provide: SyncCursor, useFactory: () => new SyncCursor(process.env.SYNC_CURSOR_SECRET ?? "") },
    SyncPullService,
    SyncDeviceService,
    SyncManualReviewService,
    { provide: SyncPushService, useFactory: (executor: SyncMergeExecutor) => new SyncPushService(executor, { omitted: (facts) => Logger.log(JSON.stringify(facts), "SyncPush") }), inject: [SyncMergeExecutor] },
    PostgresMembershipLookup,
    PostgresMembershipDirectory,
    {
      provide: MEMBERSHIP_LOOKUP,
      useExisting: PostgresMembershipLookup,
    },
    {
      provide: MEMBERSHIP_DIRECTORY,
      useExisting: PostgresMembershipDirectory,
    },
    MembershipAuthorizationService,
    CustomerOpenCapturesService,
    PostgresCaptureCreator,
    { provide: CAPTURE_CREATION_PORT, useExisting: PostgresCaptureCreator },
    CaptureService,
    { provide: CAPTURE_ATTENTION_PORT, useExisting: PostgresCaptureCreator },
    CaptureAttentionService,
    { provide: CAPTURE_CUSTOMER_PORT, useExisting: PostgresCaptureCreator },
    CaptureCustomerService,
    { provide: CAPTURE_FULFILLMENT_PORT, useExisting: PostgresCaptureCreator },
    CaptureFulfillmentService,
    { provide: CAPTURE_DELIVERY_INSTRUCTIONS_PORT, useExisting: PostgresCaptureCreator },
    CaptureDeliveryInstructionsService,
    { provide: CAPTURE_CONFIRMATION_PORT, useExisting: PostgresCaptureCreator },
    CaptureConfirmationService,
    { provide: CAPTURE_NO_SALE_PORT, useExisting: PostgresCaptureCreator },
    CaptureNoSaleService,
    { provide: CAPTURE_SELECTION_PLAN_PORT, useExisting: PostgresCaptureCreator },
    CaptureSelectionPlanService,
    { provide: CAPTURE_DELIVERY_QUOTE_PORT, useExisting: PostgresCaptureCreator },
    { provide: CAPTURE_DELIVERY_QUOTE_COMPUTATION_PORT, useExisting: DeliveryZoneService },
    CaptureDeliveryQuoteService,
    { provide: CAPTURE_PAYMENT_INTENT_PORT, useExisting: PostgresCaptureCreator },
    CapturePaymentIntentService,
    { provide: CAPTURE_TRAY_PORT, useExisting: PostgresCaptureCreator },
    CaptureTrayService,
    { provide: CAPTURE_ASSIGNMENT_DIRECTORY_PORT, useExisting: PostgresCaptureCreator },
    CaptureAssignmentDirectoryService,
    PostgresCustomerDirectoryWriter,
    { provide: CUSTOMER_DIRECTORY_WRITER_PORT, useExisting: PostgresCustomerDirectoryWriter },
    CustomerDirectoryService,
    PostgresCustomerDirectoryReader,
    { provide: CUSTOMER_DIRECTORY_READER_PORT, useExisting: PostgresCustomerDirectoryReader },
    CustomerDirectoryQueryService,
    PostgresCustomerOrderHistory,
    { provide: CUSTOMER_ORDER_HISTORY_PORT, useExisting: PostgresCustomerOrderHistory },
    { provide: CUSTOMER_ORDER_REPEAT_SOURCE_PORT, useExisting: PostgresCustomerOrderHistory },
    PostgresCustomerOrderRepeatCapture,
    { provide: CUSTOMER_ORDER_REPEAT_CAPTURE_PORT, useExisting: PostgresCustomerOrderRepeatCapture },
    CustomerOrderHistoryService,
    CustomerOrderRepeatPreviewService,
    CustomerOrderRepeatCaptureService,
    PostgresBranchOperationalContext,
    { provide: BRANCH_OPERATIONAL_CONTEXT_PORT, useExisting: PostgresBranchOperationalContext },
    PostgresDiningZoneCreator,
    {
      provide: DINING_ZONE_CREATOR,
      useExisting: PostgresDiningZoneCreator,
    },
    DiningZoneService,
    PostgresDiningTableAdapter,
    { provide: DINING_TABLE_PORT, useExisting: PostgresDiningTableAdapter },
    DiningTableService,
    PostgresTableBoardAdapter,
    { provide: TABLE_BOARD_PORT, useExisting: PostgresTableBoardAdapter },
    TableBoardService,
    PostgresOrderWaiterAdapter,
    { provide: ORDER_WAITER_PORT, useExisting: PostgresOrderWaiterAdapter },
    OrderWaiterService,
    PostgresOrderAccountLabelAdapter,
    { provide: ORDER_ACCOUNT_LABEL_PORT, useExisting: PostgresOrderAccountLabelAdapter },
    OrderAccountLabelService,
    PostgresMenuCatalogAdapter,
    { provide: MENU_CATALOG_PORT, useExisting: PostgresMenuCatalogAdapter },
    MenuCatalogService,
    {
      provide: CATALOG_IMAGE_STORAGE_CONFIG,
      useFactory: () => lazyCatalogImageStorageConfig(process.env),
    },
    FetchCatalogImageStorageAdapter,
    { provide: CATALOG_IMAGE_STORAGE_PORT, useExisting: FetchCatalogImageStorageAdapter },
    MenuCatalogImageService,
    ItemsService,
    MovementsService,
    RecipesService,
    PurchasingService,
    CostingService,
    PostgresOrderPersistenceAdapter,
    { provide: ORDER_PERSISTENCE_PORT, useExisting: PostgresOrderPersistenceAdapter },
    RealtimeGateway,
    { provide: REALTIME_NOTIFICATION_PORT, useExisting: RealtimeGateway },
    OrderService,
    PostgresFinancialPersistenceAdapter,
    { provide: FINANCIAL_PERSISTENCE_PORT, useExisting: PostgresFinancialPersistenceAdapter },
    FinancialService,
    PostgresOrderDeliveryContextAdapter,
    { provide: ORDER_DELIVERY_CONTEXT_PORT, useExisting: PostgresOrderDeliveryContextAdapter },
    PostgresDeliveryAdapter,
    { provide: DELIVERY_PORT, useExisting: PostgresDeliveryAdapter },
    DeliveryService,
    PostgresBranchMembersAdapter,
    { provide: BRANCH_MEMBERS_PORT, useExisting: PostgresBranchMembersAdapter },
    BranchMembersService,
    PostgresOperationalShiftDirectory,
    { provide: OPERATIONAL_SHIFT_DIRECTORY, useExisting: PostgresOperationalShiftDirectory },
    { provide: OPERATIONAL_SHIFT_WRITER, useExisting: PostgresOperationalShiftDirectory },
    OperationalShiftService,
    PostgresTableOrderContextDirectory,
    { provide: TABLE_ORDER_CONTEXT_DIRECTORY, useExisting: PostgresTableOrderContextDirectory },
    TableOrderContextService,
    PostgresOperationalWorkTray,
    { provide: OPERATIONAL_WORK_TRAY_PORT, useExisting: PostgresOperationalWorkTray },
    OperationalWorkTrayService,
    PostgresBranchOrderWorkTray,
    { provide: BRANCH_ORDER_WORK_TRAY_PORT, useExisting: PostgresBranchOrderWorkTray },
    PostgresBranchDaySummary,
    { provide: BRANCH_DAY_SUMMARY_PORT, useExisting: PostgresBranchDaySummary },
    ReportsService,
    PostgresCustomerSegments,
    { provide: CUSTOMER_SEGMENTS_PORT, useExisting: PostgresCustomerSegments },
    CustomerSegmentsService,
    BranchOrderWorkTrayService,
    PostgresCancelledWorkTray,
    { provide: CANCELLED_WORK_TRAY_PORT, useExisting: PostgresCancelledWorkTray },
    CancelledWorkTrayService,
    { provide: SERVER_CLOCK_PORT, useClass: SystemClock },
    PostgresDeliveryZoneStore,
    { provide: DELIVERY_ZONE_LIST_PORT, useExisting: PostgresDeliveryZoneStore },
    { provide: DELIVERY_ZONE_UPSERT_PORT, useExisting: PostgresDeliveryZoneStore },
    { provide: DELIVERY_ZONE_QUOTE_FACTS_PORT, useExisting: PostgresDeliveryZoneStore },
    { provide: DELIVERY_ZONE_SETTLEMENT_SEARCH_PORT, useExisting: PostgresDeliveryZoneStore },
    { provide: DELIVERY_ZONE_MANUAL_FEE_PORT, useExisting: PostgresDeliveryZoneStore },
    DeliveryZoneService,
    { provide: SYSTEM_ONBOARDING_AUTH, useFactory: () => createSystemOnboardingAuth(process.env) },
    SystemOnboardingService,
    {
      provide: APP_GUARD,
      useClass: SupabaseAuthGuard,
    },
  ],
})
export class AppModule {}
