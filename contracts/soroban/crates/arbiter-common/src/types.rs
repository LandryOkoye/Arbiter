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

/// Snapshot passed to Policy & Risk Passport to enforce peg-drift circuit breakers.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct NavSnapshot {
    pub asset_id: String,
    pub reference_price_7d: i128,
    pub spot_price_7d: i128,
    pub peg_drift_bps: u32,
    pub observed_at_sec: u64,
}

/// Summary validated by `policy-passport` (usable by Arbiter AND external AI agents/bots).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IntentSummary {
    pub asset_id: String,
    pub dest_chain: String,
    pub venue: String,
    pub issuer: String,
    pub amount_in_7d: i128,
    pub max_slippage_bps: u32,
    pub compliance_approved: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyCheckResult {
    pub allowed: bool,
    pub requires_hitl: bool,
    pub error_code: u32,
}

/// Canonical FillProof returned from destination chain routers (Gear A & Gear B).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FillProof {
    pub intent_id: BytesN<32>,
    pub dest_chain: String,
    pub src_router: String,
    pub token_out: String,
    pub amount_in_6d: i128,
    pub amount_out_raw: i128,
    pub normalized_out_7d: i128,
    pub dust_7d: i128,
    pub solver: String,
    pub fee_paid_7d: i128,
    pub filled_at_sec: u64,
    pub nonce: u64,
    pub payload_hash: BytesN<32>,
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
