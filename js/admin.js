/* ==========================================================================
   admin.js — Login, dashboard, tabel, form tambah/edit (mini-map picker,
   upload foto base64 ke GAS), hapus dengan konfirmasi.
   ========================================================================== */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const esc = Util.escapeHtml;

  const S = {
    session: null,       // { token, username, nama }
    data: [],
    deleteId: null,
    fotoDataUrl: '',     // hasil resize foto baru (data URL)
    editingFoto: '',     // URL foto lama saat edit
    saving: false,
    pickerMap: null,
    pickerMarker: null,
    pickerReady: false
  };

  /* ------------------------------------------------------------------ */
  /* Sesi                                                                */
  /* ------------------------------------------------------------------ */
  function loadSession() {
    try {
      const s = JSON.parse(sessionStorage.getItem(CONFIG.SESSION_KEY) || 'null');
      return s && s.token ? s : null;
    } catch (e) { return null; }
  }
  function saveSession(s) {
    S.session = s;
    sessionStorage.setItem(CONFIG.SESSION_KEY, JSON.stringify(s));
  }
  function clearSession() {
    S.session = null;
    sessionStorage.removeItem(CONFIG.SESSION_KEY);
  }

  function showLogin(msg, type = 'warning') {
    $('appView').classList.add('d-none');
    $('loginView').classList.remove('d-none');
    $('loginAlert').innerHTML = msg
      ? `<div class="alert alert-${type} py-2 small" role="alert">${esc(msg)}</div>` : '';
  }
  function showApp() {
    $('loginView').classList.add('d-none');
    $('appView').classList.remove('d-none');
    $('adminName').textContent = S.session.nama || S.session.username;
    loadData();
  }
  function forceLogout(msg) {
    clearSession();
    ['formModal', 'deleteModal'].forEach((id) => {
      const inst = bootstrap.Modal.getInstance($(id));
      if (inst) inst.hide();
    });
    showLogin(msg || 'Sesi berakhir. Silakan login kembali.');
  }

  /* Pembungkus API admin: tangani sesi kedaluwarsa */
  async function authed(payload) {
    try {
      return await Util.apiPost(Object.assign({ token: S.session.token }, payload));
    } catch (err) {
      if (err.code === 'unauthorized') {
        forceLogout(err.message);
      }
      throw err;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Toast                                                               */
  /* ------------------------------------------------------------------ */
  function toast(msg, type = 'success') {
    const el = document.createElement('div');
    el.className = `toast align-items-center text-bg-${type} border-0`;
    el.setAttribute('role', 'alert');
    el.innerHTML = `<div class="d-flex"><div class="toast-body">${esc(msg)}</div><button type="button" class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast" aria-label="Tutup"></button></div>`;
    $('toastBox').appendChild(el);
    const t = new bootstrap.Toast(el, { delay: type === 'danger' ? 7000 : 3500 });
    el.addEventListener('hidden.bs.toast', () => el.remove());
    t.show();
  }

  /* ------------------------------------------------------------------ */
  /* Login                                                               */
  /* ------------------------------------------------------------------ */
  $('togglePass').addEventListener('click', () => {
    const inp = $('loginPass');
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    $('togglePass').innerHTML = `<i class="fa-regular ${show ? 'fa-eye-slash' : 'fa-eye'}"></i>`;
  });

  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = $('loginUser').value.trim();
    const password = $('loginPass').value;
    if (!username || !password) {
      showLogin('Username dan password wajib diisi.');
      return;
    }
    if (!Util.isConfigured()) {
      showLogin('API_URL di js/config.js belum diisi dengan URL Web App Google Apps Script.', 'danger');
      return;
    }
    const btn = $('loginBtn');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Memeriksa…';
    try {
      const res = await Util.apiPost({ action: 'login', username, password });
      saveSession({ token: res.token, username: res.username, nama: res.nama_lengkap });
      $('loginForm').reset();
      showApp();
    } catch (err) {
      showLogin(err.message, 'danger');
      $('loginPass').value = '';
    } finally {
      btn.disabled = false;
      btn.innerHTML = '<i class="fa-solid fa-right-to-bracket me-1"></i>Masuk';
    }
  });

  $('btnLogout').addEventListener('click', () => {
    const token = S.session && S.session.token;
    clearSession();
    if (token && Util.isConfigured()) Util.apiPost({ action: 'logout', token }).catch(() => {});
    showLogin('Anda telah keluar.', 'info');
  });

  /* ------------------------------------------------------------------ */
  /* Data, statistik, tabel                                              */
  /* ------------------------------------------------------------------ */
  async function loadData() {
    $('tableBody').innerHTML = '<tr><td colspan="8" class="text-center py-4 text-muted"><span class="spinner-border spinner-border-sm me-2"></span>Memuat…</td></tr>';
    try {
      const res = await Util.apiGet('list');
      S.data = (res.data || []).map(Util.normalizeRecord).filter(Boolean)
        .sort((a, b) => String(b.terakhir_update).localeCompare(String(a.terakhir_update)));
      renderStats();
      renderTable();
    } catch (err) {
      $('tableBody').innerHTML = `<tr><td colspan="8" class="text-center py-4 text-danger">${esc(err.message)}</td></tr>`;
    }
  }

  function renderStats() {
    $('statTotal').textContent = S.data.length;
    $('statTubeless').textContent = S.data.filter((i) => i.jenis_layanan !== 'Ban Biasa').length;
    $('statBuka').textContent = S.data.filter((i) => i.status_buka === 'Buka').length;
    $('statTutup').textContent = S.data.filter((i) => i.status_buka !== 'Buka').length;
  }

  function renderTable() {
    const q = $('tableSearch').value.trim().toLowerCase();
    const rows = S.data.filter((i) =>
      !q || `${i.nama_usaha} ${i.alamat} ${i.kecamatan_kota}`.toLowerCase().includes(q));

    $('tableInfo').textContent = `Menampilkan ${rows.length} dari ${S.data.length} data`;
    if (!rows.length) {
      $('tableBody').innerHTML = '<tr><td colspan="8" class="text-center py-4 text-muted">Tidak ada data.</td></tr>';
      return;
    }
    $('tableBody').innerHTML = rows.map((i) => {
      const c = CONFIG.ICONS[i.jenis_layanan];
      const foto = Util.safeUrl(i.foto_url) || CONFIG.NO_PHOTO;
      return `
        <tr>
          <td><img class="table-thumb foto-img" loading="lazy" src="${esc(foto)}" alt=""></td>
          <td style="min-width:220px"><div class="fw-semibold">${esc(i.nama_usaha)}</div><div class="small text-muted">${esc(i.alamat)}</div></td>
          <td>${esc(i.kecamatan_kota)}</td>
          <td><span class="tb-badge" style="background:${c.color}">${esc(i.jenis_layanan)}</span></td>
          <td>${esc(i.jenis_kendaraan)}</td>
          <td>${i.status_buka === 'Buka' ? '<span class="tb-badge status-buka">Buka</span>' : '<span class="tb-badge status-tutup">Tutup Sementara</span>'}</td>
          <td class="small text-nowrap">${esc(Util.formatTanggal(i.terakhir_update))}</td>
          <td class="text-end text-nowrap">
            <button type="button" class="btn btn-sm btn-outline-primary" data-act="edit" data-id="${esc(i.id)}" aria-label="Edit ${esc(i.nama_usaha)}"><i class="fa-solid fa-pen"></i></button>
            <button type="button" class="btn btn-sm btn-outline-danger" data-act="delete" data-id="${esc(i.id)}" aria-label="Hapus ${esc(i.nama_usaha)}"><i class="fa-solid fa-trash"></i></button>
          </td>
        </tr>`;
    }).join('');
  }

  document.addEventListener('error', (e) => {
    const t = e.target;
    if (t && t.tagName === 'IMG' && t.classList.contains('foto-img') && !t.dataset.fallback) {
      t.dataset.fallback = '1';
      t.src = CONFIG.NO_PHOTO;
    }
  }, true);

  let searchTimer;
  $('tableSearch').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(renderTable, 250);
  });
  $('btnReload').addEventListener('click', loadData);

  $('tableBody').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const item = S.data.find((i) => i.id === b.dataset.id);
    if (!item) return;
    if (b.dataset.act === 'edit') openForm(item);
    else openDelete(item);
  });

  /* ------------------------------------------------------------------ */
  /* Mini-map picker                                                     */
  /* ------------------------------------------------------------------ */
  function initPicker() {
    if (S.pickerReady) return;
    const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; OpenStreetMap'
    });
    const hybrid = L.tileLayer('https://{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', {
      maxZoom: 20, subdomains: ['mt0', 'mt1', 'mt2', 'mt3'], attribution: '&copy; Google'
    });
    const compact = window.matchMedia('(max-width: 991.98px)').matches;
S.pickerMap = L.map('pickerMap', { layers: [osm], dragging: !compact })
  .setView(CONFIG.MAP_CENTER, CONFIG.MAP_ZOOM);
    L.control.layers({ 'OpenStreetMap': osm, 'Google Hybrid': hybrid }, null, { position: 'topright' }).addTo(S.pickerMap);
    S.pickerMap.on('click', (ev) => setPoint(ev.latlng.lat, ev.latlng.lng, false));
    S.pickerReady = true;
  }

  function setPoint(lat, lng, zoomTo) {
    lat = Number(lat); lng = Number(lng);
    $('f_lat').value = lat.toFixed(7);
    $('f_lng').value = lng.toFixed(7);
    $('f_lat').classList.remove('is-invalid');
    $('f_lng').classList.remove('is-invalid');
    if (!S.pickerMarker) {
      S.pickerMarker = L.marker([lat, lng], { draggable: true }).addTo(S.pickerMap);
      S.pickerMarker.on('dragend', () => {
        const p = S.pickerMarker.getLatLng();
        setPoint(p.lat, p.lng, false);
      });
    } else {
      S.pickerMarker.setLatLng([lat, lng]);
    }
    if (zoomTo) S.pickerMap.setView([lat, lng], 18);
  }

  function clearPoint() {
    if (S.pickerMarker) { S.pickerMap.removeLayer(S.pickerMarker); S.pickerMarker = null; }
    $('f_lat').value = '';
    $('f_lng').value = '';
  }

  /* Ketik manual lat/lng -> pin ikut pindah */
  function syncFromInputs() {
    const lat = Util.toNumber($('f_lat').value);
    const lng = Util.toNumber($('f_lng').value);
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      if (!S.pickerMarker) {
        S.pickerMarker = L.marker([lat, lng], { draggable: true }).addTo(S.pickerMap);
        S.pickerMarker.on('dragend', () => {
          const p = S.pickerMarker.getLatLng();
          setPoint(p.lat, p.lng, false);
        });
      } else {
        S.pickerMarker.setLatLng([lat, lng]);
      }
      S.pickerMap.setView([lat, lng], Math.max(S.pickerMap.getZoom(), 16));
    }
  }
  $('f_lat').addEventListener('change', syncFromInputs);
  $('f_lng').addEventListener('change', syncFromInputs);

  $('btnGps').addEventListener('click', () => {
    $('btnMapDrag').addEventListener('click', () => {
  if (!S.pickerReady) return;
  const d = S.pickerMap.dragging;
  const on = !d.enabled();
  if (on) d.enable(); else d.disable();
  const b = $('btnMapDrag');
  b.classList.toggle('btn-primary', on);
  b.classList.toggle('btn-outline-secondary', !on);
  b.querySelector('span').textContent = 'Geser peta: ' + (on ? 'HIDUP' : 'MATI');
});
    if (!navigator.geolocation) { toast('Browser tidak mendukung geolokasi.', 'warning'); return; }
    const btn = $('btnGps');
    btn.disabled = true;
    navigator.geolocation.getCurrentPosition((pos) => {
      btn.disabled = false;
      setPoint(pos.coords.latitude, pos.coords.longitude, true);
    }, (err) => {
      btn.disabled = false;
      toast(err.code === 1 ? 'Izin lokasi ditolak browser.' : 'Gagal mengambil lokasi GPS.', 'danger');
    }, { enableHighAccuracy: true, timeout: 15000 });
  });

  /* Leaflet butuh invalidateSize setelah modal tampil */
  $('formModal').addEventListener('shown.bs.modal', () => {
    initPicker();
    S.pickerMap.invalidateSize();
    const lat = Util.toNumber($('f_lat').value);
    const lng = Util.toNumber($('f_lng').value);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      setPoint(lat, lng, false);
      S.pickerMap.setView([lat, lng], 17);
    } else {
      S.pickerMap.setView(CONFIG.MAP_CENTER, CONFIG.MAP_ZOOM);
    }
  });

  /* ------------------------------------------------------------------ */
  /* Foto: validasi + resize di browser                                  */
  /* ------------------------------------------------------------------ */
  function resizeImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, CONFIG.PHOTO_MAX_PX / Math.max(img.width, img.height));
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';             // PNG transparan -> latar putih
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL('image/jpeg', CONFIG.PHOTO_QUALITY));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('File gambar tidak dapat dibaca. Gunakan JPG/PNG/WEBP.')); };
      img.src = url;
    });
  }

  $('f_foto').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    S.fotoDataUrl = '';
    if (!file) { updatePreview(); return; }
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
      toast('Format foto harus JPG, PNG, atau WEBP.', 'danger');
      e.target.value = ''; updatePreview(); return;
    }
    if (file.size > CONFIG.PHOTO_MAX_MB * 1024 * 1024) {
      toast(`Ukuran foto maksimal ${CONFIG.PHOTO_MAX_MB} MB.`, 'danger');
      e.target.value = ''; updatePreview(); return;
    }
    try {
      S.fotoDataUrl = await resizeImage(file);
      $('f_hapus_foto').checked = false;
    } catch (err) {
      toast(err.message, 'danger');
      e.target.value = '';
    }
    updatePreview();
  });

  function updatePreview() {
    const img = $('fotoPreview');
    const src = S.fotoDataUrl || (!$('f_hapus_foto').checked && Util.safeUrl(S.editingFoto)) || '';
    if (src) { img.src = src; img.classList.remove('d-none'); delete img.dataset.fallback; }
    else { img.removeAttribute('src'); img.classList.add('d-none'); }
    $('hapusFotoWrap').classList.toggle('d-none', !S.editingFoto);
  }
  $('f_hapus_foto').addEventListener('change', updatePreview);

  /* ------------------------------------------------------------------ */
  /* Form tambah / edit                                                  */
  /* ------------------------------------------------------------------ */
  function resetForm() {
    $('dataForm').reset();
    $('dataForm').classList.remove('was-validated');
    ['f_wa', 'f_lat', 'f_lng'].forEach((id) => $(id).classList.remove('is-invalid'));
    $('f_id').value = '';
    $('f_status').value = 'Buka';
    S.fotoDataUrl = '';
    S.editingFoto = '';
    if (S.pickerReady) clearPoint();
    updatePreview();
  }

  function openForm(item) {
    resetForm();
    if (item) {
      $('formTitle').textContent = 'Edit Tambal Ban';
      $('f_id').value = item.id;
      $('f_nama').value = item.nama_usaha;
      $('f_alamat').value = item.alamat;
      $('f_kecamatan').value = item.kecamatan_kota;
      $('f_layanan').value = item.jenis_layanan;
      $('f_kendaraan').value = item.jenis_kendaraan;
      $('f_harga').value = item.estimasi_harga;
      $('f_jam').value = item.jam_operasional;
      $('f_wa').value = item.kontak_wa;
      $('f_status').value = item.status_buka;
      $('f_lat').value = item.latitude;
      $('f_lng').value = item.longitude;
      S.editingFoto = item.foto_url;
      updatePreview();
    } else {
      $('formTitle').textContent = 'Tambah Tambal Ban';
    }
    bootstrap.Modal.getOrCreateInstance($('formModal')).show();
  }
  $('btnAdd').addEventListener('click', () => openForm(null));

  $('f_wa').addEventListener('blur', () => {
    $('f_wa').value = Util.normalizeWa($('f_wa').value);
  });

  function validateForm() {
    const form = $('dataForm');
    let ok = form.checkValidity();

    const wa = Util.normalizeWa($('f_wa').value);
    $('f_wa').value = wa;
    const waBad = wa !== '' && !Util.isValidWa(wa);
    $('f_wa').classList.toggle('is-invalid', waBad);
    if (waBad) ok = false;

    const lat = Util.toNumber($('f_lat').value);
    const lng = Util.toNumber($('f_lng').value);
    const latBad = !Number.isFinite(lat) || Math.abs(lat) > 90;
    const lngBad = !Number.isFinite(lng) || Math.abs(lng) > 180;
    $('f_lat').classList.toggle('is-invalid', latBad);
    $('f_lng').classList.toggle('is-invalid', lngBad);
    if (latBad || lngBad) ok = false;

    form.classList.add('was-validated');
    return ok;
  }

  $('dataForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (S.saving) return;
    if (!validateForm()) {
  toast('Periksa kembali isian yang ditandai merah.', 'warning');
  const bad = $('dataForm').querySelector(':invalid, .is-invalid');
  if (bad) {
    bad.scrollIntoView({ behavior: 'smooth', block: 'center' });
    bad.focus({ preventScroll: true });
  }
  return;
}
    const id = $('f_id').value;
    const data = {
      id,
      nama_usaha: $('f_nama').value.trim(),
      alamat: $('f_alamat').value.trim(),
      kecamatan_kota: $('f_kecamatan').value.trim(),
      latitude: Util.toNumber($('f_lat').value),
      longitude: Util.toNumber($('f_lng').value),
      jenis_layanan: $('f_layanan').value,
      jenis_kendaraan: $('f_kendaraan').value,
      estimasi_harga: $('f_harga').value.trim(),
      jam_operasional: $('f_jam').value.trim(),
      kontak_wa: $('f_wa').value,
      status_buka: $('f_status').value
    };
    const payload = { action: id ? 'update' : 'create', data };
    if (S.fotoDataUrl) payload.foto_base64 = S.fotoDataUrl;
    if (id && $('f_hapus_foto').checked && !S.fotoDataUrl) payload.hapus_foto = true;

    S.saving = true;
    const btn = $('btnSave');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Menyimpan…';
    try {
      await authed(payload);
      toast(id ? 'Data berhasil diperbarui.' : 'Data berhasil ditambahkan.');
      bootstrap.Modal.getInstance($('formModal')).hide();
      loadData();
    } catch (err) {
      toast(err.message, 'danger');
    } finally {
      S.saving = false;
      btn.disabled = false;
      btn.innerHTML = '<i class="fa-solid fa-floppy-disk me-1"></i>Simpan';
    }
  });

  /* ------------------------------------------------------------------ */
  /* Hapus                                                               */
  /* ------------------------------------------------------------------ */
  function openDelete(item) {
    S.deleteId = item.id;
    $('deleteName').textContent = item.nama_usaha;
    bootstrap.Modal.getOrCreateInstance($('deleteModal')).show();
  }

  $('btnConfirmDelete').addEventListener('click', async () => {
    if (!S.deleteId) return;
    const btn = $('btnConfirmDelete');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Menghapus…';
    try {
      await authed({ action: 'delete', id: S.deleteId });
      toast('Data berhasil dihapus.');
      bootstrap.Modal.getInstance($('deleteModal')).hide();
      S.deleteId = null;
      loadData();
    } catch (err) {
      toast(err.message, 'danger');
    } finally {
      btn.disabled = false;
      btn.innerHTML = '<i class="fa-solid fa-trash me-1"></i>Ya, hapus';
    }
  });

  /* ------------------------------------------------------------------ */
  /* Init                                                                */
  /* ------------------------------------------------------------------ */
  async function init() {
    if (!Util.isConfigured()) {
      showLogin('API_URL di js/config.js belum diisi dengan URL Web App Google Apps Script.', 'danger');
      return;
    }
    const s = loadSession();
    if (!s) { showLogin(); return; }
    S.session = s;
    try {
      const res = await Util.apiPost({ action: 'verify', token: s.token });
      S.session.nama = res.nama_lengkap || s.nama;
      showApp();
    } catch (err) {
      clearSession();
      showLogin(err.code === 'unauthorized' ? 'Sesi berakhir. Silakan login kembali.' : err.message);
    }
  }
  init();
})();
