/* ==========================================================================
   public.js — Logika peta publik: marker, filter, pencarian, "Terdekat dari
   Saya" (Haversine), popup & modal detail.
   ========================================================================== */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const esc = Util.escapeHtml;

  const state = {
    all: [],
    filtered: [],
    user: null,            // { lat, lng, acc }
    markers: new Map(),    // id -> L.Marker
    userLayers: [],
    routeLine: null,
    byId: new Map()
  };

  /* ------------------------------------------------------------------ */
  /* Data contoh — hanya dipakai jika API_URL belum diisi (mode demo)    */
  /* ------------------------------------------------------------------ */
  const DEMO_DATA = [
    { id: 'demo-1', nama_usaha: 'Tambal Ban Pak Joko (Contoh)', alamat: 'Jl. Kemasan No. 12, Kotagede', kecamatan_kota: 'Kotagede, Yogyakarta', latitude: -7.8283, longitude: 110.3985, jenis_layanan: 'Biasa & Tubeless', jenis_kendaraan: 'Motor & Mobil', estimasi_harga: 'Rp 15.000 - Rp 35.000', jam_operasional: '07.00 - 21.00', kontak_wa: '6281234567890', status_buka: 'Buka', foto_url: '', terakhir_update: new Date().toISOString() },
    { id: 'demo-2', nama_usaha: 'Tubeless Jaya Motor (Contoh)', alamat: 'Jl. Menteri Supeno No. 5, Umbulharjo', kecamatan_kota: 'Umbulharjo, Yogyakarta', latitude: -7.8044, longitude: 110.3827, jenis_layanan: 'Tubeless', jenis_kendaraan: 'Motor', estimasi_harga: 'Rp 20.000 - Rp 30.000', jam_operasional: '08.00 - 20.00', kontak_wa: '6281298765432', status_buka: 'Buka', foto_url: '', terakhir_update: new Date().toISOString() },
    { id: 'demo-3', nama_usaha: 'Tambal Ban 24 Jam (Contoh)', alamat: 'Jl. Imogiri Timur Km 5', kecamatan_kota: 'Banguntapan, Bantul', latitude: -7.8402, longitude: 110.3932, jenis_layanan: 'Ban Biasa', jenis_kendaraan: 'Motor', estimasi_harga: 'Rp 10.000 - Rp 20.000', jam_operasional: '24 Jam', kontak_wa: '', status_buka: 'Buka', foto_url: '', terakhir_update: new Date().toISOString() },
    { id: 'demo-4', nama_usaha: 'Bengkel Ban Mobil Sentosa (Contoh)', alamat: 'Jl. Ring Road Selatan', kecamatan_kota: 'Bantul', latitude: -7.8195, longitude: 110.3441, jenis_layanan: 'Biasa & Tubeless', jenis_kendaraan: 'Mobil', estimasi_harga: 'Rp 30.000 - Rp 80.000', jam_operasional: '08.00 - 17.00', kontak_wa: '6281311122233', status_buka: 'Tutup Sementara', foto_url: '', terakhir_update: new Date().toISOString() }
  ];

  /* ------------------------------------------------------------------ */
  /* Peta & basemap                                                      */
  /* ------------------------------------------------------------------ */
  const map = L.map('map', { zoomControl: false, maxZoom: 20 }).setView(CONFIG.MAP_CENTER, CONFIG.MAP_ZOOM);

  const baseOsm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  });
  const baseHybrid = L.tileLayer('https://{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', {
    maxZoom: 20,
    subdomains: ['mt0', 'mt1', 'mt2', 'mt3'],
    attribution: '&copy; Google'
  });
  baseOsm.addTo(map);

  L.control.layers({ 'OpenStreetMap': baseOsm, 'Google Hybrid': baseHybrid }, null, { position: 'topright' }).addTo(map);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);

  const cluster = L.markerClusterGroup({
    showCoverageOnHover: false,
    maxClusterRadius: 50,
    disableClusteringAtZoom: 17
  });
  map.addLayer(cluster);

  /* Legenda */
  const legend = L.control({ position: 'bottomleft' });
  legend.onAdd = () => {
    const div = L.DomUtil.create('div', 'tb-legend');
    div.innerHTML = Object.keys(CONFIG.ICONS).map((k) =>
      `<div><img src="${esc(CONFIG.ICONS[k].url)}" alt="">${esc(CONFIG.ICONS[k].label)}</div>`
    ).join('') + `<div><img src="${esc(CONFIG.USER_ICON)}" alt="" style="height:15px">Lokasi Anda</div>`;
    return div;
  };
  legend.addTo(map);

  /* Ikon marker (di-cache) */
  const iconCache = {};
  function iconFor(jenis) {
    if (!iconCache[jenis]) {
      const c = CONFIG.ICONS[jenis] || CONFIG.ICONS['Ban Biasa'];
      iconCache[jenis] = L.icon({
        iconUrl: c.url,
        iconSize: CONFIG.ICON_SIZE,
        iconAnchor: CONFIG.ICON_ANCHOR,
        popupAnchor: CONFIG.ICON_POPUP_ANCHOR
      });
    }
    return iconCache[jenis];
  }

  /* ------------------------------------------------------------------ */
  /* Utilitas UI                                                         */
  /* ------------------------------------------------------------------ */
  function showAlert(msg, type = 'info', timeout = 6000) {
    const el = document.createElement('div');
    el.className = `alert alert-${type} alert-dismissible shadow-sm py-2 mb-2`;
    el.setAttribute('role', 'alert');
    el.innerHTML = `<span>${esc(msg)}</span><button type="button" class="btn-close py-2" data-bs-dismiss="alert" aria-label="Tutup"></button>`;
    $('alertArea').appendChild(el);
    if (timeout) setTimeout(() => el.remove(), timeout);
    return el;
  }

  const debounce = (fn, ms) => {
    let t;
    return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  };

  const isMobile = () => window.matchMedia('(max-width: 767.98px)').matches;
  const openSidebar = () => $('sidebar').classList.add('open');
  const closeSidebar = () => $('sidebar').classList.remove('open');

  /* Foto yang gagal dimuat -> placeholder (tanpa loop tak berujung) */
  document.addEventListener('error', (e) => {
    const t = e.target;
    if (t && t.tagName === 'IMG' && t.classList.contains('foto-img') && !t.dataset.fallback) {
      t.dataset.fallback = '1';
      t.src = CONFIG.NO_PHOTO;
    }
  }, true);

  /* ------------------------------------------------------------------ */
  /* Template HTML                                                       */
  /* ------------------------------------------------------------------ */
  function badgeLayanan(j) {
    const c = CONFIG.ICONS[j] || CONFIG.ICONS['Ban Biasa'];
    return `<span class="tb-badge" style="background:${c.color}">${esc(j)}</span>`;
  }
  function badgeStatus(s) {
    return s === 'Buka'
      ? '<span class="tb-badge status-buka">Buka</span>'
      : '<span class="tb-badge status-tutup">Tutup Sementara</span>';
  }
  function fotoSrc(item) {
    return Util.safeUrl(item.foto_url) || CONFIG.NO_PHOTO;
  }

  function infoList(item) {
    const rows = [];
    rows.push(`<li><i class="fa-solid fa-location-dot"></i><span>${esc(item.alamat)}${item.kecamatan_kota ? ', ' + esc(item.kecamatan_kota) : ''}</span></li>`);
    if (item.estimasi_harga) rows.push(`<li><i class="fa-solid fa-tag"></i><span>${esc(item.estimasi_harga)}</span></li>`);
    if (item.jam_operasional) rows.push(`<li><i class="fa-regular fa-clock"></i><span>${esc(item.jam_operasional)}</span></li>`);
    rows.push(`<li><i class="fa-solid fa-motorcycle"></i><span>${esc(item.jenis_kendaraan)}</span></li>`);
    if (item._jarak !== null && item._jarak !== undefined) {
      rows.push(`<li><i class="fa-solid fa-route"></i><span class="fw-semibold text-danger">${esc(Util.formatJarak(item._jarak))} dari Anda</span></li>`);
    }
    return `<ul class="tb-info-list">${rows.join('')}</ul>`;
  }

  function actionButtons(item, withDetail) {
    const wa = Util.waLink(item.kontak_wa, `Halo, saya ingin bertanya layanan tambal ban di ${item.nama_usaha}.`);
    const parts = [];
    if (wa) {
      parts.push(`<a class="btn btn-success btn-sm" href="${esc(wa)}" target="_blank" rel="noopener noreferrer"><i class="fa-brands fa-whatsapp me-1"></i>Hubungi via WhatsApp</a>`);
    }
    parts.push(`<a class="btn btn-primary btn-sm" href="${esc(Util.routeLink(item.latitude, item.longitude))}" target="_blank" rel="noopener noreferrer"><i class="fa-solid fa-diamond-turn-right me-1"></i>Rute Google Maps</a>`);
    if (withDetail) {
      parts.push(`<button type="button" class="btn btn-outline-secondary btn-sm" data-action="detail" data-id="${esc(item.id)}"><i class="fa-solid fa-circle-info me-1"></i>Detail</button>`);
    }
    return `<div class="tb-actions">${parts.join('')}</div>`;
  }

  function popupHtml(item) {
    return `
      <div class="tb-popup">
        <img class="tb-popup-img foto-img" src="${esc(fotoSrc(item))}" alt="Foto ${esc(item.nama_usaha)}" loading="lazy">
        <div class="tb-popup-body">
          <h3 class="tb-popup-title">${esc(item.nama_usaha)}</h3>
          <div class="d-flex flex-wrap gap-1">${badgeLayanan(item.jenis_layanan)}${badgeStatus(item.status_buka)}</div>
          ${infoList(item)}
          ${actionButtons(item, true)}
        </div>
      </div>`;
  }

  function modalHtml(item) {
    return `
      <img class="foto-img w-100" style="max-height:260px;object-fit:cover" src="${esc(fotoSrc(item))}" alt="Foto ${esc(item.nama_usaha)}">
      <div class="p-3">
        <div class="d-flex flex-wrap gap-1 mb-2">${badgeLayanan(item.jenis_layanan)}${badgeStatus(item.status_buka)}</div>
        ${infoList(item)}
        <div class="small text-muted mb-3"><i class="fa-solid fa-rotate me-1"></i>Diperbarui: ${esc(Util.formatTanggal(item.terakhir_update))}</div>
        ${actionButtons(item, false)}
      </div>`;
  }

  function listCardHtml(item) {
    const jarak = item._jarak !== null ? `<span class="jarak-chip"><i class="fa-solid fa-route me-1"></i>${esc(Util.formatJarak(item._jarak))}</span>` : '';
    return `
      <div class="loc-card ${item.status_buka === 'Buka' ? '' : 'is-closed'}" data-id="${esc(item.id)}" role="button" tabindex="0" aria-label="${esc(item.nama_usaha)}">
        <img class="loc-thumb foto-img" loading="lazy" src="${esc(fotoSrc(item))}" alt="">
        <div class="loc-info">
          <div class="loc-name text-truncate">${esc(item.nama_usaha)}</div>
          <div class="loc-meta text-truncate">${esc(item.kecamatan_kota || item.alamat)}</div>
          <div class="d-flex flex-wrap align-items-center gap-1 mt-1">
            ${badgeLayanan(item.jenis_layanan)}${badgeStatus(item.status_buka)}${jarak}
          </div>
          ${item.estimasi_harga ? `<div class="loc-meta mt-1"><i class="fa-solid fa-tag me-1"></i>${esc(item.estimasi_harga)}</div>` : ''}
        </div>
      </div>`;
  }

  /* ------------------------------------------------------------------ */
  /* Filter, urutan, render                                              */
  /* ------------------------------------------------------------------ */
  const matchLayanan = (i, f) => !f || i.jenis_layanan === f || i.jenis_layanan === 'Biasa & Tubeless';
  const matchKendaraan = (i, f) => !f || i.jenis_kendaraan === f || i.jenis_kendaraan === 'Motor & Mobil';

  function refresh(fit = false) {
    const q = $('searchInput').value.trim().toLowerCase();
    const fl = $('filterLayanan').value;
    const fk = $('filterKendaraan').value;
    const fs = $('filterStatus').value;
    const radius = Number($('radiusSelect').value) || 0;

    state.all.forEach((i) => {
      i._jarak = state.user ? Util.haversine(state.user.lat, state.user.lng, i.latitude, i.longitude) : null;
    });

    let list = state.all.filter((i) =>
      matchLayanan(i, fl) && matchKendaraan(i, fk) &&
      (!fs || i.status_buka === fs) &&
      (!q || `${i.nama_usaha} ${i.alamat} ${i.kecamatan_kota}`.toLowerCase().includes(q))
    );
    if (state.user && radius > 0) list = list.filter((i) => i._jarak <= radius);

    list.sort(state.user
      ? (a, b) => a._jarak - b._jarak
      : (a, b) => a.nama_usaha.localeCompare(b.nama_usaha, 'id'));

    state.filtered = list;
    renderMarkers();
    renderList();

    $('resultCount').textContent = `${list.length} dari ${state.all.length} lokasi`;
    $('sortInfo').textContent = state.user ? 'Urut: terdekat' : 'Urut: A–Z';
    $('radiusSelect').disabled = !state.user;

    if (fit && list.length) {
      map.fitBounds(L.latLngBounds(list.map((i) => [i.latitude, i.longitude])), { padding: [50, 50], maxZoom: 16 });
    }
  }

  function renderMarkers() {
    cluster.clearLayers();
    state.markers.clear();
    const layers = state.filtered.map((item) => {
      const m = L.marker([item.latitude, item.longitude], {
        icon: iconFor(item.jenis_layanan),
        title: item.nama_usaha,
        opacity: item.status_buka === 'Buka' ? 1 : 0.55,
        alt: item.nama_usaha
      });
      m.bindPopup(() => popupHtml(item), { className: 'tb-leaflet-popup', maxWidth: 290, minWidth: 240, autoPanPadding: [30, 60] });
      state.markers.set(item.id, m);
      return m;
    });
    cluster.addLayers(layers);
  }

  function renderList() {
    const box = $('listContainer');
    if (!state.filtered.length) {
      box.innerHTML = `
        <div class="text-center text-muted py-5 px-3">
          <i class="fa-regular fa-face-frown fa-2x mb-2"></i>
          <div class="fw-semibold">Tidak ada lokasi yang cocok</div>
          <div class="small">Ubah kata kunci, filter, atau radius pencarian.</div>
        </div>`;
      return;
    }
    box.innerHTML = state.filtered.map(listCardHtml).join('');
  }

  function focusItem(id) {
    const m = state.markers.get(id);
    if (!m) return;
    if (isMobile()) closeSidebar();
    cluster.zoomToShowLayer(m, () => {
      map.setView(m.getLatLng(), Math.max(map.getZoom(), 16));
      m.openPopup();
    });
  }

  function openDetail(id) {
    const item = state.byId.get(id);
    if (!item) return;
    $('detailTitle').textContent = item.nama_usaha;
    $('detailBody').innerHTML = modalHtml(item);
    bootstrap.Modal.getOrCreateInstance($('detailModal')).show();
  }

  /* ------------------------------------------------------------------ */
  /* Geolokasi: "Terdekat dari Saya"                                     */
  /* ------------------------------------------------------------------ */
  function clearUserLayers() {
    state.userLayers.forEach((l) => map.removeLayer(l));
    state.userLayers = [];
    clearRoute();
  }
  function clearRoute() {
    if (state.routeLine) { map.removeLayer(state.routeLine); state.routeLine = null; }
  }

  function drawUser() {
    state.userLayers.forEach((l) => map.removeLayer(l));
    state.userLayers = [];
    const { lat, lng, acc } = state.user;
    const marker = L.marker([lat, lng], {
      icon: L.icon({ iconUrl: CONFIG.USER_ICON, iconSize: [28, 28], iconAnchor: [14, 14], className: 'tb-user-icon' }),
      zIndexOffset: 1000,
      title: 'Lokasi Anda'
    }).bindTooltip('Lokasi Anda');
    const circle = L.circle([lat, lng], { radius: Math.min(acc || 0, 2000), color: '#dc3545', weight: 1, fillOpacity: 0.08 });
    marker.addTo(map);
    circle.addTo(map);
    state.userLayers.push(marker, circle);
  }

  function setNearestLoading(on) {
    ['btnNearest', 'fabNearest'].forEach((id) => { $(id).disabled = on; });
    $('btnNearest').innerHTML = on
      ? '<span class="spinner-border spinner-border-sm me-1"></span>Mencari lokasi…'
      : '<i class="fa-solid fa-location-crosshairs me-1"></i>Terdekat dari Saya';
  }

  function findNearest() {
    if (!navigator.geolocation) {
      showAlert('Browser Anda tidak mendukung geolokasi.', 'warning');
      return;
    }
    if (!state.all.length) {
      showAlert('Data tambal ban belum dimuat.', 'warning');
      return;
    }
    setNearestLoading(true);
    navigator.geolocation.getCurrentPosition((pos) => {
      setNearestLoading(false);
      state.user = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy };
      clearRoute();
      drawUser();
      refresh(false);

      const list = state.filtered;
      if (!list.length) {
        map.setView([state.user.lat, state.user.lng], CONFIG.USER_ZOOM);
        showAlert('Tidak ada tambal ban yang cocok dengan filter/radius saat ini. Coba perbesar radius.', 'warning', 8000);
        return;
      }
      const target = list.find((i) => i.status_buka === 'Buka') || list[0];
      const m = state.markers.get(target.id);

      state.routeLine = L.polyline([[state.user.lat, state.user.lng], [target.latitude, target.longitude]], {
        color: '#dc3545', weight: 3, dashArray: '6 8'
      }).addTo(map);

      if (isMobile()) closeSidebar();
      map.fitBounds(L.latLngBounds([[state.user.lat, state.user.lng], [target.latitude, target.longitude]]), {
        padding: [70, 70], maxZoom: 17, animate: false
      });
      if (m) cluster.zoomToShowLayer(m, () => m.openPopup());

      const buka = target.status_buka === 'Buka' ? '' : ' (sedang tutup — tidak ada yang buka dalam daftar ini)';
      showAlert(`Terdekat: ${target.nama_usaha} — ${Util.formatJarak(target._jarak)}${buka}`, 'success', 9000);
    }, (err) => {
      setNearestLoading(false);
      const msg = {
        1: 'Izin lokasi ditolak. Aktifkan izin lokasi untuk situs ini di pengaturan browser.',
        2: 'Lokasi tidak dapat ditentukan. Pastikan GPS/Location aktif.',
        3: 'Waktu pencarian lokasi habis. Coba lagi.'
      }[err.code] || 'Gagal mengambil lokasi.';
      showAlert(msg, 'danger', 9000);
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 });
  }

  function resetAll() {
    $('searchInput').value = '';
    $('filterLayanan').value = '';
    $('filterKendaraan').value = '';
    $('filterStatus').value = '';
    $('radiusSelect').value = '0';
    state.user = null;
    clearUserLayers();
    map.closePopup();
    refresh(true);
  }

  /* ------------------------------------------------------------------ */
  /* Memuat data                                                         */
  /* ------------------------------------------------------------------ */
  function setData(rows) {
    state.all = rows.map(Util.normalizeRecord).filter(Boolean);
    state.byId = new Map(state.all.map((i) => [i.id, i]));
  }

  async function loadData() {
    $('loading').classList.remove('d-none');
    try {
      if (!Util.isConfigured()) {
        setData(DEMO_DATA);
        showAlert('Mode demo: API_URL di js/config.js belum diisi, sehingga yang tampil adalah data contoh.', 'warning', 0);
      } else {
        const res = await Util.apiGet('list');
        setData(res.data || []);
        if (!state.all.length) showAlert('Belum ada data tambal ban. Tambahkan lewat halaman Admin.', 'info', 8000);
      }
      refresh(true);
    } catch (err) {
      $('resultCount').textContent = 'Gagal memuat data';
      const el = showAlert(err.message, 'danger', 0);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-sm btn-outline-danger ms-2';
      btn.textContent = 'Coba lagi';
      btn.addEventListener('click', () => { el.remove(); loadData(); });
      el.querySelector('span').after(btn);
    } finally {
      $('loading').classList.add('d-none');
    }
  }

  /* ------------------------------------------------------------------ */
  /* Event                                                               */
  /* ------------------------------------------------------------------ */
  const onFilterChange = () => { clearRoute(); refresh(true); };
  $('searchInput').addEventListener('input', debounce(onFilterChange, 350));
  ['filterLayanan', 'filterKendaraan', 'filterStatus'].forEach((id) => $(id).addEventListener('change', onFilterChange));
  $('radiusSelect').addEventListener('change', onFilterChange);

  $('btnNearest').addEventListener('click', findNearest);
  $('fabNearest').addEventListener('click', findNearest);
  $('btnReset').addEventListener('click', resetAll);
  $('btnToggleSidebar').addEventListener('click', openSidebar);
  $('btnCloseSidebar').addEventListener('click', closeSidebar);

  $('listContainer').addEventListener('click', (e) => {
    const card = e.target.closest('.loc-card');
    if (card) focusItem(card.dataset.id);
  });
  $('listContainer').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const card = e.target.closest('.loc-card');
    if (card) { e.preventDefault(); focusItem(card.dataset.id); }
  });

  /* Tombol "Detail" di dalam popup (konten popup dibuat dinamis) */
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-action="detail"]');
    if (b) openDetail(b.dataset.id);
  });

  loadData();
})();
