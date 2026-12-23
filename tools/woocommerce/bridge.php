<?php
// CLI only, outside the document root. One disposable test store with no published ports.
if (PHP_SAPI !== 'cli' || getenv('SSA_WOO_SANDBOX') !== '1') exit(1);
chdir('/var/www/html');
$_SERVER['HTTP_HOST'] = 'shop.local';
$_SERVER['SERVER_PROTOCOL'] = 'HTTP/1.1';
$_SERVER['REQUEST_METHOD'] = 'GET';
$_SERVER['REQUEST_URI'] = '/';
define('WP_USE_THEMES', false);
$ssa_input = json_decode(stream_get_contents(STDIN), true, 16, JSON_THROW_ON_ERROR);
$ssa_action = $ssa_input['action'];
if ($ssa_action === 'install') define('WP_INSTALLING', true);
require 'wp-load.php';
if (wp_get_environment_type() !== 'local') exit(1);
add_filter('pre_wp_mail', '__return_true');
function reply($data) {
    echo "\nSSA_RESULT " . wp_json_encode($data) . "\n";
    exit;
}
if ($ssa_action === 'install') {
    require_once ABSPATH . 'wp-admin/includes/upgrade.php';
    if (is_blog_installed()) throw new Exception('Expected empty shop');
    wp_install('SSA Testnet', 'operator', 'test@example.invalid', false, '', wp_generate_password(40));
    reply(['installed'=>true]);
}
if ($ssa_action === 'activate') {
    require_once ABSPATH . 'wp-admin/includes/plugin.php';
    $result = activate_plugin('woocommerce/woocommerce.php');
    if (is_wp_error($result)) throw new Exception($result->get_error_message());
    reply(['active'=>is_plugin_active('woocommerce/woocommerce.php')]);
}
if (!function_exists('wc_get_order')) throw new Exception('WooCommerce not available');
if ($ssa_action === 'plugin') {
    require_once ABSPATH . 'wp-admin/includes/plugin.php';
    $result = activate_plugin('ssa-settlement/ssa-settlement.php');
    if (is_wp_error($result)) throw new Exception($result->get_error_message());
    reply(['active'=>is_plugin_active('ssa-settlement/ssa-settlement.php')]);
}
if ($ssa_action === 'create') {
    $product = new WC_Product_Simple();
    $product->set_name('Monthly membership');
    $product->set_virtual(true);
    $product->set_regular_price('100.00');
    $product->set_status('private');
    $product->save();
    $order = wc_create_order(['created_via'=>'ssa-testnet']);
    $order->set_currency('USDC');
    $order->add_product($product, 1);
    $order->update_meta_data('_ssa_testnet_reference', $ssa_input['reference']);
    $order->update_meta_data('_ssa_testnet_rows', []);
    $order->calculate_totals(false);
    $order->save();
    reply(['id'=>$order->get_id()]);
}
$order = wc_get_order($ssa_input['id']);
if (!$order || $order->get_created_via() !== 'ssa-testnet' || $order->get_currency() !== 'USDC' ||
    $order->get_meta('_ssa_testnet_reference') !== $ssa_input['reference']) throw new Exception('Order scope mismatch');
if (in_array($ssa_action,['enroll','auto'],true)) {
    wp_set_current_user(1);
    $responses=$ssa_input['responses']??null;
    if($responses===null && getenv('SSA_DIRECT_HORIZON')!=='1')throw new Exception('Direct HTTP disabled');
    if($responses!==null)add_filter('pre_http_request',static function($pre,$args,$url)use($responses){
        if(!isset($responses[$url]))throw new Exception('Missing Horizon response');
        return ['response'=>['code'=>200],'body'=>wp_json_encode($responses[$url])];
    },10,3);
    if($ssa_action==='enroll'){
        $route=SSA_Settlement::enroll($order,$ssa_input['account']);
        reply(['memo'=>$route['memo'],'from'=>$order->get_meta('_ssa_from'),
            'link'=>str_contains(SSA_Settlement::invoice_link($order),'ticket='),'cron'=>!!wp_next_scheduled(SSA_Settlement::JOB)]);
    }
    do_action(SSA_Settlement::JOB);
    $checked=wc_get_order($order->get_id());
    $out=fopen('php://temp','w+');
    SSA_Settlement::store_csv($out);rewind($out);
    reply(['summary'=>$checked->get_meta(SSA_Settlement::SUMMARY),'status'=>$checked->get_status(),
        'csv'=>stream_get_contents($out)]);
}
if ($ssa_action === 'load') {
    // All network responses in this branch are generated in memory, inside the disposable shop.
    $mock=$ssa_input['mock'];
    $plans=$ssa_input['plans'];
    $watch=[];$txs=[];$ops=[];
    foreach($plans as $i=>$amounts){
        $item=wc_create_order(['created_via'=>'ssa-testnet']);
        $item->set_currency('USDC');
        $item->set_total('100.00');
        $memo='load-'.$i;
        $item->update_meta_data(SSA_Settlement::ROUTE,['account'=>$mock['account'],'memo'=>$memo]);
        $item->update_meta_data('_ssa_from',100);
        $item->save();
        $watch[$item->get_id()]=1;
        foreach($amounts as $j=>$amount){
            $hash=hash('sha256',"synthetic-".$i."-".$j);
            $txs[]=array_replace($mock['tx'],['memo'=>$memo,'hash'=>$hash]);
            $ops[$hash]=array_replace($mock['ops']['_embedded']['records'][0],['amount'=>$amount,'transaction_hash'=>$hash]);
        }
    }
    update_option(SSA_Settlement::WATCH,$watch,false);
    $counts=[];$missing=false;
    add_filter('pre_http_request',static function($pre,$args,$url)use($mock,$txs,$ops,&$counts,&$missing){
        $root=SSA_Settlement::ROOT;
        $prefix=$root.'accounts/'.$mock['account'].'/transactions?order=asc&cursor=';
        if($url===$root){
            $counts['roots']++;
            $data=['network_passphrase'=>'Test SDF Network ; September 2015','history_latest_ledger'=>199,'history_elder_ledger'=>99];
        }elseif(str_starts_with($url,$prefix)){
            $counts['pages']++;
            $cursor=(int)substr($url,strlen($prefix));
            $n=$cursor===(100<<32)?0:(($cursor>>32)-99)*30;
            if($missing && $n===2970)return new WP_Error('missing_page');
            $rows=[];
            for($i=$n;$i<min($n+30,3000);$i++){
                $ledger=100+intdiv($i,30);
                $k=$i-(3000-count($txs));
                $rows[]=($txs[$k]??['memo_type'=>'none'])+['ledger'=>$ledger,'paging_token'=>(string)(($ledger<<32)+(($i%30+1)<<12))];
            }
            $data=['_embedded'=>['records'=>$rows]];
        }elseif(preg_match('~/transactions/([a-f0-9]{64})/operations[?]order=asc&limit=100$~D',$url,$m) && isset($ops[$m[1]])){
            $counts['operations']++;
            $data=['_embedded'=>['records'=>[$ops[$m[1]]]]];
        }else throw new Exception('Unexpected load request');
        return ['response'=>['code'=>200],'body'=>wp_json_encode($data)];
    },10,3);
    $runs=[];
    foreach(['separate','batch','repeat','gap','recovery'] as $phase){
        $missing=$phase==='gap';
        $counts=['roots'=>0,'pages'=>0,'operations'=>0];
        $start=hrtime(true);
        if($phase==='separate'){
            foreach(array_keys($watch) as $oid)SSA_Settlement::scan(wc_get_order($oid));
        }else do_action(SSA_Settlement::JOB);
        $duration=round((hrtime(true)-$start)/1000000,1);
        $results=[];
        foreach(array_keys($watch) as $oid){
            $item=wc_get_order($oid);
            $s=$item->get_meta(SSA_Settlement::SUMMARY);
            $results[]=[$s['result'],$s['received'],$item->get_status(),count($s['operations'])];
        }
        $runs[]=['phase'=>$phase,'calls'=>$counts,'ms'=>$duration,'results'=>$results];
    }
    delete_option(SSA_Settlement::WATCH);
    reply(['woocommerce'=>WC_VERSION,'php'=>PHP_VERSION,'runs'=>$runs]);
}
if ($ssa_action === 'pagination') {
    wp_set_current_user(1);
    $test=$ssa_input['mock'];
    $id=$order->get_id();
    $order->update_meta_data(SSA_Settlement::ROUTE,['account'=>$test['account'],'memo'=>$test['memo']]);
    $order->update_meta_data('_ssa_from',100);
    $order->save_meta_data();
    $mode='ok';
    add_filter('pre_http_request',static function($pre,$args,$url)use($test,&$mode){
        $base=SSA_Settlement::ROOT;
        $first=100<<32;
        $prefix=$base.'accounts/'.$test['account'].'/transactions?order=asc&cursor=';
        if($url===$base)$data=['network_passphrase'=>'Test SDF Network ; September 2015','history_latest_ledger'=>101,'history_elder_ledger'=>99];
        elseif($url===$prefix.$first.'&limit=30'){
            $rows=[];
            for($i=1;$i<=30;$i++)$rows[]=['ledger'=>100,'paging_token'=>(string)($first+$i),'memo_type'=>'none'];
            $data=['_embedded'=>['records'=>$rows]];
        }elseif($url===$prefix.($first+30).'&limit=30'){
            if($mode==='gap')return new WP_Error('missing_page');
            $data=['_embedded'=>['records'=>[
                $test['tx']+['ledger'=>100,'paging_token'=>(string)($first+($mode==='repeat'?30:31))],
                ['ledger'=>102,'paging_token'=>(string)((102<<32)+1)]]]];
        }elseif($url===$base.'transactions/'.$test['hash'].'/operations?order=asc&limit=100')$data=$test['ops'];
        else throw new Exception('Unexpected request');
        return ['response'=>['code'=>200],'body'=>wp_json_encode($data)];
    },10,3);
    $results=[];
    foreach(['ok','gap','repeat','ok'] as $mode) {
        $check=SSA_Settlement::scan($order);
        $results[]=[$check['result'],$check['received'],$check['pages']];
    }
    reply($results);
}
if ($ssa_action === 'test-plugin') {
    require_once ABSPATH . "wp-admin/includes/admin.php";
    $id = $order->get_id();
    if (SSA_Settlement::allowed($id)) throw new Exception('Guest access');
    wp_set_current_user(1);
    $mock = $ssa_input['mock'];
    add_filter('pre_http_request', static function ($pre,$args,$url) use (&$mock) {
        $base = 'https://horizon-testnet.stellar.org/transactions/'.$mock['hash'];
        if ($url!==$base && $url!==$base.'/operations?order=asc&limit=100') throw new Exception('Bad URL');
        return ['response'=>['code'=>200],'body'=>wp_json_encode($mock[$url===$base?'tx':'ops'])];
    },10,3);
    $check = static function () use ($order,&$mock) {
        return SSA_Settlement::check($order,$mock['account'],$mock['memo'],$mock['hash'],'0');
    };
    $results = [$check()];
    $mock['ops']['_embedded']['records'][0]['amount'] = '120.0000000';
    $results[] = $check();
    $mock['ops']['_embedded']['records'][0]['asset_issuer'] = 'other';
    $results[] = $check();
    $mock['ops']['_embedded']['records'] = [];
    $results[] = $check();
    $file = fopen('php://temp','w+');
    SSA_Settlement::csv(wc_get_order($id),$file);
    rewind($file);
    $csv = stream_get_contents($file);
    $_GET['order_id'] = $id;
    ob_start();
    SSA_Settlement::page();
    $page = ob_get_clean();
    $mock = $ssa_input['mock'];
    $other = wc_create_order();
    $other->set_currency('USDC');
    $other->set_total('100.00');
    $other->save();
    if (SSA_Settlement::check($other,$mock['account'],$mock['memo'],$mock['hash'],'0')!=='SHARED_RECEIPT' ||
        !wc_get_order($id)->get_meta('_ssa_conflict')) throw new Exception('Shared receipt not flagged on both orders');
    reply(['results'=>$results,'csvLines'=>substr_count($csv,"\n"),
        'ui'=>str_contains($page,'Export history CSV') && str_contains($page,'OVERPAYMENT')]);
}
$rows = $order->get_meta('_ssa_testnet_rows');
$decision = 'READ';
if ($ssa_action === 'receipt') {
    $op = $ssa_input['receipt'];
    $key = $op['txHash'] . ':' . $op['opIndex'];
    if (isset($rows[$key])) {
        if ($rows[$key] !== $op) throw new Exception('Conflicting receipt');
        $decision = 'DUPLICATE_IGNORED';
    } else {
        $rows[$key] = $op;
        $order->update_meta_data('_ssa_testnet_rows', $rows);
        $order->save();
        $decision = 'RECORDED';
    }
} elseif ($ssa_action === 'review') {
    if (array_values($rows) !== $ssa_input['before'] || $order->get_total() !== $ssa_input['total']) throw new Exception('Stale snapshot');
    if (!$order->get_meta('_ssa_testnet_review')) {
        $note = $order->add_order_note($ssa_input['note'], false);
        if (!$note) throw new Exception('Order note failed');
        $order->update_meta_data('_ssa_testnet_review', $note);
        $order->save();
        $decision = 'FLAGGED';
    } else $decision = 'ALREADY_FLAGGED';
} elseif ($ssa_action !== 'read') throw new Exception('Invalid command');
$items = $order->get_items();
$noteId = $order->get_meta('_ssa_testnet_review');
$note = $noteId ? wc_get_order_note($noteId) : null;
reply(['decision'=>$decision, 'id'=>$order->get_id(), 'version'=>WC_VERSION,
       'reference'=>$order->get_meta('_ssa_testnet_reference'), 'product'=>reset($items)->get_name(),
       'total'=>$order->get_total(), 'status'=>$order->get_status(), 'paid'=>$order->is_paid(),
       'rows'=>array_values($rows), 'note'=>$note && !$note->customer_note ? $note->content : null]);
