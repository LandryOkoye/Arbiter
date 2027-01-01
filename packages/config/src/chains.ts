import type { DestChainKey, MessagingRail } from "@arbiter/types";

export const CCTP_STELLAR = {
  domain: 27,
  mainnet: {
    tokenMessengerMinter: "CAE2G5Z77UP7GYPYGFOWFGW7C7J6I4YP2AFGSADRKQY62SYUFLPNFTXL",
    messageTransmitter: "CACMENFFJPJMSDAJQLX4R7K3SFZIW2LJSE3R2UMLGSWHFHS353FVXAZV",
    cctpForwarder: "CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T",
  },
  testnet: {
    tokenMessengerMinter: "CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP",
    messageTransmitter: "CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY",
    cctpForwarder: "CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ",
  },
} as const;

/**
 * Axelar GMP Testnet contracts (M1 primary messaging rail — free faucets).
 * Re-verify stellarTestnet chainName/addresses after quarterly Stellar testnet resets.
 */
export const AXELAR_TESTNET = {
  stellar: {
    chainName: "stellar-2026-q1-2",
    gateway: "CB2JYOOZPHO43R57TC5PXV22QICKIDC5NKRF62BZG2J6JYFUIQPIAYY3",
    gasService: "CCLZOCGHHC6F6JCZHEUP53LDQHRBPPCNRYXOVFZFS3O63OGRC47CKCGV",
    xlmToken: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
    rpcUrl: "https://soroban-testnet.stellar.org",
  },
  baseSepolia: {
    chainName: "base-sepolia",
    gateway: "0xe432150cce91c13a887f7D836923d5597adD8E31",
    gasService: "0xbE406F0189A0B4cf3A05C286473D23791Dd44Cc6",
  },
} as const;

export interface ChainConfig {
  key: DestChainKey;
  chainId: number | null;
  displayName: string;
  isTestnet: boolean;
  cctpDomain: number | null;
  defaultMessagingRail: MessagingRail;
  usdcDecimals: number;
  rwaDefaultDecimals: number;
  defaultRpcUrl: string;
  explorerBaseUrl: string;
  /** Canonical USDC ERC-20 address on EVM chains, when known. */
  usdcAddress?: string;
  /** Canonical Uniswap V3 QuoterV2 address on EVM chains, when deployed. */
  uniswapV3QuoterV2?: string;
}

export const CHAIN_REGISTRY: Record<DestChainKey, ChainConfig> = {
  "base-sepolia": {
    key: "base-sepolia",
    chainId: 84532,
    displayName: "Base Sepolia",
    isTestnet: true,
    cctpDomain: 6,
    defaultMessagingRail: "AXELAR_GMP",
    usdcDecimals: 6,
    rwaDefaultDecimals: 18,
    defaultRpcUrl: "https://sepolia.base.org",
    explorerBaseUrl: "https://sepolia.basescan.org",
    usdcAddress: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    uniswapV3QuoterV2: "0xC5290058841028F1614F3A6F0F5816cAd0df5E27",
  },
  base: {
    key: "base",
    chainId: 8453,
    displayName: "Base",
    isTestnet: false,
    cctpDomain: 6,
    defaultMessagingRail: "AXELAR_GMP",
    usdcDecimals: 6,
    rwaDefaultDecimals: 18,
    defaultRpcUrl: "https://mainnet.base.org",
    explorerBaseUrl: "https://basescan.org",
    usdcAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    uniswapV3QuoterV2: "0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a",
  },
  "arbitrum-sepolia": {
    key: "arbitrum-sepolia",
    chainId: 421614,
    displayName: "Arbitrum Sepolia",
    isTestnet: true,
    cctpDomain: 3,
    defaultMessagingRail: "AXELAR_GMP",
    usdcDecimals: 6,
    rwaDefaultDecimals: 18,
    defaultRpcUrl: "https://sepolia-rollup.arbitrum.io/rpc",
    explorerBaseUrl: "https://sepolia.arbiscan.io",
  },
  arbitrum: {
    key: "arbitrum",
    chainId: 42161,
    displayName: "Arbitrum",
    isTestnet: false,
    cctpDomain: 3,
    defaultMessagingRail: "LAYERZERO_V2",
    usdcDecimals: 6,
    rwaDefaultDecimals: 18,
    defaultRpcUrl: "https://arb1.arbitrum.io/rpc",
    explorerBaseUrl: "https://arbiscan.io",
  },
  "ethereum-sepolia": {
    key: "ethereum-sepolia",
    chainId: 11155111,
    displayName: "Ethereum Sepolia",
    isTestnet: true,
    cctpDomain: 0,
    defaultMessagingRail: "AXELAR_GMP",
    usdcDecimals: 6,
    rwaDefaultDecimals: 18,
    defaultRpcUrl: "https://rpc.sepolia.org",
    explorerBaseUrl: "https://sepolia.etherscan.io",
  },
  ethereum: {
    key: "ethereum",
    chainId: 1,
    displayName: "Ethereum",
    isTestnet: false,
    cctpDomain: 0,
    defaultMessagingRail: "VIA_LABS",
    usdcDecimals: 6,
    rwaDefaultDecimals: 18,
    defaultRpcUrl: "https://eth.llamarpc.com",
    explorerBaseUrl: "https://etherscan.io",
  },
  "solana-devnet": {
    key: "solana-devnet",
    chainId: null,
    displayName: "Solana Devnet",
    isTestnet: true,
    cctpDomain: 5,
    defaultMessagingRail: "LAYERZERO_V2",
    usdcDecimals: 6,
    rwaDefaultDecimals: 9,
    defaultRpcUrl: "https://api.devnet.solana.com",
    explorerBaseUrl: "https://solscan.io",
  },
  solana: {
    key: "solana",
    chainId: null,
    displayName: "Solana",
    isTestnet: false,
    cctpDomain: 5,
    defaultMessagingRail: "LAYERZERO_V2",
    usdcDecimals: 6,
    rwaDefaultDecimals: 9,
    defaultRpcUrl: "https://api.mainnet-beta.solana.com",
    explorerBaseUrl: "https://solscan.io",
  },
};
