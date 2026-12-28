const WORKER_INGEST_URL = "https://content-ingestion-engine.<your-subdomain>.workers.dev/ingest/sheets";
// Store this in Apps Script Properties (INGEST_HMAC_SECRET), never in source code.
function pushSelectedActsToEdge() {
  const secret = PropertiesService.getScriptProperties().getProperty("INGEST_HMAC_SECRET");
  if (!secret) throw new Error("Set INGEST_HMAC_SECRET in Script Properties first.");
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("Story & Act Order");
  if (!sheet) throw new Error("Missing sheet: Story & Act Order");
  const data = sheet.getDataRange().getValues();
  if (data.length < 2) return;
  const rows = [];
  for (let i = 1; i < data.length; i++) {
    const r = data[i];
    if (!r[0]) continue;
    rows.push({
      act_id: String(r[0]).trim(), franchise: String(r[1] || "").trim(),
      sequence_order: Number(r[2]), title: String(r[3] || "").trim(),
      synopsis: String(r[4] || "").trim(),
      owning_entity: String(r[5] || "12 Rounds Media LLC").trim(),
      source_format: r[6] ? String(r[6]).trim() : undefined,
      r2_source_key: r[7] ? String(r[7]).trim() : undefined,
      target_channel: r[8] ? String(r[8]).trim() : "KBBR_101_2"
    });
  }
  const payload = JSON.stringify({ rows });
  const sig = Utilities.computeHmacSha256Signature(payload, secret)
    .map(b => ("0" + (b & 0xff).toString(16)).slice(-2)).join("");
  const response = UrlFetchApp.fetch(WORKER_INGEST_URL, {
    method: "post", contentType: "application/json",
    headers: { "X-Punch-Signature": sig }, payload, muteHttpExceptions: true
  });
  Logger.log("HTTP " + response.getResponseCode() + ": " + response.getContentText());
}
