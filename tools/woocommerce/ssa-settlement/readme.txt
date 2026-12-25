SSA for WooCommerce 2.6.0
Testnet only. Requires WooCommerce, WordPress and 64-bit PHP 8.1 or later.

Install the ZIP via Plugins > Add New > Upload Plugin on a test store and activate it.
Open a USDC test order > Check Stellar receipt, or WooCommerce > Stellar Settlement.
Enter your independently recorded G recipient and exact text memo. Enter a Testnet
transaction hash and zero-based operation index. The first accepted operation locks
the order reference and recipient. Each check reads Horizon Testnet and records
a history entry. Rechecking does not credit funds. Export up to 50 entries per order.
Only users with WooCommerce management and order edit access may check or export.

For automatic review, use an empty USDC test order. Set the public recipient
before payment. Monitoring starts at the next ledger. Share the generated invoice link only with the intended
tester. Protect it like a bearer link. WP-Cron runs hourly when triggered by
site visits. Up to 20 watched orders. Export the watch list as CSV.
Identical account pages are reused during a single scheduled pass only (8 MiB or 256 entries).
The scanner follows the account cursor in pages of 30 to a fixed ledger. Missing coverage
remains inconclusive. Split receipts are counted once by hash and operation.
Reusing a receipt on another order in this store flags both for review.
The store retains claims and settings after deactivation. Scans send the
public account and transaction hashes to Horizon Testnet.

Try on an empty test order worth 100 USDC with this recorded training transfer:
GBBROMJNTLVTAMUJYKDXFCD7OKNEZEKW75IX3SQQ2XGHX2FZW6NHO3YX
2423554ec09a6360225bcebd
6dd444ffbf6e2ebb8dd7dbd46203bec6c90bbfee0d686d734c11bb9ee7ce916b
0

Horizon must still serve the receipt. An unavailable or unsupported record stays
inconclusive. Direct Classic Circle USDC only. Neither a full-history audit nor
proof that the receipt is exclusive to this order. A match never marks an order
paid. No keys, refunds, signing, or checkout gateway. A request sends the public
hash to horizon-testnet.stellar.org. The store saves the reference, public
account and audit history. Deactivation does not delete order metadata.

Download operations CSV exports one row per confirmed receipt for monitored orders.
Filter by WC order ID before using the single-order SSA checker. Missing history,
conflicts and orders with no accepted operations have no rows. See the summary
for these orders. The file is not a fulfillment instruction.

On a monitored order paste an hledger journal in Stellar Settlement. Each dated
description must be WC-ID_hash_opIndex using the full lowercase hash. Provide
two opposite USDC postings, positive first. Limit 32 KiB and 30 entries per
selected order. A fresh Testnet scan is required. Review the private note.
A repeat of the same rows against unchanged receipts reuses the last note.
No journal or order status is overwritten.

Journal policy for selected orders
Use the payment's UTC date and post positive USDC to assets:stellar with the
opposite amount in income:store. Resolve shared references across the whole file
before checking a single order. A missing payment claimed by another order blocks
the note too. Exact duplicates keep the first correct line. Review the current
note timestamp. A rejected import leaves the previous note unchanged.

For a successful monitored scan spanning up to 100 ledgers, select Download
order reference on the order page. In the browser file checker select Use a
WooCommerce order reference. Copy the SHA-256 directly from this order page,
then load the reference JSON and your separate journal. A checksum supplied
by the same untrusted file sender cannot establish store ownership. Local
checks remember orders and verified receipts on that browser only.

Optional Protocol 30 reference. Set SSA_TESTNET_CONTRACT in wp-config.php to the
public C address dedicated to this test store. Do not share it between stores.
Open the order in Stellar Settlement and download the W reference. In the SSA
inspector select a receipt, open Compare with an invoice, copy SHA-256 from the
admin screen separately and load the reference. The inspector constructs the W
address using the order ID and checks this transaction only. Classic scan and
order status remain unchanged. No wallet access or automated credits.

Protocol 30 window review requires the trusted local companion in the repository.
The disposable sandbox runs with sh tools/woocommerce/sandbox.sh <new-folder> --bell.
The scanner reads Testnet RPC. PHP retains the latest cumulative window and a private
order note. Only Classic uses WP-Cron. Never add the two views or ship on this basis.

For the 2.2 Merchant contract run sh tools/woocommerce/sandbox.sh <new-folder> --merchant
with SSA_MERCHANT_WASM pointing to the release WASM. The trusted local companion imports
settlement or return hashes. Direct deposits do not close invoices. No automatic shipping.

Manual review 2.5. Old unsigned imports always stay on hold.
In an isolated shop use SSA_SHOP25=1 SSA_SHOP24=1 SSA_COMPACT=1 with the merchant command above.
The merchant trust transaction commits to the signed binding before payment.
Run sh tools/woocommerce/sandbox.sh <capture-folder> --guard25 to rehearse with a separate simulated lease.
Only the trusted local CLI should call record_window and attest after rechecking
the signed contract and live Testnet receipts. The sandbox --guard25 option
simulates the lease on a disposable shop. Never use that switch on a real store.
Open Stellar Settlement on a pending order. Verify settlement creates a one-minute
user-bound ticket. Confirm reviewed records one note and a durable marker.
The check uses the last trusted window for up to 5 minutes. It cannot stop shipment
outside this action, change order status or prove that store data was never altered.
Export order terms on an imported 2.4 window. Combine rows for the same scan range.

Recovery 2.6. Run sh tools/woocommerce/sandbox.sh <new-directory> --recovery
from the repository root. The trusted local companion rebuilds windows from a
verified copy in an empty shop. Review timing uses a separate simulated lease.
No funds move. This command never targets an existing shop.
