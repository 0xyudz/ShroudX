import { describe, expect, it } from "vitest";

import {
  ConfigError,
  KNOWN_COLLATERAL_MINTS,
  loadConfig,
  redactConfig,
  type AppConfig,
} from "./index.js";

const DEVNET_MINT = KNOWN_COLLATERAL_MINTS.devnet;
const MAINNET_MINT = KNOWN_COLLATERAL_MINTS["mainnet-beta"];

/** A complete, valid devnet environment. Tests override individual keys. */
function validEnv(overrides: Record<string, string | undefined> = {}): Record<string, string> {
  const base: Record<string, string> = {
    NODE_ENV: "test",
    SHROUDX_CLUSTER: "devnet",
    SHROUDX_RPC_URL: "https://devnet.helius-rpc.com/?api-key=test",
    SHROUDX_PREDICT_PROGRAM_ID: "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y",
    SHROUDX_PREDICT_COLLATERAL_MINT: DEVNET_MINT,
    SHROUDX_PREDICT_PROGRAM_DATA_HASH:
      "sha256:0000000000000000000000000000000000000000000000000000000000000000",
    SHROUDX_PREDICT_DAO_USDC_OWNER: "4qXyczAr5DuBVaHUwmZT5Xt6hgQ6RwqBYcFGtrv8QEph",
    SHROUDX_DATABASE_URL: "pglite://./.data/test",
    SHROUDX_MASTER_KEY_BASE64: Buffer.alloc(32, 1).toString("base64"),
    SHROUDX_MASTER_KEY_VERSION: "1",
    SHROUDX_SESSION_SECRET_BASE64: Buffer.alloc(32, 2).toString("base64"),
    SHROUDX_SESSION_TTL_SECONDS: "1800",
    SHROUDX_ROUTING_MIN_IMPROVEMENT_BPS: "0",
    SHROUDX_ROUTING_MAX_MM_QUOTES: "8",
    SHROUDX_ROUTING_MM_QUOTE_TTL_SECONDS: "45",
    SHROUDX_LOG_LEVEL: "info",
    SHROUDX_RATE_LIMIT_WINDOW_SECONDS: "60",
    SHROUDX_RATE_LIMIT_MAX_REQUESTS: "120",
  };
  return { ...base, ...overrides } as Record<string, string>;
}

describe("loadConfig", () => {
  it("produces a frozen, typed config from a valid environment", () => {
    const config = loadConfig(validEnv());

    expect(config.cluster).toBe("devnet");
    expect(config.predict.programId).toBe("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
    expect(config.predict.collateralMint).toBe(DEVNET_MINT);
    expect(config.crypto.masterKeyVersion).toBe(1);
    expect(config.routing.maxRequotes).toBe(2);
    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config.predict)).toBe(true);
  });

  it("coerces numeric strings to numbers", () => {
    const config = loadConfig(validEnv({ SHROUDX_ROUTING_MAX_MM_QUOTES: "16" }));
    expect(config.routing.maxMmQuotes).toBe(16);
    expect(typeof config.routing.maxMmQuotes).toBe("number");
  });

  it("bounds the re-route budget (ADR-0008 §6)", () => {
    expect(loadConfig(validEnv({ SHROUDX_ROUTING_MAX_REQUOTES: "0" })).routing.maxRequotes).toBe(0);
    expect(() => loadConfig(validEnv({ SHROUDX_ROUTING_MAX_REQUOTES: "6" }))).toThrow(ConfigError);
    expect(() => loadConfig(validEnv({ SHROUDX_ROUTING_MAX_REQUOTES: "-1" }))).toThrow(ConfigError);
  });

  it("defaults split routing on and legs to 2 when unspecified", () => {
    const env = validEnv();
    delete env["SHROUDX_ROUTING_MAX_LEGS"];
    delete env["SHROUDX_ROUTING_ALLOW_SPLIT"];
    const config = loadConfig(env);
    expect(config.routing.maxLegs).toBe(2);
    expect(config.routing.allowSplit).toBe(true);
  });

  it("parses the allow-split flag and rejects a non-boolean", () => {
    expect(loadConfig(validEnv({ SHROUDX_ROUTING_ALLOW_SPLIT: "false" })).routing.allowSplit).toBe(
      false,
    );
    expect(() => loadConfig(validEnv({ SHROUDX_ROUTING_ALLOW_SPLIT: "yes" }))).toThrow(ConfigError);
  });

  it("rejects a max-legs value beyond the v1 capability (ADR-0008 §8)", () => {
    expect(() => loadConfig(validEnv({ SHROUDX_ROUTING_MAX_LEGS: "3" }))).toThrow(ConfigError);
    expect(() => loadConfig(validEnv({ SHROUDX_ROUTING_MAX_LEGS: "0" }))).toThrow(ConfigError);
  });

  it("exposes no minimum-AMM-share knob and no require-AMM-leg knob (ADR-0008 §7)", () => {
    // Regression guard: reintroducing a share floor OR a require-amm-leg switch
    // must fail this test, not slip into a release. Routing policy is an
    // optimizer, not a quota.
    const config = loadConfig(validEnv());
    const serialized = JSON.stringify(redactConfig(config)).toLowerCase();
    expect(serialized).not.toContain("minshare");
    expect(serialized).not.toContain("ammminshare");
    expect(serialized).not.toContain("requireammleg");
    expect(Object.keys(config.routing)).toEqual([
      "minImprovementBps",
      "maxMmQuotes",
      "mmQuoteTtlSeconds",
      "maxLegs",
      "allowSplit",
      "maxRequotes",
    ]);
  });

  it("does not accept SHROUDX_ROUTING_REQUIRE_AMM_LEG at all", () => {
    // ADR-0008 §7.1 deletes the variable rather than defaulting it off. A stale
    // deployment that still sets it must not be silently honoured; the parsed
    // config must contain no trace of it.
    const config = loadConfig(validEnv({ SHROUDX_ROUTING_REQUIRE_AMM_LEG: "true" }));
    expect(JSON.stringify(redactConfig(config))).not.toContain("equireAmmLeg");
    expect(Object.keys(config.routing)).not.toContain("requireAmmLeg");
  });
});

describe("loadConfig — fails closed", () => {
  it("throws when a required value is missing", () => {
    const env = validEnv();
    delete env["SHROUDX_RPC_URL"];
    expect(() => loadConfig(env)).toThrow(ConfigError);
  });

  it("reports every problem at once, not just the first", () => {
    const env = validEnv();
    delete env["SHROUDX_RPC_URL"];
    delete env["SHROUDX_MASTER_KEY_BASE64"];
    delete env["SHROUDX_SESSION_SECRET_BASE64"];

    try {
      loadConfig(env);
      expect.unreachable("should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      const { issues } = error as ConfigError;
      const joined = issues.join("\n");
      expect(joined).toContain("SHROUDX_RPC_URL");
      expect(joined).toContain("SHROUDX_MASTER_KEY_BASE64");
      expect(joined).toContain("SHROUDX_SESSION_SECRET_BASE64");
    }
  });

  it("rejects a master key that is not exactly 32 bytes", () => {
    const env = validEnv({ SHROUDX_MASTER_KEY_BASE64: Buffer.alloc(16, 1).toString("base64") });
    expect(() => loadConfig(env)).toThrow(/32 bytes/);
  });

  it("rejects a non-base58 program id", () => {
    const env = validEnv({ SHROUDX_PREDICT_PROGRAM_ID: "not-a-pubkey!" });
    expect(() => loadConfig(env)).toThrow(ConfigError);
  });

  it("rejects a plaintext http RPC that is not localhost", () => {
    const env = validEnv({ SHROUDX_RPC_URL: "http://api.devnet.solana.com" });
    expect(() => loadConfig(env)).toThrow(/https/);
  });

  it("rejects a BPS value outside 0..10000", () => {
    const env = validEnv({ SHROUDX_ROUTING_MIN_IMPROVEMENT_BPS: "10001" });
    expect(() => loadConfig(env)).toThrow(ConfigError);
  });
});

describe("loadConfig — cluster/mint consistency (no silent cross-cluster trade)", () => {
  it("rejects the devnet mint on mainnet-beta", () => {
    const env = validEnv({ SHROUDX_CLUSTER: "mainnet-beta" });
    expect(() => loadConfig(env)).toThrow(/does not match cluster/);
  });

  it("rejects the mainnet mint on devnet", () => {
    const env = validEnv({ SHROUDX_PREDICT_COLLATERAL_MINT: MAINNET_MINT });
    expect(() => loadConfig(env)).toThrow(/does not match cluster/);
  });

  it("accepts the mainnet mint on mainnet-beta", () => {
    const env = validEnv({
      SHROUDX_CLUSTER: "mainnet-beta",
      SHROUDX_PREDICT_COLLATERAL_MINT: MAINNET_MINT,
      SHROUDX_RPC_URL: "https://mainnet.helius-rpc.com/?api-key=test",
    });
    const config = loadConfig(env);
    expect(config.cluster).toBe("mainnet-beta");
    expect(config.predict.collateralMint).toBe(MAINNET_MINT);
  });

  it("rejects a localhost RPC for mainnet-beta", () => {
    const env = validEnv({
      SHROUDX_CLUSTER: "mainnet-beta",
      SHROUDX_PREDICT_COLLATERAL_MINT: MAINNET_MINT,
      SHROUDX_RPC_URL: "http://localhost:8899",
    });
    expect(() => loadConfig(env)).toThrow(/localhost/);
  });
});

describe("loadConfig — operational key separation", () => {
  it("rejects reusing the master key as the session secret", () => {
    const key = Buffer.alloc(32, 7).toString("base64");
    const env = validEnv({
      SHROUDX_MASTER_KEY_BASE64: key,
      SHROUDX_SESSION_SECRET_BASE64: key,
    });
    expect(() => loadConfig(env)).toThrow(/distinct from the master encryption key/);
  });

  it("rejects a secondary RPC identical to the primary", () => {
    const env = validEnv();
    env["SHROUDX_RPC_URL_SECONDARY"] = env["SHROUDX_RPC_URL"] as string;
    expect(() => loadConfig(env)).toThrow(/must differ/);
  });
});

describe("redactConfig", () => {
  it("never exposes secrets", () => {
    const config: AppConfig = loadConfig(validEnv());
    const serialized = JSON.stringify(redactConfig(config));

    expect(serialized).not.toContain(config.crypto.masterKeyBase64);
    expect(serialized).not.toContain(config.session.secretBase64);
    expect(serialized).toContain("[redacted]");
  });

  it("strips RPC credentials and query parameters before logging", () => {
    const config = loadConfig(validEnv());
    const redacted = redactConfig(config) as { rpc: { url: string } };

    expect(redacted.rpc.url).not.toContain("api-key");
    expect(redacted.rpc.url).not.toContain("test");
    expect(redacted.rpc.url).toContain("devnet.helius-rpc.com");
  });
});
