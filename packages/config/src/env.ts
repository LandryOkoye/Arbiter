import { z } from "zod";

export const MIN_REFUND_GRACE_SEC = 15 * 60;
export const MAX_REFUND_GRACE_SEC = 7 * 24 * 60 * 60;
export const DEFAULT_REFUND_GRACE_SEC = 6 * 60 * 60;
export const MAX_TTL_SEC = 24 * 60 * 60;

const blankToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

export const refundGraceSecSchema = z.preprocess(
  blankToUndefined,
  z.coerce
    .number()
    .int()
    .min(MIN_REFUND_GRACE_SEC)
    .max(MAX_REFUND_GRACE_SEC)
    .default(DEFAULT_REFUND_GRACE_SEC),
);

export function resolveRefundGraceSec(raw: string | undefined): number {
  return refundGraceSecSchema.parse(raw);
}

export const commonEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  DATABASE_URL: z.string().url(),
  STELLAR_NETWORK: z.enum(["testnet", "mainnet", "local"]).default("testnet"),
  STELLAR_RPC_URL: z.string().url().default("https://soroban-testnet.stellar.org"),
  STELLAR_HORIZON_URL: z.string().url().default("https://horizon-testnet.stellar.org"),
  STELLAR_NETWORK_PASSPHRASE: z.string().default("Test SDF Network ; September 2015"),
  REFUND_GRACE_SEC: refundGraceSecSchema,
  CIRCLE_IRIS_API_URL: z.string().url().default("https://iris-api-sandbox.circle.com"),
  AXELAR_GMP_API_URL: z.string().url().default("https://testnet.api.axelarscan.io"),
  AXELAR_STELLAR_CHAIN_NAME: z.string().default("stellar-2026-q1-2"),
  AXELAR_EVM_CHAIN_NAME: z.string().default("base-sepolia"),
});

export const apiEnvSchema = commonEnvSchema.extend({
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGIN: z.string().default("http://localhost:3000"),
  JWT_SECRET: z.string().min(16),
});

export type CommonEnv = z.infer<typeof commonEnvSchema>;
export type ApiEnv = z.infer<typeof apiEnvSchema>;

export function loadCommonEnv(source: NodeJS.ProcessEnv = process.env): CommonEnv {
  return commonEnvSchema.parse(source);
}

export function loadApiEnv(source: NodeJS.ProcessEnv = process.env): ApiEnv {
  return apiEnvSchema.parse(source);
}
