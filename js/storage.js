(function (root, factory) {
  const storage = factory();
  if (typeof module !== 'undefined') module.exports = storage;
  else root.NovaisStorage = storage;
})(globalThis, () => {
  const arrays = {
    transactions: '', trash: '', quickTx: 'q', customCats: 'c', cards: '', cardPurchases: '',
    cardInvoicesPaid: 'i', acordos: '', investments: '', investMovements: '', objectives: ''
  };
  const defaults = {
    initialBalance: 0, monthlyGoal: 0, savingsGoal: 0, savingsDate: '', streakRecord: 0, streakRecordDate: '',
    migrated: false, budgets: {}, salary: { day: 0, amount: 0 },
    partner: { enabled: false, name: 'Parceira', emoji: '💜', initialBalance: 0 },
    monthlyClosings: {}, modoAperto: false, extrato: false, v2: { version: 1 }
  };
  const clone = value => structuredClone(value);
  const identity = (name, row) => row.id != null ? String(row.id) :
    name === 'cardInvoicesPaid' ? JSON.stringify([row.cardId, row.invoiceKey]) : null;
  function validKey(key) {
    return typeof key === 'string' && key.length > 0 && !/[.#$\[\]/\x00-\x1f\x7f]/.test(key) &&
      !['__proto__', 'constructor', 'prototype'].includes(key);
  }
  function clean(value) {
    if (value == null) return null;
    if (typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(clean).filter(entry => entry != null);
    const pairs = Object.entries(value).filter(([key]) => validKey(key))
      .map(([key, entry]) => [key, clean(entry)]).filter(([, entry]) => entry != null);
    return pairs.length ? Object.fromEntries(pairs) : null;
  }
  function same(a, b) {
    if (a === b || (a == null && b == null)) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && same(a[key], b[key]));
  }
  function decode(raw = {}) {
    const source = raw || {};
    const state = clone(defaults);
    for (const name of Object.keys(defaults)) {
      if (source[name] != null) state[name] = clone(source[name]);
    }
    for (const name of Object.keys(arrays)) state[name] = Object.values(clone(source[name] || {})).filter(Boolean);
    return state;
  }
  function encodeChanges(raw, before, after) {
    const result = { ...raw };
    for (const [name, prefix] of Object.entries(arrays)) {
      if (same(before[name], after[name])) continue;
      const original = Object.entries(raw?.[name] || {});
      const known = new Map(original.map(([key, row]) => [identity(name, row), key]).filter(([id]) => id != null));
      const reserved = new Set(original.map(([key]) => key));
      const rows = Object.create(null);
      after[name].forEach((row, i) => {
        const id = identity(name, row);
        let key = (id == null ? original[i]?.[0] : known.get(id)) || (prefix ? prefix + i : id?.replace(/[.#$\[\]/]/g, '_'));
        if (!validKey(key) || Object.hasOwn(rows, key) || (reserved.has(key) && id != null && known.get(id) !== key)) {
          let suffix = i;
          while (reserved.has('v2_' + suffix) || Object.hasOwn(rows, 'v2_' + suffix)) suffix++;
          key = 'v2_' + suffix;
        }
        rows[key] = clean(row);
      });
      result[name] = clean(rows);
    }
    for (const name of Object.keys(defaults)) {
      if (!same(before[name], after[name])) result[name] = clean(after[name]);
    }
    return result;
  }
  function verifyTree(value, depth = 0) {
    if (depth > 24) throw new Error('Arquivo com estrutura muito profunda.');
    if (value == null || typeof value === 'boolean' || Number.isFinite(value)) return;
    if (typeof value === 'string') {
      if (value.length > 4000 || /[<>\u0000-\u0008]/.test(value)) throw new Error('Texto inválido no arquivo.');
      return;
    }
    if (typeof value !== 'object') throw new Error('Valor inválido no arquivo.');
    for (const [key, entry] of Object.entries(value)) {
      if (!validKey(key)) throw new Error('Chave inválida no arquivo.');
      verifyTree(entry, depth + 1);
    }
  }
  const isObject = value => value != null && typeof value === 'object' && !Array.isArray(value);
  const safeId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,120}$/.test(value);
  function validateLegacySource(source, validDate) {
    if (!isObject(source)) throw new Error('Conteúdo do backup inválido.');
    const idFields = ['id', 'cardId', 'category', 'investmentId', 'txIdMe', 'txIdPartner', 'groupId', 'acordoId'];
    for (const name of Object.keys(arrays)) {
      if (source[name] == null) continue;
      if (typeof source[name] !== 'object') throw new Error('Lista inválida: ' + name);
      for (const row of Object.values(source[name])) {
        if (!isObject(row)) throw new Error('Registro inválido: ' + name);
        for (const field of idFields) {
          const id = row[field];
          if (id != null && !safeId(String(id))) throw new Error('Identificador inválido: ' + field);
        }
        if (['transactions', 'trash', 'cardPurchases', 'investMovements'].includes(name) &&
          (!validDate(row.date) || !Number.isFinite(Number(row.amount)) || Math.abs(Number(row.amount)) > 1e10))
          throw new Error('Data ou valor inválido: ' + name);
        if (row.owner && !['me', 'partner', 'shared'].includes(row.owner)) throw new Error('Titular inválido.');
      }
    }
  }
  function mergeBackup(current, file, validDate) {
    if (!isObject(file) || !['novais-v9', 'novais-backup/2'].includes(file.schema || file.version))
      throw new Error('Versão de backup incompatível.');
    verifyTree(file);
    const source = file.schema ? file.data : file;
    validateLegacySource(source, validDate);
    const state = clone(current);
    let added = 0;
    const conflicts = [];
    for (const name of Object.keys(arrays)) {
      const incoming = Object.values(source[name] || {});
      const ids = new Map(state[name].map(row => [identity(name, row), row]));
      for (const row of incoming) {
        const id = identity(name, row);
        if (id != null && ids.has(id)) {
          if (!same(clean(ids.get(id)), clean(row))) conflicts.push(name + '/' + id);
        } else if (id != null || !state[name].some(existing => same(clean(existing), clean(row)))) {
          if (name === 'transactions' && state.trash.some(entry => String(entry.id) === id)) continue;
          if (name === 'trash' && state.transactions.some(entry => String(entry.id) === id)) continue;
          state[name].push(clone(row)); added++;
          if (id != null) ids.set(id, row);
        }
      }
    }
    for (const [name, fallback] of Object.entries(defaults)) {
      if (name === 'v2' || source[name] == null) continue;
      if (same(state[name], fallback)) { state[name] = clone(source[name]); added++; }
      else if (isObject(state[name]) && isObject(source[name])) {
        for (const [key, value] of Object.entries(source[name])) {
          if (!Object.hasOwn(state[name], key)) { state[name][key] = clone(value); added++; }
          else if (!same(state[name][key], value)) conflicts.push(name + '/' + key);
        }
      } else if (!same(state[name], source[name])) conflicts.push(name);
    }
    if (isObject(source.v2)) {
      for (const key of ['marginCents', 'weeklyCapCents', 'reserveCents', 'cycles', 'envelopes', 'trips', 'wishes']) {
        if (source.v2[key] == null) continue;
        if (!Object.hasOwn(state.v2, key)) { state.v2[key] = clone(source.v2[key]); added++; }
        else if (Array.isArray(source.v2[key]) && Array.isArray(state.v2[key])) {
          for (const row of source.v2[key]) {
            if (!isObject(row) || !safeId(row.id)) throw new Error('Registro de planejamento inválido.');
            const existing = state.v2[key].find(item => item.id === row.id);
            if (!existing) { state.v2[key].push(clone(row)); added++; }
            else if (!same(clean(existing), clean(row))) conflicts.push('v2/' + key + '/' + row.id);
          }
        } else if (!same(state.v2[key], source.v2[key])) conflicts.push('v2/' + key);
      }
    }
    return { state, added, conflicts };
  }
  return { clone, decode, encodeChanges, clean, same, verifyTree, safeId, mergeBackup, isObject };
});
