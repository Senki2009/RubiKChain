#![no_main]
libfuzzer_sys::fuzz_target!(|data: &[u8]| {
    if let Ok(tx) = aether_core::wire::transaction(data) {
        let _ = tx.verify(tx.chain_id);
        let _ = tx.id();
    }
});
