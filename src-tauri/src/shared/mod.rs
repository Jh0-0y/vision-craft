//! Cross-domain infrastructure. Must not import `tauri`.

pub mod copy_in;
pub mod db;
pub mod error;

/// A path's file name in NFC, so a macOS (NFD) name and a Windows (NFC) name of the same text
/// compare equal and show the same.
pub fn nfc_name(path: &std::path::Path) -> String {
    let name = path
        .file_name()
        .map_or_else(|| path.to_string_lossy(), |n| n.to_string_lossy());
    nfc(&name)
}

pub fn nfc(s: &str) -> String {
    icu_normalizer::ComposingNormalizerBorrowed::new_nfc()
        .normalize(s)
        .into_owned()
}

#[cfg(test)]
mod tests {
    #[test]
    fn nfd_and_nfc_names_match() {
        let nfd = "\u{1100}\u{1161}.png"; // 가 as two jamo (macOS)
        assert_eq!(super::nfc(nfd), "\u{AC00}.png");
        assert_eq!(
            super::nfc_name(std::path::Path::new(&format!("x/{nfd}"))),
            "\u{AC00}.png"
        );
    }
}
