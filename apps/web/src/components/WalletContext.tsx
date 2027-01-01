"use client";

import {
  isConnected as freighterIsConnected,
  requestAccess,
  signMessage,
  signTransaction,
} from "@stellar/freighter-api";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { io, type Socket } from "socket.io-client";
import { API_URL, STELLAR_NETWORK_PASSPHRASE, WS_URL, apiFetch, authHeaders } from "@/lib/api";

export interface LiveSagaEvent {
  intentId: string;
  ownerAddress: string;
  state: string;
  step: string;
  message: string;
  timestampMs: number;
}

interface WalletContextValue {
  address: string | null;
  accessToken: string | null;
  connecting: boolean;
  isDemo: boolean;
  apiOnline: boolean;
  wsConnected: boolean;
  lastSagaEvent: LiveSagaEvent | null;
  error: string | null;
  connect: () => Promise<void>;
  authenticate: () => Promise<string | null>;
  disconnect: () => void;
  signAuthMessage: (message: string) => Promise<string>;
  signAndSubmitXdr: (
    unsignedXdr: string,
    networkPassphrase?: string,
    opts?: { waitForConfirmation?: boolean },
  ) => Promise<{ hash: string }>;
}

const WalletContext = createContext<WalletContextValue | null>(null);

function normalizeFreighterSignature(value: string | Uint8Array | ArrayBuffer | number[]): string {
  if (typeof value === "string") {
    return value;
  }
  const bytes = value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function checkApiHealth(): Promise<boolean> {
  try {
    const res = await fetch(`${API_URL}/v1/health`);
    return res.ok;
  } catch {
    return false;
  }
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<string | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [apiOnline, setApiOnline] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [lastSagaEvent, setLastSagaEvent] = useState<LiveSagaEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const apiOnlineRef = useRef(false);

  const updateApiOnline = useCallback((online: boolean) => {
    apiOnlineRef.current = online;
    setApiOnline(online);
  }, []);

  useEffect(() => {
    let active = true;
    void checkApiHealth().then((online) => {
      if (active) updateApiOnline(online);
    });

    const socket: Socket = io(WS_URL, {
      transports: ["websocket", "polling"],
      reconnectionAttempts: 3,
      timeout: 3000,
    });
    socket.on("connect", () => {
      if (!active) return;
      setWsConnected(true);
      updateApiOnline(true);
    });
    socket.on("disconnect", () => {
      if (!active) return;
      setWsConnected(false);
      void checkApiHealth().then((online) => {
        if (active) updateApiOnline(online);
      });
    });
    socket.on("saga_update", (ev: LiveSagaEvent) => {
      if (active) setLastSagaEvent(ev);
    });
    return () => {
      active = false;
      socket.disconnect();
    };
  }, [updateApiOnline]);

  const authenticateAddress = useCallback(async (addr: string): Promise<string | null> => {
    const ch = await apiFetch<{ message: string }>("/v1/auth/challenge", {
      method: "POST",
      body: JSON.stringify({ address: addr }),
    });
    const signed = await signMessage(ch.message, { address: addr });
    if (signed.error || !signed.signedMessage) {
      throw new Error(signed.error ?? "Sign-in was canceled in Freighter.");
    }
    const signature = normalizeFreighterSignature(signed.signedMessage);
    const verify = await apiFetch<{ accessToken: string }>("/v1/auth/verify", {
      method: "POST",
      body: JSON.stringify({ address: addr, signature }),
    });
    setAccessToken(verify.accessToken);
    return verify.accessToken;
  }, []);

  const authenticate = useCallback(async (): Promise<string | null> => {
    if (!address) {
      setError("Connect Freighter wallet first.");
      return null;
    }
    setConnecting(true);
    setError(null);
    try {
      const online = apiOnlineRef.current || (await checkApiHealth());
      updateApiOnline(online);
      if (!online) {
        throw new Error("Service is currently unavailable. Please try again shortly.");
      }
      return await authenticateAddress(address);
    } catch (authErr) {
      setError(`Couldn't sign in: ${(authErr as Error).message}`);
      return null;
    } finally {
      setConnecting(false);
    }
  }, [address, authenticateAddress, updateApiOnline]);

  const connect = useCallback(async () => {
    setConnecting(true);
    setError(null);
    try {
      const check = await freighterIsConnected();
      if (!check.isConnected) {
        setError("Freighter wallet wasn't found. Install the extension and switch it to Testnet to continue.");
        return;
      }
      const access = await requestAccess();
      if (access.error || !access.address) {
        setError(access.error ?? "Wallet connection was canceled in Freighter.");
        return;
      }
      const addr = access.address;
      setAddress(addr);

      const online = apiOnlineRef.current || (await checkApiHealth());
      updateApiOnline(online);
      if (online) {
        try {
          await authenticateAddress(addr);
        } catch (authErr) {
          setAccessToken(null);
          setError(`Connected in read-only mode. ${(authErr as Error).message}`);
        }
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setConnecting(false);
    }
  }, [authenticateAddress, updateApiOnline]);

  const disconnect = useCallback(() => {
    setAddress(null);
    setAccessToken(null);
    setError(null);
  }, []);

  const signAuthMessage = useCallback(
    async (message: string) => {
      if (!address) {
        throw new Error("Connect Freighter first.");
      }
      const res = await signMessage(message, { address });
      if (res.error || !res.signedMessage) {
        throw new Error(res.error ?? "Approval was canceled in Freighter.");
      }
      return normalizeFreighterSignature(res.signedMessage);
    },
    [address],
  );

  const signAndSubmitXdr = useCallback(
    async (
      unsignedXdr: string,
      networkPassphrase = STELLAR_NETWORK_PASSPHRASE,
      opts?: { waitForConfirmation?: boolean },
    ) => {
      if (!address) {
        throw new Error("Connect Freighter first.");
      }
      if (!accessToken) {
        throw new Error("Please sign in with Freighter first.");
      }
      const res = await signTransaction(unsignedXdr, {
        networkPassphrase,
        address,
      });
      if (res.error || !res.signedTxXdr) {
        throw new Error(res.error ?? "Transaction was canceled in Freighter.");
      }
      return apiFetch<{ hash: string }>("/v1/treasury/tx/submit", {
        method: "POST",
        headers: authHeaders(accessToken),
        body: JSON.stringify({
          ownerAddress: address,
          signedXdr: res.signedTxXdr,
          ...(opts?.waitForConfirmation ? { waitForConfirmation: true } : {}),
        }),
      });
    },
    [address, accessToken],
  );

  return (
    <WalletContext.Provider
      value={{
        address,
        accessToken,
        connecting,
        isDemo: false,
        apiOnline,
        wsConnected,
        lastSagaEvent,
        error,
        connect,
        authenticate,
        disconnect,
        signAuthMessage,
        signAndSubmitXdr,
      }}
    >
      {children}
    </WalletContext.Provider>
  );
}

export function useWallet(): WalletContextValue {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error("useWallet must be used inside WalletProvider");
  return ctx;
}
