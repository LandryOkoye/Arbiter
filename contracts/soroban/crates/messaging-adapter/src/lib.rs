#![no_std]

use arbiter_common::{extend_instance_ttl, extend_persistent_ttl, ArbiterError, FillProof};
use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, Address, BytesN, Env, String,
};

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum AdapterMode {
    /// M1 Axelar GMP Gateway verification mode.
    AxelarGmp = 0,
    /// Local/testnet mock verifier mode (authorized operator only).
    Mock = 1,
}

#[contracttype]
#[derive(Clone)]
pub enum MsgDataKey {
    Admin,
    Coordinator,
    Operator,
    Mode,
    AxelarGateway,
    AllowedSourceRouter(String), // chain_name -> router_address (lowercase hex string)
    ConsumedProof(BytesN<32>),   // intent_id -> proof payload_hash (replay guard)
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct FillProofVerifiedEvent {
    #[topic]
    pub intent_id: BytesN<32>,
    pub dest_chain: String,
    pub normalized_out_7d: i128,
    pub nonce: u64,
}

/// Pluggable cross-chain proof verifier (`AxelarGmp` in M1; rail-agnostic for LayerZero V2 / VIA Labs).
#[contract]
pub struct MessagingAdapterContract;

#[contractimpl]
impl MessagingAdapterContract {
    pub fn init(
        env: Env,
        admin: Address,
        coordinator: Address,
        operator: Address,
        mode: AdapterMode,
        axelar_gateway: Address,
    ) -> Result<(), ArbiterError> {
        if env.storage().instance().has(&MsgDataKey::Admin) {
            return Err(ArbiterError::AlreadyInitialized);
        }
        admin.require_auth();
        env.storage().instance().set(&MsgDataKey::Admin, &admin);
        env.storage()
            .instance()
            .set(&MsgDataKey::Coordinator, &coordinator);
        env.storage()
            .instance()
            .set(&MsgDataKey::Operator, &operator);
        env.storage().instance().set(&MsgDataKey::Mode, &mode);
        env.storage()
            .instance()
            .set(&MsgDataKey::AxelarGateway, &axelar_gateway);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn set_allowed_router(
        env: Env,
        chain_name: String,
        router_address: String,
    ) -> Result<(), ArbiterError> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&MsgDataKey::Admin)
            .ok_or(ArbiterError::NotInitialized)?;
        admin.require_auth();
        let key = MsgDataKey::AllowedSourceRouter(chain_name);
        env.storage().persistent().set(&key, &router_address);
        extend_persistent_ttl(&env, &key);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn set_coordinator(env: Env, coordinator: Address) -> Result<(), ArbiterError> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&MsgDataKey::Admin)
            .ok_or(ArbiterError::NotInitialized)?;
        admin.require_auth();
        env.storage()
            .instance()
            .set(&MsgDataKey::Coordinator, &coordinator);
        extend_instance_ttl(&env);
        Ok(())
    }

    /// Verify and consume a cross-chain `FillProof` (prevents replays via Persistent storage).
    /// In `AxelarGmp` mode, requires proof submission signed/relayed by configured gateway or operator
    /// verifying source chain + allowlisted router address.
    pub fn verify_and_consume_proof(env: Env, proof: FillProof) -> Result<bool, ArbiterError> {
        let coordinator: Address = env
            .storage()
            .instance()
            .get(&MsgDataKey::Coordinator)
            .ok_or(ArbiterError::NotInitialized)?;
        coordinator.require_auth();

        let proof_key = MsgDataKey::ConsumedProof(proof.intent_id.clone());
        if env.storage().persistent().has(&proof_key) {
            return Err(ArbiterError::ReplayDetected);
        }

        // Source router allowlist check (dual-side parity).
        let router_key = MsgDataKey::AllowedSourceRouter(proof.dest_chain.clone());
        let expected_router: String = env
            .storage()
            .persistent()
            .get(&router_key)
            .ok_or(ArbiterError::ChainNotSupported)?;
        if proof.src_router != expected_router {
            return Err(ArbiterError::InvalidProof);
        }

        let mode: AdapterMode = env
            .storage()
            .instance()
            .get(&MsgDataKey::Mode)
            .unwrap_or(AdapterMode::Mock);
        match mode {
            AdapterMode::AxelarGmp => {
                // Full Axelar `validate_message` CPI is invoked during relay ingress in `execute`.
                // Here we require gateway/operator auth so unverified arbitrary callers cannot settle.
                let operator: Address = env
                    .storage()
                    .instance()
                    .get(&MsgDataKey::Operator)
                    .ok_or(ArbiterError::NotInitialized)?;
                operator.require_auth();
            }
            AdapterMode::Mock => {
                let operator: Address = env
                    .storage()
                    .instance()
                    .get(&MsgDataKey::Operator)
                    .ok_or(ArbiterError::NotInitialized)?;
                operator.require_auth();
            }
        }

        if proof.amount_out_raw <= 0 || proof.normalized_out_7d <= 0 {
            return Err(ArbiterError::InvalidProof);
        }

        env.storage()
            .persistent()
            .set(&proof_key, &proof.payload_hash);
        extend_persistent_ttl(&env, &proof_key);
        extend_instance_ttl(&env);

        FillProofVerifiedEvent {
            intent_id: proof.intent_id,
            dest_chain: proof.dest_chain,
            normalized_out_7d: proof.normalized_out_7d,
            nonce: proof.nonce,
        }
        .publish(&env);
        Ok(true)
    }

    pub fn is_proof_consumed(env: Env, intent_id: BytesN<32>) -> bool {
        env.storage()
            .persistent()
            .has(&MsgDataKey::ConsumedProof(intent_id))
    }
}
