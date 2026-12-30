// Better Auth 1.7.30 with organization, JWT and MCP plugins.
import { relations, sql } from "drizzle-orm";
import {
  pgTable,
  date,
  primaryKey,
  customType,
  text,
  timestamp,
  boolean,
  index,
  uniqueIndex,
  integer,
  jsonb,
  uuid,
  check,
} from "drizzle-orm/pg-core";

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").default(false).notNull(),
  image: text("image"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at")
    .defaultNow()
    .$onUpdate(() => /* @__PURE__ */ new Date())
    .notNull(),
});

// Keep the binary out of Better Auth's session and user payloads.
const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });
export const userAvatar = pgTable("user_avatar", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  webp: bytea("webp").notNull(),
});

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    activeOrganizationId: text("active_organization_id"),
  },
  (table) => [index("session_userId_idx").on(table.userId)]
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at"),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [index("account_userId_idx").on(table.userId)]
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [index("verification_identifier_idx").on(table.identifier)]
);

export const organization = pgTable(
  "organization",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    slug: text("slug").notNull().unique(),
    logo: text("logo"),
    createdAt: timestamp("created_at").notNull(),
    metadata: text("metadata"),
    profileColor: text("profile_color").notNull().default("default"),
  },
  (table) => [
    check(
      "organization_profile_color",
      sql`${table.profileColor} in ('default', 'blue', 'teal', 'green', 'amber', 'orange', 'tomato', 'raspberry', 'rose', 'violet', 'indigo', 'lime', 'mono', 'slate')`
    ),
  ]
);

// A switcher icon is shared by members and independent of the logo on issued invoices.
export const profileAvatar = pgTable("profile_avatar", {
  organizationId: text("organization_id")
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  id: text("id").notNull().unique(),
  webp: bytea("webp").notNull(),
});

// Current and historical routes share one namespace. Migration 0007 reserves
// them in the transaction that creates or updates the Better Auth organization.
export const profileSlug = pgTable(
  "profile_slug",
  {
    slug: text("slug").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
  },
  (table) => [index("profile_slug_organization_idx").on(table.organizationId)]
);

// The organization owns the display name. Version zero represents a supplier without a row.
export const supplierSettings = pgTable(
  "supplier_settings",
  {
    organizationId: text("organization_id")
      .primaryKey()
      .references(() => organization.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    ico: text("ico").notNull(),
    dic: text("dic").notNull(),
    subtitle: text("subtitle").notNull(),
    street: text("street").notNull(),
    postalCode: text("postal_code").notNull(),
    city: text("city").notNull(),
    registry: text("registry").notNull(),
    email: text("email").notNull(),
    phone: text("phone").notNull(),
    vatStatus: text("vat_status", { enum: ["nonpayer", "payer", "identified"] }).notNull(),
    numberFormat: text("number_format", { enum: ["year-dash", "year", "custom"] }).notNull(),
    numberPrefix: text("number_prefix").notNull(),
    numberDigits: integer("number_digits").notNull().default(3),
    numberSeparator: text("number_separator", { enum: ["-", "", "/", "."] })
      .notNull()
      .default("-"),
    nextNumber: integer("next_number").notNull(),
    // A catch-up run can still issue December invoices after January settings were saved.
    pastSeriesStarts: jsonb("past_series_starts")
      .$type<Record<string, number>>()
      .notNull()
      .default({}),
    seriesYear: integer("series_year")
      .notNull()
      .default(sql`extract(year from now() at time zone 'Europe/Prague')::integer`),
    variableSymbol: boolean("variable_symbol").notNull(),
    dueDays: integer("due_days").notNull(),
    defaultPaymentMethod: text("default_payment_method", { enum: ["bank", "cash"] })
      .notNull()
      .default("bank"),
    defaultUnit: text("default_unit").notNull().default("ks"),
    defaultIntro: text("default_intro").notNull().default(""),
    emailSubject: text("email_subject").notNull().default(""),
    emailTemplate: text("email_template").notNull(),
    reminderSubject: text("reminder_subject").notNull().default(""),
    reminderTemplate: text("reminder_template").notNull().default(""),
    bankAccount: text("bank_account").notNull(),
    additionalBankAccounts: text("additional_bank_accounts").array().notNull().default([]),
    bankAccountLabels: jsonb("bank_account_labels")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    appearance: jsonb("appearance")
      .notNull()
      .default({ template: "classic-v3", color: "fruit-plum", qrPayment: true }),
  },
  (table) => [
    check("supplier_version", sql`${table.version} > 0`),
    check("supplier_next_number", sql`${table.nextNumber} between 1 and 999999`),
    check("supplier_number_digits", sql`${table.numberDigits} between 1 and 6`),
    check("supplier_number_separator", sql`${table.numberSeparator} in ('-', '', '/', '.')`),
    check(
      "supplier_default_payment_method",
      sql`${table.defaultPaymentMethod} in ('bank', 'cash')`
    ),
    check("supplier_due_days", sql`${table.dueDays} between 0 and 365`),
    check("supplier_vat_status", sql`${table.vatStatus} in ('nonpayer', 'payer', 'identified')`),
    check("supplier_number_format", sql`${table.numberFormat} in ('year-dash', 'year', 'custom')`),
  ]
);

export const member = pgTable(
  "member",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role").default("member").notNull(),
    createdAt: timestamp("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("member_organizationId_userId_uidx").on(table.organizationId, table.userId),
    index("member_userId_idx").on(table.userId),
  ]
);

export const invitation = pgTable(
  "invitation",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role"),
    status: text("status").default("pending").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    inviterId: text("inviter_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("invitation_organizationId_idx").on(table.organizationId),
    index("invitation_email_idx").on(table.email),
  ]
);

export const userRelations = relations(user, ({ many }) => ({
  sessions: many(session),
  accounts: many(account),
  members: many(member),
  invitations: many(invitation),
}));

export const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, {
    fields: [session.userId],
    references: [user.id],
  }),
}));

export const accountRelations = relations(account, ({ one }) => ({
  user: one(user, {
    fields: [account.userId],
    references: [user.id],
  }),
}));

export const organizationRelations = relations(organization, ({ many }) => ({
  members: many(member),
  invitations: many(invitation),
}));

export const memberRelations = relations(member, ({ one }) => ({
  organization: one(organization, {
    fields: [member.organizationId],
    references: [organization.id],
  }),
  user: one(user, {
    fields: [member.userId],
    references: [user.id],
  }),
}));

export const invitationRelations = relations(invitation, ({ one }) => ({
  organization: one(organization, {
    fields: [invitation.organizationId],
    references: [organization.id],
  }),
  user: one(user, {
    fields: [invitation.inviterId],
    references: [user.id],
  }),
}));

// Better Auth JWT and OAuth provider tables.
export const jwks = pgTable("jwks", {
  id: text("id").primaryKey(),
  publicKey: text("public_key").notNull(),
  privateKey: text("private_key").notNull(),
  createdAt: timestamp("created_at").notNull(),
  expiresAt: timestamp("expires_at"),
  alg: text("alg"),
  crv: text("crv"),
});

export const oauthClient = pgTable(
  "oauth_client",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id").notNull().unique(),
    clientSecret: text("client_secret"),
    clientDiscoveryId: text("client_discovery_id"),
    disabled: boolean("disabled").default(false),
    skipConsent: boolean("skip_consent"),
    enableEndSession: boolean("enable_end_session"),
    subjectType: text("subject_type"),
    scopes: text("scopes").array(),
    clientCredentialsScopes: text("client_credentials_scopes").array().default([]),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
    name: text("name"),
    uri: text("uri"),
    icon: text("icon"),
    contacts: text("contacts").array(),
    tos: text("tos"),
    policy: text("policy"),
    softwareId: text("software_id"),
    softwareVersion: text("software_version"),
    softwareStatement: text("software_statement"),
    redirectUris: text("redirect_uris").array().notNull(),
    postLogoutRedirectUris: text("post_logout_redirect_uris").array(),
    backchannelLogoutUri: text("backchannel_logout_uri"),
    backchannelLogoutSessionRequired: boolean("backchannel_logout_session_required"),
    tokenEndpointAuthMethod: text("token_endpoint_auth_method"),
    applicationType: text("application_type"),
    jwks: text("jwks"),
    jwksUri: text("jwks_uri"),
    grantTypes: text("grant_types").array(),
    responseTypes: text("response_types").array(),
    requirePKCE: boolean("require_pkce"),
    dpopBoundAccessTokens: boolean("dpop_bound_access_tokens").default(false),
    referenceId: text("reference_id"),
    metadata: jsonb("metadata"),
  },
  (table) => [index("oauthClient_userId_idx").on(table.userId)]
);

export const oauthResource = pgTable("oauth_resource", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull().unique(),
  name: text("name").notNull(),
  accessTokenTtl: integer("access_token_ttl"),
  refreshTokenTtl: integer("refresh_token_ttl"),
  signingAlgorithm: text("signing_algorithm"),
  signingKeyId: text("signing_key_id"),
  allowedScopes: text("allowed_scopes").array(),
  customClaims: jsonb("custom_claims"),
  dpopBoundAccessTokensRequired: boolean("dpop_bound_access_tokens_required").default(false),
  disabled: boolean("disabled").default(false),
  createdAt: timestamp("created_at"),
  updatedAt: timestamp("updated_at"),
  policyVersion: integer("policy_version").default(1),
  metadata: jsonb("metadata"),
});

export const oauthClientResource = pgTable(
  "oauth_client_resource",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    resourceId: text("resource_id")
      .notNull()
      .references(() => oauthResource.identifier, { onDelete: "cascade" }),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at"),
  },
  (table) => [
    uniqueIndex("oauthClientResource_clientId_resourceId_uidx").on(
      table.clientId,
      table.resourceId
    ),
    index("oauthClientResource_clientId_idx").on(table.clientId),
    index("oauthClientResource_resourceId_idx").on(table.resourceId),
  ]
);

// Each consent identifies a specific membership, even if the same person later rejoins.
export const integrationGrant = pgTable(
  "integration_grant",
  {
    id: text("id").primaryKey(),
    memberId: text("member_id")
      .notNull()
      .references(() => member.id, { onDelete: "cascade" }),
    // Null leaves the original OAuth consent intact for new and existing grants.
    enabledScopes: text("enabled_scopes").array(),
    version: integer("version").notNull().default(1),
  },
  (table) => [index("integration_grant_member_idx").on(table.memberId)]
);

export const oauthRefreshToken = pgTable(
  "oauth_refresh_token",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    sessionId: text("session_id").references(() => session.id, {
      onDelete: "set null",
    }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    referenceId: text("reference_id")
      .notNull()
      .references(() => integrationGrant.id, { onDelete: "cascade" }),
    authorizationCodeId: text("authorization_code_id"),
    resources: text("resources").array(),
    requestedUserInfoClaims: text("requested_user_info_claims").array(),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").notNull(),
    revoked: timestamp("revoked"),
    rotatedAt: timestamp("rotated_at"),
    rotationReplayResponse: text("rotation_replay_response"),
    rotationReplayExpiresAt: timestamp("rotation_replay_expires_at"),
    authTime: timestamp("auth_time"),
    confirmation: jsonb("confirmation"),
    scopes: text("scopes").array().notNull(),
  },
  (table) => [
    index("oauthRefreshToken_clientId_idx").on(table.clientId),
    index("oauthRefreshToken_sessionId_idx").on(table.sessionId),
    index("oauthRefreshToken_userId_idx").on(table.userId),
    index("oauthRefreshToken_authorizationCodeId_idx").on(table.authorizationCodeId),
  ]
);

export const oauthAccessToken = pgTable(
  "oauth_access_token",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    sessionId: text("session_id").references(() => session.id, {
      onDelete: "set null",
    }),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    referenceId: text("reference_id")
      .notNull()
      .references(() => integrationGrant.id, { onDelete: "cascade" }),
    authorizationCodeId: text("authorization_code_id"),
    resources: text("resources").array(),
    requestedUserInfoClaims: text("requested_user_info_claims").array(),
    refreshId: text("refresh_id").references(() => oauthRefreshToken.id, {
      onDelete: "cascade",
    }),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").notNull(),
    revoked: timestamp("revoked"),
    confirmation: jsonb("confirmation"),
    scopes: text("scopes").array().notNull(),
  },
  (table) => [
    index("oauthAccessToken_clientId_idx").on(table.clientId),
    index("oauthAccessToken_sessionId_idx").on(table.sessionId),
    index("oauthAccessToken_userId_idx").on(table.userId),
    index("oauthAccessToken_authorizationCodeId_idx").on(table.authorizationCodeId),
    index("oauthAccessToken_refreshId_idx").on(table.refreshId),
  ]
);

export const oauthConsent = pgTable(
  "oauth_consent",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    referenceId: text("reference_id")
      .notNull()
      .references(() => integrationGrant.id, { onDelete: "cascade" }),
    resources: text("resources").array(),
    requestedUserInfoClaims: text("requested_user_info_claims").array(),
    scopes: text("scopes").array().notNull(),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("oauthConsent_referenceId_uidx").on(table.referenceId),
    index("oauthConsent_clientId_idx").on(table.clientId),
    index("oauthConsent_userId_idx").on(table.userId),
  ]
);

export const oauthClientAssertion = pgTable("oauth_client_assertion", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at").notNull(),
});

// No access tokens, form contents or customer details belong in an audit entry.
export const operationEvent = pgTable(
  "operation_event",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull(),
    clientId: text("client_id"),
    grantId: text("grant_id"),
    surface: text("surface").notNull(),
    operation: text("operation").notNull(),
    recordId: text("record_id"),
    batchId: uuid("batch_id"),
    // Keep the target identifiable even after Better Auth deletes the membership.
    membershipChange: jsonb("membership_change").$type<{
      targetUserId: string;
      previousRole: string;
      nextRole: string | null;
    }>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("operation_event_profile_time_idx").on(table.organizationId, table.createdAt),
    index("operation_event_grant_time_idx")
      .on(table.grantId, table.createdAt)
      .where(sql`${table.clientId} is not null`),
  ]
);

// The membership binds personal preferences and receipts to one profile. Removing
// access drops both, even if the same person is later invited back.
export const notificationPreferences = pgTable("notification_preferences", {
  memberId: text("member_id")
    .primaryKey()
    .references(() => member.id, { onDelete: "cascade" }),
  digestKinds: text("digest_kinds").array().notNull().default([]),
  lastDigestOn: date("last_digest_on"),
  defaults: jsonb("defaults").notNull().default({}),
  version: integer("version").notNull().default(1),
});

// Each live alert derives from an existing transfer, delivery or blocked schedule.
// Keep only per-member state here, never a second copy of the financial details.
export const notificationReceipt = pgTable(
  "notification_receipt",
  {
    memberId: text("member_id")
      .notNull()
      .references(() => member.id, { onDelete: "cascade" }),
    eventId: text("event_id").notNull(),
    openedAt: timestamp("opened_at", { withTimezone: true }),
    digestOn: date("digest_on"),
  },
  (t) => [primaryKey({ columns: [t.memberId, t.eventId] })]
);

// A proposed change belongs to the same membership and connection for its
// entire lifetime. It is not a bearer credential or an approval in itself.
export const approvalRequest = pgTable(
  "approval_request",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    memberId: text("member_id")
      .notNull()
      .references(() => member.id, { onDelete: "cascade" }),
    grantId: text("grant_id").references(() => integrationGrant.id, { onDelete: "cascade" }),
    grantVersion: integer("grant_version"),
    sessionId: text("session_id").references(() => session.id, { onDelete: "cascade" }),
    area: text("area").notNull(),
    status: text("status").notNull().default("pending"),
    proposal: jsonb("proposal"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    index("approval_request_member_idx").on(t.memberId),
    index("approval_request_expiry_idx").on(t.expiresAt),
    check("approval_request_origin", sql`(${t.grantId} is null) <> (${t.sessionId} is null)`),
  ]
);
