(() => {
  'use strict';

  const STORAGE_KEY = 'control_cuentas_records_v2';
  const TEMPLATE_KEY = 'control_cuentas_wa_template_v2';
  const DEMO_FLAG_KEY = 'control_cuentas_demo_flag_v2';
  const CLOUD_CFG_KEY = 'control_cuentas_supabase_cfg_v1';
  const THEME_KEY = 'control_cuentas_theme_v1';
  const NOTIF_DAY_KEY = 'control_cuentas_last_notif_day_v1';
  const INSTALL_DISMISS_KEY = 'control_cuentas_install_dismissed_v1';
  const LOCAL_BYPASS_KEY = 'control_cuentas_local_bypass_v1';

  const DEFAULT_TEMPLATE =
    'Hola {cliente}, te escribo para recordarte que tu cuenta de *{cuenta}* vence el *{vence}*. ¿Deseas renovarla para mantener el servicio activo?';

  const MS_DAY = 24 * 60 * 60 * 1000;

  // ---------- Helpers ----------
  function toYMD(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function todayYMD() {
    return toYMD(new Date());
  }

  function parseYMD(ymd) {
    const [y, m, d] = String(ymd).split('-').map(Number);
    return new Date(y, m - 1, d, 0, 0, 0, 0);
  }

  function addDays(ymd, days) {
    const dt = parseYMD(ymd);
    dt.setDate(dt.getDate() + Number(days));
    return toYMD(dt);
  }

  function diffDays(fromYmd, toYmd) {
    return Math.round((parseYMD(toYmd) - parseYMD(fromYmd)) / MS_DAY);
  }

  function formatShortDate(ymd) {
    if (!ymd) return '-';
    return parseYMD(ymd).toLocaleDateString('es-ES', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    });
  }

  function formatICSDate(ymd) {
    return String(ymd).replace(/-/g, '');
  }

  function uuid() {
    if (crypto && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  function isUUID(val) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val || ''));
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizePhone(rawPhone, countryCode) {
    let digits = String(rawPhone || '').replace(/\D/g, '');
    if (!digits) return '';
    if (countryCode) {
      if (digits.startsWith('00')) digits = digits.slice(2);
      if (digits.startsWith('0')) digits = digits.slice(1);
      if (!digits.startsWith(countryCode) || digits.length <= 10) {
        if (countryCode === '58' && digits.length === 10) {
          digits = countryCode + digits;
        } else if (!digits.startsWith(countryCode)) {
          digits = countryCode + digits;
        }
      }
    }
    return digits;
  }

  function displayPhone(digits) {
    if (!digits) return '';
    if (digits.startsWith('58') && digits.length === 12) {
      return `+58 ${digits.slice(2, 5)}-${digits.slice(5, 8)}-${digits.slice(8)}`;
    }
    return `+${digits}`;
  }

  function getRecordStatus(rec) {
    const today = todayYMD();
    const remindDays = Number(rec.remindDays ?? 2);
    const remindDate = addDays(rec.expiryDate, -remindDays);
    const daysLeft = diffDays(today, rec.expiryDate);

    if (daysLeft < 0) {
      const abs = Math.abs(daysLeft);
      return { key: 'expired', label: `Venció hace ${abs} ${abs === 1 ? 'día' : 'días'}`, daysLeft, remindDate, remindDays };
    }
    if (daysLeft === 0) {
      return { key: 'reminder', label: 'Vence hoy', daysLeft, remindDate, remindDays };
    }
    if (daysLeft <= remindDays) {
      return { key: 'reminder', label: `Vence en ${daysLeft} ${daysLeft === 1 ? 'día' : 'días'} · Avisar`, daysLeft, remindDate, remindDays };
    }
    return { key: 'active', label: `Quedan ${daysLeft} días`, daysLeft, remindDate, remindDays };
  }

  // DB row <-> App record mapping
  function dbToRecord(row) {
    return {
      id: row.id,
      accountName: row.account_name,
      clientName: row.client_name,
      phone: row.phone,
      rawPhone: row.raw_phone || row.phone,
      countryCode: row.country_code ?? '58',
      purchaseDate: row.purchase_date,
      expiryDate: row.expiry_date,
      durationDays: Number(row.duration_days || 30),
      remindDays: Number(row.remind_days ?? 2),
      price: row.price || '',
      notes: row.notes || '',
      notified: Boolean(row.notified),
      isDemo: false
    };
  }

  function recordToDb(rec, userId) {
    return {
      id: isUUID(rec.id) ? rec.id : uuid(),
      user_id: userId,
      account_name: rec.accountName,
      client_name: rec.clientName,
      phone: rec.phone,
      raw_phone: rec.rawPhone || rec.phone,
      country_code: rec.countryCode ?? '58',
      purchase_date: rec.purchaseDate,
      expiry_date: rec.expiryDate,
      duration_days: Number(rec.durationDays || 30),
      remind_days: Number(rec.remindDays ?? 2),
      price: rec.price || '',
      notes: rec.notes || '',
      notified: Boolean(rec.notified)
    };
  }

  // ---------- State ----------
  const state = {
    records: [],
    filter: 'all',
    search: '',
    template: DEFAULT_TEMPLATE,
    confirmDeleteId: null,
    authMode: 'login',
    cloudConfig: null, // { url, key }
    supabase: null,
    user: null,
    realtimeChannel: null,
    syncStatus: 'local', // 'local' | 'synced' | 'syncing' | 'offline'
    deferredInstallPrompt: null,
    localBypass: false
  };

  // ---------- Toast ----------
  let toastTimer;
  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
  }

  // ---------- Theme ----------
  function applyTheme(theme) {
    if (theme === 'dark' || theme === 'light') {
      document.documentElement.setAttribute('data-theme', theme);
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
    const isDark =
      theme === 'dark' ||
      (!theme && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.getElementById('theme-icon-sun').classList.toggle('hidden', !isDark);
    document.getElementById('theme-icon-moon').classList.toggle('hidden', isDark);
  }

  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    applyTheme(saved);
    if (window.matchMedia) {
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
        if (!localStorage.getItem(THEME_KEY)) applyTheme(null);
      });
    }
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme');
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const isCurrentlyDark = current === 'dark' || (!current && prefersDark);
    const next = isCurrentlyDark ? 'light' : 'dark';
    localStorage.setItem(THEME_KEY, next);
    applyTheme(next);
  }

  // ---------- Local Storage ----------
  function loadLocalRecords({ allowDemo = true } = {}) {
    try {
      const tpl = localStorage.getItem(TEMPLATE_KEY);
      if (tpl) state.template = tpl;

      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          state.records = parsed;
          return;
        }
      }
    } catch (e) {
      // ignore
    }

    if (!allowDemo) {
      state.records = [];
      return;
    }

    const today = todayYMD();
    state.records = [
      {
        id: 'demo-1',
        accountName: 'Netflix 1 Pantalla',
        clientName: 'María González',
        phone: '584141234567',
        rawPhone: '04141234567',
        countryCode: '58',
        purchaseDate: addDays(today, -28),
        expiryDate: addDays(today, 2),
        durationDays: 30,
        remindDays: 2,
        price: '$4',
        notes: 'Perfil 2 · Ejemplo',
        notified: false,
        isDemo: true
      },
      {
        id: 'demo-2',
        accountName: 'Spotify Premium',
        clientName: 'Carlos Ramírez',
        phone: '584249876543',
        rawPhone: '04249876543',
        countryCode: '58',
        purchaseDate: addDays(today, -10),
        expiryDate: addDays(today, 20),
        durationDays: 30,
        remindDays: 2,
        price: '$3.50',
        notes: 'Individual · Ejemplo',
        notified: false,
        isDemo: true
      },
      {
        id: 'demo-3',
        accountName: 'Max + Disney+',
        clientName: 'Andrea Silva',
        phone: '584125550199',
        rawPhone: '04125550199',
        countryCode: '58',
        purchaseDate: addDays(today, -32),
        expiryDate: addDays(today, -2),
        durationDays: 30,
        remindDays: 2,
        price: '$6',
        notes: 'Renovación pendiente · Ejemplo',
        notified: false,
        isDemo: true
      }
    ];
    localStorage.setItem(DEMO_FLAG_KEY, '1');
    saveLocalRecords();
  }

  function saveLocalRecords() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.records));
      localStorage.setItem(TEMPLATE_KEY, state.template);
    } catch (e) {
      // ignore quota errors
    }
  }

  // ---------- Cloud Config ----------
  function normalizeSupabaseUrl(url) {
    return String(url || '').trim().replace(/\/+$/, '');
  }

  function getCloudConfig() {
    const fileCfg = window.APP_CONFIG || {};
    if (fileCfg.SUPABASE_URL && fileCfg.SUPABASE_ANON_KEY) {
      return { url: normalizeSupabaseUrl(fileCfg.SUPABASE_URL), key: fileCfg.SUPABASE_ANON_KEY.trim(), source: 'file' };
    }
    try {
      const saved = JSON.parse(localStorage.getItem(CLOUD_CFG_KEY) || 'null');
      if (saved && saved.url && saved.key) {
        return { url: normalizeSupabaseUrl(saved.url), key: saved.key.trim(), source: 'storage' };
      }
    } catch (e) {
      // ignore
    }
    return null;
  }

  function setSyncStatus(status, customLabel) {
    state.syncStatus = status;
    const dot = document.getElementById('sync-dot');
    const label = document.getElementById('sync-label');
    dot.className = 'sync-dot';

    if (status === 'synced') {
      dot.classList.add('synced');
      label.textContent = customLabel || `Nube sincronizada · ${state.user ? state.user.email.split('@')[0] : ''}`;
    } else if (status === 'syncing') {
      dot.classList.add('syncing');
      label.textContent = customLabel || 'Sincronizando...';
    } else if (status === 'offline') {
      dot.classList.add('offline');
      label.textContent = customLabel || 'Sin conexión (caché local)';
    } else {
      label.textContent = customLabel || (state.cloudConfig ? 'Modo local · Iniciar sesión' : 'Modo local · Conectar nube');
    }

    updateCloudSettingsUI();
  }

  function updateCloudSettingsUI() {
    const box = document.getElementById('cloud-status-box');
    const panel = document.getElementById('cloud-signed-in-panel');
    const signedOutActions = document.getElementById('cloud-signed-out-actions');
    const cfgForm = document.getElementById('cloud-config-form');
    const footer = document.getElementById('app-footer');

    if (state.cloudConfig) {
      document.getElementById('cfg-supabase-url').value = state.cloudConfig.url;
      document.getElementById('cfg-supabase-key').value = state.cloudConfig.key;
    }

    if (state.user && state.supabase) {
      box.className = 'status-box ok';
      box.innerHTML = `Conectado como <strong>${escapeHtml(state.user.email)}</strong>. Los cambios se sincronizan entre tu celular y tu PC en tiempo real.`;
      panel.classList.remove('hidden');
      signedOutActions.classList.add('hidden');
      cfgForm.classList.add('hidden');
      footer.innerHTML = `Sincronizado en la nube (${escapeHtml(state.user.email)}) · Instalable en celular y PC.`;
    } else if (state.cloudConfig) {
      box.className = 'status-box';
      box.textContent = 'Servidor configurado. Inicia sesión con tu correo para sincronizar tus cuentas.';
      panel.classList.add('hidden');
      signedOutActions.classList.remove('hidden');
      cfgForm.classList.remove('hidden');
      footer.innerHTML = 'Servidor listo · Inicia sesión en <strong>Opciones</strong> para sincronizar celular y PC.';
    } else {
      box.className = 'status-box';
      box.textContent = 'Sin conectar — los datos se guardan solo en este dispositivo.';
      panel.classList.add('hidden');
      signedOutActions.classList.add('hidden');
      cfgForm.classList.remove('hidden');
      footer.innerHTML = 'Funciona en celular y PC · Conecta Supabase en <strong>Opciones</strong> para sincronizar en la nube.';
    }
  }

  function showAuthView() {
    document.getElementById('auth-view').classList.remove('hidden');
    document.getElementById('app-view').classList.add('hidden');
    document.getElementById('fab-add').classList.add('hidden');
  }

  function showAppView() {
    document.getElementById('auth-view').classList.add('hidden');
    document.getElementById('app-view').classList.remove('hidden');
    document.getElementById('fab-add').classList.remove('hidden');
  }

  // ---------- Supabase Init & Sync ----------
  async function initSupabase() {
    state.cloudConfig = getCloudConfig();
    state.localBypass = sessionStorage.getItem(LOCAL_BYPASS_KEY) === '1';

    if (!state.cloudConfig) {
      loadLocalRecords({ allowDemo: true });
      setSyncStatus('local');
      showAppView();
      render();
      maybeNotifyPendingReminders();
      return;
    }

    if (!window.supabase || typeof window.supabase.createClient !== 'function') {
      loadLocalRecords({ allowDemo: false });
      setSyncStatus('offline', 'Sin conexión al servidor (modo local)');
      showAppView();
      render();
      return;
    }

    try {
      state.supabase = window.supabase.createClient(state.cloudConfig.url, state.cloudConfig.key);
      const { data: { session } } = await state.supabase.auth.getSession();

      if (session && session.user) {
        state.user = session.user;
        sessionStorage.removeItem(LOCAL_BYPASS_KEY);
        showAppView();
        loadLocalRecords({ allowDemo: false });
        render();
        await syncFromCloud();
        subscribeRealtime();
      } else if (state.localBypass) {
        loadLocalRecords({ allowDemo: true });
        setSyncStatus('local');
        showAppView();
        render();
      } else {
        showAuthView();
        setSyncStatus('local');
      }

      state.supabase.auth.onAuthStateChange(async (event, newSession) => {
        if (event === 'SIGNED_IN' && newSession && newSession.user) {
          state.user = newSession.user;
          sessionStorage.removeItem(LOCAL_BYPASS_KEY);
          showAppView();
          await syncFromCloud();
          subscribeRealtime();
        } else if (event === 'SIGNED_OUT') {
          unsubscribeRealtime();
          state.user = null;
          setSyncStatus('local');
          showAuthView();
        }
      });
    } catch (err) {
      console.error('Supabase init error:', err);
      loadLocalRecords({ allowDemo: false });
      setSyncStatus('offline', 'Error de conexión (modo local)');
      showAppView();
      render();
    }
  }

  async function syncFromCloud() {
    if (!state.supabase || !state.user) return;
    if (!navigator.onLine) {
      setSyncStatus('offline');
      return;
    }

    setSyncStatus('syncing');
    try {
      const { data: rows, error } = await state.supabase
        .from('accounts')
        .select('*')
        .order('expiry_date', { ascending: true });

      if (error) throw error;

      state.records = (rows || []).map(dbToRecord);

      const { data: settingsRow } = await state.supabase
        .from('user_settings')
        .select('wa_template')
        .eq('user_id', state.user.id)
        .maybeSingle();

      if (settingsRow && settingsRow.wa_template) {
        state.template = settingsRow.wa_template;
      }

      saveLocalRecords();
      setSyncStatus('synced');
      render();
      maybeNotifyPendingReminders();
    } catch (err) {
      console.error('Sync error:', err);
      const detail = err && (err.message || err.code) ? ` (${err.message || err.code})` : '';
      setSyncStatus('offline', 'No se pudo sincronizar (caché)');
      const box = document.getElementById('cloud-status-box');
      if (box) {
        box.className = 'status-box err';
        box.textContent = `Error al sincronizar con Supabase${detail}. Revisa los permisos GRANT en schema.sql.`;
      }
      showToast(`Error Supabase${detail}`);
    }
  }

  function subscribeRealtime() {
    unsubscribeRealtime();
    if (!state.supabase || !state.user) return;

    state.realtimeChannel = state.supabase
      .channel('accounts-changes')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'accounts', filter: `user_id=eq.${state.user.id}` },
        (payload) => {
          if (payload.eventType === 'INSERT' && payload.new) {
            const rec = dbToRecord(payload.new);
            if (!state.records.some((r) => r.id === rec.id)) {
              state.records.unshift(rec);
            }
          } else if (payload.eventType === 'UPDATE' && payload.new) {
            const rec = dbToRecord(payload.new);
            const idx = state.records.findIndex((r) => r.id === rec.id);
            if (idx !== -1) state.records[idx] = rec;
            else state.records.unshift(rec);
          } else if (payload.eventType === 'DELETE' && payload.old) {
            state.records = state.records.filter((r) => r.id !== payload.old.id);
          }
          saveLocalRecords();
          render();
        }
      )
      .subscribe();
  }

  function unsubscribeRealtime() {
    if (state.supabase && state.realtimeChannel) {
      try {
        state.supabase.removeChannel(state.realtimeChannel);
      } catch (e) {
        // ignore
      }
      state.realtimeChannel = null;
    }
  }

  async function upsertRecordCloud(rec) {
    if (!state.supabase || !state.user) return true;
    if (!navigator.onLine) {
      setSyncStatus('offline');
      showToast('Guardado local (sin internet)');
      return false;
    }
    setSyncStatus('syncing');
    try {
      const payload = recordToDb(rec, state.user.id);
      const { error } = await state.supabase.from('accounts').upsert(payload, { onConflict: 'id' });
      if (error) throw error;
      setSyncStatus('synced');
      return true;
    } catch (err) {
      console.error('Upsert error:', err);
      setSyncStatus('offline', 'Error al sincronizar');
      showToast('Guardado en el equipo, pero falló la subida a la nube');
      return false;
    }
  }

  async function deleteRecordCloud(id) {
    if (!state.supabase || !state.user || !isUUID(id)) return;
    if (!navigator.onLine) {
      setSyncStatus('offline');
      return;
    }
    setSyncStatus('syncing');
    try {
      const { error } = await state.supabase.from('accounts').delete().eq('id', id);
      if (error) throw error;
      setSyncStatus('synced');
    } catch (err) {
      console.error('Delete error:', err);
      setSyncStatus('offline', 'Error al borrar en nube');
    }
  }

  async function saveTemplateCloud() {
    if (!state.supabase || !state.user || !navigator.onLine) return;
    try {
      await state.supabase.from('user_settings').upsert({
        user_id: state.user.id,
        wa_template: state.template
      }, { onConflict: 'user_id' });
    } catch (err) {
      console.error('Template sync error:', err);
    }
  }

  async function uploadLocalRecordsToCloud() {
    if (!state.supabase || !state.user) return;
    const candidates = state.records.filter((r) => !r.isDemo);
    if (!candidates.length) {
      showToast('No hay cuentas locales para subir');
      return;
    }
    setSyncStatus('syncing');
    try {
      const rows = candidates.map((r) => recordToDb({ ...r, id: isUUID(r.id) ? r.id : uuid() }, state.user.id));
      const { error } = await state.supabase.from('accounts').upsert(rows, { onConflict: 'id' });
      if (error) throw error;
      await syncFromCloud();
      showToast(`${rows.length} cuentas sincronizadas en la nube`);
    } catch (err) {
      console.error('Bulk upload error:', err);
      setSyncStatus('offline');
      showToast('No se pudieron subir las cuentas locales');
    }
  }

  // ---------- WhatsApp & ICS ----------
  function buildWhatsAppUrl(rec) {
    const tpl = state.template || DEFAULT_TEMPLATE;
    const msg = tpl
      .replace(/\{cliente\}/g, rec.clientName)
      .replace(/\{cuenta\}/g, rec.accountName)
      .replace(/\{vence\}/g, formatShortDate(rec.expiryDate))
      .replace(/\{compra\}/g, formatShortDate(rec.purchaseDate))
      .replace(/\{monto\}/g, rec.price ? ` (${rec.price})` : '');
    return `https://wa.me/${rec.phone}?text=${encodeURIComponent(msg)}`;
  }

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function buildICSEvent(rec) {
    const st = getRecordStatus(rec);
    const startYmd = formatICSDate(st.remindDate);
    const summary = `Avisar a ${rec.clientName} - Vence ${rec.accountName}`;
    const desc = `Recordatorio (${st.remindDays} días antes): La cuenta ${rec.accountName} de ${rec.clientName} vence el ${formatShortDate(rec.expiryDate)}. WhatsApp: ${buildWhatsAppUrl(rec)}`;
    const esc = (s) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');

    return [
      'BEGIN:VEVENT',
      `UID:${rec.id}-${startYmd}@cuentaswa`,
      `DTSTAMP:${formatICSDate(todayYMD())}T120000Z`,
      `DTSTART:${startYmd}T090000`,
      `DTEND:${startYmd}T091500`,
      `SUMMARY:${esc(summary)}`,
      `DESCRIPTION:${esc(desc)}`,
      'BEGIN:VALARM',
      'TRIGGER:PT0M',
      'ACTION:DISPLAY',
      `DESCRIPTION:${esc(summary)}`,
      'END:VALARM',
      'END:VEVENT'
    ].join('\r\n');
  }

  function exportICS(records, filename) {
    if (!records.length) {
      showToast('No hay cuentas para exportar al calendario');
      return;
    }
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Cuentas WA//Recordatorios//ES',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      ...records.map(buildICSEvent),
      'END:VCALENDAR'
    ].join('\r\n');
    downloadFile(filename, ics, 'text/calendar;charset=utf-8');
    showToast('Recordatorio (.ics) descargado');
  }

  // ---------- Browser Notifications ----------
  function maybeNotifyPendingReminders() {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const today = todayYMD();
    if (localStorage.getItem(NOTIF_DAY_KEY) === today) return;

    const pending = state.records.filter((r) => {
      const st = getRecordStatus(r);
      return (st.key === 'reminder' || st.key === 'expired') && !r.notified;
    });
    if (!pending.length) return;

    const body = pending.length === 1
      ? `Recuerda avisar a ${pending[0].clientName} (${pending[0].accountName}).`
      : `Tienes ${pending.length} cuentas por avisar o vencidas hoy.`;

    const opts = { body, icon: './icons/icon-192.png', badge: './icons/icon-192.png', tag: 'cuentas-wa-daily' };
    if (navigator.serviceWorker && navigator.serviceWorker.ready) {
      navigator.serviceWorker.ready
        .then((reg) => reg.showNotification('Control de Cuentas', opts))
        .catch(() => new Notification('Control de Cuentas', opts));
    } else {
      new Notification('Control de Cuentas', opts);
    }
    localStorage.setItem(NOTIF_DAY_KEY, today);
  }

  // ---------- Rendering ----------
  function render() {
    const counts = { reminder: 0, expired: 0, active: 0 };
    const enriched = state.records.map((rec) => {
      const status = getRecordStatus(rec);
      counts[status.key]++;
      return { rec, status };
    });

    document.getElementById('stat-reminder').textContent = counts.reminder;
    document.getElementById('stat-expired').textContent = counts.expired;
    document.getElementById('stat-active').textContent = counts.active;

    document.querySelectorAll('.stat-card').forEach((card) => {
      card.classList.toggle('active', card.dataset.statFilter === state.filter);
    });

    document.querySelectorAll('.chip').forEach((chip) => {
      chip.classList.toggle('active', chip.dataset.filter === state.filter);
    });

    // Demo banner
    const hasDemo = state.records.some((r) => r.isDemo);
    document.getElementById('demo-banner').classList.toggle('hidden', !hasDemo);

    // Alert banner
    const banner = document.getElementById('alert-banner');
    if (counts.expired > 0 || counts.reminder > 0) {
      banner.classList.remove('hidden', 'banner-warn', 'banner-err');
      const parts = [];
      if (counts.reminder > 0) {
        parts.push(`${counts.reminder} ${counts.reminder === 1 ? 'cuenta por avisar (≤2 días)' : 'cuentas por avisar (≤2 días)'}`);
      }
      if (counts.expired > 0) {
        parts.push(`${counts.expired} ${counts.expired === 1 ? 'vencida' : 'vencidas'}`);
      }
      const isErr = counts.expired > 0 && counts.reminder === 0;
      banner.classList.add(isErr ? 'banner-err' : 'banner-warn');
      banner.innerHTML = `
        <div class="banner-msg">
          <svg width="16" height="16" style="color:${isErr ? 'var(--danger)' : 'var(--warning)'}; flex-shrink:0;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>
          </svg>
          <span>Tienes <strong>${parts.join(' y ')}</strong>.</span>
        </div>
        <button type="button" id="btn-banner-filter" class="btn-link">Ver pendientes</button>
      `;
      banner.querySelector('#btn-banner-filter').addEventListener('click', () => {
        state.filter = counts.reminder > 0 ? 'reminder' : 'expired';
        render();
      });
    } else {
      banner.classList.add('hidden');
    }

    // Filter + sort
    const q = state.search.trim().toLowerCase();
    const filtered = enriched
      .filter(({ rec, status }) => {
        if (state.filter !== 'all' && status.key !== state.filter) return false;
        if (!q) return true;
        return (
          rec.clientName.toLowerCase().includes(q) ||
          rec.accountName.toLowerCase().includes(q) ||
          rec.phone.includes(q) ||
          (rec.notes || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.status.daysLeft - b.status.daysLeft);

    const listEl = document.getElementById('accounts-list');
    const emptyEl = document.getElementById('empty-state');

    if (!filtered.length) {
      listEl.innerHTML = '';
      emptyEl.classList.remove('hidden');
      document.getElementById('empty-title').textContent = state.records.length
        ? 'Sin resultados para este filtro'
        : 'Sin cuentas registradas';
      document.getElementById('empty-subtitle').textContent = state.records.length
        ? 'Prueba con otra búsqueda o selecciona "Todas".'
        : 'Agrega tu primera venta para calcular el aviso 2 días antes y abrir WhatsApp en un toque.';
      return;
    }

    emptyEl.classList.add('hidden');
    listEl.innerHTML = filtered
      .map(({ rec, status }) => {
        const badgeClass =
          status.key === 'expired' ? 'badge-err' : status.key === 'reminder' ? 'badge-warn' : 'badge-ok';
        const waUrl = buildWhatsAppUrl(rec);
        const isDeleting = state.confirmDeleteId === rec.id;

        return `
          <article class="account-card" data-id="${escapeHtml(rec.id)}">
            <div class="card-header">
              <div class="card-main">
                <div class="tags-row">
                  <span class="badge badge-primary">${escapeHtml(rec.accountName)}</span>
                  ${rec.price ? `<span class="price-tag tabular-nums">${escapeHtml(rec.price)}</span>` : ''}
                  ${rec.notified ? `<span class="badge badge-neutral">✓ Avisado</span>` : ''}
                </div>
                <h3 class="client-name">${escapeHtml(rec.clientName)}</h3>
                <div class="client-meta">
                  <span class="tabular-nums">${escapeHtml(displayPhone(rec.phone))}</span>
                  ${rec.notes ? `<span>· ${escapeHtml(rec.notes)}</span>` : ''}
                </div>
              </div>
              <span class="badge ${badgeClass}">${escapeHtml(status.label)}</span>
            </div>

            <div class="dates-strip">
              <div>
                <div class="date-cell-label">Compra</div>
                <div class="date-cell-value tabular-nums">${formatShortDate(rec.purchaseDate)}</div>
              </div>
              <div>
                <div class="date-cell-label">Avisar (${status.remindDays}d)</div>
                <div class="date-cell-value tabular-nums ${status.key === 'reminder' ? 'warn' : ''}">${formatShortDate(status.remindDate)}</div>
              </div>
              <div>
                <div class="date-cell-label">Vence</div>
                <div class="date-cell-value tabular-nums ${status.key === 'expired' ? 'err' : ''}">${formatShortDate(rec.expiryDate)}</div>
              </div>
            </div>

            <div class="card-actions">
              <a
                href="${escapeHtml(waUrl)}"
                target="_blank"
                rel="noopener noreferrer"
                data-action="whatsapp"
                data-id="${escapeHtml(rec.id)}"
                class="btn btn-sm btn-wa"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.816 9.816 0 0 0 12.04 2zm0 18.15c-1.48 0-2.93-.4-4.2-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.264 8.264 0 0 1-1.26-4.38c0-4.54 3.7-8.24 8.24-8.24 2.2 0 4.27.86 5.82 2.42a8.183 8.183 0 0 1 2.41 5.83c.02 4.54-3.68 8.23-8.22 8.23zm4.52-6.16c-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.12-.17.25-.64.81-.78.97-.14.17-.29.19-.54.06-.25-.12-1.05-.39-1.99-1.23-.74-.66-1.23-1.47-1.38-1.72-.14-.25-.02-.38.11-.51.11-.11.25-.29.37-.43.12-.14.17-.25.25-.41.08-.17.04-.31-.02-.43-.06-.12-.56-1.34-.76-1.84-.2-.48-.41-.42-.56-.43-.14-.01-.31-.01-.48-.01-.17 0-.43.06-.66.31-.23.25-.87.85-.87 2.07s.89 2.4 1.01 2.57c.12.17 1.75 2.67 4.23 3.74.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.14-1.18-.06-.11-.22-.17-.47-.29z"/>
                </svg>
                <span>WhatsApp</span>
              </a>

              <button type="button" data-action="renew" data-id="${escapeHtml(rec.id)}" class="btn btn-sm" title="Renovar por otro período">
                ↻ Renovar
              </button>

              <button type="button" data-action="ics" data-id="${escapeHtml(rec.id)}" class="btn btn-sm" title="Agregar alerta al calendario">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>
                </svg>
                <span class="hide-mobile">Alerta</span>
              </button>

              <div class="card-actions-right">
                <button
                  type="button"
                  data-action="toggle-notified"
                  data-id="${escapeHtml(rec.id)}"
                  title="${rec.notified ? 'Quitar marca de avisado' : 'Marcar como avisado'}"
                  class="btn btn-sm btn-icon ${rec.notified ? 'btn-notified' : ''}"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="20 6 9 17 4 12"/>
                  </svg>
                </button>

                <button type="button" data-action="edit" data-id="${escapeHtml(rec.id)}" title="Editar" class="btn btn-sm btn-icon">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
                  </svg>
                </button>

                ${isDeleting
                  ? `<button type="button" data-action="confirm-delete" data-id="${escapeHtml(rec.id)}" class="btn btn-sm btn-danger">Borrar</button>`
                  : `<button type="button" data-action="delete" data-id="${escapeHtml(rec.id)}" title="Eliminar" class="btn btn-sm btn-icon">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>
                      </svg>
                    </button>`
                }
              </div>
            </div>
          </article>
        `;
      })
      .join('');
  }

  // ---------- Modals ----------
  const accountModal = document.getElementById('account-modal');
  const settingsModal = document.getElementById('settings-modal');
  const form = document.getElementById('account-form');

  function updateFormPreviews() {
    const purchase = document.getElementById('field-purchase').value;
    const duration = document.getElementById('field-duration').value;
    const expiryInput = document.getElementById('field-expiry');
    const remindDays = Number(document.getElementById('field-remind-days').value || 2);

    if (purchase && duration !== 'custom') {
      expiryInput.value = addDays(purchase, Number(duration));
    }

    const expiry = expiryInput.value;
    const previewEl = document.getElementById('reminder-preview-text');
    if (expiry) {
      const remindDate = addDays(expiry, -remindDays);
      previewEl.innerHTML = `Recordatorio el <strong>${formatShortDate(remindDate)}</strong> (${remindDays} ${remindDays === 1 ? 'día' : 'días'} antes del vencimiento).`;
    } else {
      previewEl.textContent = 'Selecciona la fecha de compra para calcular el recordatorio.';
    }

    const country = document.getElementById('field-country').value;
    const rawPhone = document.getElementById('field-phone').value;
    const normalized = normalizePhone(rawPhone, country);
    document.getElementById('phone-preview').textContent = normalized
      ? `Enlace listo: wa.me/${normalized}`
      : 'Si empiezas con 0 (ej. 0414...), se convierte automáticamente a formato internacional.';
  }

  function openAccountModal(record = null) {
    form.reset();
    const isEdit = Boolean(record);
    document.getElementById('modal-title').textContent = isEdit ? 'Editar cuenta' : 'Nueva cuenta vendida';
    document.getElementById('field-id').value = isEdit ? record.id : '';
    document.getElementById('field-account').value = isEdit ? record.accountName : '';
    document.getElementById('field-client').value = isEdit ? record.clientName : '';
    document.getElementById('field-country').value = isEdit ? (record.countryCode ?? '58') : '58';
    document.getElementById('field-phone').value = isEdit ? (record.rawPhone || record.phone) : '';
    document.getElementById('field-purchase').value = isEdit ? record.purchaseDate : todayYMD();
    document.getElementById('field-duration').value = isEdit ? (record.durationDays ? String(record.durationDays) : 'custom') : '30';
    document.getElementById('field-expiry').value = isEdit ? record.expiryDate : addDays(todayYMD(), 30);
    document.getElementById('field-remind-days').value = isEdit ? String(record.remindDays ?? 2) : '2';
    document.getElementById('field-price').value = isEdit ? (record.price || '') : '';
    document.getElementById('field-notes').value = isEdit ? (record.notes || '') : '';

    updateFormPreviews();
    accountModal.classList.remove('hidden');
    setTimeout(() => document.getElementById('field-account').focus(), 60);
  }

  function closeAccountModal() {
    accountModal.classList.add('hidden');
  }

  function openSettingsModal() {
    document.getElementById('field-template').value = state.template;
    updateCloudSettingsUI();
    settingsModal.classList.remove('hidden');
  }

  function closeSettingsModal() {
    settingsModal.classList.add('hidden');
  }

  // ---------- Event Wiring ----------
  function bindEvents() {
    document.getElementById('btn-theme').addEventListener('click', toggleTheme);
    document.getElementById('btn-new-account').addEventListener('click', () => openAccountModal());
    document.getElementById('fab-add').addEventListener('click', () => openAccountModal());
    document.getElementById('btn-empty-add').addEventListener('click', () => openAccountModal());
    document.getElementById('btn-close-modal').addEventListener('click', closeAccountModal);
    document.getElementById('btn-cancel-modal').addEventListener('click', closeAccountModal);
    accountModal.addEventListener('click', (e) => { if (e.target === accountModal) closeAccountModal(); });

    document.getElementById('btn-open-settings').addEventListener('click', openSettingsModal);
    document.getElementById('btn-sync-status').addEventListener('click', openSettingsModal);
    document.getElementById('btn-close-settings').addEventListener('click', closeSettingsModal);
    settingsModal.addEventListener('click', (e) => { if (e.target === settingsModal) closeSettingsModal(); });

    // Quick account chips
    document.querySelectorAll('.quick-tag').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById('field-account').value = btn.dataset.quickAccount;
        document.getElementById('field-account').focus();
      });
    });

    ['field-purchase', 'field-duration', 'field-remind-days', 'field-country', 'field-phone'].forEach((id) => {
      document.getElementById(id).addEventListener('input', updateFormPreviews);
      document.getElementById(id).addEventListener('change', updateFormPreviews);
    });
    document.getElementById('field-expiry').addEventListener('input', () => {
      document.getElementById('field-duration').value = 'custom';
      updateFormPreviews();
    });

    // Save account
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const existingId = document.getElementById('field-id').value;
      const countryCode = document.getElementById('field-country').value;
      const rawPhone = document.getElementById('field-phone').value.trim();
      const phone = normalizePhone(rawPhone, countryCode);

      if (phone.length < 7) {
        showToast('Ingresa un número de WhatsApp válido');
        return;
      }

      const purchaseDate = document.getElementById('field-purchase').value;
      const expiryDate = document.getElementById('field-expiry').value;
      if (expiryDate < purchaseDate) {
        showToast('El vencimiento no puede ser anterior a la compra');
        return;
      }

      const durationVal = document.getElementById('field-duration').value;
      const existing = existingId ? state.records.find((r) => r.id === existingId) : null;

      const record = {
        id: existingId && isUUID(existingId) ? existingId : (existingId || uuid()),
        accountName: document.getElementById('field-account').value.trim(),
        clientName: document.getElementById('field-client').value.trim(),
        phone,
        rawPhone,
        countryCode,
        purchaseDate,
        expiryDate,
        durationDays: durationVal === 'custom' ? Math.max(1, diffDays(purchaseDate, expiryDate)) : Number(durationVal),
        remindDays: Number(document.getElementById('field-remind-days').value || 2),
        price: document.getElementById('field-price').value.trim(),
        notes: document.getElementById('field-notes').value.trim(),
        notified: existing ? existing.notified : false,
        isDemo: false
      };

      if (existingId) {
        const idx = state.records.findIndex((r) => r.id === existingId);
        if (idx !== -1) state.records[idx] = record;
      } else {
        state.records.unshift(record);
      }

      saveLocalRecords();
      closeAccountModal();
      render();
      showToast(existingId ? 'Cuenta actualizada' : 'Cuenta guardada');
      await upsertRecordCloud(record);
    });

    // Card actions
    document.getElementById('accounts-list').addEventListener('click', async (e) => {
      const target = e.target.closest('[data-action]');
      if (!target) return;
      const action = target.dataset.action;
      const id = target.dataset.id;
      const rec = state.records.find((r) => r.id === id);
      if (!rec) return;

      if (action === 'whatsapp') {
        rec.notified = true;
        saveLocalRecords();
        setTimeout(render, 180);
        await upsertRecordCloud(rec);
        return;
      }
      if (action === 'edit') {
        openAccountModal(rec);
        return;
      }
      if (action === 'ics') {
        const slug = rec.clientName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        exportICS([rec], `recordatorio-${slug}.ics`);
        return;
      }
      if (action === 'toggle-notified') {
        rec.notified = !rec.notified;
        saveLocalRecords();
        render();
        showToast(rec.notified ? 'Marcado como avisado' : 'Marca de aviso removida');
        await upsertRecordCloud(rec);
        return;
      }
      if (action === 'renew') {
        const days = Number(rec.durationDays) > 0 ? Number(rec.durationDays) : 30;
        const today = todayYMD();
        const base = rec.expiryDate >= today ? rec.expiryDate : today;
        rec.purchaseDate = today;
        rec.expiryDate = addDays(base, days);
        rec.notified = false;
        saveLocalRecords();
        render();
        showToast(`Renovada hasta el ${formatShortDate(rec.expiryDate)}`);
        await upsertRecordCloud(rec);
        return;
      }
      if (action === 'delete') {
        state.confirmDeleteId = id;
        render();
        setTimeout(() => {
          if (state.confirmDeleteId === id) {
            state.confirmDeleteId = null;
            render();
          }
        }, 3500);
        return;
      }
      if (action === 'confirm-delete') {
        state.records = state.records.filter((r) => r.id !== id);
        state.confirmDeleteId = null;
        saveLocalRecords();
        render();
        showToast('Cuenta eliminada');
        await deleteRecordCloud(id);
      }
    });

    // Filters
    document.querySelectorAll('.chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.filter = chip.dataset.filter;
        render();
      });
    });

    document.querySelectorAll('.stat-card').forEach((card) => {
      card.addEventListener('click', () => {
        const key = card.dataset.statFilter;
        state.filter = state.filter === key ? 'all' : key;
        render();
      });
    });

    document.getElementById('search-input').addEventListener('input', (e) => {
      state.search = e.target.value;
      render();
    });

    document.getElementById('btn-clear-demo').addEventListener('click', () => {
      state.records = state.records.filter((r) => !r.isDemo);
      saveLocalRecords();
      render();
      showToast('Ejemplos eliminados');
    });

    // Calendar exports
    document.getElementById('btn-export-ics-all').addEventListener('click', () => exportICS(state.records, 'recordatorios-cuentas.ics'));
    document.getElementById('btn-settings-ics').addEventListener('click', () => exportICS(state.records, 'recordatorios-cuentas.ics'));

    // Template
    document.getElementById('btn-save-template').addEventListener('click', async () => {
      state.template = document.getElementById('field-template').value.trim() || DEFAULT_TEMPLATE;
      saveLocalRecords();
      render();
      showToast('Mensaje de WhatsApp guardado');
      await saveTemplateCloud();
    });

    document.getElementById('btn-reset-template').addEventListener('click', async () => {
      state.template = DEFAULT_TEMPLATE;
      document.getElementById('field-template').value = DEFAULT_TEMPLATE;
      saveLocalRecords();
      render();
      showToast('Plantilla original restaurada');
      await saveTemplateCloud();
    });

    // Browser notifications
    document.getElementById('btn-enable-notifs').addEventListener('click', async () => {
      if (!('Notification' in window)) {
        showToast('Este navegador no soporta notificaciones');
        return;
      }
      const res = await Notification.requestPermission();
      if (res === 'granted') {
        localStorage.removeItem(NOTIF_DAY_KEY);
        showToast('Notificaciones activadas');
        maybeNotifyPendingReminders();
      } else {
        showToast('Permiso de notificaciones denegado');
      }
    });

    // Backup JSON / CSV
    document.getElementById('btn-export-json').addEventListener('click', () => {
      const payload = { version: 2, exportedAt: new Date().toISOString(), template: state.template, records: state.records };
      downloadFile(`respaldo-cuentas-${todayYMD()}.json`, JSON.stringify(payload, null, 2), 'application/json');
      showToast('Respaldo JSON descargado');
    });

    document.getElementById('input-import-json').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const data = JSON.parse(String(reader.result));
          const list = Array.isArray(data) ? data : data.records;
          if (!Array.isArray(list)) throw new Error('Formato inválido');
          state.records = list.map((r) => ({ ...r, id: isUUID(r.id) ? r.id : uuid(), isDemo: false }));
          if (data.template) state.template = data.template;
          saveLocalRecords();
          render();
          closeSettingsModal();
          if (state.user && state.supabase) {
            await uploadLocalRecordsToCloud();
          } else {
            showToast(`${state.records.length} cuentas importadas`);
          }
        } catch (err) {
          showToast('No se pudo leer el archivo JSON');
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    });

    document.getElementById('btn-export-csv').addEventListener('click', () => {
      const headers = ['Cuenta', 'Cliente', 'WhatsApp', 'Fecha Compra', 'Recordatorio', 'Vencimiento', 'Monto', 'Notas', 'Avisado'];
      const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const rows = state.records.map((r) => {
        const st = getRecordStatus(r);
        return [r.accountName, r.clientName, `+${r.phone}`, r.purchaseDate, st.remindDate, r.expiryDate, r.price || '', r.notes || '', r.notified ? 'Sí' : 'No'].map(esc).join(',');
      });
      downloadFile(`cuentas-${todayYMD()}.csv`, '\uFEFF' + [headers.map(esc).join(','), ...rows].join('\r\n'), 'text/csv;charset=utf-8');
      showToast('Archivo CSV exportado');
    });

    // Cloud config form
    document.getElementById('btn-go-login').addEventListener('click', () => {
      sessionStorage.removeItem(LOCAL_BYPASS_KEY);
      state.localBypass = false;
      closeSettingsModal();
      showAuthView();
    });

    document.getElementById('cloud-config-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const url = normalizeSupabaseUrl(document.getElementById('cfg-supabase-url').value);
      const key = document.getElementById('cfg-supabase-key').value.trim();
      if (!url || !key) {
        showToast('Completa la URL y la Key de Supabase');
        return;
      }
      localStorage.setItem(CLOUD_CFG_KEY, JSON.stringify({ url, key }));
      sessionStorage.removeItem(LOCAL_BYPASS_KEY);
      state.localBypass = false;
      closeSettingsModal();
      showToast('Servidor guardado. Inicia sesión para sincronizar.');
      await initSupabase();
    });

    document.getElementById('btn-clear-cloud').addEventListener('click', async () => {
      localStorage.removeItem(CLOUD_CFG_KEY);
      if (state.supabase && state.user) {
        try { await state.supabase.auth.signOut(); } catch (e) {}
      }
      unsubscribeRealtime();
      state.supabase = null;
      state.user = null;
      state.cloudConfig = null;
      setSyncStatus('local');
      updateCloudSettingsUI();
      showToast('Desconectado de la nube (modo local)');
    });

    document.getElementById('btn-sync-now').addEventListener('click', async () => {
      await syncFromCloud();
      showToast('Sincronizado con la nube');
    });

    document.getElementById('btn-upload-local').addEventListener('click', uploadLocalRecordsToCloud);

    document.getElementById('btn-sign-out').addEventListener('click', async () => {
      if (state.supabase) {
        await state.supabase.auth.signOut();
      }
      closeSettingsModal();
      showToast('Sesión cerrada');
    });

    // Auth view
    document.getElementById('tab-login').addEventListener('click', () => setAuthMode('login'));
    document.getElementById('tab-signup').addEventListener('click', () => setAuthMode('signup'));

    document.getElementById('auth-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!state.supabase) return;
      const email = document.getElementById('auth-email').value.trim();
      const password = document.getElementById('auth-password').value;
      const msgBox = document.getElementById('auth-message');
      const submitBtn = document.getElementById('btn-auth-submit');

      msgBox.classList.add('hidden');
      submitBtn.disabled = true;

      try {
        if (state.authMode === 'login') {
          const { error } = await state.supabase.auth.signInWithPassword({ email, password });
          if (error) throw error;
          showToast('Sesión iniciada');
        } else {
          const { data, error } = await state.supabase.auth.signUp({ email, password });
          if (error) throw error;
          if (!data.session) {
            msgBox.className = 'status-box ok';
            msgBox.textContent = 'Cuenta creada. Revisa tu correo para confirmar el registro y luego inicia sesión.';
            msgBox.classList.remove('hidden');
          } else {
            showToast('Cuenta creada y conectada');
          }
        }
      } catch (err) {
        msgBox.className = 'status-box err';
        msgBox.textContent = err.message || 'Error de autenticación';
        msgBox.classList.remove('hidden');
      } finally {
        submitBtn.disabled = false;
      }
    });

    document.getElementById('btn-use-local').addEventListener('click', () => {
      sessionStorage.setItem(LOCAL_BYPASS_KEY, '1');
      state.localBypass = true;
      loadLocalRecords({ allowDemo: true });
      showAppView();
      render();
    });

    document.getElementById('btn-auth-config').addEventListener('click', () => {
      showAppView();
      openSettingsModal();
    });

    // Online / Offline listeners
    window.addEventListener('online', () => {
      if (state.user && state.supabase) syncFromCloud();
    });
    window.addEventListener('offline', () => {
      if (state.user) setSyncStatus('offline');
    });

    // PWA Install prompt
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      if (localStorage.getItem(INSTALL_DISMISS_KEY) !== '1') {
        document.getElementById('install-banner').classList.remove('hidden');
      }
    });

    document.getElementById('btn-install-app').addEventListener('click', async () => {
      if (!state.deferredInstallPrompt) return;
      state.deferredInstallPrompt.prompt();
      await state.deferredInstallPrompt.userChoice;
      state.deferredInstallPrompt = null;
      document.getElementById('install-banner').classList.add('hidden');
    });

    document.getElementById('btn-dismiss-install').addEventListener('click', () => {
      localStorage.setItem(INSTALL_DISMISS_KEY, '1');
      document.getElementById('install-banner').classList.add('hidden');
    });

    window.addEventListener('appinstalled', () => {
      document.getElementById('install-banner').classList.add('hidden');
      showToast('App instalada en tu dispositivo');
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeAccountModal();
        closeSettingsModal();
      }
    });
  }

  function setAuthMode(mode) {
    state.authMode = mode;
    document.getElementById('tab-login').classList.toggle('active', mode === 'login');
    document.getElementById('tab-signup').classList.toggle('active', mode === 'signup');
    document.getElementById('tab-login').setAttribute('aria-selected', mode === 'login');
    document.getElementById('tab-signup').setAttribute('aria-selected', mode === 'signup');
    document.getElementById('btn-auth-submit').textContent = mode === 'login' ? 'Entrar' : 'Crear cuenta';
    document.getElementById('auth-message').classList.add('hidden');
  }

  // ---------- Service Worker ----------
  function registerSW() {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.register('./sw.js').catch((err) => {
        console.warn('SW registration skipped:', err);
      });
    }
  }

  // ---------- Boot ----------
  initTheme();
  bindEvents();
  registerSW();
  initSupabase();
})();
