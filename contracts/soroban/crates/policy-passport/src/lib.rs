#![no_std]

use arbiter_common::{
    extend_instance_ttl, extend_persistent_ttl, extend_temp_ttl, ArbiterError, ComplianceMode,
    HitlRecord, IntentSummary, NavSnapshot, PolicyCheckResult,
};
use soroban_sdk::{contract, contractevent, contractimpl, contracttype, Address, BytesN, Env, String, Vec};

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
pub enum PolicyDataKey {
    Admin,
    Coordinator,
    Policy(Address),
    Exposure(Address, String),
    DailyVol(Address),
    DelegatedAgent(Address, Address), // (owner, agent) -> expires_at_sec
    HitlApproval(Address, BytesN<32>), // Temporary: (owner, intent_id) -> terms hash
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
        nav: NavSnapshot,
    ) -> PolicyCheckResult {
        let policy_key = PolicyDataKey::Policy(owner.clone());
        let Some(policy) = env.storage().persistent().get::<_, PolicyConfig>(&policy_key) else {
            return PolicyCheckResult {
                allowed: false,
                requires_hitl: false,
                error_code: ArbiterError::Unauthorized as u32,
            };
        };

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
        if policy.max_oracle_age_sec > 0
            && now.saturating_sub(nav.observed_at_sec) > policy.max_oracle_age_sec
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

        // Phase 4 compliance hook (Permissioned RWAs: AUTH_REQUIRED / SEP-8)
        if policy.compliance_mode == ComplianceMode::Permissioned && !summary.compliance_approved {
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
    use soroban_sdk::{testutils::Address as _, vec};

    fn b32(env: &Env, byte: u8) -> BytesN<32> {
        let mut arr = [0u8; 32];
        arr[12..].copy_from_slice(&[byte; 20]);
        BytesN::from_array(env, &arr)
    }

    #[test]
    fn test_policy_guardrails_hitl_and_compliance() {
        let env = Env::default();
        env.mock_all_auths();

        let id = env.register(PolicyPassportContract, ());
        let client = PolicyPassportContractClient::new(&env, &id);

        let admin = Address::generate(&env);
        let coordinator = Address::generate(&env);
        let owner = Address::generate(&env);
        let bot = Address::generate(&env);

        client.init(&admin, &coordinator);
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
            compliance_approved: false,
            terms_hash: terms_hash.clone(),
        };
        let nav = NavSnapshot {
            asset_id: String::from_str(&env, "bAAPL"),
            reference_price_7d: 200_000_000,
            spot_price_7d: 200_400_000,
            peg_drift_bps: 20,
            observed_at_sec: env.ledger().timestamp(),
        };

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

        // Peg drift circuit breaker triggers
        let bad_nav = NavSnapshot {
            peg_drift_bps: 90,
            ..nav.clone()
        };
        let r_drift = client.validate_intent(&owner, &bot, &intent_id, &summary, &bad_nav);
        assert!(!r_drift.allowed);
        assert_eq!(r_drift.error_code, ArbiterError::PegDriftExceeded as u32);

        // Permissioned mode blocks without compliance approval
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
}
