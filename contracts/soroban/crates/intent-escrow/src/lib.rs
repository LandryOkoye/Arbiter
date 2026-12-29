#![no_std]

use arbiter_common::{
    extend_instance_ttl, extend_persistent_ttl, ArbiterError, AssetProvenance, ExecutionGear,
    FillProof, IntentSummary, NavSnapshot, ParityConfig, PolicyCheckResult, SagaState,
};
use soroban_sdk::{
    contract, contractclient, contractevent, contractimpl, contracttype, Address, BytesN, Env,
    String,
};

#[contractclient(name = "PolicyClient")]
pub trait PolicyInterface {
    fn validate_intent(
        env: Env,
        owner: Address,
        caller: Address,
        summary: IntentSummary,
        nav: NavSnapshot,
    ) -> PolicyCheckResult;
    fn is_hitl_approved(env: Env, owner: Address, intent_id: BytesN<32>) -> bool;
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
    fn verify_and_consume_proof(env: Env, proof: FillProof) -> Result<bool, ArbiterError>;
}

#[contracttype]
#[derive(Clone)]
pub struct IntentState {
    pub intent_id: BytesN<32>,
    pub owner: Address,
    pub caller: Address,
    pub dest_chain: String,
    pub dest_recipient: String,
    pub asset_id: String,
    pub amount_in_7d: i128,
    pub benchmark_price_7d: i128,
    pub min_out_raw: i128,
    pub max_slippage_bps: u32,
    pub state: SagaState,
    pub gear: ExecutionGear,
    pub settlement_recipient: Address,
    pub auction_deadline_sec: u64,
    pub deadline_sec: u64,
    pub created_at_sec: u64,
}

#[contracttype]
#[derive(Clone)]
pub struct CreateIntentParams {
    pub intent_id: BytesN<32>,
    pub owner: Address,
    pub caller: Address,
    pub dest_chain: String,
    pub dest_recipient: String,
    pub asset_id: String,
    pub venue: String,
    pub issuer: String,
    pub asset_provenance: AssetProvenance,
    pub amount_in_7d: i128,
    pub benchmark_price_7d: i128,
    pub min_out_raw: i128,
    pub max_slippage_bps: u32,
    pub route_hash: BytesN<32>,
    pub auction_duration_sec: u64,
    pub ttl_sec: u64,
    pub compliance_approved: bool,
    pub nav: NavSnapshot,
}

#[contracttype]
#[derive(Clone)]
pub struct DepsConfig {
    pub policy: Address,
    pub vault: Address,
    pub ledger: Address,
    pub messaging: Address,
    pub direct_executor: Address,
}

#[contracttype]
#[derive(Clone)]
pub enum EscrowDataKey {
    Admin,
    Operator,
    Deps,
    Parity,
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
    pub deadline_sec: u64,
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
        env.storage().instance().set(&EscrowDataKey::Admin, &admin);
        env.storage()
            .instance()
            .set(&EscrowDataKey::Operator, &operator);
        env.storage()
            .instance()
            .set(&EscrowDataKey::Deps, &deps_cfg);
        env.storage().instance().set(&EscrowDataKey::Parity, &parity);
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

    /// Step 1: Validate Policy & Risk Passport (incl. HITL), unwind idle yield if needed, lock USDC.
    pub fn create_intent(env: Env, params: CreateIntentParams) -> Result<(), ArbiterError> {
        params.caller.require_auth();
        let parity = Self::get_parity(env.clone())?;
        if parity.paused {
            return Err(ArbiterError::Paused);
        }
        if params.amount_in_7d <= 0 || params.min_out_raw <= 0 || params.ttl_sec == 0 {
            return Err(ArbiterError::InvalidAmount);
        }

        let key = EscrowDataKey::Intent(params.intent_id.clone());
        if env.storage().persistent().has(&key) {
            return Err(ArbiterError::DuplicateIntent);
        }

        let d = deps(&env)?;
        let policy = PolicyClient::new(&env, &d.policy);
        let check = policy.validate_intent(
            &params.owner,
            &params.caller,
            &IntentSummary {
                asset_id: params.asset_id.clone(),
                dest_chain: params.dest_chain.clone(),
                venue: params.venue,
                issuer: params.issuer,
                amount_in_7d: params.amount_in_7d,
                max_slippage_bps: params.max_slippage_bps,
                compliance_approved: params.compliance_approved,
            },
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
                _ => ArbiterError::Unauthorized,
            });
        }
        if check.requires_hitl && !policy.is_hitl_approved(&params.owner, &params.intent_id) {
            return Err(ArbiterError::HitlApprovalRequired);
        }

        let vault = VaultClient::new(&env, &d.vault);
        let unwound = vault.lock_escrow(&params.intent_id, &params.owner, &params.amount_in_7d);
        policy.record_commitment(&params.owner, &params.asset_id, &params.amount_in_7d);

        let now = env.ledger().timestamp();
        let state = IntentState {
            intent_id: params.intent_id.clone(),
            owner: params.owner.clone(),
            caller: params.caller,
            dest_chain: params.dest_chain.clone(),
            dest_recipient: params.dest_recipient,
            asset_id: params.asset_id.clone(),
            amount_in_7d: params.amount_in_7d,
            benchmark_price_7d: params.benchmark_price_7d,
            min_out_raw: params.min_out_raw,
            max_slippage_bps: params.max_slippage_bps,
            state: SagaState::IntentCreated,
            gear: ExecutionGear::DirectRoute,
            settlement_recipient: d.direct_executor.clone(),
            auction_deadline_sec: now.saturating_add(params.auction_duration_sec),
            deadline_sec: now.saturating_add(params.ttl_sec),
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
            benchmark_price_7d: params.benchmark_price_7d,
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
        solver_payout_addr: Address,
        solver_label: String,
        promised_out_raw: i128,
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
        if env.ledger().timestamp() > st.deadline_sec {
            return Err(ArbiterError::IntentExpired);
        }
        if promised_out_raw < st.min_out_raw {
            return Err(ArbiterError::BenchmarkNotBeaten);
        }

        st.state = SagaState::LegDispatched;
        st.gear = ExecutionGear::SolverAuction;
        st.settlement_recipient = solver_payout_addr;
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
            deadline_sec: st.deadline_sec,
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
        if env.ledger().timestamp() > st.deadline_sec {
            return Err(ArbiterError::IntentExpired);
        }

        let d = deps(&env)?;
        st.state = SagaState::LegDispatched;
        st.gear = ExecutionGear::DirectRoute;
        st.settlement_recipient = d.direct_executor.clone();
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
            deadline_sec: st.deadline_sec,
        }
        .publish(&env);
        Ok(())
    }

    /// Step 4: Verify cross-chain `FillProof`, enforce `min_out_raw`, release escrow (`LEG_DISPATCHED -> SETTLED`).
    pub fn settle_intent(env: Env, proof: FillProof) -> Result<(), ArbiterError> {
        let operator: Address = env
            .storage()
            .instance()
            .get(&EscrowDataKey::Operator)
            .ok_or(ArbiterError::NotInitialized)?;
        operator.require_auth();

        let key = EscrowDataKey::Intent(proof.intent_id.clone());
        let mut st: IntentState = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(ArbiterError::IntentNotFound)?;
        transition(st.state, SagaState::Settled)?;
        if env.ledger().timestamp() > st.deadline_sec {
            return Err(ArbiterError::IntentExpired);
        }
        if proof.amount_out_raw < st.min_out_raw {
            return Err(ArbiterError::SlippageExceeded);
        }

        let d = deps(&env)?;
        MessagingClient::new(&env, &d.messaging).verify_and_consume_proof(&proof);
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
            &proof.payload_hash,
            &proof.amount_out_raw,
            &proof.normalized_out_7d,
            &proof.fee_paid_7d,
            &proof.dust_7d,
        );
        extend_instance_ttl(&env);

        IntentSettledSagaEvent {
            intent_id: st.intent_id,
            realized_out_raw: proof.amount_out_raw,
            normalized_out_7d: proof.normalized_out_7d,
            dust_7d: proof.dust_7d,
        }
        .publish(&env);
        Ok(())
    }

    /// Timeout branch (permissionless after `deadline_sec`):
    /// `INTENT_CREATED | AUCTION_OPEN | LEG_DISPATCHED -> TIMED_OUT`.
    pub fn timeout_intent(env: Env, intent_id: BytesN<32>) -> Result<(), ArbiterError> {
        let key = EscrowDataKey::Intent(intent_id.clone());
        let mut st: IntentState = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(ArbiterError::IntentNotFound)?;
        transition(st.state, SagaState::TimedOut)?;
        if env.ledger().timestamp() <= st.deadline_sec {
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

    /// Refund branch (permissionless once `TIMED_OUT`, or directly after `deadline_sec`
    /// from pre-dispatch states `INTENT_CREATED | AUCTION_OPEN`).
    pub fn refund_intent(env: Env, intent_id: BytesN<32>) -> Result<i128, ArbiterError> {
        let key = EscrowDataKey::Intent(intent_id.clone());
        let mut st: IntentState = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(ArbiterError::IntentNotFound)?;
        if matches!(st.state, SagaState::IntentCreated | SagaState::AuctionOpen)
            && env.ledger().timestamp() <= st.deadline_sec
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
    use clearing_ledger::{ClearingLedgerContract, ClearingLedgerContractClient};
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
            },
            &parity,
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

    fn make_params(env: &Env, owner: &Address, id_byte: u8, amount_7d: i128) -> CreateIntentParams {
        CreateIntentParams {
            intent_id: BytesN::from_array(env, &[id_byte; 32]),
            owner: owner.clone(),
            caller: owner.clone(),
            dest_chain: String::from_str(env, "base-sepolia"),
            dest_recipient: String::from_str(env, "0xuser0001"),
            asset_id: String::from_str(env, "bAAPL"),
            venue: String::from_str(env, "uniswap-v3"),
            issuer: String::from_str(env, "backed"),
            asset_provenance: AssetProvenance::Canonical,
            amount_in_7d: amount_7d,
            benchmark_price_7d: 200_000_000,
            min_out_raw: 1_000_000,
            max_slippage_bps: 50,
            route_hash: BytesN::from_array(env, &[9u8; 32]),
            auction_duration_sec: 30,
            ttl_sec: 300,
            compliance_approved: false,
            nav: NavSnapshot {
                asset_id: String::from_str(env, "bAAPL"),
                reference_price_7d: 200_000_000,
                spot_price_7d: 200_200_000,
                peg_drift_bps: 10,
                observed_at_sec: env.ledger().timestamp(),
            },
        }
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
            &f.solver,
            &String::from_str(&f.env, "solver-alpha"),
            &1_050_000,
        );

        let proof = FillProof {
            intent_id: id.clone(),
            dest_chain: String::from_str(&f.env, "base-sepolia"),
            src_router: String::from_str(&f.env, "0xrouter0001"),
            token_out: String::from_str(&f.env, "0xbaapl"),
            amount_in_6d: 250_000_000,
            amount_out_raw: 1_050_000,
            normalized_out_7d: 10_500_000,
            dust_7d: 0,
            solver: String::from_str(&f.env, "solver-alpha"),
            fee_paid_7d: 500_000,
            filled_at_sec: f.env.ledger().timestamp(),
            nonce: 1,
            payload_hash: BytesN::from_array(&f.env, &[42u8; 32]),
        };
        f.escrow.settle_intent(&proof);

        assert_eq!(f.escrow.get_intent(&id).unwrap().state, SagaState::Settled);
        let rec = f.ledger.get_record(&id).unwrap();
        assert_eq!(rec.state, SagaState::Settled);
        assert_eq!(rec.realized_out_raw, 1_050_000);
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

        // Deadline passes without fill proof -> TIMED_OUT -> REFUNDED
        f.env.ledger().set_timestamp(10_350);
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

        let summary = IntentSummary {
            asset_id: String::from_str(&f.env, "bAAPL"),
            dest_chain: String::from_str(&f.env, "base-sepolia"),
            venue: String::from_str(&f.env, "uniswap-v3"),
            issuer: String::from_str(&f.env, "backed"),
            amount_in_7d: 3_900_000_000,
            max_slippage_bps: 50,
            compliance_approved: false,
        };
        let nav = NavSnapshot {
            asset_id: String::from_str(&f.env, "bAAPL"),
            reference_price_7d: 200_000_000,
            spot_price_7d: 200_200_000,
            peg_drift_bps: 10,
            observed_at_sec: f.env.ledger().timestamp(),
        };
        let committed = f.policy.validate_intent(&f.owner, &f.owner, &summary, &nav);
        assert!(!committed.allowed);
        assert_eq!(committed.error_code, ArbiterError::ExposureCapExceeded as u32);

        assert!(f.escrow.try_refund_intent(&id).is_err());

        f.env.ledger().set_timestamp(10_301);
        let refunded = f.escrow.refund_intent(&id);
        assert_eq!(refunded, 3_900_000_000);
        assert_eq!(f.escrow.get_intent(&id).unwrap().state, SagaState::Refunded);
        assert_eq!(f.ledger.get_record(&id).unwrap().state, SagaState::Refunded);
        assert_eq!(f.vault.balance(&MuxedAddress::from(f.owner.clone())), 3_900_000_000);

        let released_nav = NavSnapshot {
            observed_at_sec: f.env.ledger().timestamp(),
            ..nav
        };
        let released = f.policy.validate_intent(&f.owner, &f.owner, &summary, &released_nav);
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
        params.auction_duration_sec = 300;
        let id = params.intent_id.clone();
        f.escrow.create_intent(&params);
        f.escrow.open_auction(&id);

        f.env.ledger().set_timestamp(10_150);
        let res = f.escrow.try_select_solver_and_dispatch(
            &id,
            &f.solver,
            &String::from_str(&f.env, "solver-alpha"),
            &1_050_000,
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

        f.policy.approve_hitl(&f.owner, &id);
        f.escrow.create_intent(&params);
        assert_eq!(f.escrow.get_intent(&id).unwrap().state, SagaState::IntentCreated);
    }
}
