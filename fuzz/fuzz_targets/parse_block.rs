#![no_main]
libfuzzer_sys::fuzz_target!(|data: &[u8]| {
    if let Ok(block) = aether_core::wire::block(data) {
        let _ = block.id();
        for tx in &block.transactions {
            let _ = tx.verify(block.header.chain_id);
        }
    }
});
