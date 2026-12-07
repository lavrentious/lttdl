import { describe, expect, test } from "bun:test";
import { envSchema, validateEnvOrThrow } from "./env-validation";

function parseTiktokDefaultProviders(value?: string) {
  return envSchema.parse({
    NODE_ENV: "test",
    BOT_TOKEN: "test",
    TIKTOK_DEFAULT_PROVIDERS: value,
  }).TIKTOK_DEFAULT_PROVIDERS;
}

function rejectionMessage(value: string): string | undefined {
  const result = envSchema.safeParse({
    NODE_ENV: "test",
    BOT_TOKEN: "test",
    TIKTOK_DEFAULT_PROVIDERS: value,
  });
  return result.success
    ? undefined
    : result.error.issues.map((issue) => issue.message).join("\n");
}

describe("TIKTOK_DEFAULT_PROVIDERS", () => {
  test("falls back to v2 when unset", () => {
    expect(parseTiktokDefaultProviders()).toEqual(["v2"]);
  });

  test("accepts a comma separated list", () => {
    expect(parseTiktokDefaultProviders("v1,v2")).toEqual(["v1", "v2"]);
  });

  test("drops duplicates and keeps the canonical provider order", () => {
    expect(parseTiktokDefaultProviders(" v3, v2 ,v3")).toEqual(["v2", "v3"]);
  });

  test("rejects unknown providers", () => {
    expect(rejectionMessage("v1,v4")).toBe(
      'expected a comma separated list of tiktok providers (v1, v2, v3), got "v1, v4"',
    );
  });

  test("rejects an empty list", () => {
    expect(rejectionMessage(" ")).toBe(
      'expected a comma separated list of tiktok providers (v1, v2, v3), got ""',
    );
  });

  test("fails env validation with a readable startup error", () => {
    const overrides = {
      NODE_ENV: "test",
      BOT_TOKEN: "test",
      TIKTOK_DEFAULT_PROVIDERS: "v1,v4",
    };
    const previous = Object.fromEntries(
      Object.keys(overrides).map((key) => [key, process.env[key]]),
    );
    Object.assign(process.env, overrides);
    try {
      expect(() => validateEnvOrThrow()).toThrow(
        'expected a comma separated list of tiktok providers (v1, v2, v3), got "v1, v4"',
      );
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = value;
        }
      }
    }
  });
});
