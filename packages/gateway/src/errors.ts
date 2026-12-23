/** An error that callers of the gateway may see, in the shape OpenAI clients expect. */
export class GatewayError extends Error {
  override name = "GatewayError";
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly param: string | null = null,
  ) {
    super(message);
  }

  toJSON() {
    const type =
      this.status === 401
        ? "authentication_error"
        : this.status === 429
          ? "rate_limit_error"
          : this.status < 500
            ? "invalid_request_error"
            : "server_error";
    return { error: { message: this.message, type, param: this.param, code: this.code } };
  }
}

export const reconnectError = () =>
  new GatewayError(
    401,
    "provider_reconnect_required",
    "The provider connection expired or was closed. Ask the person to sign in again.",
  );

/** The JSON object of an error response; `{}` when the body is empty, null or not JSON. */
export async function errorBody<T extends object>(response: Response): Promise<Partial<T>> {
  const body: unknown = await response.json().catch(() => null);
  return typeof body === "object" && body !== null ? (body as Partial<T>) : {};
}
