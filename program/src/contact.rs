//! Who to tell about a security problem, readable from the program itself (the "security.txt" standard for Solana). Text only: no code uses it.
macro_rules! contact { ($name:expr) => {
    #[cfg(any(target_os = "solana", target_arch = "bpf"))]
    #[used]
    #[no_mangle]
    pub static SECURITY_TXT: [u8; TEXT.len()] = { let mut b = [0u8; TEXT.len()]; let t = TEXT.as_bytes(); let mut i = 0; while i < t.len() { b[i] = t[i]; i += 1; } b };
    #[cfg(any(target_os = "solana", target_arch = "bpf"))]
    const TEXT: &str = concat!("=======BEGIN SECURITY.TXT V1=======\0",
        "name\0", $name, "\0", "project_url\0https://usezune.xyz\0", "contacts\0link:https://github.com/usezune/zune/security\0",
        "policy\0https://github.com/usezune/zune/blob/main/SECURITY.md\0", "preferred_languages\0en\0", "source_code\0https://github.com/usezune/zune\0",
        "=======END SECURITY.TXT V1=======\0");
} }
