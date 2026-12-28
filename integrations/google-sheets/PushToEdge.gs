// Required Script Properties:
//   INGEST_HMAC_SECRET = the same secret configured on the Worker
//   WORKER_INGEST_URL = the production HTTPS /ingest/sheets endpoint
//
// Sheet layout: headers on row 6; records begin row 7; columns B:J.
// B act_id, C franchise, D sequence_order, E title, F synopsis,
// G owning_entity, H source_format, I r2_source_key, J target_channel.

function pushSelectedActsToEdge() {
  const properties = PropertiesService.getScriptProperties();
  const secret = properties.getProperty("INGEST_HMAC_SECRET");
  const workerUrl = properties.getProperty("WORKER_INGEST_URL");
  if (!secret) throw new Error("Set INGEST_HMAC_SECRET in Script Properties.");
  if (!workerUrl || !/^https:\/\//i.test(workerUrl)) throw new Error("Set WORKER_INGEST_URL to the production HTTPS endpoint.");

  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("Story & Act Order");
  if (!sheet) throw new Error("Missing sheet: Story & Act Order.");

  const firstDataRow = 7;
  const firstColumn = 2;
  const columnCount = 9; // B:J
  const lastRow = sheet.getLastRow();
  if (lastRow < firstDataRow) {
    Logger.log("No act rows to send.");
    return;
  }

  const values = sheet.getRange(firstDataRow, firstColumn, lastRow - firstDataRow + 1, columnCount).getValues();
  const rows = [];
  values.forEach((r, index) => {
    if (!r[0]) return;
    const row = {
      act_id: String(r[0]).trim(),
      franchise: String(r[1] || "").trim(),
      sequence_order: Number(r[2]),
      title: String(r[3] || "").trim(),
      synopsis: String(r[4] || "").trim(),
      owning_entity: String(r[5] || "").trim(),
      source_format: r[6] ? String(r[6]).trim() : undefined,
      r2_source_key: r[7] ? String(r[7]).trim() : undefined,
      target_channel: r[8] ? String(r[8]).trim() : "KBBR_101_2"
    };
    if (!row.act_id || !row.franchise || !Number.isInteger(row.sequence_order) ||
        !row.title || !row.synopsis || !row.owning_entity) {
      throw new Error("Invalid required fields on sheet row " + (firstDataRow + index) + ".");
    }
    if (Boolean(row.source_format) !== Boolean(row.r2_source_key)) {
      throw new Error("source_format and r2_source_key must both be set or both be blank on row " + (firstDataRow + index) + ".");
    }
    rows.push(row);
  });

  if (!rows.length) {
    Logger.log("No non-empty act_id values found.");
    return;
  }

  const batchSize = 100;
  const results = [];
  for (let offset = 0; offset < rows.length; offset += batchSize) {
    const batch = rows.slice(offset, offset + batchSize);
    const payload = JSON.stringify({ rows: batch });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const nonce = Utilities.getUuid().replace(/-/g, "");
    const signed = timestamp + "." + nonce + "." + payload;
    const signature = Utilities.computeHmacSha256Signature(signed, secret)
      .map((b) => ("0" + (b & 0xff).toString(16)).slice(-2)).join("");

    const response = UrlFetchApp.fetch(workerUrl, {
      method: "post",
      contentType: "application/json",
      headers: {
        "X-Punch-Timestamp": timestamp,
        "X-Punch-Nonce": nonce,
        "X-Punch-Signature": signature
      },
      payload: payload,
      muteHttpExceptions: true
    });

    const status = response.getResponseCode();
    const responseBody = response.getContentText();
    Logger.log("Batch " + (Math.floor(offset / batchSize) + 1) + " HTTP " + status + ": " + responseBody);
    if (status < 200 || status >= 300) {
      throw new Error("Ingestion batch failed with HTTP " + status + ": " + responseBody);
    }
    results.push(JSON.parse(responseBody));
  }
  return results;
}
