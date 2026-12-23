import { columns, parseClassic, units, decimal, download, classicPayments } from "./report.mjs";
import { reviewStatement, reconcileWindow } from "./reconcile-window.mjs";

const el = id => document.getElementById(id);
const form = el("live");
const info = el("progress");
const box = el("result");
const source = el("rows");
const names = { REMOVE_DUPLICATE:"Remove duplicate", ADD_MISSING:"Add missing payment",
  CORRECT_AMOUNT:"Correct amount", REVIEW:"Unverified row. Review manually" };
let revision = 0;
function reset() {
  revision++;
  box.hidden = true;
  info.textContent = "";
  el("submit").disabled = false;
}
form.oninput = reset;
el("columns").textContent = source.value = columns;
el("fill").onclick = async () => {
  reset();
  const version = revision;
  try {
    const {paired} = await (await fetch("./evidence-summary.json")).json();
    if (revision !== version) return;
    const {scope, observed} = paired;
    el("account").value = scope.terms.account;
    el("memo").value = scope.terms.memo;
    el("due").value = units(scope.terms.expectedUnits);
    el("file").value = "";
    const line = [scope.terms.orderId, scope.fromLedger.sequence, scope.toLedger.sequence, observed[0].txHash, 0, units(observed[0].units)].join(",");
    source.value = [columns,line,line].join("\n");
    info.textContent = "Two lines loaded. Run the check to look up this account on Testnet.";
  } catch { info.textContent = "Example unavailable. Paste your own CSV."; }
};
el("file").onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;
  reset();
  source.value = "";
  const version = revision;
  event.target.value = "";
  if (file.size > 32768) { info.textContent = "File exceeds 32 KiB."; return; }
  try {
    const text = await file.text();
    if (revision === version) source.value = text;
  } catch { info.textContent = "Could not read the file."; }
};
function save({order,from,to}, rows, suffix) {
  download(order + "-" + suffix + ".csv", columns, rows.map(row => [order,from,to,row.txHash,row.opIndex,units(row.units)]));
}
el("save").onclick = () => {
  try {
    const data = parseClassic(source.value);
    save(data,data.report,"report");
  } catch (e) { info.textContent = e.message; }
};
form.onsubmit = async event => {
  event.preventDefault();
  reset();
  const version = revision;
  try {
    const data = parseClassic(source.value);
    const expected = decimal(el("due").value);
    if (!expected) throw Error("Enter a positive amount with up to 7 decimal places.");
    const account = el("account").value;
    info.textContent = "Reading Stellar Testnet via Horizon…";
    el("submit").disabled = true;
    const observed = await classicPayments({...data, account, memo:el("memo").value});
    if (revision !== version) return;
    const {result, changes, orderDifference, copy} = reviewStatement(data.report, observed, true, expected);
    el("outcome").textContent = result.outcome === "MATCH" ? "Report matches" : "Report needs review";
    el("totals").textContent = data.order + " · Reported " + units(result.reportedUnits) + " USDC · Found " + units(result.observedUnits) + " USDC in scope.";
    el("balance").textContent = BigInt(orderDifference) > 0n ? "Review the excess of " + units(orderDifference) + " USDC."
      : orderDifference === "0" ? "Classic receipts match the order amount." : "Classic receipts fall short by " + units(-BigInt(orderDifference)) + " USDC.";
    el("findings").replaceChildren(...changes.map(change => {
      const row = document.createElement("li");
      row.textContent = (change.line ? "Line " + change.line + " · " : "") + names[change.action] + " · " +
        change.receipt.txHash.slice(0,10) + "… #" + change.receipt.opIndex + " · " +
        [change.before, change.after].filter(Boolean).map(units).join(" to ") + " USDC";
      return row;
    }));
    el("scope").textContent = account + " · Ledgers " + data.from + " to " + data.to + " · Horizon Testnet · Classic only. Other payment methods are outside this result.";
    el("ops").replaceChildren(...observed.map(op => {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = "https://stellar.expert/explorer/testnet/tx/" + op.txHash;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = units(op.units) + " USDC · " + op.txHash.slice(0,10) + "… #" + op.opIndex;
      li.append(a);
      return li;
    }));
    el("verified").textContent = "";
    el("copy").hidden = !copy || !changes.length;
    el("export").hidden = true;
    el("copy").onclick = () => {
      if (revision !== version || !copy || reconcileWindow(copy,observed,true).outcome !== "MATCH") return;
      el("verified").textContent = "Copy matches the same Horizon receipts. The order has not changed.";
      el("copy").hidden = true;
      el("export").hidden = false;
      el("export").onclick = () => save(data,copy,"corrected");
    };
    info.textContent = "Checked against Horizon. Edit any field to start over.";
    box.hidden = false;
    el("outcome").focus();
  } catch (e) {
    if (revision === version) info.textContent = "Check unavailable. " + (e.constructor === Error ? e.message : "Could not read Horizon. Retry or use the recorded demo.");
  } finally { if (revision === version) el("submit").disabled = false; }
};
