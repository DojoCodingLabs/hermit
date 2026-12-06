// Made-up models, profiles and chats for the Boost tests.
import type { EngineRequest } from "@hermit/model";
import type { BoostCapabilities, BoostHello, BoostProfile } from "../src/index.ts";

export const MODEL_A = "1f".repeat(32);
export const MODEL_B = "2e".repeat(32);

export const ALL: BoostCapabilities = { thinking: true, jsonSchema: true, nativeTools: true, promptCache: true };

export const PROFILE: BoostProfile = { id: "boost-test-9b", modelSha256: MODEL_A, contextTokens: 32768, maxReplyTokens: 512 };

export function computerHello(over: Partial<BoostHello> = {}): BoostHello {
  return { protocol: { major: 1, minor: 0 }, modelSha256: MODEL_A, profileId: "boost-test-9b", contextTokens: 32768, capabilities: ALL, ...over };
}

export function request(over: Partial<EngineRequest> = {}): EngineRequest {
  return {
    messages: [
      { role: "system", content: "You are a helpful assistant." },
      { role: "user", content: "Plan a small picnic for Saturday at the lake for four friends." },
    ],
    thinking: { enabled: false },
    sampling: { temperature: 0.7, topP: 0.8, topK: 20 },
    maxTokens: 200,
    ...over,
  };
}

export const HEX32 = /^[0-9a-f]{32}$/;
