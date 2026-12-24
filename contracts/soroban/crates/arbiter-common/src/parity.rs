use crate::errors::ArbiterError;
use soroban_sdk::contracttype;

/// Dual-side parity config mirrored between Soroban contracts and EVM routers.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ParityConfig {
    pub paused: bool,
    pub per_tx_cap_7d: i128,
    pub rolling_window_cap_7d: i128,
    pub rolling_window_sec: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RateWindowState {
    pub window_start_sec: u64,
    pub spent_7d: i128,
}

/// Checks pause, per-tx cap, and sliding-window cap; returns updated window state.
pub fn check_and_consume_rate_limit(
    cfg: &ParityConfig,
    mut state: RateWindowState,
    amount_7d: i128,
    now_sec: u64,
) -> Result<RateWindowState, ArbiterError> {
    if cfg.paused {
        return Err(ArbiterError::Paused);
    }
    if amount_7d <= 0 {
        return Err(ArbiterError::InvalidAmount);
    }
    if cfg.per_tx_cap_7d > 0 && amount_7d > cfg.per_tx_cap_7d {
        return Err(ArbiterError::RateLimitExceeded);
    }
    if cfg.rolling_window_sec > 0
        && now_sec.saturating_sub(state.window_start_sec) >= cfg.rolling_window_sec
    {
        state.window_start_sec = now_sec;
        state.spent_7d = 0;
    }
    let next_spent = state
        .spent_7d
        .checked_add(amount_7d)
        .ok_or(ArbiterError::DecimalOverflow)?;
    if cfg.rolling_window_cap_7d > 0 && next_spent > cfg.rolling_window_cap_7d {
        return Err(ArbiterError::RateLimitExceeded);
    }
    state.spent_7d = next_spent;
    Ok(state)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_rate_window_and_pause() {
        let cfg = ParityConfig {
            paused: false,
            per_tx_cap_7d: 500,
            rolling_window_cap_7d: 800,
            rolling_window_sec: 3600,
        };
        let state = RateWindowState {
            window_start_sec: 1000,
            spent_7d: 0,
        };

        let s1 = check_and_consume_rate_limit(&cfg, state, 450, 1100).unwrap();
        assert_eq!(s1.spent_7d, 450);

        // Exceeds rolling cap
        assert_eq!(
            check_and_consume_rate_limit(&cfg, s1.clone(), 400, 1200),
            Err(ArbiterError::RateLimitExceeded)
        );

        // Window rolls over
        let s2 = check_and_consume_rate_limit(&cfg, s1, 400, 4600).unwrap();
        assert_eq!(s2.spent_7d, 400);
        assert_eq!(s2.window_start_sec, 4600);

        // Paused rejects
        let paused_cfg = ParityConfig {
            paused: true,
            ..cfg
        };
        assert_eq!(
            check_and_consume_rate_limit(&paused_cfg, s2, 10, 4601),
            Err(ArbiterError::Paused)
        );
    }
}
