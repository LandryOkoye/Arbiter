#![no_std]

use arbiter_common::{
    decode_fill_proof, extend_instance_ttl, extend_persistent_ttl, is_canonical_evm_address_bytes32,
    normalize_7_to_6, normalize_decimals, ArbiterError, AssetProvenance, ExecutionGear, FillProof,
    IntentSummary, ParityConfig, PolicyCheckResult, SagaState, SignedNavSnapshot,
};
use soroban_sdk::{
    contract, contractclient, contractevent, contractimpl, contracttype, Address, Bytes, BytesN,
    Env, String, Vec,
};

#[contractclient(name = "PolicyClient")]
pub trait PolicyInterface {
    fn validate_intent(
        env: Env,
        owner: Address,
        caller: Address,
        intent_id: BytesN<32>,
        summary: IntentSummary,
        nav: SignedNavSnapshot,
    ) -> PolicyCheckResult;
    fn is_hitl_approved(env: Env, owner: Address, intent_id: BytesN<32>, terms_hash: BytesN<32>) -> bool;
    fn consume_hitl(env: Env, owner: Address, intent_id: BytesN<32>, terms_hash: BytesN<32>) -> Result<(), ArbiterError>;
    fn is_compliance_approved(
        env: Env,
        owner: Address,
        intent_id: BytesN<32>,
        terms_hash: BytesN<32>,
        asset_id: String,
    ) -> bool;
    fn consume_compliance(
        env: Env,
        owner: Address,
        intent_id: BytesN<32>,
        terms_hash: BytesN<32>,
        asset_id: String,
    ) -> Result<(), ArbiterError>;
    fn record_commitment(
        env: Env,
        owner: Address,
        asset_id: String,
        amount_7d: i128,
    ) -> Result<(), ArbiterError>;
    fn release_commitment(
        env: Env,
        owner: Address,
        asset_id: String,
        amount_7d: i128,
    ) -> Result<(), ArbiterError>;
}

#[contractclient(name = "VaultClient")]
pub trait VaultInterface {
    fn lock_escrow(
        env: Env,
        intent_id: BytesN<32>,
        owner: Address,
        amount: i128,
    ) -> Result<i128, ArbiterError>;
    fn release_escrow(
        env: Env,
        intent_id: BytesN<32>,
        recipient: Address,
        amount: i128,
    ) -> Result<(), ArbiterError>;
    fn refund_escrow(env: Env, intent_id: BytesN<32>) -> Result<i128, ArbiterError>;
}

#[contracttype]
#[derive(Clone)]
pub struct LedgerIntentInput {
    pub intent_id: BytesN<32>,
    pub owner: Address,
    pub dest_chain: String,
    pub asset_id: String,
    pub asset_provenance: AssetProvenance,
    pub amount_in_7d: i128,
    pub benchmark_price_7d: i128,
    pub min_out_raw: i128,
    pub max_slippage_bps: u32,
    pub route_hash: BytesN<32>,
    pub state: SagaState,
    pub gear: ExecutionGear,
    pub winning_solver: String,
    pub fill_proof_hash: BytesN<32>,
    pub has_fill_proof: bool,
    pub realized_out_raw: i128,
    pub realized_out_7d: i128,
    pub fee_paid_7d: i128,
    pub dust_7d: i128,
    pub created_at_sec: u64,
    pub dispatched_at_sec: u64,
    pub finalized_at_sec: u64,
}

#[contractclient(name = "LedgerClient")]
pub trait LedgerInterface {
    fn record_intent(env: Env, record: LedgerIntentInput) -> Result<(), ArbiterError>;
    fn mark_dispatched(
        env: Env,
        intent_id: BytesN<32>,
        gear: ExecutionGear,
        winning_solver: String,
    ) -> Result<(), ArbiterError>;
    fn mark_settled(
        env: Env,
        intent_id: BytesN<32>,
        fill_proof_hash: BytesN<32>,
        realized_out_raw: i128,
        realized_out_7d: i128,
        fee_paid_7d: i128,
        dust_7d: i128,
    ) -> Result<(), ArbiterError>;
    fn mark_state(
        env: Env,
        intent_id: BytesN<32>,
        state: SagaState,
    ) -> Result<(), ArbiterError>;
}

#[contractclient(name = "MessagingClient")]
pub trait MessagingInterface {
    fn verify_and_consume_proof(env: Env, payload: Bytes) -> Result<FillProof, ArbiterError>;
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AssetChainKey {
    pub asset_id: String,
    pub dest_chain: String,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TokenRegistration {
    pub token: BytesN<32>,
    pub decimals: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SolverConfig {
    pub payout_address: Address,
    pub allowed_fillers: Vec<BytesN<32>>,
}

#[contracttype]
#[derive(Clone)]
pub struct IntentState {
    pub intent_id: BytesN<32>,
    pub owner: Address,
    pub caller: Address,
    pub dest_chain: String,
    pub dest_recipient: BytesN<32>,
    pub expected_filler: BytesN<32>,
    pub asset_id: String,
    pub dest_token: BytesN<32>,
    pub dest_token_decimals: u32,
    pub amount_in_7d: i128,
    pub benchmark_price_7d: i128,
    pub min_out_raw: i128,
    pub max_slippage_bps: u32,
    pub state: SagaState,
    pub gear: ExecutionGear,
    pub settlement_recipient: Address,
    pub auction_deadline_sec: u64,
    pub fill_deadline_sec: u64,
    pub refund_deadline_sec: u64,
    pub created_at_sec: u64,
}

#[contracttype]
#[derive(Clone)]
pub struct CreateIntentParams {
    pub intent_id: BytesN<32>,
    pub owner: Address,
    pub caller: Address,
    pub dest_chain: String,
    pub dest_recipient: BytesN<32>,
    pub asset_id: String,
    pub venue: String,
    pub issuer: String,
    pub asset_provenance: AssetProvenance,
    pub amount_in_7d: i128,
    pub min_out_raw: i128,
    pub max_slippage_bps: u32,
    pub route_hash: BytesN<32>,
    pub auction_duration_sec: u64,
    pub ttl_sec: u64,
    pub nav: SignedNavSnapshot,
}

#[contracttype]
#[derive(Clone)]
pub struct DepsConfig {
    pub policy: Address,
    pub vault: Address,
    pub ledger: Address,
    pub messaging: Address,
    pub direct_executor: Address,
    pub direct_executor_evm: BytesN<32>,
    pub solver_router_evm: BytesN<32>,
    pub dest_router_evm: BytesN<32>,
}

#[contracttype]
#[derive(Clone)]
pub enum EscrowDataKey {
    Admin,
    Operator,
    Deps,
    Parity,
    TokenRegistry(AssetChainKey),
    Solver(String),
    RefundGrace,
    FeeAllowanceBps,
    Intent(BytesN<32>),
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct IntentCreatedSagaEvent {
    #[topic]
    pub intent_id: BytesN<32>,
    #[topic]
    pub owner: Address,
    pub amount_in_7d: i128,
    pub unwound_7d: i128,
    pub min_out_raw: i128,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct IntentAuctionOpenedEvent {
    #[topic]
    pub intent_id: BytesN<32>,
    pub auction_deadline_sec: u64,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct IntentDispatchedSagaEvent {
    #[topic]
    pub intent_id: BytesN<32>,
    pub gear: ExecutionGear,
    pub solver: String,
    pub fill_deadline_sec: u64,
    pub refund_deadline_sec: u64,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct IntentSettledSagaEvent {
    #[topic]
    pub intent_id: BytesN<32>,
    pub realized_out_raw: i128,
    pub normalized_out_7d: i128,
    pub dust_7d: i128,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct IntentTimedOutSagaEvent {
    #[topic]
    pub intent_id: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct IntentRefundedSagaEvent {
    #[topic]
    pub intent_id: BytesN<32>,
    pub amount_7d: i128,
}

/// Arbiter Async Saga Coordinator (`INTENT_CREATED -> AUCTION_OPEN -> LEG_DISPATCHED -> SETTLED`
/// with permissionless timeout/refund branches from pre-dispatch states and
/// `LEG_DISPATCHED -> TIMED_OUT -> REFUNDED`).
#[contract]
pub struct IntentEscrowContract;

const MIN_REFUND_GRACE_SEC: u64 = 15 * 60;
const MAX_REFUND_GRACE_SEC: u64 = 7 * 24 * 60 * 60;
const DEFAULT_REFUND_GRACE_SEC: u64 = 6 * 60 * 60;
const DEFAULT_FEE_ALLOWANCE_BPS: u32 = 25;
const MAX_FEE_ALLOWANCE_BPS: u32 = 100;
const MAX_TTL_SEC: u64 = 24 * 60 * 60;

fn deps(env: &Env) -> Result<DepsConfig, ArbiterError> {
    env.storage()
        .instance()
        .get(&EscrowDataKey::Deps)
        .ok_or(ArbiterError::NotInitialized)
}

fn transition(from: SagaState, to: SagaState) -> Result<(), ArbiterError> {
    if !from.can_transition_to(to) {
        return Err(ArbiterError::InvalidStateTransition);
    }
    Ok(())
}

/// Canonical terms hash bound to a HITL approval. Encoded identically off-chain so the API can
/// recompute it from the request and never trust a client-supplied hash.
fn compute_terms_hash(
    env: &Env,
    owner: &Address,
    asset_id: &String,
    dest_chain: &String,
    dest_recipient: &BytesN<32>,
    amount_in_7d: &i128,
    min_out_raw: &i128,
    ttl_sec: &u64,
    auction_duration_sec: &u64,
) -> BytesN<32> {
    let mut buf: [u8; 512] = [0; 512];
    let mut pos: usize = 0;

    let owner_str = owner.to_string();
    let owner_bytes = owner_str.to_bytes();
    let n = owner_bytes.len() as usize;
    buf[pos] = n as u8;
    pos += 1;
    owner_bytes.copy_into_slice(&mut buf[pos..pos + n]);
    pos += n;

    let push_str = |buf: &mut [u8; 512], pos: &mut usize, s: &String| {
        let b = s.to_bytes();
        let n = b.len() as usize;
        buf[*pos] = n as u8;
        *pos += 1;
        b.copy_into_slice(&mut buf[*pos..*pos + n]);
        *pos += n;
    };

    push_str(&mut buf, &mut pos, asset_id);
    push_str(&mut buf, &mut pos, dest_chain);

    let dr = dest_recipient.to_array();
    buf[pos..pos + 32].copy_from_slice(&dr);
    pos += 32;

    for v in [amount_in_7d.to_be_bytes(), min_out_raw.to_be_bytes()] {
        buf[pos..pos + 16].copy_from_slice(&v);
        pos += 16;
    }
    buf[pos..pos + 8].copy_from_slice(&ttl_sec.to_be_bytes());
    pos += 8;
    buf[pos..pos + 8].copy_from_slice(&auction_duration_sec.to_be_bytes());
    pos += 8;

    let payload = Bytes::from_slice(env, &buf[..pos]);
    env.crypto().keccak256(&payload).into()
}

#[contractimpl]
impl IntentEscrowContract {
    pub fn init(
        env: Env,
        admin: Address,
        operator: Address,
        deps_cfg: DepsConfig,
        parity: ParityConfig,
    ) -> Result<(), ArbiterError> {
        if env.storage().instance().has(&EscrowDataKey::Admin) {
            return Err(ArbiterError::AlreadyInitialized);
        }
        admin.require_auth();
        if !is_canonical_evm_address_bytes32(&deps_cfg.direct_executor_evm)
            || !is_canonical_evm_address_bytes32(&deps_cfg.solver_router_evm)
            || !is_canonical_evm_address_bytes32(&deps_cfg.dest_router_evm)
        {
            return Err(ArbiterError::InvalidProof);
        }
        env.storage().instance().set(&EscrowDataKey::Admin, &admin);
        env.storage()
            .instance()
            .set(&EscrowDataKey::Operator, &operator);
        env.storage()
            .instance()
            .set(&EscrowDataKey::Deps, &deps_cfg);
        env.storage().instance().set(&EscrowDataKey::Parity, &parity);
        env.storage()
            .instance()
            .set(&EscrowDataKey::RefundGrace, &DEFAULT_REFUND_GRACE_SEC);
        env.storage()
            .instance()
            .set(&EscrowDataKey::FeeAllowanceBps, &DEFAULT_FEE_ALLOWANCE_BPS);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn set_parity(env: Env, parity: ParityConfig) -> Result<(), ArbiterError> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&EscrowDataKey::Admin)
            .ok_or(ArbiterError::NotInitialized)?;
        admin.require_auth();
        env.storage().instance().set(&EscrowDataKey::Parity, &parity);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn get_parity(env: Env) -> Result<ParityConfig, ArbiterError> {
        env.storage()
            .instance()
            .get(&EscrowDataKey::Parity)
            .ok_or(ArbiterError::NotInitialized)
    }

    /// Admin-configured refund grace in seconds. Bounded to 15 minutes..7 days; testnet default 6 hours.
    /// Changing this only affects new intents; stored intent deadlines are immutable.
    pub fn set_refund_grace(env: Env, refund_grace_sec: u64) -> Result<(), ArbiterError> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&EscrowDataKey::Admin)
            .ok_or(ArbiterError::NotInitialized)?;
        admin.require_auth();
        if !(MIN_REFUND_GRACE_SEC..=MAX_REFUND_GRACE_SEC).contains(&refund_grace_sec) {
            return Err(ArbiterError::InvalidAmount);
        }
        env.storage()
            .instance()
            .set(&EscrowDataKey::RefundGrace, &refund_grace_sec);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn get_refund_grace(env: Env) -> Result<u64, ArbiterError> {
        env.storage()
            .instance()
            .get(&EscrowDataKey::RefundGrace)
            .ok_or(ArbiterError::NotInitialized)
    }

    pub fn set_fee_allowance(env: Env, fee_allowance_bps: u32) -> Result<(), ArbiterError> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&EscrowDataKey::Admin)
            .ok_or(ArbiterError::NotInitialized)?;
        admin.require_auth();
        if fee_allowance_bps > MAX_FEE_ALLOWANCE_BPS {
            return Err(ArbiterError::InvalidAmount);
        }
        env.storage()
            .instance()
            .set(&EscrowDataKey::FeeAllowanceBps, &fee_allowance_bps);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn set_fee_allowance_bps(env: Env, fee_allowance_bps: u32) -> Result<(), ArbiterError> {
        Self::set_fee_allowance(env, fee_allowance_bps)
    }

    pub fn get_fee_allowance(env: Env) -> Result<u32, ArbiterError> {
        env.storage()
            .instance()
            .get(&EscrowDataKey::FeeAllowanceBps)
            .ok_or(ArbiterError::NotInitialized)
    }

    pub fn get_fee_allowance_bps(env: Env) -> Result<u32, ArbiterError> {
        Self::get_fee_allowance(env)
    }

    pub fn set_token_registration(
        env: Env,
        asset_id: String,
        dest_chain: String,
        token: BytesN<32>,
        decimals: u32,
    ) -> Result<(), ArbiterError> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&EscrowDataKey::Admin)
            .ok_or(ArbiterError::NotInitialized)?;
        admin.require_auth();
        if asset_id.len() == 0
            || dest_chain.len() == 0
            || !is_canonical_evm_address_bytes32(&token)
            || decimals > 18
        {
            return Err(ArbiterError::InvalidAmount);
        }
        let key = EscrowDataKey::TokenRegistry(AssetChainKey {
            asset_id,
            dest_chain,
        });
        let registration = TokenRegistration { token, decimals };
        env.storage().persistent().set(&key, &registration);
        extend_persistent_ttl(&env, &key);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn get_token_registration(
        env: Env,
        asset_id: String,
        dest_chain: String,
    ) -> Option<TokenRegistration> {
        env.storage()
            .persistent()
            .get(&EscrowDataKey::TokenRegistry(AssetChainKey {
                asset_id,
                dest_chain,
            }))
    }

    pub fn set_solver_registration(
        env: Env,
        solver: String,
        payout_address: Address,
        allowed_fillers: Vec<BytesN<32>>,
    ) -> Result<(), ArbiterError> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&EscrowDataKey::Admin)
            .ok_or(ArbiterError::NotInitialized)?;
        admin.require_auth();
        if solver.len() == 0 {
            return Err(ArbiterError::InvalidAmount);
        }
        for i in 0..allowed_fillers.len() {
            if !is_canonical_evm_address_bytes32(&allowed_fillers.get(i).unwrap()) {
                return Err(ArbiterError::InvalidProof);
            }
        }
        let key = EscrowDataKey::Solver(solver);
        let config = SolverConfig {
            payout_address,
            allowed_fillers,
        };
        env.storage().persistent().set(&key, &config);
        extend_persistent_ttl(&env, &key);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn get_solver_registration(env: Env, solver: String) -> Option<SolverConfig> {
        env.storage()
            .persistent()
            .get(&EscrowDataKey::Solver(solver))
    }

    pub fn set_solver_router_evm(
        env: Env,
        solver_router_evm: BytesN<32>,
    ) -> Result<(), ArbiterError> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&EscrowDataKey::Admin)
            .ok_or(ArbiterError::NotInitialized)?;
        admin.require_auth();
        if !is_canonical_evm_address_bytes32(&solver_router_evm) {
            return Err(ArbiterError::InvalidProof);
        }
        let mut d = deps(&env)?;
        d.solver_router_evm = solver_router_evm;
        env.storage().instance().set(&EscrowDataKey::Deps, &d);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn set_dest_router_evm(
        env: Env,
        dest_router_evm: BytesN<32>,
    ) -> Result<(), ArbiterError> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&EscrowDataKey::Admin)
            .ok_or(ArbiterError::NotInitialized)?;
        admin.require_auth();
        if !is_canonical_evm_address_bytes32(&dest_router_evm) {
            return Err(ArbiterError::InvalidProof);
        }
        let mut d = deps(&env)?;
        d.dest_router_evm = dest_router_evm;
        env.storage().instance().set(&EscrowDataKey::Deps, &d);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn remove_token_registration(
        env: Env,
        asset_id: String,
        dest_chain: String,
    ) -> Result<(), ArbiterError> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&EscrowDataKey::Admin)
            .ok_or(ArbiterError::NotInitialized)?;
        admin.require_auth();
        let key = EscrowDataKey::TokenRegistry(AssetChainKey {
            asset_id,
            dest_chain,
        });
        env.storage().persistent().remove(&key);
        extend_instance_ttl(&env);
        Ok(())
    }

    /// Step 1: Validate Policy & Risk Passport (incl. HITL), unwind idle yield if needed, lock USDC.
    pub fn create_intent(env: Env, params: CreateIntentParams) -> Result<(), ArbiterError> {
        params.caller.require_auth();
        let parity = Self::get_parity(env.clone())?;
        if parity.paused {
            return Err(ArbiterError::Paused);
        }
        if params.amount_in_7d <= 0 || params.min_out_raw <= 0 {
            return Err(ArbiterError::InvalidAmount);
        }
        if params.ttl_sec == 0 || params.ttl_sec > MAX_TTL_SEC {
            return Err(ArbiterError::InvalidAmount);
        }
        if params.auction_duration_sec > params.ttl_sec {
            return Err(ArbiterError::InvalidAmount);
        }
        if params.amount_in_7d % 10 != 0 {
            return Err(ArbiterError::InvalidAmount);
        }
        let benchmark_price_7d = params.nav.reference_price_7d;
        if benchmark_price_7d <= 0 {
            return Err(ArbiterError::InvalidAmount);
        }
        if !is_canonical_evm_address_bytes32(&params.dest_recipient) {
            return Err(ArbiterError::InvalidProof);
        }

        let key = EscrowDataKey::Intent(params.intent_id.clone());
        if env.storage().persistent().has(&key) {
            return Err(ArbiterError::DuplicateIntent);
        }

        let registration: TokenRegistration = env
            .storage()
            .persistent()
            .get(&EscrowDataKey::TokenRegistry(AssetChainKey {
                asset_id: params.asset_id.clone(),
                dest_chain: params.dest_chain.clone(),
            }))
            .ok_or(ArbiterError::TokenNotRegistered)?;

        let fee_allowance_bps: u32 = env
            .storage()
            .instance()
            .get(&EscrowDataKey::FeeAllowanceBps)
            .unwrap_or(DEFAULT_FEE_ALLOWANCE_BPS);
        let discount_bps = params
            .max_slippage_bps
            .checked_add(fee_allowance_bps)
            .ok_or(ArbiterError::InvalidAmount)?;
        if discount_bps > 10_000 {
            return Err(ArbiterError::InvalidAmount);
        }
        let expected_out_7d = params
            .amount_in_7d
            .checked_mul(10_000_000)
            .ok_or(ArbiterError::DecimalOverflow)?
            / benchmark_price_7d;
        let expected_out_raw =
            normalize_decimals(expected_out_7d, 7, registration.decimals)?.amount;
        let min_out_required = expected_out_raw
            .checked_mul((10_000 - discount_bps) as i128)
            .ok_or(ArbiterError::DecimalOverflow)?
            / 10_000;
        if params.min_out_raw < min_out_required {
            return Err(ArbiterError::SlippageExceeded);
        }

        let d = deps(&env)?;
        let policy = PolicyClient::new(&env, &d.policy);
        let terms_hash = compute_terms_hash(
            &env,
            &params.owner,
            &params.asset_id,
            &params.dest_chain,
            &params.dest_recipient,
            &params.amount_in_7d,
            &params.min_out_raw,
            &params.ttl_sec,
            &params.auction_duration_sec,
        );
        let summary = IntentSummary {
            asset_id: params.asset_id.clone(),
            dest_chain: params.dest_chain.clone(),
            dest_recipient: params.dest_recipient.clone(),
            venue: params.venue,
            issuer: params.issuer,
            amount_in_7d: params.amount_in_7d,
            min_out_raw: params.min_out_raw,
            max_slippage_bps: params.max_slippage_bps,
            terms_hash: terms_hash.clone(),
        };
        let check = policy.validate_intent(
            &params.owner,
            &params.caller,
            &params.intent_id,
            &summary,
            &params.nav,
        );
        if !check.allowed {
            return Err(match check.error_code {
                1001 => ArbiterError::Paused,
                1002 => ArbiterError::RateLimitExceeded,
                1003 => ArbiterError::Unauthorized,
                1010 => ArbiterError::SlippageExceeded,
                1011 => ArbiterError::ExposureCapExceeded,
                1012 => ArbiterError::PegDriftExceeded,
                1013 => ArbiterError::VenueNotApproved,
                1014 => ArbiterError::IssuerNotApproved,
                1016 => ArbiterError::ComplianceBlocked,
                1019 => ArbiterError::StaleOracleSnapshot,
                1020 => ArbiterError::ChainNotSupported,
                1031 => ArbiterError::DestinationNotApproved,
                1034 => ArbiterError::HitlNotApproved,
                1035 => ArbiterError::OracleNotConfigured,
                1036 => ArbiterError::InvalidOracleSignature,
                1037 => ArbiterError::OracleAssetMismatch,
                _ => ArbiterError::Unauthorized,
            });
        }
        if check.requires_hitl {
            if let Ok(Ok(())) = policy.try_consume_hitl(&params.owner, &params.intent_id, &terms_hash)
            {
            } else {
                return Err(ArbiterError::HitlNotApproved);
            }
        }
        if policy.is_compliance_approved(
            &params.owner,
            &params.intent_id,
            &terms_hash,
            &params.asset_id,
        ) {
            if let Ok(Ok(())) = policy.try_consume_compliance(
                &params.owner,
                &params.intent_id,
                &terms_hash,
                &params.asset_id,
            ) {
            } else {
                return Err(ArbiterError::ComplianceBlocked);
            }
        }

        let vault = VaultClient::new(&env, &d.vault);
        let unwound = vault.lock_escrow(&params.intent_id, &params.owner, &params.amount_in_7d);
        policy.record_commitment(&params.owner, &params.asset_id, &params.amount_in_7d);

        let now = env.ledger().timestamp();
        let refund_grace = env
            .storage()
            .instance()
            .get(&EscrowDataKey::RefundGrace)
            .unwrap_or(DEFAULT_REFUND_GRACE_SEC);
        let fill_deadline_sec = now.saturating_add(params.ttl_sec);
        let refund_deadline_sec = fill_deadline_sec.saturating_add(refund_grace);
        let state = IntentState {
            intent_id: params.intent_id.clone(),
            owner: params.owner.clone(),
            caller: params.caller,
            dest_chain: params.dest_chain.clone(),
            dest_recipient: params.dest_recipient,
            expected_filler: BytesN::from_array(&env, &[0u8; 32]),
            asset_id: params.asset_id.clone(),
            dest_token: registration.token,
            dest_token_decimals: registration.decimals,
            amount_in_7d: params.amount_in_7d,
            benchmark_price_7d,
            min_out_raw: params.min_out_raw,
            max_slippage_bps: params.max_slippage_bps,
            state: SagaState::IntentCreated,
            gear: ExecutionGear::DirectRoute,
            settlement_recipient: d.direct_executor.clone(),
            auction_deadline_sec: now.saturating_add(params.auction_duration_sec),
            fill_deadline_sec,
            refund_deadline_sec,
            created_at_sec: now,
        };
        env.storage().persistent().set(&key, &state);
        extend_persistent_ttl(&env, &key);

        LedgerClient::new(&env, &d.ledger).record_intent(&LedgerIntentInput {
            intent_id: params.intent_id.clone(),
            owner: params.owner.clone(),
            dest_chain: params.dest_chain,
            asset_id: params.asset_id,
            asset_provenance: params.asset_provenance,
            amount_in_7d: params.amount_in_7d,
            benchmark_price_7d,
            min_out_raw: params.min_out_raw,
            max_slippage_bps: params.max_slippage_bps,
            route_hash: params.route_hash,
            state: SagaState::IntentCreated,
            gear: ExecutionGear::DirectRoute,
            winning_solver: String::from_str(&env, ""),
            fill_proof_hash: BytesN::from_array(&env, &[0u8; 32]),
            has_fill_proof: false,
            realized_out_raw: 0,
            realized_out_7d: 0,
            fee_paid_7d: 0,
            dust_7d: 0,
            created_at_sec: now,
            dispatched_at_sec: 0,
            finalized_at_sec: 0,
        });
        extend_instance_ttl(&env);

        IntentCreatedSagaEvent {
            intent_id: params.intent_id,
            owner: params.owner,
            amount_in_7d: params.amount_in_7d,
            unwound_7d: unwound,
            min_out_raw: params.min_out_raw,
        }
        .publish(&env);
        Ok(())
    }

    /// Step 2: Open Gear A solver auction window (`INTENT_CREATED -> AUCTION_OPEN`).
    pub fn open_auction(env: Env, intent_id: BytesN<32>) -> Result<(), ArbiterError> {
        let operator: Address = env
            .storage()
            .instance()
            .get(&EscrowDataKey::Operator)
            .ok_or(ArbiterError::NotInitialized)?;
        operator.require_auth();

        let key = EscrowDataKey::Intent(intent_id.clone());
        let mut st: IntentState = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(ArbiterError::IntentNotFound)?;
        transition(st.state, SagaState::AuctionOpen)?;
        st.state = SagaState::AuctionOpen;
        env.storage().persistent().set(&key, &st);
        extend_persistent_ttl(&env, &key);

        let d = deps(&env)?;
        LedgerClient::new(&env, &d.ledger).mark_state(&intent_id, &SagaState::AuctionOpen);
        extend_instance_ttl(&env);

        IntentAuctionOpenedEvent {
            intent_id,
            auction_deadline_sec: st.auction_deadline_sec,
        }
        .publish(&env);
        Ok(())
    }

    /// Step 3a (Gear A): Select winning solver beating benchmark & dispatch (`AUCTION_OPEN -> LEG_DISPATCHED`).
    pub fn select_solver_and_dispatch(
        env: Env,
        intent_id: BytesN<32>,
        solver_label: String,
        promised_out_raw: i128,
        expected_filler: BytesN<32>,
    ) -> Result<(), ArbiterError> {
        let operator: Address = env
            .storage()
            .instance()
            .get(&EscrowDataKey::Operator)
            .ok_or(ArbiterError::NotInitialized)?;
        operator.require_auth();

        let key = EscrowDataKey::Intent(intent_id.clone());
        let mut st: IntentState = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(ArbiterError::IntentNotFound)?;
        transition(st.state, SagaState::LegDispatched)?;
        if env.ledger().timestamp() > st.auction_deadline_sec {
            return Err(ArbiterError::AuctionClosed);
        }
        if env.ledger().timestamp() > st.fill_deadline_sec {
            return Err(ArbiterError::IntentExpired);
        }
        if promised_out_raw < st.min_out_raw {
            return Err(ArbiterError::BenchmarkNotBeaten);
        }
        if !is_canonical_evm_address_bytes32(&expected_filler) {
            return Err(ArbiterError::InvalidProof);
        }
        let config: SolverConfig = env
            .storage()
            .persistent()
            .get(&EscrowDataKey::Solver(solver_label.clone()))
            .ok_or(ArbiterError::SolverNotRegistered)?;
        let mut filler_allowed = false;
        let fillers = config.allowed_fillers;
        let mut i: u32 = 0;
        while i < fillers.len() {
            if fillers.get(i).unwrap() == expected_filler {
                filler_allowed = true;
                break;
            }
            i += 1;
        }
        if !filler_allowed {
            return Err(ArbiterError::FillerNotAllowed);
        }

        st.state = SagaState::LegDispatched;
        st.gear = ExecutionGear::SolverAuction;
        st.settlement_recipient = config.payout_address.clone();
        st.expected_filler = expected_filler;
        env.storage().persistent().set(&key, &st);
        extend_persistent_ttl(&env, &key);

        let d = deps(&env)?;
        LedgerClient::new(&env, &d.ledger).mark_dispatched(
            &intent_id,
            &ExecutionGear::SolverAuction,
            &solver_label,
        );
        extend_instance_ttl(&env);

        IntentDispatchedSagaEvent {
            intent_id,
            gear: ExecutionGear::SolverAuction,
            solver: solver_label,
            fill_deadline_sec: st.fill_deadline_sec,
            refund_deadline_sec: st.refund_deadline_sec,
        }
        .publish(&env);
        Ok(())
    }

    /// Step 3b (Gear B): Guaranteed direct-routing fallback after auction closes (`AUCTION_OPEN -> LEG_DISPATCHED`).
    /// Releases escrowed USDC to the configured direct CCTP/bridge executor for immediate burn/dispatch.
    pub fn dispatch_direct_route(env: Env, intent_id: BytesN<32>) -> Result<(), ArbiterError> {
        let operator: Address = env
            .storage()
            .instance()
            .get(&EscrowDataKey::Operator)
            .ok_or(ArbiterError::NotInitialized)?;
        operator.require_auth();

        let key = EscrowDataKey::Intent(intent_id.clone());
        let mut st: IntentState = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(ArbiterError::IntentNotFound)?;
        transition(st.state, SagaState::LegDispatched)?;
        if env.ledger().timestamp() < st.auction_deadline_sec {
            return Err(ArbiterError::AuctionStillOpen);
        }
        if env.ledger().timestamp() > st.fill_deadline_sec {
            return Err(ArbiterError::IntentExpired);
        }

        let d = deps(&env)?;
        st.state = SagaState::LegDispatched;
        st.gear = ExecutionGear::DirectRoute;
        st.settlement_recipient = d.direct_executor.clone();
        st.expected_filler = d.direct_executor_evm.clone();
        env.storage().persistent().set(&key, &st);
        extend_persistent_ttl(&env, &key);

        let label = String::from_str(&env, "arbiter-direct-cctp");
        LedgerClient::new(&env, &d.ledger).mark_dispatched(
            &intent_id,
            &ExecutionGear::DirectRoute,
            &label,
        );
        extend_instance_ttl(&env);

        IntentDispatchedSagaEvent {
            intent_id,
            gear: ExecutionGear::DirectRoute,
            solver: label,
            fill_deadline_sec: st.fill_deadline_sec,
            refund_deadline_sec: st.refund_deadline_sec,
        }
        .publish(&env);
        Ok(())
    }

    /// Step 4: Decode and verify the canonical 244-byte cross-chain `FillProof`, enforce
    /// router/filler/recipient/chain/amount checks, release escrow (`LEG_DISPATCHED -> SETTLED`).
    pub fn settle_intent(env: Env, payload: Bytes) -> Result<(), ArbiterError> {
        let operator: Address = env
            .storage()
            .instance()
            .get(&EscrowDataKey::Operator)
            .ok_or(ArbiterError::NotInitialized)?;
        operator.require_auth();

        let proof = decode_fill_proof(&env, &payload)?;
        let key = EscrowDataKey::Intent(proof.intent_id.clone());
        let mut st: IntentState = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(ArbiterError::IntentNotFound)?;
        transition(st.state, SagaState::Settled)?;
        if proof.filled_at_sec > st.fill_deadline_sec {
            return Err(ArbiterError::IntentExpired);
        }
        if proof.chain != st.dest_chain {
            return Err(ArbiterError::InvalidProof);
        }
        if proof.token != st.dest_token {
            return Err(ArbiterError::InvalidProof);
        }
        if proof.recipient != st.dest_recipient || proof.filler != st.expected_filler {
            return Err(ArbiterError::InvalidProof);
        }

        let d = deps(&env)?;
        let expected_router = match st.gear {
            ExecutionGear::SolverAuction => &d.solver_router_evm,
            ExecutionGear::DirectRoute => &d.dest_router_evm,
        };
        if proof.router != *expected_router {
            return Err(ArbiterError::InvalidProof);
        }

        let expected_in_6d = normalize_7_to_6(st.amount_in_7d)?.amount;
        if proof.amount_in_6d != expected_in_6d {
            return Err(ArbiterError::InvalidProof);
        }
        if proof.amount_out_raw < st.min_out_raw {
            return Err(ArbiterError::SlippageExceeded);
        }

        let normalized =
            normalize_decimals(proof.amount_out_raw, st.dest_token_decimals, 7)?;

        let payload_hash: BytesN<32> = env.crypto().keccak256(&payload).into();
        let verified = MessagingClient::new(&env, &d.messaging)
            .verify_and_consume_proof(&payload);
        if verified != proof {
            return Err(ArbiterError::InvalidProof);
        }

        VaultClient::new(&env, &d.vault).release_escrow(
            &st.intent_id,
            &st.settlement_recipient,
            &st.amount_in_7d,
        );

        st.state = SagaState::Settled;
        env.storage().persistent().set(&key, &st);
        extend_persistent_ttl(&env, &key);

        LedgerClient::new(&env, &d.ledger).mark_settled(
            &st.intent_id,
            &payload_hash,
            &proof.amount_out_raw,
            &normalized.amount,
            &0,
            &normalized.dust,
        );
        extend_instance_ttl(&env);

        IntentSettledSagaEvent {
            intent_id: st.intent_id,
            realized_out_raw: proof.amount_out_raw,
            normalized_out_7d: normalized.amount,
            dust_7d: normalized.dust,
        }
        .publish(&env);
        Ok(())
    }

    /// Timeout branch (permissionless after `fill_deadline_sec` for pre-dispatch states and
    /// after `refund_deadline_sec` for `LEG_DISPATCHED` states):
    /// `INTENT_CREATED | AUCTION_OPEN | LEG_DISPATCHED -> TIMED_OUT`.
    pub fn timeout_intent(env: Env, intent_id: BytesN<32>) -> Result<(), ArbiterError> {
        let key = EscrowDataKey::Intent(intent_id.clone());
        let mut st: IntentState = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(ArbiterError::IntentNotFound)?;
        transition(st.state, SagaState::TimedOut)?;
        let deadline = match st.state {
            SagaState::LegDispatched => st.refund_deadline_sec,
            _ => st.fill_deadline_sec,
        };
        if env.ledger().timestamp() <= deadline {
            return Err(ArbiterError::IntentNotTimedOut);
        }
        st.state = SagaState::TimedOut;
        env.storage().persistent().set(&key, &st);
        extend_persistent_ttl(&env, &key);

        let d = deps(&env)?;
        LedgerClient::new(&env, &d.ledger).mark_state(&intent_id, &SagaState::TimedOut);
        extend_instance_ttl(&env);

        IntentTimedOutSagaEvent { intent_id }.publish(&env);
        Ok(())
    }

    /// Refund branch (permissionless once `TIMED_OUT`, or directly after `fill_deadline_sec`
    /// with no grace from pre-dispatch states `INTENT_CREATED | AUCTION_OPEN`).
    pub fn refund_intent(env: Env, intent_id: BytesN<32>) -> Result<i128, ArbiterError> {
        let key = EscrowDataKey::Intent(intent_id.clone());
        let mut st: IntentState = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(ArbiterError::IntentNotFound)?;
        if matches!(st.state, SagaState::IntentCreated | SagaState::AuctionOpen)
            && env.ledger().timestamp() <= st.fill_deadline_sec
        {
            return Err(ArbiterError::IntentNotTimedOut);
        }
        transition(st.state, SagaState::Refunded)?;

        let d = deps(&env)?;
        let refunded = VaultClient::new(&env, &d.vault).refund_escrow(&intent_id);
        PolicyClient::new(&env, &d.policy).release_commitment(
            &st.owner,
            &st.asset_id,
            &st.amount_in_7d,
        );

        st.state = SagaState::Refunded;
        env.storage().persistent().set(&key, &st);
        extend_persistent_ttl(&env, &key);

        LedgerClient::new(&env, &d.ledger).mark_state(&intent_id, &SagaState::Refunded);
        extend_instance_ttl(&env);

        IntentRefundedSagaEvent {
            intent_id,
            amount_7d: refunded,
        }
        .publish(&env);
        Ok(refunded)
    }

    pub fn get_intent(env: Env, intent_id: BytesN<32>) -> Option<IntentState> {
        env.storage()
            .persistent()
            .get(&EscrowDataKey::Intent(intent_id))
    }

    pub fn bump_intent_ttl(env: Env, intent_id: BytesN<32>) {
        let key = EscrowDataKey::Intent(intent_id);
        if env.storage().persistent().has(&key) {
            extend_persistent_ttl(&env, &key);
        }
        extend_instance_ttl(&env);
    }

    pub fn bump_instance(env: Env) {
        extend_instance_ttl(&env);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use arbiter_common::{encode_fill_proof, encode_signed_nav_payload};
    use clearing_ledger::{ClearingLedgerContract, ClearingLedgerContractClient};
    use ed25519_dalek::{Signer, SigningKey};
    use messaging_adapter::{AdapterMode, MessagingAdapterContract, MessagingAdapterContractClient};
    use policy_passport::{PolicyConfig, PolicyPassportContract, PolicyPassportContractClient};
    use soroban_sdk::{
        testutils::{Address as _, Ledger as _},
        token::StellarAssetClient,
        vec, MuxedAddress,
    };
    use treasury_vault::{TreasuryVaultContract, TreasuryVaultContractClient};
    use yield_adapter_mock::{YieldAdapterMockContract, YieldAdapterMockContractClient};

    struct Fixture<'a> {
        env: Env,
        owner: Address,
        solver: Address,
        escrow: IntentEscrowContractClient<'a>,
        vault: TreasuryVaultContractClient<'a>,
        ledger: ClearingLedgerContractClient<'a>,
        policy: PolicyPassportContractClient<'a>,
    }

    fn setup() -> Fixture<'static> {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(10_000);

        let admin = Address::generate(&env);
        let operator = Address::generate(&env);
        let owner = Address::generate(&env);
        let solver = Address::generate(&env);
        let executor = Address::generate(&env);
        let gateway = Address::generate(&env);

        let sac = env.register_stellar_asset_contract_v2(admin.clone());
        let token_addr = sac.address();
        StellarAssetClient::new(&env, &token_addr).mint(&owner, &5_000_000_000);

        let policy_id = env.register(PolicyPassportContract, ());
        let vault_id = env.register(TreasuryVaultContract, ());
        let yield_id = env.register(YieldAdapterMockContract, ());
        let ledger_id = env.register(ClearingLedgerContract, ());
        let msg_id = env.register(MessagingAdapterContract, ());
        let escrow_id = env.register(IntentEscrowContract, ());

        let parity = ParityConfig {
            paused: false,
            per_tx_cap_7d: 5_000_000_000,
            rolling_window_cap_7d: 20_000_000_000,
            rolling_window_sec: 86_400,
        };

        let policy = PolicyPassportContractClient::new(&env, &policy_id);
        policy.init(&admin, &escrow_id);
        policy.set_oracle_public_key(&test_oracle_public_key(&env));
        policy.set_policy(
            &owner,
            &PolicyConfig {
                owner: owner.clone(),
                max_exposure_per_asset_7d: 10_000_000_000,
                max_trade_size_7d: 5_000_000_000,
                daily_volume_cap_7d: 10_000_000_000,
                max_slippage_bps: 100,
                max_peg_drift_bps: 50,
                max_oracle_age_sec: 300,
                hitl_threshold_7d: 4_000_000_000,
                approved_venues: vec![&env, String::from_str(&env, "uniswap-v3")],
                approved_issuers: vec![&env, String::from_str(&env, "backed")],
                approved_chains: vec![&env, String::from_str(&env, "base-sepolia")],
                approved_recipients: vec![&env, b32(&env, 0x33)],
                compliance_mode: arbiter_common::ComplianceMode::Permissionless,
                paused: false,
                updated_at_sec: 0,
            },
        );

        let vault = TreasuryVaultContractClient::new(&env, &vault_id);
        vault.init(&admin, &escrow_id, &token_addr, &parity);
        let yld = YieldAdapterMockContractClient::new(&env, &yield_id);
        yld.init(&admin, &vault_id, &token_addr);
        vault.set_yield_adapter(&yield_id);
        vault.deposit(&MuxedAddress::from(owner.clone()), &5_000_000_000);
        vault.park_idle_yield(&owner, &3_000_000_000);

        let ledger = ClearingLedgerContractClient::new(&env, &ledger_id);
        ledger.init(&admin, &escrow_id, &operator);

        let msg = MessagingAdapterContractClient::new(&env, &msg_id);
        msg.init(&admin, &escrow_id, &operator, &AdapterMode::Mock, &gateway);
        msg.set_allowed_router(
            &String::from_str(&env, "base-sepolia"),
            &String::from_str(&env, "0xrouter0001"),
        );

        let escrow = IntentEscrowContractClient::new(&env, &escrow_id);
        escrow.init(
            &admin,
            &operator,
            &DepsConfig {
                policy: policy_id.clone(),
                vault: vault_id.clone(),
                ledger: ledger_id.clone(),
                messaging: msg_id,
                direct_executor: executor,
                direct_executor_evm: b32(&env, 0x55),
                solver_router_evm: b32(&env, 0x77),
                dest_router_evm: b32(&env, 0x88),
            },
            &parity,
        );
        escrow.set_token_registration(
            &String::from_str(&env, "bAAPL"),
            &String::from_str(&env, "base-sepolia"),
            &b32(&env, 0x22),
            &6,
        );
        escrow.set_solver_registration(
            &String::from_str(&env, "solver-alpha"),
            &solver,
            &vec![&env, b32(&env, 0x44)],
        );

        // Extend lifetime via Box::leak strictly for unit test fixture ergonomics
        let env_ref = Box::leak(Box::new(env));
        Fixture {
            env: env_ref.clone(),
            owner,
            solver,
            escrow: IntentEscrowContractClient::new(env_ref, &escrow_id),
            vault: TreasuryVaultContractClient::new(env_ref, &vault_id),
            ledger: ClearingLedgerContractClient::new(env_ref, &ledger_id),
            policy: PolicyPassportContractClient::new(env_ref, &policy_id),
        }
    }

    extern crate std;
    use std::boxed::Box;

    fn b32(env: &Env, byte: u8) -> BytesN<32> {
        let mut arr = [0u8; 32];
        arr[12..].copy_from_slice(&[byte; 20]);
        BytesN::from_array(env, &arr)
    }

    fn test_signing_key() -> SigningKey {
        SigningKey::from_bytes(&[0x42u8; 32])
    }

    fn test_oracle_public_key(env: &Env) -> BytesN<32> {
        BytesN::from_array(env, &test_signing_key().verifying_key().to_bytes())
    }

    fn signed_nav(
        env: &Env,
        asset_id: &str,
        reference_price_7d: i128,
        spot_price_7d: i128,
        peg_drift_bps: u32,
        observed_at_sec: u64,
    ) -> SignedNavSnapshot {
        let mut nav = SignedNavSnapshot {
            asset_id: String::from_str(env, asset_id),
            reference_price_7d,
            spot_price_7d,
            peg_drift_bps,
            observed_at_sec,
            signature: BytesN::from_array(env, &[0u8; 64]),
        };
        let payload = encode_signed_nav_payload(env, &nav).unwrap();
        let mut bytes = std::vec![0u8; payload.len() as usize];
        payload.copy_into_slice(&mut bytes);
        let signature = test_signing_key().sign(&bytes).to_bytes();
        nav.signature = BytesN::from_array(env, &signature);
        nav
    }

    fn default_min_out(amount_7d: i128) -> i128 {
        let expected_out_7d = amount_7d * 10_000_000 / 2_000_000_000;
        let expected_out_raw = expected_out_7d / 10;
        expected_out_raw * (10_000 - 50 - DEFAULT_FEE_ALLOWANCE_BPS as i128) / 10_000
    }

    fn make_params(env: &Env, owner: &Address, id_byte: u8, amount_7d: i128) -> CreateIntentParams {
        CreateIntentParams {
            intent_id: BytesN::from_array(env, &[id_byte; 32]),
            owner: owner.clone(),
            caller: owner.clone(),
            dest_chain: String::from_str(env, "base-sepolia"),
            dest_recipient: b32(env, 0x33),
            asset_id: String::from_str(env, "bAAPL"),
            venue: String::from_str(env, "uniswap-v3"),
            issuer: String::from_str(env, "backed"),
            asset_provenance: AssetProvenance::Canonical,
            amount_in_7d: amount_7d,
            min_out_raw: default_min_out(amount_7d),
            max_slippage_bps: 50,
            route_hash: BytesN::from_array(env, &[9u8; 32]),
            auction_duration_sec: 30,
            ttl_sec: 300,
            nav: signed_nav(
                env,
                "bAAPL",
                2_000_000_000,
                2_000_200_000,
                10,
                env.ledger().timestamp(),
            ),
        }
    }

    fn valid_gear_a_proof(env: &Env, id: &BytesN<32>) -> FillProof {
        FillProof {
            intent_id: id.clone(),
            chain: String::from_str(env, "base-sepolia"),
            router: b32(env, 0x77),
            token: b32(env, 0x22),
            recipient: b32(env, 0x33),
            filler: b32(env, 0x44),
            amount_in_6d: 100_000_000,
            amount_out_raw: 1_050_000,
            filled_at_sec: env.ledger().timestamp(),
            nonce: 1,
        }
    }

    fn dispatched_gear_a(id_byte: u8) -> (Fixture<'static>, BytesN<32>) {
        let f = setup();
        let params = make_params(&f.env, &f.owner, id_byte, 1_000_000_000);
        let id = params.intent_id.clone();
        f.escrow.create_intent(&params);
        f.escrow.open_auction(&id);
        f.escrow.select_solver_and_dispatch(
            &id,
            &String::from_str(&f.env, "solver-alpha"),
            &1_050_000,
            &b32(&f.env, 0x44),
        );
        (f, id)
    }

    #[test]
    fn test_gear_a_happy_path_with_yield_unwind() {
        let f = setup();
        let params = make_params(&f.env, &f.owner, 1, 2_500_000_000);
        let id = params.intent_id.clone();

        f.escrow.create_intent(&params);
        assert_eq!(f.escrow.get_intent(&id).unwrap().state, SagaState::IntentCreated);
        assert_eq!(f.vault.balance(&MuxedAddress::from(f.owner.clone())), 0);

        f.escrow.open_auction(&id);
        f.escrow.select_solver_and_dispatch(
            &id,
            &String::from_str(&f.env, "solver-alpha"),
            &1_250_000,
            &b32(&f.env, 0x44),
        );

        let mut proof = valid_gear_a_proof(&f.env, &id);
        proof.amount_in_6d = 250_000_000;
        proof.amount_out_raw = 1_250_000;
        let payload = encode_fill_proof(&f.env, &proof).unwrap();
        f.escrow.settle_intent(&payload);

        assert_eq!(f.escrow.get_intent(&id).unwrap().state, SagaState::Settled);
        let rec = f.ledger.get_record(&id).unwrap();
        assert_eq!(rec.state, SagaState::Settled);
        assert_eq!(rec.realized_out_raw, 1_250_000);
        assert!(rec.has_fill_proof);
    }

    #[test]
    fn test_gear_b_timeout_and_refund_branch() {
        let f = setup();
        let params = make_params(&f.env, &f.owner, 2, 1_000_000_000);
        let id = params.intent_id.clone();

        f.escrow.create_intent(&params);
        f.escrow.open_auction(&id);

        // Auction closes with no beating solver -> Gear B fallback
        f.env.ledger().set_timestamp(10_040);
        f.escrow.dispatch_direct_route(&id);

        // fill_deadline passes but refund grace has not elapsed: timeout is still rejected
        f.env.ledger().set_timestamp(10_301);
        assert!(f.escrow.try_timeout_intent(&id).is_err());

        // After refund_deadline (fill_deadline + default 6h grace) timeout and refund proceed
        f.env.ledger().set_timestamp(10_300 + DEFAULT_REFUND_GRACE_SEC + 1);
        f.escrow.timeout_intent(&id);
        assert_eq!(f.escrow.get_intent(&id).unwrap().state, SagaState::TimedOut);

        let refunded = f.escrow.refund_intent(&id);
        assert_eq!(refunded, 1_000_000_000);
        assert_eq!(f.escrow.get_intent(&id).unwrap().state, SagaState::Refunded);
        assert_eq!(
            f.vault.balance(&MuxedAddress::from(f.owner.clone())),
            2_000_000_000
        );
        assert_eq!(f.ledger.get_record(&id).unwrap().state, SagaState::Refunded);
    }

    fn assert_pre_dispatch_refund(open_auction_first: bool) {
        let f = setup();
        let mut policy_cfg = f.policy.get_policy(&f.owner).unwrap();
        policy_cfg.max_exposure_per_asset_7d = 6_000_000_000;
        f.policy.set_policy(&f.owner, &policy_cfg);

        let params = make_params(&f.env, &f.owner, if open_auction_first { 11 } else { 10 }, 3_900_000_000);
        let id = params.intent_id.clone();
        f.escrow.create_intent(&params);
        if open_auction_first {
            f.escrow.open_auction(&id);
        }

        let intent_id = BytesN::from_array(&f.env, &[5u8; 32]);
        let terms_hash = BytesN::from_array(&f.env, &[0u8; 32]);
        let summary = IntentSummary {
            asset_id: String::from_str(&f.env, "bAAPL"),
            dest_chain: String::from_str(&f.env, "base-sepolia"),
            dest_recipient: b32(&f.env, 0x33),
            venue: String::from_str(&f.env, "uniswap-v3"),
            issuer: String::from_str(&f.env, "backed"),
            amount_in_7d: 3_900_000_000,
            min_out_raw: 1_000_000,
            max_slippage_bps: 50,
            terms_hash,
        };
        let nav = signed_nav(
            &f.env,
            "bAAPL",
            2_000_000_000,
            2_000_200_000,
            10,
            f.env.ledger().timestamp(),
        );
        let committed = f.policy.validate_intent(&f.owner, &f.owner, &intent_id, &summary, &nav);
        assert!(!committed.allowed);
        assert_eq!(committed.error_code, ArbiterError::ExposureCapExceeded as u32);

        assert!(f.escrow.try_refund_intent(&id).is_err());

        f.env.ledger().set_timestamp(10_301);
        let refunded = f.escrow.refund_intent(&id);
        assert_eq!(refunded, 3_900_000_000);
        assert_eq!(f.escrow.get_intent(&id).unwrap().state, SagaState::Refunded);
        assert_eq!(f.ledger.get_record(&id).unwrap().state, SagaState::Refunded);
        assert_eq!(f.vault.balance(&MuxedAddress::from(f.owner.clone())), 3_900_000_000);

        let released_nav = signed_nav(
            &f.env,
            "bAAPL",
            2_000_000_000,
            2_000_200_000,
            10,
            f.env.ledger().timestamp(),
        );
        let released = f.policy.validate_intent(&f.owner, &f.owner, &intent_id, &summary, &released_nav);
        assert!(released.allowed);
    }

    #[test]
    fn test_pre_dispatch_refund_from_intent_created_releases_commitment_and_ledger() {
        assert_pre_dispatch_refund(false);
    }

    #[test]
    fn test_pre_dispatch_refund_from_auction_open_releases_commitment_and_ledger() {
        assert_pre_dispatch_refund(true);
    }

    #[test]
    fn test_pre_dispatch_timeout_then_refund_from_intent_created() {
        let f = setup();
        let params = make_params(&f.env, &f.owner, 12, 1_000_000_000);
        let id = params.intent_id.clone();
        f.escrow.create_intent(&params);

        f.env.ledger().set_timestamp(10_301);
        f.escrow.timeout_intent(&id);
        assert_eq!(f.escrow.get_intent(&id).unwrap().state, SagaState::TimedOut);
        let refunded = f.escrow.refund_intent(&id);
        assert_eq!(refunded, 1_000_000_000);
        assert_eq!(f.escrow.get_intent(&id).unwrap().state, SagaState::Refunded);
    }

    #[test]
    fn test_select_solver_rejected_after_intent_deadline() {
        let f = setup();
        let mut params = make_params(&f.env, &f.owner, 13, 1_000_000_000);
        params.ttl_sec = 100;
        params.auction_duration_sec = 30;
        let id = params.intent_id.clone();
        f.escrow.create_intent(&params);
        f.escrow.open_auction(&id);

        f.env.ledger().set_timestamp(10_150);
        let res = f.escrow.try_select_solver_and_dispatch(
            &id,
            &String::from_str(&f.env, "solver-alpha"),
            &1_050_000,
            &b32(&f.env, 0x44),
        );
        assert!(res.is_err());
        assert_eq!(f.escrow.get_intent(&id).unwrap().state, SagaState::AuctionOpen);
    }

    #[test]
    fn test_dispatch_direct_route_rejected_after_intent_deadline() {
        let f = setup();
        let mut params = make_params(&f.env, &f.owner, 14, 1_000_000_000);
        params.ttl_sec = 100;
        params.auction_duration_sec = 30;
        let id = params.intent_id.clone();
        f.escrow.create_intent(&params);
        f.escrow.open_auction(&id);

        f.env.ledger().set_timestamp(10_150);
        let res = f.escrow.try_dispatch_direct_route(&id);
        assert!(res.is_err());
        assert_eq!(f.escrow.get_intent(&id).unwrap().state, SagaState::AuctionOpen);
    }

    #[test]
    fn test_hitl_gate_blocks_until_owner_approves() {
        let f = setup();
        let params = make_params(&f.env, &f.owner, 3, 4_500_000_000);
        let id = params.intent_id.clone();

        let res = f.escrow.try_create_intent(&params);
        assert!(res.is_err());

        // Correct terms hash: approval is consumed atomically with creation.
        let terms_hash = compute_terms_hash(
            &f.env,
            &f.owner,
            &params.asset_id,
            &params.dest_chain,
            &params.dest_recipient,
            &params.amount_in_7d,
            &params.min_out_raw,
            &params.ttl_sec,
            &params.auction_duration_sec,
        );
        f.policy.approve_hitl(&f.owner, &id, &terms_hash);
        f.escrow.create_intent(&params);
        assert_eq!(
            f.escrow.get_intent(&id).unwrap().state,
            SagaState::IntentCreated
        );

        // Consumed once: a new intent cannot reuse the same approval.
        let params2 = make_params(&f.env, &f.owner, 4, 4_500_000_000);
        assert!(f.escrow.try_create_intent(&params2).is_err());
        assert!(f.escrow.get_intent(&params2.intent_id).is_none());

        // Terms mismatch: a different amount hashes differently, so the stored approval
        // (bound to the first intent's terms) does not authorize the second intent.
        let params3 = make_params(&f.env, &f.owner, 5, 5_000_000_000);
        let id3 = params3.intent_id.clone();
        assert!(f.escrow.try_create_intent(&params3).is_err());
        assert!(f.escrow.get_intent(&id3).is_none());
    }

    #[test]
    fn test_create_intent_rejects_amount_not_divisible_by_ten() {
        let f = setup();
        let params = make_params(&f.env, &f.owner, 20, 1_000_000_001);
        let id = params.intent_id.clone();
        assert!(f.escrow.try_create_intent(&params).is_err());
        assert!(f.escrow.get_intent(&id).is_none());
    }

    #[test]
    fn test_settle_rejects_proof_field_mismatches() {
        let (f, id) = dispatched_gear_a(21);
        let base = valid_gear_a_proof(&f.env, &id);

        let mut wrong_router = base.clone();
        wrong_router.router = b32(&f.env, 0x88);
        let payload = encode_fill_proof(&f.env, &wrong_router).unwrap();
        assert!(f.escrow.try_settle_intent(&payload).is_err());

        let mut wrong_recipient = base.clone();
        wrong_recipient.recipient = b32(&f.env, 0x99);
        let payload = encode_fill_proof(&f.env, &wrong_recipient).unwrap();
        assert!(f.escrow.try_settle_intent(&payload).is_err());

        let mut wrong_filler = base.clone();
        wrong_filler.filler = b32(&f.env, 0x99);
        let payload = encode_fill_proof(&f.env, &wrong_filler).unwrap();
        assert!(f.escrow.try_settle_intent(&payload).is_err());

        let mut wrong_chain = base.clone();
        wrong_chain.chain = String::from_str(&f.env, "ethereum-sepolia");
        let payload = encode_fill_proof(&f.env, &wrong_chain).unwrap();
        assert!(f.escrow.try_settle_intent(&payload).is_err());

        let mut wrong_amount_in = base.clone();
        wrong_amount_in.amount_in_6d = 99_999_999;
        let payload = encode_fill_proof(&f.env, &wrong_amount_in).unwrap();
        assert!(f.escrow.try_settle_intent(&payload).is_err());

        let mut too_late = base.clone();
        too_late.filled_at_sec = 10_301;
        let payload = encode_fill_proof(&f.env, &too_late).unwrap();
        assert!(f.escrow.try_settle_intent(&payload).is_err());

        let mut low_out = base.clone();
        low_out.amount_out_raw = 496_249;
        let payload = encode_fill_proof(&f.env, &low_out).unwrap();
        assert!(f.escrow.try_settle_intent(&payload).is_err());

        let mut unknown_token = base.clone();
        unknown_token.token = b32(&f.env, 0x99);
        let payload = encode_fill_proof(&f.env, &unknown_token).unwrap();
        assert!(f.escrow.try_settle_intent(&payload).is_err());

        assert_eq!(
            f.escrow.get_intent(&id).unwrap().state,
            SagaState::LegDispatched
        );
    }

    #[test]
    fn test_direct_route_settles_only_with_dest_router_and_executor_filler() {
        let f = setup();
        let params = make_params(&f.env, &f.owner, 22, 1_000_000_000);
        let id = params.intent_id.clone();
        f.escrow.create_intent(&params);
        f.escrow.open_auction(&id);
        f.env.ledger().set_timestamp(10_040);
        f.escrow.dispatch_direct_route(&id);

        let proof = FillProof {
            intent_id: id.clone(),
            chain: String::from_str(&f.env, "base-sepolia"),
            router: b32(&f.env, 0x88),
            token: b32(&f.env, 0x22),
            recipient: b32(&f.env, 0x33),
            filler: b32(&f.env, 0x55),
            amount_in_6d: 100_000_000,
            amount_out_raw: 1_050_000,
            filled_at_sec: f.env.ledger().timestamp(),
            nonce: 1,
        };
        let payload = encode_fill_proof(&f.env, &proof).unwrap();
        f.escrow.settle_intent(&payload);
        assert_eq!(f.escrow.get_intent(&id).unwrap().state, SagaState::Settled);
        let rec = f.ledger.get_record(&id).unwrap();
        assert_eq!(rec.realized_out_7d, 10_500_000);
        assert_eq!(rec.fee_paid_7d, 0);
        assert_eq!(rec.dust_7d, 0);

        let f2 = setup();
        let p2 = make_params(&f2.env, &f2.owner, 23, 1_000_000_000);
        let id2 = p2.intent_id.clone();
        f2.escrow.create_intent(&p2);
        f2.escrow.open_auction(&id2);
        f2.env.ledger().set_timestamp(10_040);
        f2.escrow.dispatch_direct_route(&id2);
        let mut wrong_router = proof;
        wrong_router.intent_id = id2;
        wrong_router.router = b32(&f2.env, 0x77);
        let payload2 = encode_fill_proof(&f2.env, &wrong_router).unwrap();
        assert!(f2.escrow.try_settle_intent(&payload2).is_err());
    }

    #[test]
    fn test_refund_grace_default_admin_config_and_stored_deadlines() {
        let f = setup();
        assert_eq!(f.escrow.get_refund_grace(), DEFAULT_REFUND_GRACE_SEC);

        let params = make_params(&f.env, &f.owner, 24, 1_000_000_000);
        let id = params.intent_id.clone();
        f.escrow.create_intent(&params);
        let st = f.escrow.get_intent(&id).unwrap();
        assert_eq!(st.fill_deadline_sec, 10_300);
        assert_eq!(
            st.refund_deadline_sec,
            10_300 + DEFAULT_REFUND_GRACE_SEC
        );

        assert!(f.escrow.try_set_refund_grace(&899).is_err());
        f.escrow.set_refund_grace(&900);
        assert_eq!(f.escrow.get_refund_grace(), 900);

        // Existing intent keeps the grace that was configured when it was created.
        assert_eq!(
            f.escrow.get_intent(&id).unwrap().refund_deadline_sec,
            10_300 + DEFAULT_REFUND_GRACE_SEC
        );

        let params2 = make_params(&f.env, &f.owner, 25, 1_000_000_000);
        let id2 = params2.intent_id.clone();
        f.escrow.create_intent(&params2);
        assert_eq!(f.escrow.get_intent(&id2).unwrap().refund_deadline_sec, 10_300 + 900);

        f.escrow.set_refund_grace(&MAX_REFUND_GRACE_SEC);
        assert_eq!(f.escrow.get_refund_grace(), MAX_REFUND_GRACE_SEC);
        assert!(f
            .escrow
            .try_set_refund_grace(&(MAX_REFUND_GRACE_SEC + 1))
            .is_err());
        assert_eq!(f.escrow.get_refund_grace(), MAX_REFUND_GRACE_SEC);

        let params3 = make_params(&f.env, &f.owner, 34, 1_000_000_000);
        let id3 = params3.intent_id.clone();
        f.escrow.create_intent(&params3);
        assert_eq!(
            f.escrow.get_intent(&id3).unwrap().refund_deadline_sec,
            10_300 + MAX_REFUND_GRACE_SEC
        );
    }

    #[test]
    fn test_create_intent_bounds_ttl_and_auction_duration() {
        let f = setup();

        let mut zero_ttl = make_params(&f.env, &f.owner, 35, 1_000_000_000);
        zero_ttl.ttl_sec = 0;
        assert!(f.escrow.try_create_intent(&zero_ttl).is_err());

        let mut max_ttl_plus_one = make_params(&f.env, &f.owner, 36, 1_000_000_000);
        max_ttl_plus_one.ttl_sec = MAX_TTL_SEC + 1;
        max_ttl_plus_one.auction_duration_sec = 30;
        assert!(f.escrow.try_create_intent(&max_ttl_plus_one).is_err());

        let mut auction_over_ttl = make_params(&f.env, &f.owner, 37, 1_000_000_000);
        auction_over_ttl.ttl_sec = 100;
        auction_over_ttl.auction_duration_sec = 101;
        assert!(f.escrow.try_create_intent(&auction_over_ttl).is_err());

        let mut max_ttl = make_params(&f.env, &f.owner, 38, 1_000_000_000);
        max_ttl.ttl_sec = MAX_TTL_SEC;
        max_ttl.auction_duration_sec = MAX_TTL_SEC;
        let max_id = max_ttl.intent_id.clone();
        f.escrow.create_intent(&max_ttl);
        let state = f.escrow.get_intent(&max_id).unwrap();
        assert_eq!(state.fill_deadline_sec, 10_000 + MAX_TTL_SEC);
        assert_eq!(state.auction_deadline_sec, 10_000 + MAX_TTL_SEC);

        let mut auction_equals_ttl = make_params(&f.env, &f.owner, 39, 1_000_000_000);
        auction_equals_ttl.ttl_sec = 100;
        auction_equals_ttl.auction_duration_sec = 100;
        let equal_id = auction_equals_ttl.intent_id.clone();
        f.escrow.create_intent(&auction_equals_ttl);
        assert_eq!(f.escrow.get_intent(&equal_id).unwrap().fill_deadline_sec, 10_100);
        assert_eq!(
            f.escrow.get_intent(&equal_id).unwrap().auction_deadline_sec,
            10_100
        );
    }

    #[test]
    fn test_create_intent_min_out_bound_and_fee_allowance_cap() {
        let f = setup();
        assert_eq!(f.escrow.get_fee_allowance(), DEFAULT_FEE_ALLOWANCE_BPS);
        let mut below = make_params(&f.env, &f.owner, 60, 1_000_000_000);
        below.min_out_raw = 496_249;
        assert!(f.escrow.try_create_intent(&below).is_err());
        assert!(f.escrow.get_intent(&below.intent_id).is_none());

        let mut at_bound = make_params(&f.env, &f.owner, 61, 1_000_000_000);
        at_bound.min_out_raw = 496_250;
        f.escrow.create_intent(&at_bound);
        assert_eq!(
            f.escrow.get_intent(&at_bound.intent_id).unwrap().min_out_raw,
            496_250
        );

        assert!(f
            .escrow
            .try_set_fee_allowance(&(MAX_FEE_ALLOWANCE_BPS + 1))
            .is_err());
        assert!(f
            .escrow
            .try_set_fee_allowance_bps(&(MAX_FEE_ALLOWANCE_BPS + 1))
            .is_err());
        f.escrow.set_fee_allowance_bps(&MAX_FEE_ALLOWANCE_BPS);
        assert_eq!(f.escrow.get_fee_allowance(), MAX_FEE_ALLOWANCE_BPS);
        assert_eq!(f.escrow.get_fee_allowance_bps(), MAX_FEE_ALLOWANCE_BPS);

        let mut below_with_fee = make_params(&f.env, &f.owner, 62, 1_000_000_000);
        below_with_fee.min_out_raw = 492_499;
        assert!(f.escrow.try_create_intent(&below_with_fee).is_err());

        let mut at_with_fee = make_params(&f.env, &f.owner, 63, 1_000_000_000);
        at_with_fee.min_out_raw = 492_500;
        f.escrow.create_intent(&at_with_fee);

        f.escrow.set_fee_allowance(&DEFAULT_FEE_ALLOWANCE_BPS);
        f.escrow.set_token_registration(
            &String::from_str(&f.env, "bAAPL"),
            &String::from_str(&f.env, "base-sepolia"),
            &b32(&f.env, 0x22),
            &18,
        );
        let mut below_18 = make_params(&f.env, &f.owner, 64, 1_000_000_000);
        below_18.min_out_raw = 496_250_000_000_000_000 - 1;
        assert!(f.escrow.try_create_intent(&below_18).is_err());
        let mut at_18 = make_params(&f.env, &f.owner, 65, 1_000_000_000);
        at_18.min_out_raw = 496_250_000_000_000_000;
        f.escrow.create_intent(&at_18);
        assert_eq!(
            f.escrow.get_intent(&at_18.intent_id).unwrap().min_out_raw,
            496_250_000_000_000_000
        );
    }

    #[test]
    fn test_leg_dispatched_timeout_respects_refund_deadline() {
        let f = setup();
        let params = make_params(&f.env, &f.owner, 26, 1_000_000_000);
        let id = params.intent_id.clone();
        f.escrow.create_intent(&params);
        f.escrow.open_auction(&id);
        f.env.ledger().set_timestamp(10_040);
        f.escrow.dispatch_direct_route(&id);

        // During refund grace: timeout is rejected.
        f.env.ledger().set_timestamp(10_300);
        assert!(f.escrow.try_timeout_intent(&id).is_err());

        // Exactly at refund_deadline: still not timed out.
        f.env.ledger().set_timestamp(10_300 + DEFAULT_REFUND_GRACE_SEC);
        assert!(f.escrow.try_timeout_intent(&id).is_err());

        // One second after refund_deadline: timeout then refund.
        f.env.ledger().set_timestamp(10_300 + DEFAULT_REFUND_GRACE_SEC + 1);
        f.escrow.timeout_intent(&id);
        assert_eq!(f.escrow.get_intent(&id).unwrap().state, SagaState::TimedOut);

        let refunded = f.escrow.refund_intent(&id);
        assert_eq!(refunded, 1_000_000_000);
        assert_eq!(f.escrow.get_intent(&id).unwrap().state, SagaState::Refunded);
    }

    #[test]
    fn test_leg_dispatched_settles_on_time_proof_even_after_refund_deadline() {
        let f = setup();
        let params = make_params(&f.env, &f.owner, 27, 1_000_000_000);
        let id = params.intent_id.clone();
        f.escrow.create_intent(&params);
        f.escrow.open_auction(&id);
        f.env.ledger().set_timestamp(10_040);
        f.escrow.dispatch_direct_route(&id);

        // Advance past refund_deadline without timing out; an on-time fill proof still settles.
        f.env.ledger().set_timestamp(10_300 + DEFAULT_REFUND_GRACE_SEC + 1);
        let proof = FillProof {
            intent_id: id.clone(),
            chain: String::from_str(&f.env, "base-sepolia"),
            router: b32(&f.env, 0x88),
            token: b32(&f.env, 0x22),
            recipient: b32(&f.env, 0x33),
            filler: b32(&f.env, 0x55),
            amount_in_6d: 100_000_000,
            amount_out_raw: 1_050_000,
            filled_at_sec: 10_300, // exactly at fill_deadline
            nonce: 1,
        };
        let payload = encode_fill_proof(&f.env, &proof).unwrap();
        f.escrow.settle_intent(&payload);
        assert_eq!(f.escrow.get_intent(&id).unwrap().state, SagaState::Settled);
    }

    #[test]
    fn test_leg_dispatched_rejects_settle_after_timeout() {
        let f = setup();
        let params = make_params(&f.env, &f.owner, 28, 1_000_000_000);
        let id = params.intent_id.clone();
        f.escrow.create_intent(&params);
        f.escrow.open_auction(&id);
        f.env.ledger().set_timestamp(10_040);
        f.escrow.dispatch_direct_route(&id);

        f.env.ledger().set_timestamp(10_300 + DEFAULT_REFUND_GRACE_SEC + 1);
        f.escrow.timeout_intent(&id);

        let mut proof = valid_gear_a_proof(&f.env, &id);
        proof.filled_at_sec = 10_300;
        let payload = encode_fill_proof(&f.env, &proof).unwrap();
        assert!(f.escrow.try_settle_intent(&payload).is_err());
        assert_eq!(f.escrow.get_intent(&id).unwrap().state, SagaState::TimedOut);
    }

    #[test]
    fn test_leg_dispatched_rejects_fill_proof_after_fill_deadline() {
        let f = setup();
        let params = make_params(&f.env, &f.owner, 29, 1_000_000_000);
        let id = params.intent_id.clone();
        f.escrow.create_intent(&params);
        f.escrow.open_auction(&id);
        f.env.ledger().set_timestamp(10_040);
        f.escrow.dispatch_direct_route(&id);

        f.env.ledger().set_timestamp(10_301);
        let mut proof = valid_gear_a_proof(&f.env, &id);
        proof.filled_at_sec = 10_301;
        let payload = encode_fill_proof(&f.env, &proof).unwrap();
        assert!(f.escrow.try_settle_intent(&payload).is_err());
        assert_eq!(f.escrow.get_intent(&id).unwrap().state, SagaState::LegDispatched);
    }

    #[test]
    fn test_pre_dispatch_refund_and_timeout_use_fill_deadline_not_grace() {
        let f = setup();
        let params = make_params(&f.env, &f.owner, 30, 1_000_000_000);
        let params2 = make_params(&f.env, &f.owner, 31, 1_000_000_000);
        let id = params.intent_id.clone();
        let id2 = params2.intent_id.clone();
        f.escrow.create_intent(&params);
        f.escrow.create_intent(&params2);

        // Exactly at fill_deadline: pre-dispatch refund/timeout are still rejected.
        f.env.ledger().set_timestamp(10_300);
        assert!(f.escrow.try_refund_intent(&id).is_err());
        assert!(f.escrow.try_timeout_intent(&id2).is_err());

        // One second after fill_deadline: direct refund and timeout proceed without grace.
        f.env.ledger().set_timestamp(10_301);
        let refunded = f.escrow.refund_intent(&id);
        assert_eq!(refunded, 1_000_000_000);
        assert_eq!(f.escrow.get_intent(&id).unwrap().state, SagaState::Refunded);

        f.escrow.timeout_intent(&id2);
        assert_eq!(f.escrow.get_intent(&id2).unwrap().state, SagaState::TimedOut);
        let refunded2 = f.escrow.refund_intent(&id2);
        assert_eq!(refunded2, 1_000_000_000);
        assert_eq!(f.escrow.get_intent(&id2).unwrap().state, SagaState::Refunded);
    }

    #[test]
    fn test_dispatch_allowed_at_fill_deadline_and_rejected_after() {
        let f = setup();
        let mut params = make_params(&f.env, &f.owner, 32, 1_000_000_000);
        params.ttl_sec = 300;
        params.auction_duration_sec = 300;
        let id = params.intent_id.clone();
        f.escrow.create_intent(&params);
        f.escrow.open_auction(&id);

        // At fill_deadline (also the auction deadline boundary), dispatch succeeds.
        f.env.ledger().set_timestamp(10_300);
        assert!(f.escrow
            .try_select_solver_and_dispatch(
                &id,
                &String::from_str(&f.env, "solver-alpha"),
                &1_050_000,
                &b32(&f.env, 0x44),
            )
            .is_ok());
        assert_eq!(f.escrow.get_intent(&id).unwrap().state, SagaState::LegDispatched);

        let params2 = make_params(&f.env, &f.owner, 33, 1_000_000_000);
        let id2 = params2.intent_id.clone();
        f.escrow.create_intent(&params2);
        f.escrow.open_auction(&id2);

        // One second after fill_deadline, dispatch fails.
        f.env.ledger().set_timestamp(10_301);
        assert!(f.escrow.try_dispatch_direct_route(&id2).is_err());
        assert_eq!(f.escrow.get_intent(&id2).unwrap().state, SagaState::AuctionOpen);
    }

    #[test]
    fn test_create_intent_rejects_unregistered_asset_and_dest_chain() {
        let f = setup();
        let registered = f
            .escrow
            .get_token_registration(
                &String::from_str(&f.env, "bAAPL"),
                &String::from_str(&f.env, "base-sepolia"),
            )
            .unwrap();
        assert_eq!(registered.token, b32(&f.env, 0x22));
        assert_eq!(registered.decimals, 6);
        assert!(f
            .escrow
            .get_token_registration(
                &String::from_str(&f.env, "bCSPX"),
                &String::from_str(&f.env, "base-sepolia"),
            )
            .is_none());

        let mut unregistered_asset = make_params(&f.env, &f.owner, 40, 1_000_000_000);
        unregistered_asset.asset_id = String::from_str(&f.env, "bCSPX");
        assert!(f.escrow.try_create_intent(&unregistered_asset).is_err());
        assert!(f
            .escrow
            .get_intent(&unregistered_asset.intent_id)
            .is_none());

        let mut policy_cfg = f.policy.get_policy(&f.owner).unwrap();
        policy_cfg.approved_chains = vec![
            &f.env,
            String::from_str(&f.env, "base-sepolia"),
            String::from_str(&f.env, "ethereum-sepolia"),
        ];
        f.policy.set_policy(&f.owner, &policy_cfg);

        let mut unregistered_chain = make_params(&f.env, &f.owner, 41, 1_000_000_000);
        unregistered_chain.dest_chain = String::from_str(&f.env, "ethereum-sepolia");
        assert!(f.escrow.try_create_intent(&unregistered_chain).is_err());
        assert!(f
            .escrow
            .get_intent(&unregistered_chain.intent_id)
            .is_none());
    }

    #[test]
    fn test_settle_rejects_registered_but_wrong_token() {
        let (f, id) = dispatched_gear_a(42);
        f.escrow.set_token_registration(
            &String::from_str(&f.env, "bCSPX"),
            &String::from_str(&f.env, "base-sepolia"),
            &b32(&f.env, 0x66),
            &18,
        );

        let mut wrong = valid_gear_a_proof(&f.env, &id);
        wrong.token = b32(&f.env, 0x66);
        let payload = encode_fill_proof(&f.env, &wrong).unwrap();
        assert!(f.escrow.try_settle_intent(&payload).is_err());
        assert_eq!(
            f.escrow.get_intent(&id).unwrap().state,
            SagaState::LegDispatched
        );

        let valid = valid_gear_a_proof(&f.env, &id);
        let payload = encode_fill_proof(&f.env, &valid).unwrap();
        f.escrow.settle_intent(&payload);
        assert_eq!(f.escrow.get_intent(&id).unwrap().state, SagaState::Settled);
    }

    #[test]
    fn test_registry_change_after_creation_does_not_affect_existing_intent() {
        let f = setup();
        let params1 = make_params(&f.env, &f.owner, 43, 1_000_000_000);
        let id1 = params1.intent_id.clone();
        f.escrow.create_intent(&params1);
        let before = f.escrow.get_intent(&id1).unwrap();
        assert_eq!(before.dest_token, b32(&f.env, 0x22));
        assert_eq!(before.dest_token_decimals, 6);

        f.escrow.set_token_registration(
            &String::from_str(&f.env, "bAAPL"),
            &String::from_str(&f.env, "base-sepolia"),
            &b32(&f.env, 0x66),
            &18,
        );

        let unchanged = f.escrow.get_intent(&id1).unwrap();
        assert_eq!(unchanged.dest_token, b32(&f.env, 0x22));
        assert_eq!(unchanged.dest_token_decimals, 6);

        let mut params2 = make_params(&f.env, &f.owner, 44, 1_000_000_000);
        params2.min_out_raw = 496_250_000_000_000_000;
        let id2 = params2.intent_id.clone();
        f.escrow.create_intent(&params2);
        let after = f.escrow.get_intent(&id2).unwrap();
        assert_eq!(after.dest_token, b32(&f.env, 0x66));
        assert_eq!(after.dest_token_decimals, 18);

        f.escrow.open_auction(&id1);
        f.escrow.select_solver_and_dispatch(
            &id1,
            &String::from_str(&f.env, "solver-alpha"),
            &1_050_000,
            &b32(&f.env, 0x44),
        );
        let mut old_proof = valid_gear_a_proof(&f.env, &id1);
        old_proof.amount_in_6d = 100_000_000;
        let old_payload = encode_fill_proof(&f.env, &old_proof).unwrap();
        f.escrow.settle_intent(&old_payload);
        assert_eq!(f.ledger.get_record(&id1).unwrap().realized_out_7d, 10_500_000);

        f.escrow.open_auction(&id2);
        f.escrow.select_solver_and_dispatch(
            &id2,
            &String::from_str(&f.env, "solver-alpha"),
            &1_050_000_000_000_000_000,
            &b32(&f.env, 0x44),
        );

        let mut wrong_token = valid_gear_a_proof(&f.env, &id2);
        wrong_token.amount_in_6d = 100_000_000;
        wrong_token.amount_out_raw = 1_050_000_000_000_000_000;
        let wrong_payload = encode_fill_proof(&f.env, &wrong_token).unwrap();
        assert!(f.escrow.try_settle_intent(&wrong_payload).is_err());
        assert_eq!(
            f.escrow.get_intent(&id2).unwrap().state,
            SagaState::LegDispatched
        );

        let mut new_proof = wrong_token;
        new_proof.token = b32(&f.env, 0x66);
        new_proof.amount_out_raw = 1_050_000_000_000_000_000;
        let new_payload = encode_fill_proof(&f.env, &new_proof).unwrap();
        f.escrow.settle_intent(&new_payload);
        let rec = f.ledger.get_record(&id2).unwrap();
        assert_eq!(rec.state, SagaState::Settled);
        assert_eq!(rec.realized_out_7d, 10_500_000);
        assert_eq!(rec.dust_7d, 0);
    }

    #[test]
    fn test_select_solver_rejects_unlisted_filler() {
        let f = setup();
        let params = make_params(&f.env, &f.owner, 45, 1_000_000_000);
        let id = params.intent_id.clone();
        f.escrow.create_intent(&params);
        f.escrow.open_auction(&id);

        assert!(f
            .escrow
            .try_select_solver_and_dispatch(
                &id,
                &String::from_str(&f.env, "solver-alpha"),
                &1_050_000,
                &b32(&f.env, 0x56),
            )
            .is_err());
        assert!(f
            .escrow
            .try_select_solver_and_dispatch(
                &id,
                &String::from_str(&f.env, "solver-beta"),
                &1_050_000,
                &b32(&f.env, 0x44),
            )
            .is_err());
        assert_eq!(
            f.escrow.get_intent(&id).unwrap().state,
            SagaState::AuctionOpen
        );
    }

    #[test]
    fn test_dispatch_rejects_unregistered_solver_and_unallowed_filler() {
        let f = setup();
        let params = make_params(&f.env, &f.owner, 46, 1_000_000_000);
        let id = params.intent_id.clone();
        f.escrow.create_intent(&params);
        f.escrow.open_auction(&id);

        assert!(f
            .escrow
            .try_select_solver_and_dispatch(
                &id,
                &String::from_str(&f.env, "solver-ghost"),
                &1_050_000,
                &b32(&f.env, 0x44),
            )
            .is_err());
        assert_eq!(
            f.escrow.get_intent(&id).unwrap().state,
            SagaState::AuctionOpen
        );

        assert!(f
            .escrow
            .try_select_solver_and_dispatch(
                &id,
                &String::from_str(&f.env, "solver-alpha"),
                &1_050_000,
                &b32(&f.env, 0x56),
            )
            .is_err());
        assert_eq!(
            f.escrow.get_intent(&id).unwrap().state,
            SagaState::AuctionOpen
        );
    }

    #[test]
    fn test_payout_change_after_dispatch_does_not_affect_dispatched_intent() {
        let f = setup();
        let params = make_params(&f.env, &f.owner, 47, 1_000_000_000);
        let id = params.intent_id.clone();
        f.escrow.create_intent(&params);
        f.escrow.open_auction(&id);
        f.escrow.select_solver_and_dispatch(
            &id,
            &String::from_str(&f.env, "solver-alpha"),
            &1_050_000,
            &b32(&f.env, 0x44),
        );

        let before = f.escrow.get_intent(&id).unwrap();
        assert_eq!(before.settlement_recipient, f.solver);
        assert_eq!(before.expected_filler, b32(&f.env, 0x44));

        let new_payout = Address::generate(&f.env);
        f.escrow.set_solver_registration(
            &String::from_str(&f.env, "solver-alpha"),
            &new_payout,
            &vec![&f.env, b32(&f.env, 0x44)],
        );

        let unchanged = f.escrow.get_intent(&id).unwrap();
        assert_eq!(unchanged.settlement_recipient, f.solver);
        assert_eq!(unchanged.expected_filler, b32(&f.env, 0x44));

        let mut proof = valid_gear_a_proof(&f.env, &id);
        proof.amount_in_6d = 100_000_000;
        let payload = encode_fill_proof(&f.env, &proof).unwrap();
        f.escrow.settle_intent(&payload);
        assert_eq!(f.escrow.get_intent(&id).unwrap().state, SagaState::Settled);
        assert_eq!(f.ledger.get_record(&id).unwrap().realized_out_7d, 10_500_000);
    }

    #[test]
    fn test_delisted_token_blocks_creation_but_not_settlement() {
        let f = setup();
        let params1 = make_params(&f.env, &f.owner, 48, 1_000_000_000);
        let id1 = params1.intent_id.clone();
        f.escrow.create_intent(&params1);

        f.escrow
            .remove_token_registration(
                &String::from_str(&f.env, "bAAPL"),
                &String::from_str(&f.env, "base-sepolia"),
            );

        assert!(f
            .escrow
            .get_token_registration(
                &String::from_str(&f.env, "bAAPL"),
                &String::from_str(&f.env, "base-sepolia"),
            )
            .is_none());

        let params2 = make_params(&f.env, &f.owner, 49, 1_000_000_000);
        let id2 = params2.intent_id.clone();
        assert!(f.escrow.try_create_intent(&params2).is_err());
        assert!(f.escrow.get_intent(&id2).is_none());

        f.escrow.open_auction(&id1);
        f.escrow.select_solver_and_dispatch(
            &id1,
            &String::from_str(&f.env, "solver-alpha"),
            &1_050_000,
            &b32(&f.env, 0x44),
        );
        let mut proof = valid_gear_a_proof(&f.env, &id1);
        proof.amount_in_6d = 100_000_000;
        let payload = encode_fill_proof(&f.env, &proof).unwrap();
        f.escrow.settle_intent(&payload);
        assert_eq!(f.escrow.get_intent(&id1).unwrap().state, SagaState::Settled);
        assert_eq!(f.ledger.get_record(&id1).unwrap().realized_out_7d, 10_500_000);
    }

    #[test]
    fn test_filler_removed_after_dispatch_still_settles() {
        let f = setup();
        let params = make_params(&f.env, &f.owner, 50, 1_000_000_000);
        let id = params.intent_id.clone();
        f.escrow.create_intent(&params);
        f.escrow.open_auction(&id);

        // Dispatch with filler 0x44.
        f.escrow.select_solver_and_dispatch(
            &id,
            &String::from_str(&f.env, "solver-alpha"),
            &1_050_000,
            &b32(&f.env, 0x44),
        );

        let before = f.escrow.get_intent(&id).unwrap();
        assert_eq!(before.expected_filler, b32(&f.env, 0x44));
        assert_eq!(before.state, SagaState::LegDispatched);

        // Remove the filler from the solver's allowlist after dispatch.
        f.escrow.set_solver_registration(
            &String::from_str(&f.env, "solver-alpha"),
            &f.solver,
            &vec![&f.env], // no allowed fillers
        );

        // The already-dispatched intent still settles with the stored filler.
        let mut proof = valid_gear_a_proof(&f.env, &id);
        proof.amount_in_6d = 100_000_000;
        let payload = encode_fill_proof(&f.env, &proof).unwrap();
        f.escrow.settle_intent(&payload);
        assert_eq!(f.escrow.get_intent(&id).unwrap().state, SagaState::Settled);
        assert_eq!(f.ledger.get_record(&id).unwrap().realized_out_7d, 10_500_000);
    }

    #[test]
    fn test_compute_terms_hash_matches_shared_vector() {
        let env = Env::default();
        let owner = Address::from_string(&String::from_str(
            &env,
            "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
        ));
        let terms_hash = compute_terms_hash(
            &env,
            &owner,
            &String::from_str(&env, "bAAPL"),
            &String::from_str(&env, "base-sepolia"),
            &b32(&env, 0x33),
            &2_000_000_000,
            &1_000_000,
            &300,
            &30,
        );
        let expected_hex = "70834e5f4cf4cf114504e28400b189150dce2797ce9c1ea60c6d68e90e6a12f0";
        let mut expected_bytes = [0u8; 32];
        for i in 0..32 {
            expected_bytes[i] =
                u8::from_str_radix(&expected_hex[i * 2..i * 2 + 2], 16).unwrap();
        }
        let expected = BytesN::from_array(&env, &expected_bytes);
        assert_eq!(terms_hash, expected);
    }

    #[test]
    fn test_admin_can_rotate_evm_routers_and_rejects_non_canonical() {
        let f = setup();
        let next_solver_router = b32(&f.env, 0x88);
        let next_dest_router = b32(&f.env, 0x99);
        f.escrow.set_solver_router_evm(&next_solver_router);
        f.escrow.set_dest_router_evm(&next_dest_router);

        let stored: DepsConfig = f.env.as_contract(&f.escrow.address, || {
            f.env.storage().instance().get(&EscrowDataKey::Deps).unwrap()
        });
        assert_eq!(stored.solver_router_evm, next_solver_router);
        assert_eq!(stored.dest_router_evm, next_dest_router);

        let non_canonical = BytesN::from_array(&f.env, &[0xffu8; 32]);
        assert!(f.escrow.try_set_solver_router_evm(&non_canonical).is_err());
        assert!(f.escrow.try_set_dest_router_evm(&non_canonical).is_err());
    }

    #[test]
    fn test_permissioned_intent_consumes_compliance_attestation_once() {
        use ed25519_dalek::{Signer, SigningKey};
        use policy_passport::{encode_compliance_payload, SignedComplianceAttestation};

        let f = setup();
        let compliance_key = SigningKey::from_bytes(&[0x77u8; 32]);
        let compliance_pub = BytesN::from_array(&f.env, &compliance_key.verifying_key().to_bytes());
        f.policy.set_compliance_signer_key(&compliance_pub);

        let mut cfg = f.policy.get_policy(&f.owner).unwrap();
        cfg.compliance_mode = arbiter_common::ComplianceMode::Permissioned;
        f.policy.set_policy(&f.owner, &cfg);

        let params = make_params(&f.env, &f.owner, 50, 1_000_000_000);
        // Blocked without compliance attestation.
        assert!(f.escrow.try_create_intent(&params).is_err());

        let terms_hash = compute_terms_hash(
            &f.env,
            &params.owner,
            &params.asset_id,
            &params.dest_chain,
            &params.dest_recipient,
            &params.amount_in_7d,
            &params.min_out_raw,
            &params.ttl_sec,
            &params.auction_duration_sec,
        );
        let mut att = SignedComplianceAttestation {
            owner: f.owner.clone(),
            intent_id: params.intent_id.clone(),
            terms_hash: terms_hash.clone(),
            asset_id: params.asset_id.clone(),
            expires_at_sec: f.env.ledger().timestamp() + 300,
            signature: BytesN::from_array(&f.env, &[0u8; 64]),
        };
        let payload = encode_compliance_payload(&f.env, &att).unwrap();
        let mut bytes = std::vec![0u8; payload.len() as usize];
        payload.copy_into_slice(&mut bytes);
        att.signature = BytesN::from_array(&f.env, &compliance_key.sign(&bytes).to_bytes());

        f.policy.approve_compliance(&att);
        assert!(f.policy.is_compliance_approved(
            &f.owner,
            &params.intent_id,
            &terms_hash,
            &params.asset_id,
        ));

        f.escrow.create_intent(&params);
        // Single-use attestation is atomically consumed during create_intent.
        assert!(!f.policy.is_compliance_approved(
            &f.owner,
            &params.intent_id,
            &terms_hash,
            &params.asset_id,
        ));
    }
}
