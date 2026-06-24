/**
 * PayPerQ (ppq.ai) Provider Extension
 *
 * Adds PayPerQ as a model provider in pi. PayPerQ offers a wide range of
 * LLM models with usage-based per-token pricing, accessed through an
 * OpenAI-compatible API.
 *
 * Includes smart routing models:
 *   - auto          — AI-powered model router (picks best model per prompt)
 *   - autoclaw      — OpenClaw-optimized router (auto/eco/premium profiles)
 *   - autoclaw/auto  — Balanced quality & cost (same as bare "autoclaw")
 *   - autoclaw/eco   — Maximum cost savings
 *   - autoclaw/premium — Best quality for every tier
 *
 * Setup:
 *   1. Create an account at https://ppq.ai
 *   2. Get your API key from the PayPerQ dashboard
 *   3. Set the environment variable: export PPQ_API_KEY="sk-..."
 *   4. Use /model to select a PayPerQ model (e.g., ppq/claude-sonnet-4.6)
 *
 * Models are fetched dynamically from the PayPerQ API at startup,
 * so new models and pricing changes are picked up automatically.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

interface PPQModel {
  id: string;
  name?: string;
  type: string;
  context_length?: number;
  supported_parameters?: string[];
  pricing?: {
    input_per_1M_tokens: number;
    output_per_1M_tokens: number;
  };
}

type ModelDef = {
  id: string;
  name: string;
  reasoning: boolean;
  input: string[];
  cost: { input: number; output: number; cacheRead: number; cacheWrite: number };
  contextWindow: number;
  maxTokens: number;
};

/**
 * AutoClaw routing profiles. These are model IDs you pass in the
 * chat completions request — they are NOT separate entries in
 * /v1/models. We hardcode them because the base "autoclaw" model
 * in the API list represents the auto (balanced) profile.
 */
const AUTOCLAW_VARIANTS: ModelDef[] = [
  {
    id: "autoclaw/auto",
    name: "🔥 AutoClaw (Auto)",
    reasoning: false,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 200000,
    maxTokens: 50000,
  },
  {
    id: "autoclaw/eco",
    name: "🔥 AutoClaw (Eco)",
    reasoning: false,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 200000,
    maxTokens: 50000,
  },
  {
    id: "autoclaw/premium",
    name: "🔥 AutoClaw (Premium)",
    reasoning: false,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 200000,
    maxTokens: 50000,
  },
];

export default async function (pi: ExtensionAPI) {
  const models: ModelDef[] = [];

  try {
    const response = await fetch("https://api.ppq.ai/v1/models", {
      headers: { Accept: "application/json" },
    });

    if (!response.ok) {
      throw new Error(`PayPerQ models endpoint returned ${response.status}`);
    }

    const payload = (await response.json()) as { data: PPQModel[] };

    for (const m of payload.data) {
      if (m.type !== "chat") continue;

      const contextWindow = m.context_length ?? 128000;

      // Routing models like "auto" and "autoclaw" have pricing=-1
      // because the cost depends on which model they route to.
      // For autoclaw, we skip the base entry and use our hand-crafted
      // variants instead (the base "autoclaw" is the same as autoclaw/auto).
      const isRouting =
        m.pricing &&
        (m.pricing.input_per_1M_tokens < 0 || m.pricing.output_per_1M_tokens < 0);

      if (m.id === "autoclaw") {
        // Add the base autoclaw as "autoclaw" (same as autoclaw/auto),
        // then also add the eco and premium profiles.
        models.push({
          id: "autoclaw",
          name: m.name ?? "🔥 AutoClaw",
          reasoning: false,
          input: ["text"],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow,
          maxTokens: Math.floor(contextWindow / 4),
        });
        // Add the variant profiles
        models.push(...AUTOCLAW_VARIANTS);
      } else if (isRouting) {
        // Other routing models (e.g. "auto"): cost is dynamic, show as $0
        models.push({
          id: m.id,
          name: m.name ?? m.id,
          reasoning: m.supported_parameters?.includes("reasoning") ?? false,
          input: ["text"],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow,
          maxTokens: Math.floor(contextWindow / 4),
        });
      } else if (m.pricing) {
        // Normal model with fixed per-token pricing
        models.push({
          id: m.id,
          name: m.name ?? m.id,
          reasoning: m.supported_parameters?.includes("reasoning") ?? false,
          input: ["text"],
          cost: {
            input: m.pricing.input_per_1M_tokens,
            output: m.pricing.output_per_1M_tokens,
            cacheRead: 0,
            cacheWrite: 0,
          },
          contextWindow,
          maxTokens: Math.floor(contextWindow / 4),
        });
      }
    }
  } catch (err) {
    // If models can't be fetched, register provider without models.
    // The user can still set the env var but won't see models until
    // the next reload picks them up.
    console.error(
      `[pi-ppq] Failed to fetch models from PayPerQ: ${err instanceof Error ? err.message : err}. ` +
        `Provider registered without models. Try /reload when the API is reachable.`,
    );
  }

  pi.registerProvider("ppq", {
    name: "PayPerQ",
    baseUrl: "https://api.ppq.ai/v1",
    apiKey: "$PPQ_API_KEY",
    api: "openai-completions",
    models,
  });
}
