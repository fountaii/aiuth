import type { ProviderId } from "../catalog";
import type { ChatEvent, ChatRequest } from "../chat";

export type { ProviderId } from "../catalog";

export type TokenSet = {
  accessToken: string;
  refreshToken?: string;
  idToken?: string;
  expiresAt: Date;
  scopes: string[];
};

export type AttemptSecrets = {
  verifier: string;
  nonce: string;
  externalClientId?: string;
  expectedSubject?: string;
};

export type Identity = {
  /** Provider's stable user ID (OpenAI sub/userId, Anthropic orgId/email, or fallback). */
  subject: string;
  label: string;
  email?: string;
  name?: string;
  username?: string;
  plan?: string;
  externalClientId?: string;
  connectionId?: string;
};

/** A refresh that tells the caller whether the refresh token may be sent again. */
export class RefreshError extends Error {
  override name = "RefreshError";
  constructor(
    readonly reusable: boolean,
    message: string,
  ) {
    super(message);
  }
}

export type Access = { token: string; externalClientId?: string };

export type ChatResult =
  | { kind: "events"; events: AsyncGenerator<ChatEvent> }
  | { kind: "raw"; response: Response };

/** What the person does next. */
export type StartStep =
  /** Goes to the provider, which sends them back. */
  | { kind: "redirect"; url: string }
  /** Opens the page, approves and brings its code back. */
  | { kind: "code"; url: string }
  /** Opens the page and enters, or confirms, this code there. */
  | { kind: "device"; url: string; userCode: string }
  /** Opens the page and approves. */
  | { kind: "link"; url: string }
  /** Creates an API key at this address and pastes it. */
  | { kind: "key"; url: string };

export interface Provider {
  id: ProviderId;
  start(input: {
    state: string;
    userId: string;
    userName: string;
    flowHash?: string;
    /** True when the container was created fresh for this attempt and can be removed on cancel. */
    ephemeralOnCancel?: boolean;
  }): Promise<{ url: string; step?: StartStep; secrets: AttemptSecrets }>;
  finish(input: {
    params: URLSearchParams;
    secrets: AttemptSecrets;
  }): Promise<{ identity: Identity; tokens: TokenSet; planEnabled: boolean }>;
  refresh(input: { refreshToken: string; externalClientId?: string }): Promise<TokenSet>;
  revoke(input: { refreshToken?: string; externalClientId?: string }): Promise<boolean>;
  models(access: Access): Promise<{ id: string; name: string }[]>;
  chat(access: Access, request: ChatRequest, signal: AbortSignal): Promise<ChatResult>;
}
