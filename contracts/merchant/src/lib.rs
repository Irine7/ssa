#![no_std]
use soroban_sdk::{
    contract, contractimpl, contracttype, symbol_short, token, Address, Env, MuxedAddress, Vec,
};

#[contracttype]
#[derive(Clone, Debug)]
pub struct Invoice {
    pub payer: Address,
    pub due: i128,
    pub paid: i128,
    pub parts: u32,
    pub closed: u32, // 0 open, 1 settled, 2 returned
}

#[contract]
pub struct Merchant;

fn owner(env: &Env) -> Address {
    env.storage()
        .instance()
        .get(&symbol_short!("Owner"))
        .unwrap()
}
fn active(env: &Env) {
    assert!(!env
        .storage()
        .instance()
        .get::<_, bool>(&symbol_short!("Paused"))
        .unwrap());
}
fn currency(env: &Env) -> token::TokenClient<'_> {
    token::TokenClient::new(
        env,
        &env.storage()
            .instance()
            .get(&symbol_short!("Token"))
            .unwrap(),
    )
}
fn close(env: Env, id: u64, refund: bool) {
    active(&env);
    let shop = owner(&env);
    let mut row = Merchant::get_invoice(env.clone(), id);
    assert!(row.closed == 0 && row.paid > 0 && (refund || row.paid == row.due));
    row.closed = if refund { 2 } else { 1 };
    env.storage().persistent().set(&id, &row);
    let to = if refund { row.payer } else { shop };
    currency(&env).transfer(&env.current_contract_address(), &to, &row.paid);
}

#[contractimpl]
impl Merchant {
    pub fn __constructor(env: Env, shop: Address, asset: Address) {
        #[cfg(not(test))]
        {
            assert!(
                env.ledger().network_id()
                    == soroban_sdk::BytesN::from_array(
                        &env,
                        &[
                            206, 224, 48, 45, 89, 132, 77, 50, 189, 202, 145, 92, 130, 3, 221, 68,
                            179, 63, 187, 126, 220, 25, 5, 30, 163, 122, 190, 223, 40, 236, 212,
                            114
                        ]
                    )
            );
            assert!(
                asset
                    == Address::from_str(
                        &env,
                        "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA"
                    )
            );
        }
        let store = env.storage().instance();
        store.set(&symbol_short!("Owner"), &shop);
        store.set(&symbol_short!("Token"), &asset);
        store.set(&symbol_short!("Paused"), &false);
    }
    pub fn register_invoice(env: Env, ids: Vec<u64>, payer: Address, due: i128) {
        active(&env);
        owner(&env).require_auth();
        assert!(due > 0 && due <= i64::MAX as i128 && !ids.is_empty() && ids.len() <= 10);
        let row = Invoice {
            payer,
            due,
            paid: 0,
            parts: 0,
            closed: 0,
        };
        for id in ids {
            assert!(id > 0 && !env.storage().persistent().has(&id));
            env.storage().persistent().set(&id, &row);
        }
    }
    pub fn get_invoice(env: Env, id: u64) -> Invoice {
        env.storage().persistent().get(&id).unwrap()
    }
    // A standalone SAC deposit cannot increment paid. Only a successful nested transfer can.
    pub fn pay(env: Env, from: Address, route: MuxedAddress, amount: i128, part: u32) {
        active(&env);
        from.require_auth();
        assert!(route.address() == env.current_contract_address());
        let id = route.id().unwrap();
        let mut row = Self::get_invoice(env.clone(), id);
        assert!(
            row.payer == from
                && row.closed == 0
                && amount > 0
                && amount <= row.due - row.paid
                && row.parts == part
        );
        row.paid += amount;
        row.parts += 1;
        env.storage().persistent().set(&id, &row);
        currency(&env).transfer(&from, &route, &amount);
    }
    pub fn settle(env: Env, id: u64) {
        owner(&env).require_auth();
        close(env, id, false);
    }
    pub fn settle_batch(env: Env, ids: Vec<u64>) {
        assert!(!ids.is_empty() && ids.len() <= 5);
        owner(&env).require_auth();
        for id in ids {
            close(env.clone(), id, false);
        }
    }
    pub fn refund(env: Env, id: u64) {
        owner(&env).require_auth();
        close(env, id, true);
    }
    pub fn pause(env: Env, paused: bool) {
        owner(&env).require_auth();
        env.storage()
            .instance()
            .set(&symbol_short!("Paused"), &paused);
    }
    pub fn get_status(env: Env) -> bool {
        env.storage()
            .instance()
            .get(&symbol_short!("Paused"))
            .unwrap()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::{IntoVal, testutils::{MockAuth, MockAuthInvoke}};
    use soroban_sdk::{
        testutils::{Address as _, MuxedAddress as _},
        vec,
    };
    struct Shop {
        env: Env, shop: Address, payer: Address, asset: Address, id: Address,
    }

    impl Shop {
        fn new() -> Self {
            let env = Env::default();
            let shop = Address::generate(&env);
            let payer = Address::generate(&env);
            let asset = env.register_stellar_asset_contract_v2(Address::generate(&env)).address();
            let id = env.register(Merchant, (&shop, &asset));
            let ids = vec![&env, 1u64, 2u64];
            let client = MerchantClient::new(&env, &id);
            assert!(client.try_register_invoice(&ids, &payer, &10).is_err());
            client.mock_auths(&[MockAuth {
                address: &shop,
                invoke: &MockAuthInvoke {
                    contract: &id, fn_name: "register_invoice",
                    args: (&ids, &payer, 10i128).into_val(&env), sub_invokes: &[],
                },
            }]).register_invoice(&ids, &payer, &10);
            env.mock_auths(&[]);
            Self { env, shop, payer, asset, id }
        }
    }

    #[test]
    fn scoped_owner_authorization_does_not_authorize_payment_or_pause() {
        let s = Shop::new();
        let client = MerchantClient::new(&s.env, &s.id);
        assert!(client.try_pause(&true).is_err());
        assert!(client.try_pay(&s.payer, &MuxedAddress::new(&s.id, 1), &10, &0).is_err());
        assert_eq!(client.get_invoice(&1).paid, 0);
        client.mock_auths(&[MockAuth {
            address: &s.shop,
            invoke: &MockAuthInvoke {
                contract: &s.id, fn_name: "pause",
                args: (true,).into_val(&s.env), sub_invokes: &[],
            },
        }]).pause(&true);
        assert!(client.get_status());
    }

    #[test]
    fn transfer_failure_rolls_back_invoice_and_part() {
        let s = Shop::new();
        s.env.mock_all_auths();
        let client = MerchantClient::new(&s.env, &s.id);
        assert!(client.try_pay(&s.payer, &MuxedAddress::new(&s.id, 1), &10, &0).is_err());
        let row = client.get_invoice(&1);
        assert_eq!((row.paid, row.parts, row.closed), (0, 0, 0));
    }

    #[test]
    fn direct_deposit_is_unallocated() {
        let s = Shop::new();
        s.env.mock_all_auths();
        let coin = token::StellarAssetClient::new(&s.env, &s.asset);
        coin.mint(&s.payer, &10);
        coin.transfer(&s.payer, &s.id, &10);
        let client = MerchantClient::new(&s.env, &s.id);
        assert_eq!(client.get_invoice(&1).paid, 0);
        assert!(client.try_settle(&1).is_err());
        assert!(client.try_refund(&1).is_err());
        assert_eq!(coin.balance(&s.id), 10);
    }

    #[test]
    fn batch_rollback_conservation_and_single_exit() {
        let s = Shop::new();
        let client = MerchantClient::new(&s.env, &s.id);
        let coin = token::StellarAssetClient::new(&s.env, &s.asset);
        s.env.mock_all_auths();
        coin.mint(&s.payer, &20);
        client.pay(&s.payer, &MuxedAddress::new(&s.id, 1), &10, &0);
        client.pay(&s.payer, &MuxedAddress::new(&s.id, 2), &6, &0);
        assert!(client.try_settle_batch(&vec![&s.env, 1, 2]).is_err());
        assert_eq!(client.get_invoice(&1).closed, 0);
        assert_eq!(coin.balance(&s.id), 16);
        s.env.mock_auths(&[]);
        assert!(client.try_settle(&1).is_err());
        assert!(client.try_refund(&2).is_err());
        s.env.mock_all_auths();
        client.settle(&1);
        client.refund(&2);
        assert!(client.try_refund(&1).is_err());
        assert!(client.try_refund(&2).is_err());
        assert_eq!((coin.balance(&s.shop), coin.balance(&s.payer), coin.balance(&s.id)), (10, 10, 0));
    }

    #[test]
    fn protected_transitions() {
        let env = Env::default();
        env.mock_all_auths();
        let shop = Address::generate(&env);
        let payer = Address::generate(&env);
        let asset = env
            .register_stellar_asset_contract_v2(Address::generate(&env))
            .address();
        let id = env.register(Merchant, (&shop, &asset));
        let client = MerchantClient::new(&env, &id);
        let coin = token::StellarAssetClient::new(&env, &asset);
        coin.mint(&payer, &50);
        let route = MuxedAddress::new(&id, 7);
        client.register_invoice(&vec![&env, 7, 8], &payer, &10);
        assert!(client
            .try_register_invoice(&vec![&env, 7], &payer, &10)
            .is_err());
        assert!(client.try_pay(&shop, &route, &10, &0).is_err());
        assert!(client.try_pay(&payer, &route, &11, &0).is_err());
        client.pay(&payer, &route, &4, &0);
        assert!(client.try_pay(&payer, &route, &4, &0).is_err());
        assert!(client.try_settle(&7).is_err());
        client.pause(&true);
        assert!(client.try_pay(&payer, &route, &6, &1).is_err());
        client.pause(&false);
        client.pay(&payer, &route, &6, &1);
        assert!(client.try_settle_batch(&vec![&env, 7, 7]).is_err());
        assert_eq!(coin.balance(&shop), 0);
        client.settle(&7);
        assert!(client.try_refund(&7).is_err());
        assert!(client.try_settle(&7).is_err());
        client.pay(&payer, &MuxedAddress::new(&id, 8), &5, &0);
        client.refund(&8);
        assert!(client.try_refund(&8).is_err());
        assert_eq!(coin.balance(&shop), 10);
        assert_eq!(coin.balance(&payer), 40);
        assert_eq!(coin.balance(&id), 0);
        client.register_invoice(&vec![&env, 9, 10], &payer, &10);
        for n in 9..=10 {
            client.pay(&payer, &MuxedAddress::new(&id, n), &10, &0);
        }
        client.settle_batch(&vec![&env, 9, 10]);
        assert_eq!(env.auths().len(), 1);
        assert_eq!(coin.balance(&shop), 30);
        env.mock_auths(&[]);
        assert!(client.try_pause(&true).is_err());
    }
}
