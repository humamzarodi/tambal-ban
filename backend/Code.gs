/**
 * ============================================================================
 *  Code.gs — Backend Sistem Informasi & Pemetaan Tambal Ban
 *  Google Apps Script (Web App) — REST API sederhana untuk Google Sheets + Drive
 * ============================================================================
 *  Endpoint:
 *    GET  ?action=list           -> semua data tambal ban (publik)
 *    GET  ?action=ping           -> cek koneksi
 *    POST {action:'login', username, password}
 *    POST {action:'verify', token}
 *    POST {action:'logout', token}
 *    POST {action:'create', token, data:{...}, foto_base64?}
 *    POST {action:'update', token, data:{id,...}, foto_base64?, hapus_foto?}
 *    POST {action:'delete', token, id}
 *
 *  CATATAN CORS:
 *  ContentService tidak mengizinkan pengaturan header kustom. Untuk Web App yang
 *  di-deploy dengan akses "Anyone", Google otomatis menyertakan
 *  "Access-Control-Allow-Origin: *" pada respons akhir. Karena itu frontend
 *  mengirim POST dengan Content-Type text/plain agar tidak memicu preflight
 *  (OPTIONS) yang tidak didukung Apps Script.
 *
 *  SETUP CEPAT (lihat README.md untuk panduan lengkap):
 *   1. Ganti CFG.SALT dengan teks acak panjang milik Anda sendiri.
 *   2. Jalankan fungsi  setup()               (sekali, untuk membuat sheet & folder).
 *   3. Ubah konstanta di buatAdminPertama(), lalu jalankan fungsinya (sekali).
 *      Setelah itu HAPUS password dari kode.
 *   4. Deploy > New deployment > Web app > Execute as: Me, Who has access: Anyone.
 * ============================================================================
 */

var CFG = {
  // Kosongkan jika script ini dibuat dari Google Sheet (Extensions > Apps Script).
  // Isi dengan ID spreadsheet jika script berdiri sendiri (standalone).
  SPREADSHEET_ID: '',

  SHEET_DATA: 'Data_Tambal_Ban',
  SHEET_ADMIN: 'Admin_Users',

  // Kosongkan agar folder dibuat otomatis, atau isi dengan ID folder Drive yang sudah ada.
  DRIVE_FOLDER_ID: '',
  DRIVE_FOLDER_NAME: 'Foto_Tambal_Ban',

  // GANTI! Teks acak rahasia untuk memperkuat hash password. Jika diganti setelah
  // admin dibuat, jalankan ulang buatAdminPertama() agar hash dibuat ulang.
  SALT: 'GANTI-DENGAN-TEKS-ACAK-PANJANG-ANDA-SENDIRI',

  TOKEN_TTL_SEC: 21600,        // 6 jam (batas maksimum CacheService)
  MAX_LOGIN_FAIL: 5,           // percobaan gagal sebelum dikunci
  LOCK_SEC: 300,               // lama kunci login (detik)
  MAX_FOTO_BYTES: 6 * 1024 * 1024,
  LIST_CACHE_SEC: 120
};

var HEADERS_DATA = [
  'id', 'nama_usaha', 'alamat', 'kecamatan_kota', 'latitude', 'longitude',
  'jenis_layanan', 'jenis_kendaraan', 'estimasi_harga', 'jam_operasional',
  'kontak_wa', 'status_buka', 'foto_url', 'terakhir_update'
];
var HEADERS_ADMIN = ['username', 'password_hash', 'nama_lengkap'];

var ENUM_LAYANAN = ['Ban Biasa', 'Tubeless', 'Biasa & Tubeless'];
var ENUM_KENDARAAN = ['Motor', 'Mobil', 'Motor & Mobil'];
var ENUM_STATUS = ['Buka', 'Tutup Sementara'];

/* ============================== ENTRY POINTS ============================== */

function doGet(e) {
  try {
    var action = (e && e.parameter && e.parameter.action) || 'list';
    if (action === 'ping') {
      return jsonOut_({ status: 'ok', message: 'pong', time: new Date().toISOString() });
    }
    if (action === 'list') {
      return jsonOut_({ status: 'ok', data: getListCached_() });
    }
    throw err_('bad_action', 'Aksi GET tidak dikenal.');
  } catch (ex) {
    return handleError_(ex);
  }
}

function doPost(e) {
  var lock = null;
  try {
    if (!e || !e.postData || !e.postData.contents) throw err_('bad_request', 'Body permintaan kosong.');
    var body;
    try {
      body = JSON.parse(e.postData.contents);
    } catch (x) {
      throw err_('bad_request', 'Format JSON tidak valid.');
    }
    var action = String(body.action || '');

    if (action === 'login') return jsonOut_(login_(body));
    if (action === 'verify') {
      var u = requireAuth_(body.token);
      return jsonOut_({ status: 'ok', username: u.u, nama_lengkap: u.n });
    }
    if (action === 'logout') {
      if (body.token) CacheService.getScriptCache().remove('tok_' + body.token);
      return jsonOut_({ status: 'ok' });
    }

    if (action === 'create' || action === 'update' || action === 'delete') {
      requireAuth_(body.token);
      lock = LockService.getScriptLock();
      lock.waitLock(20000);
      var result;
      if (action === 'create') result = createRecord_(body.data, body.foto_base64);
      else if (action === 'update') result = updateRecord_(body.data, body.foto_base64, body.hapus_foto);
      else result = deleteRecord_(body.id);
      invalidateCache_();
      return jsonOut_({ status: 'ok', data: result });
    }

    throw err_('bad_action', 'Aksi POST tidak dikenal.');
  } catch (ex) {
    return handleError_(ex);
  } finally {
    if (lock) {
      try { lock.releaseLock(); } catch (x) { /* abaikan */ }
    }
  }
}

/* ============================== OTENTIKASI ================================ */

function login_(body) {
  var username = String(body.username || '').trim().toLowerCase();
  var password = String(body.password || '');
  if (!username || !password) throw err_('validation', 'Username dan password wajib diisi.');

  var cache = CacheService.getScriptCache();
  var failKey = 'fail_' + username;
  var fails = Number(cache.get(failKey) || 0);
  if (fails >= CFG.MAX_LOGIN_FAIL) {
    throw err_('locked', 'Terlalu banyak percobaan gagal. Coba lagi dalam beberapa menit.');
  }

  var sh = getSheet_(CFG.SHEET_ADMIN, HEADERS_ADMIN);
  var last = sh.getLastRow();
  var hash = hashPassword_(password);
  var found = null;
  if (last >= 2) {
    var rows = sh.getRange(2, 1, last - 1, 3).getValues();
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i][0]).trim().toLowerCase() === username &&
          safeEqual_(String(rows[i][1]).trim().toLowerCase(), hash)) {
        found = { u: String(rows[i][0]).trim(), n: String(rows[i][2] || rows[i][0]) };
        break;
      }
    }
  }

  if (!found) {
    cache.put(failKey, String(fails + 1), CFG.LOCK_SEC);
    throw err_('invalid_credentials', 'Username atau password salah.');
  }

  cache.remove(failKey);
  var token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  cache.put('tok_' + token, JSON.stringify(found), CFG.TOKEN_TTL_SEC);
  return { status: 'ok', token: token, username: found.u, nama_lengkap: found.n };
}

function requireAuth_(token) {
  if (!token) throw err_('unauthorized', 'Sesi tidak valid. Silakan login.');
  var cache = CacheService.getScriptCache();
  var raw = cache.get('tok_' + token);
  if (!raw) throw err_('unauthorized', 'Sesi berakhir. Silakan login kembali.');
  cache.put('tok_' + token, raw, CFG.TOKEN_TTL_SEC); // perpanjang sesi
  return JSON.parse(raw);
}

function hashPassword_(password) {
  var bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    CFG.SALT + ':' + password,
    Utilities.Charset.UTF_8
  );
  return bytes.map(function (b) {
    return ('0' + (b & 0xff).toString(16)).slice(-2);
  }).join('');
}

function safeEqual_(a, b) {
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/* ================================ CRUD ==================================== */

function createRecord_(data, fotoB64) {
  var clean = validateData_(data);
  var sh = getSheet_(CFG.SHEET_DATA, HEADERS_DATA);
  var id = Utilities.getUuid();
  var fotoUrl = fotoB64 ? saveFoto_(fotoB64, id) : '';
  var rec = Object.assign({}, clean, {
    id: id,
    foto_url: fotoUrl,
    terakhir_update: new Date().toISOString()
  });
  writeRow_(sh, sh.getLastRow() + 1, rec);
  return rec;
}

function updateRecord_(data, fotoB64, hapusFoto) {
  if (!data || !data.id) throw err_('validation', 'ID data tidak ada.');
  var clean = validateData_(data);
  var sh = getSheet_(CFG.SHEET_DATA, HEADERS_DATA);
  var id = String(data.id);
  var row = findRow_(sh, id);
  if (!row) throw err_('not_found', 'Data tidak ditemukan (mungkin sudah dihapus).');

  var old = rowToObj_(sh.getRange(row, 1, 1, HEADERS_DATA.length).getValues()[0]);
  var fotoUrl = old.foto_url;
  if (fotoB64) {
    var baru = saveFoto_(fotoB64, id);
    trashFile_(old.foto_url);
    fotoUrl = baru;
  } else if (hapusFoto) {
    trashFile_(old.foto_url);
    fotoUrl = '';
  }

  var rec = Object.assign({}, clean, {
    id: id,
    foto_url: fotoUrl,
    terakhir_update: new Date().toISOString()
  });
  writeRow_(sh, row, rec);
  return rec;
}

function deleteRecord_(id) {
  id = String(id || '');
  if (!id) throw err_('validation', 'ID data tidak ada.');
  var sh = getSheet_(CFG.SHEET_DATA, HEADERS_DATA);
  var row = findRow_(sh, id);
  if (!row) throw err_('not_found', 'Data tidak ditemukan.');
  var old = rowToObj_(sh.getRange(row, 1, 1, HEADERS_DATA.length).getValues()[0]);
  trashFile_(old.foto_url);
  sh.deleteRow(row);
  return { id: id };
}

/* ============================== VALIDASI ================================== */

function validateData_(d) {
  if (!d || typeof d !== 'object') throw err_('validation', 'Data tidak valid.');

  function txt(v, max, label, required) {
    var s = String(v === null || v === undefined ? '' : v).trim();
    if (required && !s) throw err_('validation', label + ' wajib diisi.');
    if (s.length > max) throw err_('validation', label + ' terlalu panjang (maks ' + max + ' karakter).');
    return s;
  }
  function pick(v, list, label) {
    if (list.indexOf(v) === -1) throw err_('validation', label + ' tidak valid.');
    return v;
  }

  var lat = parseFloat(String(d.latitude).replace(',', '.'));
  var lng = parseFloat(String(d.longitude).replace(',', '.'));
  if (!isFinite(lat) || lat < -90 || lat > 90) throw err_('validation', 'Latitude tidak valid.');
  if (!isFinite(lng) || lng < -180 || lng > 180) throw err_('validation', 'Longitude tidak valid.');

  var wa = String(d.kontak_wa || '').replace(/\D/g, '');
  if (wa) {
    if (wa.charAt(0) === '0') wa = '62' + wa.slice(1);
    else if (wa.charAt(0) === '8') wa = '62' + wa;
    if (!/^628\d{7,12}$/.test(wa)) throw err_('validation', 'Format WhatsApp harus 628xxxxxxxxxx.');
  }

  return {
    nama_usaha: txt(d.nama_usaha, 120, 'Nama usaha', true),
    alamat: txt(d.alamat, 300, 'Alamat', true),
    kecamatan_kota: txt(d.kecamatan_kota, 100, 'Kecamatan/Kota', true),
    latitude: lat,
    longitude: lng,
    jenis_layanan: pick(d.jenis_layanan, ENUM_LAYANAN, 'Jenis layanan'),
    jenis_kendaraan: pick(d.jenis_kendaraan, ENUM_KENDARAAN, 'Jenis kendaraan'),
    estimasi_harga: txt(d.estimasi_harga, 100, 'Estimasi harga', false),
    jam_operasional: txt(d.jam_operasional, 60, 'Jam operasional', false),
    kontak_wa: wa,
    status_buka: pick(d.status_buka || 'Buka', ENUM_STATUS, 'Status')
  };
}

/* =========================== SHEET & DATA HELPERS ========================= */

function getSS_() {
  return CFG.SPREADSHEET_ID
    ? SpreadsheetApp.openById(CFG.SPREADSHEET_ID)
    : SpreadsheetApp.getActiveSpreadsheet();
}

/** Ambil sheet; buat otomatis beserta header jika belum ada. */
function getSheet_(name, headers) {
  var ss = getSS_();
  var sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length)
      .setValues([headers])
      .setFontWeight('bold')
      .setBackground('#0d6efd')
      .setFontColor('#ffffff');
    sh.setFrozenRows(1);
    if (name === CFG.SHEET_ADMIN) sh.getRange('B:B').setNumberFormat('@');
  }
  return sh;
}

/**
 * Tulis satu baris. Semua kolom (kecuali lat/lng) diformat sebagai teks ('@')
 * lebih dulu, sehingga "07.00 - 22.00", nomor WA berawalan 62, atau teks yang
 * diawali "=" tidak diubah/dihitung otomatis oleh Google Sheets.
 */
function writeRow_(sh, row, rec) {
  var n = HEADERS_DATA.length;
  var formats = HEADERS_DATA.map(function (h) {
    return (h === 'latitude' || h === 'longitude') ? '0.0000000' : '@';
  });
  var values = HEADERS_DATA.map(function (h) {
    return (rec[h] === undefined || rec[h] === null) ? '' : rec[h];
  });
  var range = sh.getRange(row, 1, 1, n);
  range.setNumberFormats([formats]);
  range.setValues([values]);
}

function rowToObj_(r) {
  var o = {};
  HEADERS_DATA.forEach(function (h, i) {
    var v = r[i];
    if (h === 'latitude' || h === 'longitude') o[h] = Number(v);
    else if (v instanceof Date) o[h] = v.toISOString();
    else o[h] = (v === null || v === undefined) ? '' : String(v);
  });
  return o;
}

function readAll_() {
  var sh = getSheet_(CFG.SHEET_DATA, HEADERS_DATA);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var vals = sh.getRange(2, 1, last - 1, HEADERS_DATA.length).getValues();
  return vals.filter(function (r) { return r[0]; }).map(rowToObj_);
}

function findRow_(sh, id) {
  var last = sh.getLastRow();
  if (last < 2) return 0;
  var ids = sh.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === id) return i + 2;
  }
  return 0;
}

function getListCached_() {
  var cache = CacheService.getScriptCache();
  var hit = cache.get('list_v1');
  if (hit) {
    try { return JSON.parse(hit); } catch (x) { /* lanjut baca ulang */ }
  }
  var data = readAll_();
  try {
    var s = JSON.stringify(data);
    if (s.length < 80000) cache.put('list_v1', s, CFG.LIST_CACHE_SEC);
  } catch (x) { /* data terlalu besar untuk cache: abaikan */ }
  return data;
}

function invalidateCache_() {
  CacheService.getScriptCache().remove('list_v1');
}

/* ============================== GOOGLE DRIVE ============================== */

function getFolder_() {
  if (CFG.DRIVE_FOLDER_ID) return DriveApp.getFolderById(CFG.DRIVE_FOLDER_ID);
  var props = PropertiesService.getScriptProperties();
  var saved = props.getProperty('FOLDER_ID');
  if (saved) {
    try { return DriveApp.getFolderById(saved); } catch (x) { /* folder dihapus -> buat ulang */ }
  }
  var it = DriveApp.getFoldersByName(CFG.DRIVE_FOLDER_NAME);
  var folder = it.hasNext() ? it.next() : DriveApp.createFolder(CFG.DRIVE_FOLDER_NAME);
  props.setProperty('FOLDER_ID', folder.getId());
  return folder;
}

/** Simpan data URL base64 ke Drive, kembalikan URL tampilan langsung. */
function saveFoto_(dataUrl, id) {
  dataUrl = String(dataUrl || '');
  var comma = dataUrl.indexOf(',');
  if (comma < 0) throw err_('validation', 'Format foto tidak valid.');
  var m = /^data:image\/(jpeg|png|webp|gif);base64$/.exec(dataUrl.substring(0, comma));
  if (!m) throw err_('validation', 'Foto harus berformat JPG, PNG, WEBP, atau GIF.');
  var ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  var bytes = Utilities.base64Decode(dataUrl.substring(comma + 1));
  if (bytes.length > CFG.MAX_FOTO_BYTES) throw err_('validation', 'Ukuran foto terlalu besar (maks 6 MB).');

  var blob = Utilities.newBlob(bytes, 'image/' + m[1], id + '_' + Date.now() + '.' + ext);
  var file = getFolder_().createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return 'https://drive.google.com/thumbnail?id=' + file.getId() + '&sz=w1200';
}

function extractFileId_(url) {
  var m = /[?&]id=([\w-]+)/.exec(url || '') || /\/d\/([\w-]+)/.exec(url || '');
  return m ? m[1] : '';
}

function trashFile_(url) {
  var fid = extractFileId_(url);
  if (!fid) return;
  try { DriveApp.getFileById(fid).setTrashed(true); } catch (x) { /* file sudah tidak ada */ }
}

/* =============================== UTILITAS ================================= */

function err_(code, message) {
  return { code: code, message: message };
}

function handleError_(ex) {
  if (ex && ex.code && ex.message) {
    return jsonOut_({ status: 'error', code: ex.code, message: ex.message });
  }
  Logger.log(ex && ex.stack ? ex.stack : ex);
  return jsonOut_({ status: 'error', code: 'server', message: 'Terjadi kesalahan pada server.' });
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/* ===================== FUNGSI SETUP (JALANKAN MANUAL) ===================== */

/** Jalankan SEKALI dari editor: membuat kedua sheet + folder foto di Drive. */
function setup() {
  getSheet_(CFG.SHEET_DATA, HEADERS_DATA);
  getSheet_(CFG.SHEET_ADMIN, HEADERS_ADMIN);
  var folder = getFolder_();
  Logger.log('Sheet siap. Folder foto: ' + folder.getName() + ' (' + folder.getId() + ')');
}

/**
 * Jalankan SEKALI untuk membuat/memperbarui akun admin.
 * 1) Ubah 3 konstanta di bawah, 2) Run, 3) HAPUS password dari kode, 4) Save.
 */
function buatAdminPertama() {
  var USERNAME = 'admin';
  var PASSWORD = 'GANTI_PASSWORD_KUAT_ANDA';
  var NAMA = 'Administrator';

  if (PASSWORD === 'GANTI_PASSWORD_KUAT_ANDA' || PASSWORD.length < 8) {
    throw new Error('Ubah PASSWORD (minimal 8 karakter) sebelum menjalankan fungsi ini.');
  }
  var sh = getSheet_(CFG.SHEET_ADMIN, HEADERS_ADMIN);
  var hash = hashPassword_(PASSWORD);
  var last = sh.getLastRow();
  var rowFound = 0;
  if (last >= 2) {
    var names = sh.getRange(2, 1, last - 1, 1).getValues();
    for (var i = 0; i < names.length; i++) {
      if (String(names[i][0]).trim().toLowerCase() === USERNAME.toLowerCase()) { rowFound = i + 2; break; }
    }
  }
  var row = rowFound || last + 1;
  sh.getRange(row, 1, 1, 3).setNumberFormat('@');
  sh.getRange(row, 1, 1, 3).setValues([[USERNAME, hash, NAMA]]);
  Logger.log((rowFound ? 'Admin diperbarui: ' : 'Admin dibuat: ') + USERNAME + '. Sekarang HAPUS password dari kode.');
}
