import mongoose, { type InferSchemaType } from "mongoose";

const { Schema, model } = mongoose;

/** An application that uses the login button. */
const appSchema = new Schema(
  {
    clientId: { type: String, required: true, unique: true },
    secretHash: { type: String, required: true },
    name: { type: String, required: true },
    redirectUris: { type: [String], required: true },
    /** Empty means every provider enabled on the server. */
    providers: { type: [String], default: [] },
    ownerId: { type: String, required: true, index: true },
  },
  { collection: "kit_app", timestamps: true },
);

/** A person's account at a provider. Tokens are encrypted by the vault. */
const providerAccountSchema = new Schema(
  {
    userId: { type: String, required: true },
    provider: { type: String, required: true },
    subject: { type: String, required: true },
    label: { type: String, required: true },
    email: { type: String },
    name: { type: String },
    username: { type: String },
    plan: { type: String },
    externalClientId: { type: String },
    connectionId: { type: String },
    accessToken: { type: String },
    refreshToken: { type: String },
    idToken: { type: String },
    expiresAt: { type: Date },
    scopes: { type: [String], default: [] },
    status: { type: String, enum: ["active", "reconnect", "no_plan"], default: "active" },
    onHold: { type: Boolean, default: false },
    lockUntil: { type: Date },
  },
  { collection: "kit_provider_account", timestamps: true },
);
providerAccountSchema.index({ userId: 1, provider: 1, subject: 1, externalClientId: 1 }, { unique: true });

/** A sign-in at a provider that hasn't finished yet. */
const attemptSchema = new Schema(
  {
    state: { type: String, required: true, unique: true },
    userId: { type: String, required: true },
    /** SHA-256 of the browser's flow cookie when an end-user connects without an aiuth account. */
    flowHash: { type: String },
    provider: { type: String, required: true },
    secrets: { type: String, required: true },
    returnTo: { type: String, required: true },
    /** Set when started from an app's public /connect button. */
    authorize: {
      type: new Schema(
        {
          appId: { type: String, required: true },
          clientId: { type: String, required: true },
          redirectUri: { type: String, required: true },
          state: { type: String },
          codeChallenge: { type: String },
          /** True when the app's server asked, with a link token, to add a provider to this connection. */
          fixedConnection: { type: Boolean, default: false },
        },
        { _id: false },
      ),
    },
    expiresAt: { type: Date, required: true, expires: 0 },
  },
  { collection: "kit_attempt" },
);

const codeSchema = new Schema(
  {
    codeHash: { type: String, required: true, unique: true },
    appId: { type: String, required: true },
    userId: { type: String, required: true },
    providerAccountId: { type: String, required: true },
    redirectUri: { type: String, required: true },
    /** Empty when the app uses the plain link, without PKCE. */
    challenge: { type: String },
    expiresAt: { type: Date, required: true, expires: 0 },
  },
  { collection: "kit_code" },
);

/** What one app may do with one person's provider account. */
const grantSchema = new Schema(
  {
    tokenHash: { type: String, required: true, unique: true },
    /** Stable for a person in an app: signing in again keeps it. */
    connectionId: { type: String, required: true, index: true },
    appId: { type: String, required: true, index: true },
    userId: { type: String, required: true, index: true },
    providerAccountId: { type: String, required: true, index: true },
    provider: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    lastUsedAt: { type: Date },
    requests: { type: Number, default: 0 },
    inputTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
  },
  { collection: "kit_grant", timestamps: true },
);

const settingSchema = new Schema(
  { key: { type: String, required: true, unique: true }, value: { type: String, required: true } },
  { collection: "kit_setting" },
);

export const App = model("KitApp", appSchema);
export const ProviderAccount = model("KitProviderAccount", providerAccountSchema);
export const Attempt = model("KitAttempt", attemptSchema);
export const Code = model("KitCode", codeSchema);
export const Grant = model("KitGrant", grantSchema);
export const Setting = model("KitSetting", settingSchema);

export type AppRecord = InferSchemaType<typeof appSchema> & { _id: mongoose.Types.ObjectId };
export type ProviderAccountRecord = InferSchemaType<typeof providerAccountSchema> & {
  _id: mongoose.Types.ObjectId;
};
export type GrantRecord = InferSchemaType<typeof grantSchema> & { _id: mongoose.Types.ObjectId };
