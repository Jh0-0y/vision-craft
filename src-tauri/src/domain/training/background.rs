//! Background auto fill (ADR-012 decision 11): half from each kind (images or tiles with other
//! classes only, and empty ones), the short kind's share going to the other, spread evenly over
//! source and time.

use sha2::{Digest, Sha256};

/// `k` items spread evenly over `pool` (already in source and time order). The seed shifts the
/// phase, so the same seed picks the same items.
pub fn even<T: Clone>(pool: &[T], k: usize, seed: u32) -> Vec<T> {
    let n = pool.len() as u64;
    let k64 = k as u64;
    if k64 >= n {
        return pool.to_vec();
    }
    if k == 0 {
        return Vec::new();
    }
    let h = Sha256::digest(format!("{seed}:background"));
    let off = u64::from_be_bytes(h[..8].try_into().expect("8 bytes")) % n;
    // Steps of n/k from the phase: distinct because n > k, and below n.
    (0..k64)
        .map(|i| pool[((i * n + off) / k64) as usize].clone())
        .collect()
}

/// Splits `k` over the two kinds half and half (other classes get the smaller half), moving what
/// one kind lacks to the other.
pub fn fill<T: Clone>(other: &[T], empty: &[T], k: usize, seed: u32) -> Vec<T> {
    let mut a = k / 2;
    let mut b = k - a;
    if other.len() < a {
        b += a - other.len();
        a = other.len();
    }
    if empty.len() < b {
        a = (a + b - empty.len()).min(other.len());
        b = empty.len();
    }
    let mut out = even(other, a, seed);
    out.extend(even(empty, b, seed));
    out
}

/// Background share: `pct` % of the training images (tiles), rounded down.
pub fn target(pct: u32, training: usize) -> usize {
    (u64::from(pct) * training as u64 / 100) as usize
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn even_spreads_over_the_whole_pool_and_follows_the_seed() {
        let pool: Vec<u32> = (0..100).collect();
        let a = even(&pool, 10, 3);
        assert_eq!(a.len(), 10);
        // One pick in each tenth.
        for (i, v) in a.iter().enumerate() {
            assert_eq!(*v as usize / 10, i, "{a:?}");
        }
        assert_eq!(a, even(&pool, 10, 3), "same seed, same picks");
        assert!(
            (0..20).any(|s| even(&pool, 10, s) != a),
            "the seed moves the phase"
        );
        assert_eq!(even(&pool, 0, 3), Vec::<u32>::new());
        assert_eq!(
            even(&pool[..3], 5, 3),
            vec![0, 1, 2],
            "asking more takes all"
        );
    }

    #[test]
    fn fill_takes_half_from_each_kind_and_moves_the_rest_when_one_is_short() {
        let other: Vec<u32> = (0..50).collect();
        let empty: Vec<u32> = (100..150).collect();
        let n = |v: &[u32], lo: u32| v.iter().filter(|x| **x >= lo).count();
        let r = fill(&other, &empty, 10, 0);
        assert_eq!((r.len(), n(&r, 100)), (10, 5));
        let r = fill(&other, &empty, 7, 0);
        assert_eq!((r.len(), n(&r, 100)), (7, 4), "the odd one goes to empty");
        let r = fill(&other[..2], &empty, 10, 0);
        assert_eq!((r.len(), n(&r, 100)), (10, 8), "other short");
        let r = fill(&other, &empty[..1], 10, 0);
        assert_eq!((r.len(), n(&r, 100)), (10, 1), "empty short");
        let r = fill(&other[..2], &empty[..3], 10, 0);
        assert_eq!(r.len(), 5, "both short: all of both");
    }

    #[test]
    fn target_is_a_share_of_the_training_images() {
        assert_eq!(target(10, 95), 9);
        assert_eq!(target(10, 100), 10);
        assert_eq!(target(0, 100), 0);
        assert_eq!(target(10, 9), 0);
    }
}
