import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import {
  type LanguageModelV4,
  LoadSettingError,
  NoSuchModelError,
  type ProviderV4,
  type SharedV4Warning,
} from "@ai-sdk/provider";
import { type FetchFunction, loadApiKey } from "@ai-sdk/provider-utils";

export interface AiuthModelSettings {
  /**
   * Whose AI account answers: the `connection_id` that your server saved when the person signed in.
   * Defaults to the `connectionId` of the provider.
   */
  connectionId?: string;
}

export interface AiuthProviderSettings {
  /**
   * The client secret of your aiuth app. Defaults to the `AIUTH_CLIENT_SECRET` environment variable.
   * It reaches every account connected to your app, so never send it to the browser.
   */
  clientSecret?: string;
  /** Address of the API. Defaults to `https://api.aiuth.dev/v1`. */
  baseURL?: string;
  /** Used by the models that don't set their own. Useful when you create one provider per person. */
  connectionId?: string;
  /** Extra headers for every request. */
  headers?: Record<string, string>;
  /** Replaces the global `fetch`, for example in tests. */
  fetch?: FetchFunction;
}

export interface AiuthProvider extends ProviderV4 {
  /** A model of the person's account, such as `claude-sonnet-5-6` or `codex/gpt-6-luna`. */
  (modelId: string, settings?: AiuthModelSettings): LanguageModelV4;
  /** The same as calling the provider. */
  languageModel(modelId: string, settings?: AiuthModelSettings): LanguageModelV4;
}

/** Settings that no account can follow: Codex refuses the request and the others ignore them. */
const UNSUPPORTED: Record<string, string> = {
  max_tokens: "maxOutputTokens",
  temperature: "temperature",
  top_p: "topP",
  frequency_penalty: "frequencyPenalty",
  presence_penalty: "presencePenalty",
  stop: "stopSequences",
  seed: "seed",
};

/** Leaves those settings out and warns about them, which is what the AI SDK expects of a provider. */
function dropUnsupported(body: Record<string, unknown>, warnings?: SharedV4Warning[]) {
  const kept = { ...body };
  for (const [key, feature] of Object.entries(UNSUPPORTED)) {
    if (kept[key] === undefined) continue;
    delete kept[key];
    warnings?.push({ type: "unsupported", feature });
  }
  return kept;
}

export function createAiuth(options: AiuthProviderSettings = {}): AiuthProvider {
  const languageModel = (modelId: string, settings: AiuthModelSettings = {}) => {
    const connectionId = settings.connectionId || options.connectionId;
    if (!connectionId)
      throw new LoadSettingError({
        message:
          "aiuth connection ID is missing. Say whose AI account to use, with the connection_id you " +
          "saved when the person signed in: aiuth(modelId, { connectionId }).",
      });
    return createOpenAICompatible({
      name: "aiuth",
      baseURL: options.baseURL ?? "https://api.aiuth.dev/v1",
      // Read on each request, so importing the default provider works without the variable.
      apiKey: () =>
        loadApiKey({
          apiKey: options.clientSecret,
          apiKeyParameterName: "clientSecret",
          environmentVariableName: "AIUTH_CLIENT_SECRET",
          description: "aiuth client secret",
        }),
      headers: { ...options.headers, "X-Connection-Id": connectionId },
      fetch: options.fetch,
      includeUsage: true,
      supportsStructuredOutputs: true,
      transformRequestBody: dropUnsupported,
    }).languageModel(modelId);
  };

  return Object.assign(
    (modelId: string, settings?: AiuthModelSettings) => languageModel(modelId, settings),
    {
      specificationVersion: "v4" as const,
      languageModel,
      embeddingModel(modelId: string): never {
        throw new NoSuchModelError({ modelId, modelType: "embeddingModel" });
      },
      imageModel(modelId: string): never {
        throw new NoSuchModelError({ modelId, modelType: "imageModel" });
      },
    },
  );
}

/** The provider with its default settings. Pass the `connectionId` with each model. */
export const aiuth = createAiuth();
