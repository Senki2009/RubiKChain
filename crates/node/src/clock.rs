//! Wall-clock source. Scripted readings exist only in unit-test builds.
#[derive(Default)]
pub(crate) struct Clock {
    #[cfg(test)]
    readings: std::cell::RefCell<std::collections::VecDeque<u64>>,
}

impl Clock {
    pub(crate) fn now(&self) -> Result<u64, String> {
        #[cfg(test)]
        {
            let mut readings = self.readings.borrow_mut();
            if readings.len() > 1 {
                return Ok(readings.pop_front().unwrap());
            }
            if let Some(time) = readings.front() {
                return Ok(*time);
            }
        }
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .map_err(|_| "system clock precedes Unix epoch".into())
    }

    #[cfg(test)]
    pub(crate) fn set(&self, times: impl IntoIterator<Item = u64>) {
        *self.readings.borrow_mut() = times.into_iter().collect();
    }
}
