export const units = amount => {
  const number = BigInt(amount);
  const positive = number < 0n ? -number : number;
  const fractions = String(positive % 10_000_000n).padStart(7, "0").replace(/0+$/, "");
  return `${number < 0n ? "−" : ""}${positive / 10_000_000n}${fractions ? "." + fractions : ""}`;
};

export function decimal(text) {
  if (!/^(0|[1-9]\d{0,11})(\.\d{1,7})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.split(".");
  const n = BigInt(whole + fraction.padEnd(7, "0"));
  return n > 0n && n <= 9223372036854775807n ? String(n) : null;
}

export const columns = "order,from_ledger,to_ledger,transaction_hash,operation_index,amount_usdc";

export function download(name, header, rows) {
  // All fields are fixed labels, normalized numbers or identifiers from validated evidence.
  const text = [header, ...rows.map(fields => fields.join(","))].join("\r\n") + "\r\n";
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function parseClassic(text) {
  const [header, ...lines] = text.replace(/\r?\n$/, "").split(/\r?\n/);
  if (new TextEncoder().encode(text).length > 32768 || header !== columns || !lines.length || lines.length > 30) {
    throw Error("Use the six-column CSV header and 1 to 30 rows, up to 32 KiB.");
  }
  const [order, start, end] = lines[0].split(",");
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,59}$/.test(order) || ![start,end].every(n => /^[1-9]\d{0,8}$/.test(n)) ||
      +end < +start || +end - +start >= 100) throw Error("Use a short order ID and a range of 1 to 100 ledgers.");
  const owners=new Map();
  for(const line of lines){
    const [id,,,hash,index]=line.split(",");
    const key=hash+"#"+index;
    if(owners.has(key)&&owners.get(key)!==id)throw Error("Shared receipt "+key+" in "+owners.get(key)+" and "+id+". Keep both orders open.");
    owners.set(key,id);
  }
  const report = lines.map((line, index) => {
    const cells = line.split(",");
    const value = decimal(cells[5] ?? "");
    if (cells.length !== 6 || cells[0] !== order || cells[1] !== start || cells[2] !== end ||
        !/^[0-9a-f]{64}$/.test(cells[3]) || !/^(0|[1-9]\d?)$/.test(cells[4]) || !value) {
      throw Error("Check the order, range, hash, operation and amount on line " + (index + 2) + ".");
    }
    return {txHash: cells[3], opIndex: +cells[4], units: value};
  });
  return {order, from: +start, to: +end, report};
}

const issuer = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
export async function classicPayments({account, memo, from, to, postings}, transport = fetch) {
  if (!/^G[A-Z2-7]{55}$/.test(account) || !memo || new TextEncoder().encode(memo).length > 28) {
    throw Error("Use a public G account and a text memo of 1 to 28 bytes.");
  }
  const unavailable = "Incomplete Horizon history. Keep the report open.";
  const signal = AbortSignal.timeout(25000);
  async function read(path) {
    const response = await transport("https://horizon-testnet.stellar.org/" + path,
      {signal, credentials:"omit", cache:"no-store", referrerPolicy:"no-referrer", redirect:"error"});
    if (!response.ok) throw Error(unavailable);
    return response.json();
  }
  const network = await read("");
  if (network.network_passphrase !== "Test SDF Network ; September 2015" ||
      !(network.history_elder_ledger <= from && network.history_latest_ledger >= to)) throw Error(unavailable);
  const cursor = BigInt(from) << 32n;
  const page = await read(`accounts/${account}/transactions?order=asc&cursor=${cursor}&limit=31`);
  const transactions = page._embedded.records;
  if (!Array.isArray(transactions) || transactions.length > 31) throw Error(unavailable);
  let previous = cursor;
  const observed = [];
  for (const tx of transactions) {
    const token = BigInt(tx.paging_token);
    if (token <= previous || Number(token >> 32n) !== tx.ledger || !tx.successful || !/^[0-9a-f]{64}$/.test(tx.hash)) throw Error(unavailable);
    previous = token;
    if (tx.ledger > to) break;
    if (tx === transactions[30]) throw Error("Too many transactions. Narrow the ledger range.");
    if (tx.memo_type !== "text" || tx.memo !== memo) continue;
    const ops = (await read(`transactions/${tx.hash}/operations?order=asc&limit=100`))._embedded.records;
    if (!ops.length || ops.length !== tx.operation_count || tx.fee_bump_transaction || tx.inner_transaction ||
        ops.some(op => op.type !== "payment" || !op.transaction_successful || op.transaction_hash !== tx.hash)) {
      throw Error("Unsupported transaction for this memo. Review it manually.");
    }
    for (const [opIndex, op] of ops.entries()) {
      if (op.to !== account) continue;
      const value = decimal(op.amount);
      if (!value || op.to_muxed || op.from === account || op.from === issuer || op.from !== op.source_account ||
          op.asset_code !== "USDC" || op.asset_issuer !== issuer || op.asset_type !== "credit_alphanum4") {
        throw Error("A transfer for this memo needs manual review. Check its recipient, source and issuer.");
      }
      const timestamp=tx.created_at;
      if(postings && (typeof timestamp!=="string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(timestamp) ||
          !Number.isFinite(Date.parse(timestamp)) || new Date(timestamp).toISOString().slice(0,10)!==timestamp.slice(0,10)))throw Error(unavailable);
      observed.push({...(postings?{postedUTC:timestamp.slice(0,10)}:{}),txHash:tx.hash, opIndex, ledger:tx.ledger, units:value, disposition:"ACCEPTED", rail:"classic"});
      if (observed.length > 30) throw Error("More than 30 payments. Narrow the ledger range.");
    }
  }
  return observed;
}
