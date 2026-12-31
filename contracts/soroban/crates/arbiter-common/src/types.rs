use soroban_sdk::{contracttype, Address, Bytes, BytesN, String};

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum SagaState {
    IntentCreated = 0,
    AuctionOpen = 1,
    LegDispatched = 2,
    Settled = 3,
    TimedOut = 4,
    Refunded = 5,
}

impl SagaState {
    pub fn can_transition_to(self, next: SagaState) -> bool {
        matches!(
            (self, next),
            (SagaState::IntentCreated, SagaState::AuctionOpen)
                | (SagaState::IntentCreated, SagaState::TimedOut)
                | (SagaState::IntentCreated, SagaState::Refunded)
                | (SagaState::AuctionOpen, SagaState::LegDispatched)
                | (SagaState::AuctionOpen, SagaState::TimedOut)
                | (SagaState::AuctionOpen, SagaState::Refunded)
                | (SagaState::LegDispatched, SagaState::Settled)
                | (SagaState::LegDispatched, SagaState::TimedOut)
                | (SagaState::TimedOut, SagaState::Refunded)
        )
    }
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum ExecutionGear {
    SolverAuction = 0,
    DirectRoute = 1,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum AssetProvenance {
    Canonical = 0,
    Wrapped = 1,
    Unverified = 2,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum ComplianceMode {
    Permissionless = 0,
    Permissioned = 1,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum CorporateActionKind {
    Split = 0,
    Dividend = 1,
    Rebase = 2,
}

/// Unsigned NAV snapshot fields shared by the signed oracle payload.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct NavSnapshot {
    pub asset_id: String,
    pub reference_price_7d: i128,
    pub spot_price_7d: i128,
    pub peg_drift_bps: u32,
    pub observed_at_sec: u64,
}

/// Oracle-signed NAV snapshot consumed by Policy & Risk Passport and intent escrow.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SignedNavSnapshot {
    pub asset_id: String,
    pub reference_price_7d: i128,
    pub spot_price_7d: i128,
    pub peg_drift_bps: u32,
    pub observed_at_sec: u64,
    pub signature: BytesN<64>,
}

/// Hash of intent terms used to bind HITL approval to a specific actionable intent.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct HitlRecord {
    pub terms_hash: BytesN<32>,
}

/// Summary validated by `policy-passport` (usable by Arbiter AND external AI agents/bots).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IntentSummary {
    pub asset_id: String,
    pub dest_chain: String,
    pub dest_recipient: BytesN<32>,
    pub venue: String,
    pub issuer: String,
    pub amount_in_7d: i128,
    pub min_out_raw: i128,
    pub max_slippage_bps: u32,
    pub terms_hash: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyCheckResult {
    pub allowed: bool,
    pub requires_hitl: bool,
    pub error_code: u32,
}

/// Key identifying a balance bucket inside `treasury-vault` (supports CAP-84 muxed IDs).
/// Always pass `MuxedAddress::address()` as `owner`, never a raw `MuxedAddress` as key.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AccountBucketKey {
    pub owner: Address,
    pub mux_id: u64,
    pub has_mux_id: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CrossChainMessage {
    pub source_chain: String,
    pub source_address: String,
    pub payload: Bytes,
}
