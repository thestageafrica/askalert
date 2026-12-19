export {
  PUBLIC_SITE_URL,
  buildConfirmationUrl,
  mapActionToTemplate,
  publicSiteUrl,
  resolveAuthRedirectTo,
} from './confirmation-url';
export {
  BRANDED_MARKER,
  BRANDED_MARKER_HTML,
  FOOTER_TAGLINE,
  footerTagline,
  hasBrandedMarker,
  renderAuthEmailHtml,
  renderAuthEmailText,
} from './layout';
export {
  DEFAULT_SUPPORT_EMAIL,
  EmailRenderError,
  bannedEmailWording,
  isBrandedBody,
  renderEmail,
  type BrandedEmail,
  type EmailSummaryRow,
  type RenderEmailInput,
} from './email';
export { NOT_BRANDED, sendEmail } from './send';
export {
  UNSUBSCRIBE_GROUPS,
  UNSUBSCRIBE_TTL_MS,
  signUnsubscribeToken,
  unsubscribeHeaders,
  unsubscribeLinks,
  verifyUnsubscribeToken,
  type UnsubscribeGroup,
  type UnsubscribeMode,
  type UnsubscribePayload,
  type UnsubscribeVerdict,
} from './unsubscribe';
export { SENDER_SECRETS, addressOf, resolveNotificationSender, type NotificationSender, type SenderEnv } from './senders';
export {
  BUYER_NOTICE_MILESTONES,
  VENDOR_EVENT_KINDS,
  formatMoneyMinor,
  isBuyerNoticeMilestone,
  renderBuyerNoticeEmail,
  renderVendorEventEmail,
  parseVendorFacts,
  vendorEventKind,
  vendorEventTarget,
  type BuyerNoticeInput,
  type VendorEventEmailInput,
  type VendorEventFacts,
  type VendorEventKind,
} from './notices';
export {
  QUOTE_MOMENT_MILESTONES,
  QUOTE_MOMENT_WINDOW_MINUTES,
  decideQuoteMomentEmail,
  effectiveMilestone,
  quoteMomentRank,
  type OtherEmailDelivery,
  type QuoteMomentDecision,
} from './quote-moment';
export {
  DEFAULT_SITE_URL,
  NOTIFICATION_SETTINGS_PATH,
  OLD_LINK_SHAPES,
  OLD_LINK_SHAPE_NAMES,
  SERVED_PATHS,
  absoluteWebUrl,
  isServedPath,
  normalizeWebPath,
  safeWebPath,
  webLinks,
} from './web-links';
export { renderAuthEmails } from './render';
export {
  VENDOR_STATUS_KINDS,
  VENDOR_STATUS_TARGET,
  renderVendorStatusEmail,
  safeVendorDeepLink,
  type VendorStatusEmail,
  type VendorStatusEmailInput,
  type VendorStatusKind,
} from './vendor-status';
export { BrevoEmailProvider } from './providers/brevo';
export { FallbackEmailProvider } from './providers/fallback';
export { ResendEmailProvider } from './providers/resend';
export { normalizeHookSecret, verifySendEmailHook } from './verify-hook';
export type {
  AuthEmailHookPayload,
  EmailActionType,
  EmailProvider,
  EmailSendInput,
  EmailSendResult,
  RenderedEmail,
} from './types';
export { authEmailHookPayloadSchema, emailActionTypeSchema } from './types';
