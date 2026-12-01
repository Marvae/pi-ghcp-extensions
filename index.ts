/**
 * Web and X search through GitHub Copilot, for Pi.
 *
 * Both tools ask a Copilot model to search with its hosted tool (`web_search`,
 * or Grok's `x_search`) and answer with citations. Pi resolves the Copilot
 * credential (refreshed token, the account's own endpoint, Copilot headers),
 * so this file only builds the request and checks that the search really ran.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  type ExtensionAPI,
  type ExtensionContext,
  getAgentDir,
  truncateHead,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const PROVIDER = "github-copilot";
const CONFIG_FILE = "ghcp-search.json";
const TIMEOUT_MS = 120_000;

// Without it an answer runs to thousands of characters with code samples; with it,
// measured: half the time and a third of the length, the same sources.
const INSTRUCTIONS =
  "Answer from the search results only, concisely: at most 8 short bullets or 150 words, " +
  "no code samples unless the question asks for code. Cite sources inline. Say so when the results don't answer it.";

/** Each tool's hosted search, its default models in the order tried, its config key, and how to tell the search ran. */
const SEARCHES = {
  web: {
    tool: { type: "web_search" },
    models: ["gpt-5.6-luna", "gpt-5.6-sol", "grok-4.6"],
    configKey: "webModels",
    // A completed `web_search_call` item.
    ran: (item: any) => item?.type === "web_search_call" && item.status === "completed",
  },
  x: {
    tool: { type: "x_search", enable_image_understanding: true, enable_video_understanding: true },
    models: ["grok-4.6", "grok-4.7"],
    configKey: "xModels",
    // Server-side X operations surface as `custom_tool_call` items: x_keyword_search, x_thread_fetch, view_x_video…
    ran: (item: any) => item?.type === "custom_tool_call" && /^(x_|view_x_)/.test(item.name ?? ""),
  },
} as const;

type Kind = keyof typeof SEARCHES;

/**
 * The models to try for a search, in order: the list in ~/.pi/agent/ghcp-search.json when it sets one
 * (read on every call, so an edit applies without /reload), else the defaults above.
 */
function modelsFor(kind: Kind): readonly string[] {
  const spec = SEARCHES[kind];
  const path = join(getAgentDir(), CONFIG_FILE);
  if (!existsSync(path)) return spec.models;
  let config: any;
  try {
    config = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`${path} is not valid JSON: ${(error as Error).message}`);
  }
  const models = config?.[spec.configKey];
  if (models === undefined) return spec.models;
  if (!Array.isArray(models) || models.length === 0 || !models.every((id) => typeof id === "string" && id.trim())) {
    throw new Error(`"${spec.configKey}" in ${path} must be a non-empty list of Copilot model IDs.`);
  }
  return models.map((id: string) => id.trim());
}

async function search(kind: Kind, query: string, ctx: ExtensionContext, signal?: AbortSignal) {
  const spec = SEARCHES[kind];
  const tried = modelsFor(kind);
  const models = ctx.modelRegistry.getAll().filter((m) => m.provider === PROVIDER);
  const model = tried.map((id) => models.find((m) => m.id === id)).find(Boolean);
  if (!model) {
    throw new Error(
      `No Copilot model for ${kind} search (tried ${tried.join(", ")}). ` +
        `Run /login github-copilot, or set "${spec.configKey}" in ${join(getAgentDir(), CONFIG_FILE)}.`,
    );
  }

  const auth = await ctx.modelRegistry.getApiKeyAndHeaders(model);
  if (!auth.ok || !auth.apiKey) throw new Error(`GitHub Copilot is not logged in: ${auth.ok ? "no token" : auth.error}`);

  const response = await fetch(`${(auth.baseUrl ?? model.baseUrl).replace(/\/+$/, "")}/responses`, {
    method: "POST",
    headers: { ...auth.headers, Authorization: `Bearer ${auth.apiKey}`, "Content-Type": "application/json" },
    // `required`: the model must search before it answers, however easy the question looks.
    body: JSON.stringify({
      model: model.id, instructions: INSTRUCTIONS, input: query,
      tools: [spec.tool], tool_choice: "required", stream: false, store: false,
    }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Copilot ${model.id} answered ${response.status}: ${(await response.text()).slice(0, 500)}`);

  const body: any = await response.json();
  const output: any[] = Array.isArray(body.output) ? body.output : [];
  if (body.status !== "completed") throw new Error(`Copilot ${model.id} search ended ${body.status}: ${JSON.stringify(body.error ?? body.incomplete_details ?? {})}`);
  if (!output.some(spec.ran)) throw new Error(`Copilot ${model.id} answered without running ${spec.tool.type}; not returning an unsearched answer.`);

  const parts = output.filter((o) => o.type === "message").flatMap((o) => o.content ?? []).filter((c: any) => c.type === "output_text");
  const answer = parts.map((c: any) => c.text).join("\n").trim().replace(/https?:\/\/[^\s)\]]+/g, withoutTracking);
  const sources = new Map<string, string>();
  // Grok titles a citation with its number; a number says nothing, so show the URL instead.
  for (const c of parts) for (const a of c.annotations ?? []) {
    if (!a.url) continue;
    const url = withoutTracking(a.url);
    sources.set(url, !a.title || /^\d+$/.test(a.title) ? url : a.title);
  }
  return { model: model.id, answer, sources: [...sources].map(([url, title]) => ({ url, title })), usage: usageOf(body.usage, model) };
}

/** The response's tokens as Pi counts them, priced at the model's rates (dollars per million tokens). */
function usageOf(usage: any, model: any) {
  const cached = usage?.input_tokens_details?.cached_tokens ?? 0;
  const input = Math.max(0, (usage?.input_tokens ?? 0) - cached);
  const output = usage?.output_tokens ?? 0;
  const rate = model.cost ?? {};
  const cost = {
    input: (input * (rate.input ?? 0)) / 1e6,
    output: (output * (rate.output ?? 0)) / 1e6,
    cacheRead: (cached * (rate.cacheRead ?? 0)) / 1e6,
    cacheWrite: 0,
    total: 0,
  };
  cost.total = cost.input + cost.output + cost.cacheRead;
  return { input, output, cacheRead: cached, cacheWrite: 0, totalTokens: input + output + cached, cost };
}

/** The URL without tracking parameters: GPT adds `utm_source=openai`, and some sites add their own. */
function withoutTracking(url: string): string {
  try {
    const u = new URL(url);
    for (const key of [...u.searchParams.keys()]) {
      if (/^(utm_.*|trk|fbclid|gclid|mc_eid|ref_src)$/i.test(key)) u.searchParams.delete(key);
    }
    return u.toString();
  } catch {
    return url;
  }
}

function register(pi: ExtensionAPI, kind: Kind, name: string, label: string, description: string, guideline: string) {
  pi.registerTool({
    name,
    label,
    description,
    promptSnippet: description,
    promptGuidelines: [guideline],
    parameters: Type.Object({
      query: Type.String({ description: "What to find, in plain words; include sites, accounts, or dates that narrow it" }),
    }),
    async execute(_id, params, signal, _onUpdate, ctx) {
      const found = await search(kind, params.query, ctx, signal);
      const list = found.sources.map((s, i) => `${i + 1}. ${s.title === s.url ? s.url : `${s.title} — ${s.url}`}`).join("\n");
      const text = `${found.answer || "(no answer text)"}\n\nSources (${found.model}):\n${list || "(none cited)"}`;
      const cut = truncateHead(text, { maxLines: DEFAULT_MAX_LINES, maxBytes: DEFAULT_MAX_BYTES });
      return {
        content: [{ type: "text", text: cut.truncated ? `${cut.content}\n\n[truncated]` : cut.content }],
        details: { model: found.model, sources: found.sources },
        usage: found.usage,
      };
    },
  });
}

export default function (pi: ExtensionAPI) {
  register(pi, "web", "web_search", "Web search",
    "Search the public web through GitHub Copilot; returns a concise answer with source URLs",
    "Use web_search for current facts, docs, releases, and anything after your training data; send only a public query, never secrets or private code.");
  register(pi, "x", "x_search", "X search",
    "Search X (Twitter) through GitHub Copilot's Grok, or read a post, its thread, and its images or video from an x.com URL",
    "Use x_search for X/Twitter posts and threads, and pass the original x.com URL to read a specific post; send only a public query. Each x_search costs about ten web searches.");
}
