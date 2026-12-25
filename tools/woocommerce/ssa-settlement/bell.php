<?php
defined('ABSPATH') || exit;
trait SSA_Bell {
    // Trusted local CLI only. The companion verifier checks the RPC records and W destinations.
    static function record_window($order,$window) {
        if (PHP_SAPI!=='cli' || !self::allowed($order->get_id())) throw new RuntimeException('Denied');
        $reference=self::bell_reference($order);
        if (!$reference || $window['fingerprint']!==hash('sha256',$reference)
            || $window['network']!=='TESTNET' || !preg_match('/^W[A-Z2-7]{68}$/D',$window['address'])
            || !is_int($window['start']) || !is_int($window['end']) || $window['start']<1
            || $window['end']<$window['start'] || !is_array($window['events'])) throw new RuntimeException('Invalid scope');
        $last=$order->get_meta('_ssa_w_window');
        if($last && ($window['start']!==$last['start'] || $window['end']<$last['end']
            || $window['address']!==$last['address'] || $window['fingerprint']!==$last['fingerprint']
            || array_diff_assoc($last['events'],$window['events']))) throw new RuntimeException('Stale or incomplete replay');
        $sum=0;
        foreach($window['events'] as $key=>$units){
            if(!preg_match('/^[a-f0-9]{64}#0#[0-9]+$/D',$key) || !is_string($units)
               || !preg_match('/^[1-9][0-9]{0,18}$/D',$units) || (string)(int)$units!==$units
               || $sum>PHP_INT_MAX-(int)$units) throw new RuntimeException('Bad event');
            $sum+=(int)$units;
        }
        foreach($window['events'] as $key=>$units)
            if(!self::claim($order,explode('#',$key)[0].'#0'))throw new RuntimeException('Shared receipt');
        $due=self::units($order->get_total());
        $window['received']=self::amount($sum);
        $window['result']=$sum===$due?'EXACT':($sum>$due?'OVERPAYMENT':($sum?'PARTIAL':'UNPAID'));
        if(isset($window['release'])){
            if(!in_array($window['release'],['SETTLED','REFUNDED'],true) || $sum<1 || $sum>$due || ($window['release']==='SETTLED' && $sum!==$due) ||
               !preg_match('/^[a-f0-9]{64}$/D',$window['closeHash']??'')) throw new RuntimeException('Invalid close');
        }
        if(isset($last['release']) && $last!==$window) throw new RuntimeException('Finalized');
        if($window!==$last){
            $order->update_meta_data('_ssa_w_window',$window);
            $order->save_meta_data();
            $order->add_order_note('SSA Testnet W · '.$window['result'].' · '.$window['received'].' USDC through ledger '.$window['end'].' · '.($window['release']??'DEPOSIT ONLY').'. Review before shipping.');
        }
        return $window;
    }
}
