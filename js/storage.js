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
    if (Array.isArray(value)) {
      const items = value.map(clean);
      return items.some(entry => entry != null) ? items : null;
    }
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
    for (const name of ['initialBalance','monthlyGoal','savingsGoal','streakRecord']) {
      if (source[name] != null && (!['number','string'].includes(typeof source[name]) ||
        !Number.isFinite(Number(source[name])) || Math.abs(Number(source[name])) > 1e10))
        throw new Error('Valor inválido: ' + name);
    }
    for (const name of ['budgets','salary','partner','monthlyClosings','v2']) {
      if (source[name] != null && !isObject(source[name])) throw new Error('Objeto inválido: ' + name);
    }
    if (source.v2?.version != null && source.v2.version !== 1) throw new Error('Planejamento de versão incompatível.');
    const idFields = ['id', 'cardId', 'category', 'investmentId', 'txIdMe', 'txIdPartner', 'txIdJoint', 'groupId', 'acordoId'];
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
        if (row.owner && !['me', 'partner', 'shared', 'joint'].includes(row.owner)) throw new Error('Titular inválido.');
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
      for (const key of ['marginCents','weeklyCapCents','weeklyLivingCents','reserveCents','cycles','envelopes','trips','wishes','reconciliations','dueOverrides','joint','shortcuts']) {
        const data = source.v2[key];
        if (data == null) continue;
        if (key.endsWith('Cents') && (!Number.isSafeInteger(data) || data < 0 || data > 1e11))
          throw new Error('Valor de planejamento inválido.');
        if (key === 'joint') {
          if (!isObject(data) || typeof data.enabled !== 'boolean' || typeof data.name !== 'string' ||
            !Number.isSafeInteger(data.initialBalanceCents)) throw new Error('Conta conjunta inválida.');
        } else if (key === 'shortcuts') {
          if (!Array.isArray(data) || data.some(id=>!safeId(id))) throw new Error('Atalhos inválidos.');
        } else if (key === 'dueOverrides') {
          if (!isObject(data) || Object.entries(data).some(([id,date])=>!safeId(id) || !validDate(date))) throw new Error('Vencimentos inválidos.');
        } else if (!key.endsWith('Cents') && (!Array.isArray(data) || data.some(row => !isObject(row) || !safeId(row.id))))
          throw new Error('Registros de planejamento inválidos.');
        if (key === 'cycles' && data.some(row => !['me','partner','joint'].includes(row.owner) || !Number.isInteger(row.day) ||
          row.day < 1 || row.day > 31 || !Number.isSafeInteger(row.amountCents))) throw new Error('Ciclos inválidos.');
        if (key === 'envelopes' && data.some(row => !['monthly','weekly','cycle'].includes(row.period) || !safeId(row.category) ||
          !Number.isSafeInteger(row.amountCents) || row.amountCents <= 0 || (row.thresholds != null && !Array.isArray(row.thresholds))))
          throw new Error('Orçamentos inválidos.');
        if (key === 'trips' && data.some(row => row.items != null && (!Array.isArray(row.items) ||
          row.items.some(item=>!isObject(item)||!safeId(item.id)||!validDate(item.date)||!Number.isSafeInteger(item.amountCents)))))
          throw new Error('Despesas de viagem inválidas.');
        if (!Object.hasOwn(state.v2, key)) { state.v2[key] = clone(data); added++; }
        else if (Array.isArray(data) && Array.isArray(state.v2[key])) {
          for (const row of data) {
            const existing = state.v2[key].find(item => item.id === row.id);
            if (!existing) { state.v2[key].push(clone(row)); added++; }
            else if (!same(clean(existing), clean(row))) conflicts.push('v2/' + key + '/' + row.id);
          }
        } else if (!same(state.v2[key], data)) conflicts.push('v2/' + key);
      }
      const audit = [...(Array.isArray(source.v2.history) ? source.v2.history : []),
        ...(Array.isArray(source.v2.restoredHistory) ? source.v2.restoredHistory : [])];
      for (const row of audit) {
        if (!isObject(row) || !safeId(row.id) || typeof row.label !== 'string' || typeof row.at !== 'string') continue;
        if ([...(state.v2.history || []),...(state.v2.restoredHistory || [])].some(existing=>existing.id === row.id)) continue;
        state.v2.restoredHistory ||= [];
        state.v2.restoredHistory.push({ id:row.id,label:row.label,at:row.at,undoneAt:row.undoneAt,
          operationIds:(Array.isArray(row.operationIds) ? row.operationIds : []).filter(safeId) });
        added++;
      }
    }
    return { state, added, conflicts };
  }
  return { clone, decode, encodeChanges, clean, same, verifyTree, safeId, mergeBackup, isObject };
});
