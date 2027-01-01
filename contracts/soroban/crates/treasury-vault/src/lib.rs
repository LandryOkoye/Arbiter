#![no_std]

use arbiter_common::{
    check_and_consume_rate_limit, extend_instance_ttl, extend_persistent_ttl, AccountBucketKey,
    ArbiterError, ParityConfig, RateWindowState,
};
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractclient, contractevent, contractimpl, contracttype, token, vec, Address,
    BytesN, Env, IntoVal, MuxedAddress, Symbol,
};

#[contractclient(name = "YieldAdapterClient")]
pub trait YieldAdapterInterface {
    fn park_idle(env: Env, user: Address, amount: i128) -> Result<(), ArbiterError>;
    fn unwind(env: Env, user: Address, amount: i128) -> Result<i128, ArbiterError>;
    fn parked_balance(env: Env, user: Address) -> i128;
}

#[contracttype]
#[derive(Clone)]
pub enum VaultDataKey {
    Admin,
    Coordinator,
    Token,
    YieldAdapter,
    Parity,
    RateWindow,
    Balance(AccountBucketKey),
    Escrow(BytesN<32>),
}

#[contracttype]
#[derive(Clone)]
pub struct EscrowLock {
    pub owner: Address,
    pub mux_id: u64,
    pub has_mux_id: bool,
    pub amount_7d: i128,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct VaultDepositedEvent {
    #[topic]
    pub owner: Address,
    pub mux_id: u64,
    pub amount_7d: i128,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct VaultWithdrawnEvent {
    #[topic]
    pub owner: Address,
    pub mux_id: u64,
    pub amount_7d: i128,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct EscrowLockedEvent {
    #[topic]
    pub intent_id: BytesN<32>,
    #[topic]
    pub owner: Address,
    pub amount_7d: i128,
    pub unwound_7d: i128,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct EscrowReleasedEvent {
    #[topic]
    pub intent_id: BytesN<32>,
    #[topic]
    pub recipient: Address,
    pub amount_7d: i128,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct EscrowRefundedEvent {
    #[topic]
    pub intent_id: BytesN<32>,
    #[topic]
    pub owner: Address,
    pub amount_7d: i128,
}

/// Extract CAP-84 safe storage key from a `MuxedAddress` (`G`/`M`/`C`/`W`).
/// Uses `MuxedAddress::address()` so storage keys never contain raw muxed addresses.
fn bucket_from_muxed(from: &MuxedAddress) -> AccountBucketKey {
    let owner = from.address();
    match from.id() {
        Some(id) => AccountBucketKey {
            owner,
            mux_id: id,
            has_mux_id: true,
        },
        None => AccountBucketKey {
            owner,
            mux_id: 0,
            has_mux_id: false,
        },
    }
}

fn bucket_plain(owner: Address) -> AccountBucketKey {
    AccountBucketKey {
        owner,
        mux_id: 0,
        has_mux_id: false,
    }
}

#[contract]
pub struct TreasuryVaultContract;

#[contractimpl]
impl TreasuryVaultContract {
    pub fn init(
        env: Env,
        admin: Address,
        coordinator: Address,
        token: Address,
        parity: ParityConfig,
    ) -> Result<(), ArbiterError> {
        if env.storage().instance().has(&VaultDataKey::Admin) {
            return Err(ArbiterError::AlreadyInitialized);
        }
        admin.require_auth();
        env.storage().instance().set(&VaultDataKey::Admin, &admin);
        env.storage()
            .instance()
            .set(&VaultDataKey::Coordinator, &coordinator);
        env.storage().instance().set(&VaultDataKey::Token, &token);
        env.storage().instance().set(&VaultDataKey::Parity, &parity);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn set_yield_adapter(env: Env, adapter: Address) -> Result<(), ArbiterError> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&VaultDataKey::Admin)
            .ok_or(ArbiterError::NotInitialized)?;
        admin.require_auth();
        env.storage()
            .instance()
            .set(&VaultDataKey::YieldAdapter, &adapter);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn set_coordinator(env: Env, coordinator: Address) -> Result<(), ArbiterError> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&VaultDataKey::Admin)
            .ok_or(ArbiterError::NotInitialized)?;
        admin.require_auth();
        env.storage()
            .instance()
            .set(&VaultDataKey::Coordinator, &coordinator);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn set_parity(env: Env, parity: ParityConfig) -> Result<(), ArbiterError> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&VaultDataKey::Admin)
            .ok_or(ArbiterError::NotInitialized)?;
        admin.require_auth();
        env.storage().instance().set(&VaultDataKey::Parity, &parity);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn get_parity(env: Env) -> Result<ParityConfig, ArbiterError> {
        env.storage()
            .instance()
            .get(&VaultDataKey::Parity)
            .ok_or(ArbiterError::NotInitialized)
    }

    /// Deposit USDC (SAC) using CAP-84 safe `MuxedAddress` (`G`/`M`/`C`/`W`).
    pub fn deposit(env: Env, from: MuxedAddress, amount: i128) -> Result<(), ArbiterError> {
        let parity = Self::get_parity(env.clone())?;
        if parity.paused {
            return Err(ArbiterError::Paused);
        }
        if amount <= 0 {
            return Err(ArbiterError::InvalidAmount);
        }

        let bucket = bucket_from_muxed(&from);
        bucket.owner.require_auth();

        let token_addr: Address = env
            .storage()
            .instance()
            .get(&VaultDataKey::Token)
            .ok_or(ArbiterError::NotInitialized)?;
        token::Client::new(&env, &token_addr).transfer(
            &bucket.owner,
            &env.current_contract_address(),
            &amount,
        );

        let key = VaultDataKey::Balance(bucket.clone());
        let prev: i128 = env.storage().persistent().get(&key).unwrap_or(0);
        let next = prev
            .checked_add(amount)
            .ok_or(ArbiterError::DecimalOverflow)?;
        env.storage().persistent().set(&key, &next);
        extend_persistent_ttl(&env, &key);
        extend_instance_ttl(&env);

        VaultDepositedEvent {
            owner: bucket.owner,
            mux_id: bucket.mux_id,
            amount_7d: amount,
        }
        .publish(&env);
        Ok(())
    }

    pub fn withdraw(env: Env, to: MuxedAddress, amount: i128) -> Result<(), ArbiterError> {
        let parity = Self::get_parity(env.clone())?;
        if parity.paused {
            return Err(ArbiterError::Paused);
        }
        if amount <= 0 {
            return Err(ArbiterError::InvalidAmount);
        }

        let bucket = bucket_from_muxed(&to);
        bucket.owner.require_auth();

        let key = VaultDataKey::Balance(bucket.clone());
        let mut bal: i128 = env.storage().persistent().get(&key).unwrap_or(0);

        if bal < amount {
            if let Some(adapter_addr) = env
                .storage()
                .instance()
                .get::<_, Address>(&VaultDataKey::YieldAdapter)
            {
                let shortfall = amount - bal;
                let unwound = YieldAdapterClient::new(&env, &adapter_addr)
                    .unwind(&bucket.owner, &shortfall);
                bal = bal
                    .checked_add(unwound)
                    .ok_or(ArbiterError::DecimalOverflow)?;
            }
        }
        if bal < amount {
            return Err(ArbiterError::InsufficientBalance);
        }

        env.storage().persistent().set(&key, &(bal - amount));
        extend_persistent_ttl(&env, &key);

        let token_addr: Address = env
            .storage()
            .instance()
            .get(&VaultDataKey::Token)
            .ok_or(ArbiterError::NotInitialized)?;
        token::Client::new(&env, &token_addr).transfer(
            &env.current_contract_address(),
            &bucket.owner,
            &amount,
        );
        extend_instance_ttl(&env);

        VaultWithdrawnEvent {
            owner: bucket.owner,
            mux_id: bucket.mux_id,
            amount_7d: amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Park idle user USDC into the configured Stellar yield adapter.
    pub fn park_idle_yield(env: Env, owner: Address, amount: i128) -> Result<(), ArbiterError> {
        owner.require_auth();
        if amount <= 0 {
            return Err(ArbiterError::InvalidAmount);
        }
        let adapter_addr: Address = env
            .storage()
            .instance()
            .get(&VaultDataKey::YieldAdapter)
            .ok_or(ArbiterError::NotInitialized)?;
        let key = VaultDataKey::Balance(bucket_plain(owner.clone()));
        let bal: i128 = env.storage().persistent().get(&key).unwrap_or(0);
        if bal < amount {
            return Err(ArbiterError::InsufficientBalance);
        }

        env.storage().persistent().set(&key, &(bal - amount));
        extend_persistent_ttl(&env, &key);

        let token_addr: Address = env
            .storage()
            .instance()
            .get(&VaultDataKey::Token)
            .ok_or(ArbiterError::NotInitialized)?;
        env.authorize_as_current_contract(vec![
            &env,
            InvokerContractAuthEntry::Contract(SubContractInvocation {
                context: ContractContext {
                    contract: token_addr,
                    fn_name: Symbol::new(&env, "transfer"),
                    args: (env.current_contract_address(), adapter_addr.clone(), amount)
                        .into_val(&env),
                },
                sub_invocations: vec![&env],
            }),
        ]);
        YieldAdapterClient::new(&env, &adapter_addr).park_idle(&owner, &amount);
        extend_instance_ttl(&env);
        Ok(())
    }

    /// Coordinator-only: lock USDC for an intent, auto-unwinding idle yield if liquid cash is short.
    pub fn lock_escrow(
        env: Env,
        intent_id: BytesN<32>,
        owner: Address,
        amount: i128,
    ) -> Result<i128, ArbiterError> {
        let coordinator: Address = env
            .storage()
            .instance()
            .get(&VaultDataKey::Coordinator)
            .ok_or(ArbiterError::NotInitialized)?;
        coordinator.require_auth();

        let parity = Self::get_parity(env.clone())?;
        let now = env.ledger().timestamp();
        let rw: RateWindowState = env
            .storage()
            .instance()
            .get(&VaultDataKey::RateWindow)
            .unwrap_or(RateWindowState {
                window_start_sec: now,
                spent_7d: 0,
            });
        let next_rw = check_and_consume_rate_limit(&parity, rw, amount, now)?;
        env.storage()
            .instance()
            .set(&VaultDataKey::RateWindow, &next_rw);

        let escrow_key = VaultDataKey::Escrow(intent_id.clone());
        if env.storage().persistent().has(&escrow_key) {
            return Err(ArbiterError::DuplicateIntent);
        }

        let bucket = bucket_plain(owner.clone());
        let bal_key = VaultDataKey::Balance(bucket.clone());
        let mut bal: i128 = env.storage().persistent().get(&bal_key).unwrap_or(0);
        let mut unwound: i128 = 0;

        if bal < amount {
            if let Some(adapter_addr) = env
                .storage()
                .instance()
                .get::<_, Address>(&VaultDataKey::YieldAdapter)
            {
                let shortfall = amount - bal;
                unwound = YieldAdapterClient::new(&env, &adapter_addr).unwind(&owner, &shortfall);
                bal = bal
                    .checked_add(unwound)
                    .ok_or(ArbiterError::DecimalOverflow)?;
            }
        }
        if bal < amount {
            return Err(ArbiterError::InsufficientBalance);
        }

        env.storage().persistent().set(&bal_key, &(bal - amount));
        extend_persistent_ttl(&env, &bal_key);

        env.storage().persistent().set(
            &escrow_key,
            &EscrowLock {
                owner: owner.clone(),
                mux_id: bucket.mux_id,
                has_mux_id: bucket.has_mux_id,
                amount_7d: amount,
            },
        );
        extend_persistent_ttl(&env, &escrow_key);
        extend_instance_ttl(&env);

        EscrowLockedEvent {
            intent_id,
            owner,
            amount_7d: amount,
            unwound_7d: unwound,
        }
        .publish(&env);
        Ok(unwound)
    }

    /// Coordinator-only: release escrowed USDC to winning solver (Gear A) or bridge executor (Gear B).
    pub fn release_escrow(
        env: Env,
        intent_id: BytesN<32>,
        recipient: Address,
        amount: i128,
    ) -> Result<(), ArbiterError> {
        let coordinator: Address = env
            .storage()
            .instance()
            .get(&VaultDataKey::Coordinator)
            .ok_or(ArbiterError::NotInitialized)?;
        coordinator.require_auth();

        let escrow_key = VaultDataKey::Escrow(intent_id.clone());
        let lock: EscrowLock = env
            .storage()
            .persistent()
            .get(&escrow_key)
            .ok_or(ArbiterError::IntentNotFound)?;
        if amount <= 0 || amount > lock.amount_7d {
            return Err(ArbiterError::InvalidAmount);
        }

        env.storage().persistent().remove(&escrow_key);
        let token_addr: Address = env
            .storage()
            .instance()
            .get(&VaultDataKey::Token)
            .ok_or(ArbiterError::NotInitialized)?;
        token::Client::new(&env, &token_addr).transfer(
            &env.current_contract_address(),
            &recipient,
            &amount,
        );

        // Return any surplus back to owner's liquid vault balance.
        let surplus = lock.amount_7d - amount;
        if surplus > 0 {
            let bal_key = VaultDataKey::Balance(AccountBucketKey {
                owner: lock.owner,
                mux_id: lock.mux_id,
                has_mux_id: lock.has_mux_id,
            });
            let prev: i128 = env.storage().persistent().get(&bal_key).unwrap_or(0);
            env.storage().persistent().set(&bal_key, &(prev + surplus));
            extend_persistent_ttl(&env, &bal_key);
        }
        extend_instance_ttl(&env);

        EscrowReleasedEvent {
            intent_id,
            recipient,
            amount_7d: amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Coordinator-only: return escrowed USDC back to user's vault balance on timeout/refund.
    pub fn refund_escrow(env: Env, intent_id: BytesN<32>) -> Result<i128, ArbiterError> {
        let coordinator: Address = env
            .storage()
            .instance()
            .get(&VaultDataKey::Coordinator)
            .ok_or(ArbiterError::NotInitialized)?;
        coordinator.require_auth();

        let escrow_key = VaultDataKey::Escrow(intent_id.clone());
        let lock: EscrowLock = env
            .storage()
            .persistent()
            .get(&escrow_key)
            .ok_or(ArbiterError::IntentNotFound)?;
        env.storage().persistent().remove(&escrow_key);

        let bal_key = VaultDataKey::Balance(AccountBucketKey {
            owner: lock.owner.clone(),
            mux_id: lock.mux_id,
            has_mux_id: lock.has_mux_id,
        });
        let prev: i128 = env.storage().persistent().get(&bal_key).unwrap_or(0);
        env.storage()
            .persistent()
            .set(&bal_key, &(prev + lock.amount_7d));
        extend_persistent_ttl(&env, &bal_key);
        extend_instance_ttl(&env);

        EscrowRefundedEvent {
            intent_id,
            owner: lock.owner,
            amount_7d: lock.amount_7d,
        }
        .publish(&env);
        Ok(lock.amount_7d)
    }

    pub fn balance(env: Env, who: MuxedAddress) -> i128 {
        let key = VaultDataKey::Balance(bucket_from_muxed(&who));
        env.storage().persistent().get(&key).unwrap_or(0)
    }

    pub fn bump_balance_ttl(env: Env, who: MuxedAddress) {
        let key = VaultDataKey::Balance(bucket_from_muxed(&who));
        if env.storage().persistent().has(&key) {
            extend_persistent_ttl(&env, &key);
        }
        extend_instance_ttl(&env);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::{testutils::Address as _, token::StellarAssetClient};
    use yield_adapter_mock::{YieldAdapterMockContract, YieldAdapterMockContractClient};

    #[test]
    fn test_deposit_yield_auto_unwind_and_refund() {
        let env = Env::default();
        env.mock_all_auths();

        let admin = Address::generate(&env);
        let coordinator = Address::generate(&env);
        let user = Address::generate(&env);

        let sac = env.register_stellar_asset_contract_v2(admin.clone());
        let token_addr = sac.address();
        StellarAssetClient::new(&env, &token_addr).mint(&user, &1_000_000_000);

        let vault_id = env.register(TreasuryVaultContract, ());
        let vault = TreasuryVaultContractClient::new(&env, &vault_id);
        let yield_id = env.register(YieldAdapterMockContract, ());
        let yield_client = YieldAdapterMockContractClient::new(&env, &yield_id);

        vault.init(
            &admin,
            &coordinator,
            &token_addr,
            &ParityConfig {
                paused: false,
                per_tx_cap_7d: 2_000_000_000,
                rolling_window_cap_7d: 5_000_000_000,
                rolling_window_sec: 3600,
            },
        );
        yield_client.init(&admin, &vault_id, &token_addr);
        vault.set_yield_adapter(&yield_id);

        let mux = MuxedAddress::from(user.clone());
        vault.deposit(&mux, &1_000_000_000);
        vault.park_idle_yield(&user, &800_000_000);
        assert_eq!(vault.balance(&mux), 200_000_000);
        assert_eq!(yield_client.parked_balance(&user), 800_000_000);

        let intent_id = BytesN::from_array(&env, &[7u8; 32]);
        let unwound = vault.lock_escrow(&intent_id, &user, &600_000_000);
        assert_eq!(unwound, 400_000_000);
        assert_eq!(vault.balance(&mux), 0);
        assert_eq!(yield_client.parked_balance(&user), 400_000_000);

        let refunded = vault.refund_escrow(&intent_id);
        assert_eq!(refunded, 600_000_000);
        assert_eq!(vault.balance(&mux), 600_000_000);

        let next_coord = Address::generate(&env);
        vault.set_coordinator(&next_coord);
        let stored_coord: Address = env.as_contract(&vault_id, || {
            env.storage().instance().get(&VaultDataKey::Coordinator).unwrap()
        });
        assert_eq!(stored_coord, next_coord);
    }
}
