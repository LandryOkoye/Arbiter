#![no_std]

use arbiter_common::{extend_instance_ttl, extend_persistent_ttl, ArbiterError};
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractclient, contractimpl, contracttype, token, vec, Address, Env, IntoVal, Map,
    Symbol, Vec,
};

const B_RATE_SCALE: i128 = 1_000_000_000_000; // 1e12 per Blend v2 ReserveData.b_rate
const REQUEST_SUPPLY: u32 = 0; // blend-contracts-v2 RequestType::Supply
const REQUEST_WITHDRAW: u32 = 1; // blend-contracts-v2 RequestType::Withdraw

/// Subset of Blend v2 `Request` matching `blend-contracts-v2/pool/src/pool/actions.rs`.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BlendRequest {
    pub request_type: u32,
    pub address: Address,
    pub amount: i128,
}

/// Subset of Blend v2 `Positions` matching `blend-contracts-v2/pool/src/pool/user.rs`.
#[contracttype]
#[derive(Clone, Debug)]
pub struct BlendPositions {
    pub liabilities: Map<u32, i128>,
    pub collateral: Map<u32, i128>,
    pub supply: Map<u32, i128>,
}

/// Exact layout of Blend v2 `ReserveConfig`.
#[contracttype]
#[derive(Clone, Debug)]
pub struct BlendReserveConfig {
    pub index: u32,
    pub decimals: u32,
    pub c_factor: u32,
    pub l_factor: u32,
    pub util: u32,
    pub max_util: u32,
    pub r_base: u32,
    pub r_one: u32,
    pub r_two: u32,
    pub r_three: u32,
    pub reactivity: u32,
    pub supply_cap: i128,
    pub enabled: bool,
}

/// Exact layout of Blend v2 `ReserveData`.
#[contracttype]
#[derive(Clone, Debug)]
pub struct BlendReserveData {
    pub d_rate: i128,
    pub b_rate: i128,
    pub ir_mod: i128,
    pub b_supply: i128,
    pub d_supply: i128,
    pub backstop_credit: i128,
    pub last_time: u64,
}

/// Exact layout of Blend v2 `Reserve`.
#[contracttype]
#[derive(Clone, Debug)]
pub struct BlendReserve {
    pub asset: Address,
    pub config: BlendReserveConfig,
    pub data: BlendReserveData,
    pub scalar: i128,
}

#[contractclient(name = "BlendPoolClient")]
pub trait BlendPoolInterface {
    fn get_reserve(env: Env, asset: Address) -> BlendReserve;
    fn get_positions(env: Env, address: Address) -> BlendPositions;
    fn submit(
        env: Env,
        from: Address,
        spender: Address,
        to: Address,
        requests: Vec<BlendRequest>,
    ) -> BlendPositions;
}

#[contracttype]
#[derive(Clone)]
pub enum BlendYieldDataKey {
    Admin,
    Vault,
    Token,
    Pool,
    TotalShares,
    UserShares(Address),
}

fn mul_div_floor(a: i128, b: i128, denom: i128) -> Result<i128, ArbiterError> {
    if a == 0 || b == 0 {
        return Ok(0);
    }
    if denom <= 0 {
        return Err(ArbiterError::InvalidAmount);
    }
    a.checked_mul(b)
        .ok_or(ArbiterError::DecimalOverflow)?
        .checked_div(denom)
        .ok_or(ArbiterError::InvalidAmount)
}

fn mul_div_ceil(a: i128, b: i128, denom: i128) -> Result<i128, ArbiterError> {
    let floor = mul_div_floor(a, b, denom)?;
    if a == 0 || b == 0 {
        return Ok(0);
    }
    let prod = a.checked_mul(b).ok_or(ArbiterError::DecimalOverflow)?;
    if prod % denom != 0 {
        floor.checked_add(1).ok_or(ArbiterError::DecimalOverflow)
    } else {
        Ok(floor)
    }
}

fn read_pool_state(env: &Env, pool: &Address, token: &Address, self_addr: &Address) -> (i128, i128) {
    let client = BlendPoolClient::new(env, pool);
    let reserve = client.get_reserve(token);
    let positions = client.get_positions(self_addr);
    let b_tokens = positions.supply.get(reserve.config.index).unwrap_or(0);
    (b_tokens, reserve.data.b_rate)
}

/// Drop-in `YieldAdapterInterface` implementation backed by a Blend Protocol v2 lending pool.
/// Tracks pro-rata internal shares over the adapter's Blend `bToken` supply position so
/// multiple Arbiter vault users share real lending yield without cross-user dilution.
#[contract]
pub struct YieldAdapterBlendContract;

#[contractimpl]
impl YieldAdapterBlendContract {
    pub fn init(
        env: Env,
        admin: Address,
        vault: Address,
        token: Address,
        pool: Address,
    ) -> Result<(), ArbiterError> {
        if env.storage().instance().has(&BlendYieldDataKey::Admin) {
            return Err(ArbiterError::AlreadyInitialized);
        }
        admin.require_auth();
        env.storage()
            .instance()
            .set(&BlendYieldDataKey::Admin, &admin);
        env.storage()
            .instance()
            .set(&BlendYieldDataKey::Vault, &vault);
        env.storage()
            .instance()
            .set(&BlendYieldDataKey::Token, &token);
        env.storage()
            .instance()
            .set(&BlendYieldDataKey::Pool, &pool);
        env.storage()
            .instance()
            .set(&BlendYieldDataKey::TotalShares, &0i128);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn park_idle(env: Env, user: Address, amount: i128) -> Result<(), ArbiterError> {
        let vault: Address = env
            .storage()
            .instance()
            .get(&BlendYieldDataKey::Vault)
            .ok_or(ArbiterError::NotInitialized)?;
        vault.require_auth();
        if amount <= 0 {
            return Err(ArbiterError::InvalidAmount);
        }

        let token_addr: Address = env
            .storage()
            .instance()
            .get(&BlendYieldDataKey::Token)
            .ok_or(ArbiterError::NotInitialized)?;
        let pool_addr: Address = env
            .storage()
            .instance()
            .get(&BlendYieldDataKey::Pool)
            .ok_or(ArbiterError::NotInitialized)?;
        let self_addr = env.current_contract_address();

        token::Client::new(&env, &token_addr).transfer(&vault, &self_addr, &amount);

        let pool_client = BlendPoolClient::new(&env, &pool_addr);
        let reserve = pool_client.get_reserve(&token_addr);
        let b_rate = reserve.data.b_rate;
        if b_rate <= 0 {
            return Err(ArbiterError::InvalidAmount);
        }
        let b_before = pool_client
            .get_positions(&self_addr)
            .supply
            .get(reserve.config.index)
            .unwrap_or(0);

        let requests = vec![
            &env,
            BlendRequest {
                request_type: REQUEST_SUPPLY,
                address: token_addr.clone(),
                amount,
            },
        ];

        // Pre-authorize Blend pulling underlying tokens from this adapter during `submit`.
        env.authorize_as_current_contract(vec![
            &env,
            InvokerContractAuthEntry::Contract(SubContractInvocation {
                context: ContractContext {
                    contract: token_addr,
                    fn_name: Symbol::new(&env, "transfer"),
                    args: (self_addr.clone(), pool_addr, amount).into_val(&env),
                },
                sub_invocations: vec![&env],
            }),
        ]);
        let after_pos = pool_client.submit(&self_addr, &self_addr, &self_addr, &requests);
        let b_after = after_pos.supply.get(reserve.config.index).unwrap_or(0);
        let b_minted = b_after
            .checked_sub(b_before)
            .ok_or(ArbiterError::DecimalOverflow)?;
        if b_minted <= 0 {
            return Err(ArbiterError::InvalidAmount);
        }

        let total_shares: i128 = env
            .storage()
            .instance()
            .get(&BlendYieldDataKey::TotalShares)
            .unwrap_or(0);
        let shares_to_mint = if total_shares == 0 || b_before == 0 {
            b_minted
        } else {
            mul_div_floor(b_minted, total_shares, b_before)?
        };
        if shares_to_mint <= 0 {
            return Err(ArbiterError::InvalidAmount);
        }

        let key = BlendYieldDataKey::UserShares(user);
        let prev_user: i128 = env.storage().persistent().get(&key).unwrap_or(0);
        env.storage().persistent().set(
            &key,
            &prev_user
                .checked_add(shares_to_mint)
                .ok_or(ArbiterError::DecimalOverflow)?,
        );
        env.storage().instance().set(
            &BlendYieldDataKey::TotalShares,
            &total_shares
                .checked_add(shares_to_mint)
                .ok_or(ArbiterError::DecimalOverflow)?,
        );
        extend_persistent_ttl(&env, &key);
        extend_instance_ttl(&env);
        Ok(())
    }

    pub fn unwind(env: Env, user: Address, amount: i128) -> Result<i128, ArbiterError> {
        let vault: Address = env
            .storage()
            .instance()
            .get(&BlendYieldDataKey::Vault)
            .ok_or(ArbiterError::NotInitialized)?;
        vault.require_auth();
        if amount <= 0 {
            return Err(ArbiterError::InvalidAmount);
        }

        let key = BlendYieldDataKey::UserShares(user);
        let user_shares: i128 = env.storage().persistent().get(&key).unwrap_or(0);
        let total_shares: i128 = env
            .storage()
            .instance()
            .get(&BlendYieldDataKey::TotalShares)
            .unwrap_or(0);
        if user_shares <= 0 || total_shares <= 0 {
            return Ok(0);
        }

        let token_addr: Address = env
            .storage()
            .instance()
            .get(&BlendYieldDataKey::Token)
            .ok_or(ArbiterError::NotInitialized)?;
        let pool_addr: Address = env
            .storage()
            .instance()
            .get(&BlendYieldDataKey::Pool)
            .ok_or(ArbiterError::NotInitialized)?;
        let self_addr = env.current_contract_address();

        let (b_before, b_rate) = read_pool_state(&env, &pool_addr, &token_addr, &self_addr);
        let total_underlying = mul_div_floor(b_before, b_rate, B_RATE_SCALE)?;
        let user_underlying = mul_div_floor(user_shares, total_underlying, total_shares)?;
        let target_withdraw = if amount > user_underlying {
            user_underlying
        } else {
            amount
        };
        if target_withdraw <= 0 {
            return Ok(0);
        }

        let token_client = token::Client::new(&env, &token_addr);
        let bal_before = token_client.balance(&self_addr);

        let requests = vec![
            &env,
            BlendRequest {
                request_type: REQUEST_WITHDRAW,
                address: token_addr.clone(),
                amount: target_withdraw,
            },
        ];
        let pool_client = BlendPoolClient::new(&env, &pool_addr);
        let reserve = pool_client.get_reserve(&token_addr);
        let after_pos = pool_client.submit(&self_addr, &self_addr, &self_addr, &requests);
        let b_after = after_pos.supply.get(reserve.config.index).unwrap_or(0);
        let b_burned = b_before
            .checked_sub(b_after)
            .ok_or(ArbiterError::DecimalOverflow)?;

        let bal_after = token_client.balance(&self_addr);
        let received = bal_after
            .checked_sub(bal_before)
            .ok_or(ArbiterError::DecimalOverflow)?;
        if received > 0 {
            token_client.transfer(&self_addr, &vault, &received);
        }

        let shares_to_burn = if b_burned >= b_before || target_withdraw >= user_underlying {
            user_shares
        } else {
            let computed = mul_div_ceil(b_burned, total_shares, b_before)?;
            if computed > user_shares {
                user_shares
            } else {
                computed
            }
        };

        env.storage()
            .persistent()
            .set(&key, &(user_shares - shares_to_burn));
        env.storage()
            .instance()
            .set(&BlendYieldDataKey::TotalShares, &(total_shares - shares_to_burn));
        extend_persistent_ttl(&env, &key);
        extend_instance_ttl(&env);
        Ok(received)
    }

    pub fn parked_balance(env: Env, user: Address) -> i128 {
        let user_shares: i128 = env
            .storage()
            .persistent()
            .get(&BlendYieldDataKey::UserShares(user))
            .unwrap_or(0);
        let total_shares: i128 = env
            .storage()
            .instance()
            .get(&BlendYieldDataKey::TotalShares)
            .unwrap_or(0);
        if user_shares <= 0 || total_shares <= 0 {
            return 0;
        }
        let Some(token_addr) = env
            .storage()
            .instance()
            .get::<_, Address>(&BlendYieldDataKey::Token)
        else {
            return 0;
        };
        let Some(pool_addr) = env
            .storage()
            .instance()
            .get::<_, Address>(&BlendYieldDataKey::Pool)
        else {
            return 0;
        };
        let (b_tokens, b_rate) =
            read_pool_state(&env, &pool_addr, &token_addr, &env.current_contract_address());
        let Ok(total_underlying) = mul_div_floor(b_tokens, b_rate, B_RATE_SCALE) else {
            return 0;
        };
        mul_div_floor(user_shares, total_underlying, total_shares).unwrap_or(0)
    }

    /// Underlying value per 1e12 internal shares (reads live Blend reserve `b_rate`).
    pub fn exchange_rate_12d(env: Env) -> i128 {
        let total_shares: i128 = env
            .storage()
            .instance()
            .get(&BlendYieldDataKey::TotalShares)
            .unwrap_or(0);
        let Some(token_addr) = env
            .storage()
            .instance()
            .get::<_, Address>(&BlendYieldDataKey::Token)
        else {
            return B_RATE_SCALE;
        };
        let Some(pool_addr) = env
            .storage()
            .instance()
            .get::<_, Address>(&BlendYieldDataKey::Pool)
        else {
            return B_RATE_SCALE;
        };
        let (b_tokens, b_rate) =
            read_pool_state(&env, &pool_addr, &token_addr, &env.current_contract_address());
        if total_shares <= 0 || b_tokens <= 0 {
            return b_rate;
        }
        let Ok(total_underlying) = mul_div_floor(b_tokens, b_rate, B_RATE_SCALE) else {
            return b_rate;
        };
        mul_div_floor(total_underlying, B_RATE_SCALE, total_shares).unwrap_or(b_rate)
    }

    pub fn total_shares(env: Env) -> i128 {
        env.storage()
            .instance()
            .get(&BlendYieldDataKey::TotalShares)
            .unwrap_or(0)
    }

    pub fn user_shares(env: Env, user: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&BlendYieldDataKey::UserShares(user))
            .unwrap_or(0)
    }

    pub fn get_pool(env: Env) -> Result<Address, ArbiterError> {
        env.storage()
            .instance()
            .get(&BlendYieldDataKey::Pool)
            .ok_or(ArbiterError::NotInitialized)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::{testutils::Address as _, token::StellarAssetClient};

    #[contracttype]
    enum MockPoolKey {
        Token,
        BRate,
        BTokens(Address),
    }

    #[contract]
    pub struct MockBlendPool;

    #[contractimpl]
    impl MockBlendPool {
        pub fn init(env: Env, token: Address, b_rate: i128) {
            env.storage().instance().set(&MockPoolKey::Token, &token);
            env.storage().instance().set(&MockPoolKey::BRate, &b_rate);
        }

        pub fn set_b_rate(env: Env, b_rate: i128) {
            env.storage().instance().set(&MockPoolKey::BRate, &b_rate);
        }

        pub fn get_reserve(env: Env, asset: Address) -> BlendReserve {
            let b_rate: i128 = env
                .storage()
                .instance()
                .get(&MockPoolKey::BRate)
                .unwrap_or(B_RATE_SCALE);
            BlendReserve {
                asset,
                config: BlendReserveConfig {
                    index: 0,
                    decimals: 7,
                    c_factor: 0,
                    l_factor: 0,
                    util: 0,
                    max_util: 0,
                    r_base: 0,
                    r_one: 0,
                    r_two: 0,
                    r_three: 0,
                    reactivity: 0,
                    supply_cap: i128::MAX,
                    enabled: true,
                },
                data: BlendReserveData {
                    d_rate: B_RATE_SCALE,
                    b_rate,
                    ir_mod: 10_000_000,
                    b_supply: 0,
                    d_supply: 0,
                    backstop_credit: 0,
                    last_time: 0,
                },
                scalar: 10_000_000,
            }
        }

        pub fn get_positions(env: Env, address: Address) -> BlendPositions {
            let b_tokens: i128 = env
                .storage()
                .persistent()
                .get(&MockPoolKey::BTokens(address))
                .unwrap_or(0);
            let mut supply = Map::new(&env);
            if b_tokens > 0 {
                supply.set(0u32, b_tokens);
            }
            BlendPositions {
                liabilities: Map::new(&env),
                collateral: Map::new(&env),
                supply,
            }
        }

        pub fn submit(
            env: Env,
            from: Address,
            spender: Address,
            to: Address,
            requests: Vec<BlendRequest>,
        ) -> BlendPositions {
            from.require_auth();
            let token_addr: Address = env.storage().instance().get(&MockPoolKey::Token).unwrap();
            let b_rate: i128 = env.storage().instance().get(&MockPoolKey::BRate).unwrap();
            let token_client = token::Client::new(&env, &token_addr);
            let key = MockPoolKey::BTokens(from.clone());
            let mut b_tokens: i128 = env.storage().persistent().get(&key).unwrap_or(0);

            for req in requests.iter() {
                if req.request_type == REQUEST_SUPPLY {
                    token_client.transfer(&spender, &env.current_contract_address(), &req.amount);
                    let minted = mul_div_floor(req.amount, B_RATE_SCALE, b_rate).unwrap();
                    b_tokens += minted;
                } else if req.request_type == REQUEST_WITHDRAW {
                    let burned = mul_div_ceil(req.amount, B_RATE_SCALE, b_rate).unwrap();
                    b_tokens -= burned;
                    token_client.transfer(&env.current_contract_address(), &to, &req.amount);
                }
            }
            env.storage().persistent().set(&key, &b_tokens);
            Self::get_positions(env, from)
        }
    }

    #[test]
    fn test_blend_adapter_accrues_yield_fairly_across_multiple_users() {
        let env = Env::default();
        env.mock_all_auths();

        let admin = Address::generate(&env);
        let vault = Address::generate(&env);
        let alice = Address::generate(&env);
        let bob = Address::generate(&env);

        let sac = env.register_stellar_asset_contract_v2(admin.clone());
        let token_addr = sac.address();
        let sac_admin = StellarAssetClient::new(&env, &token_addr);
        sac_admin.mint(&vault, &2_000_000_000);

        let pool_id = env.register(MockBlendPool, ());
        let pool = MockBlendPoolClient::new(&env, &pool_id);
        pool.init(&token_addr, &B_RATE_SCALE);

        let adapter_id = env.register(YieldAdapterBlendContract, ());
        let adapter = YieldAdapterBlendContractClient::new(&env, &adapter_id);
        adapter.init(&admin, &vault, &token_addr, &pool_id);

        // Alice parks 100 USDC at b_rate = 1.00.
        adapter.park_idle(&alice, &1_000_000_000);
        assert_eq!(adapter.parked_balance(&alice), 1_000_000_000);
        assert_eq!(adapter.exchange_rate_12d(), B_RATE_SCALE);

        // Blend accrues +10% yield (b_rate = 1.10); seed pool so withdrawals are solvent.
        sac_admin.mint(&pool_id, &200_000_000);
        pool.set_b_rate(&(1_100_000_000_000));
        assert_eq!(adapter.parked_balance(&alice), 1_100_000_000);
        assert_eq!(adapter.exchange_rate_12d(), 1_100_000_000_000);

        // Bob parks 100 USDC at higher b_rate = 1.10; must not dilute Alice's 110 USDC.
        adapter.park_idle(&bob, &1_000_000_000);
        assert!(adapter.parked_balance(&alice) >= 1_099_999_990);
        assert!(adapter.parked_balance(&alice) <= 1_100_000_000);
        assert!(adapter.parked_balance(&bob) >= 999_999_990);
        assert!(adapter.parked_balance(&bob) <= 1_000_000_000);

        // Partial unwind for Alice sends real underlying back to vault.
        let unwound = adapter.unwind(&alice, &500_000_000);
        assert_eq!(unwound, 500_000_000);
        assert!(adapter.parked_balance(&alice) >= 599_999_990);
        assert!(adapter.parked_balance(&alice) <= 600_000_000);
        assert!(adapter.parked_balance(&bob) >= 999_999_990);

        // Full unwind request exceeding balance caps at Alice's remaining position.
        let rest = adapter.unwind(&alice, &5_000_000_000);
        assert!(rest >= 599_999_990 && rest <= 600_000_000);
        assert_eq!(adapter.user_shares(&alice), 0);
        assert_eq!(adapter.parked_balance(&alice), 0);
    }
}
