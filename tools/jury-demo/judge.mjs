import { units, decimal, columns, download } from "./report.mjs";
import { reconcileWindow, reviewStatement, merchantRegister } from "./reconcile-window.mjs";

const get = id => document.getElementById(id);
const explorer = hash => `https://stellar.expert/explorer/testnet/tx/${hash}`;
const reasons = {
  WRONG_REFERENCE: "Same account, different payment reference", WRONG_ASSET: "Different asset",
  WRONG_CONTRACT: "Different token contract", SELF_PAYMENT: "Transfer to the sender's own account", UNSUPPORTED: "Needs review"
};
const transferLabels = {
  missing: "For this order · missing from the report",
  duplicate: "One payment · repeated in the report",
  reported: "For this order · included in the report"
};
const transferIcons = {
  missing: ["M6 3h8l4 4v14H6z", "M14 3v5h4", "M9 14h6"],
  duplicate: ["M8 3h12v14H8z", "M4 7v14h12"],
  reported: ["M6 3h8l4 4v14H6z", "M14 3v5h4", "m9 14 2 2 4-4"],
  excluded: ["M10 4H5v16h5", "M9 12h11m-4-4 4 4-4 4"]
};

const missingLinks = ["See the missing payment on Stellar Expert", "View the first missing payment on Stellar Expert"];

function transferIcon(decision) {
  const badge = document.createElement("span");
  badge.className = "transfer-icon";
  badge.setAttribute("aria-hidden", "true");
  const namespace = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(namespace, "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  for (const shape of transferIcons[decision]) {
    const path = document.createElementNS(namespace, "path");
    path.setAttribute("d", shape);
    icon.append(path);
  }
  badge.append(icon);
  return badge;
}

function showReceipt(link, hash) {
  link.hidden = !hash;
  if (hash) link.href = explorer(hash);
  else link.removeAttribute("href");
}

function showStep(id, destination) {
  const step = get(id);
  if (destination) {
    step.href = destination;
    step.removeAttribute("aria-disabled");
  } else {
    step.removeAttribute("href");
    step.setAttribute("aria-disabled", "true");
  }
}

function showReport(entries, total) {
  const bar = get("report-bar");
  const list = get("report-entries");
  bar.replaceChildren();
  list.replaceChildren();
  get("reported-before").textContent = `${units(total)} USDC`;
  entries.forEach((entry, index) => {
    const segment = document.createElement("span");
    segment.style.flexGrow = String(Number(entry.units));
    bar.append(segment);
    const row = document.createElement("li");
    const payment = document.createElement("span");
    const amount = document.createElement("strong");
    payment.textContent = `Line ${index + 1} · ${reference(entry)}`;
    amount.textContent = `${units(entry.units)} USDC`;
    row.append(payment, amount);
    list.append(row);
  });
}

function renderTransfers(list, rows, { missing, duplicateRows, unsupportedClaims }) {
  list.replaceChildren();
  const duplicates = new Set(duplicateRows);
  for (const row of rows) {
    const item = document.createElement("li");
    const amount = document.createElement("a");
    const detail = document.createElement("span");
    const label = document.createElement("span");
    const isMissing = missing.some(op => op.txHash === row.txHash && op.opIndex === row.opIndex);
    const isDuplicate = duplicates.has(`${row.txHash}:${row.opIndex}`);
    amount.textContent = `${units(row.units)} USDC`;
    showReceipt(amount, row.txHash);
    amount.target = "_blank";
    amount.rel = "noopener noreferrer";
    const decision = isMissing ? "missing" : isDuplicate ? "duplicate" : row.disposition === "ACCEPTED" ? "reported" : "excluded";
    item.dataset.decision = decision;
    const wrongAmount = unsupportedClaims.some(op => same(op, row));
    label.textContent = decision === "reported" && wrongAmount ? "Reported amount differs" :
      transferLabels[decision] ?? reasons[row.disposition];
    const ref = document.createElement("small");
    ref.textContent = reference(row) + (row.rail === "sac" ? " · Soroban" : " · Classic");
    detail.append(label);
    detail.className = "receipt-detail";
    detail.append(ref);
    item.append(transferIcon(decision), detail, amount);
    list.append(item);
  }
  if (!rows.length) {
    const item = document.createElement("li");
    item.textContent = "Payment details are unavailable in this simulation.";
    list.append(item);
  }
}


const same = (a, b) => a.txHash === b.txHash && a.opIndex === b.opIndex;
const reference = row => `${row.txHash.slice(0, 7)}… #${row.opIndex}`;
const amount = value => `${units(value)} USDC`;
const statement = ({ txHash, opIndex, units }) => ({ txHash, opIndex, units });
const actions = {
  REMOVE_DUPLICATE: "Remove duplicate", ADD_MISSING: "Add missing payment",
  EXCLUDE_REFERENCE: "Remove payment for another reference", CORRECT_AMOUNT: "Correct amount", REVIEW: "Review manually"
};
function describe(change) {
  const { action, line, before, after } = change;
  const values = action === "CORRECT_AMOUNT" ? `${units(before)} to ${amount(after)}` : amount(before ?? after);
  return `${line ? "Line " + line + " · " : ""}${actions[action]} · ${values}`;
}
function explainResult({ result, changes, copy, orderDifference }) {
  if (result.outcome === "INCONCLUSIVE") return ["Check unavailable", "The payment history is incomplete.",
    "Keep the report open until the history is available."];
  if (result.outcome === "MATCH") return ["Report matches", "Every payment for this order appears once at the correct amount.",
    BigInt(orderDifference) > 0n ? "Reconcile the report and review the overpayment separately." : "Reconcile the report up to this point."];
  const missingOnly = changes.every(c => c.action === "ADD_MISSING");
  const title = result.differenceUnits === "0" ? "The totals match. The report needs review." :
    missingOnly ? `The report missed ${amount(result.differenceUnits)}` : "The report needs review";
  const reason = missingOnly && result.missing.length === 1
    ? `A payment of ${amount(result.missing[0].units)} belongs to this order but is missing from the report.`
    : changes.length === 2 && changes[0].action === "REMOVE_DUPLICATE" && changes[1].action === "ADD_MISSING" &&
        changes[0].receipt.txHash === changes[1].receipt.txHash
    ? `Operation #${changes[0].receipt.opIndex} is listed twice. Operation #${changes[1].receipt.opIndex} is missing from the same transaction.`
    : changes.length === 3 && changes[0].action === "REMOVE_DUPLICATE" && result.missing.length === 2
    ? `The same ${amount(changes[0].before)} payment appears twice. The report leaves out ${amount(result.missing[0].units)} and ${amount(result.missing[1].units)}.`
    : changes.slice(0, 3).map(describe).join(". ") + (changes.length > 3 ? `. Plus ${changes.length - 3} more.` : ".");
  return [title, reason, copy ? "Preview the corrections, then recheck the copy." : "Review unconfirmed entries manually."];
}

function csvScope({ terms, fromLedger, toLedger }) {
  return [terms.orderId, fromLedger.sequence, toLedger.sequence];
}
function exportReport(snapshot, report, name) {
  const scope = csvScope(snapshot.scope);
  download(`${scope[0]}-${name}.csv`, columns, report.map(row => [...scope, row.txHash, row.opIndex, units(row.units)]));
}
function exportChanges(snapshot, review) {
  const scope = csvScope(snapshot.scope);
  const fields = "order,from_ledger,to_ledger,original_line,action,original_usdc,corrected_usdc,transaction_hash,operation_index,receipt_url";
  download(`${scope[0]}-corrections.csv`, fields, review.changes.map(({ line, action, before, after, receipt }) =>
    [...scope, line ?? "", action, before ? units(before) : "", after ? units(after) : "",
      receipt.txHash, receipt.opIndex, explorer(receipt.txHash)]));
}
function parseReport(text, snapshot) {
  const [header, ...lines] = text.replace(/\r?\n$/, "").split(/\r?\n/);
  if (header !== columns || lines.length > 30) throw new Error("Use the report CSV template with up to 30 rows.");
  const scope = csvScope(snapshot.scope).join(",");
  return lines.map((line, i) => {
    const cells = line.split(",");
    const row = snapshot.observed.find(op => op.txHash === cells[3] && String(op.opIndex) === cells[4]);
    const value = decimal(cells[5] ?? "");
    if (cells.length !== 6 || cells.slice(0, 3).join(",") !== scope || !row || !value) {
      throw new Error(`CSV line ${i + 2} must match this order, window and transfer. Use a positive amount with up to 7 decimal places.`);
    }
    return { ...statement(row), units: value };
  });
}

function setupEditor(snapshot, report, apply) {
  const root = get("edit-rows");
  const error = get("edit-error");
  const choice = get("add-choice");
  const file = get("import");
  error.textContent = "";
  choice.replaceChildren();
  file.value = "";
  snapshot.observed.forEach((op, index) => {
    const suffix = op.disposition === "WRONG_REFERENCE" ? " · Different reference" : "";
    choice.add(new Option(`${amount(op.units)} · ${reference(op)}${suffix}`, String(index)));
  });
  const draft = report.map(row => ({ ...row, value: units(row.units) }));
  function add(row, position = draft.length) {
    if (draft.length >= 30) {
      error.textContent = "The practice report allows 30 rows.";
      return;
    }
    draft.splice(position, 0, row);
    draw();
  }
  function draw() {
    root.replaceChildren();
    error.textContent = "";
    if (!draft.length) root.textContent = "No rows. Check the empty report or add a transfer.";
    draft.forEach((row, i) => {
      const div = document.createElement("div");
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.inputMode = "decimal";
      input.maxLength = 20;
      input.value = row.value;
      input.setAttribute("aria-label", `Line ${i + 1} amount in USDC`);
      input.oninput = () => { row.value = input.value; input.removeAttribute("aria-invalid"); error.textContent = ""; };
      label.append(`${i + 1}. ${reference(row)}`, input, "USDC");
      div.append(label);
      for (const [title, handler] of [["Duplicate", () => add({ ...row }, i + 1)],
        ["Remove", () => { draft.splice(i, 1); draw(); }]]) {
        const button = document.createElement("button");
        button.className = "secondary";
        button.type = "button";
        button.textContent = title;
        button.setAttribute("aria-label", `${title} line ${i + 1}`);
        button.onclick = handler;
        div.append(button);
      }
      root.append(div);
    });
  }
  draw();
  get("add-row").onclick = () => {
    const op = snapshot.observed[Number(choice.value)];
    add({ ...statement(op), value: units(op.units) });
  };
  get("sample").onclick = () => exportReport(snapshot, report, "report");
  file.onchange = async () => {
    const selected = file.files[0];
    if (!selected) return;
    try {
      if (selected.size > 32768) throw new Error("Choose a CSV file up to 32 KB.");
      const imported = parseReport(await selected.text(), snapshot);
      draft.splice(0, draft.length, ...imported.map(row => ({ ...row, value: units(row.units) })));
      draw();
    } catch (e) { error.textContent = e.message; }
    file.value = "";
  };
  get("edit-form").onsubmit = event => {
    event.preventDefault();
    const rows = draft.map(row => ({ ...statement(row), units: decimal(row.value) }));
    const invalid = rows.findIndex(row => row.units === null);
    if (invalid >= 0) {
      const input = root.querySelectorAll("input")[invalid];
      input.setAttribute("aria-invalid", "true");
      input.focus();
      error.textContent = `Line ${invalid + 1} needs a positive Stellar amount with up to 7 decimal places. Use a decimal point.`;
      return;
    }
    apply(rows);
  };
}

function complete(snapshot) {
  const { scope, progress } = snapshot;
  return !!progress && progress.ledgers === scope.toLedger.sequence - scope.fromLedger.sequence + 1 &&
    progress.observedTransactions === progress.expectedTransactions;
}

function deliveryDrill(snapshot) {
  const register = merchantRegister(snapshot.observed, complete(snapshot));
  const snapshotEvent = { version: 2, receivedUnits: register.status().observedUnits };
  const events = get("events");
  const advance = get("advance");
  get("delivery").hidden = false;
  events.replaceChildren();
  function log(message) {
    const li = document.createElement("li");
    li.textContent = message;
    events.append(li);
  }
  const missed = register.status();
  log(`Update delayed. Shop report ${amount(missed.reportedUnits)}. Stellar receipts ${amount(missed.observedUnits)}. ${missed.missing.length} operations missing.`);
  advance.textContent = "Recover from receipts";
  advance.onclick = () => {
    const recovered = register.recover();
    log(`Both payments recorded. Shop report ${amount(recovered.reportedUnits)}. ${recovered.missing.length} missing.`);
    advance.textContent = "Deliver delayed update";
    advance.onclick = () => {
      const delayed = register.notify(snapshotEvent);
      if (delayed === "ALREADY_RECORDED") log(`Delayed update received. Already recorded. Total ${amount(register.status().reportedUnits)}.`);
      advance.textContent = "Replay notification";
      advance.onclick = () => {
        if (register.notify(snapshotEvent) === "REPLAY_IGNORED") {
          log(`Repeat ignored. The report still shows ${amount(register.status().reportedUnits)}.`);
        }
        advance.textContent = "Restart simulation";
        advance.onclick = () => deliveryDrill(snapshot);
      };
    };
  };
  advance.focus();
}


function compareLines(target, entries, changes, proposed) {
  const box = get(target);
  box.replaceChildren();
  entries.forEach((op, i) => {
    const row = document.createElement("span");
    const change = changes.find(c => proposed
      ? c.after && same(c.receipt, op) : c.line === i + 1);
    const label = change ? (proposed ? change.action === "ADD_MISSING" ? "Added" : "Corrected"
      : change.action === "REMOVE_DUPLICATE" ? "Duplicate" : actions[change.action]) : "";
    if (label) row.className = proposed ? "ok" : "attention";
    row.textContent = amount(op.units) + " · " + reference(op) + (label ? " · " + label : "");
    box.append(row);
  });
  const total = document.createElement("strong");
  total.textContent = "Total " + amount(entries.reduce((sum, op) => sum + BigInt(op.units), 0n));
  box.append(total);
}

async function start(data) {
  if (data.format !== "ssa-full-orbit-evidence/v2" || data.paired?.observed.length !== 2) throw new Error("Missing evidence");
  const select = get("window");
  const check = get("check-order");
  const reportSwitch = get("switch-report");
  const steps = [get("order-step"), get("result-step"), get("receipt-step")];
  const pairedRows = data.paired.observed.map(statement);
  let paired = new URLSearchParams(location.search).get("case") === "duplicate";
  const demo = new URLSearchParams(location.search).get("case");
  const equal = [data.report[0], data.report[0]];
  let report = demo === "missing" || demo === "woo" ? data.report : equal;
  if (paired) {
    report = [pairedRows[0],pairedRows[0]];
    get("order-label").textContent = get("order-step-note").textContent = data.paired.scope.terms.orderId;
    get("question").textContent = "Does the store report match Stellar?";
    get("pitch").textContent = "Compare each line of the report with this order's receipts.";
  }
  if (demo === "missing") {
    get("question").textContent = "Did every payment make it into the report?";
    get("pitch").textContent = "The store reports 100 USDC. Compare the payment records with Stellar.";
  }
  if (demo === "woo") {
    const store = await (await fetch("./woocommerce.json")).json();
    if (store.reference !== data.terms.orderId || store.expectedUnits !== data.terms.expectedUnits ||
        JSON.stringify(store.before) !== JSON.stringify(data.report)) throw new Error("Order mismatch");
    get("question").textContent = "WooCommerce logged 100 USDC. What did it miss?";
    get("pitch").textContent = "Replay a test store order with one notification held back. Check its payment log against Stellar.";
    for (const link of document.querySelectorAll('a[href="./index.html?case=woo"]')) {
      link.href = "./index.html";
      link.textContent = "Matching totals case";
    }
    const run=await (await fetch("./automatic-v13.json")).json();
    if(run.source!=="WORDPRESS_DIRECT_HORIZON" || run.id!==36)throw Error("Invalid plugin record");
    for(const entry of run.snapshots){
      const row=document.createElement("li"),link=document.createElement("a");
      link.textContent=entry.result+" · "+entry.received.replace(/\.0+$/,"")+" USDC · Ledger "+entry.to;
      link.href=explorer(Object.keys(entry.operations).at(-1).split("#")[0]);
      link.target="_blank";link.rel="noopener noreferrer";row.append(link);get("automatic-steps").append(row);
    }
    get("store-note").textContent = store.note;
    get("store-title").textContent = "WooCommerce order #" + store.id;
    get("store-info").textContent = "WooCommerce " + store.version + " · " + store.product + " · " + store.reference;
    for (const text of [
      "The store logged " + amount(store.reportedUnits) + " before the delayed update.",
      "SSA found " + amount(store.receivedUnits) + ". A private order note flagged " + amount(store.excessUnits) + " for review.",
      "After the delayed notification and a repeat, the register held " + amount(store.finalUnits) + ". Order status stayed " + store.status + "."
    ]) {
      const row = document.createElement("li");
      row.textContent = text;
      get("store-log").append(row);
    }
  }
  get("captured").textContent = data.capturedAt.slice(0, 10) + " " + data.capturedAt.slice(11, 19) + " UTC";
  function setCurrentStep(current) {
    for (const step of steps) {
      if (step === current) step.setAttribute("aria-current", "step");
      else step.removeAttribute("aria-current");
    }
  }
  for (const step of steps) step.onclick = () => { if (step.hasAttribute("href")) setCurrentStep(step); };

  let revision=0, verifyCurrent;
  let archived;
  async function evidence(online) {
    const {verifyProof}=await import("./desk.js");
    if(!archived){
      const response=await fetch("./ssa-full-orbit-evidence.json.gz");
      if(!response.ok)throw Error("Archive unavailable");
      archived=new Uint8Array(await response.arrayBuffer());
    }
    return (await verifyProof(archived,online)).details;
  }
  function render() {
    revision++;
    const snapshot = paired ? data.paired : select.value === "early" ? data.early : data.late;
    const terms = snapshot.scope.terms;
    const available = select.value !== "unavailable" && complete(snapshot);
    const rows = available ? snapshot.observed : [];
    const review = reviewStatement(report, rows, available, terms.expectedUnits);
    const { result, changes, copy, orderDifference } = review;
    const [title, reason, action] = explainResult(review);
    const unavailable = result.outcome === "INCONCLUSIVE";
    const scopeKey=paired?"paired":select.value==="early"?"early":"late";
    const source=report===equal?"Matching totals exercise":report===data.report?"Store export":paired?"Two operations":"Edited report";
    get("proof-panel").hidden=true;
    get("verify-copy").hidden=true;
    get("replay-order").disabled=unavailable;
    verifyCurrent=async (corrected=false,online=false,jump=true)=>{
      if(unavailable || (corrected && !copy))return false;
      const attempt=++revision;
      const caption=terms.orderId+" · "+source+(corrected?" · Corrected copy":" · Original");
      const status=get("proof-status");
      get("proof-panel").hidden=false;
      get("proof-lines").textContent="";
      get("proof-live").disabled=true;
      get("proof-live").onclick=()=>verifyCurrent(corrected,true);
      status.textContent=caption+(online?" · Checking Stellar RPC…":" · Replaying recorded Testnet XDR…");
      if(jump)get("order-proof").scrollIntoView({block:"center"});
      try {
        const verified=(await evidence(online))[scopeKey];
        if(attempt!==revision)return false;
        if(!verified || !complete(verified) || JSON.stringify(verified.scope)!==JSON.stringify(snapshot.scope) ||
          JSON.stringify(verified.observed)!==JSON.stringify(rows)) throw Error("Displayed receipts differ from archive");
        const audit=reviewStatement(corrected?copy:report,verified.observed,true,verified.scope.terms.expectedUnits);
        const summary=explainResult(audit);
        status.textContent=caption+" · "+(online?"Testnet matched":"Archive verified")+" · "+summary[0];
        get("proof-lines").textContent=[...audit.changes.map(describe),amount(audit.result.observedUnits)+" received",orderStatus].join(" · ");
        return true;
      }catch(error){
        if(attempt===revision)status.textContent=caption+" · Not verified. "+error.message.slice(0,125);
        return false;
      }finally{if(attempt===revision)get("proof-live").disabled=false;}
    };
    get("replay-order").onclick=()=>verifyCurrent();
    get("verify-copy").onclick=()=>verifyCurrent(true);
    get("editor").hidden = get("corrections").hidden = get("delivery").hidden = true;
    get("cutoff").hidden = paired;
    get("store").hidden = demo !== "woo" || paired || report !== data.report || select.value !== "late";
    get("store-jump").hidden = get("store").hidden;
    get("order-label").textContent = get("order-step-note").textContent = terms.orderId;
    get("expected").textContent = units(terms.expectedUnits) + ".00";
    get("method").textContent = paired
      ? "Both Classic payments carry the same memo. SSA identifies each by the transaction hash and its operation number, starting at zero."
      : "SSA checks each payment against the order. The Classic payment uses a memo. Soroban transfers carry a reference in the receiving address.";
    get("verdict").textContent = title;
    get("copy-result").hidden = true;
    get("verdict").dataset.outcome = result.outcome;
    showReport(report, result.reportedUnits);
    get("reported").textContent = units(result.reportedUnits);
    get("observed").textContent = unavailable ? "N/A" : units(result.observedUnits);
    get("difference").textContent = unavailable ? "N/A" : (BigInt(result.differenceUnits) > 0n ? "+" : "") + units(result.differenceUnits);
    get("difference-card").dataset.outcome = result.outcome;
    get("mode").textContent = select.value === "unavailable" ? "Simulated provider outage" : "Recorded Testnet";
    get("ledgers").textContent = `${snapshot.scope.fromLedger.sequence} to ${snapshot.scope.toLedger.sequence}`;
    get("checked").textContent = unavailable ? "Unavailable" : `${snapshot.progress.observedTransactions} of ${snapshot.progress.expectedTransactions}`;
    get("reason").textContent = reason;
    get("next-action").textContent = action;
    const orderStatus = unavailable ? "Order total unconfirmed. Keep the report open."
      : BigInt(orderDifference) > 0n ? `Overpayment of ${amount(orderDifference)}. Keep it under review.`
      : BigInt(orderDifference) < 0n ? `Still due on this order: ${amount(-BigInt(orderDifference))}.`
      : "The amount received matches the order.";
    get("order-status").textContent = orderStatus;
    get("order-status").className = unavailable || orderDifference !== "0" ? "attention" : "ok";
    get("result-step-note").textContent = result.outcome === "MISMATCH" ? "Needs review"
      : result.outcome === "MATCH" ? "Report matches" : "Check unavailable";
    get("receipt-step-note").textContent = unavailable ? "Unavailable" : "Open transfer evidence";
    showStep("receipt-step", unavailable ? null : "#receipts");
    const differentReference = rows.find(row => row.disposition === "WRONG_REFERENCE");
    get("exclusion-explanation").hidden = !differentReference && !paired;
    get("exclusion-explanation").textContent = paired
      ? "Same transaction, two payments. Operations #0 and #1 each count once. Repeating #0 cannot replace #1."
      : differentReference ? `The account also received ${amount(differentReference.units)} with a different reference. It does not belong to this order.` : "";
    showReceipt(get("missing-receipt"), result.missing[0]?.txHash);
    get("missing-receipt-row").hidden = unavailable || !result.missing.length;
    get("missing-receipt").textContent = missingLinks[result.missing.length > 1 ? 1 : 0];
    renderTransfers(get("transfers"), rows, result);
    setCurrentStep(get("result-step"));
    get("edit").disabled = unavailable;
    get("preview").hidden = !copy || !changes.length;
    get("pair").textContent = paired ? "Return to SALE-1042" : "Check both operations";
    reportSwitch.textContent = paired ? (report === pairedRows ? "Repeat #0 instead of #1" : "Restore both operations")
      : report === data.report && select.value === "late" ? "Try a report with matching totals" : "Try a report with a missing payment";
    reportSwitch.onclick = () => {
      if (paired) report = report === pairedRows ? [pairedRows[0], pairedRows[0]] : pairedRows;
      else report = report === data.report && select.value === "late" ? equal : data.report;
      select.value = "late";
      render();
      get("verdict").focus();
    };
    get("edit").onclick = () => {
      get("corrections").hidden = true;
      get("editor").hidden = false;
      setupEditor(snapshot, report, edited => { report = edited; render(); get("verdict").focus(); });
      get("edit-title").focus();
    };
    get("preview").onclick = () => {
      get("editor").hidden = true;
      get("corrections").hidden = false;
      get("copy-result").hidden = get("copy-csv").hidden = true;
      get("verify-copy").hidden=true;
      get("recheck").hidden = false;
      compareLines("original-lines", report, changes, false);
      compareLines("copy-lines", copy, changes, true);
      get("changes").replaceChildren(...changes.map(change => {
        const li = document.createElement("li");
        const link = document.createElement("a");
        link.textContent = reference(change.receipt);
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.href = explorer(change.receipt.txHash);
        li.append(describe(change), " · ", link);
        return li;
      }));
      get("recheck").onclick = () => {
        const checked = reconcileWindow(copy, rows, available);
        const box = get("copy-result");
        box.hidden = false;
        const reportSummary = document.createElement("p");
        reportSummary.className = checked.outcome === "MATCH" ? "ok" : "attention";
        reportSummary.textContent = checked.outcome === "MATCH"
          ? `Copy matches · ${amount(checked.reportedUnits)} recorded for this order in the selected window.`
          : "Copy still needs review.";
        const orderSummary = document.createElement("p");
        orderSummary.className = get("order-status").className;
        orderSummary.textContent = "Order " + terms.orderId + " · " + orderStatus;
        box.replaceChildren(reportSummary, orderSummary);
        get("verify-copy").hidden=checked.outcome!=="MATCH";
        get("copy-csv").hidden = checked.outcome !== "MATCH";
        get("recheck").hidden = true;
        get("copy-csv").focus();
      };
      get("changes-csv").onclick = () => exportChanges(snapshot, review);
      get("copy-csv").onclick = () => exportReport(snapshot, copy, "corrected");
      get("copy-title").focus();
      get("corrections").scrollIntoView({ block: "start" });
    };
  }
  get("close-preview").onclick = () => { get("corrections").hidden = true; get("preview").focus(); };
  get("cancel").onclick = () => { get("editor").hidden = true; get("edit").focus(); };
  get("pair").onclick = () => {
    paired = !paired;
    report = paired ? pairedRows : data.report;
    select.value = "late";
    get("delivery").hidden = true;
    render();
    get("verdict").focus();
  };
  get("drill").disabled = !complete(data.paired);
  get("drill").onclick = () => deliveryDrill(data.paired);
  select.onchange = () => { render(); get("verdict").focus(); };
  get("expected").textContent = units(paired ? data.paired.scope.terms.expectedUnits : data.terms.expectedUnits) + ".00";
  showReport(report, reconcileWindow(report, [], false).reportedUnits);
  const tour=get("tour"),walk=get("walk");
  tour.hidden=report!==equal;
  tour.disabled=false;
  let tourId=0,timer;
  walk.onclose=()=>{tourId++;clearTimeout(timer);};
  get("tour-close").onclick=()=>walk.close();
  tour.onclick=()=>{
    if(report!==equal || walk.open)return;
    const id=++tourId;
    let slide=0,paused=false,ready=false,failed=false;
    const pause=get("tour-pause"),next=get("tour-next"),back=get("tour-back");
    const steps=[
      ["Would you close this report?","100 USDC due","The shop recorded 60 + 60. Compare the entries with the payments that reached this order."]
    ];
    function draw(){
      clearTimeout(timer);
      const waiting=!ready && !failed;
      back.disabled=slide===0;
      pause.hidden=failed || slide===4;
      pause.textContent=paused?"Resume":"Pause";
      next.disabled=waiting;
      next.textContent=failed?"Close":slide===4?"Inspect this order":"Next";
      get("tour-progress").value=slide+1;
      const [title,figure,note]=steps[slide];
      get("tour-title").textContent=title;
      get("tour-figure").textContent=figure;
      get("tour-note").textContent=note;
      if(!paused && ready && slide<4)timer=setTimeout(()=>{slide++;draw();},6000);
    }
    back.onclick=()=>{if(slide>0){slide--;draw();}};
    pause.onclick=()=>{paused=!paused;draw();};
    next.onclick=()=>{
      if(failed){walk.close();tour.textContent="Retry demo";return;}
      if(slide<4){slide++;draw();return;}
      walk.close();check.click();get("preview").click();get("recheck").click();
      get("copy-result").scrollIntoView({block:"center"});
    };
    get("tour-check").textContent="Replaying the published Stellar archive in your browser…";
    draw();walk.showModal();
    evidence(false).then(({late})=>{
      if(id!==tourId || !walk.open)return;
      if(!complete(late) || JSON.stringify(late)!==JSON.stringify(data.late))throw Error();
      const {result,changes,copy,orderDifference}=reviewStatement(equal,late.observed,true,late.scope.terms.expectedUnits);
      if(!copy || result.differenceUnits!=="0" || changes.length!==3 ||
        reconcileWindow(copy,late.observed,true).outcome!=="MATCH" || BigInt(orderDifference)<=0n)throw Error();
      steps.push(
        ["The totals agree",amount(result.observedUnits)+" on both sides","The payment amounts on Stellar are "+copy.map(o=>units(o.units)).join(" + ")+". The report lists the same 60 USDC payment twice."],
        ["Follow the receipts","1 repeat · "+result.missing.length+" missing",changes.map(describe).join(". ")+". A separate 1 USDC transfer belongs to another reference."],
        ["Recheck a copy",amount(result.observedUnits)+" reconciled","Every corrected line now matches a payment. The original report remains untouched."],
        ["The order still needs review",amount(orderDifference)+" overpaid","The report is accurate. Flag the excess for the shop before fulfilling the order. No funds moved."]
      );
      ready=true;
      get("tour-check").textContent="SALE-1042 · Recomputed from recorded Testnet XDR";
      draw();
    }).catch(()=>{
      if(id!==tourId)return;
      failed=true;get("tour-check").textContent="Archive unavailable or inconsistent. No result confirmed. Close and retry.";draw();
    });
  };
  if(new URLSearchParams(location.search).get("tour")==="1" && !tour.hidden)tour.click();
  get("open-order-proof").onclick=event=>{
    event.preventDefault();
    check.click();
    verifyCurrent();
  };
  check.disabled = false;
  check.onclick = () => {
    render();
    get("results").hidden = false;
    get("pilot-link").hidden = false;
    showStep("result-step", "#verdict");
    check.closest("section").hidden = true;
    get("verdict").focus();
  };
  get("open-order-proof").hidden=false;
}

try {
  const response = await fetch("./evidence-summary.json");
  if (!response.ok) throw new Error("Evidence unavailable");
  await start(await response.json());
} catch {
  get("start-status").textContent = "The recorded example could not be loaded.";
  get("load-fallback").hidden = false;
}
