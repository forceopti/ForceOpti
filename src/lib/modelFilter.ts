export const MODEL_BLACKLIST_SUBSTRINGS: readonly string[] = [
  "nano-banana",
  "lyria",
  "robotics",
  "transcribe",
  "genie",
  "antigravity",
  "omni",
  "imagen",
  "veo",
  "tts",
  "audio",
  "whisper",
  "embedding",
  "embed",
  "aqa",
  "moderation",
  "realtime",
  "dall-e",
  "sora",
  "computer-use",
  "deep-research",
  "learnlm",
  "image",
];

export interface FilterModelsOptions {
  providerId: string;
  rawModels: readonly string[];
  showAll: boolean;
  currentModel?: string;
}

export interface FilterModelsResult {
  models: string[];
  allModels: string[];
  hiddenCount: number;
  fellBackToAll: boolean;
  hiddenCurrentModel: string | null;
}

export function normalizeModelId(raw: string): string {
  return raw.trim().replace(/^models\//i, "");
}

export function isBlacklistedModel(normalizedId: string): boolean {
  const lower = normalizedId.toLowerCase();
  return MODEL_BLACKLIST_SUBSTRINGS.some((token) => lower.includes(token));
}

export function passesProviderWhitelist(
  providerId: string,
  normalizedId: string
): boolean {
  const lower = normalizedId.toLowerCase();
  if (providerId.trim().toLowerCase() === "gemini") {
    return (
      lower.startsWith("gemini-") &&
      (lower.includes("flash") || lower.includes("pro"))
    );
  }
  return true;
}

function getModelTier(id: string): number {
  const lower = id.toLowerCase();
  if (lower === "openrouter/free") return 0;
  if (lower.includes("flash")) return 1;
  if (lower.includes("pro")) return 2;
  return 3;
}

function getVersionScore(id: string): number {
  const lower = id.toLowerCase();
  const match = lower.match(/(?:^|[-/])(\d+)(?:\.(\d+))?(?=$|[-:])/);
  if (match) {
    const major = Number.parseInt(match[1], 10) || 0;
    const minor = match[2] ? Number.parseInt(match[2], 10) || 0 : 0;
    return major * 100 + minor;
  }
  if (lower.includes("latest")) return 1000;
  return 0;
}

export function sortModels(models: readonly string[]): string[] {
  return [...models].sort((a, b) => {
    const tierDiff = getModelTier(a) - getModelTier(b);
    if (tierDiff !== 0) return tierDiff;

    const verDiff = getVersionScore(b) - getVersionScore(a);
    if (verDiff !== 0) return verDiff;

    const aLite = a.toLowerCase().includes("lite") ? 1 : 0;
    const bLite = b.toLowerCase().includes("lite") ? 1 : 0;
    if (aLite !== bLite) return aLite - bLite;

    return a.localeCompare(b, "en", { sensitivity: "base" });
  });
}

export function filterProviderModels({
  providerId,
  rawModels,
  showAll,
  currentModel = "",
}: FilterModelsOptions): FilterModelsResult {
  const seen = new Set<string>();
  const normalizedUnique: string[] = [];

  for (const raw of rawModels) {
    const norm = normalizeModelId(raw);
    if (!norm) continue;
    const key = norm.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    normalizedUnique.push(norm);
  }

  const allModels = sortModels(normalizedUnique);
  const normCurrent = normalizeModelId(currentModel);

  if (showAll) {
    return {
      models: allModels,
      allModels,
      hiddenCount: 0,
      fellBackToAll: false,
      hiddenCurrentModel: null,
    };
  }

  const filtered = sortModels(
    normalizedUnique.filter(
      (id) =>
        !isBlacklistedModel(id) && passesProviderWhitelist(providerId, id)
    )
  );

  if (allModels.length > 0 && filtered.length === 0) {
    return {
      models: allModels,
      allModels,
      hiddenCount: 0,
      fellBackToAll: true,
      hiddenCurrentModel: null,
    };
  }

  const filteredKeys = new Set(filtered.map((m) => m.toLowerCase()));
  const hiddenCurrentModel =
    normCurrent && !filteredKeys.has(normCurrent.toLowerCase())
      ? normCurrent
      : null;

  return {
    models: filtered,
    allModels,
    hiddenCount: Math.max(0, allModels.length - filtered.length),
    fellBackToAll: false,
    hiddenCurrentModel,
  };
}
