/**
 * DriveDB - 2-Layer Cache (L1 Execution RAM + L2 Chunked CacheService)
 * Safely splits large JSON strings into <= 80 KB chunks (below GAS 100 KB limit)
 * and namespaces keys by dbId + version to prevent collisions.
 */
var DriveDBInternal_ = DriveDBInternal_ || {};

DriveDBInternal_.createCache = function (dbId, enabled) {
  var ram = {};
  var isEnabled = enabled !== false;
  var scriptCache = null;

  function getScriptCache_() {
    if (!isEnabled) return null;
    if (scriptCache) return scriptCache;
    if (typeof CacheService !== 'undefined' && CacheService.getScriptCache) {
      scriptCache = CacheService.getScriptCache();
    }
    return scriptCache;
  }

  function makeKey_(key) {
    return 'ddb:' + dbId + ':' + key;
  }

  /**
   * Split a string into chunks that each fit within CACHE_CHUNK_BYTES (UTF-8 safe).
   * @param {string} str
   * @returns {string[]}
   */
  function splitIntoChunks_(str) {
    var maxBytes = DriveDBInternal_.CACHE_CHUNK_BYTES;
    if (DriveDBInternal_.byteLength(str) <= maxBytes) {
      return [str];
    }
    var chunks = [];
    // Conservative char step (~3 bytes/char for Thai/Unicode safety, then trim if needed)
    var pos = 0;
    var step = Math.floor(maxBytes / 3);
    while (pos < str.length) {
      var end = Math.min(pos + step, str.length);
      var slice = str.slice(pos, end);
      while (DriveDBInternal_.byteLength(slice) > maxBytes && end > pos + 1) {
        end = pos + Math.floor((end - pos) * 0.8);
        slice = str.slice(pos, end);
      }
      chunks.push(slice);
      pos = end;
    }
    return chunks;
  }

  function get(key) {
    if (!isEnabled) return null;
    var fullKey = makeKey_(key);
    if (Object.prototype.hasOwnProperty.call(ram, fullKey)) {
      return DriveDBInternal_.clone(ram[fullKey]);
    }
    var cache = getScriptCache_();
    if (!cache) return null;
    try {
      var metaRaw = cache.get(fullKey + ':m');
      if (!metaRaw) return null;
      var count = parseInt(metaRaw, 10);
      if (!count || count < 1) return null;
      var keys = [];
      for (var i = 0; i < count; i++) {
        keys.push(fullKey + ':' + i);
      }
      var parts = cache.getAll(keys);
      var joined = '';
      for (var j = 0; j < count; j++) {
        var part = parts[keys[j]];
        if (part === undefined || part === null) {
          return null; // evicted chunk -> treat as cache miss
        }
        joined += part;
      }
      var parsed = JSON.parse(joined);
      ram[fullKey] = parsed;
      return DriveDBInternal_.clone(parsed);
    } catch (e) {
      return null;
    }
  }

  function set(key, value, ttlSec) {
    if (!isEnabled) return;
    var fullKey = makeKey_(key);
    ram[fullKey] = DriveDBInternal_.clone(value);
    var cache = getScriptCache_();
    if (!cache) return;
    try {
      var text = JSON.stringify(value);
      var chunks = splitIntoChunks_(text);
      // Skip CacheService if insanely large (> 25 chunks ~2 MB) to avoid quota waste
      if (chunks.length > 25) return;
      var map = {};
      map[fullKey + ':m'] = String(chunks.length);
      for (var i = 0; i < chunks.length; i++) {
        map[fullKey + ':' + i] = chunks[i];
      }
      cache.putAll(map, ttlSec || DriveDBInternal_.CACHE_TTL_SEC);
    } catch (e) {
      // Cache failure must never break DB operations
    }
  }

  function remove(key) {
    var fullKey = makeKey_(key);
    delete ram[fullKey];
    var cache = getScriptCache_();
    if (!cache) return;
    try {
      var metaRaw = cache.get(fullKey + ':m');
      var keys = [fullKey + ':m'];
      if (metaRaw) {
        var count = parseInt(metaRaw, 10);
        for (var i = 0; i < count; i++) {
          keys.push(fullKey + ':' + i);
        }
      }
      cache.removeAll(keys);
    } catch (e) {
      // ignore
    }
  }

  function clearRam() {
    ram = {};
  }

  return {
    get: get,
    set: set,
    remove: remove,
    clearRam: clearRam
  };
};
