#![no_std]

use arbiter_common::{
    extend_instance_ttl, extend_persistent_ttl, ArbiterError, AssetProvenance, CorporateActionKind,
    ExecutionGear, SagaState,
};
use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, Address, BytesN, Env, String,
};

#[contracttype]
#[derive(Clone)]
pub struct IntentRecord {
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

#[contracttype]
#[derive(Clone)]
pub struct CorporateActionRecord {
    pub action_id: BytesN<32>,
    pub asset_id: String,
    pub kind: CorporateActionKind,
    pub ratio_numerator: i128,
    pub ratio_denominator: i128,
    pub effective_at_sec: u64,
}

#[contracttype]
#[derive(Clone)]
pub enum LedgerDataKey {
    Admin,
    Coordinator,
    Operator,
    IntentRec(BytesN<32>),
    CorpAction(BytesN<32>),
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct LedgerIntentRecordedEvent {
    #[topic]
    pub intent_id: BytesN<32>,
    #[topic]
    pub owner: Address,
    pub amount_in_7d: i128,
    pub benchmark_price_7d: i128,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct LedgerStateUpdatedEvent {
    #[topic]
    pub intent_id: BytesN<32>,
    pub state: SagaState,
    pub realized_out_7d: i128,
    pub dust_7d: i128,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct CorporateActionRecordedEvent {
    #[topic]
    pub action_id: BytesN<32>,
    pub asset_id: String,
    pub kind: CorporateActionKind,
    pub ratio_numerator: i128,
    pub ratio_denominator: i128,
}

/// Immutable per-intent clearing audit trail + corporate actions ledger.
/// Stores one persistent entry per intent/action ID (zero unbounded arrays).
#[contract]
pub struct ClearingLedgerContract;

#[contractimpl]
impl ClearingLedgerContract {
    pub fn init(
        env: Env,
        admin: Address,
        coordinator: Address,
        operator: Address,
    ) -> Result<(), ArbiterError> {
        if env.storage().instance().has(&LedgerDataKey::Admin) {
            return Err(ArbiterError::AlreadyInitialized);
        }
        admin.require_auth();
        env.storage().instance().set(&LedgerDataKey::Admin, &admin);
        env.storage()
            .instance()
            .set(&LedgerDataKey::Coordinator, &coordinator);
        env.storage()
            .instance()
            .set(&LedgerDataKey::Operator, &operator);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn set_coordinator(env: Env, coordinator: Address) -> Result<(), ArbiterError> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&LedgerDataKey::Admin)
            .ok_or(ArbiterError::NotInitialized)?;
        admin.require_auth();
        env.storage()
            .instance()
            .set(&LedgerDataKey::Coordinator, &coordinator);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn record_intent(env: Env, record: IntentRecord) -> Result<(), ArbiterError> {
        let coordinator: Address = env
            .storage()
            .instance()
            .get(&LedgerDataKey::Coordinator)
            .ok_or(ArbiterError::NotInitialized)?;
        coordinator.require_auth();

        let key = LedgerDataKey::IntentRec(record.intent_id.clone());
        if env.storage().persistent().has(&key) {
            return Err(ArbiterError::DuplicateIntent);
        }
        env.storage().persistent().set(&key, &record);
        extend_persistent_ttl(&env, &key);
        extend_instance_ttl(&env);

        LedgerIntentRecordedEvent {
            intent_id: record.intent_id,
            owner: record.owner,
            amount_in_7d: record.amount_in_7d,
            benchmark_price_7d: record.benchmark_price_7d,
        }
        .publish(&env);
        Ok(())
    }

    pub fn mark_dispatched(
        env: Env,
        intent_id: BytesN<32>,
        gear: ExecutionGear,
        winning_solver: String,
    ) -> Result<(), ArbiterError> {
        let coordinator: Address = env
            .storage()
            .instance()
            .get(&LedgerDataKey::Coordinator)
            .ok_or(ArbiterError::NotInitialized)?;
        coordinator.require_auth();

        let key = LedgerDataKey::IntentRec(intent_id.clone());
        let mut rec: IntentRecord = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(ArbiterError::IntentNotFound)?;
        rec.state = SagaState::LegDispatched;
        rec.gear = gear;
        rec.winning_solver = winning_solver;
        rec.dispatched_at_sec = env.ledger().timestamp();
        env.storage().persistent().set(&key, &rec);
        extend_persistent_ttl(&env, &key);
        extend_instance_ttl(&env);

        LedgerStateUpdatedEvent {
            intent_id,
            state: rec.state,
            realized_out_7d: 0,
            dust_7d: 0,
        }
        .publish(&env);
        Ok(())
    }

    pub fn mark_settled(
        env: Env,
        intent_id: BytesN<32>,
        fill_proof_hash: BytesN<32>,
        realized_out_raw: i128,
        realized_out_7d: i128,
        fee_paid_7d: i128,
        dust_7d: i128,
    ) -> Result<(), ArbiterError> {
        let coordinator: Address = env
            .storage()
            .instance()
            .get(&LedgerDataKey::Coordinator)
            .ok_or(ArbiterError::NotInitialized)?;
        coordinator.require_auth();

        let key = LedgerDataKey::IntentRec(intent_id.clone());
        let mut rec: IntentRecord = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(ArbiterError::IntentNotFound)?;
        rec.state = SagaState::Settled;
        rec.fill_proof_hash = fill_proof_hash;
        rec.has_fill_proof = true;
        rec.realized_out_raw = realized_out_raw;
        rec.realized_out_7d = realized_out_7d;
        rec.fee_paid_7d = fee_paid_7d;
        rec.dust_7d = dust_7d;
        rec.finalized_at_sec = env.ledger().timestamp();
        env.storage().persistent().set(&key, &rec);
        extend_persistent_ttl(&env, &key);
        extend_instance_ttl(&env);

        LedgerStateUpdatedEvent {
            intent_id,
            state: rec.state,
            realized_out_7d,
            dust_7d,
        }
        .publish(&env);
        Ok(())
    }

    pub fn mark_state(
        env: Env,
        intent_id: BytesN<32>,
        state: SagaState,
    ) -> Result<(), ArbiterError> {
        let coordinator: Address = env
            .storage()
            .instance()
            .get(&LedgerDataKey::Coordinator)
            .ok_or(ArbiterError::NotInitialized)?;
        coordinator.require_auth();

        let key = LedgerDataKey::IntentRec(intent_id.clone());
        let mut rec: IntentRecord = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(ArbiterError::IntentNotFound)?;
        rec.state = state;
        if state == SagaState::Refunded {
            rec.finalized_at_sec = env.ledger().timestamp();
        }
        env.storage().persistent().set(&key, &rec);
        extend_persistent_ttl(&env, &key);
        extend_instance_ttl(&env);

        LedgerStateUpdatedEvent {
            intent_id,
            state,
            realized_out_7d: rec.realized_out_7d,
            dust_7d: rec.dust_7d,
        }
        .publish(&env);
        Ok(())
    }

    pub fn record_corporate_action(
        env: Env,
        action: CorporateActionRecord,
    ) -> Result<(), ArbiterError> {
        let operator: Address = env
            .storage()
            .instance()
            .get(&LedgerDataKey::Operator)
            .ok_or(ArbiterError::NotInitialized)?;
        operator.require_auth();

        if action.ratio_numerator <= 0 || action.ratio_denominator <= 0 {
            return Err(ArbiterError::InvalidAmount);
        }
        let key = LedgerDataKey::CorpAction(action.action_id.clone());
        if env.storage().persistent().has(&key) {
            return Err(ArbiterError::ReplayDetected);
        }
        env.storage().persistent().set(&key, &action);
        extend_persistent_ttl(&env, &key);
        extend_instance_ttl(&env);

        CorporateActionRecordedEvent {
            action_id: action.action_id,
            asset_id: action.asset_id,
            kind: action.kind,
            ratio_numerator: action.ratio_numerator,
            ratio_denominator: action.ratio_denominator,
        }
        .publish(&env);
        Ok(())
    }

    pub fn get_record(env: Env, intent_id: BytesN<32>) -> Option<IntentRecord> {
        env.storage()
            .persistent()
            .get(&LedgerDataKey::IntentRec(intent_id))
    }

    pub fn get_corporate_action(env: Env, action_id: BytesN<32>) -> Option<CorporateActionRecord> {
        env.storage()
            .persistent()
            .get(&LedgerDataKey::CorpAction(action_id))
    }

    pub fn bump_record_ttl(env: Env, intent_id: BytesN<32>) {
        let key = LedgerDataKey::IntentRec(intent_id);
        if env.storage().persistent().has(&key) {
            extend_persistent_ttl(&env, &key);
        }
        extend_instance_ttl(&env);
    }
}
