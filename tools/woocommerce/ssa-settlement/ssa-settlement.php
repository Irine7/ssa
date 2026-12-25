<?php
/**
 * Plugin Name: SSA for WooCommerce
 * Description: Review direct Circle USDC receipts on Stellar Testnet. No signing or automatic fulfillment.
 * Version: 2.6.0
 * Requires PHP: 8.1
 * Requires Plugins: woocommerce
 */
defined('ABSPATH') || exit;
require_once __DIR__.'/automatic.php';
require_once __DIR__.'/journal.php';
require_once __DIR__.'/bell.php';
require_once __DIR__.'/guard.php';
register_activation_hook(__FILE__,static function(){
    if(get_option(SSA_Settlement::WATCH,[]) && !wp_next_scheduled(SSA_Settlement::JOB))
        wp_schedule_event(time()+60,'hourly',SSA_Settlement::JOB);
});
register_deactivation_hook(__FILE__,static function(){ wp_clear_scheduled_hook(SSA_Settlement::JOB); });
final class SSA_Settlement {
    use SSA_Automatic, SSA_Journal, SSA_Bell, SSA_Guard;
    const ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
    const HISTORY = '_ssa_testnet_history';
    const ROUTE = '_ssa_testnet_route';
    static function boot() {
        self::automation();
        add_action('admin_post_ssa_guard',[self::class,'guard_post']);
        add_action('woocommerce_before_order_object_save',[self::class,'guard_revision']);
        add_action('admin_post_ssa_journal',[self::class,'journal_post']);
        add_action('before_woocommerce_init', static function () {
            if (class_exists('Automattic\WooCommerce\Utilities\FeaturesUtil')) {
                Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility('custom_order_tables', __FILE__, true);
            }
        });
        add_filter('woocommerce_currencies', static function ($currencies) {
            $currencies['USDC'] = 'Circle USDC (Stellar Testnet)';
            return $currencies;
        });
        add_action('admin_menu', static function () {
            add_submenu_page('woocommerce','Stellar Settlement','Stellar Settlement','manage_woocommerce',
                'ssa-settlement',[self::class,'page']);
        });
        add_action('woocommerce_admin_order_data_after_order_details', static function ($order) {
            if (self::allowed($order->get_id())) {
                echo '<p class="form-field form-field-wide"><a class="button" href="' .
                    esc_url(self::link($order->get_id())) . '">Check Stellar receipt</a> Testnet only</p>';
            }
        });
        add_action('admin_post_ssa_check',[self::class,'handle']);
        add_action('admin_post_ssa_export',[self::class,'export']);
    }
    static function allowed($id) {
        return current_user_can('manage_woocommerce') && current_user_can('edit_shop_order', $id);
    }
    static function link($id) {
        return admin_url('admin.php?page=ssa-settlement&order_id=' . absint($id));
    }
    static function order($id) {
        if (!function_exists('wc_get_order') || !$id || !self::allowed($id)) wp_die('Order unavailable.', '', ['response'=>403]);
        $order = wc_get_order($id);
        if (!$order || $order->get_type() !== 'shop_order' || $order->get_currency() !== 'USDC') wp_die('Choose a USDC test order.');
        return $order;
    }
    static function bell_reference($order) {
        if (!defined('SSA_TESTNET_CONTRACT') || !is_string(SSA_TESTNET_CONTRACT) ||
            !preg_match('/^C[A-Z2-7]{55}$/D', SSA_TESTNET_CONTRACT) ||
            !self::allowed($order->get_id()) || $order->get_currency() !== 'USDC') return '';
        try { $units = self::units($order->get_total()); } catch (RuntimeException $error) { return ''; }
        return wp_json_encode(['format'=>'ssa-woo-bell/v1','network'=>'TESTNET','asset'=>'USDC',
            'contract'=>SSA_TESTNET_CONTRACT,'id'=>(string)$order->get_id(),'units'=>(string)$units]);
    }
    static function page() {
        if (!current_user_can('manage_woocommerce')) wp_die('Access denied.');
        echo '<div class="wrap"><h1>Stellar Settlement</h1><p>Testnet only. Compare one Classic USDC receipt with the order total. No wallet, refunds or order status changes.</p>
        <form method="get"><input type="hidden" name="page" value="ssa-settlement"><label>USDC order ID <input required type="number" min="1" name="order_id"></label> <button class="button">Open order</button></form>';
        self::settings();
        $id = absint($_GET['order_id'] ?? 0);
        if (!$id) { echo '</div>'; return; }
        $order = self::order($id);
        $bell = self::bell_reference($order);
        if ($bell) {
            echo '<h2>Protocol 30 · Testnet invoice</h2><p><a download="WC-'.$id.'-bell.json" href="data:application/json;base64,'.base64_encode($bell).'">Download W reference</a></p>';
            echo '<p>Copy this checksum separately to the SSA inspector. A deposit does not confirm delivery to the merchant.</p><code>'.esc_html(hash('sha256',$bell)).'</code>';
        }
        $window=$order->get_meta('_ssa_w_window');
        if ($window) {
            echo '<p>'.esc_html('Protocol 30 · '.$window['result'].' · '.$window['received'].' USDC · ledgers '.$window['start'].' to '.$window['end']).'</p><code>'.esc_html($window['address']).'</code>';
            echo '<p>'.esc_html(($window['release']??'Deposit only').' · '.($window['closeHash']??'No settlement receipt')).'</p>';
            echo '<p>Historical Testnet window. Never sum with Classic. Review before shipping.</p>';
        }
        if($window)self::guard_form($order);
        self::controls($order);
        self::journal_form($order);
        $route = $order->get_meta(self::ROUTE);
        echo '<h2>Order #' . $id . ' · ' . esc_html($order->get_total()) . ' USDC</h2>';
        echo '<p>Use recipient and text memo from your invoice. The first successful lookup fixes them for this order. A match does not establish full payment history.</p>';
        echo '<form method="post" action="' . esc_url(admin_url('admin-post.php')) . '"><input type="hidden" name="action" value="ssa_check"><input type="hidden" name="order_id" value="' . $id . '">';
        wp_nonce_field('ssa_check_'.$id);
        foreach (['account'=>'Merchant Testnet G address','memo'=>'Invoice text memo','hash'=>'Transaction hash','index'=>'Operation number (starts at 0)'] as $name=>$label) {
            echo '<p><label>' . esc_html($label) . '<br><input class="regular-text" required name="' . esc_attr($name) .
                '" value="' . esc_attr($route[$name] ?? ($name==='index'?'0':'')) . '" ' . (isset($route[$name])?'readonly':'') . '></label></p>';
        }
        submit_button('Check receipt');
        echo '</form><h2>Receipt history</h2>';
        $history = $order->get_meta(self::HISTORY) ?: [];
        if ($history) {
            echo '<p>Last check: <strong>' . esc_html($history[0]['result']) . '</strong>. Review any difference manually.</p>';
            echo '<table class="widefat striped"><thead><tr><th>UTC</th><th>Result</th><th>Expected USDC</th><th>Receipt USDC</th><th>Operation</th></tr></thead><tbody>';
            foreach ($history as $row) {
                echo '<tr>';
                foreach (['utc','result','expected','received','operation'] as $key) echo '<td style="overflow-wrap:anywhere">' . esc_html($row[$key]) . '</td>';
                echo '</tr>';
            }
            echo '</tbody></table><p><a class="button" href="'.esc_url(wp_nonce_url(admin_url('admin-post.php?action=ssa_export&order_id='.$id),'ssa_export_'.$id)).'">Export history CSV</a></p>';
        } else echo '<p>No checks yet.</p>';
        echo '</div>';
    }
    private static function read($path) {
        $response = wp_safe_remote_get('https://horizon-testnet.stellar.org/transactions/'.$path,
            ['timeout'=>12,'redirection'=>0,'limit_response_size'=>1048576]);
        if (is_wp_error($response) || wp_remote_retrieve_response_code($response)!==200) throw new RuntimeException();
        return json_decode(wp_remote_retrieve_body($response),true,64,JSON_THROW_ON_ERROR);
    }
    private static function units($amount) {
        if (!is_string($amount) || !preg_match('/^(0|[1-9][0-9]{0,11})(?:\.([0-9]{1,7}))?$/D',$amount,$m)) throw new RuntimeException();
        $raw = ltrim($m[1].str_pad($m[2]??'',7,'0'),'0');
        if (!$raw || PHP_INT_SIZE<8 || (string)(int)$raw!==$raw) throw new RuntimeException();
        return (int)$raw;
    }
    static function check($order,$account,$memo,$hash,$index) {
        if (!self::allowed($order->get_id()) || $order->get_currency()!=='USDC' ||
            !preg_match('/^G[A-Z2-7]{55}$/D',$account) || $account===self::ISSUER || $memo==='' || strlen($memo)>28 ||
            !preg_match('/^[a-f0-9]{64}$/D',$hash) || !preg_match('/^(0|[1-9][0-9]?)$/D',$index)) throw new InvalidArgumentException();
        $route = ['account'=>$account,'memo'=>$memo];
        $saved = $order->get_meta(self::ROUTE);
        if ($saved && $saved!==$route) throw new InvalidArgumentException();
        $result = 'INCONCLUSIVE';
        $amount = '';
        try {
            $tx = self::read($hash);
            $ops = self::read($hash.'/operations?order=asc&limit=100')['_embedded']['records'] ?? [];
            if (($tx['hash']??null)!==$hash || ($tx['successful']??null)!==true || isset($tx['fee_bump_transaction']) ||
                isset($tx['inner_transaction']) || count($ops)!==($tx['operation_count']??null) || !isset($ops[$index])) throw new RuntimeException();
            foreach ($ops as $op) {
                if (($op['type']??null)!=='payment' || ($op['transaction_hash']??null)!==$hash ||
                    ($op['transaction_successful']??null)!==true) throw new RuntimeException();
            }
            $op = $ops[$index];
            if (($tx['memo_type']??null)!=='text' || ($tx['memo']??null)!==$memo || ($op['to']??null)!==$account ||
                isset($op['to_muxed']) || ($op['asset_code']??null)!=='USDC' || ($op['asset_issuer']??null)!==self::ISSUER ||
                empty($op['from']) || $op['from']!==($op['source_account']??null) || in_array($op['from'],[$account,self::ISSUER],true)) {
                $result = 'REJECTED';
            } else {
                $difference = self::units($op['amount']??null) <=> self::units($order->get_total());
                $amount = $op['amount'];
                $result = $difference>0 ? 'OVERPAYMENT' : ($difference<0 ? 'BELOW_ORDER_TOTAL' : 'RECEIPT_MATCH');
                if (!self::claim($order,$hash.'#'.$index) || $order->get_meta('_ssa_conflict')) $result='SHARED_RECEIPT';
                if (!$saved) $order->update_meta_data(self::ROUTE,$route);
            }
        } catch (Throwable $e) { $result = 'INCONCLUSIVE'; }
        $history = $order->get_meta(self::HISTORY) ?: [];
        array_unshift($history,['utc'=>gmdate('Y-m-d H:i:s'),'result'=>$result,'expected'=>$order->get_total(),
            'received'=>$amount,'operation'=>$hash.'#'.$index]);
        $order->update_meta_data(self::HISTORY,array_slice($history,0,50));
        $order->save_meta_data();
        return $result;
    }
    static function handle() {
        $id = absint($_POST['order_id']??0);
        check_admin_referer('ssa_check_'.$id);
        $order = self::order($id);
        $values = [];
        foreach (['account','memo','hash','index'] as $field) {
            if (!isset($_POST[$field]) || !is_string($_POST[$field])) wp_die('Missing field.');
            $values[] = wp_unslash($_POST[$field]);
        }
        try { self::check($order,...$values); }
        catch (InvalidArgumentException $e) { wp_die('Check the order reference, address, hash and operation number.'); }
        wp_safe_redirect(self::link($id));
        exit;
    }
    static function csv($order,$out) {
        fputcsv($out,['order_id','utc','result','expected_usdc','receipt_usdc','operation'],',','"', '');
        foreach (($order->get_meta(self::HISTORY) ?: []) as $row) {
            $fields = [$order->get_id(),$row['utc'],$row['result'],$row['expected'],$row['received'],$row['operation']];
            foreach ($fields as &$v) if (preg_match('/^\s*[=+@-]/',(string)$v)) $v="'".$v;
            unset($v);
            fputcsv($out,$fields,',','"', '');
        }
    }
    static function export() {
        $id = absint($_GET['order_id']??0);
        check_admin_referer('ssa_export_'.$id);
        $order = self::order($id);
        nocache_headers();
        header('Content-Type: text/csv; charset=utf-8');
        header('Content-Disposition: attachment; filename="ssa-order-'.$id.'.csv"');
        self::csv($order,fopen('php://output','w'));
        exit;
    }
}
SSA_Settlement::boot();
