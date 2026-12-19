/**
 * DriveDB - SheetBridge
 * Import/Export between Google Sheets and DriveDB tables.
 */
var DriveDBInternal_ = DriveDBInternal_ || {};

DriveDBInternal_.SheetBridge = (function () {
  function importFromSheet(table, spreadsheetId, sheetName, options) {
    var ss = SpreadsheetApp.openById(spreadsheetId);
    var sheet = sheetName ? ss.getSheetByName(sheetName) : ss.getSheets()[0];
    if (!sheet) {
      throw DriveDBInternal_.makeError(
        DriveDBInternal_.ERROR_CODES.NOT_FOUND,
        'Sheet "' + sheetName + '" not found'
      );
    }
    var values = sheet.getDataRange().getValues();
    if (values.length < 2) return { imported: 0 };

    var headers = values[0].map(function (h) {
      return String(h).trim();
    });
    var batchSize = (options && options.batchSize) || 500;
    var total = 0;
    var batch = [];

    for (var r = 1; r < values.length; r++) {
      var row = values[r];
      var obj = {};
      var hasData = false;
      for (var c = 0; c < headers.length; c++) {
        var key = headers[c];
        if (!key) continue;
        var val = row[c];
        if (val !== '' && val !== null && val !== undefined) hasData = true;
        obj[key] = val instanceof Date ? val.toISOString() : val;
      }
      if (!hasData) continue;
      batch.push(obj);
      if (batch.length >= batchSize) {
        table.insertMany(batch);
        total += batch.length;
        batch = [];
      }
    }
    if (batch.length > 0) {
      table.insertMany(batch);
      total += batch.length;
    }
    return { imported: total };
  }

  function exportToSheet(table, spreadsheetId, sheetName, filter, options) {
    var ss = SpreadsheetApp.openById(spreadsheetId);
    var targetName = sheetName || table.name;
    var sheet = ss.getSheetByName(targetName);
    if (!sheet) {
      sheet = ss.insertSheet(targetName);
    } else {
      sheet.clearContents();
    }

    var rows = table.where(filter || {}, options || {});
    if (rows.length === 0) return { exported: 0 };

    var headerSet = {};
    var headers = [];
    for (var i = 0; i < rows.length; i++) {
      var keys = Object.keys(rows[i]);
      for (var k = 0; k < keys.length; k++) {
        if (!headerSet[keys[k]]) {
          headerSet[keys[k]] = true;
          headers.push(keys[k]);
        }
      }
    }

    var matrix = [headers];
    for (var r = 0; r < rows.length; r++) {
      var line = [];
      for (var c = 0; c < headers.length; c++) {
        var v = rows[r][headers[c]];
        if (v === undefined || v === null) line.push('');
        else if (typeof v === 'object') line.push(JSON.stringify(v));
        else line.push(v);
      }
      matrix.push(line);
    }

    sheet.getRange(1, 1, matrix.length, headers.length).setValues(matrix);
    return { exported: rows.length, columns: headers.length };
  }

  return {
    importFromSheet: importFromSheet,
    exportToSheet: exportToSheet
  };
})();
