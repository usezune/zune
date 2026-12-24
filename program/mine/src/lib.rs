//! ZUNE's mine: 60% of a mined coin sits here and only comes out through work. No owner, no pause, no settings: only these rules.
//!
//! * The puzzle is Equihash (96,5), the same family Zcash is mined with, on SHA-256. It needs a few megabytes of memory to solve and 32 hashes to check.
//! * A round lasts a minute. Its coins are shared by the work done in it. A round without work gives nothing and costs nothing.
//! * It starts at 1/15,750th of the mine a round and halves each time half of what was left is gone, like Zcash's own halvings.
#![no_std]
#[path = "../../src/state.rs"]
#[allow(dead_code)]
mod state;
#[macro_use]
#[path = "../../src/contact.rs"]
mod contact;
use pinocchio::{cpi::{Seed, Signer}, error::ProgramError, sysvars::{clock::Clock, rent::Rent, Sysvar}, AccountView, Address, ProgramResult};
use pinocchio_system::instructions::{Allocate, Assign, CreateAccount, Transfer as SolTransfer};
use pinocchio_token::instructions::{InitializeAccount3, Transfer};
use solana_define_syscall::definitions::sol_sha256;
use state::{Field, Key, Mine, Miner};
#[cfg(any(target_os = "solana", target_arch = "bpf"))]
mod start { pinocchio::program_entrypoint!(super::process, 10); pinocchio::default_allocator!(); pinocchio::nostd_panic_handler!(); }

const ROUND: i64 = 60; const KEEP: u32 = 600; const TARGET: u32 = 150; const FEE: u64 = 10_000; const ROUNDS_LEN: usize = 32 + KEEP as usize * 16;
const SLOTS: Address = Address::from_str_const("SysvarS1otHashes111111111111111111111111111");
contact!("ZUNE mine");
#[repr(u32)]
pub enum E { Signer = 1, Account, Coin, TooEarly, Proof, Difficulty, Nonce, Nothing }
impl From<E> for ProgramError { fn from(e: E) -> Self { ProgramError::Custom(e as u32) } }
fn need(ok: bool, e: E) -> ProgramResult { if ok { Ok(()) } else { Err(e.into()) } }
struct Args<'a>(&'a [u8]);
impl Args<'_> { fn next<T: Field>(&mut self) -> Result<T, ProgramError> { if self.0.len() < T::N { return Err(ProgramError::InvalidInstructionData); } let (a, b) = self.0.split_at(T::N); self.0 = b; Ok(T::get(a)) } fn end(&self) -> ProgramResult { if self.0.is_empty() { Ok(()) } else { Err(ProgramError::InvalidInstructionData) } } }
fn now() -> Result<i64, ProgramError> { Ok(Clock::get()?.unix_timestamp) }
fn sha(parts: &[&[u8]]) -> Key { let mut o = [0; 32]; unsafe { sol_sha256(parts.as_ptr() as *const u8, parts.len() as u64, o.as_mut_ptr()); } o }
fn make(a: &mut AccountView, size: usize, owner: &Address, payer: &AccountView, seeds: &[Seed]) -> ProgramResult {
    let rent = Rent::get()?.try_minimum_balance(size)?; let s = [Signer::from(seeds)]; if a.lamports() == 0 { return CreateAccount { from: payer, to: a, lamports: rent, space: size as u64, owner }.invoke_signed(&s); }
    if a.lamports() < rent { SolTransfer { from: payer, to: a, lamports: rent - a.lamports() }.invoke()?; } Allocate { account: a, space: size as u64 }.invoke_signed(&s)?; Assign { account: a, owner }.invoke_signed(&s)
}
fn holds(a: &AccountView, mint: &Key, owner: &Key) -> ProgramResult { need(a.owned_by(&pinocchio_token::ID), E::Account)?; let d = a.try_borrow()?; need(d.len() == 165 && d[108] == 1 && d[..32] == mint[..] && d[32..64] == owner[..], E::Account) }
/// The past rounds of a mine, a ring of (coins, work)
fn rounds_ok(a: &AccountView, mint: &Key, p: &Address) -> ProgramResult { need(a.owned_by(p), E::Account)?; let d = a.try_borrow()?; need(d.len() == ROUNDS_LEN && d[..32] == mint[..], E::Account) }
/// Moves the share of a finished round to what the miner can claim. A round older than the ring is lost, so ZUNE settles for everyone in time; anybody can.
fn settle(m: &Mine, rounds: &AccountView, w: &mut Miner) -> ProgramResult { if w.work == 0 || w.seq >= m.seq { return Ok(()); } if m.seq - w.seq <= KEEP { let d = rounds.try_borrow()?; let i = 32 + (w.seq % KEEP) as usize * 16; let (coins, work) = (u64::get(&d[i..i + 8]), u64::get(&d[i + 8..i + 16])); w.claimable += (coins as u128 * w.work as u128 / work as u128) as u64; } w.work = 0; Ok(()) }
/// Coins for one round: halves when half is gone, again at a quarter, and so on.
fn prize(m: &Mine) -> u64 { let mut era = 0; while era < 40 && m.left <= m.total >> (era + 1) { era += 1; } (m.total / 15_750 >> era).min(m.left) }
fn challenge(old: &Key, slots: &AccountView, seq: u32) -> Result<Key, ProgramError> { need(*slots.address() == SLOTS, E::Account)?; let d = slots.try_borrow()?; Ok(sha(&[old, &d[8..48], &seq.to_le_bytes()])) }

/// Equihash (96,5): 32 different numbers below 2^17 whose 96-bit strings cancel out, 16 more bits at every level, in one fixed order.
fn solved(seed: &Key, packed: &[u8; 68]) -> bool {
    let mut n = [0u32; 32]; for (i, x) in n.iter_mut().enumerate() { let bit = i * 17; let b = bit / 8; let mut v = 0u32; for j in 0..4 { v = v << 8 | *packed.get(b + j).unwrap_or(&0) as u32; } *x = v >> (15 - bit % 8) & 0x1ffff; }
    let mut x = [[0u16; 6]; 32]; for i in 0..32 { let h = sha(&[seed, &(n[i] >> 1).to_le_bytes()]); let o = (n[i] & 1) as usize * 12; for j in 0..6 { x[i][j] = u16::from_be_bytes([h[o + j * 2], h[o + j * 2 + 1]]); } }
    let mut size = 1; for level in 0..5 { let mut i = 0; while i < 32 { if n[i] >= n[i + size] { return false; } for j in 0..6 { x[i][j] ^= x[i + size][j]; } if x[i][level] != 0 { return false; } i += size * 2; } size *= 2; }
    if x[0][5] != 0 { return false; } for i in 0..32 { for j in 0..i { if n[i] == n[j] { return false; } } } true
}

pub fn process(p: &Address, a: &mut [AccountView], data: &[u8]) -> ProgramResult {
    let (tag, rest) = data.split_first().ok_or(ProgramError::InvalidInstructionData)?; let mut d = Args(rest);
    match (*tag, a) {
        // 0 open a mine and fill it. The coin's supply must be fixed
        (0, [payer, mint, mine, rounds, vault, source, fee_receiver, slots, token, _system]) => {
            let total: u64 = d.next()?; d.end()?; need(payer.is_signer(), E::Signer)?; need(*token.address() == pinocchio_token::ID, E::Account)?; need(total >= 1_000_000_000_000, E::Coin)?; { need(mint.owned_by(&pinocchio_token::ID), E::Coin)?; let x = mint.try_borrow()?; need(x.len() == 82 && x[..4] == [0; 4] && x[45] == 1 && x[46..50] == [0; 4], E::Coin)?; }
            let key = *mint.address().as_array(); let (mine_at, bump) = Address::find_program_address(&[b"mine", &key], p); let (rounds_at, rounds_bump) = Address::find_program_address(&[b"rounds", &key], p); let (vault_at, vault_bump) = Address::find_program_address(&[b"vault", &key], p); need(*mine.address() == mine_at && *rounds.address() == rounds_at && *vault.address() == vault_at, E::Account)?;
            let b = [bump]; make(mine, Mine::LEN, p, payer, &[Seed::from(b"mine".as_ref()), Seed::from(&key), Seed::from(&b)])?; let b = [rounds_bump]; make(rounds, ROUNDS_LEN, p, payer, &[Seed::from(b"rounds".as_ref()), Seed::from(&key), Seed::from(&b)])?; let b = [vault_bump]; make(vault, 165, &pinocchio_token::ID, payer, &[Seed::from(b"vault".as_ref()), Seed::from(&key), Seed::from(&b)])?;
            rounds.try_borrow_mut()?[..32].copy_from_slice(&key); InitializeAccount3::new(vault, mint, &mine_at).invoke_with_unverified_program(&pinocchio_token::ID)?; Transfer::<&AccountView>::new(source, vault, payer, total).invoke_with_unverified_program(&pinocchio_token::ID)?;
            Mine { bump, vault_bump, mint: key, fee_receiver: *fee_receiver.address().as_array(), total, left: total, seq: 0, start: now()?, challenge: challenge(&key, slots, 0)?, difficulty: 1, results: 0, work: 0 }.save(mine)
        }
        // 1 a miner: a key that can only mine, and the wallet its coins go to
        (1, [key, mine, miner, _system]) => { let owner: Key = d.next()?; d.end()?; need(key.is_signer(), E::Signer)?; let m = Mine::load(mine, p)?; let k = *key.address().as_array(); let (at, bump) = Address::find_program_address(&[b"miner", &m.mint, &k], p); need(*miner.address() == at, E::Account)?; let b = [bump]; make(miner, Miner::LEN, p, key, &[Seed::from(b"miner".as_ref()), Seed::from(&m.mint), Seed::from(&k), Seed::from(&b)])?; Miner { bump, mint: m.mint, key: k, owner, seq: 0, challenge: [0; 32], nonce: 0, work: 0, claimable: 0, total: 0 }.save(miner) }
        // 2 bring a result. The difficulty is part of the puzzle, so it can't be raised after a lucky find
        (2, [key, mine, rounds, miner, fee_receiver, _system]) => {
            let (nonce, difficulty, packed): (u64, u64, [u8; 68]) = (d.next()?, d.next()?, d.next()?); d.end()?; let mut m = Mine::load(mine, p)?; let mut w = Miner::load(miner, p)?; rounds_ok(rounds, &m.mint, p)?; need(key.is_signer() && *key.address().as_array() == w.key && w.mint == m.mint, E::Signer)?; need(*fee_receiver.address().as_array() == m.fee_receiver, E::Account)?;
            need(difficulty >= m.difficulty && difficulty <= 1 << 40, E::Difficulty)?; settle(&m, rounds, &mut w)?; need(w.challenge != m.challenge || nonce > w.nonce, E::Nonce)?; w.challenge = m.challenge; w.nonce = nonce;
            let seed = sha(&[b"zune-mine-1", &m.challenge, &w.key, &difficulty.to_le_bytes(), &nonce.to_le_bytes()]); let h = sha(&[&seed, &packed]); let mut top = [0; 8]; top.copy_from_slice(&h[..8]); need(u64::from_be_bytes(top) <= u64::MAX / difficulty, E::Difficulty)?; need(solved(&seed, &packed), E::Proof)?;
            w.seq = m.seq; w.work += difficulty; m.work += difficulty; m.results += 1; w.save(miner)?; m.save(mine)?; SolTransfer { from: key, to: fee_receiver, lamports: FEE }.invoke()
        }
        // 3 anyone: end a round after its minute
        (3, [mine, rounds, slots]) => {
            d.end()?; let mut m = Mine::load(mine, p)?; rounds_ok(rounds, &m.mint, p)?; let t = now()?; need(t >= m.start + ROUND, E::TooEarly)?;
            if m.work > 0 { let n = prize(&m); let i = 32 + (m.seq % KEEP) as usize * 16; let mut r = rounds.try_borrow_mut()?; r[i..i + 8].copy_from_slice(&n.to_le_bytes()); r[i + 8..i + 16].copy_from_slice(&m.work.to_le_bytes()); m.left -= n; m.seq += 1; }
            if m.results > TARGET * 2 { m.difficulty = (m.difficulty * 2).min(1 << 40); } else if m.results < TARGET / 2 { m.difficulty = (m.difficulty / 2).max(1); }
            m.challenge = challenge(&m.challenge, slots, m.seq)?; m.results = 0; m.work = 0; m.start = t; m.save(mine)
        }
        // 4 anyone: count a finished round, so it isn't lost
        (4, [mine, rounds, miner]) => { d.end()?; let m = Mine::load(mine, p)?; rounds_ok(rounds, &m.mint, p)?; let mut w = Miner::load(miner, p)?; need(w.mint == m.mint, E::Account)?; settle(&m, rounds, &mut w)?; w.save(miner) }
        // 5 anyone: pay a miner's coins to its wallet
        (5, [mine, rounds, miner, vault, to, token]) => {
            d.end()?; let m = Mine::load(mine, p)?; rounds_ok(rounds, &m.mint, p)?; let mut w = Miner::load(miner, p)?; need(w.mint == m.mint && *token.address() == pinocchio_token::ID, E::Account)?; settle(&m, rounds, &mut w)?; let n = core::mem::take(&mut w.claimable); need(n > 0, E::Nothing)?; w.total += n; w.save(miner)?; holds(to, &m.mint, &w.owner)?; need(Address::create_program_address(&[b"vault", &m.mint, &[m.vault_bump]], p).ok().as_ref() == Some(vault.address()), E::Account)?;
            let b = [m.bump]; Transfer::<&AccountView>::new(vault, to, mine, n).invoke_signed_with_unverified_program(&[Signer::from(&[Seed::from(b"mine".as_ref()), Seed::from(&m.mint), Seed::from(&b)])], &pinocchio_token::ID)
        }
        // 6 done mining: the key gets its rent back
        (6, [key, miner]) => { d.end()?; let w = Miner::load(miner, p)?; need(key.is_signer() && *key.address().as_array() == w.key, E::Signer)?; need(w.work == 0 && w.claimable == 0, E::Nothing)?; let n = miner.lamports(); key.set_lamports(key.lamports() + n); miner.set_lamports(0); miner.close() }
        _ => Err(ProgramError::InvalidInstructionData),
    }
}
