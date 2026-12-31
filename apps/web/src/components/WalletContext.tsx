"use client";

import {
  isConnected as freighterIsConnected,
  requestAccess,
  signMessage,
  signTransaction,
} from "@stellar/freighter-api";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { io, type Socket } from "socket.io-client";
import { API_URL, STELLAR_NETWORK_PASSPHRASE, WS_URL, apiFetch } from "@/lib/api";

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
  lastSagaEvent: LiveSagaEvent | null;
  error: string | null;
  connect: () => Promise<void>;
  disconnect: () => void;
  signAuthMessage: (message: string) => Promise<string>;
  signAndSubmitXdr: (unsignedXdr: string, networkPassphrase?: string) => Promise<{ hash: string }>;
}

const WalletContext = createContext<WalletContextValue | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<string | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [isDemo, setIsDemo] = useState(false);
  const [apiOnline, setApiOnline] = useState(false);
  const [lastSagaEvent, setLastSagaEvent] = useState<LiveSagaEvent | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch(`${API_URL}/v1/health`)
      .then((res) => {
        if (active) setApiOnline(res.ok);
      })
      .catch(() => {
        if (active) setApiOnline(false);
      });

    const socket: Socket = io(WS_URL, {
      transports: ["websocket", "polling"],
      reconnectionAttempts: 3,
      timeout: 3000,
    });
    socket.on("connect", () => setApiOnline(true));
    socket.on("disconnect", () => setApiOnline(false));
    socket.on("saga_update", (ev: LiveSagaEvent) => {
      setLastSagaEvent(ev);
    });
    return () => {
      active = false;
      socket.disconnect();
    };
  }, []);

  const connect = useCallback(async () => {
    setConnecting(true);
    setError(null);
    try {
      const check = await freighterIsConnected();
      if (!check.isConnected) {
        setError("Freighter extension not detected — install Freighter on Testnet to sign live transactions.");
        setConnecting(false);
        return;
      }
      const access = await requestAccess();
      if (access.error || !access.address) {
        setError(access.error ?? "Freighter access denied");
        setConnecting(false);
        return;
      }
      const addr = access.address;
      setAddress(addr);
      setIsDemo(false);

      // Complete real SEP-53 / Ed25519 challenge-response login when API is online.
      if (apiOnline) {
        try {
          const ch = await apiFetch<{ message: string }>("/v1/auth/challenge", {
            method: "POST",
            body: JSON.stringify({ address: addr }),
          });
          const signed = await signMessage(ch.message, { address: addr });
          if (signed.signedMessage) {
            const verify = await apiFetch<{ accessToken: string }>("/v1/auth/verify", {
              method: "POST",
              body: JSON.stringify({ address: addr, signature: signed.signedMessage }),
            });
            setAccessToken(verify.accessToken);
          }
        } catch (authErr) {
          setError(`Wallet connected (read-only): ${(authErr as Error).message}`);
        }
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setConnecting(false);
    }
  }, [apiOnline]);

  const disconnect = useCallback(() => {
    setAddress(null);
    setAccessToken(null);
    setIsDemo(false);
    setError(null);
  }, []);

  const signAuthMessage = useCallback(
    async (message: string) => {
      if (!address) {
        throw new Error("Connect Freighter wallet first");
      }
      const res = await signMessage(message, { address });
      if (res.error || !res.signedMessage) {
        throw new Error(res.error ?? "Message signing rejected in Freighter");
      }
      if (typeof res.signedMessage === "string") {
        return res.signedMessage;
      }
      const bytes = new Uint8Array(res.signedMessage);
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return btoa(binary);
    },
    [address],
  );

  const signAndSubmitXdr = useCallback(
    async (unsignedXdr: string, networkPassphrase = STELLAR_NETWORK_PASSPHRASE) => {
      if (!address) {
        throw new Error("Connect Freighter wallet first");
      }
      const res = await signTransaction(unsignedXdr, {
        networkPassphrase,
        address,
      });
      if (res.error || !res.signedTxXdr) {
        throw new Error(res.error ?? "Transaction signing rejected in Freighter");
      }
      return apiFetch<{ hash: string }>("/v1/treasury/tx/submit", {
        method: "POST",
        body: JSON.stringify({ signedXdr: res.signedTxXdr }),
      });
    },
    [address],
  );

  return (
    <WalletContext.Provider
      value={{
        address,
        accessToken,
        connecting,
        isDemo,
        apiOnline,
        lastSagaEvent,
        error,
        connect,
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
