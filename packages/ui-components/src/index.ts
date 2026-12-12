/* Smart Retail OS — UI Components public API.
   Token-driven, RTL-aware, Arabic-first shared component library. */

export {
  TenantBrandProvider,
  TenantHeader,
  useTenantBrand,
  useTenantDisplayName,
} from './tenant';
export type { TenantBrand, TenantBrandProviderProps, TenantLicenseInfo, TenantHeaderProps } from './tenant';

export { LicenseStatusPanel } from './license';
export type { LicenseStatusPanelProps } from './license';

export { HealthScreen } from './health-screen/HealthScreen';
export type { HealthStatus } from './health-screen/HealthScreen';
export { getTrialCountdownState } from './auth/trial-countdown';
export type { TrialCountdownState } from './auth/trial-countdown';
export { AuthShell } from './auth/auth-shell';
export type { AuthShellProps } from './auth/auth-shell';
export { Paywall } from './auth/paywall';
export type { PaywallProps } from './auth/paywall';

export { ProductCard } from './catalog/ProductCard';
export type { ProductCardProps } from './catalog/ProductCard';
export { VariantBadge } from './catalog/VariantBadge';
export type { VariantBadgeProps } from './catalog/VariantBadge';
export { UnitSelector } from './catalog/UnitSelector';
export type { UnitSelectorProps, UnitOption } from './catalog/UnitSelector';
export { BarcodeDisplay } from './catalog/BarcodeDisplay';
export type { BarcodeDisplayProps } from './catalog/BarcodeDisplay';
export { encodeBarcode, computeEan13CheckDigit } from './catalog/barcode';
export { TaxExemptionPicker } from './catalog/TaxExemptionPicker';
export type { TaxExemptionPickerProps } from './catalog/TaxExemptionPicker';

export { CategoryTreeNode } from './categories/CategoryTreeNode';
export type { CategoryTreeNodeData, CategoryTreeNodeProps } from './categories/CategoryTreeNode';
export { CategoryBreadcrumb } from './categories/CategoryBreadcrumb';
export type { BreadcrumbSegment, CategoryBreadcrumbProps } from './categories/CategoryBreadcrumb';
export { UnitConversionBadge } from './categories/UnitConversionBadge';
export type { UnitConversionBadgeProps } from './categories/UnitConversionBadge';
export { UnitPickerModal } from './categories/UnitPickerModal';
export type { UnitPickerModalProps } from './categories/UnitPickerModal';

export { StockLevelBadge } from './inventory/StockLevelBadge';
export type { StockLevelBadgeProps } from './inventory/StockLevelBadge';
export { WarehouseSelector } from './inventory/WarehouseSelector';
export type { WarehouseSelectorProps } from './inventory/WarehouseSelector';
export { BatchSelector } from './inventory/BatchSelector';
export type { BatchSelectorProps } from './inventory/BatchSelector';

/* Core design-system components */
export {
  Modal,
  Field,
  EmptyState,
  Spinner,
  StatCard,
  Sidebar,
  NavItem,
  NavGroup,
  ToastProvider,
  useToast,
} from './components/ui';
export type { ModalProps, FieldProps, ToastType } from './components/ui';
export { StatusBadge } from './components/StatusBadge';
export type { StatusBadgeProps } from './components/StatusBadge';
export { Icon } from './components/Icon';
export type { IconName, IconProps } from './components/Icon';

/* Customer components */
export { CustomerCard } from './customers/CustomerCard';
export type { CustomerCardProps } from './customers/CustomerCard';
export { LoyaltyTierBadge } from './customers/LoyaltyTierBadge';
export type { LoyaltyTierBadgeProps } from './customers/LoyaltyTierBadge';
export { LoyaltyRedemptionDialog } from './customers/LoyaltyRedemptionDialog';
export type { LoyaltyRedemptionDialogProps } from './customers/LoyaltyRedemptionDialog';
export { CustomerSearchSheet } from './customers/CustomerSearchSheet';
export type { CustomerSearchSheetProps, CustomerSearchResult } from './customers/CustomerSearchSheet';

export { DigitalReceiptModal } from './pos/DigitalReceiptModal';
export type { DigitalReceiptModalProps } from './pos/DigitalReceiptModal';

export {
  QuantityInput,
  SignedQuantityInput,
  parseQuantityText,
  quantityInputText,
} from './pos/QuantityInput';
export type { QuantityInputProps, SignedQuantityInputProps } from './pos/QuantityInput';

/* Sync (offline multi-device) components */
export { SyncStatusIndicator } from './sync/SyncStatusIndicator';
export type { SyncStatusIndicatorProps } from './sync/SyncStatusIndicator';
export { ConflictResolutionPanel } from './sync/ConflictResolutionPanel';
export type {
  ConflictResolutionPanelProps,
  ConflictWinner,
} from './sync/ConflictResolutionPanel';
export {
  SyncStore,
  syncStore,
  useSyncStore,
} from './stores/sync.store';
export type {
  SyncState,
  SyncStatusView,
  SyncConflictView,
  SyncTransportType,
} from './stores/sync.store';

/* i18n + formatting */
export { LocaleProvider, useLocale, useT, useTranslation, translate, DEFAULT_LOCALE, ARABIC_LOCALE } from './i18n/index';
export type { Locale, Dict } from './i18n/index';
export { formatNumber, formatMoney, formatDate } from './utils/format';

/* Notifications (Phase 14) */
export { NotificationBell } from './notifications/NotificationBell';
export type { NotificationBellProps } from './notifications/NotificationBell';
export { NotificationList } from './notifications/NotificationList';
export type { NotificationListProps } from './notifications/NotificationList';
export { NotificationPreferences } from './notifications/NotificationPreferences';
export type { NotificationPreferencesProps } from './notifications/NotificationPreferences';
export {
  NotificationsStore,
  notificationsStore,
  useNotificationsStore,
} from './stores/notifications.store';
export type {
  NotificationView,
  NotificationPreferenceView,
  NotificationCategory,
  NotificationChannel,
  NotificationFrequency,
  NotificationPriority,
  NotificationsState,
} from './stores/notifications.store';

/* AI (Phase 15) */
export { AssistantPanel } from './ai/AssistantPanel';
export type { AssistantPanelProps } from './ai/AssistantPanel';
export { InsightCard } from './ai/InsightCard';
export type { InsightCardProps } from './ai/InsightCard';
export { InsightFeedback } from './ai/InsightFeedback';
export type { InsightFeedbackProps } from './ai/InsightFeedback';
export { AISourceBadge } from './ai/AISourceBadge';
export type { AISourceBadgeProps } from './ai/AISourceBadge';
export { OcrReviewPanel } from './ai/OcrReviewPanel';
export type { OcrReviewPanelProps, OcrField } from './ai/OcrReviewPanel';

/* Backup & Restore (Phase 17) */
export { BackupHistoryList } from './backup/BackupHistoryList';
export type { BackupHistoryListProps } from './backup/BackupHistoryList';
export { BackupHealthIndicator } from './backup/BackupHealthIndicator';
export type { BackupHealthIndicatorProps } from './backup/BackupHealthIndicator';
export { RestoreConfirmDialog } from './backup/RestoreConfirmDialog';
export type { RestoreConfirmDialogProps } from './backup/RestoreConfirmDialog';
export { BackupProgressBanner } from './backup/BackupProgressBanner';
export type { BackupProgressBannerProps, BackupProgressStatus } from './backup/BackupProgressBanner';
export type {
  BackupView,
  BackupType,
  BackupSource,
  BackupHealth,
  BackupCollectionStat,
} from './backup/types';

/* Platform contract: what a screen may assume about the shell it runs in. */
export * from './platform';

/* Permissions: what the signed-in person may do, for every shell and screen. */
export {
  canOpenReports,
  canWithCodes,
  readSessionPermissions,
  resetSessionPermissions,
  sessionIdentity,
  useSessionPermissions,
} from './permissions/session-permissions';
export { REPORT_CODES } from './permissions/session-permissions';
export type { PermissionStatus, SessionPermissions } from './permissions/session-permissions';

/* Printing: the tenant layout editor and the preview beside it. */
export { PrintTemplateEditor } from './printing/PrintTemplateEditor';
export type { PrintTemplateEditorProps } from './printing/PrintTemplateEditor';
export { renderInvoicePreview, createInvoicePreviewRenderer } from './printing/preview';
export type { InvoicePreviewOptions } from './printing/preview';

/* Screens: one implementation per domain, rendered by every shell. */
export { PosScreen } from './screens/pos/PosScreen';
export { RestaurantFloorScreen } from './screens/restaurant/RestaurantFloorScreen';
export { ReturnsScreen, returnableQuantity } from './screens/returns/ReturnsScreen';
export { QuotesScreen, draftTotalPiasters } from './screens/quotes/QuotesScreen';
export { MenuImportScreen, canCommit, menuImportSummary } from './screens/catalog/MenuImportScreen';
export { ReportsScreen, REPORT_TABS } from './screens/reports/ReportsScreen';
export { SyncScreen } from './screens/sync/SyncScreen';
export type { SyncLoopView } from './screens/sync/SyncScreen';
export { reportTable, reportCsv, reportFileName, labelFor, cellText } from './screens/reports/report-view';
export type { ReportTable, ReportColumn } from './screens/reports/report-view';
export { SupplierListPage } from './screens/suppliers/SupplierListPage';
export { SupplierProfilePage } from './screens/suppliers/SupplierProfilePage';
export {
  reportsReducer,
  salesReducer,
  syncReducer,
  settingsReducer,
  suppliersReducer,
  usersReducer,
  useSharedSelector,
  useSharedDispatch,
} from './store';
export type { SharedRootState, SharedDispatch } from './store';

export * from './screens/e-invoicing';
export * from './screens/accounting/AccountingPage';
export * from './screens/accounting/view';

export { useMoney, formatMoneyFor, currencyLabel, numeralsForLocale, type MoneyFormatter } from './money';
