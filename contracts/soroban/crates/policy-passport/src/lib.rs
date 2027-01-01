#![no_std]

use arbiter_common::{
    encode_signed_nav_payload, extend_instance_ttl, extend_persistent_ttl, extend_temp_ttl,
    ArbiterError, ComplianceMode, HitlRecord, IntentSummary, PolicyCheckResult,
    SignedNavSnapshot,
};
use soroban_sdk::{contract, contractevent, contractimpl, contracttype, Address, Bytes, BytesN, Env, String, Vec};

#[contracttype]
#[derive(Clone)]
pub struct PolicyConfig {
    pub owner: Address,
    pub max_exposure_per_asset_7d: i128,
    pub max_trade_size_7d: i128,
    pub daily_volume_cap_7d: i128,
    pub max_slippage_bps: u32,
    pub max_peg_drift_bps: u32,
    pub max_oracle_age_sec: u64,
    pub hitl_threshold_7d: i128,
    pub approved_venues: Vec<String>,
    pub approved_issuers: Vec<String>,
    pub approved_chains: Vec<String>,
    pub approved_recipients: Vec<BytesN<32>>,
    pub compliance_mode: ComplianceMode,
    pub paused: bool,
    pub updated_at_sec: u64,
}

#[contracttype]
#[derive(Clone)]
pub struct DailyVolume {
    pub window_start_sec: u64,
    pub spent_7d: i128,
}

#[contracttype]
#[derive(Clone)]
pub struct ComplianceRecord {
    pub terms_hash: BytesN<32>,
    pub asset_id: String,
    pub expires_at_sec: u64,
}

#[contracttype]
#[derive(Clone)]
pub struct SignedComplianceAttestation {
    pub owner: Address,
    pub intent_id: BytesN<32>,
    pub terms_hash: BytesN<32>,
    pub asset_id: String,
    pub expires_at_sec: u64,
    pub signature: BytesN<64>,
}

#[contracttype]
#[derive(Clone)]
pub enum PolicyDataKey {
    Admin,
    Coordinator,
    OraclePublicKey,
    ComplianceSignerKey,
    Policy(Address),
    Exposure(Address, String),
    DailyVol(Address),
    DelegatedAgent(Address, Address), // (owner, agent) -> expires_at_sec
    HitlApproval(Address, BytesN<32>), // Temporary: (owner, intent_id) -> terms hash
    ComplianceApproval(Address, BytesN<32>), // Temporary: (owner, intent_id) -> ComplianceRecord
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct PolicyUpdatedEvent {
    #[topic]
    pub owner: Address,
    pub max_trade_size_7d: i128,
    pub hitl_threshold_7d: i128,
    pub compliance_mode: ComplianceMode,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct HitlApprovedEvent {
    #[topic]
    pub owner: Address,
    #[topic]
    pub intent_id: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct ComplianceApprovedEvent {
    #[topic]
    pub owner: Address,
    #[topic]
    pub intent_id: BytesN<32>,
    pub asset_id: String,
    pub expires_at_sec: u64,
}

const MAX_ORACLE_AGE_SEC: u64 = 300;
const COMPLIANCE_MAGIC: &[u8; 4] = b"ARBC";

/// Canonical Ed25519 attestation payload binding M4 SEP-8 / AUTH_REQUIRED approval to exact intent terms:
/// magic "ARBC" || u8 owner_len || owner_utf8 || intent_id(32) || terms_hash(32) || u8 asset_len ||
/// asset_utf8 || u64 BE expires_at_sec.
pub fn encode_compliance_payload(
    env: &Env,
    attestation: &SignedComplianceAttestation,
) -> Result<Bytes, ArbiterError> {
    let owner_bytes = attestation.owner.to_string().to_bytes();
    let asset_bytes = attestation.asset_id.to_bytes();
    if owner_bytes.is_empty() || owner_bytes.len() > 128 || asset_bytes.is_empty() || asset_bytes.len() > 64 {
        return Err(ArbiterError::InvalidAmount);
    }
    let mut out = Bytes::new(env);
    out.extend_from_array(COMPLIANCE_MAGIC);
    out.push_back(owner_bytes.len() as u8);
    out.append(&owner_bytes);
    out.append(&Bytes::from_array(env, &attestation.intent_id.to_array()));
    out.append(&Bytes::from_array(env, &attestation.terms_hash.to_array()));
    out.push_back(asset_bytes.len() as u8);
    out.append(&asset_bytes);
    out.extend_from_array(&attestation.expires_at_sec.to_be_bytes());
    Ok(out)
}

#[contract]
pub struct PolicyPassportContract;

fn contains_str(list: &Vec<String>, item: &String) -> bool {
    if list.is_empty() {
        return true;
    }
    for v in list.iter() {
        if v == *item {
            return true;
        }
    }
    false
}

fn contains_bytes32(list: &Vec<BytesN<32>>, item: &BytesN<32>) -> bool {
    if list.is_empty() {
        return false;
    }
    for v in list.iter() {
        if v == *item {
            return true;
        }
    }
    false
}

#[contractimpl]
impl PolicyPassportContract {
    pub fn init(env: Env, admin: Address, coordinator: Address) -> Result<(), ArbiterError> {
        if env.storage().instance().has(&PolicyDataKey::Admin) {
            return Err(ArbiterError::AlreadyInitialized);
        }
        admin.require_auth();
        env.storage().instance().set(&PolicyDataKey::Admin, &admin);
        env.storage()
            .instance()
            .set(&PolicyDataKey::Coordinator, &coordinator);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn set_coordinator(env: Env, coordinator: Address) -> Result<(), ArbiterError> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&PolicyDataKey::Admin)
            .ok_or(ArbiterError::NotInitialized)?;
        admin.require_auth();
        env.storage()
            .instance()
            .set(&PolicyDataKey::Coordinator, &coordinator);
        extend_instance_ttl(&env);
        Ok(())
    }

    /// Admin configures the raw Ed25519 public key trusted for signed NAV snapshots.
    pub fn set_oracle_public_key(env: Env, oracle_public_key: BytesN<32>) -> Result<(), ArbiterError> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&PolicyDataKey::Admin)
            .ok_or(ArbiterError::NotInitialized)?;
        admin.require_auth();
        env.storage()
            .instance()
            .set(&PolicyDataKey::OraclePublicKey, &oracle_public_key);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn get_oracle_public_key(env: Env) -> Option<BytesN<32>> {
        env.storage().instance().get(&PolicyDataKey::OraclePublicKey)
    }

    /// Admin configures the raw Ed25519 public key trusted for M4 SEP-8 / AUTH_REQUIRED compliance attestations.
    pub fn set_compliance_signer_key(
        env: Env,
        signer_public_key: BytesN<32>,
    ) -> Result<(), ArbiterError> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&PolicyDataKey::Admin)
            .ok_or(ArbiterError::NotInitialized)?;
        admin.require_auth();
        env.storage()
            .instance()
            .set(&PolicyDataKey::ComplianceSignerKey, &signer_public_key);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn get_compliance_signer_key(env: Env) -> Option<BytesN<32>> {
        env.storage()
            .instance()
            .get(&PolicyDataKey::ComplianceSignerKey)
    }

    /// Records a single-use M4 compliance attestation (SEP-8 / AUTH_REQUIRED) signed by the trusted
    /// compliance signer. Permissionless to submit because the Ed25519 signature binds owner, intent_id,
    /// terms_hash, asset_id, and expiry.
    pub fn approve_compliance(
        env: Env,
        attestation: SignedComplianceAttestation,
    ) -> Result<(), ArbiterError> {
        let signer_key: BytesN<32> = env
            .storage()
            .instance()
            .get(&PolicyDataKey::ComplianceSignerKey)
            .ok_or(ArbiterError::ComplianceBlocked)?;
        if env.ledger().timestamp() > attestation.expires_at_sec {
            return Err(ArbiterError::IntentExpired);
        }
        let key = PolicyDataKey::ComplianceApproval(
            attestation.owner.clone(),
            attestation.intent_id.clone(),
        );
        if env.storage().temporary().has(&key) {
            return Err(ArbiterError::ReplayDetected);
        }
        let payload = encode_compliance_payload(&env, &attestation)?;
        env.crypto()
            .ed25519_verify(&signer_key, &payload, &attestation.signature);

        let record = ComplianceRecord {
            terms_hash: attestation.terms_hash,
            asset_id: attestation.asset_id.clone(),
            expires_at_sec: attestation.expires_at_sec,
        };
        env.storage().temporary().set(&key, &record);
        extend_temp_ttl(&env, &key);
        extend_instance_ttl(&env);

        ComplianceApprovedEvent {
            owner: attestation.owner,
            intent_id: attestation.intent_id,
            asset_id: attestation.asset_id,
            expires_at_sec: attestation.expires_at_sec,
        }
        .publish(&env);
        Ok(())
    }

    pub fn is_compliance_approved(
        env: Env,
        owner: Address,
        intent_id: BytesN<32>,
        terms_hash: BytesN<32>,
        asset_id: String,
    ) -> bool {
        let key = PolicyDataKey::ComplianceApproval(owner, intent_id);
        match env.storage().temporary().get::<_, ComplianceRecord>(&key) {
            Some(record) => {
                record.terms_hash == terms_hash
                    && record.asset_id == asset_id
                    && env.ledger().timestamp() <= record.expires_at_sec
            }
            None => false,
        }
    }

    /// Coordinator-only: consumes a single-use M4 compliance attestation after validation.
    pub fn consume_compliance(
        env: Env,
        owner: Address,
        intent_id: BytesN<32>,
        terms_hash: BytesN<32>,
        asset_id: String,
    ) -> Result<(), ArbiterError> {
        let coordinator: Address = env
            .storage()
            .instance()
            .get(&PolicyDataKey::Coordinator)
            .ok_or(ArbiterError::NotInitialized)?;
        coordinator.require_auth();
        let key = PolicyDataKey::ComplianceApproval(owner, intent_id);
        let record = env
            .storage()
            .temporary()
            .get::<_, ComplianceRecord>(&key)
            .ok_or(ArbiterError::ComplianceBlocked)?;
        if record.terms_hash != terms_hash || record.asset_id != asset_id {
            return Err(ArbiterError::ComplianceBlocked);
        }
        if env.ledger().timestamp() > record.expires_at_sec {
            return Err(ArbiterError::IntentExpired);
        }
        env.storage().temporary().remove(&key);
        extend_instance_ttl(&env);
        Ok(())
    }

    /// Create or update a user's reusable Policy & Risk Passport.
    pub fn set_policy(env: Env, owner: Address, mut config: PolicyConfig) -> Result<(), ArbiterError> {
        owner.require_auth();
        config.owner = owner.clone();
        config.updated_at_sec = env.ledger().timestamp();

        let key = PolicyDataKey::Policy(owner.clone());
        env.storage().persistent().set(&key, &config);
        extend_persistent_ttl(&env, &key);
        extend_instance_ttl(&env);

        PolicyUpdatedEvent {
            owner,
            max_trade_size_7d: config.max_trade_size_7d,
            hitl_threshold_7d: config.hitl_threshold_7d,
            compliance_mode: config.compliance_mode,
        }
        .publish(&env);
        Ok(())
    }

    /// Owner signs off on a specific intent terms hash. Stored temporarily and consumed once.
    /// Keyed by (owner, intent_id) so an approval from any other address never counts.
    pub fn approve_hitl(
        env: Env,
        owner: Address,
        intent_id: BytesN<32>,
        terms_hash: BytesN<32>,
    ) -> Result<(), ArbiterError> {
        owner.require_auth();
        let key = PolicyDataKey::HitlApproval(owner.clone(), intent_id.clone());
        if env.storage().temporary().has(&key) {
            return Err(ArbiterError::HitlAlreadyUsed);
        }
        env.storage()
            .temporary()
            .set(&key, &HitlRecord { terms_hash });
        extend_temp_ttl(&env, &key);
        extend_instance_ttl(&env);

        HitlApprovedEvent { owner, intent_id }.publish(&env);
        Ok(())
    }

    /// Read-only check that a HITL approval exists for the exact (owner, intent_id) and terms hash,
    /// and has not been consumed.
    pub fn is_hitl_approved(
        env: Env,
        owner: Address,
        intent_id: BytesN<32>,
        terms_hash: BytesN<32>,
    ) -> bool {
        let key = PolicyDataKey::HitlApproval(owner.clone(), intent_id.clone());
        match env.storage().temporary().get::<_, HitlRecord>(&key) {
            Some(record) => record.terms_hash == terms_hash,
            None => false,
        }
    }

    /// Consume a HITL approval once. Requires the coordinator's auth. Returns `HitlNotApproved`
    /// if missing or terms hash mismatch.
    pub fn consume_hitl(
        env: Env,
        owner: Address,
        intent_id: BytesN<32>,
        terms_hash: BytesN<32>,
    ) -> Result<(), ArbiterError> {
        let coordinator: Address = env
            .storage()
            .instance()
            .get(&PolicyDataKey::Coordinator)
            .ok_or(ArbiterError::NotInitialized)?;
        coordinator.require_auth();
        let key = PolicyDataKey::HitlApproval(owner.clone(), intent_id.clone());
        let record = env
            .storage()
            .temporary()
            .get::<_, HitlRecord>(&key)
            .ok_or(ArbiterError::HitlNotApproved)?;
        if record.terms_hash != terms_hash {
            return Err(ArbiterError::HitlTermsMismatch);
        }
        env.storage().temporary().remove(&key);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn get_policy(env: Env, owner: Address) -> Option<PolicyConfig> {
        let key = PolicyDataKey::Policy(owner);
        env.storage().persistent().get(&key)
    }

    /// Grant an external AI agent or bot scoped permission to act against `owner`'s passport.
    pub fn authorize_agent(
        env: Env,
        owner: Address,
        agent: Address,
        expires_at_sec: u64,
    ) -> Result<(), ArbiterError> {
        owner.require_auth();
        let key = PolicyDataKey::DelegatedAgent(owner, agent);
        env.storage().persistent().set(&key, &expires_at_sec);
        extend_persistent_ttl(&env, &key);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn revoke_agent(env: Env, owner: Address, agent: Address) -> Result<(), ArbiterError> {
        owner.require_auth();
        let key = PolicyDataKey::DelegatedAgent(owner, agent);
        env.storage().persistent().remove(&key);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn is_agent_authorized(env: Env, owner: Address, agent: Address) -> bool {
        if owner == agent {
            return true;
        }
        let key = PolicyDataKey::DelegatedAgent(owner, agent);
        if let Some(expires_at) = env.storage().persistent().get::<_, u64>(&key) {
            return env.ledger().timestamp() <= expires_at;
        }
        false
    }

    /// Public read-only validation callable by Arbiter AND external AI agents/bots.
    pub fn validate_intent(
        env: Env,
        owner: Address,
        caller: Address,
        intent_id: BytesN<32>,
        summary: IntentSummary,
        nav: SignedNavSnapshot,
    ) -> PolicyCheckResult {
        let policy_key = PolicyDataKey::Policy(owner.clone());
        let Some(policy) = env.storage().persistent().get::<_, PolicyConfig>(&policy_key) else {
            return PolicyCheckResult {
                allowed: false,
                requires_hitl: false,
                error_code: ArbiterError::Unauthorized as u32,
            };
        };

        let Some(oracle_public_key) = env
            .storage()
            .instance()
            .get::<_, BytesN<32>>(&PolicyDataKey::OraclePublicKey)
        else {
            return PolicyCheckResult {
                allowed: false,
                requires_hitl: false,
                error_code: ArbiterError::OracleNotConfigured as u32,
            };
        };
        if nav.asset_id != summary.asset_id {
            return PolicyCheckResult {
                allowed: false,
                requires_hitl: false,
                error_code: ArbiterError::OracleAssetMismatch as u32,
            };
        }
        let payload = match encode_signed_nav_payload(&env, &nav) {
            Ok(payload) => payload,
            Err(error) => {
                return PolicyCheckResult {
                    allowed: false,
                    requires_hitl: false,
                    error_code: error as u32,
                };
            }
        };
        // Soroban's ed25519_verify traps on an invalid signature, so forged or altered
        // snapshots fail the whole invocation (use try_* in tests).
        env.crypto()
            .ed25519_verify(&oracle_public_key, &payload, &nav.signature);

        if policy.paused {
            return PolicyCheckResult {
                allowed: false,
                requires_hitl: false,
                error_code: ArbiterError::Paused as u32,
            };
        }

        if caller != owner && !contains_bytes32(&policy.approved_recipients, &summary.dest_recipient) {
            return PolicyCheckResult {
                allowed: false,
                requires_hitl: false,
                error_code: ArbiterError::DestinationNotApproved as u32,
            };
        }

        if !Self::is_agent_authorized(env.clone(), owner.clone(), caller) {
            return PolicyCheckResult {
                allowed: false,
                requires_hitl: false,
                error_code: ArbiterError::Unauthorized as u32,
            };
        }

        if summary.amount_in_7d <= 0 {
            return PolicyCheckResult {
                allowed: false,
                requires_hitl: false,
                error_code: ArbiterError::InvalidAmount as u32,
            };
        }

        if policy.max_trade_size_7d > 0 && summary.amount_in_7d > policy.max_trade_size_7d {
            return PolicyCheckResult {
                allowed: false,
                requires_hitl: false,
                error_code: ArbiterError::RateLimitExceeded as u32,
            };
        }

        if summary.max_slippage_bps > policy.max_slippage_bps {
            return PolicyCheckResult {
                allowed: false,
                requires_hitl: false,
                error_code: ArbiterError::SlippageExceeded as u32,
            };
        }

        if !contains_str(&policy.approved_chains, &summary.dest_chain) {
            return PolicyCheckResult {
                allowed: false,
                requires_hitl: false,
                error_code: ArbiterError::ChainNotSupported as u32,
            };
        }

        if !contains_str(&policy.approved_venues, &summary.venue) {
            return PolicyCheckResult {
                allowed: false,
                requires_hitl: false,
                error_code: ArbiterError::VenueNotApproved as u32,
            };
        }

        if !contains_str(&policy.approved_issuers, &summary.issuer) {
            return PolicyCheckResult {
                allowed: false,
                requires_hitl: false,
                error_code: ArbiterError::IssuerNotApproved as u32,
            };
        }

        let now = env.ledger().timestamp();
        let effective_max_age = if policy.max_oracle_age_sec == 0
            || policy.max_oracle_age_sec > MAX_ORACLE_AGE_SEC
        {
            MAX_ORACLE_AGE_SEC
        } else {
            policy.max_oracle_age_sec
        };
        if nav.observed_at_sec > now
            || now.saturating_sub(nav.observed_at_sec) > effective_max_age
        {
            return PolicyCheckResult {
                allowed: false,
                requires_hitl: false,
                error_code: ArbiterError::StaleOracleSnapshot as u32,
            };
        }

        if nav.peg_drift_bps > policy.max_peg_drift_bps {
            return PolicyCheckResult {
                allowed: false,
                requires_hitl: false,
                error_code: ArbiterError::PegDriftExceeded as u32,
            };
        }

        // M4 Permissioned RWAs require a valid, unexpired compliance attestation (SEP-8 / AUTH_REQUIRED)
        // signed by the admin-configured ComplianceSignerKey and bound to the exact intent terms.
        if policy.compliance_mode == ComplianceMode::Permissioned
            && !Self::is_compliance_approved(
                env.clone(),
                owner.clone(),
                intent_id.clone(),
                summary.terms_hash.clone(),
                summary.asset_id.clone(),
            )
        {
            return PolicyCheckResult {
                allowed: false,
                requires_hitl: false,
                error_code: ArbiterError::ComplianceBlocked as u32,
            };
        }

        // Asset exposure check
        let exp_key = PolicyDataKey::Exposure(owner.clone(), summary.asset_id);
        let current_exp: i128 = env.storage().persistent().get(&exp_key).unwrap_or(0);
        if policy.max_exposure_per_asset_7d > 0 {
            let next_exp = match current_exp.checked_add(summary.amount_in_7d) {
                Some(v) => v,
                None => {
                    return PolicyCheckResult {
                        allowed: false,
                        requires_hitl: false,
                        error_code: ArbiterError::DecimalOverflow as u32,
                    };
                }
            };
            if next_exp > policy.max_exposure_per_asset_7d {
                return PolicyCheckResult {
                    allowed: false,
                    requires_hitl: false,
                    error_code: ArbiterError::ExposureCapExceeded as u32,
                };
            }
        }

        // Daily rolling volume check
        let vol_key = PolicyDataKey::DailyVol(owner.clone());
        let vol: DailyVolume = env.storage().persistent().get(&vol_key).unwrap_or(DailyVolume {
            window_start_sec: now,
            spent_7d: 0,
        });
        let base_spent = if now.saturating_sub(vol.window_start_sec) >= 86_400 {
            0
        } else {
            vol.spent_7d
        };
        if policy.daily_volume_cap_7d > 0 {
            let next_spent = match base_spent.checked_add(summary.amount_in_7d) {
                Some(v) => v,
                None => {
                    return PolicyCheckResult {
                        allowed: false,
                        requires_hitl: false,
                        error_code: ArbiterError::DecimalOverflow as u32,
                    };
                }
            };
            if next_spent > policy.daily_volume_cap_7d {
                return PolicyCheckResult {
                    allowed: false,
                    requires_hitl: false,
                    error_code: ArbiterError::RateLimitExceeded as u32,
                };
            }
        }

        let requires_hitl =
            policy.hitl_threshold_7d > 0 && summary.amount_in_7d >= policy.hitl_threshold_7d;

        if requires_hitl && !Self::is_hitl_approved(env.clone(), owner.clone(), intent_id, summary.terms_hash) {
            return PolicyCheckResult {
                allowed: false,
                requires_hitl: true,
                error_code: ArbiterError::HitlNotApproved as u32,
            };
        }

        PolicyCheckResult {
            allowed: true,
            requires_hitl,
            error_code: 0,
        }
    }

    /// Coordinator-only: commit exposure and daily volume when an intent is escrowed.
    pub fn record_commitment(
        env: Env,
        owner: Address,
        asset_id: String,
        amount_7d: i128,
    ) -> Result<(), ArbiterError> {
        let coordinator: Address = env
            .storage()
            .instance()
            .get(&PolicyDataKey::Coordinator)
            .ok_or(ArbiterError::NotInitialized)?;
        coordinator.require_auth();

        let exp_key = PolicyDataKey::Exposure(owner.clone(), asset_id);
        let current_exp: i128 = env.storage().persistent().get(&exp_key).unwrap_or(0);
        let next_exp = current_exp
            .checked_add(amount_7d)
            .ok_or(ArbiterError::DecimalOverflow)?;
        env.storage().persistent().set(&exp_key, &next_exp);
        extend_persistent_ttl(&env, &exp_key);

        let now = env.ledger().timestamp();
        let vol_key = PolicyDataKey::DailyVol(owner);
        let mut vol: DailyVolume = env.storage().persistent().get(&vol_key).unwrap_or(DailyVolume {
            window_start_sec: now,
            spent_7d: 0,
        });
        if now.saturating_sub(vol.window_start_sec) >= 86_400 {
            vol.window_start_sec = now;
            vol.spent_7d = 0;
        }
        vol.spent_7d = vol
            .spent_7d
            .checked_add(amount_7d)
            .ok_or(ArbiterError::DecimalOverflow)?;
        env.storage().persistent().set(&vol_key, &vol);
        extend_persistent_ttl(&env, &vol_key);
        extend_instance_ttl(&env);
        Ok(())
    }

    /// Coordinator-only: release exposure when an intent is refunded.
    pub fn release_commitment(
        env: Env,
        owner: Address,
        asset_id: String,
        amount_7d: i128,
    ) -> Result<(), ArbiterError> {
        let coordinator: Address = env
            .storage()
            .instance()
            .get(&PolicyDataKey::Coordinator)
            .ok_or(ArbiterError::NotInitialized)?;
        coordinator.require_auth();

        let exp_key = PolicyDataKey::Exposure(owner, asset_id);
        let current_exp: i128 = env.storage().persistent().get(&exp_key).unwrap_or(0);
        let next_exp = current_exp.saturating_sub(amount_7d);
        env.storage().persistent().set(&exp_key, &next_exp);
        extend_persistent_ttl(&env, &exp_key);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn bump_policy_ttl(env: Env, owner: Address) {
        let key = PolicyDataKey::Policy(owner);
        if env.storage().persistent().has(&key) {
            extend_persistent_ttl(&env, &key);
        }
        extend_instance_ttl(&env);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use arbiter_common::encode_signed_nav_payload;
    use ed25519_dalek::{Signer, SigningKey};
    use soroban_sdk::{
        testutils::{Address as _, Ledger as _},
        vec,
    };

    extern crate std;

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

    #[test]
    fn test_policy_guardrails_hitl_and_compliance() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(10_000);

        let id = env.register(PolicyPassportContract, ());
        let client = PolicyPassportContractClient::new(&env, &id);

        let admin = Address::generate(&env);
        let coordinator = Address::generate(&env);
        let owner = Address::generate(&env);
        let bot = Address::generate(&env);

        client.init(&admin, &coordinator);
        client.set_oracle_public_key(&test_oracle_public_key(&env));
        client.set_policy(
            &owner,
            &PolicyConfig {
                owner: owner.clone(),
                max_exposure_per_asset_7d: 10_000_000_000,
                max_trade_size_7d: 5_000_000_000,
                daily_volume_cap_7d: 8_000_000_000,
                max_slippage_bps: 100,
                max_peg_drift_bps: 50,
                max_oracle_age_sec: 300,
                hitl_threshold_7d: 2_000_000_000,
                approved_venues: vec![&env, String::from_str(&env, "uniswap-v3")],
                approved_issuers: vec![&env, String::from_str(&env, "backed")],
                approved_chains: vec![&env, String::from_str(&env, "base-sepolia")],
                approved_recipients: vec![&env, b32(&env, 0x33)],
                compliance_mode: ComplianceMode::Permissionless,
                paused: false,
                updated_at_sec: 0,
            },
        );

        let intent_id = BytesN::from_array(&env, &[7u8; 32]);
        let terms_hash = BytesN::from_array(&env, &[8u8; 32]);
        let summary = IntentSummary {
            asset_id: String::from_str(&env, "bAAPL"),
            dest_chain: String::from_str(&env, "base-sepolia"),
            dest_recipient: b32(&env, 0x33),
            venue: String::from_str(&env, "uniswap-v3"),
            issuer: String::from_str(&env, "backed"),
            amount_in_7d: 3_000_000_000,
            min_out_raw: 1_000_000,
            max_slippage_bps: 50,
            terms_hash: terms_hash.clone(),
        };
        let now = env.ledger().timestamp();
        let nav = signed_nav(
            &env,
            "bAAPL",
            2_000_000_000,
            2_004_000_000,
            20,
            now,
        );

        let summary_unapproved = IntentSummary {
            dest_recipient: b32(&env, 0x99),
            ..summary.clone()
        };
        let r_unauth = client.validate_intent(&owner, &bot, &intent_id, &summary_unapproved, &nav);
        assert!(!r_unauth.allowed);
        assert_eq!(r_unauth.error_code, ArbiterError::DestinationNotApproved as u32);

        // Authorized bot passes with an approved recipient and HITL required once approved
        client.authorize_agent(&owner, &bot, &(env.ledger().timestamp() + 3600));
        let summary_approved = IntentSummary {
            dest_recipient: b32(&env, 0x33),
            ..summary.clone()
        };
        client.approve_hitl(&owner, &intent_id, &terms_hash);
        let r_ok = client.validate_intent(&owner, &bot, &intent_id, &summary_approved, &nav);
        assert!(r_ok.allowed);
        assert!(r_ok.requires_hitl);

        // HITL approval is bound to the exact terms hash and usable once
        assert!(client.is_hitl_approved(&owner, &intent_id, &terms_hash));
        let wrong_hash = BytesN::from_array(&env, &[9u8; 32]);
        assert!(!client.is_hitl_approved(&owner, &intent_id, &wrong_hash));
        let consume_wrong = client.try_consume_hitl(&owner, &intent_id, &wrong_hash);
        assert!(consume_wrong.is_err());
        client.consume_hitl(&owner, &intent_id, &terms_hash);
        assert!(!client.is_hitl_approved(&owner, &intent_id, &terms_hash));
        assert!(client.try_consume_hitl(&owner, &intent_id, &terms_hash).is_err());

        // Consumed HITL makes validation fail even though all other checks pass
        let r_consumed = client.validate_intent(&owner, &bot, &intent_id, &summary_approved, &nav);
        assert!(!r_consumed.allowed);
        assert_eq!(r_consumed.error_code, ArbiterError::HitlNotApproved as u32);

        // Peg drift circuit breaker triggers from the signed snapshot
        let bad_nav = signed_nav(
            &env,
            "bAAPL",
            2_000_000_000,
            2_018_000_000,
            90,
            now,
        );
        let r_drift = client.validate_intent(&owner, &bot, &intent_id, &summary, &bad_nav);
        assert!(!r_drift.allowed);
        assert_eq!(r_drift.error_code, ArbiterError::PegDriftExceeded as u32);

        // Stale signed snapshot is rejected
        let stale_nav = signed_nav(
            &env,
            "bAAPL",
            2_000_000_000,
            2_004_000_000,
            20,
            now - 301,
        );
        let r_stale = client.validate_intent(&owner, &bot, &intent_id, &summary, &stale_nav);
        assert!(!r_stale.allowed);
        assert_eq!(r_stale.error_code, ArbiterError::StaleOracleSnapshot as u32);

        let future_nav = signed_nav(
            &env,
            "bAAPL",
            2_000_000_000,
            2_004_000_000,
            20,
            now + 1,
        );
        let r_future = client.validate_intent(&owner, &bot, &intent_id, &summary, &future_nav);
        assert!(!r_future.allowed);
        assert_eq!(r_future.error_code, ArbiterError::StaleOracleSnapshot as u32);

        let mut p_age = client.get_policy(&owner).unwrap();
        p_age.max_oracle_age_sec = 0;
        client.set_policy(&owner, &p_age);
        let r_disabled = client.validate_intent(&owner, &bot, &intent_id, &summary, &stale_nav);
        assert!(!r_disabled.allowed);
        assert_eq!(r_disabled.error_code, ArbiterError::StaleOracleSnapshot as u32);

        p_age.max_oracle_age_sec = 100;
        client.set_policy(&owner, &p_age);
        let tightened_nav = signed_nav(
            &env,
            "bAAPL",
            2_000_000_000,
            2_004_000_000,
            20,
            now - 101,
        );
        let r_tightened = client.validate_intent(&owner, &bot, &intent_id, &summary, &tightened_nav);
        assert!(!r_tightened.allowed);
        assert_eq!(r_tightened.error_code, ArbiterError::StaleOracleSnapshot as u32);

        p_age.max_oracle_age_sec = 600;
        client.set_policy(&owner, &p_age);
        let r_loosened = client.validate_intent(&owner, &bot, &intent_id, &summary, &stale_nav);
        assert!(!r_loosened.allowed);
        assert_eq!(r_loosened.error_code, ArbiterError::StaleOracleSnapshot as u32);
        p_age.max_oracle_age_sec = 300;
        client.set_policy(&owner, &p_age);

        // Asset mismatch is rejected even with a valid signature for another asset
        let other_asset_nav = signed_nav(
            &env,
            "bCSPX",
            5_800_000_000,
            5_811_600_000,
            20,
            now,
        );
        let r_mismatch = client.validate_intent(&owner, &bot, &intent_id, &summary, &other_asset_nav);
        assert!(!r_mismatch.allowed);
        assert_eq!(r_mismatch.error_code, ArbiterError::OracleAssetMismatch as u32);

        // Caller-altered price without re-signing fails signature verification
        let mut altered_nav = nav.clone();
        altered_nav.reference_price_7d = 1_000_000_000;
        assert!(client
            .try_validate_intent(&owner, &bot, &intent_id, &summary, &altered_nav)
            .is_err());

        // Forged signature fails verification
        let mut forged_nav = nav.clone();
        forged_nav.signature = BytesN::from_array(&env, &[0u8; 64]);
        assert!(client
            .try_validate_intent(&owner, &bot, &intent_id, &summary, &forged_nav)
            .is_err());

        // Permissioned mode is rejected in M1 regardless of caller flags
        let mut p = client.get_policy(&owner).unwrap();
        p.compliance_mode = ComplianceMode::Permissioned;
        client.set_policy(&owner, &p);
        let r_comp = client.validate_intent(&owner, &bot, &intent_id, &summary, &nav);
        assert!(!r_comp.allowed);
        assert_eq!(r_comp.error_code, ArbiterError::ComplianceBlocked as u32);
    }

    #[test]
    fn test_hitl_keyed_by_owner_and_intent() {
        let env = Env::default();
        env.mock_all_auths();

        let id = env.register(PolicyPassportContract, ());
        let client = PolicyPassportContractClient::new(&env, &id);

        let admin = Address::generate(&env);
        let coordinator = Address::generate(&env);
        let owner_a = Address::generate(&env);
        let owner_b = Address::generate(&env);

        client.init(&admin, &coordinator);
        client.set_policy(
            &owner_a,
            &PolicyConfig {
                owner: owner_a.clone(),
                max_exposure_per_asset_7d: 10_000_000_000,
                max_trade_size_7d: 5_000_000_000,
                daily_volume_cap_7d: 8_000_000_000,
                max_slippage_bps: 100,
                max_peg_drift_bps: 50,
                max_oracle_age_sec: 300,
                hitl_threshold_7d: 2_000_000_000,
                approved_venues: vec![&env, String::from_str(&env, "uniswap-v3")],
                approved_issuers: vec![&env, String::from_str(&env, "backed")],
                approved_chains: vec![&env, String::from_str(&env, "base-sepolia")],
                approved_recipients: vec![&env],
                compliance_mode: ComplianceMode::Permissionless,
                paused: false,
                updated_at_sec: 0,
            },
        );

        let intent_id = BytesN::from_array(&env, &[7u8; 32]);
        let terms_hash = BytesN::from_array(&env, &[8u8; 32]);

        // Owner A approves for intent X.
        client.approve_hitl(&owner_a, &intent_id, &terms_hash);
        assert!(client.is_hitl_approved(&owner_a, &intent_id, &terms_hash));

        // Owner B's key for the same intent does not count (keyed by owner + intent_id).
        assert!(!client.is_hitl_approved(&owner_b, &intent_id, &terms_hash));

        // Consume with owner A's key works (coordinator auth is enforced by the contract).
        client.consume_hitl(&owner_a, &intent_id, &terms_hash);
        assert!(!client.is_hitl_approved(&owner_a, &intent_id, &terms_hash));
    }

    fn signed_compliance(
        env: &Env,
        key: &SigningKey,
        owner: &Address,
        intent_id: &BytesN<32>,
        terms_hash: &BytesN<32>,
        asset_id: &str,
        expires_at_sec: u64,
    ) -> SignedComplianceAttestation {
        let mut att = SignedComplianceAttestation {
            owner: owner.clone(),
            intent_id: intent_id.clone(),
            terms_hash: terms_hash.clone(),
            asset_id: String::from_str(env, asset_id),
            expires_at_sec,
            signature: BytesN::from_array(env, &[0u8; 64]),
        };
        let payload = encode_compliance_payload(env, &att).unwrap();
        let mut bytes = std::vec![0u8; payload.len() as usize];
        payload.copy_into_slice(&mut bytes);
        let sig = key.sign(&bytes).to_bytes();
        att.signature = BytesN::from_array(env, &sig);
        att
    }

    #[test]
    fn test_permissioned_m4_compliance_attestation_lifecycle() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(10_000);

        let id = env.register(PolicyPassportContract, ());
        let client = PolicyPassportContractClient::new(&env, &id);

        let admin = Address::generate(&env);
        let coordinator = Address::generate(&env);
        let owner = Address::generate(&env);
        let compliance_key = SigningKey::from_bytes(&[0x77u8; 32]);
        let compliance_pub = BytesN::from_array(&env, &compliance_key.verifying_key().to_bytes());

        client.init(&admin, &coordinator);
        client.set_oracle_public_key(&test_oracle_public_key(&env));
        client.set_policy(
            &owner,
            &PolicyConfig {
                owner: owner.clone(),
                max_exposure_per_asset_7d: 10_000_000_000,
                max_trade_size_7d: 5_000_000_000,
                daily_volume_cap_7d: 8_000_000_000,
                max_slippage_bps: 100,
                max_peg_drift_bps: 50,
                max_oracle_age_sec: 300,
                hitl_threshold_7d: 10_000_000_000,
                approved_venues: vec![&env, String::from_str(&env, "mock-rwa")],
                approved_issuers: vec![&env, String::from_str(&env, "ondo")],
                approved_chains: vec![&env, String::from_str(&env, "base")],
                approved_recipients: vec![&env],
                compliance_mode: ComplianceMode::Permissioned,
                paused: false,
                updated_at_sec: 0,
            },
        );

        let intent_id = BytesN::from_array(&env, &[0x11u8; 32]);
        let terms_hash = BytesN::from_array(&env, &[0x22u8; 32]);
        let summary = IntentSummary {
            asset_id: String::from_str(&env, "USDY"),
            dest_chain: String::from_str(&env, "base"),
            dest_recipient: b32(&env, 0x33),
            venue: String::from_str(&env, "mock-rwa"),
            issuer: String::from_str(&env, "ondo"),
            amount_in_7d: 1_000_000_000,
            min_out_raw: 1_000_000,
            max_slippage_bps: 50,
            terms_hash: terms_hash.clone(),
        };
        let nav = signed_nav(&env, "USDY", 10_700_000, 10_700_000, 0, 10_000);

        // Fails before compliance signer is configured.
        let unconfigured = signed_compliance(&env, &compliance_key, &owner, &intent_id, &terms_hash, "USDY", 10_300);
        assert!(client.try_approve_compliance(&unconfigured).is_err());
        let blocked = client.validate_intent(&owner, &owner, &intent_id, &summary, &nav);
        assert!(!blocked.allowed);
        assert_eq!(blocked.error_code, ArbiterError::ComplianceBlocked as u32);

        client.set_compliance_signer_key(&compliance_pub);
        assert_eq!(client.get_compliance_signer_key(), Some(compliance_pub));

        // Rejects expired attestation and tampered signature/fields.
        let expired = signed_compliance(&env, &compliance_key, &owner, &intent_id, &terms_hash, "USDY", 9_999);
        assert!(client.try_approve_compliance(&expired).is_err());

        let mut tampered = unconfigured.clone();
        tampered.asset_id = String::from_str(&env, "bAAPL");
        assert!(client.try_approve_compliance(&tampered).is_err());

        // Valid attestation allows permissioned validation once, rejects replay, and fails after consume.
        client.approve_compliance(&unconfigured);
        assert!(client.try_approve_compliance(&unconfigured).is_err());
        assert!(!client.is_compliance_approved(&owner, &intent_id, &terms_hash, &String::from_str(&env, "bAAPL")));
        assert!(client.is_compliance_approved(&owner, &intent_id, &terms_hash, &String::from_str(&env, "USDY")));

        let ok = client.validate_intent(&owner, &owner, &intent_id, &summary, &nav);
        assert!(ok.allowed);
        assert_eq!(ok.error_code, 0);

        client.consume_compliance(&owner, &intent_id, &terms_hash, &String::from_str(&env, "USDY"));
        let after_consume = client.validate_intent(&owner, &owner, &intent_id, &summary, &nav);
        assert!(!after_consume.allowed);
        assert_eq!(after_consume.error_code, ArbiterError::ComplianceBlocked as u32);

        // Unconsumed approval also stops validating once expired.
        let intent_id_2 = BytesN::from_array(&env, &[0x44u8; 32]);
        let att2 = signed_compliance(&env, &compliance_key, &owner, &intent_id_2, &terms_hash, "USDY", 10_050);
        client.approve_compliance(&att2);
        env.ledger().set_timestamp(10_051);
        assert!(!client.is_compliance_approved(&owner, &intent_id_2, &terms_hash, &String::from_str(&env, "USDY")));
        assert!(client
            .try_consume_compliance(&owner, &intent_id_2, &terms_hash, &String::from_str(&env, "USDY"))
            .is_err());
    }
}
