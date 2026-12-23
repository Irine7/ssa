<?php
defined('ABSPATH') || exit;

trait SSA_Automatic {
    const WATCH = '_ssa_testnet_watch';
    const SUMMARY = '_ssa_testnet_summary';
    const JOB = 'ssa_scan_store_v2';
    const ROOT = 'https://horizon-testnet.stellar.org/';
    static function automation() {
        add_action('admin_post_ssa_watch',[self::class,'watch']);
        add_action('admin_post_ssa_scan',[self::class,'manual']);
        add_action('admin_post_ssa_report',[self::class,'report']);
        add_action(self::JOB,[self::class,'tick']);
        add_action('template_redirect',[self::class,'invoice']);
        add_action('admin_notices',[self::class,'alerts']);
        add_action('woocommerce_new_order',[self::class,'prepare'],10,2);
        add_action('admin_post_ssa_recipient',[self::class,'recipient']);
    }
    static function recipient() {
        check_admin_referer('ssa_recipient');
        if(!current_user_can('manage_woocommerce')) wp_die('Access denied.');
        $account=trim(sanitize_text_field(wp_unslash($_POST['account']??'')));
        if($account!=='' && !self::valid_merchant($account)) wp_die('Use a funded Testnet G address.');
        update_option('ssa_testnet_merchant',$account,false);
        wp_safe_redirect(admin_url('admin.php?page=ssa-settlement'));
        exit;
    }
    private static function valid_merchant($account) {
        if(!preg_match('/^G[A-Z2-7]{55}$/D',$account) || $account===self::ISSUER) return false;
        try { return (self::horizon('accounts/'.$account)['account_id']??null)===$account; }
        catch(Throwable $e){return false;}
    }
    static function prepare($id,$order) {
        $account=get_option('ssa_testnet_merchant','');
        if($account && $order->get_type()==='shop_order' && $order->get_currency()==='USDC' && !$order->get_meta(self::ROUTE)){
            try { self::enroll($order,$account); }
            catch(Throwable $e){$order->add_order_note('SSA Testnet monitoring unavailable. Open Stellar Settlement to retry.');}
        }
    }
    static function enroll($order,$account) {
        if($order->get_currency()!=='USDC' || !self::valid_merchant($account)) throw new RuntimeException('Invalid Testnet recipient.');
        $ids=get_option(self::WATCH,[]);
        $id=$order->get_id();
        if(count($ids)>=20 && !isset($ids[$id])) throw new RuntimeException('This sandbox watches up to 20 orders.');
        $route=$order->get_meta(self::ROUTE);
        if($route && $route['account']!==$account) throw new RuntimeException('Existing reference locked.');
        if(!$route) {
            $root=self::horizon('');
            if(($root['network_passphrase']??'')!=='Test SDF Network ; September 2015' ||
                !is_int($root['history_latest_ledger']??null))throw new RuntimeException('Network unavailable.');
            $route=['account'=>$account,'memo'=>bin2hex(random_bytes(12))];
            $order->update_meta_data(self::ROUTE,$route);
            $order->update_meta_data('_ssa_from',$root['history_latest_ledger']+1);
            $order->update_meta_data('_ssa_token',bin2hex(random_bytes(24)));
            $order->save_meta_data();
        }
        if(!$order->get_meta('_ssa_from')) throw new RuntimeException('Manual receipt order. Enroll a new order before payment.');
        $ids[$id]=1;
        update_option(self::WATCH,$ids,false);
        if(!wp_next_scheduled(self::JOB))wp_schedule_event(time()+60,'hourly',self::JOB);
        return $route;
    }
    static function watch() {
        $id=absint($_POST['order_id']??0);
        check_admin_referer('ssa_watch_'.$id);
        $order=self::order($id);
        if(isset($_POST['stop'])){
            $ids=get_option(self::WATCH,[]);unset($ids[$id]);update_option(self::WATCH,$ids,false);
        } else {
            try {self::enroll($order,trim(sanitize_text_field(wp_unslash($_POST['account']??''))));}
            catch(Throwable $e){wp_die('Cannot enroll. Check Testnet connectivity, recipient, available slots and previous receipt checks.');}
        }
        wp_safe_redirect(self::link($id));exit;
    }
    static function manual() {
        $id=absint($_POST['order_id']??0);
        check_admin_referer('ssa_watch_'.$id);
        self::scan(self::order($id));
        wp_safe_redirect(self::link($id));exit;
    }
    static function invoice_link($order) {
        return add_query_arg(['ssa_invoice'=>$order->get_id(),'ticket'=>$order->get_meta('_ssa_token')],home_url('/'));
    }
    static function invoice() {
        if(!isset($_GET['ssa_invoice']))return;
        nocache_headers();
        header('Referrer-Policy: no-referrer');
        header('X-Robots-Tag: noindex, nofollow');
        $id=absint($_GET['ssa_invoice']);
        $order=isset(get_option(self::WATCH,[])[$id])?wc_get_order($id):false;
        $token=$order?$order->get_meta('_ssa_token'):'';
        if(!$token || $order->get_currency()!=='USDC' || !hash_equals($token,(string)($_GET['ticket']??'')))
            wp_die('Invoice unavailable.','',['response'=>404]);
        $route=$order->get_meta(self::ROUTE);
        header('Content-Type: text/html; charset=utf-8');
        echo '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>Testnet invoice</title><main style="max-width:42rem;margin:10vh auto;font:18px system-ui;overflow-wrap:anywhere"><h1>Stellar Testnet only</h1><p>Test tokens only. Do not send real funds.</p><h2>Invoice total '.esc_html($order->get_total()).' USDC</h2><p>Classic payment recipient</p><code>'.esc_html($route['account']).'</code><p>Required text memo</p><code>'.esc_html($route['memo']).'</code><p>Issuer</p><code>'.esc_html(self::ISSUER).'</code><p>This page shows the original total. Check earlier transfers before paying again.</p></main>';
        exit;
    }
    // Share only identical account pages at the same upper ledger within one cron invocation.
    private static function horizon($path, &$batch=null) {
        if(isset($batch['pages'][$path]))return json_decode($batch['pages'][$path],true,64,JSON_THROW_ON_ERROR);
        $response=wp_safe_remote_get(self::ROOT.$path,['timeout'=>10,'redirection'=>0,'limit_response_size'=>1048576]);
        if(is_wp_error($response)||wp_remote_retrieve_response_code($response)!==200)throw new RuntimeException();
        $body=wp_remote_retrieve_body($response);
        $data=json_decode($body,true,64,JSON_THROW_ON_ERROR);
        if($batch!==null && count($batch['pages'])<256 && strlen($body)<=$batch['remaining']){
            $batch['pages'][$path]=$body;
            $batch['remaining']-=strlen($body);
        }
        return $data;
    }
    private static function amount($n) {
        return intdiv($n,10000000).'.'.str_pad((string)($n%10000000),7,'0',STR_PAD_LEFT);
    }
    private static function claim($order,$key){
        $option='ssa_claim_'.hash('sha256',$key);
        $id=$order->get_id();
        if(add_option($option,$id,'',false))return true;
        $owner=(int)get_option($option);
        if($owner===$id)return true;
        if(!$owner)throw new RuntimeException();
        foreach([$order,wc_get_order($owner)] as $item)if($item){
            $item->update_meta_data('_ssa_conflict',$key);
            $item->save_meta_data();
        }
        return false;
    }
    // Keep a fixed upper ledger even when new transactions arrive between pages.
    private static function transactions($account,$from,$to,&$pages,&$batch) {
        $cursor=$from<<32;
        do {
            $page=self::horizon('accounts/'.$account.'/transactions?order=asc&cursor='.$cursor.'&limit=30',$batch);
            $rows=$page['_embedded']['records']??null;
            if(!is_array($rows) || !array_is_list($rows) || count($rows)>30)throw new RuntimeException();
            $pages++;
            foreach($rows as $tx){
                $raw=$tx['paging_token']??'';
                $token=(int)$raw;
                if((string)$token!==$raw || $token<=$cursor || ($token>>32)!==($tx['ledger']??0))
                    throw new RuntimeException();
                if($tx['ledger']>$to)return;
                $cursor=$token;
                yield $tx;
            }
        }while(count($rows)===30);
    }
    static function scan($order) {
        $single=null;
        return self::scan_order($order,$single);
    }
    private static function scan_order($order,&$batch) {
        $id=$order->get_id();
        $route=$order->get_meta(self::ROUTE);
        $from=(int)$order->get_meta('_ssa_from');
        $to=0;$pages=0;$sum=0;$found=[];$dates=[];$result='INCONCLUSIVE';
        try{
            if(!$route || !$from || PHP_INT_SIZE<8 || $order->get_currency()!=='USDC')throw new RuntimeException();
            $due=self::units($order->get_total());
            $root=self::horizon('',$batch);
            $to=$root['history_latest_ledger']??0;
            if(($root['network_passphrase']??null)!=='Test SDF Network ; September 2015' ||
                !is_int($to) || $to<$from || !is_int($root['history_elder_ledger']??null) ||
                $root['history_elder_ledger']>$from || $from>2147483647) throw new RuntimeException();
            foreach(self::transactions($route['account'],$from,$to,$pages,$batch) as $tx){
                if(($tx['memo_type']??null)!=='text' || ($tx['memo']??null)!==$route['memo'])continue;
                $hash=$tx['hash']??'';
                if(!preg_match('/^[a-f0-9]{64}$/D',$hash) || ($tx['successful']??null)!==true ||
                   isset($tx['fee_bump_transaction']) || isset($tx['inner_transaction']))throw new RuntimeException();
                $ops=self::horizon('transactions/'.$hash.'/operations?order=asc&limit=100')['_embedded']['records']??[];
                if(!$ops || count($ops)!==($tx['operation_count']??null))throw new RuntimeException();
                foreach($ops as $index=>$op){
                    if(($op['type']??'')!=='payment'||($op['transaction_successful']??false)!==true ||
                        ($op['transaction_hash']??null)!==$hash)throw new RuntimeException();
                    if(($op['to']??'')!==$route['account'])continue;
                    if(isset($op['to_muxed']) || ($op['asset_code']??'')!=='USDC' || ($op['asset_issuer']??'')!==self::ISSUER ||
                        ($op['asset_type']??'')!=='credit_alphanum4' || empty($op['from']) || $op['from']!==($op['source_account']??'') ||
                        in_array($op['from'],[$route['account'],self::ISSUER],true))throw new RuntimeException();
                    $units=self::units($op['amount']??'');
                    $key=$hash.'#'.$index;
                    if(isset($found[$key]) || $sum>PHP_INT_MAX-$units)throw new RuntimeException();
                    $timestamp=$tx['created_at']??'';
                    if(preg_match('/^(\d{4})-(\d\d)-(\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?Z$/D',$timestamp,$parts)
                        && checkdate((int)$parts[2],(int)$parts[3],(int)$parts[1]))$dates[$key]=substr($timestamp,0,10);
                    $found[$key]=$op['amount'];$sum+=$units;
                }
            }
            foreach($found as $key=>$v)if(!self::claim($order,$key))throw new RuntimeException();
            $result=$sum===0?'WAITING':($sum===$due?'EXACT':($sum<$due?'PARTIAL':'OVERPAYMENT'));
        }catch(Throwable $e){$result='INCONCLUSIVE';}
        if($order->get_meta('_ssa_conflict'))$result='SHARED_RECEIPT';
        $previous=$order->get_meta(self::SUMMARY);
        $amount=in_array($result,['SHARED_RECEIPT','INCONCLUSIVE'],true)?'':self::amount($sum);
        $row=['utc'=>gmdate('Y-m-d H:i:s'),'expected'=>$order->get_total(),'received'=>$amount,'result'=>$result,
              'from'=>$from,'to'=>$to,'pages'=>$pages,'dates'=>$dates,'operations'=>$result==='INCONCLUSIVE'?[]:$found];
        $order->update_meta_data(self::SUMMARY,$row);
        $order->save_meta_data();
        if(($previous['result']??'')!==$result || ($previous['received']??'')!==$amount){
            $order->add_order_note('SSA Testnet · '.$result.' · Received '.($amount?:'unknown').' USDC. Review only.');
        }
        return $row;
    }
    static function tick() {
        $batch=['pages'=>[],'remaining'=>8388608];
        foreach(array_keys(get_option(self::WATCH,[])) as $id){
            $order=wc_get_order($id);
            if($order && $order->get_type()==='shop_order')self::scan_order($order,$batch);
        }
    }
    private static function summaries() {
        foreach(array_keys(get_option(self::WATCH,[])) as $id){
            if(!self::allowed($id))continue;
            $order=wc_get_order($id);
            if(!$order)continue;
            $s=$order->get_meta(self::SUMMARY);
            if(!$s)continue;
            if($order->get_meta('_ssa_conflict')){$s['result']='SHARED_RECEIPT';$s['received']='';}
            yield $id=>$s;
        }
    }
    static function alerts() {
        if(!current_user_can('manage_woocommerce') || !function_exists('wc_get_order'))return;
        foreach(self::summaries() as $id=>$s)if($s['result']!=='EXACT')
            echo '<div class="notice notice-warning"><p>SSA Testnet · <a href="'.esc_url(self::link($id)).'">Order #'.(int)$id.'</a> · '.esc_html($s['result']).'</p></div>';
    }
    static function report() {
        check_admin_referer('ssa_report');
        if(!current_user_can('manage_woocommerce'))wp_die('Access denied.');
        nocache_headers();header('Content-Type: text/csv; charset=utf-8');
        if(($_GET['rows']??'')==='operations'){
            header('Content-Disposition: attachment; filename="ssa-operations.csv"');
            self::operation_csv(fopen('php://output','w'));
            exit;
        }
        header('Content-Disposition: attachment; filename="ssa-store.csv"');
        self::store_csv(fopen('php://output','w'));
        exit;
    }
    static function operation_csv($stream) {
        fputcsv($stream,['order','from_ledger','to_ledger','transaction_hash','operation_index','amount_usdc'],',','"','');
        foreach(self::summaries() as $id=>$s){
            if(!in_array($s['result'],['PARTIAL','EXACT','OVERPAYMENT'],true))continue;
            foreach($s['operations'] as $key=>$amount){
                [$hash,$index]=explode('#',$key);
                fputcsv($stream,['WC-'.$id,$s['from'],$s['to'],$hash,$index,$amount],',','"','');
            }
        }
    }
    static function store_csv($stream) {
        fputcsv($stream,['order','utc','first_ledger','last_ledger','expected','received','result','operations'],',','"','');
        foreach(self::summaries() as $id=>$s)fputcsv($stream,[$id,$s['utc'],$s['from'],$s['to'],$s['expected'],$s['received'],$s['result'],implode('|',array_keys($s['operations']))],',','"','');
    }
    static function settings(){
        echo '<h2>Automatic Testnet reconciliation</h2><p>New USDC orders receive a unique invoice when a default recipient is set. Hourly WP-Cron rechecks up to 20 watched orders. Clear the address to stop new enrollment.</p><form method="post" action="'.esc_url(admin_url('admin-post.php')).'"><input type="hidden" name="action" value="ssa_recipient">';
        wp_nonce_field('ssa_recipient');
        echo '<input class="regular-text" name="account" placeholder="Testnet G address" value="'.esc_attr(get_option('ssa_testnet_merchant','')).'">';
        submit_button('Save recipient','secondary');
        echo '</form><a href="'.esc_url(wp_nonce_url(admin_url('admin-post.php?action=ssa_report'),'ssa_report')).'">Download watched orders CSV</a> · <a href="'.esc_url(wp_nonce_url(admin_url('admin-post.php?action=ssa_report&rows=operations'),'ssa_report')).'">Download operations CSV</a><p>Includes confirmed receipt rows only. Filter by one order before checking in SSA. Review missing or disputed orders separately.</p><ul>';
        foreach(self::summaries() as $id=>$s)echo '<li><a href="'.esc_url(self::link($id)).'">#'.(int)$id.'</a> · '.esc_html($s['result']).' · '.esc_html($s['received']?:'unknown').' USDC</li>';
        echo '</ul>';
    }
    static function controls($order) {
        $id=$order->get_id();
        $watch=isset(get_option(self::WATCH,[])[$id]);
        $route=$order->get_meta(self::ROUTE);
        if(!$watch && $route && !$order->get_meta('_ssa_from'))return;
        echo '<form method="post" action="'.esc_url(admin_url('admin-post.php')).'"><input type="hidden" name="order_id" value="'.$id.'">';
        wp_nonce_field('ssa_watch_'.$id);
        if($watch){
            echo '<p><a href="'.esc_url(self::invoice_link($order)).'">Open Testnet invoice link</a></p><button class="button" name="action" value="ssa_scan">Scan now</button> <input type="hidden" name="stop" value="1"><button class="button" name="action" value="ssa_watch">Stop monitoring</button>';
        } else {
            echo '<input class="regular-text" required name="account" value="'.esc_attr($route['account']??get_option('ssa_testnet_merchant','')).'" placeholder="Testnet G address"><button class="button" name="action" value="ssa_watch">Create invoice and monitor</button>';
        }
        echo '</form>';
    }
}
