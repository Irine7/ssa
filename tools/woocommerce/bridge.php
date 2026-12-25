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
    if(!empty($ssa_input['hpos']))update_option('woocommerce_custom_orders_table_enabled','yes');
    reply(['active'=>is_plugin_active('ssa-settlement/ssa-settlement.php')]);
}
if ($ssa_action==='storage24')reply(Automattic\WooCommerce\Utilities\OrderUtil::custom_orders_table_usage_is_enabled());
if ($ssa_action==='registry24'){
    define('SSA_TESTNET_CONTRACT',$ssa_input['contract']);
    wp_set_current_user(1);
    reply(array_map(static fn($id)=>SSA_Settlement::registry_row(SSA_Settlement::order($id)),$ssa_input['ids']));
}
if ($ssa_action==='operators25'){
    $users=[];
    foreach(['shop_manager','shop_manager','subscriber'] as $role){
        $uid=wp_insert_user(['user_login'=>wp_generate_uuid4(),'user_pass'=>wp_generate_password(32),'role'=>$role]);
        if(is_wp_error($uid))throw new RuntimeException('Cannot create sandbox operator');
        $users[]=$uid;
    }
    reply($users);
}
if ($ssa_action==='guard24'){
    define('SSA_TESTNET_CONTRACT',$ssa_input['contract']);
    wp_set_current_user($ssa_input['operator']??1);
    $id=(int)$ssa_input['id'];
    if(!SSA_Settlement::allowed($id))reply(['state'=>'HOLD']);
    $order=SSA_Settlement::order($id);
    switch($ssa_input['op']){
      case 'history':
        $notes=array_filter(wc_get_order_notes(['order_id'=>$id,'type'=>'internal']),static fn($n)=>str_contains($n->content,'SSA Testnet manual review'));
        reply(['notes'=>count($notes),'records'=>(int)(bool)get_option('ssa_reviewed_'.get_current_blog_id().'_'.$id),'status'=>$order->get_status(),'paid'=>$order->is_paid()]);
      case 'expire':
        $order->update_meta_data('_ssa_checked_until',time()-1);$order->save_meta_data();reply(true);
      case 'expire-ticket':
        delete_transient('ssa_ticket_'.$ssa_input['ticket']);reply(true);
      case 'revoke':
        wp_get_current_user()->set_role('subscriber');reply(true);
      case 'db-error':
        add_filter('query',static fn($q)=>$q==='START TRANSACTION'?'':$q);
        break;
      case 'refresh':
        try{SSA_Settlement::attest($order,$order->get_meta('_ssa_w_window'),$ssa_input['until'],$ssa_input['proof']);reply(true);}
        catch(RuntimeException $e){reply(false);}
      case 'partial-refund':
        $refund=wc_create_refund(['order_id'=>$id,'amount'=>'0.25','refund_payment'=>false,'restock_items'=>false]);
        if(is_wp_error($refund))throw new RuntimeException('Local refund failed');
        reply(['state'=>'REFUNDED_LOCALLY']);
      case 'cancel': $order->update_status('cancelled');reply(true);
      case 'amount': $order->set_total('3.00');$order->save();reply(true);
      case 'address': $order->set_shipping_city('Example');$order->save();reply(true);
    }
    try{reply(SSA_Settlement::guard_action($id,$ssa_input['ticket']??null));}
    catch(RuntimeException $e){reply(['state'=>'HOLD','reason'=>$e->getMessage()]);}
}
if ($ssa_action==='store-windows') {
    define('SSA_TESTNET_CONTRACT',$ssa_input['contract']);
    wp_set_current_user(1);
    $out=[];
    foreach($ssa_input['windows'] as $window){
        $order=SSA_Settlement::order($window['id']);
        $state=SSA_Settlement::record_window($order,$window);
        $notes=count(wc_get_order_notes(['order_id'=>$order->get_id(),'type'=>'internal']));
        $out[]=['id'=>$order->get_id(),'result'=>$state['result'],'received'=>$state['received'],
            'status'=>$order->get_status(),'paid'=>$order->is_paid(),'notes'=>$notes,'release'=>$state['release']??null];
    }
    reply($out);
}
if ($ssa_action==='new-invoices'){
    define('SSA_TESTNET_CONTRACT',$ssa_input['contract']);
    wp_set_current_user(1);
    $out=[];
    for($i=0;$i<($ssa_input['count']??20);$i++){
        $order=wc_create_order(['created_via'=>'ssa-testnet']);
        $order->set_currency('USDC');
        $order->set_total(!empty($ssa_input['varied']) && ($ssa_input['count']===10?$i>=8:$i%20>=10)?'2.00':'1.00');
        $order->save();
        $text=SSA_Settlement::bell_reference($order);
        $out[]=['text'=>$text,'digest'=>hash('sha256',$text)];
    }
    reply($out);
}
if ($ssa_action === 'create') {
    $product = new WC_Product_Simple();
    $product->set_name('Monthly membership');
    $product->set_virtual(true);
    $product->set_regular_price(!empty($ssa_input['second'])?'60.00':'100.00');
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
if ($ssa_action==='bell') {
    define('SSA_TESTNET_CONTRACT', $ssa_input['contract']);
    if (SSA_Settlement::bell_reference($order)!=='') throw new Exception('Unexpected public access');
    wp_set_current_user(1);
    $text=SSA_Settlement::bell_reference($order);
    reply(['text'=>$text,'digest'=>hash('sha256',$text)]);
}
if ($ssa_action==='journal' && getenv('SSA_DIRECT_HORIZON')==='1'){
    wp_set_current_user(1);
    try{$answer=SSA_Settlement::review_journal($order,$ssa_input['text']);}
    catch(DomainException $e){reply(['decision'=>'BLOCKED','note'=>$e->getMessage()]);}
    $current=wc_get_order($order->get_id());
    $record=$current->get_meta('_ssa_journal_review');
    $note=wc_get_order_note($record['id']);
    if(!$note || $note->customer_note || $note->content!==$answer['note'])throw new Exception('Private note mismatch');
    reply($answer+['noteId'=>$record['id']]);
}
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
    $export=fopen('php://temp','w+');
    SSA_Settlement::operation_csv($export);rewind($export);
    reply(['referenceJson'=>SSA_Settlement::reference_json($checked),'operationCsv'=>stream_get_contents($export),'summary'=>$checked->get_meta(SSA_Settlement::SUMMARY),'status'=>$checked->get_status(),
        'csv'=>stream_get_contents($out)]);
}
if ($ssa_action === 'load') {
    $fixture=$ssa_input['fixture'];
    $account=$fixture['account'];
    $txs=$fixture['transactions'];
    $ops=$fixture['operations'];
    $watch=[];$offsets=[];
    foreach($txs as $n=>$tx){
        $offsets[$tx['paging_token']]=$n+1;
        $offsets[$tx['ledger']<<32]??=$n;
    }
    foreach($fixture['starts'] as $i=>$start){
        $item=wc_create_order(['created_via'=>'ssa-testnet']);
        $item->set_currency('USDC');
        $item->set_total('100.00');
        $item->update_meta_data(SSA_Settlement::ROUTE,['account'=>$account,'memo'=>'load-'.$i]);
        $item->update_meta_data('_ssa_from',100);
        $item->save();
        $watch[$item->get_id()]=1;
    }
    update_option(SSA_Settlement::WATCH,$watch,false);
    $counts=[];$runs=[];$phase='';$end=399;
    add_filter('pre_http_request',static function($pre,$args,$url)use($fixture,$txs,$ops,$offsets,$account,&$phase,&$counts,&$end){
        $root=SSA_Settlement::ROOT;
        $prefix=$root.'accounts/'.$account.'/transactions?order=asc&cursor=';
        if($url===$root){
            $counts['roots']++;
            $data=['network_passphrase'=>'Test SDF Network ; September 2015','history_latest_ledger'=>$end,'history_elder_ledger'=>99];
        }elseif(str_starts_with($url,$prefix)){
            $counts['pages']++;
            $cursor=(int)substr($url,strlen($prefix));
            $n=$offsets[$cursor]??throw new Exception('Unknown cursor');
            if($phase==='gap' && $n===2970)return new WP_Error('missing_page');
            $rows=array_slice($txs,$n,min(30,($end===399?3000:3001)-$n));
            $data=['_embedded'=>['records'=>$rows]];
        }elseif(preg_match('~/transactions/([a-f0-9]{64})/operations[?]order=asc&limit=100$~D',$url,$m) && isset($ops[$m[1]])){
            $counts['operations']++;
            $variant=$fixture['variant'];
            $rows=$phase==='wrongIssuer' && $m[1]===$variant['transaction_hash']?[$variant]:$ops[$m[1]];
            $data=['_embedded'=>['records'=>$rows]];
        }else throw new Exception('Unexpected load request');
        return ['response'=>['code'=>200],'body'=>wp_json_encode($data)];
    },10,3);
    foreach($fixture['phases'] as $phase){
        if($phase==='staggeredSeparate')foreach(array_keys($watch) as $i=>$oid){
            $item=wc_get_order($oid);
            $item->update_meta_data('_ssa_from',$fixture['starts'][$i]);
            $item->save_meta_data();
        }
        if($phase==='late')$end=400;
        $counts=['roots'=>0,'pages'=>0,'operations'=>0];
        $start=hrtime(true);
        if(in_array($phase,['separate','staggeredSeparate'],true)){
            foreach(array_keys($watch) as $oid)SSA_Settlement::scan(wc_get_order($oid));
        }else do_action(SSA_Settlement::JOB);
        $duration=round((hrtime(true)-$start)/1000000,1);
        $results=[];
        foreach(array_keys($watch) as $oid){
            $item=wc_get_order($oid);
            $s=$item->get_meta(SSA_Settlement::SUMMARY);
            $results[]=[$s['result'],$s['received'],$item->get_status(),$s['operations']];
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
