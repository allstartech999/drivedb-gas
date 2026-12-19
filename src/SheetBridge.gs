/**
 * DriveDB - SheetBridge
 * Import/Export between Google Sheets and DriveDB tables.
 *
 * Option 1 (Zero-Impact Read-Only View):
 *   - Use `syncViewToSheet()` or `exportToSheet(..., { onlyIfChanged: true })`
 *     from a Time-driven trigger or manual menu button.
 *   - Checks cached `_meta.json` version before reading shards or touching SpreadsheetApp.
 */
var DriveDBInternal_ = DriveDBInternal_ || {};

DriveDBInternal_.SheetBridge = (function () {
  var EXPORT_STATE_PREFIX = DriveDBInternal_.SHEET_EXPORT_PROP_PREFIX || 'ddb:sheet_export:';

  function getProps_() {
    if (typeof PropertiesService === 'undefined') return null;
    if (
      typeof SpreadsheetApp !== 'undefined' &&
      SpreadsheetApp.getActiveSpreadsheet &&
      PropertiesService.getDocumentProperties
    ) {
      try {
        if (SpreadsheetApp.getActiveSpreadsheet()) {
          var docProps = PropertiesService.getDocumentProperties();
          if (docProps) return docProps;
        }
      } catch (e) {
        // fall through to ScriptProperties
      }
    }
    if (PropertiesService.getScriptProperties) {
      return PropertiesService.getScriptProperties();
    }
    return null;
  }

  function exportStateKey_(tableName, spreadsheetId, sheetName) {
    return EXPORT_STATE_PREFIX + tableName + ':' + spreadsheetId + ':' + sheetName;
  }

  function readExportState_(key) {
    var props = getProps_();
    if (!props) return null;
    try {
      var raw = props.getProperty(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function writeExportState_(key, state) {
    var props = getProps_();
    if (!props) return;
    try {
      props.setProperty(key, JSON.stringify(state));
    } catch (e) {
      // ignore property errors
    }
  }

  function normalizeColumns_(columnsOpt, rows) {
    if (Array.isArray(columnsOpt) && columnsOpt.length > 0) {
      return columnsOpt.map(function (col) {
        if (typeof col === 'string') {
          return { key: col, label: col };
        }
        return {
          key: String(col.key),
          label: col.label !== undefined ? String(col.label) : String(col.key)
        };
      });
    }
    var headerSet = {};
    var cols = [];
    for (var i = 0; i < rows.length; i++) {
      var keys = Object.keys(rows[i]);
      for (var k = 0; k < keys.length; k++) {
        if (!headerSet[keys[k]]) {
          headerSet[keys[k]] = true;
          cols.push({ key: keys[k], label: keys[k] });
        }
      }
    }
    return cols;
  }

  function getTableVersion_(table) {
    if (table && typeof table.getVersion === 'function') {
      return table.getVersion();
    }
    return null;
  }

  function resolveSpreadsheet_(spreadsheetId) {
    if (spreadsheetId) {
      return SpreadsheetApp.openById(spreadsheetId);
    }
    if (typeof SpreadsheetApp !== 'undefined' && typeof SpreadsheetApp.getActiveSpreadsheet === 'function') {
      var active = SpreadsheetApp.getActiveSpreadsheet();
      if (active) return active;
    }
    throw DriveDBInternal_.makeError(
      DriveDBInternal_.ERROR_CODES.INVALID_ARGUMENT,
      'spreadsheetId is required when not running inside a Sheet-bound script'
    );
  }

  function importFromSheet(table, spreadsheetId, sheetName, options) {
    var ss = resolveSpreadsheet_(spreadsheetId);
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
    var opts = options || {};
    var ss = resolveSpreadsheet_(spreadsheetId);
    var resolvedSpreadsheetId = spreadsheetId || (typeof ss.getId === 'function' ? ss.getId() : 'active');
    var targetName = sheetName || table.name;
    var stateKey = exportStateKey_(table.name, resolvedSpreadsheetId, targetName);
    var prevState = readExportState_(stateKey);
    var currentVersion = getTableVersion_(table);
    var onlyIfChanged = opts.onlyIfChanged === true;

    if (onlyIfChanged && currentVersion !== null) {
      var lastVersion =
        opts.lastVersion !== undefined
          ? opts.lastVersion
          : prevState
            ? prevState.version
            : undefined;
      if (lastVersion !== undefined && lastVersion === currentVersion) {
        return {
          exported: 0,
          columns: prevState ? prevState.cols || 0 : 0,
          version: currentVersion,
          skipped: true,
          reason: 'unchanged'
        };
      }
    }

    var sheet = ss.getSheetByName(targetName);
    if (!sheet) {
      sheet = ss.insertSheet(targetName);
    }

    var queryOpts = {};
    if (opts.orderBy !== undefined) queryOpts.orderBy = opts.orderBy;
    if (opts.order !== undefined) queryOpts.order = opts.order;
    if (opts.offset !== undefined) queryOpts.offset = opts.offset;
    if (opts.limit !== undefined) queryOpts.limit = opts.limit;
    if (opts.select !== undefined) queryOpts.select = opts.select;

    var rows = table.where(filter || {}, queryOpts);
    var startRow = opts.startRow >= 1 ? opts.startRow : 1;
    var startCol = opts.startCol >= 1 ? opts.startCol : 1;
    var preserveOutside = opts.preserveOutside === true;

    var columns = normalizeColumns_(opts.columns, rows);
    var headerLabels = columns.map(function (c) {
      return c.label;
    });

    if (rows.length === 0 && columns.length === 0) {
      if (!preserveOutside) {
        sheet.clearContents();
      } else if (prevState && prevState.rows > 0 && prevState.cols > 0) {
        sheet.getRange(startRow, startCol, prevState.rows, prevState.cols).clearContent();
      }
      if (currentVersion !== null) {
        writeExportState_(stateKey, { version: currentVersion, rows: 0, cols: 0 });
      }
      return { exported: 0, columns: 0, version: currentVersion, skipped: false };
    }

    var matrix = [headerLabels];
    for (var r = 0; r < rows.length; r++) {
      var line = [];
      for (var c = 0; c < columns.length; c++) {
        var v = rows[r][columns[c].key];
        if (v === undefined || v === null) line.push('');
        else if (typeof v === 'object') line.push(JSON.stringify(v));
        else line.push(v);
      }
      matrix.push(line);
    }

    if (preserveOutside) {
      if (prevState && prevState.rows > 0 && prevState.cols > 0) {
        var clearRows = Math.max(prevState.rows, matrix.length);
        var clearCols = Math.max(prevState.cols, columns.length);
        sheet.getRange(startRow, startCol, clearRows, clearCols).clearContent();
      }
    } else {
      sheet.clearContents();
    }

    sheet.getRange(startRow, startCol, matrix.length, columns.length).setValues(matrix);

    if (opts.freezeHeader === true && typeof sheet.setFrozenRows === 'function') {
      sheet.setFrozenRows(startRow);
    }

    if (currentVersion !== null) {
      writeExportState_(stateKey, {
        version: currentVersion,
        rows: matrix.length,
        cols: columns.length
      });
    }

    return {
      exported: rows.length,
      columns: columns.length,
      version: currentVersion,
      skipped: false
    };
  }

  function syncViewToSheet(table, spreadsheetId, sheetName, filter, options) {
    var base = options ? DriveDBInternal_.clone(options) : {};
    if (base.onlyIfChanged === undefined) base.onlyIfChanged = true;
    if (base.freezeHeader === undefined) base.freezeHeader = true;
    if (base.preserveOutside === undefined) base.preserveOutside = true;
    return exportToSheet(table, spreadsheetId, sheetName, filter, base);
  }

  return {
    importFromSheet: importFromSheet,
    exportToSheet: exportToSheet,
    syncViewToSheet: syncViewToSheet
  };
})();
