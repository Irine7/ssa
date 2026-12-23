const get = id => document.getElementById(id);
const explorer = "https://stellar.expert/explorer/testnet";
const form = get("answers");
const buttons = [get("start-explorer"), get("start-ssa")];
const methods = ["Stellar Expert", "SSA"];
const attempts = [];
let active;
const reverse = new URLSearchParams(location.search).get("order") === "b";
const sequence = reverse ? [1,0] : [0,1];
function nextCase() {
  const next = sequence[attempts.length];
  buttons.forEach((button,index) => {
    button.hidden = index !== next;
    button.disabled = index !== next;
  });
  get("attempt-status").textContent = next === undefined ? "Both attempts saved. Download your results below." :
    "Attempt " + (attempts.length + 1) + " of 2. Open " + methods[next] + " and return here to record your answer.";
}

function saveAttempt(state) {
  if (!active) return;
  const answers = Object.fromEntries(new FormData(form));
  const result = { method: active.method, caseId: active.caseId, state, elapsedMs: Math.round(performance.now() - active.started),
    understandingMs: active.understandingMs ?? null, ...answers };
  attempts.push(result);
  const row = document.createElement("li");
  row.textContent = `${result.method} · ${(result.elapsedMs / 1000).toFixed(1)} seconds${state === "incomplete" ? " · unfinished review" : ""}`;
  get("attempts").append(row);
  get("results").hidden = false;
  get("attempt-links").hidden = true;
  form.hidden = true;
  active = undefined;
  nextCase();
  get("task-sources").hidden = true;
  get("context").textContent = attempts.length === 2 ? "Test complete." : "Your next report will appear when you start.";
}

try {
  const response = await fetch("./evidence-summary.json");
  if (!response.ok) throw new Error("Unavailable");
  const { late, report, paired } = await response.json();
  get("context").textContent = "The report appears when you start. You may finish without an answer.";
  nextCase();
  buttons.forEach((button,index) => {
    button.onclick = () => {
      if (active || index !== sequence[attempts.length]) return;
      const second = attempts.length === 1;
      const {terms, fromLedger, toLedger} = (second ? paired : late).scope;
      const lines = second ? [paired.observed[0], paired.observed[0]] : report;
      get("role").disabled = true;
      buttons.forEach(item => {item.hidden = true;});
      active = {method:methods[index], caseId:terms.orderId, started:performance.now()};
      get("context").textContent = terms.orderId + (second ?
        " · Order 20 USDC. Store report lists 10 USDC at #0 and 10 USDC at #0." :
        " · Order 100 USDC. Store report lists 60 USDC and 40 USDC.") +
        " Check payments in ledgers " + fromLedger.sequence + " to " + toLedger.sequence + ".";
      get("classic-receipt").href = explorer + "/tx/" + lines[0].txHash;
      get("sac-receipt").href = explorer + "/tx/" + lines[1].txHash;
      get("references").replaceChildren();
      for (const [label,value] of [["Merchant account", terms.account], ["Classic memo", terms.memo], ["Soroban destination", terms.sacDestination]]) {
        const term = document.createElement("dt");
        const definition = document.createElement("dd");
        term.textContent = label;
        definition.textContent = value;
        get("references").append(term, definition);
      }
      get("task-sources").hidden = false;
      get("method").textContent = "Your result with " + active.method;
      form.reset();
      get("mark-understood").disabled = false;
      get("mark-understood").textContent = "I can explain my result";
      form.hidden = false;
      const toolUrl = index === 0 ? explorer + "/account/" + terms.account : "./index.html?case=" + (second ? "duplicate" : "missing");
      get("attempt-status").textContent = "Timer running. Complete the form or choose Finish without an answer.";
      get("attempt-links").hidden = false;
      get("reopen-tool").href = toolUrl;
      window.open(toolUrl, "_blank", "noopener,noreferrer");
    };
  });
  get("mark-understood").addEventListener("click", () => {
    if (!active || !form.elements.interpretation.reportValidity()) return;
    active.understandingMs = Math.round(performance.now() - active.started);
    get("mark-understood").disabled = true;
    get("mark-understood").textContent = "Understanding time recorded";
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    saveAttempt("completed");
  });
  get("record-incomplete").addEventListener("click", () => saveAttempt("incomplete"));
  get("download-pilot").addEventListener("click", () => {
    const result = { format: "ssa-operator-walkthrough/v2", order:reverse ? "b" : "a", role:get("role").value, attempts };
    const url = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "ssa-walkthrough.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
} catch {
  get("context").textContent = "The case could not be loaded. Reload to try again.";
}
