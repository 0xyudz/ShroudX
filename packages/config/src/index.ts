import { z } from "zod";

/**
 * Typed environment configuration.
 *
 * Design rules (docs/16_TECH_STACK.md, brief §2.3):
 *  - Every environment-dependent value is declared here and validated.
 *  - No defaults that could silently select the wrong cluster or a fake credential.
 *  - Boot FAILS CLOSED on anything missing or invalid.
 *  - Secrets are validated for shape only; they are never logged.
 */

export const CLUSTERS = ["devnet", "mainnet-beta"] as const;
export type Cluster = (typeof CLUSTERS)[number];

/** Devnet constants are documented, not embedded in business logic. */
export const KNOWN_COLLATERAL_MINTS: Record<Cluster, string> = {
  devnet: "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ", // mock USDC, 6 dp
  "mainnet-beta": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC, 6 dp
};

/**
 * Solana public keys encode to 32 bytes, which is 43 or 44 base58 characters
 * depending on the leading byte (verified: 7xBof5AD... is 43, GV1FMGHR... is 44).
 * Both lengths are valid, so the check is a range, not an exact length.
 */
const base58Pubkey = () =>
  z
    .string()
    .trim()
    .regex(/^[1-9A-HJ-NP-Za-km-z]{43,44}$/, {
      message: "expected a base58-encoded Solana public key (43-44 characters)",
    });

const base64Bytes = (bytes: number) =>
  z
    .string()
    .trim()
    .refine(
      (value) => {
        try {
          return Buffer.from(value, "base64").length === bytes;
        } catch {
          return false;
        }
      },
      { message: `expected base64-encoded ${bytes} bytes` },
    );

const nonEmpty = z.string().trim().min(1, "must not be empty");

const positiveInt = z.coerce.number().int().positive();
const nonNegativeInt = z.coerce.number().int().nonnegative();
const bps = z.coerce.number().int().min(0).max(10_000);

export const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

    SHROUDX_CLUSTER: z.enum(CLUSTERS),

    // RPC
    SHROUDX_RPC_URL: z
      .string()
      .trim()
      .url()
      .refine((u) => u.startsWith("https://") || u.startsWith("http://localhost"), {
        message: "RPC URL must use https (or http://localhost for local validators)",
      }),
    SHROUDX_RPC_URL_SECONDARY: z
      .string()
      .trim()
      .url()
      .optional()
      .or(z.literal("").transform(() => undefined)),

    // PREDICT
    SHROUDX_PREDICT_PROGRAM_ID: base58Pubkey(),
    SHROUDX_PREDICT_COLLATERAL_MINT: base58Pubkey(),
    SHROUDX_PREDICT_PROGRAM_DATA_HASH: nonEmpty,
    SHROUDX_PREDICT_DAO_USDC_OWNER: base58Pubkey(),

    // Database
    SHROUDX_DATABASE_URL: nonEmpty,

    // Crypto
    SHROUDX_MASTER_KEY_BASE64: base64Bytes(32),
    SHROUDX_MASTER_KEY_VERSION: positiveInt,

    // Session
    SHROUDX_SESSION_SECRET_BASE64: base64Bytes(32),
    SHROUDX_SESSION_TTL_SECONDS: positiveInt,

    // Routing policy
    SHROUDX_ROUTING_MIN_IMPROVEMENT_BPS: bps,
    SHROUDX_ROUTING_MAX_MM_QUOTES: positiveInt,
    SHROUDX_ROUTING_MM_QUOTE_TTL_SECONDS: positiveInt,
    // v1 composes at most two legs: the AMM leg plus one MM leg (ADR-0008 §8).
    SHROUDX_ROUTING_MAX_LEGS: z.coerce.number().int().min(1).max(2).default(2),
    SHROUDX_ROUTING_ALLOW_SPLIT: z
      .enum(["true", "false"])
      .default("true")
      .transform((v) => v === "true"),
    // ADR-0008 §6: bounded re-route budget. A stale plan is re-routed, not failed.
    SHROUDX_ROUTING_MAX_REQUOTES: z.coerce.number().int().min(0).max(5).default(2),

    // NOTE: there is deliberately NO `SHROUDX_ROUTING_REQUIRE_AMM_LEG`.
    // ADR-0008 §7.1 deletes it rather than defaulting it off: it is a minimum-AMM
    // floor with extra steps, a configuration state the product must never enter.
    // Do not reintroduce it without a superseding ADR.

    // Operational
    SHROUDX_LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
    SHROUDX_RATE_LIMIT_WINDOW_SECONDS: positiveInt,
    SHROUDX_RATE_LIMIT_MAX_REQUESTS: nonNegativeInt,
  })
  .superRefine((env, ctx) => {
    // The collateral mint must be the canonical one for the selected cluster.
    // This prevents a devnet mint being used against mainnet (or vice versa),
    // which would silently trade the wrong asset.
    const expected = KNOWN_COLLATERAL_MINTS[env.SHROUDX_CLUSTER];
    if (env.SHROUDX_PREDICT_COLLATERAL_MINT !== expected) {
      ctx.addIssue({
        code: "custom",
        path: ["SHROUDX_PREDICT_COLLATERAL_MINT"],
        message:
          `collateral mint ${env.SHROUDX_PREDICT_COLLATERAL_MINT} does not match cluster ` +
          `"${env.SHROUDX_CLUSTER}" (expected ${expected}). Refusing to start: ` +
          `a cluster/mint mismatch would trade the wrong asset.`,
      });
    }

    // A mainnet configuration must never be satisfied by a local RPC.
    if (env.SHROUDX_CLUSTER === "mainnet-beta" && env.SHROUDX_RPC_URL.includes("localhost")) {
      ctx.addIssue({
        code: "custom",
        path: ["SHROUDX_RPC_URL"],
        message: "mainnet-beta cannot use a localhost RPC endpoint",
      });
    }

    if (env.SHROUDX_RPC_URL_SECONDARY === env.SHROUDX_RPC_URL) {
      ctx.addIssue({
        code: "custom",
        path: ["SHROUDX_RPC_URL_SECONDARY"],
        message: "secondary RPC must differ from the primary RPC to be a meaningful cross-check",
      });
    }

    if (env.SHROUDX_MASTER_KEY_BASE64 === env.SHROUDX_SESSION_SECRET_BASE64) {
      ctx.addIssue({
        code: "custom",
        path: ["SHROUDX_SESSION_SECRET_BASE64"],
        message:
          "session secret must be distinct from the master encryption key " +
          "(operational key separation)",
      });
    }
  });

export type RawEnv = z.infer<typeof envSchema>;

/** Fully validated, typed, immutable configuration. */
export interface AppConfig {
  readonly nodeEnv: "development" | "test" | "production";
  readonly cluster: Cluster;
  readonly rpc: {
    readonly url: string;
    readonly secondaryUrl: string | undefined;
  };
  readonly predict: {
    readonly programId: string;
    readonly collateralMint: string;
    readonly programDataHash: string;
    readonly daoUsdcOwner: string;
  };
  readonly database: { readonly url: string };
  readonly crypto: { readonly masterKeyBase64: string; readonly masterKeyVersion: number };
  readonly session: { readonly secretBase64: string; readonly ttlSeconds: number };
  readonly routing: {
    readonly minImprovementBps: number;
    readonly maxMmQuotes: number;
    readonly mmQuoteTtlSeconds: number;
    readonly maxLegs: number;
    readonly allowSplit: boolean;
    readonly maxRequotes: number;
  };
  readonly observability: {
    readonly logLevel: "debug" | "info" | "warn" | "error";
  };
  readonly rateLimit: { readonly windowSeconds: number; readonly maxRequests: number };
}

export class ConfigError extends Error {
  public readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(
      `Invalid configuration — refusing to start:\n` +
        issues.map((i) => `  • ${i}`).join("\n") +
        `\n\nSee .env.example for the required variables.`,
    );
    this.name = "ConfigError";
    this.issues = issues;
  }
}

/**
 * Validate a raw environment record and produce the typed config.
 * Throws ConfigError listing every problem at once (never just the first).
 */
export function loadConfig(env: Record<string, string | undefined>): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => {
      const path = issue.path.join(".");
      return path ? `${path}: ${issue.message}` : issue.message;
    });
    throw new ConfigError(issues);
  }

  const e = parsed.data;
  return Object.freeze({
    nodeEnv: e.NODE_ENV,
    cluster: e.SHROUDX_CLUSTER,
    rpc: Object.freeze({ url: e.SHROUDX_RPC_URL, secondaryUrl: e.SHROUDX_RPC_URL_SECONDARY }),
    predict: Object.freeze({
      programId: e.SHROUDX_PREDICT_PROGRAM_ID,
      collateralMint: e.SHROUDX_PREDICT_COLLATERAL_MINT,
      programDataHash: e.SHROUDX_PREDICT_PROGRAM_DATA_HASH,
      daoUsdcOwner: e.SHROUDX_PREDICT_DAO_USDC_OWNER,
    }),
    database: Object.freeze({ url: e.SHROUDX_DATABASE_URL }),
    crypto: Object.freeze({
      masterKeyBase64: e.SHROUDX_MASTER_KEY_BASE64,
      masterKeyVersion: e.SHROUDX_MASTER_KEY_VERSION,
    }),
    session: Object.freeze({
      secretBase64: e.SHROUDX_SESSION_SECRET_BASE64,
      ttlSeconds: e.SHROUDX_SESSION_TTL_SECONDS,
    }),
    routing: Object.freeze({
      minImprovementBps: e.SHROUDX_ROUTING_MIN_IMPROVEMENT_BPS,
      maxMmQuotes: e.SHROUDX_ROUTING_MAX_MM_QUOTES,
      mmQuoteTtlSeconds: e.SHROUDX_ROUTING_MM_QUOTE_TTL_SECONDS,
      maxLegs: e.SHROUDX_ROUTING_MAX_LEGS,
      allowSplit: e.SHROUDX_ROUTING_ALLOW_SPLIT,
      maxRequotes: e.SHROUDX_ROUTING_MAX_REQUOTES,
    }),
    observability: Object.freeze({ logLevel: e.SHROUDX_LOG_LEVEL }),
    rateLimit: Object.freeze({
      windowSeconds: e.SHROUDX_RATE_LIMIT_WINDOW_SECONDS,
      maxRequests: e.SHROUDX_RATE_LIMIT_MAX_REQUESTS,
    }),
  });
}

/**
 * Redacted view of the config for logging / health endpoints.
 * Secrets are replaced by a fixed marker; this is the ONLY shape that may be logged.
 */
export function redactConfig(config: AppConfig): Record<string, unknown> {
  return {
    nodeEnv: config.nodeEnv,
    cluster: config.cluster,
    rpc: { url: redactUrl(config.rpc.url), hasSecondary: Boolean(config.rpc.secondaryUrl) },
    predict: {
      programId: config.predict.programId,
      collateralMint: config.predict.collateralMint,
      programDataHash: config.predict.programDataHash,
    },
    database: { driver: config.database.url.startsWith("pglite://") ? "pglite" : "postgres" },
    crypto: { masterKeyVersion: config.crypto.masterKeyVersion, masterKey: "[redacted]" },
    session: { ttlSeconds: config.session.ttlSeconds, secret: "[redacted]" },
    routing: config.routing,
    observability: config.observability,
    rateLimit: config.rateLimit,
  };
}

/** Strip credentials and query strings from an RPC URL before logging it. */
function redactUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.username = "";
    parsed.password = "";
    for (const key of [...parsed.searchParams.keys()]) parsed.searchParams.delete(key);
    return parsed.toString();
  } catch {
    return "[unparseable-url]";
  }
}
