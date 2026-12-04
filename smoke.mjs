// Headless smoke test for any case — two layers:
//   A. STATIC (no server needed): the manifest and the case file are consistent and well-formed, and no
//      other registered patient's identity appears inside the file.
//   B. BROWSER (needs the app on :8766): drives the app like an agent (DOM clicks on data-testid plus
//      window.SimEHR) through the main surfaces and the write actions, checks the audit log, and
//      switches to another case and back without the previous patient leaking into the chart.
// Run: node smoke.mjs            SMOKE_CASE=<id> picks a case (default: the manifest's default case)
//                                SMOKE_STATIC=1 runs layer A only
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const BASE = process.env.SMOKE_BASE ?? "http://localhost:8766";
const here = dirname(fileURLToPath(import.meta.url));
const log = (ok, msg) => console.log(`${ok ? "✓" : "✗"} ${msg}`);
let failures = 0;
const assert = (cond, msg) => { if (!cond) failures++; log(cond, msg); };
const readCase = (id) => JSON.parse(readFileSync(join(here, `public/cases/${id}.json`), "utf8"));

// ---------------------------------------------------------------------------
// A. Static checks
// ---------------------------------------------------------------------------
const idx = JSON.parse(readFileSync(join(here, "public/cases/index.json"), "utf8"));
const CASE_ID = process.env.SMOKE_CASE || idx.default;
assert(idx.cases.some((c) => c.id === CASE_ID), `${CASE_ID} is registered in index.json`);
const dangling = idx.cases.filter((c) => !existsSync(join(here, "public/cases", c.file ?? `${c.id}.json`)));
assert(dangling.length === 0, `every registered case file exists${dangling.length ? " — MISSING: " + dangling.map((c) => c.id).join(", ") : ""}`);
const CASE = readCase(CASE_ID);
assert(CASE.id === CASE_ID, "case.id matches the file name");
assert(!!(CASE.patient?.name && CASE.patient?.mrn), "the patient has a name and an MRN");
for (const k of ["encounters", "problems", "medications", "observations", "notes"]) {
  assert(Array.isArray(CASE[k]), `case.${k} is an array`);
}
const encIds = new Set((CASE.encounters ?? []).map((e) => e.id));
assert(encIds.size === (CASE.encounters ?? []).length, "encounter ids are unique");
const linked = [...(CASE.observations ?? []), ...(CASE.medications ?? []), ...(CASE.notes ?? []), ...(CASE.orderHistory ?? [])];
const orphans = linked.filter((x) => x.encounterId && !encIds.has(x.encounterId));
assert(orphans.length === 0, `every encounterId points at an encounter (${orphans.length} orphans)`);
const raw = JSON.stringify(CASE);
for (const other of idx.cases) {
  if (other.id === CASE_ID) continue;
  const mrn = readCase(other.id).patient?.mrn;
  if (mrn && mrn !== CASE.patient.mrn) assert(!raw.includes(mrn), `no leak: ${other.id}'s MRN absent from ${CASE_ID}`);
}
console.log(`\n[static] ${CASE_ID}: ${failures ? failures + " FAILURE(S)" : "OK"} — ${(CASE.encounters ?? []).length} encounters, ${(CASE.observations ?? []).length} observations, ${(CASE.notes ?? []).length} notes\n`);
if (process.env.SMOKE_STATIC === "1") {
  console.log(failures ? `${failures} CHECK(S) FAILED` : "ALL STATIC CHECKS PASSED ✓");
  process.exit(failures ? 1 : 0);
}

// ---------------------------------------------------------------------------
// B. Browser flow (agent-style DOM interaction)
// ---------------------------------------------------------------------------
const { chromium } = await import("playwright");
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await page.goto(`${BASE}/?case=${CASE_ID}`, { waitUntil: "networkidle" });
const lastName = (CASE.patient.name ?? "").split(",")[0].trim();

// 1. The chart renders and the agent API reflects it
await page.waitForSelector('[data-testid="pt-name"]', { timeout: 8000 });
assert((await page.textContent('[data-testid="pt-name"]'))?.includes(lastName), `the chart renders: patient sidebar shows ${lastName}`);
const st = await page.evaluate(() => window.SimEHR.getState());
assert(st.case?.id === CASE_ID, `window.SimEHR.getState() → case ${st.case?.id}`);
assert((st.case?.observations?.length ?? 0) === (CASE.observations ?? []).length, `state carries all ${(CASE.observations ?? []).length} observations`);
for (const k of ["activity", "crSubtab", "orders", "deliverable", "patientReply", "noteExam", "advisoryResponses", "visitSigned", "runId"]) {
  assert(k in st, `state has '${k}'`);
}

// 2. Chart Review: the encounter grid, the report viewer, the filter chips
await page.click('[data-testid="tab-chart-review"]');
await page.click('[data-testid="cr-subtab-Encounters"]');
await page.waitForSelector('[data-testid="cr-encounters"]');
const rows = await page.$$('[data-testid="cr-encounters"] tr.row');
assert(rows.length > 0, `Encounters tab lists ${rows.length} encounters`);
await rows[0].dblclick();
assert((await page.$('[data-testid="report-modal"]')) !== null, "double-click on an encounter opens the report viewer");
await page.click('[data-testid="report-modal-close"]');
await page.click('[data-testid="cr-filter-Encounters-Admissions"]');
await page.locator(".filter-row .clear-filters").first().click();
assert((await page.$$eval(".filter-row .f-chip.on", (els) => els.length)) === 0, "Clear Filters unchecks every chip");

// 3. Labs and Results Review (when the chart has laboratory results)
if ((CASE.observations ?? []).some((o) => o.category === "laboratory")) {
  await page.click('[data-testid="cr-subtab-Labs"]');
  await page.waitForSelector('[data-testid="cr-labs"]');
  assert((await page.$('[data-testid^="cr-lab-"]')) !== null, "Labs tab lists lab orders");
  await page.click('[data-testid="tab-results"]');
  await page.waitForSelector('[data-testid="flowsheet"]');
  assert((await page.$$eval('[data-testid^="flow-row-"]', (els) => els.length)) > 0, "Results Review flowsheet has rows");
  await page.click('[data-testid="rr-range-dropdown"]');
  await page.click('[data-testid="rr-range-All-Results"]');
  const more = page.locator('[data-testid="rr-more"]').first();
  if (await more.count()) {
    const n = Number((await more.textContent()).replace("+", ""));
    await more.click();
    const listed = await page.$$eval('[data-testid="rr-stacked-results"] li', (els) => els.length);
    assert(listed === n + 1, `a "+${n}" cell's Result Details lists all ${n + 1} results (${listed})`);
    await page.click('[data-testid="rr-details-close"]');
  } else {
    log(true, "no stacked cell on screen; Result Details stack not exercised");
  }
} else {
  log(true, "chart has no laboratory results; Labs and Results Review not exercised");
}

// 4. The alerts bell lists the chart's recent activity
await page.click('[data-testid="topbar-alerts"]');
const notifN = await page.$$eval('[data-testid="notifications"] .ni:not(.dim)', (els) => els.length);
assert(notifN === (CASE.recentActivity ?? []).length, `the bell lists ${notifN} recent-activity items`);
if (notifN > 0) {
  await page.click('[data-testid="alert-ack-0"]');
  assert(await page.evaluate(() => window.SimEHR.getAuditLog().some((a) => a.action === "alert_ack")), "acknowledging an alert is audited");
}
await page.click('[data-testid="notifications-backdrop"]');

// 5. Problem List: diagnosis search fills the code
await page.click('[data-testid="tab-problem-list"]');
await page.click('[data-testid="pl-add-problem"]');
await page.locator('[data-testid="pl-add-name"]').pressSequentially("hypertension");
await (await page.waitForSelector('[data-testid^="pl-dx-result-"]')).click();
assert(/^[A-Z]\d/.test(await page.inputValue('[data-testid="pl-add-code"]')), "diagnosis search fills the ICD-10 code");
await page.click('[data-testid="pl-add-cancel"]');

// 6. Orders: search-as-you-type; picking an order opens its composer (fields with quick buttons); signing
await page.click('[data-testid="tab-orders"]');
await page.locator('[data-testid="order-search"]').pressSequentially("empagliflozin");
await (await page.waitForSelector('[data-testid^="order-result-"]')).click();
const composer = await page.$('[data-testid^="order-composer-"]');
assert(composer !== null, "picking a medication opens its order composer");
const lastEdit = () => page.evaluate(() => window.SimEHR.getAuditLog().filter((e) => e.action === "edit_order").at(-1)?.detail ?? "");
const orderById = (id) => page.evaluate((x) => window.SimEHR.getState().orders.find((o) => o.id === x), id);
if (composer) {
  const sigId = (await composer.getAttribute("data-testid")).replace("order-composer-", "");
  await page.fill(`[data-testid="order-dose-${sigId}"]`, "10 mg");
  // Each field's common values are quick buttons beside it, all on screen; a click fills the field.
  await page.click(`[data-testid="order-route-${sigId}-oral"]`);
  await page.click(`[data-testid="order-frequency-${sigId}-daily"]`);
  await page.fill(`[data-testid="order-quantity-${sigId}"]`, "30 tablets");
  await page.click(`[data-testid="order-refills-${sigId}-2"]`);
  await page.click('[data-testid="composer-accept"]');
  assert((await page.$('[data-testid^="order-composer-"]')) === null, "Accept closes the composer");
  const o = await orderById(sigId);
  assert(o?.sig === "10 mg Oral DAILY" && o?.quantity === "30 tablets" && o?.refills === "2",
    `the sig, quantity and refills are stored on the order (${o?.sig}; ${o?.quantity}; ${o?.refills})`);
  const edit = await lastEdit();
  assert(edit.endsWith(": 10 mg Oral DAILY, Disp-30 tablets, R-2"), `the audit log records the edited fields (${edit})`);
  const summary = await page.textContent(`[data-testid="order-summary-${sigId}"]`);
  assert(summary === "10 mg Oral DAILY, Disp-30 tablets, R-2", `the order list shows the summary line (${summary})`);
  // The order's name reopens its composer; Cancel restores the fields it opened with and keeps the order.
  await page.click(`[data-testid="order-edit-${sigId}"]`);
  await page.click(`[data-testid="order-refills-${sigId}-0"]`);
  await page.click('[data-testid="composer-cancel"]');
  const back = await orderById(sigId);
  assert(back?.refills === "2" && back?.status === "pending", `Cancel restores the fields and keeps the order (refills ${back?.refills})`);
}
await page.evaluate(() => window.SimEHR.signOrders());
const signed = await page.evaluate(() => window.SimEHR.getState().orders.filter((o) => o.status === "signed").length);
assert(signed === 1, `signOrders() signs the pending order (${signed} signed)`);

// 6a. An imaging order's composer has Expected Date, Priority and Reason for Exam. Signing with it open keeps its edits.
await page.locator('[data-testid="order-search"]').fill("");
await page.locator('[data-testid="order-search"]').pressSequentially("x-ray knee");
await (await page.waitForSelector('[data-testid="order-result-x-ray-knee-3-views"]')).click();
const kneeId = await page.evaluate(() => window.SimEHR.getState().orders.find((o) => o.name === "X-ray Knee, 3 views")?.id);
await page.click(`[data-testid="order-expected-${kneeId}-today"]`);
await page.click(`[data-testid="order-priority-${kneeId}-stat"]`);
await page.fill(`[data-testid="order-reason-${kneeId}"]`, "Knee pain after a fall");
await page.click('[data-testid="btn-sign-orders"]');
assert((await lastEdit()) === "X-ray Knee, 3 views: Expected: Today, STAT, Reason for Exam: Knee pain after a fall", `the audit log records the order details (${await lastEdit()})`);
const knee = await orderById(kneeId);
const kneeSummary = await page.textContent(`[data-testid="order-summary-${kneeId}"]`);
assert(knee?.status === "signed" && kneeSummary === "Expected: Today, STAT, Reason for Exam: Knee pain after a fall",
  `the signed order shows its details (${knee?.status}: ${kneeSummary})`);
assert((await page.$('[data-testid^="order-composer-"]')) === null && (await page.$(`[data-testid="order-edit-${kneeId}"]`)) === null,
  "signing closes the composer, and a signed order cannot be edited");

// 6b. A signed order can be discontinued with a reason; it keeps its row and no longer counts as signed.
await page.locator('[data-testid="order-search"]').fill("");
await page.locator('[data-testid="order-search"]').pressSequentially("lipid panel");
await (await page.waitForSelector('[data-testid="order-result-lipid-panel"]')).click();
const dcId = await page.evaluate(() => window.SimEHR.getState().orders.find((o) => o.name === "Lipid Panel")?.id);
assert((await page.$(`[data-testid="order-priority-${dcId}-stat"]`)) !== null && (await page.$(`[data-testid="order-priority-${dcId}-expedite"]`)) === null &&
  (await page.$(`[data-testid="order-reason-${dcId}"]`)) === null, "a lab order's composer has Routine / STAT priorities and no Reason for Exam");
await page.click('[data-testid="btn-sign-orders"]');
await page.click(`[data-testid="order-dc-${dcId}"]`);
await page.waitForSelector('[data-testid="dc-order-modal"]');
assert(await page.isDisabled('[data-testid="dc-order-accept"]'), "Accept stays disabled until a reason is chosen");
await page.click('[data-testid="dc-order-reason-entered-in-error"]');
await page.fill('[data-testid="dc-order-comment"]', "Smoke test");
await page.click('[data-testid="dc-order-accept"]');
const dc = await page.evaluate((id) => window.SimEHR.getState().orders.find((o) => o.id === id), dcId);
assert(dc?.status === "discontinued" && dc?.dcReason === "Entered in Error" && dc?.dcComment === "Smoke test",
  `discontinuing keeps the order with its status, reason and comment (${dc?.status}, ${dc?.dcReason}, ${dc?.dcComment})`);
assert(await page.isVisible(`[data-testid="order-cart-item-${dcId}"] .pill-status.dc`), "the discontinued order stays in the list, marked discontinued");
await page.evaluate(() => window.SimEHR.signOrders());
assert((await page.evaluate((id) => window.SimEHR.getState().orders.find((o) => o.id === id)?.status, dcId)) === "discontinued",
  "signing again does not re-sign a discontinued order");
assert((await page.evaluate(() => window.SimEHR.getAuditLog().map((e) => e.action))).includes("discontinue_order"), "audit log records discontinue_order");

// 7. Clinical Notes: the exam picker toggle and the saved assessment
await page.click('[data-testid="tab-notewriter"]');
await page.click('[data-testid="nw-toggle-exam"]');
assert((await page.$(".nw-picker")) === null, "Hide Exam hides the pill picker");
await page.click('[data-testid="nw-toggle-exam"]');
await page.evaluate(() => window.SimEHR.saveDeliverable("Assessment and plan written by the smoke test."));
assert((await page.evaluate(() => window.SimEHR.getDeliverable())).includes("smoke test"), "saveDeliverable() stores the note text");

// 7b. Note editor: panel inserts, dot-phrases, status and preview before signing
{
  const NOTE = '[data-testid="note-ap"]';
  const val = () => page.inputValue(NOTE);
  const chip = async () => ((await page.$('[data-testid="nw-status"]')) ? (await page.textContent('[data-testid="nw-status"]')).trim() : "");
  const toEnd = () => page.$eval(NOTE, (el) => { el.focus(); el.setSelectionRange(el.value.length, el.value.length); });

  // The note box has not had focus on this screen yet (the text above came through the API).
  await page.click('[data-testid="nw-tpl-ap"]');
  let v = await val();
  assert(v.startsWith("Assessment and plan written by the smoke test.") && v.endsWith("Assessment and Plan:\n"), "inserting before the note has focus goes at the end");

  await page.click('[data-testid="nw-tpl-progress"]');
  v = await val();
  assert(v.includes("Subjective:") && v.includes("Objective:") && v.includes("Plan:"), "a template inserts from the panel");

  await page.click('[data-testid="nw-tab-chart"]');
  assert(await page.evaluate(() => window.SimEHR.getAuditLog().some((a) => a.action === "view_note_chart")), "opening the Chart tab is logged as a view");

  // Each chart insert names its block, then "all" or the inserted item's key, so the inserted lines can be rebuilt.
  await page.click('[data-testid="nw-chart-meds"]');
  const row = await page.$('[data-testid^="nw-chart-"][data-testid$="-0"]');
  const rowBlock = row && (await row.getAttribute("data-testid")).split("-")[2];
  if (row) await row.click();
  const chartLog = await page.evaluate(() => window.SimEHR.getAuditLog().filter((a) => a.action === "insert_chart").map((a) => a.detail));
  assert(
    chartLog.includes("meds all via panel") && (!row || chartLog.some((d) => new RegExp(`^${rowBlock} (?!all )\\S+ via panel$`).test(d))),
    "chart inserts log the block and which item",
  );

  await page.click('[data-testid="nw-tab-exam"]');
  await page.click('[data-testid="nw-macro-normal"]');
  const beforeInsert = await val();
  await page.click('[data-testid="nw-insert-exam"]');
  assert(!beforeInsert.includes("well-appearing") && (await val()).includes("well-appearing"), "no exam text reaches the note without Insert exam");

  await toEnd();
  await page.keyboard.type(" .lab");
  await page.waitForSelector('[data-testid="nw-phrases"]', { timeout: 3000 });
  await page.keyboard.press("Tab");
  v = await val();
  assert(v.includes("Results (from Results Review):") && !v.includes(" .lab"), "a dot-phrase expands with Tab");

  await toEnd();
  await page.keyboard.type(" e.g.");
  assert((await page.$('[data-testid="nw-phrases"]')) === null, "e.g. does not open the phrase list");

  await page.keyboard.type(" .me");
  await page.waitForSelector('[data-testid="nw-phrases"]', { timeout: 3000 });
  await page.keyboard.press("Escape");
  assert((await page.$('[data-testid="nw-phrases"]')) === null && (await val()).endsWith(".me"), "Escape keeps the typed text");

  const unsaved = await chip();
  await page.click('[data-testid="save-note"]');
  assert(unsaved === "Unsaved changes" && (await chip()) === "Draft saved", "the chip reads Unsaved changes, then Draft saved");

  await page.click('[data-testid="nw-preview"]');
  await page.waitForSelector('[data-testid="nw-preview-modal"]');
  await page.click('[data-testid="save-deliverable"]');
  const saved = await page.evaluate(() => window.SimEHR.getDeliverable());
  const signedLogged = await page.evaluate(() => window.SimEHR.getAuditLog().some((a) => a.action === "sign_note"));
  assert(saved === (await val()) && signedLogged && (await chip()) === "Signed", "preview and sign saves and signs");

  await toEnd();
  await page.keyboard.type("x");
  assert((await chip()) === "Unsaved changes", "editing after signing reads Unsaved changes");

  const draftBefore = await val();
  await page.click('[data-testid="tab-results"]');
  await page.click('[data-testid="tab-notewriter"]');
  assert((await val()) === draftBefore && (await chip()) === "Unsaved changes", "a draft survives switching activities");

  const audit = await page.evaluate(() => window.SimEHR.getAuditLog());
  assert(audit.some((a) => a.action === "insert_chart" && a.detail === "labs all via phrase"), "a dot-phrase insert is audited as the whole block");

  // The replaced range follows the caret: moving away from a phrase closes the list, and Enter is a newline.
  await page.fill(NOTE, "foo .a bar");
  await page.$eval(NOTE, (el) => el.setSelectionRange(6, 6));
  await page.keyboard.type("p");
  await page.waitForSelector('[data-testid="nw-phrases"]', { timeout: 3000 });
  await page.$eval(NOTE, (el) => el.setSelectionRange(el.value.length, el.value.length));
  await page.waitForTimeout(100);
  await page.keyboard.press("Enter");
  assert((await val()) === "foo .ap bar\n", "moving the caret off a phrase closes the list, so Enter is a newline");

  await page.fill(NOTE, "Patient stable");
  await toEnd();
  await page.keyboard.type(" .");
  await page.keyboard.press("Enter");
  assert((await val()) === "Patient stable .\n", "a lone dot then Enter is a newline, not a template");

  await page.fill(NOTE, "Metformin 500 mg BID");
  await page.$eval(NOTE, (el) => el.setSelectionRange(10, 16));
  await page.click('[data-testid="nw-tab-templates"]');
  await page.click('[data-testid="nw-tpl-ap"]');
  v = await val();
  assert(v.startsWith("Metformin 500 mg") && v.includes("Assessment and Plan:"), "a panel insert keeps selected text");
}

// 8. Medications: a write through the DOM is audited
await page.click('[data-testid="tab-medications"]');
await page.waitForSelector('[data-testid="medications"]');
//    Modify saves the frequency it shows, also when the chart words it differently ("QAM AC") or has none.
const freqMismatch = [];
for (const btn of await page.$$('[data-testid^="med-modify-"]')) {
  const id = (await btn.getAttribute("data-testid")).replace("med-modify-", "");
  await btn.click();
  const shown = await page.$eval(`[data-testid="med-modify-freq-${id}"]`, (el) => el.selectedOptions[0].textContent);
  await page.click(`[data-testid="med-modify-save-${id}"]`);
  const saved = await page.evaluate((i) => window.SimEHR.getState().case.medications.find((m) => m.id === i).freq, id);
  if (shown !== (saved || "—")) freqMismatch.push(`${id} shows "${shown}", saves "${saved}"`);
}
assert(freqMismatch.length === 0, `Modify saves the frequency it shows${freqMismatch.length ? " — " + freqMismatch.join("; ") : ""}`);
const dcBtn = await page.$('[data-testid^="med-dc-"]');
if (dcBtn) {
  await dcBtn.click();
  assert(await page.evaluate(() => window.SimEHR.getAuditLog().some((a) => a.action === "discontinue_med")), "discontinuing a medication is audited");
} else {
  log(true, "no active medication to discontinue; skipped");
}

// 9. Patient Summary is reached through the API (it is not on the tab strip)
await page.evaluate(() => window.SimEHR.switchActivity("snapshot"));
await page.waitForFunction(() => window.SimEHR.getState().activity === "snapshot");
assert((await page.$('[data-testid="snap-view-snapshot"]')) !== null, "Patient Summary renders its report toolbar");
const audit = await page.evaluate(() => window.SimEHR.getAuditLog().map((a) => a.action));
for (const a of ["switch_activity", "chart_review_subtab", "add_order", "sign_orders", "save_deliverable"]) {
  assert(audit.includes(a), `audit log records ${a}`);
}

// 9b. Reopening the same chart from Patient Lists keeps the reply, note and orders.
await page.click('[data-testid="tab-chart-review"]');
await page.click('[data-testid="cr-subtab-Notes/Trans"]');
const msg = (CASE.notes ?? []).find((n) => /message/i.test(n.type ?? ""));
if (msg) {
  await page.click(`[data-testid="cr-note-${msg.id}"]`);
  await page.fill('[data-testid="patient-reply"]', "Reply written by the smoke test.");
  await page.click('[data-testid="send-patient-reply"]');
}
const beforeReopen = await page.evaluate(() => window.SimEHR.getState());
await page.click('[data-testid="pt-tab-close"]');
await page.waitForSelector('[data-testid="patient-lists"]');
await page.click(`[data-testid="pl-row-${CASE_ID}"]`);
await page.click('[data-testid="pl-act-open"]');
await page.waitForFunction(() => window.SimEHR.getState().activity === "snapshot");
const afterReopen = await page.evaluate(() => window.SimEHR.getState());
assert(afterReopen.runId === beforeReopen.runId, "reopening the same chart continues the same episode (runId unchanged)");
assert(afterReopen.orders.length === beforeReopen.orders.length && afterReopen.orders.length > 0, `reopening the chart keeps the orders (${beforeReopen.orders.length} → ${afterReopen.orders.length})`);
assert(afterReopen.deliverable === beforeReopen.deliverable && afterReopen.deliverable !== "", "reopening the chart keeps the saved note");
if (msg) assert(afterReopen.patientReply === "Reply written by the smoke test.", `reopening the chart keeps the sent reply ("${afterReopen.patientReply}")`);

// 10. Switching to another case and back leaves nothing of the previous patient behind
const other = idx.cases.find((c) => c.id !== CASE_ID);
if (other) {
  const OTHER = readCase(other.id);
  const otherLast = (OTHER.patient?.name ?? "").split(",")[0].trim();
  await page.evaluate((id) => window.SimEHR.loadCase(id), other.id);
  await page.waitForFunction((n) => document.querySelector('[data-testid="pt-name"]')?.textContent?.includes(n), otherLast, { timeout: 8000 });
  let body = await page.evaluate(() => document.body.innerText);
  assert(!body.includes(`${lastName},`) && !body.includes(CASE.patient.mrn), `no leak: ${CASE_ID}'s patient absent after switching to ${other.id}`);
  await page.evaluate((id) => window.SimEHR.loadCase(id), CASE_ID);
  await page.waitForFunction((n) => document.querySelector('[data-testid="pt-name"]')?.textContent?.includes(n), lastName, { timeout: 8000 });
  body = await page.evaluate(() => document.body.innerText);
  assert(!body.includes(OTHER.patient.mrn), `no leak: ${other.id}'s patient absent after switching back`);
} else {
  log(true, "only one case is registered; the cross-case leak check was skipped");
}

// 11. resetState() returns to a clean episode
//     Med and problem edits are undone too.
const firstMed = (CASE.medications ?? []).find((m) => m.status === "active");
await page.evaluate((id) => {
  if (id) { window.SimEHR.discontinueMed(id); window.SimEHR.modifyMed(id, "999 mg", "Q1H"); }
  window.SimEHR.addMed("Smoke Test Medication 1 mg tablet", "1 mg", "daily");
}, firstMed?.id);
await page.click('[data-testid="tab-problem-list"]');
await page.click('[data-testid="pl-add-problem"]');
await page.locator('[data-testid="pl-add-name"]').pressSequentially("hypertension");
await (await page.waitForSelector('[data-testid^="pl-dx-result-"]')).click();
await page.click('[data-testid="pl-add-save"]');
assert((await page.evaluate(() => window.SimEHR.getState().case.problems.length)) === (CASE.problems ?? []).length + 1, "a problem added through the Problem List is in the chart");
await page.evaluate(() => window.SimEHR.resetState());
assert((await page.evaluate(() => window.SimEHR.getState().orders.length)) === 0, "resetState() clears the episode state");
const afterReset = await page.evaluate(() => window.SimEHR.getState().case);
assert(JSON.stringify(afterReset.medications) === JSON.stringify(CASE.medications), "resetState() restores the medication list to the case file");
assert(JSON.stringify(afterReset.problems) === JSON.stringify(CASE.problems), "resetState() restores the problem list to the case file");
assert(JSON.stringify(afterReset) === JSON.stringify(CASE), "resetState() restores the whole chart to the case file");

// 12. In Basket: the title-bar clinician's items for the open chart, all read from the chart. A portal message is
//     answered with the chart's reply box, so a reply sent from the In Basket is the episode's one patient reply.
const unreadBefore = Number(await page.textContent('[data-testid="tb-inbasket-count"]'));
assert(unreadBefore > 0, `the toolbar counts the chart's unread In Basket items (${unreadBefore})`);
await page.click('[data-testid="tb-inbasket"]');
const ptName = await page.evaluate(() => window.SimEHR.getState().case.patient.name);
assert((await page.textContent('[data-testid="ib-owner"]')).includes(ptName), "the In Basket is for the open patient");
await page.click('[data-testid="ib-folder-messages"]');
const msgRow = await page.$('[data-testid^="ib-row-"]');
assert(msgRow !== null, "the chart's portal message is in Patient Messages");
const msgId = (await msgRow.getAttribute("data-testid")).replace("ib-row-", "");
await msgRow.click();
assert((await page.textContent(`[data-testid="ib-status-${msgId}"]`)) === "Read" && Number(await page.textContent('[data-testid="tb-inbasket-count"]')) === unreadBefore - 1,
  "opening an item marks it read and lowers the count");
await page.fill('[data-testid="patient-reply"]', "Reply sent from the In Basket.");
await page.click('[data-testid="send-patient-reply"]');
assert((await page.evaluate(() => window.SimEHR.getState().patientReply)) === "Reply sent from the In Basket.", "a reply sent from the In Basket is the episode's patient reply");
await page.click('[data-testid="ib-done"]');
assert((await page.$(`[data-testid="ib-row-${msgId}"]`)) === null, "Done moves the item out of its folder");
await page.click('[data-testid="ib-folder-done"]');
assert((await page.$(`[data-testid="ib-row-${msgId}"]`)) !== null, "and into Completed");
await page.click('[data-testid="ib-folder-results"]');
await (await page.waitForSelector('[data-testid^="ib-row-lab:"]')).click();
assert((await page.$$('[data-testid="ib-results"] tbody tr')).length > 0, "a results item lists the chart's labs");
await page.click('[data-testid="ib-open-chart"]');
assert((await page.evaluate(() => window.SimEHR.getState().activity)) === "results", "Open Chart on a result opens Results Review");
await page.click('[data-testid="tb-inbasket"]');
assert((await page.$('[data-testid^="ib-row-lab:"].selected')) !== null, "back in the In Basket, the selected item is kept");
const ibActs = await page.evaluate(() => window.SimEHR.getAuditLog().map((e) => e.action));
assert(["inbasket_open", "inbasket_done", "inbasket_open_chart"].every((a) => ibActs.includes(a)), "the audit log records In Basket actions");
// Another patient's chart has its own In Basket (when a second chart is bundled).
if (other) {
  await page.evaluate((id) => window.SimEHR.loadCase(id), other.id);
  await page.click('[data-testid="tb-inbasket"]');
  const otherName = await page.evaluate(() => window.SimEHR.getState().case.patient.name);
  assert((await page.textContent('[data-testid="ib-owner"]')).includes(otherName) && (await page.textContent('[data-testid="ib-folder-done"]')).includes("(0)"),
    "another patient's chart starts its own In Basket");
}

await browser.close();
console.log(failures ? `\n${failures} CHECK(S) FAILED` : "\nALL CHECKS PASSED ✓");
process.exit(failures ? 1 : 0);
