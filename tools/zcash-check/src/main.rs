//! Judges ZUNE's Zcash transactions with the code Zcash itself runs on: its transaction reader, signature hash (ZIP 244) and script interpreter.
use std::io::Read;
use zcash_primitives::transaction::{sighash::{PrecomputedSighashData, SignableInput}, Transaction};
use zcash_protocol::{consensus::BranchId, value::Zatoshis};
use zcash_script::{interpreter::{CallbackTransactionSignatureChecker, Flags}, script, signature::HashType, Script as Pair};
use zcash_transparent::{address::Script, bundle::TxOut, sighash::{SighashType, SignableInput as Input, TransparentSigningContext}};

fn judge(c: &serde_json::Value) -> Result<String, String> {
    let raw = hex::decode(c["raw"].as_str().unwrap()).unwrap();
    let branch = BranchId::try_from(u32::from_le_bytes(raw[8..12].try_into().unwrap())).map_err(|e| e.to_string())?;
    let mut rest = &raw[..]; let tx = Transaction::read(&mut rest, branch).map_err(|e| format!("cannot be read: {e}"))?; if !rest.is_empty() { return Err("extra bytes".into()); }
    if tx.txid().to_string() != c["txid"].as_str().unwrap() { return Err(format!("id differs: {}", tx.txid())); }
    let coins: Vec<TxOut<Zatoshis>> = c["prevs"].as_array().unwrap().iter().map(|p| TxOut::new(Zatoshis::from_u64(p["value"].as_str().unwrap().parse().unwrap()).unwrap(), Script(script::Code(hex::decode(p["script"].as_str().unwrap()).unwrap())))).collect();
    let data = tx.into_data(); let bundle = data.transparent_bundle().ok_or("no transparent part")?.clone(); if bundle.vin().len() != coins.len() { return Err("inputs do not match".into()); }
    let paid: u64 = bundle.vout().iter().map(|o| u64::from(o.value())).sum(); let have: u64 = coins.iter().map(|o| u64::from(o.value())).sum(); if paid > have { return Err("pays more than it has".into()); }
    let lock = data.lock_time(); let ctx = TransparentSigningContext::new(bundle.vin().iter().map(|i| i.prevout().clone()).zip(coins.iter().cloned()).collect(), vec![]);
    let sums = PrecomputedSighashData::new_zip244_with_context(data, &(), &ctx).map_err(|_| "signature hash failed")?;
    // Everything a node enforces, plus the stricter rules nodes use before they pass a transaction on.
    let strict = Flags::P2SH | Flags::CHECKLOCKTIMEVERIFY | Flags::StrictEnc | Flags::LowS | Flags::NullDummy | Flags::SigPushOnly | Flags::MinimalData | Flags::DiscourageUpgradableNOPs | Flags::CleanStack;
    for (n, (i, coin)) in bundle.vin().iter().zip(&coins).enumerate() {
        let hash = |code: &script::Code, kind: &HashType| { let kind = SighashType::parse(kind.raw_bits() as u8)?; let s = Script(code.clone()); let input = Input::from_inputs(bundle.vin(), kind, n, &s, coin.script_pubkey(), coin.value()).ok()?; sums.signature_hash(&SignableInput::Transparent(input)).ok().map(|h| *h.as_ref()) };
        let checker = CallbackTransactionSignatureChecker { sighash: &hash, lock_time: lock as i64, is_final: i.sequence() == u32::MAX };
        for flags in [Flags::P2SH | Flags::CHECKLOCKTIMEVERIFY, strict] {
            let sig = script::Code(i.script_sig().0.0.clone()); let key = script::Code(coin.script_pubkey().0.0.clone());
            let pair = Pair { sig: sig.to_component().map_err(|e| format!("input {n}: {e:?}"))?, pub_key: key.to_component().map_err(|e| format!("input {n}: {e:?}"))? }; match pair.eval(flags, &checker) { Ok(true) => (), Ok(false) => return Err(format!("input {n}: script says no")), Err(e) => return Err(format!("input {n}: {e:?}")) }
        }
        if i.script_sig().0.0.len() > 1650 { return Err(format!("input {n}: script too long to be passed on")); }
    }
    Ok(format!("{} inputs, {} bytes, fee {}", coins.len(), raw.len(), have - paid))
}
fn main() {
    let mut s = String::new(); std::io::stdin().read_to_string(&mut s).unwrap(); let cases: Vec<serde_json::Value> = serde_json::from_str(&s).unwrap(); let mut wrong = 0;
    for c in &cases { let r = judge(c); let right = r.is_ok() == c["good"].as_bool().unwrap(); if !right { wrong += 1; } println!("{} {}: {}", if right { "ok  " } else { "BAD " }, c["name"].as_str().unwrap(), r.unwrap_or_else(|e| "refused, ".to_string() + &e)); }
    println!("{} of {} as expected", cases.len() - wrong, cases.len()); if wrong > 0 { std::process::exit(1); }
}
