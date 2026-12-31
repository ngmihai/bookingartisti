import { sql } from "drizzle-orm";
import {
  type AnyPgColumn, boolean, check, customType, date, foreignKey, index, inet,
  integer, jsonb, pgEnum, pgTable, primaryKey, text, time, timestamp, unique,
  uniqueIndex, uuid,
} from "drizzle-orm/pg-core";

const id = () => uuid().defaultRandom().primaryKey();
const instant = () => timestamp({ withTimezone: true });
const timeRange = customType<{ data: string }>({ dataType: () => "tstzrange" });

export const locale = pgEnum("locale", ["ro", "en"]);
export const role = pgEnum("role", ["admin", "artist"]);
export const theme = pgEnum("theme", ["system", "light", "dark"]);
export const bookingStatus = pgEnum("booking_status", [
  "draft", "inquiry", "held", "contract_signed", "confirmed",
  "completed", "expired", "declined", "cancelled",
]);
export const holdKind = pgEnum("hold_kind", ["inquiry", "client", "waitlist_offer"]);
export const inquiryMode = pgEnum("inquiry_mode", ["exclusive", "multi"]);

const timestamps = () => ({
  createdAt: instant().notNull().defaultNow(),
  updatedAt: instant().notNull().defaultNow(),
});

export const users = pgTable("users", {
  id: id(),
  email: text().unique().notNull(),
  emailVerified: boolean().notNull().default(false),
  image: text(),
  lastLinkSentAt: instant(),
  ...timestamps(),
  name: text().notNull(),
  role: role().notNull(),
  locale: locale().notNull().default("ro"),
  themePreference: theme("theme_preference").notNull().default("system"),
  status: text().notNull(),
});

// Better Auth uses the existing users table as the identity source.
export const sessions = pgTable("auth_sessions", {
  id: id(),
  userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
  token: text().notNull().unique(),
  expiresAt: instant().notNull(),
  ipAddress: text(),
  userAgent: text(),
  ...timestamps(),
}, (t) => [index("sessions_user").on(t.userId)]);

export const accounts = pgTable("auth_accounts", {
  id: id(),
  userId: uuid().notNull().references(() => users.id, { onDelete: "cascade" }),
  accountId: text().notNull(),
  providerId: text().notNull(),
  accessToken: text(),
  refreshToken: text(),
  idToken: text(),
  accessTokenExpiresAt: instant(),
  refreshTokenExpiresAt: instant(),
  scope: text(),
  password: text(),
  ...timestamps(),
}, (t) => [index("accounts_user").on(t.userId), unique().on(t.providerId, t.accountId)]);

export const verifications = pgTable("auth_verifications", {
  id: id(),
  identifier: text().notNull().unique(),
  value: text().notNull(),
  expiresAt: instant().notNull(),
  ...timestamps(),
});

export const artists = pgTable("artists", {
  id: id(),
  userId: uuid("user_id").notNull().unique().references(() => users.id),
  slug: text().notNull().unique(),
  displayName: text("display_name").notNull(),
  artistType: text("artist_type", {enum:["dj","live_band","cover_band","solo_vocalist","instrumentalist","ensemble"]}),
  featuredRank: integer("featured_rank"),
  profileRevision: integer("profile_revision").notNull().default(0),
  isPublic: boolean("is_public").notNull().default(false),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  profileImageId: uuid("profile_image_id").references((): AnyPgColumn => artistMedia.id),
  baseCity: text("base_city"),
  whatsappPhone: text("whatsapp_phone"),
}, t=>[
  check("artist_type_allowed", sql`${t.artistType} in ('dj','live_band','cover_band','solo_vocalist','instrumentalist','ensemble')`),
  check("positive_featured_rank", sql`${t.featuredRank}>0`),
  index("featured_order").on(t.featuredRank,t.id).where(sql`${t.isPublic} AND ${t.featuredRank} IS NOT NULL`),
]);

const artistId = () => uuid("artist_id").notNull().references(() => artists.id);

export const artistTranslations = pgTable("artist_translations", {
  artistId: artistId(),
  locale: locale().notNull(),
  bio: text(),
  tagline: text(),
  seoTitle: text("seo_title"),
  seoDescription: text("seo_description"),
}, (t) => [primaryKey({ columns: [t.artistId, t.locale] })]);

export const artistMedia = pgTable("artist_media", {
  id: id(),
  artistId: artistId(),
  kind: text({ enum: ["profile", "gallery", "video_link", "audio_preview", "video_preview"] }).notNull(),
  storageKey: text("storage_key"),
  mimeType: text("mime_type"),
  url: text(),
  width: integer(),
  height: integer(),
  altText: text("alt_text"),
  sort: integer().notNull().default(0),
  isPublic: boolean("is_public").notNull().default(false),
},t=>[index("media_list").on(t.artistId,t.kind,t.isPublic,t.sort)]);

export const artistLinks = pgTable("artist_links", {
  id: id(),
  artistId: artistId(),
  kind: text({
    enum: ["instagram", "tiktok", "facebook", "threads", "x", "youtube", "spotify", "apple_music", "soundcloud", "website", "other"],
  }).notNull(),
  label: text(),
  url: text().notNull(),
  sort: integer().notNull().default(0),
},t=>[index("artist_link_order").on(t.artistId,t.sort)]);

export const genres = pgTable("genres", { id: id(), key: text().notNull().unique() });
export const artistGenres = pgTable("artist_genres", {
  artistId: artistId(),
  genreId: uuid("genre_id").notNull().references(() => genres.id),
}, (t) => [primaryKey({ columns: [t.artistId, t.genreId] })]);
export const genreTranslations = pgTable("genre_translations", {
  genreId: uuid("genre_id").notNull().references(() => genres.id),
  locale: locale().notNull(),
  label: text().notNull(),
}, (t) => [primaryKey({ columns: [t.genreId, t.locale] })]);

export const eventTypes = pgTable("event_types", { id: id(), key: text().notNull().unique() });
export const artistEventTypes = pgTable("artist_event_types", {
  artistId: uuid("artist_id").notNull().references(()=>artists.id,{onDelete:"cascade"}),
  eventTypeId: uuid("event_type_id").notNull().references(()=>eventTypes.id),
}, t=>[primaryKey({columns:[t.artistId,t.eventTypeId]}),index("event_artists").on(t.eventTypeId,t.artistId)]);
export const eventTypeTranslations = pgTable("event_type_translations", {
  eventTypeId: uuid("event_type_id").notNull().references(() => eventTypes.id),
  locale: locale().notNull(),
  label: text().notNull(),
}, (t) => [primaryKey({ columns: [t.eventTypeId, t.locale] })]);

export const globalSettings = pgTable("global_settings", {
  singleton: boolean().primaryKey().default(true),
  dayCutoff: time("day_cutoff").notNull().default("04:00"),
  timezone: text().notNull().default("Europe/Bucharest"),
  inquiryHours: integer("inquiry_hours").notNull().default(24),
  holdHours: integer("hold_hours").notNull().default(72),
  waitlistClaimHours: integer("waitlist_claim_hours").notNull().default(24),
  minGigMinutes: integer("min_gig_minutes").notNull().default(60),
  bufferBeforeMin: integer("buffer_before_min").notNull().default(0),
  bufferAfterMin: integer("buffer_after_min").notNull().default(0),
  travelBufferMin: integer("travel_buffer_min").notNull().default(0),
  slotStepMinutes: integer("slot_step_minutes").notNull().default(30),
  inquiryMode: inquiryMode("inquiry_mode").notNull().default("exclusive"),
  defaultLocale: locale("default_locale").notNull().default("ro"),
}, (t) => [check("single_global_settings", sql`${t.singleton}`)]);

export const artistSettings = pgTable("artist_settings", {
  scheduleRevision: integer("schedule_revision").notNull().default(0),
  artistId: artistId().primaryKey(),
  dayCutoff: time("day_cutoff"),
  inquiryHours: integer("inquiry_hours"),
  holdHours: integer("hold_hours"),
  minGigMinutes: integer("min_gig_minutes"),
  bufferBeforeMin: integer("buffer_before_min"),
  bufferAfterMin: integer("buffer_after_min"),
  travelBufferMin: integer("travel_buffer_min"),
  leadTimeDays: integer("lead_time_days"),
  maxAdvanceDays: integer("max_advance_days"),
  waitlistEnabled: boolean("waitlist_enabled").notNull().default(true),
  showGigCity: boolean("show_gig_city").notNull().default(true),
  notifyEmail: boolean("notify_email").notNull().default(true),
  notifyWhatsapp: boolean("notify_whatsapp").notNull().default(true),
  inquiryMode: inquiryMode("inquiry_mode"),
  icsTokenHash: text("ics_token_hash").unique(),
});

export const availabilityRules = pgTable("availability_rules", {
  id: id(),
  artistId: artistId(),
  weekday: integer().notNull(),
  isAvailable: boolean("is_available").notNull(),
  windowStart: time("window_start"),
  windowEnd: time("window_end"),
  validFrom: date("valid_from"),
  validTo: date("valid_to"),
}, (t) => [index("weekly_artist").on(t.artistId,t.weekday),check("iso_weekday", sql`${t.weekday} BETWEEN 1 AND 7`)]);

export const dateOverrides = pgTable("date_overrides", {
  id: id(),
  artistId: artistId(),
  eventDate: date("event_date").notNull(),
  kind: text({ enum: ["available", "blocked", "custom_intervals"] }).notNull(),
  dayCutoff: time("day_cutoff"),
  bufferBeforeMin: integer("buffer_before_min"),
  bufferAfterMin: integer("buffer_after_min"),
  travelBufferMin: integer("travel_buffer_min"),
  note: text(),
}, (t) => [unique().on(t.artistId, t.eventDate)]);

export const dateOverrideIntervals = pgTable("date_override_intervals", {
  id: id(),
  dateOverrideId: uuid("date_override_id").notNull().references(() => dateOverrides.id),
  startAt: instant().notNull(),
  endAt: instant().notNull(),
  locationCity: text("location_city"),
}, (t) => [index("override_hours").on(t.dateOverrideId,t.startAt),check("positive_override_duration", sql`${t.endAt} > ${t.startAt}`)]);

export const bookings = pgTable("bookings", {
  id: id(),
  reference: text().notNull().unique(),
  artistId: artistId(),
  eventTypeId: uuid("event_type_id").references(() => eventTypes.id),
  clientName: text("client_name").notNull(),
  clientEmail: text("client_email").notNull(),
  canonicalEmail: text("canonical_email"),
  clientPhone: text("client_phone").notNull(),
  normalizedPhone: text("normalized_phone"),
  clientLocale: locale("client_locale").notNull(),
  eventDate: date("event_date").notNull(),
  locationCity: text("location_city").notNull(),
  locationVenue: text("location_venue"),
  status: bookingStatus().notNull(),
  source: text({ enum: ["web", "admin", "mcp", "whatsapp"] }).notNull(),
  details: jsonb(),
  avansAmountMinor: integer("avans_amount_minor"),
  feeMinor: integer("fee_minor"),
  currency: text(),
  inquirySentAt: instant(),
  artistConfirmedAt: instant(),
  artistDeclinedReason: text("artist_declined_reason"),
}, (t) => [index("artist_event_status").on(t.artistId,t.eventDate,t.status),unique("booking_slot_parent").on(t.id, t.artistId, t.status)]);

const bookingId = () => uuid("booking_id").notNull().references(() => bookings.id);

export const bookingSlots = pgTable("booking_slots", {
  id: id(),
  bookingId: uuid("booking_id").notNull(),
  artistId: uuid("artist_id").notNull(),
  eventDate: date("event_date").notNull(),
  eventRange: timeRange("event_range").notNull(),
  blockedRange: timeRange("blocked_range").notNull(),
  status: bookingStatus().notNull(),
  isWaitlistOffer: boolean("is_waitlist_offer").notNull().default(false),
}, (t) => [
  // A slot cannot silently bypass the exclusion constraint by drifting from its header.
  foreignKey({
    name: "slot_matches_booking",
    columns: [t.bookingId, t.artistId, t.status],
    foreignColumns: [bookings.id, bookings.artistId, bookings.status],
  }).onUpdate("cascade"),
  index("slots_by_booking").on(t.bookingId),
  check("block_contains_event", sql`${t.blockedRange} @> ${t.eventRange}`),
]);

export const holds = pgTable("holds", {
  id: id(),
  bookingId: bookingId(),
  kind: holdKind().notNull(),
  expiresAt: instant().notNull(),
  releasedAt: instant(),
  releaseReason: text("release_reason"),
}, (t) => [uniqueIndex("one_active_hold").on(t.bookingId).where(sql`${t.releasedAt} IS NULL`)]);

export const bookingActionTokens = pgTable("booking_action_tokens", {
  id: id(),
  bookingId: bookingId(),
  purpose: text({ enum: ["artist_confirm", "artist_decline"] }).notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: instant().notNull(),
  usedAt: instant(),
  createdFor: role("created_for").notNull(),
});

export const bookingShareTokens = pgTable("booking_share_tokens", {
  id: id(),
  bookingId: bookingId(),
  tokenHash: text("token_hash").notNull().unique(),
  scope: text().notNull().default("read"),
  expiresAt: instant(),
  revokedAt: instant(),
  lastViewedAt: instant(),
});

export const waitlistEntries = pgTable("waitlist_entries", {
  id: id(),
  artistId: artistId(),
  eventDate: date("event_date").notNull(),
  locationCity: text("location_city"),
  requestedRange: timeRange("requested_range").notNull(),
  clientName: text("client_name").notNull(),
  clientEmail: text("client_email").notNull(),
  canonicalEmail: text("canonical_email"),
  clientPhone: text("client_phone").notNull(),
  normalizedPhone: text("normalized_phone"),
  locale: locale().notNull(),
  status: text({ enum: ["waiting", "offered", "claimed", "lapsed", "withdrawn", "closed"] }).notNull(),
  createdAt: instant().notNull().defaultNow(),
  offeredAt: instant(),
  claimExpiresAt: instant(),
  claimTokenHash: text("claim_token_hash").unique(),
  emailVerifiedAt: instant(),
  verifyTokenHash: text("verify_token_hash").unique(),
  verifyExpiresAt: instant(),
  withdrawTokenHash: text("withdraw_token_hash").unique(),
  offerBookingId: uuid("offer_booking_id").references(() => bookings.id),
}, (t) => [
  uniqueIndex("waitlist_unique_contact_email").on(t.artistId, t.eventDate, t.canonicalEmail)
    .where(sql`${t.status} in ('waiting','offered') AND ${t.canonicalEmail} IS NOT NULL`),
  uniqueIndex("waitlist_unique_contact_phone").on(t.artistId, t.eventDate, t.normalizedPhone)
    .where(sql`${t.status} in ('waiting','offered') AND ${t.normalizedPhone} IS NOT NULL`),
]);

export const clientPortalTokens = pgTable("client_portal_tokens", {
  id: id(),
  email: text().notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: instant().notNull(),
  createdAt: instant().notNull().defaultNow(),
}, (t) => [index("client_portal_tokens_email_created").on(t.email, t.createdAt)]);

export const contractTemplates = pgTable("contract_templates", {
  id: id(),
  key: text().notNull(),
  locale: locale().notNull(),
  version: integer().notNull(),
  body: text().notNull(),
  fieldSchema: jsonb("field_schema").notNull(),
  status: text({ enum: ["draft", "published"] }).notNull().default("draft"),
  approvedBy: uuid("approved_by").references(() => users.id),
  approvedAt: instant(),
  contentHash: text("content_hash").notNull(),
}, (t) => [unique().on(t.key, t.locale, t.version)]);

export const contracts = pgTable("contracts", {
  id: id(),
  bookingId: bookingId(),
  templateId: uuid("template_id").notNull().references(() => contractTemplates.id),
  locale: locale().notNull(),
  fieldValues: jsonb("field_values").notNull(),
  sensitiveValues: jsonb("sensitive_values").$type<{ ciphertext: string; iv: string; tag: string }>(),
  consents: jsonb().notNull(),
  pdfKey: text("pdf_key"),
  pdfSha256: text("pdf_sha256"),
  signedAt: instant(),
  signerIp: inet("signer_ip"),
  signerUserAgent: text("signer_user_agent"),
  emailedAt: instant(),
  pdfRetentionUntil: instant(),
  pdfPurgedAt: instant(),
  retentionUntil: instant(),
  purgedAt: instant(),
});

export const payments = pgTable("payments", {
  id: id(),
  bookingId: bookingId(),
  kind: text({ enum: ["avans", "balance", "refund"] }).notNull(),
  amountMinor: integer("amount_minor"),
  currency: text(),
  provider: text().notNull().default("manual"),
  providerRef: text("provider_ref"),
  status: text().notNull(),
  paidAt: instant(),
  markedBy: uuid("marked_by").references(() => users.id),
});

export const notificationOutbox = pgTable("notification_outbox", {
  id: id(),
  kind: text().notNull(),
  to: text().notNull(),
  locale: locale().notNull(),
  payload: jsonb().notNull(),
  dedupeKey: text("dedupe_key").notNull().unique(),
  status: text().notNull(),
  attempts: integer().notNull().default(0),
  createdAt: instant().notNull().defaultNow(),
  availableAt: instant().notNull().defaultNow(),
  claimedAt: instant(),
  leaseUntil: instant(),
  claimId: uuid("claim_id"),
  sentAt: instant(),
  failureCategory: text("failure_category"),
}, t => [index("outbox_due").on(t.availableAt,t.id).where(sql`${t.status} in ('pending','failed','sending')`)]);

export const rateLimitBuckets = pgTable("rate_limit_buckets", {
  identifier: text().notNull(),
  operation: text().notNull(),
  windowStart: instant().notNull(),
  count: integer().notNull(),
  expiresAt: instant().notNull(),
}, t => [primaryKey({columns:[t.identifier,t.operation,t.windowStart]}), index("limit_cleanup").on(t.expiresAt)]);

export const auditLog = pgTable("audit_log", {
  id: id(),
  at: instant().notNull().defaultNow(),
  actorType: text("actor_type", { enum: ["client", "artist", "admin", "system", "ai"] }).notNull(),
  actorId: uuid("actor_id"),
  onBehalfOf: uuid("on_behalf_of"),
  action: text().notNull(),
  entityType: text("entity_type").notNull(),
  entityId: uuid("entity_id").notNull(),
  before: jsonb(),
  after: jsonb(),
  proposalId: uuid("proposal_id"),
  reason: text(),
  requestId: uuid("request_id").notNull(),
  ip: inet(),
}, (t) => [
  index("audit_entity").on(t.entityType, t.entityId, t.at),
  index("audit_delegation").on(t.onBehalfOf, t.at),
]);

export const calendarSlotCancellations = pgTable("calendar_slot_cancellations", {
  slotId: uuid("slot_id").primaryKey(),
  bookingId: uuid("booking_id").notNull(),
  artistId: uuid("artist_id").notNull(),
  eventRange: timeRange("event_range").notNull(),
  cancelledAt: instant().notNull().defaultNow(),
  sequence: integer().notNull(),
}, (t) => [index("calendar_cancellations_artist").on(t.artistId, t.cancelledAt)]);

export const artistSearchDocuments = pgTable("artist_search_documents", {
  artistId: uuid("artist_id").notNull().references(() => artists.id, {onDelete:"cascade"}),
  locale: locale().notNull(),
  normalizedName: text("normalized_name").notNull(),
  normalizedCity: text("normalized_city").notNull(),
  normalizedText: text("normalized_text").notNull(),
  updatedAt: instant().notNull().defaultNow(),
}, t => [
  primaryKey({columns:[t.artistId,t.locale]}),
  index("search_text").using("gin",t.normalizedText.op("gin_trgm_ops")),
  index("search_city").on(t.locale,t.normalizedCity),
  index("search_name").on(t.locale,t.normalizedName.op("text_pattern_ops")),
]);

export const askDailyUsage = pgTable("ask_daily_usage", {
  day:date().primaryKey(),calls:integer().notNull(),reservedCents:integer("reserved_cents").notNull(),
});

export const oauthClient = pgTable("oauth_client", {
  id: id(),
  clientId: text().notNull().unique(),
  clientSecret: text(),
  clientDiscoveryId: text(),
  disabled: boolean(),
  skipConsent: boolean(),
  enableEndSession: boolean(),
  subjectType: text(),
  scopes: text().array(),
  clientCredentialsScopes: text().array(),
  userId: uuid().references(()=>users.id,{onDelete:"cascade"}),
  createdAt: instant(),
  updatedAt: instant(),
  name: text(),
  uri: text(),
  icon: text(),
  contacts: text().array(),
  tos: text(),
  policy: text(),
  softwareId: text(),
  softwareVersion: text(),
  softwareStatement: text(),
  redirectUris: text().array().notNull(),
  postLogoutRedirectUris: text().array(),
  backchannelLogoutUri: text(),
  backchannelLogoutSessionRequired: boolean(),
  tokenEndpointAuthMethod: text(),
  applicationType: text(),
  jwks: text(),
  jwksUri: text(),
  grantTypes: text().array(),
  responseTypes: text().array(),
  requirePKCE: boolean(),
  dpopBoundAccessTokens: boolean(),
  referenceId: text(),
  metadata: jsonb(),
},t=>[index("oauth_client_user_id").on(t.userId)]);

export const oauthResource = pgTable("oauth_resource", {
  id: id(),
  identifier: text().notNull().unique(),
  name: text().notNull(),
  accessTokenTtl: integer(),
  refreshTokenTtl: integer(),
  signingAlgorithm: text(),
  signingKeyId: text(),
  allowedScopes: text().array(),
  customClaims: jsonb(),
  dpopBoundAccessTokensRequired: boolean(),
  disabled: boolean(),
  createdAt: instant(),
  updatedAt: instant(),
  policyVersion: integer(),
  metadata: jsonb(),
});

export const oauthClientResource = pgTable("oauth_client_resource", {
  id: id(),
  clientId: text().references(()=>oauthClient.clientId,{onDelete:"cascade"}).notNull(),
  resourceId: text().references(()=>oauthResource.identifier,{onDelete:"cascade"}).notNull(),
  metadata: jsonb(),
  createdAt: instant(),
},t=>[index("oauth_client_resource_client_id").on(t.clientId),index("oauth_client_resource_resource_id").on(t.resourceId)]);

export const oauthRefreshToken = pgTable("oauth_refresh_token", {
  id: id(),
  token: text().notNull().unique(),
  clientId: text().references(()=>oauthClient.clientId,{onDelete:"cascade"}).notNull(),
  sessionId: uuid().references(()=>sessions.id,{onDelete:"set null"}),
  userId: uuid().references(()=>users.id,{onDelete:"cascade"}).notNull(),
  referenceId: text(),
  authorizationCodeId: text(),
  resources: text().array(),
  requestedUserInfoClaims: text().array(),
  expiresAt: instant(),
  createdAt: instant(),
  revoked: instant(),
  rotatedAt: instant(),
  rotationReplayResponse: text(),
  rotationReplayExpiresAt: instant(),
  authTime: instant(),
  confirmation: jsonb(),
  scopes: text().array().notNull(),
},t=>[index("oauth_refresh_token_client_id").on(t.clientId),index("oauth_refresh_token_session_id").on(t.sessionId),index("oauth_refresh_token_user_id").on(t.userId),index("oauth_refresh_token_authorization_code_id").on(t.authorizationCodeId)]);

export const oauthAccessToken = pgTable("oauth_access_token", {
  id: id(),
  token: text().unique(),
  clientId: text().references(()=>oauthClient.clientId,{onDelete:"cascade"}).notNull(),
  sessionId: uuid().references(()=>sessions.id,{onDelete:"set null"}),
  userId: uuid().references(()=>users.id,{onDelete:"cascade"}),
  referenceId: text(),
  authorizationCodeId: text(),
  resources: text().array(),
  requestedUserInfoClaims: text().array(),
  refreshId: uuid().references(()=>oauthRefreshToken.id,{onDelete:"cascade"}),
  expiresAt: instant(),
  createdAt: instant(),
  revoked: instant(),
  confirmation: jsonb(),
  scopes: text().array().notNull(),
},t=>[index("oauth_access_token_client_id").on(t.clientId),index("oauth_access_token_session_id").on(t.sessionId),index("oauth_access_token_user_id").on(t.userId),index("oauth_access_token_authorization_code_id").on(t.authorizationCodeId),index("oauth_access_token_refresh_id").on(t.refreshId)]);

export const oauthConsent = pgTable("oauth_consent", {
  id: id(),
  clientId: text().references(()=>oauthClient.clientId,{onDelete:"cascade"}).notNull(),
  userId: uuid().references(()=>users.id,{onDelete:"cascade"}),
  referenceId: text(),
  resources: text().array(),
  requestedUserInfoClaims: text().array(),
  scopes: text().array().notNull(),
  createdAt: instant(),
  updatedAt: instant(),
},t=>[index("oauth_consent_client_id").on(t.clientId),index("oauth_consent_user_id").on(t.userId)]);

export const oauthClientAssertion = pgTable("oauth_client_assertion", {
  id: text().primaryKey(),
  expiresAt: instant().notNull(),
});

export const mcpConnections=pgTable("mcp_connections",{
  id:id(),userId:uuid("user_id").notNull().references(()=>users.id),
  clientId:text("client_id").notNull().references(()=>oauthClient.clientId),
  scopes:text().array().notNull(),createdAt:instant().defaultNow().notNull(),revokedAt:instant(),
},t=>[uniqueIndex("active_mcp_connection").on(t.userId,t.clientId).where(sql`${t.revokedAt} IS NULL`)]);

export const mcpProposals = pgTable("mcp_proposals",{
  id:id(),connectionId:uuid("connection_id").notNull().references(()=>mcpConnections.id),
  userId:uuid("user_id").notNull().references(()=>users.id),
  tool:text().notNull(),reason:text().notNull(),payload:jsonb().notNull(),
  digest:text().notNull(),expected:jsonb().notNull(),
  createdAt:instant().defaultNow().notNull(),expiresAt:instant().notNull(),
  status:text({enum:["pending","approved","rejected"]}).notNull().default("pending"),
  decidedAt:instant(),
},t=>[index("agency_pending").on(t.userId,t.status,t.expiresAt),
  check("proposal_status",sql`${t.status} in ('pending','approved','rejected')`)]);
export const mcpIdempotency=pgTable("mcp_idempotency",{
  connectionId:uuid("connection_id").notNull().references(()=>mcpConnections.id),
  keyHash:text("key_hash").notNull(),requestHash:text("request_hash").notNull(),
  proposalId:uuid("proposal_id").notNull().unique().references(()=>mcpProposals.id),
  receipt:jsonb(),
},t=>[primaryKey({columns:[t.connectionId,t.keyHash]})]);
