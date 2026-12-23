<?php
defined('ABSPATH') || exit;

trait SSA_Journal {
    static function journal_form($order){
        if(!$order->get_meta('_ssa_from'))return;
        $id=(int)$order->get_id();
        echo '<h2>Check an hledger journal</h2><p>Paste two-posting USDC entries with descriptions WC-'.$id.'_hash_index. We will scan Testnet again and save a private review note. Other orders are filtered after validation.</p>';
        echo '<form method="post" action="'.esc_url(admin_url('admin-post.php')).'"><input type="hidden" name="action" value="ssa_journal"><input type="hidden" name="order_id" value="'.$id.'">';
        wp_nonce_field('ssa_journal_'.$id);
        echo '<label>Journal (32 KiB maximum)<br><textarea required maxlength="32768" name="journal" rows="7" class="large-text code"></textarea></label>';
        submit_button('Compare and save private note','secondary');
        echo '</form>';
        $last=$order->get_meta('_ssa_journal_review');
        if($last)echo '<p>'.esc_html($last['note']).'</p>';
    }
    static function journal_post(){
        $id=absint($_POST['order_id']??0);
        check_admin_referer('ssa_journal_'.$id);
        $order=self::order($id);
        try{self::review_journal($order,wp_unslash($_POST['journal']??''));}
        catch(Throwable $e){wp_die('Cannot verify this journal. Check the order ID, two balanced USDC postings per entry and Testnet availability. Keep the order open.');}
        wp_safe_redirect(self::link($id));
        exit;
    }
    private static function journal_rows($text,$id){
        if(!is_string($text)||strlen($text)>32768)throw new RuntimeException();
        $lines=array_values(array_filter(explode("\n",str_replace("\r\n","\n",$text)),static fn($l)=>trim($l)!==''&&!preg_match('/^\s*[;#]/',$l)));
        $rows=[];
        $post='/^[ \t]+([a-zA-Z0-9_:.-]+)[ \t]+(?:USDC[ \t]*(-?[\d.]+)|(-?[\d.]+)[ \t]*USDC)[ \t]*$/D';
        for($i=0;$i<count($lines);$i+=3){
            if(!preg_match('/^(\d{4})-(\d\d)-(\d\d)[ \t]+([a-zA-Z0-9][a-zA-Z0-9_-]{0,59})_([a-f0-9]{64})_(0|[1-9]\d?)[ \t]*$/D',$lines[$i],$m)||
                !checkdate((int)$m[2],(int)$m[3],(int)$m[1])||
                !preg_match($post,$lines[$i+1]??'',$a)||!preg_match($post,$lines[$i+2]??'',$b)||$a[1]===$b[1])throw new RuntimeException();
            $units=self::units($a[2]?:$a[3]??'');
            $counter=$b[2]?:$b[3]??'';
            if(!str_starts_with($counter,'-')||self::units(substr($counter,1))!==$units)throw new RuntimeException();
            if($m[4]==='WC-'.$id)$rows[]=[$m[5].'#'.$m[6],$units];
        }
        if(!$rows||count($rows)>30)throw new RuntimeException();
        return $rows;
    }
    static function review_journal($order,$text){
        $id=$order->get_id();
        if(!self::allowed($id)||$order->get_currency()!=='USDC'||!$order->get_meta('_ssa_from'))throw new RuntimeException();
        $rows=self::journal_rows($text,$id);
        $s=self::scan($order);
        if(!in_array($s['result'],['PARTIAL','EXACT','OVERPAYMENT'],true))throw new RuntimeException();
        $seen=[];$sum=0;$edits=[];
        foreach($rows as [$key,$amount]){
            if(PHP_INT_MAX-$sum<$amount)throw new RuntimeException();
            $sum+=$amount;
            $actual=$s['operations'][$key]??null;
            if($actual===null)$edits[]='Unknown '.$key.' (manual review)';
            elseif(isset($seen[$key]))$edits[]='Duplicate '.$key.' ('.self::amount($amount).')';
            elseif(self::units($actual)!==$amount)$edits[]='Correct '.$key.' from '.self::amount($amount).' to '.$actual;
            $seen[$key]=true;
        }
        foreach(array_diff_key($s['operations'],$seen) as $key=>$amount)$edits[]='Missing '.$key.' ('.$amount.')';
        $delta=self::units($s['received'])-self::units($order->get_total());
        $decision=$delta>0?'Review excess '.self::amount($delta):($delta<0?'Short '.self::amount(-$delta):'Invoice total reached');
        $summary='SSA Testnet · WC-'.$id.' · Journal '.self::amount($sum).' USDC · Verified '.$s['received'].' USDC · '.$decision.' USDC. '.($edits?implode('. ',$edits):'Rows match').'. Review only.';
        $key=hash('sha256',serialize([$rows,$s['operations'],$s['expected'],$s['from']]));
        $lock='ssa_journal_lock_'.$id;
        if(!add_option($lock,time(),'','no'))throw new RuntimeException();
        try{
            $fresh=wc_get_order($id);
            $fresh->read_meta_data(true);
            if($fresh->get_total()!==$order->get_total()||$fresh->get_meta(self::SUMMARY)!==$s)throw new RuntimeException();
            $last=$fresh->get_meta('_ssa_journal_review');
            if(($last['key']??null)===$key)return ['decision'=>'ALREADY_FLAGGED','note'=>$last['note']];
            $note=$summary.' Ledgers '.$s['from'].' to '.$s['to'].'.';
            $nid=$fresh->add_order_note($note,false);
            if(!$nid)throw new RuntimeException();
            $fresh->update_meta_data('_ssa_journal_review',['key'=>$key,'note'=>$note,'id'=>$nid]);
            $fresh->save_meta_data();
            return ['decision'=>'FLAGGED','note'=>$note];
        }finally{delete_option($lock);}
    }
}
