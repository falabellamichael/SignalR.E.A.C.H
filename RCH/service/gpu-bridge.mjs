// Operator-owned SSH forwards. Customers cannot supply a destination URL or
// substitute another model behind these exact selectors.
const ROUTES = Object.freeze({
  'vllm-sr/d3-nano': 8100,
  'Qwen3.8-27B': 18091,
  'Qwen3.8-27B-iMatrix-NVFP4': 18094,
  'Qwen3.8-27B-Uncensored-HauhauCS-Q5-NVFP4': 18094,
  'Qwen3.8-27B-NVFP4': 18094,
  'Qwen3.8-27B-NVFP4-CustomDraft': 18094,
  'Qwen/Qwen3.6-35B-A3B-FP8': 18000,
  'google/gemma-4-12B-it-qat-q4_0-unquantized': 18001,
  'ornith-ai/Ornith-1.5-9B': 18002,
  'ibm-granite/granite-4.2-3b-fp8': 18003,
  'openbmb/MiniCPM5-2B': 18004,
  'LiquidAI/LFM3-Omni-2B': 8100,
  'LiquidAI/LFM3-VL-2B': 8100,
  'LiquidAI/d1-3B': 18030,
  'bge-m3': 8200,
  'bge-reranker-v2-m3': 8201,
  // Hermes runs ComfyUI headless on loopback behind the operator SSH forward.
  'comfy/minimax-h3-r2v': 8188,
  'comfy/flux-schnell': 8188,
  // Hermes runs Loom on loopback behind the operator SSH forward, one
  // Inkling-2-Mini deployment per R9700.
  'inkling-gpu0': 18080,
  'inkling-gpu1': 18080,
  // Hermes runs the Nemotron Strata server on loopback behind the operator SSH
  // forward, pinned to the first R9700.
  'nemotron-3.5-bolt-74b-a9b-24gb': 18191,
});

const HOSTED_MODELS = Object.freeze({
  'd3-nano': 'vllm-sr/d3-nano',
  'qwen3.8-27b-nvfp4': 'Qwen3.8-27B-iMatrix-NVFP4',
  'qwen3.8-27b-uncensored-nvfp4': 'Qwen3.8-27B-Uncensored-HauhauCS-Q5-NVFP4',
  'qwen3.8-27b': 'Qwen3.8-27B-NVFP4-CustomDraft',
  'qwen3.6-35b-a3b-fp8': 'Qwen/Qwen3.6-35B-A3B-FP8',
  'gemma-4-12b-qat': 'google/gemma-4-12B-it-qat-q4_0-unquantized',
  'ornith-1.5-9b': 'ornith-ai/Ornith-1.5-9B',
  'minicpm5-2b': 'openbmb/MiniCPM5-2B',
  'lfm3-omni-2b': 'LiquidAI/LFM3-Omni-2B',
  'lfm3-vl-2b': 'LiquidAI/LFM3-VL-2B',
  'd1-3b': 'LiquidAI/d1-3B',
  'bge-m3': 'bge-m3',
  'bge-reranker-v2-m3': 'bge-reranker-v2-m3',
  // Hosted Cohere reranker selector; any published id may bridge to it.
  'cohere-rerank-v5-pro': 'cohere-rerank-v5-pro',
  'minimax-h3-video': 'comfy/minimax-h3-r2v',
  'flux-schnell-image': 'comfy/flux-schnell',
  'inkling-2-mini': 'inkling-gpu0',
  'inkling-2-mini-gpu1': 'inkling-gpu1',
  'edge0-120b': 'nemotron-3.5-bolt-74b-a9b-24gb',
});

export const strataQwen = model => ['Qwen3.8-27B', 'Qwen3.8-27B-iMatrix-NVFP4', 'Qwen3.8-27B-Uncensored-HauhauCS-Q5-NVFP4', 'Qwen3.8-27B-NVFP4', 'Qwen3.8-27B-NVFP4-CustomDraft'].includes(model);
export const bridgeInkling = model => model === 'inkling-gpu0' || model === 'inkling-gpu1';
export const bridgeEdge0 = model => model === 'nemotron-3.5-bolt-74b-a9b-24gb';
// PetPigFarm's :8100 router serves both LFM3 IDs; verified SSE + usage chunks.
export const bridgeLfm = model => model === 'LiquidAI/LFM3-Omni-2B' || model === 'LiquidAI/LFM3-VL-2B';

// Serving-side prompt capacity in tokens; the gateway uses it to budget
// context compression before dispatch. Undefined means unknown/unbounded.
export const bridgeContextWindow = model =>
  model === 'Qwen3.8-27B-iMatrix-NVFP4' || model === 'Qwen3.8-27B-Uncensored-HauhauCS-Q5-NVFP4' || model === 'Qwen3.8-27B-NVFP4' || model === 'Qwen3.8-27B-NVFP4-CustomDraft' ? 163840
  : model === 'Qwen3.8-27B' ? 100000
  : model === 'LiquidAI/LFM3-VL-2B' || model === 'LiquidAI/LFM3-Omni-2B' ? 128000
  : bridgeInkling(model) ? 131072
  : bridgeEdge0(model) ? 262144
  : undefined;

// Subscription and API access use the deployed GPU catalog. Retain old private
// provider configuration for local Login Providers without publishing it here.
export function hostedGpuModel(model) {
  if (!model || typeof model.id !== 'string' || /^(?:codegpt(?:-|$)|(?:chatgpt|copilot|gemini)-chat$)/i.test(model.id)) return false;
  const target = model.access === 'requests' ? model.bridge?.model : model.upstreamModel ?? model.id;
  return Object.values(HOSTED_MODELS).includes(target)
    ? model.access !== 'requests' || !!gpuBridge(model.bridge)
    : model.access !== 'requests' && Object.hasOwn(HOSTED_MODELS, target);
}

export function gpuBridge(bridge) {
  if (!bridge || bridge.kind !== 'gpu' || Object.keys(bridge).some(key => !['kind', 'model'].includes(key))) return null;
  // Hosted Cohere reranker — external HTTPS endpoint, bearer-authed; not a
  // loopback port forward. Selected by bridge.model so the catalog can swap
  // rerankers without changing the published model id.
  if (bridge.model === 'cohere-rerank-v5-pro')
    return { url: 'https://api.cohere.com/v2/rerank', generation: {}, operation: 'rerank',
      auth: 'bearer', upstreamModel: 'rerank-v5.0-pro' };
  if (!Object.hasOwn(ROUTES, bridge.model)) return null;
  if (bridge.model === 'vllm-sr/d3-nano') return { url: `http://127.0.0.1:${ROUTES[bridge.model]}/decide`, generation: {}, decision: true };
  if (bridge.model === 'LiquidAI/d1-3B') return { url: 'http://127.0.0.1:18030/v1/decisions', generation: {}, decision: true };
  if (bridge.model === 'bge-m3' || bridge.model === 'bge-reranker-v2-m3') {
    const operation = bridge.model === 'bge-m3' ? 'embeddings' : 'rerank';
    return { url: `http://127.0.0.1:${ROUTES[bridge.model]}/v1/${operation}`, generation: {}, operation };
  }
  if (bridge.model === 'comfy/minimax-h3-r2v' || bridge.model === 'comfy/flux-schnell') {
    const operation = bridge.model === 'comfy/minimax-h3-r2v' ? 'video' : 'image';
    return { url: `http://127.0.0.1:${ROUTES[bridge.model]}`, generation: {}, operation, media: true };
  }
  // Loom rejects unsupported request fields; keep the payload plain.
  if (bridge.model === 'inkling-gpu0' || bridge.model === 'inkling-gpu1')
    return { url: `http://127.0.0.1:${ROUTES[bridge.model]}/v1/chat/completions`, generation: {} };
  // The Nemotron Strata server accepts plain OpenAI fields; no template kwargs.
  if (bridge.model === 'nemotron-3.5-bolt-74b-a9b-24gb')
    return { url: `http://127.0.0.1:${ROUTES[bridge.model]}/v1/chat/completions`, generation: {} };
  const generation = strataQwen(bridge.model)
    ? { chat_template_kwargs: { enable_thinking: true } }
    : bridge.model === 'Qwen/Qwen3.6-35B-A3B-FP8'
    ? { chat_template_kwargs: { enable_thinking: false } }
    : bridge.model === 'ornith-ai/Ornith-1.5-9B'
    ? { chat_template_kwargs: { enable_thinking: true }, temperature: 0.6, top_p: 0.95, top_k: 20 }
    : bridge.model === 'openbmb/MiniCPM5-2B'
    ? { chat_template_kwargs: { enable_thinking: true }, temperature: 1.0, top_p: 0.95, min_p: 0.0 }
    // PetPigFarm's SSH router on 8100 selects VL or Omni by exact model ID.
    // Preserve each model's existing thinking default.
    : bridge.model === 'LiquidAI/LFM3-Omni-2B' || bridge.model === 'LiquidAI/LFM3-VL-2B'
    ? { chat_template_kwargs: { enable_thinking: bridge.model === 'LiquidAI/LFM3-VL-2B' }, temperature: 0.1, top_k: 50, repetition_penalty: 1.1 }
    // Preserve Gemma's enabled native reasoning for ordinary and Agent requests.
    : { chat_template_kwargs: { enable_thinking: bridge.model === 'google/gemma-4-12B-it-qat-q4_0-unquantized' }, temperature: 1.0, top_p: 0.95, top_k: 64 };
  return { url: `http://127.0.0.1:${ROUTES[bridge.model]}/v1/chat/completions`, generation };
}

export const requestCapabilities = model => gpuBridge(model?.bridge)?.decision
  ? { chat: false, decisions: true, endpoint: '/v1/decisions', precision: model.bridge.model === 'vllm-sr/d3-nano' ? 'BF16' : 'FP8' }
  : gpuBridge(model?.bridge)?.operation === 'embeddings'
  ? { chat: false, embedding: true, endpoint: '/v1/embeddings', dimensions: 1024, context_window: 8192, max_batch_size: 32 }
  : gpuBridge(model?.bridge)?.operation === 'rerank'
  ? { chat: false, rerank: true, endpoint: '/v1/rerank',
    context_window: gpuBridge(model?.bridge)?.auth === 'bearer' ? 32768 : 8192, max_documents: 32 }
  : gpuBridge(model?.bridge)?.operation === 'video'
  ? { chat: false, video: true, endpoint: '/v1/video/generations', max_duration_seconds: 15,
    max_resolution: 2048, reference_images: 1 }
  : gpuBridge(model?.bridge)?.operation === 'image'
  ? { chat: false, image: true, endpoint: '/v1/images/generations',
    max_resolution: 2048 }
  : gpuBridge(model?.bridge)
  ? { outputTokenLimit: true, automaticOutput: model.maxOutputTokens === undefined,
    ...(bridgeLfm(model.bridge.model) ? { vision: true } : {}),
    jsonSchema: model.bridge.model === 'openbmb/MiniCPM5-2B',
    ...(bridgeContextWindow(model.bridge.model) === undefined ? {}
      : { context_window: bridgeContextWindow(model.bridge.model),
          // The gateway compresses long histories before dispatch; the NVFP4
          // Qwen route additionally compresses provider-side.
          context_compression: true }) } : { outputTokenLimit: false };
