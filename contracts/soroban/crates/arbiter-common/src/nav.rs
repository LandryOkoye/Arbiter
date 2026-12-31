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

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};
    use soroban_sdk::{Env, String};

    extern crate std;
    use std::vec::Vec;

    const SHARED_VECTOR_PAYLOAD_HEX: &str = "4152424e05624141504c000000000000000000000000773594000000000000000000000000007738a1400000000a000000006553f100";
    const SHARED_VECTOR_SIGNATURE_HEX: &str = "f6d6117d03695863962aa8da1f9a148072638f7e2ea986729b950691aa1580dd1625d0979f2a7ff852a8dcf5d8b2e321f0686c3db3b841806a451ac13cc4f802";

    fn hex_to_bytes(hex: &str) -> Vec<u8> {
        let bytes = hex.as_bytes();
        let mut out = Vec::with_capacity(bytes.len() / 2);
        for pair in bytes.chunks(2) {
            let hi = (pair[0] as char).to_digit(16).unwrap() as u8;
            let lo = (pair[1] as char).to_digit(16).unwrap() as u8;
            out.push((hi << 4) | lo);
        }
        out
    }

    #[test]
    fn test_shared_vector_signed_nav_payload() {
        let env = Env::default();
        let payload = encode_nav_snapshot_fields(
            &env,
            &String::from_str(&env, "bAAPL"),
            2_000_000_000,
            2_000_200_000,
            10,
            1_700_000_000,
        )
        .unwrap();
        let mut bytes = std::vec![0u8; payload.len() as usize];
        payload.copy_into_slice(&mut bytes);

        let expected_payload = hex_to_bytes(SHARED_VECTOR_PAYLOAD_HEX);
        assert_eq!(bytes, expected_payload);

        let signing_key = SigningKey::from_bytes(&[0x42u8; 32]);
        let signature = signing_key.sign(&bytes).to_bytes();
        assert_eq!(
            signature.as_slice(),
            hex_to_bytes(SHARED_VECTOR_SIGNATURE_HEX).as_slice()
        );
    }
}
