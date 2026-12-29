#![no_std]

use arbiter_common::{
    decode_fill_proof, extend_instance_ttl, extend_persistent_ttl, ArbiterError, FillProof,
};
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

fn addresses_equal_ignore_ascii_case(a: &String, b: &String) -> bool {
    let a_bytes: Bytes = a.into();
    let b_bytes: Bytes = b.into();
    if a_bytes.len() != b_bytes.len() {
        return false;
    }
    for i in 0..a_bytes.len() {
        let x = a_bytes.get(i).unwrap_or(0);
        let y = b_bytes.get(i).unwrap_or(0);
        let x = if x >= b'A' && x <= b'Z' { x + 32 } else { x };
        let y = if y >= b'A' && y <= b'Z' { y + 32 } else { y };
        if x != y {
            return false;
        }
    }
    true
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
    AllowedSourceRouter(String), // chain_name -> router_address (hex, compared case-insensitively)
    ConsumedProof(BytesN<32>),   // intent_id -> proof payload_hash (replay guard)
    AxelarApproved(BytesN<32>),  // payload_hash -> ApprovalRecord (written ONLY after gateway CPI)
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AxelarApprovalRecord {
    pub source_chain: String,
    pub message_id: String,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct FillProofVerifiedEvent {
    #[topic]
    pub intent_id: BytesN<32>,
    pub chain: String,
    pub amount_out_raw: i128,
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
        if !addresses_equal_ignore_ascii_case(&source_address, &expected_router) {
            return Err(ArbiterError::InvalidProof);
        }

        let proof = decode_fill_proof(&env, &payload)?;
        if proof.chain != source_chain {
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
        if !addresses_equal_ignore_ascii_case(&source_address, &expected_router) {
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
        let record = AxelarApprovalRecord {
            source_chain: source_chain.clone(),
            message_id: message_id.clone(),
        };
        env.storage().persistent().set(&key, &record);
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

    /// Decode and consume a canonical 244-byte `FillProof` payload (prevents replays via
    /// Persistent storage and returns the decoded proof for escrow verification).
    /// - `AdapterMode::AxelarGmp`: requires a gateway-validated approval whose stored source chain
    ///   matches the decoded chain and whose hash matches `keccak256(payload)`.
    /// - `AdapterMode::Mock`: requires `operator.require_auth()` for unit tests / local dry-runs.
    pub fn verify_and_consume_proof(
        env: Env,
        payload: Bytes,
    ) -> Result<FillProof, ArbiterError> {
        let coordinator: Address = env
            .storage()
            .instance()
            .get(&MsgDataKey::Coordinator)
            .ok_or(ArbiterError::NotInitialized)?;
        coordinator.require_auth();

        let proof = decode_fill_proof(&env, &payload)?;
        let proof_key = MsgDataKey::ConsumedProof(proof.intent_id.clone());
        if env.storage().persistent().has(&proof_key) {
            return Err(ArbiterError::ReplayDetected);
        }

        let payload_hash: BytesN<32> = env.crypto().keccak256(&payload).into();
        let mode: AdapterMode = env
            .storage()
            .instance()
            .get(&MsgDataKey::Mode)
            .unwrap_or(AdapterMode::Mock);
        match mode {
            AdapterMode::AxelarGmp => {
                let approved_key = MsgDataKey::AxelarApproved(payload_hash.clone());
                let approval: AxelarApprovalRecord = env
                    .storage()
                    .persistent()
                    .get(&approved_key)
                    .ok_or(ArbiterError::InvalidProof)?;
                if approval.source_chain != proof.chain {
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

        if proof.amount_in_6d <= 0 || proof.amount_out_raw <= 0 {
            return Err(ArbiterError::InvalidProof);
        }

        env.storage()
            .persistent()
            .set(&proof_key, &payload_hash);
        extend_persistent_ttl(&env, &proof_key);
        extend_instance_ttl(&env);

        FillProofVerifiedEvent {
            intent_id: proof.intent_id.clone(),
            chain: proof.chain.clone(),
            amount_out_raw: proof.amount_out_raw,
            nonce: proof.nonce,
        }
        .publish(&env);
        Ok(proof)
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
    use arbiter_common::encode_fill_proof;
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

    const ROUTER: &str = "0x1111111111111111111111111111111111111111";

    fn bytes32_address(env: &Env, byte: u8) -> BytesN<32> {
        let mut arr = [0u8; 32];
        arr[12..].copy_from_slice(&[byte; 20]);
        BytesN::from_array(env, &arr)
    }

    fn canonical_proof(env: &Env, chain: &str) -> FillProof {
        FillProof {
            intent_id: BytesN::from_array(env, &[1u8; 32]),
            chain: String::from_str(env, chain),
            router: bytes32_address(env, 0x11),
            token: bytes32_address(env, 0x22),
            recipient: bytes32_address(env, 0x33),
            filler: bytes32_address(env, 0x44),
            amount_in_6d: 250_000_000,
            amount_out_raw: 1_050_000,
            filled_at_sec: 1_700_000_000,
            nonce: 7,
        }
    }

    fn setup<'a>(
        env: &'a Env,
        mode: AdapterMode,
    ) -> (
        MessagingAdapterContractClient<'a>,
        Address,
        Address,
        Address,
    ) {
        env.mock_all_auths();
        let admin = Address::generate(env);
        let coordinator = Address::generate(env);
        let operator = Address::generate(env);
        let gw_id = env.register(MockAxelarGateway, ());
        let adapter_id = env.register(MessagingAdapterContract, ());
        let client = MessagingAdapterContractClient::new(env, &adapter_id);
        client.init(&admin, &coordinator, &operator, &mode, &gw_id);
        (client, admin, coordinator, operator)
    }

    #[test]
    fn test_axelar_gateway_cpi_enforced() {
        let env = Env::default();
        let (client, _admin, _coordinator, _operator) = setup(&env, AdapterMode::AxelarGmp);
        client.set_allowed_router(
            &String::from_str(&env, "base-sepolia"),
            &String::from_str(&env, ROUTER),
        );

        let proof = canonical_proof(&env, "base-sepolia");
        let payload = encode_fill_proof(&env, &proof).unwrap();
        let payload_hash: BytesN<32> = env.crypto().keccak256(&payload).into();

        // Malformed payload is rejected before gateway validation.
        assert!(client
            .try_execute(
                &String::from_str(&env, "base-sepolia"),
                &String::from_str(&env, "valid-msg-1"),
                &String::from_str(&env, ROUTER),
                &Bytes::from_slice(&env, b"bad"),
            )
            .is_err());

        // Unapproved proof must fail in AxelarGmp mode.
        assert!(client.try_verify_and_consume_proof(&payload).is_err());

        // Rejected by Axelar Gateway.
        assert!(client
            .try_execute(
                &String::from_str(&env, "base-sepolia"),
                &String::from_str(&env, "forged-msg"),
                &String::from_str(&env, ROUTER),
                &payload,
            )
            .is_err());

        // Wrong source router is rejected.
        assert!(client
            .try_execute(
                &String::from_str(&env, "base-sepolia"),
                &String::from_str(&env, "valid-msg-1"),
                &String::from_str(&env, "0x9999999999999999999999999999999999999999"),
                &payload,
            )
            .is_err());

        // Approved by Axelar Gateway CPI -> succeeds and prevents replay.
        client.execute(
            &String::from_str(&env, "base-sepolia"),
            &String::from_str(&env, "valid-msg-1"),
            &String::from_str(&env, ROUTER),
            &payload,
        );
        assert!(client.is_payload_approved(&payload_hash));
        let decoded = client.verify_and_consume_proof(&payload);
        assert_eq!(decoded, proof);
        assert!(client.try_verify_and_consume_proof(&payload).is_err());
    }

    #[test]
    fn test_source_address_allowlist_is_case_insensitive() {
        let env = Env::default();
        let (client, _admin, _coordinator, _operator) = setup(&env, AdapterMode::AxelarGmp);
        let lower = "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd";
        let checksummed = "0xAbCdEfAbCdEfAbCdEfAbCdEfAbCdEfAbCdEfAbCd";
        client.set_allowed_router(
            &String::from_str(&env, "base-sepolia"),
            &String::from_str(&env, lower),
        );

        let proof = canonical_proof(&env, "base-sepolia");
        let payload = encode_fill_proof(&env, &proof).unwrap();
        let payload_hash: BytesN<32> = env.crypto().keccak256(&payload).into();

        client.execute(
            &String::from_str(&env, "base-sepolia"),
            &String::from_str(&env, "valid-msg-1"),
            &String::from_str(&env, checksummed),
            &payload,
        );
        assert!(client.is_payload_approved(&payload_hash));
    }

    #[test]
    fn test_approval_source_chain_must_match_decoded_chain() {
        let env = Env::default();
        let (client, _admin, _coordinator, _operator) = setup(&env, AdapterMode::AxelarGmp);
        client.set_allowed_router(
            &String::from_str(&env, "base-sepolia"),
            &String::from_str(&env, ROUTER),
        );
        client.set_allowed_router(
            &String::from_str(&env, "ethereum-sepolia"),
            &String::from_str(&env, ROUTER),
        );

        let proof = canonical_proof(&env, "base-sepolia");
        let payload = encode_fill_proof(&env, &proof).unwrap();
        let payload_hash: BytesN<32> = env.crypto().keccak256(&payload).into();

        // Approval recorded for a different source chain than the decoded payload chain.
        client.validate_axelar_approval(
            &String::from_str(&env, "ethereum-sepolia"),
            &String::from_str(&env, "valid-msg-1"),
            &String::from_str(&env, ROUTER),
            &payload_hash,
        );
        assert!(client.is_payload_approved(&payload_hash));
        assert!(client.try_verify_and_consume_proof(&payload).is_err());

        // `execute` also rejects a payload whose decoded chain differs from source_chain.
        assert!(client
            .try_execute(
                &String::from_str(&env, "ethereum-sepolia"),
                &String::from_str(&env, "valid-msg-1"),
                &String::from_str(&env, ROUTER),
                &payload,
            )
            .is_err());
    }

}
