import type {
  BenchmarkRoute,
  CorporateAction,
  Intent,
  ParitySnapshot,
  PolicyCheckResult,
  PolicyPassport,
} from "@arbiter/types";

export class ArbiterApiClient {
  constructor(private readonly baseUrl: string) {}

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${this.baseUrl.replace(/\/$/, "")}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
    });
    if (!res.ok) {
      const text = await res.text().catch(() => res.statusText);
      throw new Error(`Arbiter API ${res.status}: ${text}`);
    }
    return (await res.json()) as T;
  }

  getIntents(owner?: string): Promise<Intent[]> {
    const qs = owner ? `?owner=${encodeURIComponent(owner)}` : "";
    return this.request<Intent[]>(`/v1/intents${qs}`);
  }

  getIntent(intentId: string): Promise<Intent> {
    return this.request<Intent>(`/v1/intents/${encodeURIComponent(intentId)}`);
  }

  getPolicy(owner: string): Promise<PolicyPassport | null> {
    return this.request<PolicyPassport | null>(`/v1/policy/${encodeURIComponent(owner)}`);
  }

  checkPolicy(payload: unknown): Promise<PolicyCheckResult> {
    return this.request<PolicyCheckResult>("/v1/policy/check", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  quoteBenchmark(payload: {
    owner: string;
    assetId: string;
    destChain: string;
    amountIn7d: string;
    maxSlippageBps: number;
  }): Promise<BenchmarkRoute> {
    return this.request<BenchmarkRoute>("/v1/quotes/benchmark", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  getLedger(): Promise<Intent[]> {
    return this.request<Intent[]>("/v1/ledger");
  }

  getCorporateActions(): Promise<CorporateAction[]> {
    return this.request<CorporateAction[]>("/v1/corporate-actions");
  }

  getParityHealth(): Promise<ParitySnapshot[]> {
    return this.request<ParitySnapshot[]>("/v1/health/parity");
  }
}
