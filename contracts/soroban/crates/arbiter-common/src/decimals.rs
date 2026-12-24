use crate::errors::ArbiterError;
use soroban_sdk::contracttype;

pub const SCALE_6_TO_7: i128 = 10;
pub const SCALE_7_TO_18: i128 = 100_000_000_000; // 10^11

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub struct NormResult {
    pub amount: i128,
    /// Remainder left behind when rounding down (in source decimals).
    pub dust: i128,
}

/// Normalize 7-decimal Stellar SAC amount down to 6-decimal EVM USDC/USDT0 (floor + dust).
pub fn normalize_7_to_6(amount_7d: i128) -> Result<NormResult, ArbiterError> {
    if amount_7d < 0 {
        return Err(ArbiterError::InvalidAmount);
    }
    Ok(NormResult {
        amount: amount_7d / SCALE_6_TO_7,
        dust: amount_7d % SCALE_6_TO_7,
    })
}

/// Normalize 6-decimal EVM USDC/USDT0 amount up to 7-decimal Stellar SAC (exact).
pub fn normalize_6_to_7(amount_6d: i128) -> Result<NormResult, ArbiterError> {
    if amount_6d < 0 {
        return Err(ArbiterError::InvalidAmount);
    }
    let amount = amount_6d
        .checked_mul(SCALE_6_TO_7)
        .ok_or(ArbiterError::DecimalOverflow)?;
    Ok(NormResult { amount, dust: 0 })
}

/// Normalize 7-decimal Stellar amount up to 18-decimal EVM ERC-20 (exact).
pub fn normalize_7_to_18(amount_7d: i128) -> Result<NormResult, ArbiterError> {
    if amount_7d < 0 {
        return Err(ArbiterError::InvalidAmount);
    }
    let amount = amount_7d
        .checked_mul(SCALE_7_TO_18)
        .ok_or(ArbiterError::DecimalOverflow)?;
    Ok(NormResult { amount, dust: 0 })
}

/// Normalize 18-decimal EVM ERC-20 amount down to 7-decimal Stellar canonical unit (floor + dust).
pub fn normalize_18_to_7(amount_18d: i128) -> Result<NormResult, ArbiterError> {
    if amount_18d < 0 {
        return Err(ArbiterError::InvalidAmount);
    }
    Ok(NormResult {
        amount: amount_18d / SCALE_7_TO_18,
        dust: amount_18d % SCALE_7_TO_18,
    })
}

/// Generic round-down normalization from `from_dec` to `to_dec`.
pub fn normalize_decimals(
    amount: i128,
    from_dec: u32,
    to_dec: u32,
) -> Result<NormResult, ArbiterError> {
    if amount < 0 {
        return Err(ArbiterError::InvalidAmount);
    }
    if from_dec == to_dec {
        return Ok(NormResult { amount, dust: 0 });
    }
    if to_dec > from_dec {
        let diff = to_dec - from_dec;
        let factor = 10_i128
            .checked_pow(diff)
            .ok_or(ArbiterError::DecimalOverflow)?;
        let out = amount
            .checked_mul(factor)
            .ok_or(ArbiterError::DecimalOverflow)?;
        Ok(NormResult {
            amount: out,
            dust: 0,
        })
    } else {
        let diff = from_dec - to_dec;
        let factor = 10_i128
            .checked_pow(diff)
            .ok_or(ArbiterError::DecimalOverflow)?;
        Ok(NormResult {
            amount: amount / factor,
            dust: amount % factor,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_7_to_6_and_back_with_dust() {
        let res = normalize_7_to_6(10_000_007).unwrap();
        assert_eq!(res.amount, 1_000_000);
        assert_eq!(res.dust, 7);

        let back = normalize_6_to_7(res.amount).unwrap();
        assert_eq!(back.amount + res.dust, 10_000_007);
    }

    #[test]
    fn test_18_to_7_and_back_with_dust() {
        let raw = 12_345_678_901_234_567_890_i128;
        let res = normalize_18_to_7(raw).unwrap();
        assert_eq!(res.amount, 123_456_789);
        assert_eq!(res.dust, 1_234_567_890);

        let back = normalize_7_to_18(res.amount).unwrap();
        assert_eq!(back.amount + res.dust, raw);
    }

    #[test]
    fn test_rejects_negative_and_overflow() {
        assert_eq!(normalize_7_to_6(-1), Err(ArbiterError::InvalidAmount));
        assert_eq!(
            normalize_7_to_18(i128::MAX),
            Err(ArbiterError::DecimalOverflow)
        );
    }
}
