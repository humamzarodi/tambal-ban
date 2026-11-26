/* ==========================================================================
   config.js — Konfigurasi global + fungsi bantu (Util) yang dipakai
   oleh index.html (public.js) dan admin.html (admin.js).
   ========================================================================== */

const CONFIG = {
  /* WAJIB DIGANTI: URL Web App Google Apps Script (berakhiran /exec) */
  API_URL: 'https://script.google.com/macros/s/AKfycbzxsr5ZTHzGGc8hMsobAmgI5r1h68_V9Ku_Wo2knO2HMUmkcAj3DwCLnVuCp7UGh5ZJrg/exec',

  /* Peta */
  MAP_CENTER: [-7.8014, 110.3647], // [lat, lng] titik tengah default (Yogyakarta)
  MAP_ZOOM: 12,
  USER_ZOOM: 16,

  /* Foto: diperkecil di browser sebelum diunggah */
  PHOTO_MAX_PX: 1280,
  PHOTO_QUALITY: 0.82,
  PHOTO_MAX_MB: 10,

  /* Sesi admin (sessionStorage) */
  SESSION_KEY: 'tb_admin_session',

  /* Ikon marker (SVG di assets/icons) */
  ICON_SIZE: [34, 44],
  ICON_ANCHOR: [17, 44],
  ICON_POPUP_ANCHOR: [0, -40],
  ICONS: {
    'Ban Biasa':        { url: 'assets/icons/marker-biasa.svg',    color: '#f59e0b', label: 'Ban Biasa' },
    'Tubeless':         { url: 'assets/icons/marker-tubeless.svg', color: '#0d6efd', label: 'Tubeless' },
    'Biasa & Tubeless': { url: 'assets/icons/marker-keduanya.svg', color: '#198754', label: 'Biasa & Tubeless' }
  },
  USER_ICON: 'assets/icons/marker-user.svg',
  NO_PHOTO: 'assets/icons/no-photo.svg'
};

const Util = {
  /* Cegah XSS: selalu escape data dari Google Sheets sebelum masuk innerHTML */
  escapeHtml(v) {
    return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  },

  /* Hanya izinkan URL https:// (blokir javascript:, data:, dll.) */
  safeUrl(u) {
    u = String(u || '').trim();
    return /^https:\/\//i.test(u) ? u : '';
  },

  toNumber(v) {
    if (typeof v === 'number') return v;
    const n = parseFloat(String(v === null || v === undefined ? '' : v).replace(',', '.'));
    return Number.isFinite(n) ? n : NaN;
  },

  isConfigured() {
    return /^https:\/\/script\.google\.com\/.+\/exec$/.test(CONFIG.API_URL);
  },

  /* Rumus Haversine -> jarak dalam km */
  haversine(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const rad = (d) => (d * Math.PI) / 180;
    const dLat = rad(lat2 - lat1);
    const dLon = rad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 +
      Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  },

  formatJarak(km) {
    if (km === null || km === undefined || !Number.isFinite(km)) return '';
    return km < 1 ? Math.round(km * 1000) + ' m' : km.toFixed(1).replace('.', ',') + ' km';
  },

  /* 08xxx / +62xxx / 8xxx -> 628xxx. Mengembalikan '' jika kosong. */
  normalizeWa(raw) {
    let d = String(raw || '').replace(/\D/g, '');
    if (!d) return '';
    if (d.startsWith('0')) d = '62' + d.slice(1);
    else if (d.startsWith('8')) d = '62' + d;
    return d;
  },

  isValidWa(num) {
    return /^628\d{7,12}$/.test(num);
  },

  waLink(raw, text) {
    const n = Util.normalizeWa(raw);
    if (!Util.isValidWa(n)) return '';
    return 'https://wa.me/' + n + (text ? '?text=' + encodeURIComponent(text) : '');
  },

  routeLink(lat, lng) {
    return 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(lat + ',' + lng);
  },

  formatTanggal(iso) {
    if (!iso) return '-';
    const d = new Date(iso);
    if (isNaN(d)) return String(iso);
    return d.toLocaleString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  },

  /* Rapikan 1 baris data dari server; return null jika koordinat tidak valid */
  normalizeRecord(r) {
    const lat = Util.toNumber(r.latitude);
    const lng = Util.toNumber(r.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    return {
      id: String(r.id || ''),
      nama_usaha: String(r.nama_usaha || '(tanpa nama)'),
      alamat: String(r.alamat || ''),
      kecamatan_kota: String(r.kecamatan_kota || ''),
      latitude: lat,
      longitude: lng,
      jenis_layanan: CONFIG.ICONS[r.jenis_layanan] ? r.jenis_layanan : 'Ban Biasa',
      jenis_kendaraan: String(r.jenis_kendaraan || 'Motor'),
      estimasi_harga: String(r.estimasi_harga || ''),
      jam_operasional: String(r.jam_operasional || ''),
      kontak_wa: String(r.kontak_wa || ''),
      status_buka: r.status_buka === 'Tutup Sementara' ? 'Tutup Sementara' : 'Buka',
      foto_url: String(r.foto_url || ''),
      terakhir_update: String(r.terakhir_update || ''),
      _jarak: null
    };
  },

  /* ---- Komunikasi dengan Google Apps Script ----
     GET  : request sederhana, tanpa header khusus -> tidak ada preflight.
     POST : Content-Type text/plain;charset=utf-8 -> "simple request",
            sehingga tidak memicu preflight CORS (GAS tidak mendukung OPTIONS).
     redirect:'follow' wajib, karena GAS membalas dengan redirect 302
     ke script.googleusercontent.com. */
  async _request(url, options) {
    let res;
    try {
      res = await fetch(url, Object.assign({ redirect: 'follow' }, options));
    } catch (e) {
      const err = new Error('Tidak dapat terhubung ke server. Periksa koneksi internet dan API_URL di js/config.js.');
      err.code = 'network';
      throw err;
    }
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      const err = new Error('Respon server tidak valid. Pastikan Web App di-deploy dengan akses "Anyone" dan URL berakhiran /exec.');
      err.code = 'badresponse';
      throw err;
    }
    if (json.status !== 'ok') {
      const err = new Error(json.message || 'Permintaan gagal.');
      err.code = json.code || 'error';
      throw err;
    }
    return json;
  },

  apiGet(action) {
    const sep = CONFIG.API_URL.includes('?') ? '&' : '?';
    return Util._request(CONFIG.API_URL + sep + 'action=' + encodeURIComponent(action) + '&_=' + Date.now(), { method: 'GET' });
  },

  apiPost(payload) {
    return Util._request(CONFIG.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });
  }
};
