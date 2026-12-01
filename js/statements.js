(function (root, factory) {
  if (typeof module !== 'undefined') module.exports = factory(require('./finance.js'));
  else root.NovaisStatements = factory(root.NovaisFinance);
})(globalThis, F => {
  function csvLines(text, delimiter) {
    const rows = [];
    let field = '', row = [], quoted = false;
    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      if (char === '"' && quoted && text[i + 1] === '"') { field += '"'; i++; }
      else if (char === '"') quoted = !quoted;
      else if (!quoted && char === delimiter) { row.push(field.trim()); field = ''; }
      else if (!quoted && char === '\n') { row.push(field.trim()); rows.push(row); row = []; field = ''; }
      else field += char;
    }
    if (quoted) throw new Error('Aspas não fechadas no CSV.');
    if (row.length || field.trim()) rows.push(row.concat(field.trim()));
    return rows;
  }
  const plain = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  function parse(text) {
    const source = text.replace(/^\uFEFF/, '').trim();
    const ofx = /<STMTTRN>/i.test(source);
    let rows;
    if (ofx) {
      const read = (block, name) => block.match(new RegExp('<' + name + '>([^<\\r\\n]+)', 'i'))?.[1].trim();
      rows = [...source.matchAll(/<STMTTRN>([\s\S]*?)<\/STMTTRN>/gi)].map(([, block]) => {
        const raw = read(block, 'DTPOSTED') || '';
        return [raw.slice(0,4) + '-' + raw.slice(4,6) + '-' + raw.slice(6,8),
          read(block, 'MEMO') || read(block, 'NAME') || 'Movimentação do extrato', read(block, 'TRNAMT') || ''];
      });
    } else {
      const delimiter = source.split('\n',1)[0].includes(';') ? ';' : ',';
      const data = csvLines(source, delimiter);
      const heads = (data.shift() || []).map(plain);
      const indexes = ['data','descricao','valor'].map(name => heads.indexOf(name));
      if (indexes.some(index => index < 0)) throw new Error('O CSV precisa ter os cabeçalhos data, descrição e valor.');
      rows = data.filter(row => row.some(Boolean)).map(row => indexes.map(index => row[index] || ''));
    }
    if (!rows.length || rows.length > 100) throw new Error('Use arquivos com 1 a 100 movimentações.');
    return rows.map(([date, desc, raw], index) => {
      if (/^\d{2}\/\d{2}\/\d{4}$/.test(date)) date = date.split('/').reverse().join('-');
      const amount = raw.replace(/^R\$\s*/, '');
      const decimal = amount.includes(',') ? amount.replace(/\./g,'').replace(',','.') : amount;
      if (!F.validDate(date) || !/^[+-]?\d+(\.\d{1,2})?$/.test(decimal) || !desc.trim() || /[<>]/.test(desc))
        throw new Error('Movimentação ' + (index + 1) + ' contém data, valor ou descrição inválida.');
      const amountCents = F.cents(decimal);
      if (!amountCents || Math.abs(amountCents) > 100000000000) throw new Error('Valor fora do intervalo na movimentação ' + (index + 1));
      return { date, desc: desc.slice(0, 180), amountCents };
    });
  }
  return { parse };
});
