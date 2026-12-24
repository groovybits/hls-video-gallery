// The CLI and the local player use the same title search.
pub fn contains(title: &str, query: &str) -> bool {
    title.to_lowercase().contains(&query.to_lowercase())
}

#[cfg(target_arch = "wasm32")]
mod web {
    const LIMIT: usize = 4096;
    static mut INPUT: [u8; LIMIT] = [0; LIMIT];
    #[no_mangle]
    pub extern "C" fn buffer() -> *mut u8 {
        std::ptr::addr_of_mut!(INPUT).cast()
    }
    #[no_mangle]
    pub extern "C" fn matches(title: usize, query: usize) -> u32 {
        let Some(end) = title.checked_add(query).filter(|&n| n <= LIMIT) else {
            return 0;
        };
        // The single-threaded module makes no imports or JS callbacks while reading INPUT.
        let bytes = unsafe { std::slice::from_raw_parts(buffer(), end) };
        let (left, right) = bytes.split_at(title);
        match (std::str::from_utf8(left), std::str::from_utf8(right)) {
            (Ok(t), Ok(q)) => super::contains(t, q) as u32,
            _ => 0,
        }
    }
}
#[cfg(test)]
#[test]
fn titles() {
    assert!(contains("Étude 01", "étude"));
    assert!(!contains("Tape 10", "01"));
}
