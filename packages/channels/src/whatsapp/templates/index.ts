export {
  APPROVED_STATUS_TEXTS,
  EVENT_TO_TEMPLATE,
  templateButtonSchema,
  templateStatusSchema,
  whatsappTemplateSchema,
  type NotificationTemplateEvent,
  type TemplateButton,
  type TemplateStatus,
  type WhatsAppTemplateRecord,
} from './types';
export { lintTemplateContent, type TemplateLintResult } from './lint';
export {
  sanitizeTemplateVariable,
  sanitizeVariableMap,
  type SanitizeResult,
} from './sanitize';
export { isInQuietHours, nextQuietHoursEnd } from './quiet-hours';
export {
  buildTemplateComponents,
  type BuiltTemplateSend,
} from './build-components';
export {
  resolveTemplateWithFallback,
  routeWhatsAppNotification,
  type TemplateFallbackDecision,
  type TemplateRouteDecision,
  type TemplateRouteInput,
} from './route';
export {
  parseGraphPhoneHealth,
  summarizeTemplateHealth,
  type GraphPhoneHealth,
  type MessagingLimitTier,
  type QualityRating,
  type TemplateHealthSummary,
} from './health';
export {
  applySyncPatches,
  META_TEMPLATE_FIELDS,
  parseLiveTemplates,
  parseMetaTemplateSync,
  collectMetaTemplates,
  unregisteredTemplateNames,
  shouldDisableAfterTemplateErrors,
  type MetaTemplateNode,
  type TemplateSyncPatch,
} from './sync';
export {
  planTemplateTestSend,
  renderTemplateText,
  type TemplateTestSendPlan,
  type TemplateTestSendPlanInput,
  type WindowOverride,
} from './test-send';
