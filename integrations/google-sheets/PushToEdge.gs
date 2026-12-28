const WORKER_INGEST_URL = "https://content-ingestion-engine.<your-subdomain>.workers.dev/ingest/sheets";
// Configure INGEST_HMAC_SECRET in Apps Script > Project Settings > Script Properties.

function pushSelectedActsToEdge() {
  const secret = PropertiesService.getScriptProperties().getProperty("INGEST_HMAC_SECRET");
  if (!secret) throw new Error("Set INGEST_HMAC_SECRET in Script Properties first.");

  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("Story & Act Order");
  if (!sheet) throw new Error("Missing sheet: Story & Act Order");

  // Sheet layout: headers on row 6; records begin row 7; columns B:H.
  const firstDataRow = 7;
  const firstColumn = 2; // B
  const columnCount = 7; // B:H
  const lastRow = sheet.getLastRow();
  if (lastRow < firstDataRow) {
    Logger.log("No act rows to send.");
    return;
  }

  const values = sheet.getRange(firstDataRow, firstColumn, lastRow - firstDataRow + 1, columnCount).getValues();
  const rows = [];

  values.forEach((r) => {
    // B act_id, C franchise, D sequence_order, E title, F synopsis,
    // G owning_entity, H source_format. Optional R2 metadata is not in B:H.
    if (!r[0]) return;
    rows.push({
      act_id: String(r[0]).trim(),
      franchise: String(r[1] || "").trim(),
      sequence_order: Number(r[2]),
      title: String(r[3] || "").trim(),
      synopsis: String(r[4] || "").trim(),
      owning_entity: String(r[5] || "12 Rounds Media LLC").trim(),
      source_format: r[6] ? String(r[6]).trim() : undefined,
      target_channel: "KBBR_101_2"
    });
  });

  if (!rows.length) {
    Logger.log("No non-empty act_id values found in B7:B.");
    return;
  }

  const payload = JSON.stringify({ rows });
  const signature = Utilities.computeHmacSha256Signature(payload, secret)
    .map((b) => ("0" + (b & 0xff).toString(16)).slice(-2)).join("");

  const response = UrlFetchApp.fetch(WORKER_INGEST_URL, {
    method: "post",
    contentType: "application/json",
    headers: { "X-Punch-Signature": signature },
    payload: payload,
    muteHttpExceptions: true
  });

  Logger.log("HTTP " + response.getResponseCode() + ": " + response.getContentText());
}
