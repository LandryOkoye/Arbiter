use soroban_sdk::{Bytes, Env, String};

use crate::{ArbiterError, SignedNavSnapshot};

const NAV_MAGIC: &[u8; 4] = b"ARBN";
const MAX_ASSET_ID_BYTES: usize = 64;

/// Canonical payload: magic "ARBN" || u8 asset_len || asset_utf8 || u128 BE reference ||
/// u128 BE spot || u32 BE peg_drift_bps || u64 BE observed_at_sec.
pub fn encode_nav_snapshot_fields(
    env: &Env,
    asset_id: &String,
    reference_price_7d: i128,
    spot_price_7d: i128,
    peg_drift_bps: u32,
    observed_at_sec: u64,
) -> Result<Bytes, ArbiterError> {
    if reference_price_7d <= 0 || spot_price_7d <= 0 {
        return Err(ArbiterError::InvalidAmount);
    }
    let asset = asset_id.to_bytes();
    let asset_len = asset.len() as usize;
    if asset_len == 0 || asset_len > MAX_ASSET_ID_BYTES {
        return Err(ArbiterError::InvalidAmount);
    }
    let mut out = Bytes::new(env);
    out.extend_from_array(NAV_MAGIC);
    out.push_back(asset_len as u8);
    out.append(&asset);
    out.extend_from_array(&(reference_price_7d as u128).to_be_bytes());
    out.extend_from_array(&(spot_price_7d as u128).to_be_bytes());
    out.extend_from_array(&peg_drift_bps.to_be_bytes());
    out.extend_from_array(&observed_at_sec.to_be_bytes());
    Ok(out)
}

pub fn encode_signed_nav_payload(
    env: &Env,
    snapshot: &SignedNavSnapshot,
) -> Result<Bytes, ArbiterError> {
    encode_nav_snapshot_fields(
        env,
        &snapshot.asset_id,
        snapshot.reference_price_7d,
        snapshot.spot_price_7d,
        snapshot.peg_drift_bps,
        snapshot.observed_at_sec,
    )
}
