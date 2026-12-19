/**
 * DriveDB - StorageAdapter
 * Automatically uses Advanced Drive Service v3 (fast) when enabled,
 * and falls back seamlessly to DriveApp when not enabled.
 */
var DriveDBInternal_ = DriveDBInternal_ || {};

DriveDBInternal_.Storage = (function () {
  var driveV3Disabled_ = false;
  var rootFolderIdCache_ = null;

  function hasDriveV3_() {
    if (driveV3Disabled_) return false;
    return (
      typeof Drive !== 'undefined' &&
      Drive &&
      Drive.Files &&
      typeof Drive.Files.get === 'function' &&
      typeof Drive.Files.create === 'function' &&
      typeof Drive.Files.update === 'function'
    );
  }

  function isDriveV3DisabledError_(err) {
    if (!err) return false;
    var msg = err.message ? String(err.message) : String(err);
    return (
      msg.indexOf('has not been enabled') !== -1 ||
      msg.indexOf('has not been used in project') !== -1 ||
      msg.indexOf('accessNotConfigured') !== -1
    );
  }

  function createFolder(name, parentFolderId) {
    if (hasDriveV3_()) {
      try {
        var meta = {
          name: name,
          mimeType: 'application/vnd.google-apps.folder'
        };
        if (parentFolderId) {
          meta.parents = [parentFolderId];
        }
        var res = Drive.Files.create(meta, null, { fields: 'id,name' });
        return { id: res.id, name: res.name };
      } catch (err) {
        if (isDriveV3DisabledError_(err)) {
          driveV3Disabled_ = true;
        } else {
          throw err;
        }
      }
    }
    var parent = parentFolderId ? DriveApp.getFolderById(parentFolderId) : DriveApp.getRootFolder();
    var folder = parent.createFolder(name);
    return { id: folder.getId(), name: folder.getName() };
  }

  function findFolderByName(name, parentFolderId) {
    var escaped = String(name).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    if (hasDriveV3_()) {
      try {
        var q =
          "name = '" +
          escaped +
          "' and mimeType = 'application/vnd.google-apps.folder' and trashed = false";
        if (parentFolderId) {
          q += " and '" + parentFolderId + "' in parents";
        }
        var res = Drive.Files.list({
          q: q,
          pageSize: 5,
          fields: 'files(id,name)'
        });
        if (res && res.files && res.files.length > 0) {
          return { id: res.files[0].id, name: res.files[0].name };
        }
        return null;
      } catch (err) {
        if (isDriveV3DisabledError_(err)) {
          driveV3Disabled_ = true;
        } else {
          throw err;
        }
      }
    }
    var parent = parentFolderId ? DriveApp.getFolderById(parentFolderId) : DriveApp.getRootFolder();
    var it = parent.getFoldersByName(name);
    if (it.hasNext()) {
      var f = it.next();
      return { id: f.getId(), name: f.getName() };
    }
    return null;
  }

  function findFileByName(name, parentFolderId) {
    var escaped = String(name).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    if (hasDriveV3_()) {
      try {
        var q = "name = '" + escaped + "' and trashed = false";
        if (parentFolderId) {
          q += " and '" + parentFolderId + "' in parents";
        }
        var res = Drive.Files.list({
          q: q,
          pageSize: 5,
          fields: 'files(id,name)'
        });
        if (res && res.files && res.files.length > 0) {
          return { id: res.files[0].id, name: res.files[0].name };
        }
        return null;
      } catch (err) {
        if (isDriveV3DisabledError_(err)) {
          driveV3Disabled_ = true;
        } else {
          throw err;
        }
      }
    }
    var parent = parentFolderId ? DriveApp.getFolderById(parentFolderId) : DriveApp.getRootFolder();
    var it = parent.getFilesByName(name);
    if (it.hasNext()) {
      var f = it.next();
      return { id: f.getId(), name: f.getName() };
    }
    return null;
  }

  function createJsonFile(name, parentFolderId, data, serializedText) {
    var text = typeof serializedText === 'string' ? serializedText : JSON.stringify(data);
    if (hasDriveV3_()) {
      try {
        var blob = Utilities.newBlob(text, 'application/json', name);
        var meta = { name: name, mimeType: 'application/json' };
        if (parentFolderId) {
          meta.parents = [parentFolderId];
        }
        var created = Drive.Files.create(meta, blob, { fields: 'id,name' });
        return { id: created.id, name: created.name };
      } catch (err) {
        if (isDriveV3DisabledError_(err)) {
          driveV3Disabled_ = true;
        } else {
          throw err;
        }
      }
    }
    var parent = parentFolderId ? DriveApp.getFolderById(parentFolderId) : DriveApp.getRootFolder();
    var file = parent.createFile(name, text, MimeType.PLAIN_TEXT);
    return { id: file.getId(), name: file.getName() };
  }

  function readJsonFile(fileId) {
    if (hasDriveV3_()) {
      try {
        var content = Drive.Files.get(fileId, { alt: 'media' });
        if (typeof content === 'string') {
          return JSON.parse(content);
        }
        if (content && typeof content.getDataAsString === 'function') {
          return JSON.parse(content.getDataAsString());
        }
        // Some GAS Drive v3 wrappers already parse JSON responses into objects
        if (content && typeof content === 'object') {
          return DriveDBInternal_.clone(content);
        }
      } catch (err) {
        if (isDriveV3DisabledError_(err)) {
          driveV3Disabled_ = true;
        } else {
          // GAS Advanced Drive v3 throws HttpResponseException with Response Code: 200
          // when alt=media returns a top-level JSON array (e.g. shards, range indexes).
          var msg = err && err.message ? String(err.message) : '';
          if (msg.indexOf('Response Code: 200') === -1) {
            throw err;
          }
        }
      }
      try {
        return JSON.parse(DriveApp.getFileById(fileId).getBlob().getDataAsString());
      } catch (driveAppErr) {
        var daMsg = driveAppErr && driveAppErr.message ? String(driveAppErr.message) : String(driveAppErr);
        if (daMsg.indexOf('Access denied') !== -1) {
          throw DriveDBInternal_.makeError(
            DriveDBInternal_.ERROR_CODES.STORAGE_ERROR,
            'Access denied reading Drive file "' +
              fileId +
              '". Ensure this Google account has access to the DB folder (if signed in to multiple Google accounts, try an incognito window) or clear stale ScriptProperties.'
          );
        }
        throw driveAppErr;
      }
    }
    try {
      var text = DriveApp.getFileById(fileId).getBlob().getDataAsString();
      return JSON.parse(text);
    } catch (driveAppErr2) {
      var daMsg2 = driveAppErr2 && driveAppErr2.message ? String(driveAppErr2.message) : String(driveAppErr2);
      if (daMsg2.indexOf('Access denied') !== -1) {
        throw DriveDBInternal_.makeError(
          DriveDBInternal_.ERROR_CODES.STORAGE_ERROR,
          'Access denied reading Drive file "' +
            fileId +
            '". Ensure this Google account has access to the DB folder (if signed in to multiple Google accounts, try an incognito window) or clear stale ScriptProperties.'
        );
      }
      throw driveAppErr2;
    }
  }

  function writeJsonFile(fileId, data, serializedText) {
    var text = typeof serializedText === 'string' ? serializedText : JSON.stringify(data);
    if (hasDriveV3_()) {
      try {
        var blob = Utilities.newBlob(text, 'application/json');
        Drive.Files.update({}, fileId, blob, { fields: 'id' });
        return;
      } catch (err) {
        if (isDriveV3DisabledError_(err)) {
          driveV3Disabled_ = true;
        } else {
          throw err;
        }
      }
    }
    DriveApp.getFileById(fileId).setContent(text);
  }

  function canParallelHttp_() {
    return (
      hasDriveV3_() &&
      typeof UrlFetchApp !== 'undefined' &&
      UrlFetchApp &&
      typeof UrlFetchApp.fetchAll === 'function' &&
      typeof ScriptApp !== 'undefined' &&
      ScriptApp &&
      typeof ScriptApp.getOAuthToken === 'function'
    );
  }

  /**
   * Read multiple JSON files concurrently using Drive REST API v3 + UrlFetchApp.fetchAll().
   * Falls back cleanly to sequential readJsonFile() if UrlFetchApp/OAuth token is unavailable or a request fails.
   * @param {string[]} fileIds
   * @returns {Object.<string, *>} map of fileId -> parsed JSON value
   */
  function readJsonFilesBatch(fileIds) {
    var result = {};
    if (!fileIds || fileIds.length === 0) return result;
    var uniqueIds = [];
    var seen = {};
    for (var u = 0; u < fileIds.length; u++) {
      var fid = fileIds[u];
      if (!fid || seen[fid]) continue;
      seen[fid] = true;
      uniqueIds.push(fid);
    }
    if (uniqueIds.length === 0) return result;
    if (uniqueIds.length === 1) {
      result[uniqueIds[0]] = readJsonFile(uniqueIds[0]);
      return result;
    }
    if (!canParallelHttp_()) {
      for (var s = 0; s < uniqueIds.length; s++) {
        result[uniqueIds[s]] = readJsonFile(uniqueIds[s]);
      }
      return result;
    }
    var token = ScriptApp.getOAuthToken();
    var requests = [];
    for (var i = 0; i < uniqueIds.length; i++) {
      requests.push({
        url:
          'https://www.googleapis.com/drive/v3/files/' +
          encodeURIComponent(uniqueIds[i]) +
          '?alt=media',
        method: 'get',
        headers: { Authorization: 'Bearer ' + token },
        muteHttpExceptions: true
      });
    }
    var responses;
    try {
      responses = UrlFetchApp.fetchAll(requests);
    } catch (e) {
      for (var f = 0; f < uniqueIds.length; f++) {
        result[uniqueIds[f]] = readJsonFile(uniqueIds[f]);
      }
      return result;
    }
    for (var r = 0; r < responses.length; r++) {
      var id = uniqueIds[r];
      var code = responses[r].getResponseCode();
      if (code >= 200 && code < 300) {
        try {
          result[id] = JSON.parse(responses[r].getContentText());
          continue;
        } catch (parseErr) {
          // fall through to readJsonFile fallback
        }
      }
      result[id] = readJsonFile(id);
    }
    return result;
  }

  /**
   * Write multiple existing JSON files concurrently using Drive REST API v3 + UrlFetchApp.fetchAll().
   * Falls back cleanly to sequential writeJsonFile() if UrlFetchApp/OAuth token is unavailable or a request fails.
   * @param {Array<{fileId: string, data?: *, serializedText?: string}>} items
   */
  function writeJsonFilesBatch(items) {
    if (!items || items.length === 0) return;
    if (items.length === 1) {
      writeJsonFile(items[0].fileId, items[0].data, items[0].serializedText);
      return;
    }
    if (!canParallelHttp_()) {
      for (var s = 0; s < items.length; s++) {
        writeJsonFile(items[s].fileId, items[s].data, items[s].serializedText);
      }
      return;
    }
    var token = ScriptApp.getOAuthToken();
    var requests = [];
    var texts = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var text = typeof it.serializedText === 'string' ? it.serializedText : JSON.stringify(it.data);
      texts.push(text);
      requests.push({
        url:
          'https://www.googleapis.com/upload/drive/v3/files/' +
          encodeURIComponent(it.fileId) +
          '?uploadType=media&fields=id',
        method: 'patch',
        contentType: 'application/json; charset=UTF-8',
        headers: { Authorization: 'Bearer ' + token },
        payload: text,
        muteHttpExceptions: true
      });
    }
    var responses;
    try {
      responses = UrlFetchApp.fetchAll(requests);
    } catch (e) {
      for (var f = 0; f < items.length; f++) {
        writeJsonFile(items[f].fileId, items[f].data, texts[f]);
      }
      return;
    }
    for (var r = 0; r < responses.length; r++) {
      var code = responses[r].getResponseCode();
      if (code < 200 || code >= 300) {
        writeJsonFile(items[r].fileId, items[r].data, texts[r]);
      }
    }
  }

  function trashFile(fileId) {
    if (hasDriveV3_()) {
      try {
        Drive.Files.update({ trashed: true }, fileId, null, { fields: 'id,trashed' });
        return;
      } catch (err) {
        if (isDriveV3DisabledError_(err)) {
          driveV3Disabled_ = true;
        } else {
          throw err;
        }
      }
    }
    DriveApp.getFileById(fileId).setTrashed(true);
  }

  function getFileParentId(fileId) {
    if (hasDriveV3_()) {
      try {
        var res = Drive.Files.get(fileId, { fields: 'parents' });
        if (res && res.parents && res.parents.length > 0) {
          return res.parents[0];
        }
        return null;
      } catch (err) {
        if (isDriveV3DisabledError_(err)) {
          driveV3Disabled_ = true;
        } else {
          throw err;
        }
      }
    }
    var file = DriveApp.getFileById(fileId);
    var parents = file.getParents();
    if (parents.hasNext()) {
      return parents.next().getId();
    }
    return null;
  }

  function getRootFolderId() {
    if (rootFolderIdCache_) return rootFolderIdCache_;
    if (hasDriveV3_()) {
      try {
        var res = Drive.Files.get('root', { fields: 'id' });
        if (res && res.id) {
          rootFolderIdCache_ = res.id;
          return rootFolderIdCache_;
        }
      } catch (err) {
        if (isDriveV3DisabledError_(err)) {
          driveV3Disabled_ = true;
        }
      }
    }
    try {
      rootFolderIdCache_ = DriveApp.getRootFolder().getId();
      return rootFolderIdCache_;
    } catch (e) {
      return null;
    }
  }

  function getDriverName() {
    return hasDriveV3_() ? 'drive_v3' : 'drive_app';
  }

  return {
    createFolder: createFolder,
    findFolderByName: findFolderByName,
    findFileByName: findFileByName,
    createJsonFile: createJsonFile,
    readJsonFile: readJsonFile,
    readJsonFilesBatch: readJsonFilesBatch,
    writeJsonFile: writeJsonFile,
    writeJsonFilesBatch: writeJsonFilesBatch,
    trashFile: trashFile,
    getFileParentId: getFileParentId,
    getRootFolderId: getRootFolderId,
    getDriverName: getDriverName
  };
})();
