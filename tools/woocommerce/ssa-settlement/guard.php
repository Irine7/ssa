<?php
defined('ABSPATH') || exit;
trait SSA_Guard {
    // The local companion sets a short lease only after checking a complete Testnet window.
    static function attest($order,$window,$until,$proof){
        if(PHP_SAPI!=='cli'||!self::allowed($order->get_id())||!is_int($until)||$until>time()+300||
            $order->get_meta('_ssa_w_window')!==$window||$until<=time()||
            !preg_match('/^[a-f0-9]{64}$/D',$proof['commitment']??'')||
            !preg_match('/^[a-f0-9]{64}$/D',$proof['snapshot']??'')||
            !preg_match('/^'.preg_quote($window['closeHash'],'/').'#[0-9]+$/D',$proof['exit']??'')||
            ($proof['terms']??null)!==self::registry_row($order))throw new RuntimeException('Invalid attestation');
        $order->update_meta_data('_ssa_proof25',$proof);
        $order->update_meta_data('_ssa_checked_until',$until);
        $order->save_meta_data();
    }
    static function registry_row($order){
        $w=$order->get_meta('_ssa_w_window');
        if(!self::allowed($order->get_id())||empty($w['payer'])||empty($w['merchant'])||
           $w['fingerprint']!==hash('sha256',self::bell_reference($order)))throw new RuntimeException('No compatible window');
        return ['order_id'=>'WC-'.$order->get_id(),'invoice_id'=>(string)$order->get_id(),'payer'=>$w['payer'],
          'destination'=>$w['address'],'amount'=>$order->get_total(),'asset'=>'USDC','issuer'=>self::ISSUER,
          'contract'=>SSA_TESTNET_CONTRACT,'merchant'=>$w['merchant'],'revision'=>(string)($order->get_meta('_ssa_revision25')?:1),
          'status'=>$order->get_status(),'ledger_start'=>(string)$w['start'],'ledger_end'=>(string)$w['end']];
    }
    private static function guard_version($order) {
        $w=$order->get_meta('_ssa_w_window');
        $until=(int)$order->get_meta('_ssa_checked_until');
        $proof=$order->get_meta('_ssa_proof25');
        if(!$w||!is_array($w))throw new RuntimeException('Hold. Missing settlement window.');
        if(!is_array($proof))throw new RuntimeException('Hold. Missing shop attestation.');
        $current=self::registry_row($order);
        foreach($current as $key=>$value){
            if(($proof['terms'][$key]??null)!==$value)throw new RuntimeException('Hold. Changed order field '.$key);
        }
        if(count($proof['terms'])!==count($current))throw new RuntimeException('Hold. Unexpected order field.');
        if($until<=time())throw new RuntimeException('Hold. Expired check.');
        if(($w['release']??'')!=='SETTLED'||$w['result']!=='EXACT'||
           $w['network']!=='TESTNET'||$order->get_status()!=='pending'||$order->get_total_refunded()>0||
           $order->get_meta('_ssa_conflict')||$w['fingerprint']!==hash('sha256',self::bell_reference($order)))
            throw new RuntimeException('Hold. Check order, settlement and coverage again.');
        return hash('sha256',wp_json_encode([get_current_blog_id(),$order->get_id(),$order->get_currency(),
          $order->get_total(),$order->get_status(),$order->get_address('shipping'),$order->get_customer_id(),
          $order->get_date_modified()?->getTimestamp(),$order->get_meta('_ssa_revision'),$w,$until,$proof]));
    }
    static function guard_revision($order){
        // HPOS can set only date_modified while persisting the review metadata.
        // Changes to any business field still invalidate the signed revision.
        if($order instanceof WC_Order && $order->get_meta('_ssa_w_window') &&
           array_diff_key($order->get_changes(),['date_modified'=>true])){
            $order->update_meta_data('_ssa_revision',wp_generate_uuid4());
            $order->update_meta_data('_ssa_revision25',1+max(1,(int)$order->get_meta('_ssa_revision25')));
        }
    }
    static function guard_action($id,$ticket=null){
        global $wpdb;
        if(!self::allowed($id))throw new RuntimeException('Denied');
        $hpos=Automattic\WooCommerce\Utilities\OrderUtil::custom_orders_table_usage_is_enabled();
        if(false===$wpdb->query('START TRANSACTION'))throw new RuntimeException('Database unavailable');
        try{
            $table=$wpdb->prefix.'wc_orders';
            $sql=$hpos?"SELECT status FROM $table WHERE id=%d FOR UPDATE":
              "SELECT post_status FROM $wpdb->posts WHERE ID=%d AND post_type='shop_order' FOR UPDATE";
            $status=$wpdb->get_var($wpdb->prepare($sql,$id));
            if($status!=='wc-pending')throw new RuntimeException('Order changed. Hold.');
            $order=wc_get_order($id);
            if(!$order||$order->get_currency()!=='USDC')throw new RuntimeException('Missing order');
            $order->read_meta_data(true);
            $version=self::guard_version($order);
            $name='ssa_reviewed_'.get_current_blog_id().'_'.$id;
            $prior=$wpdb->get_var($wpdb->prepare("SELECT option_value FROM $wpdb->options WHERE option_name=%s FOR UPDATE",$name));
            if($prior!==null){
                $previous=json_decode($prior,true);
                $result=['state'=>($previous['version']??'')===$version?'ALREADY_REVIEWED':'HOLD'];
            }
            elseif($ticket===null){
                $key=wp_generate_uuid4();
                $proof=['version'=>$version,'expires'=>time()+60,'user'=>get_current_user_id(),'order'=>$id];
                if(!set_transient('ssa_ticket_'.$key,$proof,60))throw new RuntimeException('Cannot create review');
                $result=['state'=>'CHECKED','ticket'=>$key];
            }else{
                $proof=get_transient('ssa_ticket_'.$ticket);
                if(!$proof||$proof['user']!==get_current_user_id()||$proof['order']!==$id||
                   $proof['expires']<=time()||!hash_equals($proof['version'],$version))throw new RuntimeException('Recheck required');
                $record=wp_json_encode(['at'=>gmdate('c'),'user'=>get_current_user_id(),'version'=>$version]);
                if(1!==$wpdb->insert($wpdb->options,['option_name'=>$name,'option_value'=>$record,'autoload'=>'no']))
                    throw new RuntimeException('Review not recorded');
                if(!$order->add_order_note('SSA Testnet manual review · '.$record))throw new RuntimeException('History unavailable');
                $result=['state'=>'REVIEWED'];
            }
            if(false===$wpdb->query('COMMIT'))throw new RuntimeException('Unknown result. Check history.');
            return $result;
        }catch(Throwable $e){$wpdb->query('ROLLBACK');throw $e;}
    }
    static function guard_form($order){
        $id=$order->get_id();
        echo '<h2>Check before fulfillment</h2><p>Manual Testnet review only. Requires a recent local companion check. No shipping or order status change.</p>';
        try{
            $registry=wp_json_encode([self::registry_row($order)]);
            echo '<p><a download="WC-'.$id.'-registry.json" href="data:application/json;base64,'.base64_encode($registry).'">Download order terms</a></p>';
        }catch(RuntimeException $e){echo '<p>Reimport the 2.4 window to export terms.</p>';}
        $record=get_option('ssa_reviewed_'.get_current_blog_id().'_'.$id);
        if($record){echo '<p>Historical record only. No current permission. Review history · '.esc_html($record).'</p>';return;}
        $ticket=sanitize_text_field(wp_unslash($_GET['ssa_ticket']??''));
        echo '<form method="post" action="'.esc_url(admin_url('admin-post.php')).'"><input type="hidden" name="action" value="ssa_guard"><input type="hidden" name="order_id" value="'.$id.'">';
        wp_nonce_field('ssa_guard_'.$id);
        if($ticket)echo '<button class="button button-primary" name="ticket" value="'.esc_attr($ticket).'">Confirm reviewed</button> ';
        echo '<button class="button">Verify settlement</button></form>';
    }
    static function guard_post(){
        $id=absint($_POST['order_id']??0);
        check_admin_referer('ssa_guard_'.$id);
        try{
            $ticket=isset($_POST['ticket'])?sanitize_text_field(wp_unslash($_POST['ticket'])):null;
            $result=self::guard_action($id,$ticket);
        }catch(Throwable $e){wp_die('Hold. Recheck the order and refresh its Testnet window.','',['response'=>409]);}
        $url=self::link($id);
        if(isset($result['ticket']))$url=add_query_arg('ssa_ticket',$result['ticket'],$url);
        wp_safe_redirect($url);exit;
    }
}
