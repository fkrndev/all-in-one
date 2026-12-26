//! Downloads an extra tool once, and uses it only if its content is exactly what was expected.

use sha2::{Digest, Sha256};
use std::io::Read;
use std::path::{Path, PathBuf};

pub struct Archive {
    pub url: &'static str,
    pub name: &'static str,
    pub checksum: &'static str,
    /// What to unpack; empty means everything.
    pub members: &'static [&'static str],
}

/// The finished folder appears at `place` as a whole, or not at all.
pub async fn install(archive: &Archive, place: &Path) -> Result<(), String> {
    let draft = place.with_extension("part");
    // Left over from an interrupted download.
    let _ = std::fs::remove_dir_all(&draft);
    std::fs::create_dir_all(&draft).map_err(|e| e.to_string())?;
    let result = fetch(archive, &draft, place).await;
    let _ = std::fs::remove_dir_all(&draft);
    result
}

/// A single file; while it is on its way it ends in `.part`, and its size tells how far it is.
pub async fn file(url: &str, expected: &str, place: &Path) -> Result<(), String> {
    let draft = place.with_extension("part");
    let result = async {
        load(url, &draft, expected).await?;
        std::fs::rename(&draft, place).map_err(|e| format!("The download could not be put in place: {e}"))
    }
    .await;
    if result.is_err() {
        let _ = std::fs::remove_file(&draft);
    }
    result
}

async fn fetch(archive: &Archive, draft: &Path, place: &Path) -> Result<(), String> {
    // The `curl` and `tar` that come with Windows, by full path, so no other program on PATH is taken for them.
    let system = PathBuf::from(std::env::var_os("SystemRoot").ok_or("Windows folder not found")?).join("System32");
    let file = draft.join(archive.name);
    let (file_text, draft_text) = (file.display().to_string(), draft.display().to_string());
    load(archive.url, &file, archive.checksum).await?;
    let mut args = vec!["-xf", &file_text, "-C", &draft_text];
    args.extend(archive.members);
    crate::run(system.join("tar.exe"), &args, 300).await.map_err(|e| format!("The download could not be unpacked: {e}"))?;
    std::fs::remove_file(&file).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_dir_all(place);
    std::fs::rename(draft, place).map_err(|e| format!("The download could not be put in place: {e}"))
}

async fn load(url: &str, file: &Path, expected: &str) -> Result<(), String> {
    let system = PathBuf::from(std::env::var_os("SystemRoot").ok_or("Windows folder not found")?).join("System32");
    crate::run(system.join("curl.exe"), &["-fsSL", "--proto", "=https", "--proto-redir", "=https", "--retry", "2", "-o", &file.display().to_string(), url], 1800)
        .await
        .map_err(|e| format!("The download failed: {e}"))?;
    let path = file.to_owned();
    let sum = tauri::async_runtime::spawn_blocking(move || checksum(&path)).await.map_err(|e| e.to_string())??;
    if sum == expected { Ok(()) } else { Err("The downloaded file is not the expected one, so it was deleted.".into()) }
}

pub fn checksum(path: &Path) -> Result<String, String> {
    let mut file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut hash = Sha256::new();
    let mut chunk = vec![0; 1 << 20];
    loop {
        match file.read(&mut chunk).map_err(|e| e.to_string())? {
            0 => break,
            count => hash.update(&chunk[..count]),
        }
    }
    Ok(hash.finalize().iter().map(|byte| format!("{byte:02x}")).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_download_is_known_by_its_content() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("x");
        std::fs::write(&path, "abc").unwrap();
        assert_eq!(checksum(&path).unwrap(), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }
}
