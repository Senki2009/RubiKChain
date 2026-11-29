//! Process-local CPU search counters, independent of consensus and canonical rewards.
use std::time::{Duration, Instant};

pub(crate) struct MiningMetrics {
    started: Instant,
    enabled_since: Option<Instant>,
    enabled_time: Duration,
    pub attempts: u128,
    pub blocks_found: u64,
}
impl MiningMetrics {
    pub fn new(enabled: bool) -> Self {
        let now = Instant::now();
        Self {
            started: now,
            enabled_since: enabled.then_some(now),
            enabled_time: Duration::ZERO,
            attempts: 0,
            blocks_found: 0,
        }
    }
    pub fn set_enabled(&mut self, enabled: bool, now: Instant) {
        match (enabled, self.enabled_since) {
            (false, Some(since)) => {
                self.enabled_time += now.duration_since(since);
                self.enabled_since = None;
            }
            (true, None) => self.enabled_since = Some(now),
            _ => {}
        }
    }
    pub fn snapshot(&self, now: Instant) -> serde_json::Value {
        let active = self.enabled_time
            + self
                .enabled_since
                .map_or(Duration::ZERO, |since| now.duration_since(since));
        let ms = active.as_millis();
        serde_json::json!({
            "attempts": self.attempts.to_string(),
            "blocks_found": self.blocks_found.to_string(),
            "uptime_ms": now.duration_since(self.started).as_millis().to_string(),
            "enabled_ms": ms.to_string(),
            "average_hps": (self.attempts * 1000).checked_div(ms).map(|rate| rate.to_string()),
        })
    }
}

/// `mine` leaves a successful nonce in place; failed attempts advance it except at MAX.
pub(crate) fn attempted(start: u64, end: u64, budget: u64) -> u128 {
    (u128::from(end - start) + 1).min(u128::from(budget))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn counts_success_exhaustion_and_last_nonce() {
        assert_eq!(attempted(10, 10, 100), 1);
        assert_eq!(attempted(10, 13, 100), 4);
        assert_eq!(attempted(10, 14, 4), 4);
        assert_eq!(attempted(u64::MAX, u64::MAX, 4), 1);
        assert_eq!(attempted(u64::MAX - 1, u64::MAX, 1), 1);
        assert_eq!(attempted(0, 0, 0), 0);
    }
    #[test]
    fn pause_resume_and_repeated_commands_preserve_exact_totals() {
        let mut m = MiningMetrics::new(false);
        let t = m.started;
        assert_eq!(m.snapshot(t)["average_hps"], serde_json::Value::Null);
        m.set_enabled(true, t + Duration::from_secs(2));
        m.set_enabled(true, t + Duration::from_secs(3));
        m.attempts = 10;
        m.set_enabled(false, t + Duration::from_secs(4));
        m.set_enabled(false, t + Duration::from_secs(5));
        let stopped = m.snapshot(t + Duration::from_secs(9));
        assert_eq!(stopped["enabled_ms"], "2000");
        assert_eq!(stopped["average_hps"], "5");
        m.set_enabled(true, t + Duration::from_secs(10));
        m.attempts = 30;
        let resumed = m.snapshot(t + Duration::from_secs(11));
        assert_eq!(resumed["uptime_ms"], "11000");
        assert_eq!(resumed["enabled_ms"], "3000");
        assert_eq!(resumed["average_hps"], "10");
        assert_eq!(MiningMetrics::new(false).attempts, 0);
    }
}
