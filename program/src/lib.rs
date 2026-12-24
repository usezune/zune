//! ZUNE bridge: locks a coin on Solana while its rune is out on Zcash. It never creates or burns coins.
//!
//!   rune outside the Zcash vault == coins locked here (minus payouts still on their way)
//!
//! Rules that hold whatever ZUNE's server does:
//! * Coins leave a vault only with BOTH the server's and the co-signer's signature, or back to the holder who locked them.
//! * A payout is approved here, with its exact Zcash transaction id, before anyone signs it on Zcash. A request that was never approved can be
//!   refunded by anyone after its deadline, and can't be approved after it. So nobody is paid twice, and nobody waits on ZUNE forever.
//! * Never more comes back than was paid out, so even both keys together can't take coins that are locked for a payout.
//! * Each Zcash deposit counts once. Daily limits apply in both directions. Raising a limit or changing any key waits 48 hours in public.
#![no_std]
mod state;
mod zero;
#[macro_use]
mod contact;
use pinocchio::{cpi::{Seed, Signer}, error::ProgramError, sysvars::{clock::Clock, rent::Rent, Sysvar}, AccountView, Address, ProgramResult};
use pinocchio_system::instructions::{Allocate, Assign, CreateAccount, Transfer as SolTransfer};
use pinocchio_token::{instructions::{InitializeAccount3, Transfer}};
use state::*;
#[cfg(any(target_os = "solana", target_arch = "bpf"))]
mod start { pinocchio::program_entrypoint!(super::process, 16); pinocchio::default_allocator!(); pinocchio::nostd_panic_handler!(); }

contact!("ZUNE bridge");

pub const DELAY: i64 = 48 * 3600; const DAY: i64 = 86_400; const MAX_SUPPLY: u64 = 1_000_000_000_000_000; const MAX_FEE: u64 = 100_000_000;
const LOADER: Address = Address::from_str_const("BPFLoaderUpgradeab1e11111111111111111111111");

#[repr(u32)]
pub enum E { Signer = 1, Account, Paused, NotLinked, AlreadyLinked, Amount, Limit, Status, TooEarly, TooLate, NotAZuneCoin, Setting, NothingProposed, Address, Price, Order }
impl From<E> for ProgramError { fn from(e: E) -> Self { ProgramError::Custom(e as u32) } }
fn need(ok: bool, e: E) -> ProgramResult { if ok { Ok(()) } else { Err(e.into()) } }

struct Args<'a>(&'a [u8]);
impl Args<'_> {
    fn next<T: Field>(&mut self) -> Result<T, ProgramError> { if self.0.len() < T::N { return Err(ProgramError::InvalidInstructionData); } let (a, b) = self.0.split_at(T::N); self.0 = b; Ok(T::get(a)) }
    fn end(&self) -> ProgramResult { if self.0.is_empty() { Ok(()) } else { Err(ProgramError::InvalidInstructionData) } }
}
fn now() -> Result<i64, ProgramError> { Ok(Clock::get()?.unix_timestamp) }
fn is(a: &AccountView, k: &Key) -> bool { a.address().as_array() == k }
fn signed(a: &AccountView, k: &Key) -> ProgramResult { need(a.is_signer() && is(a, k), E::Signer) }
const TOKEN_2022: Address = Address::from_str_const("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
/// Coins may use either Solana token program. ZEC always uses the first.
fn token_program(a: &AccountView) -> ProgramResult { need(*a.address() == pinocchio_token::ID || *a.address() == TOKEN_2022, E::Account) }
/// A fixed-supply coin with 6 decimals that nobody can mint, freeze, tax or take back. The newer token program allows extras; only a name and picture are accepted.
fn plain_mint(a: &AccountView, token: &AccountView) -> ProgramResult {
    need(a.owned_by(token.address()), E::NotAZuneCoin)?; let d = a.try_borrow()?; need(d.len() == 82 || d.len() > 170, E::NotAZuneCoin)?;
    let supply = u64::get(&d[36..44]); need(d[..4] == [0; 4] && d[44] == 6 && d[45] == 1 && d[46..50] == [0; 4] && supply > 0 && supply <= MAX_SUPPLY, E::NotAZuneCoin)?;
    if d.len() > 82 { need(*token.address() == TOKEN_2022 && d[165] == 1, E::NotAZuneCoin)?; let mut i = 166; while i + 4 <= d.len() { let kind = u16::from_le_bytes([d[i], d[i + 1]]); if kind == 0 { break; } need(kind == 18 || kind == 19, E::NotAZuneCoin)?; i += 4 + u16::from_le_bytes([d[i + 2], d[i + 3]]) as usize; } }
    Ok(())
}
/// Both keys. They are kept different whenever settings change, so this is always two signatures.
fn both(c: &Config, server: &AccountView, cosigner: &AccountView) -> ProgramResult { signed(server, &c.server)?; signed(cosigner, &c.cosigner) }
fn config(a: &AccountView, p: &Address) -> Result<Config, ProgramError> { let c = Config::load(a, p)?; need(Address::create_program_address(&[b"config", &[c.bump]], p).ok().as_ref() == Some(a.address()), E::Account)?; Ok(c) }
/// Creates an account at a program address. Works even if someone sent SOL there first to get in the way.
fn make(a: &mut AccountView, size: usize, owner: &Address, payer: &AccountView, seeds: &[Seed]) -> ProgramResult {
    let rent = Rent::get()?.try_minimum_balance(size)?; let s = [Signer::from(seeds)];
    if a.lamports() == 0 { return CreateAccount { from: payer, to: a, lamports: rent, space: size as u64, owner }.invoke_signed(&s); }
    if a.lamports() < rent { SolTransfer { from: payer, to: a, lamports: rent - a.lamports() }.invoke()?; }
    Allocate { account: a, space: size as u64 }.invoke_signed(&s)?; Assign { account: a, owner }.invoke_signed(&s)
}
fn vault_ok(a: &AccountView, c: &Coin, p: &Address) -> ProgramResult { need(Address::create_program_address(&[b"vault", &c.mint, &[c.vault_bump]], p).ok().as_ref() == Some(a.address()), E::Account) }
fn holds(a: &AccountView, token: &AccountView, mint: &Key, owner: &Key) -> ProgramResult { need(a.owned_by(token.address()), E::Account)?; let d = a.try_borrow()?; need(d.len() == 165 || (d.len() > 165 && d[165] == 2), E::Account)?; need(d[108] == 1 && d[..32] == mint[..] && d[32..64] == owner[..], E::Account) }
fn send(token: &AccountView, from: &AccountView, to: &AccountView, by: &AccountView, amount: u64, signers: &[Signer]) -> ProgramResult { Transfer::<&AccountView>::new(from, to, by, amount).invoke_signed_with_unverified_program(signers, token.address()) }
fn pay_out(token: &AccountView, coin_account: &AccountView, c: &Coin, vault: &AccountView, to: &AccountView, amount: u64) -> ProgramResult { let b = [c.bump]; let s = [Seed::from(b"coin".as_ref()), Seed::from(&c.mint), Seed::from(&b)]; send(token, vault, to, coin_account, amount, &[Signer::from(&s)]) }
fn roll(c: &mut Coin, t: i64) { let d = t.div_euclid(DAY); if d != c.day { c.day = d; c.out_today = 0; c.in_today = 0; } }
fn add(a: u64, b: u64) -> Result<u64, ProgramError> { a.checked_add(b).ok_or(ProgramError::ArithmeticOverflow) }
fn settings_ok(admin: &Key, guardian: &Key, server: &Key, cosigner: &Key, receiver: &Key, fee: u64, timeout: i64) -> ProgramResult {
    let zero = [0u8; 32]; need([admin, guardian, server, cosigner, receiver].iter().all(|k| **k != zero) && server != cosigner && admin != cosigner && fee <= MAX_FEE && (3600..=30 * DAY).contains(&timeout), E::Setting)
}

pub fn process(p: &Address, a: &mut [AccountView], data: &[u8]) -> ProgramResult {
    let (tag, rest) = data.split_first().ok_or(ProgramError::InvalidInstructionData)?; let mut d = Args(rest);
    match (*tag, a) {
        // 0 init: only whoever may upgrade the program
        (0, [payer, cfg, program_data, _system]) => {
            let (admin, guardian, server, cosigner, fee_receiver, fee, timeout): (Key, Key, Key, Key, Key, u64, i64) = (d.next()?, d.next()?, d.next()?, d.next()?, d.next()?, d.next()?, d.next()?); d.end()?;
            settings_ok(&admin, &guardian, &server, &cosigner, &fee_receiver, fee, timeout)?;
            need(payer.is_signer() && *program_data.address() == Address::find_program_address(&[p.as_ref()], &LOADER).0 && program_data.owned_by(&LOADER), E::Signer)?;
            { let x = program_data.try_borrow()?; need(x.len() >= 45 && x[..4] == [3, 0, 0, 0] && x[12] == 1 && x[13..45] == payer.address().as_array()[..], E::Signer)?; }
            let (at, bump) = Address::find_program_address(&[b"config"], p); need(*cfg.address() == at, E::Account)?;
            let b = [bump]; let s = [Seed::from(b"config".as_ref()), Seed::from(&b)]; make(cfg, Config::LEN, p, payer, &s)?;
            let z = [0u8; 32]; Config { bump, paused: 0, admin, guardian, server, cosigner, fee_receiver, fee, timeout, proposed_at: 0, new_admin: z, new_guardian: z, new_server: z, new_cosigner: z, new_fee_receiver: z, new_fee: 0, new_timeout: 0 }.save(cfg)
        }
        // 1 register a coin: admin or server. Harmless alone, nothing moves until both keys link it
        (1, [admin, cfg, mint, coin, vault, token, _system]) => {
            let (min, cap): (u64, u64) = (d.next()?, d.next()?); d.end()?; let c = config(cfg, p)?; if signed(admin, &c.admin).is_err() { signed(admin, &c.server)?; } token_program(token)?; need(min > 0 && cap >= min && cap <= MAX_SUPPLY, E::Setting)?;
            plain_mint(mint, token)?;
            let key = *mint.address().as_array(); let (coin_at, bump) = Address::find_program_address(&[b"coin", &key], p); let (vault_at, vault_bump) = Address::find_program_address(&[b"vault", &key], p); need(*coin.address() == coin_at && *vault.address() == vault_at, E::Account)?;
            let b = [bump]; let s = [Seed::from(b"coin".as_ref()), Seed::from(&key), Seed::from(&b)]; make(coin, Coin::LEN, p, admin, &s)?;
            let b = [vault_bump]; let s = [Seed::from(b"vault".as_ref()), Seed::from(&key), Seed::from(&b)]; make(vault, 165, token.address(), admin, &s)?;
            InitializeAccount3::new(vault, mint, &coin_at).invoke_with_unverified_program(token.address())?;
            Coin { bump, vault_bump, linked: 0, paused: 0, kind: TOKEN, mint: key, rune_block: 0, rune_tx: 0, min, cap, day: 0, out_today: 0, in_today: 0, seq: 0, locked: 0, paid: 0, refunded: 0, released: 0, new_cap: 0, new_cap_at: 0 }.save(coin)
        }
        // 2 link the coin to its finished rune, once
        (2, [server, cosigner, cfg, coin]) => {
            let (block, tx): (u64, u32) = (d.next()?, d.next()?); d.end()?; let c = config(cfg, p)?; both(&c, server, cosigner)?; let mut k = Coin::load(coin, p)?; need(k.linked == 0, E::AlreadyLinked)?; need(block > 0, E::Setting)?;
            k.linked = 1; k.rune_block = block; k.rune_tx = tx; k.save(coin)
        }
        // 3 holder: lock coins and ask for the rune at a t1 address
        (3, [user, cfg, coin, user_token, vault, request, fee_receiver, token, _system]) => {
            let (id, amount, zcash): (u64, u64, [u8; 20]) = (d.next()?, d.next()?, d.next()?); d.end()?; let c = config(cfg, p)?; let mut k = Coin::load(coin, p)?; need(user.is_signer(), E::Signer)?; token_program(token)?;
            need(c.paused == 0 && k.paused == 0, E::Paused)?; need(k.linked == 1, E::NotLinked)?; need(amount >= k.min && amount <= k.cap, E::Amount)?; need(zcash != [0; 20], E::Address)?; need(is(fee_receiver, &c.fee_receiver), E::Account)?; vault_ok(vault, &k, p)?;
            let key = *user.address().as_array(); need(k.kind == TOKEN, E::Account)?; holds(user_token, token, &k.mint, &key)?;
            let n = id.to_le_bytes(); let (at, bump) = Address::find_program_address(&[b"request", &k.mint, &key, &n], p); need(*request.address() == at, E::Account)?;
            let b = [bump]; let s = [Seed::from(b"request".as_ref()), Seed::from(&k.mint), Seed::from(&key), Seed::from(&n), Seed::from(&b)]; make(request, Request::LEN, p, user, &s)?;
            if c.fee > 0 { SolTransfer { from: user, to: fee_receiver, lamports: c.fee }.invoke()?; }
            send(token, user_token, vault, user, amount, &[])?;
            let t = now()?; Request { bump, status: LOCKED, kind: SOLANA, mint: k.mint, user: key, seq: k.seq, id, amount, zcash, at: t, refund_at: t + c.timeout, txid: [0; 32], expiry: 0 }.save(request)?;
            k.seq = add(k.seq, 1)?; k.locked = add(k.locked, amount)?; k.save(coin)
        }
        // 4 both keys: this exact Zcash transaction pays the request
        (4, [server, cosigner, cfg, coin, request]) => {
            let (txid, expiry): (Key, u32) = (d.next()?, d.next()?); d.end()?; let c = config(cfg, p)?; both(&c, server, cosigner)?; let mut k = Coin::load(coin, p)?; let mut r = Request::load(request, p)?; need(c.paused == 0 && k.paused == 0, E::Paused)?; need(r.mint == k.mint, E::Account)?; need(r.status == LOCKED, E::Status)?;
            let t = now()?; need(t < r.refund_at, E::TooLate)?; need(txid != [0; 32] && expiry > 0, E::Setting)?; roll(&mut k, t); k.out_today = add(k.out_today, r.amount)?; need(k.out_today <= k.cap, E::Limit)?;
            r.status = APPROVED; r.txid = txid; r.expiry = expiry; r.save(request)?; k.save(coin)
        }
        // 5 both keys: the payout is final on Zcash
        (5, [server, cosigner, cfg, coin, request]) => {
            d.end()?; let c = config(cfg, p)?; both(&c, server, cosigner)?; let mut k = Coin::load(coin, p)?; let mut r = Request::load(request, p)?; need(r.mint == k.mint, E::Account)?; need(r.status == APPROVED, E::Status)?; r.status = SENT; r.save(request)?; k.paid = add(k.paid, r.amount)?; k.save(coin)
        }
        // 6 anyone: a request nobody approved in time goes back to its holder. Works while paused too
        (6, [coin, request, vault, user_token, token]) => { d.end()?; let r = Request::load(request, p)?; need(r.status == LOCKED, E::Status)?; need(now()? >= r.refund_at, E::TooEarly)?; refund(p, coin, request, vault, user_token, token, r) }
        // 7 both keys: an approved payout expired on Zcash without landing, or can't be made
        (7, [server, cosigner, cfg, coin, request, vault, user_token, token]) => { d.end()?; let c = config(cfg, p)?; both(&c, server, cosigner)?; let r = Request::load(request, p)?; need(r.status == LOCKED || r.status == APPROVED, E::Status)?; refund(p, coin, request, vault, user_token, token, r) }
        // 8 holder: close a finished request and get its rent back
        (8, [user, request]) => { d.end()?; let r = Request::load(request, p)?; need(r.kind == SOLANA, E::Signer)?; signed(user, &r.user)?; need(r.status == SENT || r.status == REFUNDED, E::Status)?; let n = request.lamports(); user.set_lamports(add(user.lamports(), n)?); request.set_lamports(0); request.close() }
        // 9 both keys: a rune deposit is final on Zcash, unlock the coins. Each deposit once
        (9, [server, cosigner, cfg, coin, vault, to, receipt, token, _system]) => {
            let (txid, vout, amount, recipient): (Key, u32, u64, Key) = (d.next()?, d.next()?, d.next()?, d.next()?); d.end()?; let c = config(cfg, p)?; both(&c, server, cosigner)?; let mut k = Coin::load(coin, p)?; token_program(token)?; need(c.paused == 0 && k.paused == 0, E::Paused)?; need(k.linked == 1, E::NotLinked)?; need(amount > 0, E::Amount)?; vault_ok(vault, &k, p)?; need(recipient != *coin.address().as_array(), E::Account)?; need(k.kind == TOKEN, E::Account)?; holds(to, token, &k.mint, &recipient)?;
            let t = now()?; roll(&mut k, t); k.in_today = add(k.in_today, amount)?; need(k.in_today <= k.cap, E::Limit)?;
            let n = vout.to_le_bytes(); let (at, bump) = Address::find_program_address(&[b"receipt", &k.mint, &txid, &n], p); need(*receipt.address() == at, E::Account)?; let b = [bump]; let s = [Seed::from(b"receipt".as_ref()), Seed::from(&k.mint), Seed::from(&txid), Seed::from(&n), Seed::from(&b)]; make(receipt, Receipt::LEN, p, server, &s)?;
            Receipt { bump, mint: k.mint, txid, vout, amount, recipient, at: t }.save(receipt)?; k.released = add(k.released, amount)?; need(k.released <= k.paid, E::Amount)?; k.save(coin)?; pay_out(token, coin, &k, vault, to, amount)
        }
        // 10 pause everything: guardian or admin. Unpause: admin only
        (10, [who, cfg]) => { let on: u8 = d.next()?; d.end()?; let mut c = config(cfg, p)?; may_pause(&c, who, on)?; c.paused = on; c.save(cfg) }
        // 11 the same for one coin
        (11, [who, cfg, coin]) => { let on: u8 = d.next()?; d.end()?; let c = config(cfg, p)?; may_pause(&c, who, on)?; let mut k = Coin::load(coin, p)?; k.paused = on; k.save(coin) }
        // 12 admin: propose new settings. Public for 48 hours first
        (12, [admin, cfg]) => { let mut c = config(cfg, p)?; signed(admin, &c.admin)?; c.new_admin = d.next()?; c.new_guardian = d.next()?; c.new_server = d.next()?; c.new_cosigner = d.next()?; c.new_fee_receiver = d.next()?; c.new_fee = d.next()?; c.new_timeout = d.next()?; d.end()?; settings_ok(&c.new_admin, &c.new_guardian, &c.new_server, &c.new_cosigner, &c.new_fee_receiver, c.new_fee, c.new_timeout)?; c.proposed_at = now()?; c.save(cfg) }
        // 13 admin or guardian: drop the proposal
        (13, [who, cfg]) => { d.end()?; let mut c = config(cfg, p)?; may_pause(&c, who, 1)?; c.proposed_at = 0; c.save(cfg) }
        // 14 put the proposal in force. A new admin has to sign it, so a typo can't lock everyone out
        (14, [admin, cfg]) => { d.end()?; let mut c = config(cfg, p)?; need(c.proposed_at > 0, E::NothingProposed)?; need(now()? >= c.proposed_at + DELAY, E::TooEarly)?; signed(admin, &c.new_admin)?; c.admin = c.new_admin; c.guardian = c.new_guardian; c.server = c.new_server; c.cosigner = c.new_cosigner; c.fee_receiver = c.new_fee_receiver; c.fee = c.new_fee; c.timeout = c.new_timeout; c.proposed_at = 0; c.save(cfg) }
        // 15 admin: a coin's limits. Lower at once, higher after 48 hours
        (15, [admin, cfg, coin]) => { let (min, cap): (u64, u64) = (d.next()?, d.next()?); d.end()?; let c = config(cfg, p)?; signed(admin, &c.admin)?; let mut k = Coin::load(coin, p)?; need(min > 0 && cap >= min && cap <= MAX_SUPPLY, E::Setting)?; if cap <= k.cap { k.cap = cap; k.min = min; k.new_cap_at = 0; } else { need(min <= k.cap, E::Setting)?; k.min = min; k.new_cap = cap; k.new_cap_at = now()?; } k.save(coin) }
        (16, [coin]) => { d.end()?; let mut k = Coin::load(coin, p)?; need(k.new_cap_at > 0, E::NothingProposed)?; need(now()? >= k.new_cap_at + DELAY, E::TooEarly)?; k.cap = k.new_cap; k.new_cap_at = 0; k.save(coin) }
        (t, a) if t >= 20 => zero::process(p, t, a, d),
        _ => Err(ProgramError::InvalidInstructionData),
    }
}
fn may_pause(c: &Config, who: &AccountView, on: u8) -> ProgramResult { need(on <= 1, E::Setting)?; if on == 1 && signed(who, &c.guardian).is_ok() { return Ok(()); } signed(who, &c.admin) }
fn refund(p: &Address, coin: &mut AccountView, request: &mut AccountView, vault: &AccountView, to: &AccountView, token: &AccountView, mut r: Request) -> ProgramResult {
    let mut k = Coin::load(coin, p)?; need(r.mint == k.mint, E::Account)?; token_program(token)?; vault_ok(vault, &k, p)?; need(k.kind == TOKEN, E::Account)?; holds(to, token, &k.mint, &r.user)?; r.status = REFUNDED; r.save(request)?; k.refunded = add(k.refunded, r.amount)?; k.save(coin)?; pay_out(token, coin, &k, vault, to, r.amount)
}
