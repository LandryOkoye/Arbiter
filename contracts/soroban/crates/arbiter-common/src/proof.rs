use crate::errors::ArbiterError;
use soroban_sdk::{contracttype, Bytes, BytesN, Env, String};

pub const FILL_PROOF_PAYLOAD_LEN: u32 = 244;
const MAGIC: [u8; 4] = *b"ARB1";
const OFF_INTENT_ID: usize = 4;
const OFF_CHAIN: usize = 36;
const OFF_ROUTER: usize = 68;
const OFF_TOKEN: usize = 100;
const OFF_RECIPIENT: usize = 132;
const OFF_FILLER: usize = 164;
const OFF_AMOUNT_IN_6D: usize = 196;
const OFF_AMOUNT_OUT_RAW: usize = 212;
const OFF_FILLED_AT: usize = 228;
const OFF_NONCE: usize = 236;

/// Canonical 244-byte FillProof decoded from an authenticated cross-chain payload.
/// The payload hash is always `keccak256(payload)` and is never carried inside the payload.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FillProof {
    pub intent_id: BytesN<32>,
    /// UTF-8 destination chain, canonically right-padded with zero bytes in the payload.
    pub chain: String,
    /// EVM router address encoded as 12 zero bytes + 20 address bytes.
    pub router: BytesN<32>,
    /// EVM output token address encoded as 12 zero bytes + 20 address bytes.
    pub token: BytesN<32>,
    /// EVM recipient address encoded as 12 zero bytes + 20 address bytes.
    pub recipient: BytesN<32>,
    /// EVM filler address encoded as 12 zero bytes + 20 address bytes.
    pub filler: BytesN<32>,
    pub amount_in_6d: i128,
    pub amount_out_raw: i128,
    pub filled_at_sec: u64,
    pub nonce: u64,
}

pub fn is_canonical_evm_address_bytes32(bytes: &BytesN<32>) -> bool {
    let arr = bytes.to_array();
    if arr[..12].iter().any(|b| *b != 0) {
        return false;
    }
    arr[12..].iter().any(|b| *b != 0)
}

/// Render a canonical bytes32 EVM address as lowercase `0x` + 40 hex chars,
/// matching the canonical source-router allowlist representation in messaging-adapter.
pub fn evm_address_bytes32_to_string(env: &Env, bytes: &BytesN<32>) -> Result<String, ArbiterError> {
    if !is_canonical_evm_address_bytes32(bytes) {
        return Err(ArbiterError::InvalidProof);
    }
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let arr = bytes.to_array();
    let mut out = [0u8; 42];
    out[0] = b'0';
    out[1] = b'x';
    for i in 0..20 {
        let byte = arr[12 + i];
        out[2 + i * 2] = HEX[(byte >> 4) as usize];
        out[2 + i * 2 + 1] = HEX[(byte & 0x0f) as usize];
    }
    Ok(String::from_bytes(env, &out))
}

fn read_array<const N: usize>(buf: &[u8; 244], offset: usize) -> [u8; N] {
    let mut out = [0u8; N];
    out.copy_from_slice(&buf[offset..offset + N]);
    out
}

fn decode_address(env: &Env, buf: &[u8; 244], offset: usize) -> Result<BytesN<32>, ArbiterError> {
    let bytes = BytesN::from_array(env, &read_array::<32>(buf, offset));
    if !is_canonical_evm_address_bytes32(&bytes) {
        return Err(ArbiterError::InvalidProof);
    }
    Ok(bytes)
}

fn decode_chain(env: &Env, buf: &[u8; 244]) -> Result<String, ArbiterError> {
    let arr = read_array::<32>(buf, OFF_CHAIN);
    let end = arr.iter().position(|b| *b == 0).unwrap_or(32);
    if end == 0 || arr[end..].iter().any(|b| *b != 0) {
        return Err(ArbiterError::InvalidProof);
    }
    let chain_bytes = &arr[..end];
    if core::str::from_utf8(chain_bytes).is_err() {
        return Err(ArbiterError::InvalidProof);
    }
    Ok(String::from_bytes(env, chain_bytes))
}

fn decode_amount(buf: &[u8; 244], offset: usize) -> Result<i128, ArbiterError> {
    let raw = u128::from_be_bytes(read_array::<16>(buf, offset));
    let amount = i128::try_from(raw).map_err(|_| ArbiterError::DecimalOverflow)?;
    if amount <= 0 {
        return Err(ArbiterError::InvalidProof);
    }
    Ok(amount)
}

pub fn decode_fill_proof(env: &Env, payload: &Bytes) -> Result<FillProof, ArbiterError> {
    if payload.len() != FILL_PROOF_PAYLOAD_LEN {
        return Err(ArbiterError::InvalidProof);
    }
    let mut buf = [0u8; FILL_PROOF_PAYLOAD_LEN as usize];
    payload.copy_into_slice(&mut buf);
    if buf[..4] != MAGIC {
        return Err(ArbiterError::InvalidProof);
    }

    let intent_id = BytesN::from_array(env, &read_array::<32>(&buf, OFF_INTENT_ID));
    let chain = decode_chain(env, &buf)?;
    let router = decode_address(env, &buf, OFF_ROUTER)?;
    let token = decode_address(env, &buf, OFF_TOKEN)?;
    let recipient = decode_address(env, &buf, OFF_RECIPIENT)?;
    let filler = decode_address(env, &buf, OFF_FILLER)?;
    let amount_in_6d = decode_amount(&buf, OFF_AMOUNT_IN_6D)?;
    let amount_out_raw = decode_amount(&buf, OFF_AMOUNT_OUT_RAW)?;
    let filled_at_sec = u64::from_be_bytes(read_array::<8>(&buf, OFF_FILLED_AT));
    let nonce = u64::from_be_bytes(read_array::<8>(&buf, OFF_NONCE));

    Ok(FillProof {
        intent_id,
        chain,
        router,
        token,
        recipient,
        filler,
        amount_in_6d,
        amount_out_raw,
        filled_at_sec,
        nonce,
    })
}

pub fn encode_fill_proof(env: &Env, proof: &FillProof) -> Result<Bytes, ArbiterError> {
    if proof.amount_in_6d <= 0 || proof.amount_out_raw <= 0 {
        return Err(ArbiterError::InvalidAmount);
    }
    if !is_canonical_evm_address_bytes32(&proof.router)
        || !is_canonical_evm_address_bytes32(&proof.token)
        || !is_canonical_evm_address_bytes32(&proof.recipient)
        || !is_canonical_evm_address_bytes32(&proof.filler)
    {
        return Err(ArbiterError::InvalidProof);
    }

    let chain_len = proof.chain.len() as usize;
    if chain_len == 0 || chain_len > 32 {
        return Err(ArbiterError::InvalidProof);
    }
    let mut chain_arr = [0u8; 32];
    proof.chain.copy_into_slice(&mut chain_arr[..chain_len]);
    if core::str::from_utf8(&chain_arr[..chain_len]).is_err() {
        return Err(ArbiterError::InvalidProof);
    }

    let mut buf = [0u8; FILL_PROOF_PAYLOAD_LEN as usize];
    buf[..4].copy_from_slice(&MAGIC);
    buf[OFF_INTENT_ID..OFF_INTENT_ID + 32].copy_from_slice(&proof.intent_id.to_array());
    buf[OFF_CHAIN..OFF_CHAIN + 32].copy_from_slice(&chain_arr);
    buf[OFF_ROUTER..OFF_ROUTER + 32].copy_from_slice(&proof.router.to_array());
    buf[OFF_TOKEN..OFF_TOKEN + 32].copy_from_slice(&proof.token.to_array());
    buf[OFF_RECIPIENT..OFF_RECIPIENT + 32].copy_from_slice(&proof.recipient.to_array());
    buf[OFF_FILLER..OFF_FILLER + 32].copy_from_slice(&proof.filler.to_array());
    buf[OFF_AMOUNT_IN_6D..OFF_AMOUNT_IN_6D + 16]
        .copy_from_slice(&(proof.amount_in_6d as u128).to_be_bytes());
    buf[OFF_AMOUNT_OUT_RAW..OFF_AMOUNT_OUT_RAW + 16]
        .copy_from_slice(&(proof.amount_out_raw as u128).to_be_bytes());
    buf[OFF_FILLED_AT..OFF_FILLED_AT + 8].copy_from_slice(&proof.filled_at_sec.to_be_bytes());
    buf[OFF_NONCE..OFF_NONCE + 8].copy_from_slice(&proof.nonce.to_be_bytes());

    Ok(Bytes::from_array(env, &buf))
}

#[cfg(test)]
mod tests {
    use super::*;
    extern crate std;
    use std::vec::Vec;

    const SHARED_VECTOR_HEX: &str = "415242310101010101010101010101010101010101010101010101010101010101010101626173652d7365706f6c6961000000000000000000000000000000000000000000000000000000000000000011111111111111111111111111111111111111110000000000000000000000002222222222222222222222222222222222222222000000000000000000000000333333333333333333333333333333333333333300000000000000000000000044444444444444444444444444444444444444440000000000000000000000000ee6b28000000000000000000000000000100590000000006553f1000000000000000007";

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

    fn shared_vector(env: &Env) -> FillProof {
        let intent_id = BytesN::from_array(env, &[1u8; 32]);
        let router = BytesN::from_array(env, &{
            let mut a = [0u8; 32];
            a[12..].copy_from_slice(&[0x11u8; 20]);
            a
        });
        let token = BytesN::from_array(env, &{
            let mut a = [0u8; 32];
            a[12..].copy_from_slice(&[0x22u8; 20]);
            a
        });
        let recipient = BytesN::from_array(env, &{
            let mut a = [0u8; 32];
            a[12..].copy_from_slice(&[0x33u8; 20]);
            a
        });
        let filler = BytesN::from_array(env, &{
            let mut a = [0u8; 32];
            a[12..].copy_from_slice(&[0x44u8; 20]);
            a
        });
        FillProof {
            intent_id,
            chain: String::from_str(env, "base-sepolia"),
            router,
            token,
            recipient,
            filler,
            amount_in_6d: 250_000_000,
            amount_out_raw: 1_050_000,
            filled_at_sec: 1_700_000_000,
            nonce: 7,
        }
    }

    #[test]
    fn test_shared_vector_round_trips_byte_for_byte() {
        let env = Env::default();
        let expected = hex_to_bytes(SHARED_VECTOR_HEX);
        assert_eq!(expected.len(), FILL_PROOF_PAYLOAD_LEN as usize);

        let proof = shared_vector(&env);
        let encoded = encode_fill_proof(&env, &proof).unwrap();
        assert_eq!(encoded, Bytes::from_slice(&env, &expected));

        let decoded = decode_fill_proof(&env, &encoded).unwrap();
        assert_eq!(decoded, proof);
    }

    #[test]
    fn test_formats_canonical_evm_address_as_lowercase_hex() {
        let env = Env::default();
        let proof = shared_vector(&env);
        let router = evm_address_bytes32_to_string(&env, &proof.router).unwrap();
        assert_eq!(
            router,
            String::from_str(&env, "0x1111111111111111111111111111111111111111")
        );
    }

    #[test]
    fn test_decode_rejects_bad_length_magic_and_chain_padding() {
        let env = Env::default();
        let expected = hex_to_bytes(SHARED_VECTOR_HEX);

        assert!(decode_fill_proof(&env, &Bytes::from_slice(&env, &expected[..243])).is_err());

        let mut bad_magic = expected.clone();
        bad_magic[0] = b'X';
        assert!(decode_fill_proof(&env, &Bytes::from_slice(&env, &bad_magic)).is_err());

        let mut bad_chain = expected.clone();
        bad_chain[36 + 12 + 1] = 1;
        assert!(decode_fill_proof(&env, &Bytes::from_slice(&env, &bad_chain)).is_err());
    }

    #[test]
    fn test_decode_rejects_noncanonical_addresses_and_i128_overflow() {
        let env = Env::default();
        let expected = hex_to_bytes(SHARED_VECTOR_HEX);

        let mut bad_router = expected.clone();
        bad_router[OFF_ROUTER] = 1;
        assert!(decode_fill_proof(&env, &Bytes::from_slice(&env, &bad_router)).is_err());

        let mut bad_recipient = expected.clone();
        bad_recipient[OFF_RECIPIENT] = 1;
        assert!(decode_fill_proof(&env, &Bytes::from_slice(&env, &bad_recipient)).is_err());

        let mut overflow_amount = expected.clone();
        overflow_amount[OFF_AMOUNT_IN_6D] = 0x80;
        assert_eq!(
            decode_fill_proof(&env, &Bytes::from_slice(&env, &overflow_amount)),
            Err(ArbiterError::DecimalOverflow)
        );
    }
}
