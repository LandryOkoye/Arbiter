#![no_std]

use arbiter_common::{extend_instance_ttl, extend_persistent_ttl, ArbiterError, FillProof};
use soroban_sdk::{
    contract, contractclient, contractevent, contractimpl, contracttype, Address, Bytes, BytesN,
    Env, String,
};

/// Minimal CPI client matching live Axelar GMP Stellar Gateway interface (`validate_message`).
/// Verified on Stellar Testnet (`CB2JYOOZPHO43R57TC5PXV22QICKIDC5NKRF62BZG2J6JYFUIQPIAYY3`).
#[contractclient(name = "AxelarGatewayClient")]
pub trait AxelarGatewayInterface {
    fn validate_message(
        env: Env,
        caller: Address,
        source_chain: String,
        message_id: String,
        source_address: String,
        payload_hash: BytesN<32>,
    ) -> bool;
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum AdapterMode {
    /// Strict Axelar GMP Gateway CPI mode — requires `validate_message` returning `true`.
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
    AxelarApproved(BytesN<32>),  // payload_hash -> message_id (written ONLY by gateway CPI)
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

#[contractevent]
#[derive(Clone, Debug)]
pub struct AxelarMessageValidatedEvent {
    #[topic]
    pub source_chain: String,
    #[topic]
    pub payload_hash: BytesN<32>,
    pub message_id: String,
    pub source_address: String,
}

/// Pluggable cross-chain proof verifier (`AxelarGmp` in M1 via live Gateway `validate_message` CPI;
/// rail-agnostic interface for LayerZero V2 / VIA Labs later).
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

    pub fn set_axelar_gateway(env: Env, axelar_gateway: Address) -> Result<(), ArbiterError> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&MsgDataKey::Admin)
            .ok_or(ArbiterError::NotInitialized)?;
        admin.require_auth();
        env.storage()
            .instance()
            .set(&MsgDataKey::AxelarGateway, &axelar_gateway);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn set_mode(env: Env, mode: AdapterMode) -> Result<(), ArbiterError> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&MsgDataKey::Admin)
            .ok_or(ArbiterError::NotInitialized)?;
        admin.require_auth();
        env.storage().instance().set(&MsgDataKey::Mode, &mode);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn get_mode(env: Env) -> AdapterMode {
        env.storage()
            .instance()
            .get(&MsgDataKey::Mode)
            .unwrap_or(AdapterMode::Mock)
    }

    pub fn get_axelar_gateway(env: Env) -> Option<Address> {
        env.storage().instance().get(&MsgDataKey::AxelarGateway)
    }

    /// Standard Axelar GMP relayer entrypoint.
    /// Computes `keccak256(payload)`, checks allowlisted source router, invokes the live Axelar
    /// Gateway `validate_message` CPI (which verifies validator threshold proof & marks executed),
    /// and records the approved `payload_hash` so `intent-escrow::settle_intent` can settle trustlessly.
    pub fn execute(
        env: Env,
        source_chain: String,
        message_id: String,
        source_address: String,
        payload: Bytes,
    ) -> Result<(), ArbiterError> {
        let router_key = MsgDataKey::AllowedSourceRouter(source_chain.clone());
        let expected_router: String = env
            .storage()
            .persistent()
            .get(&router_key)
            .ok_or(ArbiterError::ChainNotSupported)?;
        if source_address != expected_router {
            return Err(ArbiterError::InvalidProof);
        }

        let payload_hash: BytesN<32> = env.crypto().keccak256(&payload).into();
        Self::validate_and_record_approval(
            &env,
            source_chain,
            message_id,
            source_address,
            payload_hash,
        )
    }

    /// Direct approval validation for pre-hashed payloads (verifies against Axelar Gateway CPI).
    pub fn validate_axelar_approval(
        env: Env,
        source_chain: String,
        message_id: String,
        source_address: String,
        payload_hash: BytesN<32>,
    ) -> Result<(), ArbiterError> {
        let router_key = MsgDataKey::AllowedSourceRouter(source_chain.clone());
        let expected_router: String = env
            .storage()
            .persistent()
            .get(&router_key)
            .ok_or(ArbiterError::ChainNotSupported)?;
        if source_address != expected_router {
            return Err(ArbiterError::InvalidProof);
        }

        Self::validate_and_record_approval(
            &env,
            source_chain,
            message_id,
            source_address,
            payload_hash,
        )
    }

    fn validate_and_record_approval(
        env: &Env,
        source_chain: String,
        message_id: String,
        source_address: String,
        payload_hash: BytesN<32>,
    ) -> Result<(), ArbiterError> {
        let gateway: Address = env
            .storage()
            .instance()
            .get(&MsgDataKey::AxelarGateway)
            .ok_or(ArbiterError::NotInitialized)?;

        let approved = AxelarGatewayClient::new(env, &gateway).validate_message(
            &env.current_contract_address(),
            &source_chain,
            &message_id,
            &source_address,
            &payload_hash,
        );
        if !approved {
            return Err(ArbiterError::InvalidProof);
        }

        let key = MsgDataKey::AxelarApproved(payload_hash.clone());
        env.storage().persistent().set(&key, &message_id);
        extend_persistent_ttl(env, &key);
        extend_instance_ttl(env);

        AxelarMessageValidatedEvent {
            source_chain,
            payload_hash,
            message_id,
            source_address,
        }
        .publish(env);
        Ok(())
    }

    /// Verify and consume a cross-chain `FillProof` (prevents replays via Persistent storage).
    /// - `AdapterMode::AxelarGmp`: requires `payload_hash` to have been validated via Axelar
    ///   Gateway `validate_message` CPI (zero operator trust).
    /// - `AdapterMode::Mock`: requires `operator.require_auth()` for unit tests / local dry-runs.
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
                let approved_key = MsgDataKey::AxelarApproved(proof.payload_hash.clone());
                if !env.storage().persistent().has(&approved_key) {
                    return Err(ArbiterError::InvalidProof);
                }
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

    pub fn is_payload_approved(env: Env, payload_hash: BytesN<32>) -> bool {
        env.storage()
            .persistent()
            .has(&MsgDataKey::AxelarApproved(payload_hash))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::testutils::Address as _;

    #[contract]
    pub struct MockAxelarGateway;

    #[contractimpl]
    impl MockAxelarGateway {
        pub fn validate_message(
            _env: Env,
            _caller: Address,
            _source_chain: String,
            message_id: String,
            _source_address: String,
            _payload_hash: BytesN<32>,
        ) -> bool {
            message_id == String::from_str(&_env, "valid-msg-1")
        }
    }

    #[test]
    fn test_axelar_gateway_cpi_enforced() {
        let env = Env::default();
        env.mock_all_auths();

        let admin = Address::generate(&env);
        let coordinator = Address::generate(&env);
        let operator = Address::generate(&env);
        let gw_id = env.register(MockAxelarGateway, ());
        let adapter_id = env.register(MessagingAdapterContract, ());
        let client = MessagingAdapterContractClient::new(&env, &adapter_id);

        client.init(
            &admin,
            &coordinator,
            &operator,
            &AdapterMode::AxelarGmp,
            &gw_id,
        );
        client.set_allowed_router(
            &String::from_str(&env, "base-sepolia"),
            &String::from_str(&env, "0xrouter0001"),
        );

        let payload = Bytes::from_slice(&env, b"fill-proof-bytes");
        let payload_hash: BytesN<32> = env.crypto().keccak256(&payload).into();

        let proof = FillProof {
            intent_id: BytesN::from_array(&env, &[1u8; 32]),
            dest_chain: String::from_str(&env, "base-sepolia"),
            src_router: String::from_str(&env, "0xrouter0001"),
            token_out: String::from_str(&env, "0xbaapl"),
            amount_in_6d: 250_000_000,
            amount_out_raw: 1_000_000,
            normalized_out_7d: 10_000_000,
            dust_7d: 0,
            solver: String::from_str(&env, "solver-alpha"),
            fee_paid_7d: 0,
            filled_at_sec: 100,
            nonce: 1,
            payload_hash: payload_hash.clone(),
        };

        // Unapproved proof must fail in AxelarGmp mode
        assert!(client.try_verify_and_consume_proof(&proof).is_err());

        // Rejected by Axelar Gateway
        assert!(client
            .try_execute(
                &String::from_str(&env, "base-sepolia"),
                &String::from_str(&env, "forged-msg"),
                &String::from_str(&env, "0xrouter0001"),
                &payload,
            )
            .is_err());

        // Approved by Axelar Gateway CPI -> succeeds and prevents replay
        client.execute(
            &String::from_str(&env, "base-sepolia"),
            &String::from_str(&env, "valid-msg-1"),
            &String::from_str(&env, "0xrouter0001"),
            &payload,
        );
        assert!(client.is_payload_approved(&payload_hash));
        assert!(client.verify_and_consume_proof(&proof));
        assert!(client.try_verify_and_consume_proof(&proof).is_err());
    }
}
