//! Persistent transport identity; unrelated to wallet signing keys.
use libp2p::identity::Keypair;
use std::io::{Read, Write};

pub(crate) fn load_or_create(path: Option<&str>) -> Result<Keypair, String> {
    let Some(path) = path else {
        return Ok(Keypair::generate_ed25519());
    };
    let load = || -> Result<Keypair, String> {
        let mut bytes = Vec::new();
        std::fs::File::open(path)
            .map_err(|e| e.to_string())?
            .take(4097)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
        if bytes.len() > 4096 {
            return Err("P2P identity file exceeds size limit".into());
        }
        Keypair::from_protobuf_encoding(&bytes)
            .map_err(|_| "Invalid P2P identity file; refusing to replace it".into())
    };
    match std::fs::File::open(path) {
        Ok(_) => return load(),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(e.to_string()),
    }
    let key = Keypair::generate_ed25519();
    let bytes = key.to_protobuf_encoding().map_err(|e| e.to_string())?;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    match options.open(path) {
        Ok(mut file) => {
            file.write_all(&bytes)
                .and_then(|_| file.sync_all())
                .map_err(|e| e.to_string())?;
            Ok(key)
        }
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => load(),
        Err(e) => Err(e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn persistent_identity_survives_restart_and_corruption_fails_closed() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("transport.key");
        let path = path.to_str().unwrap();
        let first = load_or_create(Some(path)).unwrap().public();
        assert_eq!(first, load_or_create(Some(path)).unwrap().public());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(path).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        for bad in [vec![], vec![0; 12], vec![0; 4097]] {
            std::fs::write(path, &bad).unwrap();
            assert!(load_or_create(Some(path)).is_err());
            assert_eq!(std::fs::read(path).unwrap(), bad);
        }
        assert_ne!(
            load_or_create(None).unwrap().public(),
            load_or_create(None).unwrap().public()
        );
    }
}
