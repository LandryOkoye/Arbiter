#![no_std]

use arbiter_common::{extend_instance_ttl, extend_persistent_ttl, ArbiterError};
use soroban_sdk::{contract, contractimpl, contracttype, token, Address, Env};

#[contracttype]
#[derive(Clone)]
pub enum YieldDataKey {
    Admin,
    Vault,
    Token,
    Parked(Address),
}

/// M1 mock yield adapter simulating idle USDC parking/unwinding in native Stellar T-bills/MMFs.
/// Swapped for a live Soroban lending / tokenized T-bill protocol in M2.
#[contract]
pub struct YieldAdapterMockContract;

#[contractimpl]
impl YieldAdapterMockContract {
    pub fn init(
        env: Env,
        admin: Address,
        vault: Address,
        token: Address,
    ) -> Result<(), ArbiterError> {
        if env.storage().instance().has(&YieldDataKey::Admin) {
            return Err(ArbiterError::AlreadyInitialized);
        }
        admin.require_auth();
        env.storage().instance().set(&YieldDataKey::Admin, &admin);
        env.storage().instance().set(&YieldDataKey::Vault, &vault);
        env.storage().instance().set(&YieldDataKey::Token, &token);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn park_idle(env: Env, user: Address, amount: i128) -> Result<(), ArbiterError> {
        let vault: Address = env
            .storage()
            .instance()
            .get(&YieldDataKey::Vault)
            .ok_or(ArbiterError::NotInitialized)?;
        vault.require_auth();
        if amount <= 0 {
            return Err(ArbiterError::InvalidAmount);
        }
        let token_addr: Address = env
            .storage()
            .instance()
            .get(&YieldDataKey::Token)
            .ok_or(ArbiterError::NotInitialized)?;
        token::Client::new(&env, &token_addr).transfer(
            &vault,
            &env.current_contract_address(),
            &amount,
        );

        let key = YieldDataKey::Parked(user);
        let prev: i128 = env.storage().persistent().get(&key).unwrap_or(0);
        let next = prev
            .checked_add(amount)
            .ok_or(ArbiterError::DecimalOverflow)?;
        env.storage().persistent().set(&key, &next);
        extend_persistent_ttl(&env, &key);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn unwind(env: Env, user: Address, amount: i128) -> Result<i128, ArbiterError> {
        let vault: Address = env
            .storage()
            .instance()
            .get(&YieldDataKey::Vault)
            .ok_or(ArbiterError::NotInitialized)?;
        vault.require_auth();
        if amount <= 0 {
            return Err(ArbiterError::InvalidAmount);
        }

        let key = YieldDataKey::Parked(user);
        let parked: i128 = env.storage().persistent().get(&key).unwrap_or(0);
        let unwind_amt = if amount > parked { parked } else { amount };
        if unwind_amt == 0 {
            return Ok(0);
        }

        let token_addr: Address = env
            .storage()
            .instance()
            .get(&YieldDataKey::Token)
            .ok_or(ArbiterError::NotInitialized)?;
        token::Client::new(&env, &token_addr).transfer(
            &env.current_contract_address(),
            &vault,
            &unwind_amt,
        );

        env.storage().persistent().set(&key, &(parked - unwind_amt));
        extend_persistent_ttl(&env, &key);
        extend_instance_ttl(&env);
        Ok(unwind_amt)
    }

    pub fn parked_balance(env: Env, user: Address) -> i128 {
        let key = YieldDataKey::Parked(user);
        env.storage().persistent().get(&key).unwrap_or(0)
    }
}
