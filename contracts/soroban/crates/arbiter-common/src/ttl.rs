use soroban_sdk::{Env, IntoVal, Val};

/// Protocol 30 mainnet storage TTL guardrails (in ledgers; ~5s/ledger).
/// Reading or writing an entry does NOT automatically extend its TTL.
pub const MAX_ENTRY_TTL: u32 = 3_110_400; // ~180 days
pub const MIN_PERSISTENT_TTL: u32 = 2_073_600; // ~120 days
pub const MIN_INSTANCE_TTL: u32 = 2_073_600; // ~120 days
pub const MIN_TEMP_TTL: u32 = 17_280; // ~1 day

/// Threshold at which persistent/instance entries get bumped up to MAX_ENTRY_TTL.
pub const PERSISTENT_EXTEND_THRESHOLD: u32 = MIN_PERSISTENT_TTL;
pub const INSTANCE_EXTEND_THRESHOLD: u32 = MIN_INSTANCE_TTL;

#[inline]
pub fn extend_instance_ttl(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_EXTEND_THRESHOLD, MAX_ENTRY_TTL);
}

#[inline]
pub fn extend_persistent_ttl<K: IntoVal<Env, Val>>(env: &Env, key: &K) {
    env.storage()
        .persistent()
        .extend_ttl(key, PERSISTENT_EXTEND_THRESHOLD, MAX_ENTRY_TTL);
}

#[inline]
pub fn extend_temp_ttl<K: IntoVal<Env, Val>>(env: &Env, key: &K) {
    env.storage()
        .temporary()
        .extend_ttl(key, MIN_TEMP_TTL, MIN_TEMP_TTL.saturating_mul(2));
}
