//! The accounts this program owns. Plain little-endian fields behind a one-byte tag, read into a copy and written back whole.
use pinocchio::{error::ProgramError, AccountView, Address};

pub trait Field: Sized { const N: usize; fn get(b: &[u8]) -> Self; fn put(&self, b: &mut [u8]); }
macro_rules! number { ($($t:ty),*) => { $(impl Field for $t {
    const N: usize = core::mem::size_of::<$t>();
    fn get(b: &[u8]) -> Self { let mut x = [0; core::mem::size_of::<$t>()]; x.copy_from_slice(b); <$t>::from_le_bytes(x) }
    fn put(&self, b: &mut [u8]) { b.copy_from_slice(&self.to_le_bytes()) }
})* } }
number!(u8, u32, u64, i64);
impl<const S: usize> Field for [u8; S] {
    const N: usize = S;
    fn get(b: &[u8]) -> Self { let mut x = [0; S]; x.copy_from_slice(b); x }
    fn put(&self, b: &mut [u8]) { b.copy_from_slice(self) }
}
macro_rules! state { ($name:ident, $tag:expr, { $($f:ident: $t:ty),* $(,)? }) => {
    #[derive(Clone)]
    pub struct $name { $(pub $f: $t),* }
    impl $name {
        pub const LEN: usize = 1 $(+ <$t as Field>::N)*;
        pub fn load(a: &AccountView, program: &Address) -> Result<Self, ProgramError> {
            if !a.owned_by(program) { return Err(ProgramError::InvalidAccountOwner); }
            let d = a.try_borrow()?;
            if d.len() != Self::LEN || d[0] != $tag { return Err(ProgramError::InvalidAccountData); }
            let mut _at = 1; $(let $f = <$t as Field>::get(&d[_at.._at + <$t as Field>::N]); _at += <$t as Field>::N;)*
            Ok(Self { $($f),* })
        }
        pub fn save(&self, a: &mut AccountView) -> Result<(), ProgramError> {
            let mut d = a.try_borrow_mut()?;
            if d.len() != Self::LEN { return Err(ProgramError::InvalidAccountData); }
            d[0] = $tag; let mut _at = 1; $(self.$f.put(&mut d[_at.._at + <$t as Field>::N]); _at += <$t as Field>::N;)*
            Ok(())
        }
    }
} }
pub type Key = [u8; 32];

state!(Config, 1, {
    bump: u8, paused: u8, admin: Key, guardian: Key, server: Key, cosigner: Key, fee_receiver: Key, fee: u64, timeout: i64,
    // a proposed change; proposed_at is 0 when there is none
    proposed_at: i64, new_admin: Key, new_guardian: Key, new_server: Key, new_cosigner: Key, new_fee_receiver: Key, new_fee: u64, new_timeout: i64,
});
state!(Coin, 2, {
    bump: u8, vault_bump: u8, linked: u8, paused: u8, kind: u8, mint: Key, rune_block: u64, rune_tx: u32, min: u64, cap: u64, day: i64, out_today: u64, in_today: u64,
    seq: u64, locked: u64, paid: u64, refunded: u64, released: u64, new_cap: u64, new_cap_at: i64,
});
pub const LOCKED: u8 = 0; pub const APPROVED: u8 = 1; pub const SENT: u8 = 2; pub const REFUNDED: u8 = 3;
state!(Request, 3, { bump: u8, status: u8, kind: u8, mint: Key, user: Key, seq: u64, id: u64, amount: u64, zcash: [u8; 20], at: i64, refund_at: i64, txid: Key, expiry: u32 });
state!(Receipt, 4, { bump: u8, mint: Key, txid: Key, vout: u32, amount: u64, recipient: Key, at: i64 });

// ---- Zero mode: the rune itself trades here, with no token. Coin.kind is ZERO and `mint` is just the coin's id.
pub const TOKEN: u8 = 0; pub const ZERO: u8 = 1;
/// Who owns a balance: a Solana wallet, or a Zcash wallet (sha256 of its public key). Kept apart, so one can never pass for the other.
pub const SOLANA: u8 = 0; pub const ZCASH: u8 = 1;
state!(Pool, 5, { bump: u8, vault_bump: u8, id: Key, maker: Key, maker_bps: u32, zune_bps: u32, zec: u64, runes: u64, maker_fees: u64, zune_fees: u64, maker_total: u64, trades: u64 });
state!(Balance, 6, { bump: u8, kind: u8, id: Key, owner: Key, runes: u64 });
state!(Purse, 7, { bump: u8, owner: Key, nonce: u64 });
// ---- the mine (its own program)
state!(Mine, 1, { bump: u8, vault_bump: u8, mint: Key, fee_receiver: Key, total: u64, left: u64, seq: u32, start: i64, challenge: Key, difficulty: u64, results: u32, work: u64 });
state!(Miner, 2, { bump: u8, mint: Key, key: Key, owner: Key, seq: u32, challenge: Key, nonce: u64, work: u64, claimable: u64, total: u64 });
