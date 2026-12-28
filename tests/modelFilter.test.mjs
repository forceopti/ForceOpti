import test from "node:test";
import assert from "node:assert/strict";
import {
  filterProviderModels,
  normalizeModelId,
} from "../src/lib/modelFilter.ts";

test("normalizeModelId strips models/ prefix and trims whitespace", () => {
  assert.equal(
    normalizeModelId("  models/gemini-3.5-flash-lite  "),
    "gemini-3.5-flash-lite"
  );
  assert.equal(normalizeModelId("MODELS/gemini-pro-latest"), "gemini-pro-latest");
});

test("gemini filter hides non-text, antigravity, and gemma models by default", () => {
  const rawModels = [
    "models/nano-banana-pro-preview",
    "models/lyria-realtime-exp",
    "models/gemini-robotics-er-1.5-preview",
    "models/gemini-2.5-flash-transcribe",
    "models/genie-preview",
    "models/omni-moderation-latest",
    "models/antigravity-preview-05-2026",
    "models/gemma-4-31b-it",
    "models/imagen-3.0-generate-002",
    "models/veo-2.0-generate-001",
    "models/gemini-2.5-flash-tts",
    "models/gemini-2.5-flash-native-audio",
    "models/text-embedding-004",
    "models/aqa",
    "models/deep-research-pro-preview",
    "models/learnlm-1.5-pro-experimental",
    "models/gemini-2.5-flash-image",
    "models/gemini-pro-latest",
    "models/gemini-2.5-pro",
    "models/gemini-3.5-flash-lite",
    "models/gemini-2.5-flash",
    "gemini-2.5-flash",
  ];

  const result = filterProviderModels({
    providerId: "gemini",
    rawModels,
    showAll: false,
  });

  assert.deepEqual(result.models, [
    "gemini-3.5-flash-lite",
    "gemini-2.5-flash",
    "gemini-pro-latest",
    "gemini-2.5-pro",
  ]);
  assert.equal(result.fellBackToAll, false);
  assert.equal(result.hiddenCount, result.allModels.length - 4);
});

test("showAll = true returns complete deduplicated list including hidden models", () => {
  const rawModels = [
    "models/nano-banana",
    "models/antigravity-preview-05-2026",
    "models/gemma-4-31b-it",
    "models/gemini-3.5-flash-lite",
  ];

  const result = filterProviderModels({
    providerId: "gemini",
    rawModels,
    showAll: true,
    currentModel: "antigravity-preview-05-2026",
  });

  assert.equal(result.models.length, 4);
  assert.ok(result.models.includes("nano-banana"));
  assert.ok(result.models.includes("antigravity-preview-05-2026"));
  assert.ok(result.models.includes("gemma-4-31b-it"));
  assert.equal(result.hiddenCurrentModel, null);
  assert.equal(result.hiddenCount, 0);
});

test("openai-compatible providers keep gpt/claude/deepseek/qwen/llama and block media/embed", () => {
  const rawModels = [
    "openai/gpt-4o",
    "anthropic/claude-3.7-sonnet",
    "deepseek/deepseek-chat",
    "qwen/qwen-2.5-72b-instruct",
    "llama-3.3-70b-versatile",
    "openrouter/free",
    "whisper-1",
    "dall-e-3",
    "tts-1-hd",
    "text-embedding-3-large",
    "sora-2",
    "computer-use-preview",
  ];

  const result = filterProviderModels({
    providerId: "openrouter",
    rawModels,
    showAll: false,
  });

  assert.equal(result.models[0], "openrouter/free");
  assert.ok(result.models.includes("openai/gpt-4o"));
  assert.ok(result.models.includes("anthropic/claude-3.7-sonnet"));
  assert.ok(result.models.includes("deepseek/deepseek-chat"));
  assert.ok(result.models.includes("qwen/qwen-2.5-72b-instruct"));
  assert.ok(result.models.includes("llama-3.3-70b-versatile"));
  assert.ok(!result.models.includes("whisper-1"));
  assert.ok(!result.models.includes("dall-e-3"));
  assert.ok(!result.models.includes("tts-1-hd"));
  assert.ok(!result.models.includes("text-embedding-3-large"));
  assert.ok(!result.models.includes("sora-2"));
  assert.ok(!result.models.includes("computer-use-preview"));
});

test("preserves saved hidden model via hiddenCurrentModel without silent reset", () => {
  const result = filterProviderModels({
    providerId: "gemini",
    rawModels: [
      "models/antigravity-preview-05-2026",
      "models/gemini-3.5-flash-lite",
    ],
    showAll: false,
    currentModel: "models/antigravity-preview-05-2026",
  });

  assert.deepEqual(result.models, ["gemini-3.5-flash-lite"]);
  assert.equal(result.hiddenCurrentModel, "antigravity-preview-05-2026");
});

test("falls back to all models when filter leaves zero matches", () => {
  const result = filterProviderModels({
    providerId: "gemini",
    rawModels: ["models/gemma-4-31b-it", "models/imagen-3.0"],
    showAll: false,
  });

  assert.equal(result.fellBackToAll, true);
  assert.equal(result.models.length, 2);
});
