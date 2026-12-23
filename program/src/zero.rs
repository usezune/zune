//! Zero mode: the rune itself trades against ZEC on a curve that never closes. There is no token, only balances in this program.
//!
//!   runes in the pool + everyone's balances + runes out on Zcash (or on their way) == the whole supply
//!
//! Trades need nobody's permission. Runes go out to Zcash and come back under the same two-key rules as every other coin.
//! A Zcash wallet can trade too: it signs a readable order, anyone may bring it here, and it works once.
use crate::{state::*, *};
use solana_define_syscall::definitions::{sol_log_data, sol_secp256k1_recover, sol_sha256};

/// ZEC on Solana
pub const ZEC: Address = Address::from_str_const("A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS");
const SUPPLY: u64 = MAX_SUPPLY; const VIRTUAL: u128 = 400_000_000; // the curve starts as if 4 ZEC were already in it: a market cap of 4 ZEC
const OUT_FEE: u64 = 100_000; // 0.001 ZEC, what a Zcash wallet pays when runes or ZEC leave, since it has no SOL. More than any account the relay may have to open for it

fn zec_only(token: &AccountView) -> ProgramResult { need(*token.address() == pinocchio_token::ID, E::Account) }
fn pool_at(a: &AccountView, k: &Coin, p: &Address) -> Result<Pool, ProgramError> { let x = Pool::load(a, p)?; need(k.kind == ZERO && x.id == k.mint && Address::create_program_address(&[b"pool", &x.id, &[x.bump]], p).ok().as_ref() == Some(a.address()), E::Account)?; Ok(x) }
fn zec_vault(a: &AccountView, x: &Pool, p: &Address) -> ProgramResult { need(Address::create_program_address(&[b"zec", &x.id, &[x.vault_bump]], p).ok().as_ref() == Some(a.address()), E::Account) }
/// Loads a balance, or creates an empty one.
fn balance(a: &mut AccountView, id: &Key, kind: u8, owner: &Key, payer: &AccountView, p: &Address) -> Result<Balance, ProgramError> {
    let k = [kind]; let (at, bump) = Address::find_program_address(&[b"balance", id, &k, owner], p); need(*a.address() == at, E::Account)?; if a.owned_by(p) { return Balance::load(a, p); }
    let b = [bump]; make(a, Balance::LEN, p, payer, &[Seed::from(b"balance".as_ref()), Seed::from(id), Seed::from(&k), Seed::from(owner), Seed::from(&b)])?; Ok(Balance { bump, kind, id: *id, owner: *owner, runes: 0 })
}
fn mine_only(b: &Balance, id: &Key, kind: u8, owner: &Key) -> ProgramResult { need(b.id == *id && b.kind == kind && b.owner == *owner, E::Account) }
fn from_pool(token: &AccountView, pool: &AccountView, x: &Pool, vault: &AccountView, to: &AccountView, n: u64) -> ProgramResult { let b = [x.bump]; send(token, vault, to, pool, n, &[Signer::from(&[Seed::from(b"pool".as_ref()), Seed::from(&x.id), Seed::from(&b)])]) }
fn small(n: u128) -> Result<u64, ProgramError> { u64::try_from(n).map_err(|_| ProgramError::ArithmeticOverflow) }
/// The fee on an amount of ZEC, rounded up, split between the maker and ZUNE.
fn fee(x: &mut Pool, zec: u64) -> Result<u64, ProgramError> { let part = |bps: u32| small((zec as u128 * bps as u128).div_ceil(10_000)); let (m, z) = (part(x.maker_bps)?, part(x.zune_bps)?); x.maker_fees = add(x.maker_fees, m)?; x.maker_total = add(x.maker_total, m)?; x.zune_fees = add(x.zune_fees, z)?; add(m, z) }
fn buy(x: &mut Pool, zec: u64, min: u64) -> Result<u64, ProgramError> { let n = zec.checked_sub(fee(x, zec)?).ok_or(E::Amount)?; let have = VIRTUAL + x.zec as u128; let out = small(x.runes as u128 * n as u128 / (have + n as u128))?; need(out > 0, E::Amount)?; need(out >= min, E::Price)?; x.zec = add(x.zec, n)?; x.runes -= out; x.trades += 1; Ok(out) }
fn sell(x: &mut Pool, runes: u64, min: u64) -> Result<u64, ProgramError> { let have = VIRTUAL + x.zec as u128; let gross = small(have * runes as u128 / (x.runes as u128 + runes as u128))?; x.zec = x.zec.checked_sub(gross).ok_or(ProgramError::ArithmeticOverflow)?; let out = gross.checked_sub(fee(x, gross)?).ok_or(E::Amount)?; need(out > 0, E::Amount)?; need(out >= min, E::Price)?; x.runes = add(x.runes, runes)?; x.trades += 1; Ok(out) }
/// "ZUNETRAD", bought?, kind, owner, id, runes, ZEC (with fees)
fn note(x: &Pool, bought: bool, kind: u8, owner: &Key, runes: u64, zec: u64) { let mut b = [0u8; 90]; b[..8].copy_from_slice(b"ZUNETRAD"); b[8] = bought as u8; b[9] = kind; b[10..42].copy_from_slice(owner); b[42..74].copy_from_slice(&x.id); b[74..82].copy_from_slice(&runes.to_le_bytes()); b[82..90].copy_from_slice(&zec.to_le_bytes()); let s: [&[u8]; 1] = [&b]; unsafe { sol_log_data(s.as_ptr() as *const u8, 1) } }
fn open_for_trade(c: &Config, k: &Coin) -> ProgramResult { need(c.paused == 0 && k.paused == 0, E::Paused) }
/// Takes runes out of a balance and asks for them on Zcash. From here on it is an ordinary request.
fn ask(p: &Address, c: &Config, coin: &mut AccountView, k: &mut Coin, b: &mut Balance, request: &mut AccountView, payer: &AccountView, id: u64, amount: u64, zcash: [u8; 20]) -> ProgramResult {
    need(k.linked == 1, E::NotLinked)?; need(amount >= k.min && amount <= k.cap, E::Amount)?; need(zcash != [0; 20], E::Address)?; b.runes = b.runes.checked_sub(amount).ok_or(E::Amount)?;
    // the owner's kind is part of the address only through its balance account, so two kinds of owner can't collide
    let n = id.to_le_bytes(); let kind = [b.kind]; let (at, bump) = Address::find_program_address(&[b"ask", &k.mint, &kind, &b.owner, &n], p); need(*request.address() == at, E::Account)?; let bb = [bump];
    make(request, Request::LEN, p, payer, &[Seed::from(b"ask".as_ref()), Seed::from(&k.mint), Seed::from(&kind), Seed::from(&b.owner), Seed::from(&n), Seed::from(&bb)])?;
    let t = now()?; Request { bump, status: LOCKED, kind: b.kind, mint: k.mint, user: b.owner, seq: k.seq, id, amount, zcash, at: t, refund_at: t + c.timeout, txid: [0; 32], expiry: 0 }.save(request)?; k.seq = add(k.seq, 1)?; k.locked = add(k.locked, amount)?; k.save(coin)
}
fn give_back(p: &Address, coin: &mut AccountView, request: &mut AccountView, to: &mut AccountView, mut r: Request) -> ProgramResult { let mut k = Coin::load(coin, p)?; need(k.kind == ZERO && r.mint == k.mint, E::Account)?; let mut b = Balance::load(to, p)?; mine_only(&b, &k.mint, r.kind, &r.user)?; b.runes = add(b.runes, r.amount)?; b.save(to)?; r.status = REFUNDED; r.save(request)?; k.refunded = add(k.refunded, r.amount)?; k.save(coin) }

struct Text { b: [u8; 360], n: usize }
impl Text {
    fn put(&mut self, s: &[u8]) { self.b[self.n..self.n + s.len()].copy_from_slice(s); self.n += s.len(); }
    fn hex(&mut self, s: &[u8]) { for x in s { self.put(&[b"0123456789abcdef"[(x >> 4) as usize], b"0123456789abcdef"[(x & 15) as usize]]); } }
    fn num(&mut self, mut v: u64, places: usize) { let mut t = [b'0'; 24]; let mut i = 24; let mut n = 0; while v > 0 || n <= places { if places > 0 && n == places { i -= 1; t[i] = b'.'; } i -= 1; t[i] = b'0' + (v % 10) as u8; v /= 10; n += 1; } self.put(&t[i..]); }
}
fn sha(parts: &[&[u8]]) -> Key { let mut o = [0; 32]; unsafe { sol_sha256(parts.as_ptr() as *const u8, parts.len() as u64, o.as_mut_ptr()); } o }
pub const BUY: u8 = 1; pub const SELL: u8 = 2; pub const OUT: u8 = 3; pub const CASH: u8 = 4;
/// The words a Zcash wallet shows and signs. Every part of the order is in them.
fn words(id: &Key, action: u8, amount: u64, min: u64, to: &Key, nonce: u64, until: i64) -> Result<Text, ProgramError> {
    let mut t = Text { b: [0; 360], n: 0 }; t.put(b"ZUNE order\n"); match action { BUY => { t.put(b"Buy with "); t.num(amount, 8); t.put(b" ZEC\nGet at least "); t.num(min, 6); t.put(b" runes") } SELL => { t.put(b"Sell "); t.num(amount, 6); t.put(b" runes\nGet at least "); t.num(min, 8); t.put(b" ZEC") } OUT => { t.put(b"Send "); t.num(amount, 6); t.put(b" runes to Zcash address "); t.hex(&to[..20]) } CASH => { t.put(b"Send "); t.num(amount, 8); t.put(b" ZEC to Solana wallet "); t.hex(to) } _ => return Err(E::Order.into()) }
    need(action == CASH || action == OUT || *to == [0; 32], E::Order)?; need(action != OUT || to[20..] == [0; 12], E::Order)?; need(action == BUY || action == SELL || min == 0, E::Order)?;
    if action == OUT || action == CASH { t.put(b"\nFee "); t.num(OUT_FEE, 8); t.put(b" ZEC"); }
    t.put(b"\nCoin "); t.hex(id); t.put(b"\nOrder "); t.num(nonce, 0); t.put(b"\nUntil "); t.num(until as u64, 0); Ok(t)
}
/// The way Zcash wallets sign text. Returns who signed it.
fn signer(t: &Text, recid: u8, sig: &[u8; 64]) -> Result<Key, ProgramError> {
    let n = t.n as u16; let long = [0xfd, n as u8, (n >> 8) as u8]; let short = [n as u8]; let len: &[u8] = if n < 0xfd { &short } else { &long }; let h = sha(&[&sha(&[b"\x16Zcash Signed Message:\n", len, &t.b[..t.n]])]);
    need(recid < 4, E::Order)?; let mut k = [0u8; 64]; need(unsafe { sol_secp256k1_recover(h.as_ptr(), recid as u64, sig.as_ptr(), k.as_mut_ptr()) } == 0, E::Order)?; Ok(sha(&[&[2 + (k[63] & 1)], &k[..32]]))
}

pub fn process(p: &Address, tag: u8, a: &mut [AccountView], mut d: Args) -> ProgramResult {
    match (tag, a) {
        // 20 open a pool with the whole supply in it. The server signs, so every pool belongs to a rune ZUNE is about to make
        (20, [user, server, cfg, id, coin, pool, vault, zec, token, _system]) => {
            let (min, cap, dear, maker): (u64, u64, u8, Key) = (d.next()?, d.next()?, d.next()?, d.next()?); d.end()?; let c = config(cfg, p)?; signed(server, &c.server)?; need(user.is_signer() && id.is_signer(), E::Signer)?; zec_only(token)?; need(*zec.address() == ZEC, E::Account)?; need(min > 0 && cap >= min && cap <= SUPPLY && dear <= 1 && maker != [0; 32] && c.paused == 0, E::Setting)?;
            let key = *id.address().as_array(); let (coin_at, bump) = Address::find_program_address(&[b"coin", &key], p); let (pool_at, pool_bump) = Address::find_program_address(&[b"pool", &key], p); let (vault_at, vault_bump) = Address::find_program_address(&[b"zec", &key], p); need(*coin.address() == coin_at && *pool.address() == pool_at && *vault.address() == vault_at, E::Account)?;
            let b = [bump]; make(coin, Coin::LEN, p, user, &[Seed::from(b"coin".as_ref()), Seed::from(&key), Seed::from(&b)])?; let b = [pool_bump]; make(pool, Pool::LEN, p, user, &[Seed::from(b"pool".as_ref()), Seed::from(&key), Seed::from(&b)])?; let b = [vault_bump]; make(vault, 165, &pinocchio_token::ID, user, &[Seed::from(b"zec".as_ref()), Seed::from(&key), Seed::from(&b)])?;
            InitializeAccount3::new(vault, zec, &pool_at).invoke_with_unverified_program(&pinocchio_token::ID)?; let (maker_bps, zune_bps) = if dear == 1 { (240, 60) } else { (100, 50) };
            Coin { bump, vault_bump: 0, linked: 0, paused: 0, kind: ZERO, mint: key, rune_block: 0, rune_tx: 0, min, cap, day: 0, out_today: 0, in_today: 0, seq: 0, locked: 0, paid: 0, refunded: 0, released: 0, new_cap: 0, new_cap_at: 0 }.save(coin)?;
            Pool { bump: pool_bump, vault_bump, id: key, maker, maker_bps, zune_bps, zec: 0, runes: SUPPLY, maker_fees: 0, zune_fees: 0, maker_total: 0, trades: 0 }.save(pool)
        }
        // 21 buy, 22 sell: from a Solana wallet
        (21 | 22, [user, cfg, coin, pool, vault, user_zec, bal, token, _system]) => {
            let (amount, min): (u64, u64) = (d.next()?, d.next()?); d.end()?; let c = config(cfg, p)?; let k = Coin::load(coin, p)?; open_for_trade(&c, &k)?; need(user.is_signer(), E::Signer)?; need(amount > 0, E::Amount)?; zec_only(token)?; let mut x = pool_at(pool, &k, p)?; zec_vault(vault, &x, p)?; let me = *user.address().as_array(); let mut b = balance(bal, &x.id, SOLANA, &me, user, p)?; holds(user_zec, token, ZEC.as_array(), &me)?;
            if tag == 21 { let out = buy(&mut x, amount, min)?; b.runes = add(b.runes, out)?; b.save(bal)?; x.save(pool)?; note(&x, true, SOLANA, &me, out, amount); send(token, user_zec, vault, user, amount, &[]) }
            else { b.runes = b.runes.checked_sub(amount).ok_or(E::Amount)?; let out = sell(&mut x, amount, min)?; b.save(bal)?; x.save(pool)?; note(&x, false, SOLANA, &me, amount, out); from_pool(token, pool, &x, vault, user_zec, out) }
        }
        // 23 a Solana wallet takes its runes out to Zcash
        (23, [user, cfg, coin, bal, request, fee_receiver, _system]) => {
            let (id, amount, zcash): (u64, u64, [u8; 20]) = (d.next()?, d.next()?, d.next()?); d.end()?; let c = config(cfg, p)?; let mut k = Coin::load(coin, p)?; open_for_trade(&c, &k)?; need(user.is_signer(), E::Signer)?; need(is(fee_receiver, &c.fee_receiver), E::Account)?; let mut b = Balance::load(bal, p)?; mine_only(&b, &k.mint, SOLANA, user.address().as_array())?;
            if c.fee > 0 { SolTransfer { from: user, to: fee_receiver, lamports: c.fee }.invoke()?; } ask(p, &c, coin, &mut k, &mut b, request, user, id, amount, zcash)?; b.save(bal)
        }
        // 24 anyone: a request nobody approved in time goes back into its balance
        (24, [coin, request, bal]) => { d.end()?; let r = Request::load(request, p)?; need(r.status == LOCKED, E::Status)?; need(now()? >= r.refund_at, E::TooEarly)?; give_back(p, coin, request, bal, r) }
        // 25 both keys: the same for a payout that never landed
        (25, [server, cosigner, cfg, coin, request, bal]) => { d.end()?; let c = config(cfg, p)?; both(&c, server, cosigner)?; let r = Request::load(request, p)?; need(r.status == LOCKED || r.status == APPROVED, E::Status)?; give_back(p, coin, request, bal, r) }
        // 26 both keys: runes came back from Zcash. Never more than went out
        (26, [server, cosigner, cfg, coin, bal, receipt, _system]) => {
            let (txid, vout, amount, kind, owner): (Key, u32, u64, u8, Key) = (d.next()?, d.next()?, d.next()?, d.next()?, d.next()?); d.end()?; let c = config(cfg, p)?; both(&c, server, cosigner)?; let mut k = Coin::load(coin, p)?; open_for_trade(&c, &k)?; need(k.kind == ZERO && kind <= ZCASH, E::Account)?; need(k.linked == 1, E::NotLinked)?; need(amount > 0, E::Amount)?;
            let t = now()?; roll(&mut k, t); k.in_today = add(k.in_today, amount)?; need(k.in_today <= k.cap, E::Limit)?; k.released = add(k.released, amount)?; need(k.released <= k.paid, E::Amount)?;
            let n = vout.to_le_bytes(); let (at, bump) = Address::find_program_address(&[b"receipt", &k.mint, &txid, &n], p); need(*receipt.address() == at, E::Account)?; let bb = [bump]; make(receipt, Receipt::LEN, p, server, &[Seed::from(b"receipt".as_ref()), Seed::from(&k.mint), Seed::from(&txid), Seed::from(&n), Seed::from(&bb)])?;
            Receipt { bump, mint: k.mint, txid, vout, amount, recipient: owner, at: t }.save(receipt)?; let mut b = balance(bal, &k.mint, kind, &owner, server, p)?; b.runes = add(b.runes, amount)?; b.save(bal)?; k.save(coin)
        }
        // 27 anyone: pay the collected fees to the maker (0) or to ZUNE (1). They can go nowhere else
        (27, [cfg, coin, pool, vault, to, token]) => {
            let who: u8 = d.next()?; d.end()?; let c = config(cfg, p)?; let k = Coin::load(coin, p)?; zec_only(token)?; let mut x = pool_at(pool, &k, p)?; zec_vault(vault, &x, p)?; need(who <= 1, E::Setting)?; holds(to, token, ZEC.as_array(), if who == 0 { &x.maker } else { &c.fee_receiver })?; let n = if who == 0 { core::mem::take(&mut x.maker_fees) } else { core::mem::take(&mut x.zune_fees) }; need(n > 0, E::Amount)?; x.save(pool)?; from_pool(token, pool, &x, vault, to, n)
        }
        // 28 anyone: open the purse of a Zcash wallet. ZEC sent to the purse's token account is that wallet's to spend, by signed orders only
        (28, [payer, purse, _system]) => { let owner: Key = d.next()?; d.end()?; need(payer.is_signer(), E::Signer)?; let (at, bump) = Address::find_program_address(&[b"purse", &owner], p); need(*purse.address() == at, E::Account)?; let b = [bump]; make(purse, Purse::LEN, p, payer, &[Seed::from(b"purse".as_ref()), Seed::from(&owner), Seed::from(&b)])?; Purse { bump, owner, nonce: 0 }.save(purse) }
        // 29 anyone brings an order signed by a Zcash wallet
        (29, [relay, cfg, coin, pool, vault, purse, purse_zec, bal, request, to_zec, token, _system]) => {
            let (recid, sig, action, amount, min, to, nonce, until): (u8, [u8; 64], u8, u64, u64, Key, u64, i64) = (d.next()?, d.next()?, d.next()?, d.next()?, d.next()?, d.next()?, d.next()?, d.next()?); d.end()?; need(relay.is_signer(), E::Signer)?; zec_only(token)?; let c = config(cfg, p)?; let mut k = Coin::load(coin, p)?; if action != CASH { open_for_trade(&c, &k)?; } let mut x = pool_at(pool, &k, p)?; zec_vault(vault, &x, p)?;
            let me = signer(&words(&x.id, action, amount, min, &to, nonce, until)?, recid, &sig)?; let mut u = Purse::load(purse, p)?; need(u.owner == me, E::Signer)?; need(u.nonce == nonce && now()? <= until, E::Order)?; need(amount > 0, E::Amount)?; u.nonce += 1; u.save(purse)?; let at = *purse.address().as_array(); holds(purse_zec, token, ZEC.as_array(), &at)?;
            let bump = [u.bump]; let seeds = [Seed::from(b"purse".as_ref()), Seed::from(&me), Seed::from(&bump)]; let by = [Signer::from(&seeds)];
            if action == CASH { holds(to_zec, token, ZEC.as_array(), &to)?; holds(request, token, ZEC.as_array(), &c.fee_receiver)?; send(token, purse_zec, request, purse, OUT_FEE, &by)?; return send(token, purse_zec, to_zec, purse, amount, &by); }
            let mut b = balance(bal, &x.id, ZCASH, &me, relay, p)?;
            match action {
                BUY => { let out = buy(&mut x, amount, min)?; b.runes = add(b.runes, out)?; b.save(bal)?; x.save(pool)?; note(&x, true, ZCASH, &me, out, amount); send(token, purse_zec, vault, purse, amount, &by) }
                SELL => { b.runes = b.runes.checked_sub(amount).ok_or(E::Amount)?; let out = sell(&mut x, amount, min)?; b.save(bal)?; x.save(pool)?; note(&x, false, ZCASH, &me, amount, out); from_pool(token, pool, &x, vault, purse_zec, out) }
                _ => { holds(to_zec, token, ZEC.as_array(), &c.fee_receiver)?; let mut zcash = [0; 20]; zcash.copy_from_slice(&to[..20]); ask(p, &c, coin, &mut k, &mut b, request, relay, nonce, amount, zcash)?; b.save(bal)?; send(token, purse_zec, to_zec, purse, OUT_FEE, &by) }
            }
        }
        // 30 the server closes a Zcash wallet's finished request and gets back the rent it paid. Order numbers never repeat, so neither can the request
        (30, [server, cfg, request]) => { d.end()?; let c = config(cfg, p)?; signed(server, &c.server)?; let r = Request::load(request, p)?; need(r.kind == ZCASH, E::Account)?; need(r.status == SENT || r.status == REFUNDED, E::Status)?; let n = request.lamports(); server.set_lamports(add(server.lamports(), n)?); request.set_lamports(0); request.close() }
        _ => Err(ProgramError::InvalidInstructionData),
    }
}
