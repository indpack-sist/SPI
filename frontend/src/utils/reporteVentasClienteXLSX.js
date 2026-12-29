import ExcelJS from 'exceljs';

const toNum = (v, def = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
};

const normUnidad = (u) => {
  const s = String(u || 'UND').trim().toUpperCase();
  if (s === 'MILLAR' || s === 'MLL' || s === '0 MIL') return 'MIL';
  if (s === 'UNIDAD') return 'UNIDAD';
  return s || 'UND';
};

const normMoneda = (m) => (String(m || 'PEN').trim().toUpperCase() === 'USD' ? 'USD' : 'PEN');

const colToLetter = (colNum) => {
  let n = Math.max(1, Number(colNum) || 1);
  let res = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    res = String.fromCharCode(65 + rem) + res;
    n = Math.floor((n - 1) / 26);
  }
  return res;
};

const normalizarEstadoOV = (raw) => {
  const s = String(raw || '').trim();
  if (!s) return 'En Espera';
  const low = s.toLowerCase();
  if (low === 'despachada' || low === 'despachado') return 'Despachada';
  if (low === 'entregada' || low === 'entregado') return 'Entregada';
  if (low === 'despacho parcial' || low === 'parcial') return 'Despacho Parcial';
  if (low === 'atendido por producción' || low === 'atendido por produccion') {
    return 'Atendido por Producción';
  }
  if (low === 'en proceso') return 'En Proceso';
  if (low === 'en espera') return 'En Espera';
  if (low === 'pendiente') return 'Pendiente';
  if (low === 'cancelada' || low === 'anulado' || low === 'anulada') return 'Cancelada';
  return s;
};

const clasificarEstado3 = (estado) => {
  if (estado === 'Despachada' || estado === 'Entregada') return 'DESPACHADOS';
  if (estado === 'Despacho Parcial') return 'DESPACHO PARCIAL';
  return 'PENDIENTES';
};

const setValoresFila = (row, valores = []) => {
  if (!row || !Array.isArray(valores)) return;
  valores.forEach((val, idx) => {
    const cell = row.getCell(idx + 1);
    if (cell) cell.value = val === undefined ? '' : val;
  });
};

const aplicarAnchos = (ws, anchos = []) => {
  anchos.forEach((width, idx) => {
    const col = ws.getColumn(idx + 1);
    if (col) col.width = width;
  });
};

const resolverDespachoPorEstadoOV = (item) => {
  const safeItem = item && typeof item === 'object' ? item : {};
  const cantOV = Math.max(0, toNum(safeItem.cantidad));
  const rawEstado =
    safeItem.estado_ov ??
    safeItem.estadoOV ??
    safeItem.estado ??
    safeItem.estado_despacho ??
    'En Espera';
  const estado = normalizarEstadoOV(rawEstado);

  if (estado === 'Despachada' || estado === 'Entregada') {
    return {
      cantOV,
      despachada: cantOV,
      pendiente: 0,
      estado,
      avance: cantOV > 0 ? 1 : 0
    };
  }

  const tieneCampoDesp =
    safeItem.cantidad_despachada != null && safeItem.cantidad_despachada !== '';
  let despachada = tieneCampoDesp ? Math.max(0, toNum(safeItem.cantidad_despachada)) : 0;
  if (despachada > cantOV) despachada = cantOV;

  let pendiente =
    safeItem.saldo_pendiente != null && safeItem.saldo_pendiente !== ''
      ? Math.max(0, toNum(safeItem.saldo_pendiente))
      : Math.max(0, cantOV - despachada);

  if (estado === 'Despacho Parcial' && pendiente <= 0.0001 && cantOV > 0) {
    despachada = cantOV;
    pendiente = 0;
  } else if (
    (estado === 'Pendiente' || estado === 'En Espera' || estado === 'En Proceso') &&
    !tieneCampoDesp
  ) {
    despachada = 0;
    pendiente = cantOV;
  }

  const avance = cantOV > 0 ? Math.min(1, Math.max(0, despachada / cantOV)) : 0;
  return { cantOV, despachada, pendiente, estado, avance };
};

const estiloBanner = (ws, colFin, titulo, subtitulo = '') => {
  const endCol = typeof colFin === 'number' ? colToLetter(colFin) : String(colFin || 'L');
  ws.mergeCells(`A1:${endCol}1`);
  const c1 = ws.getCell('A1');
  c1.value = titulo;
  c1.font = { name: 'Calibri', bold: true, size: 15, color: { argb: 'FFFFFFFF' } };
  c1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  c1.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 30;

  if (subtitulo) {
    ws.mergeCells(`A2:${endCol}2`);
    const c2 = ws.getCell('A2');
    c2.value = subtitulo;
    c2.font = { name: 'Calibri', italic: true, size: 10, color: { argb: 'FF334155' } };
    c2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    c2.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws.getRow(2).height = 20;
  }
};

const estiloCabecera = (row, bg = '0F172A', fg = 'FFFFFF', height = 24) => {
  row.height = height;
  row.eachCell({ includeEmpty: false }, (cell) => {
    cell.font = { name: 'Calibri', bold: true, size: 10, color: { argb: `FF${fg}` } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${bg}` } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'medium', color: { argb: 'FF0F172A' } },
      left: { style: 'thin', color: { argb: 'FF334155' } },
      right: { style: 'thin', color: { argb: 'FF334155' } }
    };
  });
};

const estiloSubtotal = (row, bg = 'F1F5F9') => {
  row.height = 22;
  row.eachCell({ includeEmpty: true }, (cell) => {
    cell.font = { name: 'Calibri', bold: true, size: 10, color: { argb: 'FF0F172A' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${bg}` } };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF94A3B8' } },
      bottom: { style: 'thin', color: { argb: 'FF0F172A' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } }
    };
  });
};

const estiloTotalGeneral = (row, bg = 'CBD5E1') => {
  row.height = 25;
  row.eachCell({ includeEmpty: true }, (cell) => {
    cell.font = { name: 'Calibri', bold: true, size: 11, color: { argb: 'FF0F172A' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${bg}` } };
    cell.border = {
      top: { style: 'medium', color: { argb: 'FF0F172A' } },
      bottom: { style: 'double', color: { argb: 'FF0F172A' } },
      left: { style: 'thin', color: { argb: 'FF64748B' } },
      right: { style: 'thin', color: { argb: 'FF64748B' } }
    };
  });
};

const aplicarBordesSuaves = (ws, rIni, rFin, cols) => {
  for (let r = rIni; r <= rFin; r++) {
    const row = ws.getRow(r);
    for (let c = 1; c <= cols; c++) {
      const cell = row.getCell(c);
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFF1F5F9' } },
        right: { style: 'thin', color: { argb: 'FFF1F5F9' } }
      };
    }
  }
};

const pintarEstado = (cell, estado) => {
  cell.alignment = { vertical: 'middle', horizontal: 'center' };
  if (estado === 'Despachada' || estado === 'Entregada' || estado === 'DESPACHADOS') {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
    cell.font = { name: 'Calibri', bold: true, size: 10, color: { argb: 'FF166534' } };
  } else if (estado === 'Despacho Parcial' || estado === 'DESPACHO PARCIAL') {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
    cell.font = { name: 'Calibri', bold: true, size: 10, color: { argb: 'FF92400E' } };
  } else {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
    cell.font = { name: 'Calibri', bold: true, size: 10, color: { argb: 'FF991B1B' } };
  }
};

const formatearFechaCorta = (rawFecha) => {
  const iso = String(rawFecha || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || 'Sin fecha';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
};

const descargarLibro = async (wb, nombreBase) => {
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `${nombreBase}_${stamp}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
};

const construirJerarquiaEmpresaProducto = (filas = []) => {
  const empresas = new Map();
  for (const item of filas) {
    if (!item || typeof item !== 'object') continue;
    const empresa = String(item.cliente || item.razon_social || 'SIN CLIENTE').trim() || 'SIN CLIENTE';
    const codigo = String(item.codigo || '').trim() || 'SIN-COD';
    const producto = String(item.producto || 'Sin nombre').trim();
    const unidad = normUnidad(item.unidad);
    const mon = normMoneda(item.moneda);
    const total = toNum(item.total);
    const pUnit = toNum(item.precioUnitario ?? item.precio_unitario);
    const d = resolverDespachoPorEstadoOV(item);

    if (!empresas.has(empresa)) empresas.set(empresa, { empresa, productos: new Map() });
    const emp = empresas.get(empresa);
    const pKey = `${producto}__${unidad}`;
    if (!emp.productos.has(pKey)) emp.productos.set(pKey, { codigo, producto, unidad, items: [] });
    emp.productos.get(pKey).items.push({ ...item, empresa, codigo, producto, unidad, mon, total, pUnit, despacho: d });
  }
  return Array.from(empresas.values())
    .sort((a, b) => a.empresa.localeCompare(b.empresa, 'es'))
    .map((emp) => ({
      empresa: emp.empresa,
      productos: Array.from(emp.productos.values()).sort((a, b) =>
        a.producto.localeCompare(b.producto, 'es')
      )
    }));
};

export async function exportarReporteClienteExcel({
  clienteNombre = 'TODOS LOS CLIENTES',
  productoNombre = '',
  productoCodigo = '',
  fechaInicio = '',
  fechaFin = '',
  agrupacion = 'orden',
  detalleOrdenes = []
} = {}) {
  const filasSeguras = Array.isArray(detalleOrdenes) ? detalleOrdenes : [];
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SPI';

  const ws = wb.addWorksheet('Filtro por Empresa y Producto');
  ws.views = [{ state: 'frozen', ySplit: 5 }];
  estiloBanner(
    ws,
    'L',
    'Reporte de Ventas y Despachos — Separado por Empresa y Producto',
    `Cliente: ${clienteNombre}  |  Producto: ${productoNombre || 'Todos'}  |  Periodo: ${fechaInicio || '-'} a ${fechaFin || '-'}`
  );

  const hRow = ws.getRow(5);
  setValoresFila(hRow, [
    'Empresa', 'Código', 'Producto', 'Orden', 'Fecha', 'Unidad',
    'Cant. OV', 'Despachado', 'Pendiente', 'Precio Unit.', 'Total', 'Estado OV'
  ]);
  estiloCabecera(hRow, '0F172A', 'FFFFFF', 24);
  ws.autoFilter = 'A5:L5';

  const jerarquia = construirJerarquiaEmpresaProducto(filasSeguras);
  let rIdx = 6;
  const subtotalEmpRows = [];

  for (const emp of jerarquia) {
    const empStart = rIdx;
    const subtotalProdRows = [];
    for (const prod of emp.productos) {
      const pStart = rIdx;
      for (const it of prod.items) {
        const row = ws.getRow(rIdx);
        setValoresFila(row, [
          emp.empresa, prod.codigo, prod.producto,
          agrupacion === 'producto' ? 'Consolidado' : it.nroOrden || it.nro_orden || '-',
          agrupacion === 'producto' ? '-' : formatearFechaCorta(it.fecha),
          prod.unidad, it.despacho.cantOV, it.despacho.despachada, it.despacho.pendiente,
          it.pUnit, it.total, it.despacho.estado
        ]);
        [7, 8, 9].forEach((c) => (row.getCell(c).numFmt = '#,##0'));
        row.getCell(10).numFmt = it.mon === 'USD' ? '$#,##0.00' : 'S/ #,##0.00';
        row.getCell(11).numFmt = it.mon === 'USD' ? '$#,##0.00' : 'S/ #,##0.00';
        pintarEstado(row.getCell(12), it.despacho.estado);
        rIdx++;
      }
      const pEnd = Math.max(pStart, rIdx - 1);
      const subP = ws.getRow(rIdx);
      setValoresFila(subP, [
        emp.empresa, prod.codigo, `Subtotal · ${prod.producto}`, '', '', prod.unidad,
        { formula: `SUM(G${pStart}:G${pEnd})` },
        { formula: `SUM(H${pStart}:H${pEnd})` },
        { formula: `SUM(I${pStart}:I${pEnd})` },
        '',
        { formula: `SUM(K${pStart}:K${pEnd})` },
        { formula: `IF(I${rIdx}<=0.0001,"Despachada",IF(H${rIdx}>0,"Despacho Parcial","Pendiente"))` }
      ]);
      [7, 8, 9].forEach((c) => (subP.getCell(c).numFmt = '#,##0'));
      subP.getCell(11).numFmt = 'S/ #,##0.00';
      estiloSubtotal(subP, 'F8FAFC');
      subtotalProdRows.push(rIdx);
      rIdx++;
    }

    const subE = ws.getRow(rIdx);
    setValoresFila(subE, [
      `TOTAL EMPRESA · ${emp.empresa}`, '', `${emp.productos.length} producto(s)`, '', '', '',
      subtotalProdRows.length ? { formula: `SUM(${subtotalProdRows.map((n) => `G${n}`).join(',')})` } : 0,
      subtotalProdRows.length ? { formula: `SUM(${subtotalProdRows.map((n) => `H${n}`).join(',')})` } : 0,
      subtotalProdRows.length ? { formula: `SUM(${subtotalProdRows.map((n) => `I${n}`).join(',')})` } : 0,
      '',
      subtotalProdRows.length ? { formula: `SUM(${subtotalProdRows.map((n) => `K${n}`).join(',')})` } : 0,
      { formula: `IF(I${rIdx}<=0.0001,"Despachada",IF(H${rIdx}>0,"Despacho Parcial","Pendiente"))` }
    ]);
    [7, 8, 9].forEach((c) => (subE.getCell(c).numFmt = '#,##0'));
    subE.getCell(11).numFmt = 'S/ #,##0.00';
    estiloSubtotal(subE, 'E2E8F0');
    subtotalEmpRows.push(rIdx);
    aplicarBordesSuaves(ws, empStart, rIdx, 12);
    rIdx += 2;
  }

  const rTot = ws.getRow(rIdx);
  setValoresFila(rTot, [
    'TOTAL GENERAL', '', '', '', '', '',
    subtotalEmpRows.length ? { formula: `SUM(${subtotalEmpRows.map((n) => `G${n}`).join(',')})` } : 0,
    subtotalEmpRows.length ? { formula: `SUM(${subtotalEmpRows.map((n) => `H${n}`).join(',')})` } : 0,
    subtotalEmpRows.length ? { formula: `SUM(${subtotalEmpRows.map((n) => `I${n}`).join(',')})` } : 0,
    '',
    subtotalEmpRows.length ? { formula: `SUM(${subtotalEmpRows.map((n) => `K${n}`).join(',')})` } : 0,
    { formula: `IF(I${rIdx}<=0.0001,"Despachada","Con Pendientes / Parcial")` }
  ]);
  [7, 8, 9].forEach((c) => (rTot.getCell(c).numFmt = '#,##0'));
  rTot.getCell(11).numFmt = 'S/ #,##0.00';
  estiloTotalGeneral(rTot, 'CBD5E1');
  aplicarAnchos(ws, [28, 14, 34, 16, 12, 10, 12, 12, 12, 13, 16, 20]);
  await descargarLibro(wb, 'Reporte_Ventas_Empresa_Producto');
}

export async function exportarInformeDetalladoExcel({
  clienteNombre = 'TODOS LOS CLIENTES',
  clientesCount = 0,
  productosCount = 0,
  fechaInicio = '',
  fechaFin = '',
  tipoCambio = 3.765,
  detalleOrdenes = []
} = {}) {
  const filasSeguras = Array.isArray(detalleOrdenes) ? detalleOrdenes : [];
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SPI';
  const tc = toNum(tipoCambio, 3.765);
  const esMulti = clientesCount >= 2 || productosCount >= 2;

  const grupos3 = {
    DESPACHADOS: { titulo: 'DESPACHADOS', color: '166534', bg: 'DCFCE7', items: [] },
    'DESPACHO PARCIAL': { titulo: 'DESPACHO PARCIAL', color: '92400E', bg: 'FEF3C7', items: [] },
    PENDIENTES: { titulo: 'PENDIENTES', color: '991B1B', bg: 'FEE2E2', items: [] }
  };

  let totDesp = 0;
  let totPend = 0;
  let totPEN = 0;
  let totUSD = 0;

  const filasEnriquecidas = filasSeguras.map((item) => {
    const safe = item && typeof item === 'object' ? item : {};
    const empresa = String(safe.cliente || safe.razon_social || 'SIN CLIENTE').trim() || 'SIN CLIENTE';
    const codigo = String(safe.codigo || '').trim() || 'SIN-COD';
    const producto = String(safe.producto || 'Sin nombre').trim();
    const unidad = normUnidad(safe.unidad);
    const mon = normMoneda(safe.moneda);
    const total = toNum(safe.total);
    const pUnit = toNum(safe.precioUnitario ?? safe.precio_unitario);
    const d = resolverDespachoPorEstadoOV(safe);
    const eqPen = mon === 'USD' ? total * tc : total;

    totDesp += d.despachada;
    totPend += d.pendiente;
    if (mon === 'USD') totUSD += total;
    else totPEN += total;

    const enriched = { ...safe, empresa, codigo, producto, unidad, mon, total, eqPen, pUnit, despacho: d };
    grupos3[clasificarEstado3(d.estado)].items.push(enriched);
    return enriched;
  });

  // =========================================================
  // HOJA 1: Detalle Empresa-Producto
  // =========================================================
  const ws1 = wb.addWorksheet('Detalle Empresa-Producto');
  ws1.views = [{ state: 'frozen', ySplit: 4 }];
  estiloBanner(
    ws1,
    'M',
    'Reporte de Ventas y Despacho — Separado por Empresa y Producto',
    `Clientes: ${clienteNombre} (${esMulti ? `${clientesCount} clientes / ${productosCount} productos` : 'Detalle directo'})  |  Periodo: ${fechaInicio || '-'} a ${fechaFin || '-'}  |  TC: ${tc.toFixed(3)}`
  );
  const h1 = ws1.getRow(4);
  setValoresFila(h1, ['Empresa', 'Código', 'Producto', 'Orden', 'Fecha', 'Unidad', 'Moneda', 'Cant. OV', 'Despachado', 'Pendiente', 'Estado OV', 'Total PEN', 'Total USD']);
  estiloCabecera(h1, '0F172A', 'FFFFFF', 24);
  ws1.autoFilter = 'A4:M4';

  const jerarquia = construirJerarquiaEmpresaProducto(filasSeguras);
  let r1 = 5;
  const empTotRows = [];
  for (const emp of jerarquia) {
    const prodTotRows = [];
    for (const prod of emp.productos) {
      const pStart = r1;
      for (const it of prod.items) {
        const row = ws1.getRow(r1);
        setValoresFila(row, [
          emp.empresa, prod.codigo, prod.producto, it.nroOrden || it.nro_orden || '-',
          formatearFechaCorta(it.fecha), prod.unidad, it.mon,
          it.despacho.cantOV, it.despacho.despachada, it.despacho.pendiente, it.despacho.estado,
          it.mon === 'PEN' ? it.total : 0, it.mon === 'USD' ? it.total : 0
        ]);
        [8, 9, 10].forEach((c) => (row.getCell(c).numFmt = '#,##0'));
        row.getCell(12).numFmt = 'S/ #,##0.00';
        row.getCell(13).numFmt = '$#,##0.00';
        pintarEstado(row.getCell(11), it.despacho.estado);
        r1++;
      }
      const pEnd = Math.max(pStart, r1 - 1);
      const subP = ws1.getRow(r1);
      setValoresFila(subP, [
        emp.empresa, prod.codigo, `Subtotal · ${prod.producto}`, '', '', prod.unidad, '',
        { formula: `SUM(H${pStart}:H${pEnd})` }, { formula: `SUM(I${pStart}:I${pEnd})` }, { formula: `SUM(J${pStart}:J${pEnd})` },
        { formula: `IF(J${r1}<=0.0001,"Despachada",IF(I${r1}>0,"Despacho Parcial","Pendiente"))` },
        { formula: `SUM(L${pStart}:L${pEnd})` }, { formula: `SUM(M${pStart}:M${pEnd})` }
      ]);
      [8, 9, 10].forEach((c) => (subP.getCell(c).numFmt = '#,##0'));
      subP.getCell(12).numFmt = 'S/ #,##0.00';
      subP.getCell(13).numFmt = '$#,##0.00';
      estiloSubtotal(subP, 'F8FAFC');
      prodTotRows.push(r1);
      r1++;
    }
    const subE = ws1.getRow(r1);
    setValoresFila(subE, [
      `TOTAL EMPRESA · ${emp.empresa}`, '', `${emp.productos.length} producto(s)`, '', '', '', '',
      prodTotRows.length ? { formula: `SUM(${prodTotRows.map((n) => `H${n}`).join(',')})` } : 0,
      prodTotRows.length ? { formula: `SUM(${prodTotRows.map((n) => `I${n}`).join(',')})` } : 0,
      prodTotRows.length ? { formula: `SUM(${prodTotRows.map((n) => `J${n}`).join(',')})` } : 0,
      { formula: `IF(J${r1}<=0.0001,"Despachada",IF(I${r1}>0,"Despacho Parcial","Pendiente"))` },
      prodTotRows.length ? { formula: `SUM(${prodTotRows.map((n) => `L${n}`).join(',')})` } : 0,
      prodTotRows.length ? { formula: `SUM(${prodTotRows.map((n) => `M${n}`).join(',')})` } : 0
    ]);
    [8, 9, 10].forEach((c) => (subE.getCell(c).numFmt = '#,##0'));
    subE.getCell(12).numFmt = 'S/ #,##0.00';
    subE.getCell(13).numFmt = '$#,##0.00';
    estiloSubtotal(subE, 'E2E8F0');
    empTotRows.push(r1);
    r1 += 2;
  }
  const rTot1 = ws1.getRow(r1);
  setValoresFila(rTot1, [
    'TOTAL GENERAL', '', '', '', '', '', '',
    empTotRows.length ? { formula: `SUM(${empTotRows.map((n) => `H${n}`).join(',')})` } : 0,
    empTotRows.length ? { formula: `SUM(${empTotRows.map((n) => `I${n}`).join(',')})` } : 0,
    empTotRows.length ? { formula: `SUM(${empTotRows.map((n) => `J${n}`).join(',')})` } : 0,
    { formula: `IF(J${r1}<=0.0001,"Despachada","Con Pendientes / Parcial")` },
    empTotRows.length ? { formula: `SUM(${empTotRows.map((n) => `L${n}`).join(',')})` } : 0,
    empTotRows.length ? { formula: `SUM(${empTotRows.map((n) => `M${n}`).join(',')})` } : 0
  ]);
  [8, 9, 10].forEach((c) => (rTot1.getCell(c).numFmt = '#,##0'));
  rTot1.getCell(12).numFmt = 'S/ #,##0.00';
  rTot1.getCell(13).numFmt = '$#,##0.00';
  estiloTotalGeneral(rTot1, 'CBD5E1');
  aplicarAnchos(ws1, [28, 14, 34, 15, 12, 10, 9, 12, 12, 12, 18, 15, 15]);

  // =========================================================
  // HOJA 2: Línea de Tiempo Horizontal (Empresa -> Producto + Montos)
  // =========================================================
  const ws2 = wb.addWorksheet('Línea de Tiempo Fecha');
  ws2.views = [{ state: 'frozen', ySplit: 4 }];
  estiloBanner(
    ws2,
    'J',
    'Reporte de Línea de Tiempo Horizontal — Despachos, Parciales, Pendientes y Montos',
    'Separado por Empresa y Producto · Cronología horizontal con dinero junto a cada hito'
  );

  const h2 = ws2.getRow(4);
  setValoresFila(h2, [
    'Empresa', 'Producto', 'Orden', 'Estado', 'Línea Horizontal (Fechas)',
    'Cant. OV', 'Despachado', 'Pendiente', 'Monto PEN', 'Monto USD'
  ]);
  estiloCabecera(h2, '0F172A', 'FFFFFF', 24);

  let r2 = 5;
  const empTimeRows = [];

  for (const emp of jerarquia) {
    const prodTimeRows = [];
    for (const prod of emp.productos) {
      const pStart = r2;
      const ordenados = [...prod.items].sort((a, b) =>
        String(a.fecha || '').localeCompare(String(b.fecha || ''))
      );
      for (const it of ordenados) {
        const fTxt = formatearFechaCorta(it.fecha);
        const montoTxt = it.mon === 'USD' ? `$${it.total.toFixed(2)}` : `S/ ${it.total.toFixed(2)}`;
        const tag = clasificarEstado3(it.despacho.estado);
        const icono = tag === 'DESPACHADOS' ? '●' : tag === 'DESPACHO PARCIAL' ? '◐' : '○';
        const row = ws2.getRow(r2);
        setValoresFila(row, [
          emp.empresa,
          prod.producto,
          it.nroOrden || it.nro_orden || '-',
          it.despacho.estado,
          `── ${icono} ${fTxt} (${montoTxt}) ──▶`,
          it.despacho.cantOV,
          it.despacho.despachada,
          it.despacho.pendiente,
          it.mon === 'PEN' ? it.total : 0,
          it.mon === 'USD' ? it.total : 0
        ]);
        row.getCell(5).font = { name: 'Consolas', size: 9, color: { argb: 'FF0F172A' } };
        [6, 7, 8].forEach((c) => (row.getCell(c).numFmt = '#,##0'));
        row.getCell(9).numFmt = 'S/ #,##0.00';
        row.getCell(10).numFmt = '$#,##0.00';
        pintarEstado(row.getCell(4), it.despacho.estado);
        r2++;
      }
      const pEnd = Math.max(pStart, r2 - 1);
      const subP = ws2.getRow(r2);
      setValoresFila(subP, [
        emp.empresa, `Subtotal · ${prod.producto}`, '', '', `${ordenados.length} hitos`,
        { formula: `SUM(F${pStart}:F${pEnd})` },
        { formula: `SUM(G${pStart}:G${pEnd})` },
        { formula: `SUM(H${pStart}:H${pEnd})` },
        { formula: `SUM(I${pStart}:I${pEnd})` },
        { formula: `SUM(J${pStart}:J${pEnd})` }
      ]);
      [6, 7, 8].forEach((c) => (subP.getCell(c).numFmt = '#,##0'));
      subP.getCell(9).numFmt = 'S/ #,##0.00';
      subP.getCell(10).numFmt = '$#,##0.00';
      estiloSubtotal(subP, 'F8FAFC');
      prodTimeRows.push(r2);
      r2++;
    }
    const subE = ws2.getRow(r2);
    setValoresFila(subE, [
      `TOTAL EMPRESA · ${emp.empresa}`, `${emp.productos.length} producto(s)`, '', '', '',
      prodTimeRows.length ? { formula: `SUM(${prodTimeRows.map((n) => `F${n}`).join(',')})` } : 0,
      prodTimeRows.length ? { formula: `SUM(${prodTimeRows.map((n) => `G${n}`).join(',')})` } : 0,
      prodTimeRows.length ? { formula: `SUM(${prodTimeRows.map((n) => `H${n}`).join(',')})` } : 0,
      prodTimeRows.length ? { formula: `SUM(${prodTimeRows.map((n) => `I${n}`).join(',')})` } : 0,
      prodTimeRows.length ? { formula: `SUM(${prodTimeRows.map((n) => `J${n}`).join(',')})` } : 0
    ]);
    [6, 7, 8].forEach((c) => (subE.getCell(c).numFmt = '#,##0'));
    subE.getCell(9).numFmt = 'S/ #,##0.00';
    subE.getCell(10).numFmt = '$#,##0.00';
    estiloSubtotal(subE, 'E2E8F0');
    empTimeRows.push(r2);
    r2 += 2;
  }

  const rTot2 = ws2.getRow(r2);
  setValoresFila(rTot2, [
    'TOTAL GENERAL', '', '', '', '',
    empTimeRows.length ? { formula: `SUM(${empTimeRows.map((n) => `F${n}`).join(',')})` } : 0,
    empTimeRows.length ? { formula: `SUM(${empTimeRows.map((n) => `G${n}`).join(',')})` } : 0,
    empTimeRows.length ? { formula: `SUM(${empTimeRows.map((n) => `H${n}`).join(',')})` } : 0,
    empTimeRows.length ? { formula: `SUM(${empTimeRows.map((n) => `I${n}`).join(',')})` } : 0,
    empTimeRows.length ? { formula: `SUM(${empTimeRows.map((n) => `J${n}`).join(',')})` } : 0
  ]);
  [6, 7, 8].forEach((c) => (rTot2.getCell(c).numFmt = '#,##0'));
  rTot2.getCell(9).numFmt = 'S/ #,##0.00';
  rTot2.getCell(10).numFmt = '$#,##0.00';
  estiloTotalGeneral(rTot2, 'CBD5E1');
  aplicarAnchos(ws2, [26, 32, 15, 18, 36, 12, 12, 12, 15, 15]);

  // =========================================================
  // HOJA 3: 3 Recuadros Separados por Empresa y Producto
  // =========================================================
  const ws3 = wb.addWorksheet('Pendientes y Parciales');
  ws3.views = [{ state: 'frozen', ySplit: 4 }];
  estiloBanner(
    ws3,
    'L',
    'Reporte de Estado de Órdenes — Despachados, Parciales y Pendientes',
    `Separado por Empresa y Producto · Total Equiv. PEN: S/ ${(totPEN + totUSD * tc).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} · Despachado: ${totDesp.toLocaleString('es-PE')} · Pendiente: ${totPend.toLocaleString('es-PE')}`
  );

  let r3 = 4;
  const orden3 = ['DESPACHADOS', 'DESPACHO PARCIAL', 'PENDIENTES'];
  const totRows3 = [];

  for (const key of orden3) {
    const g = grupos3[key];
    ws3.mergeCells(`A${r3}:L${r3}`);
    const tCell = ws3.getCell(`A${r3}`);
    tCell.value = `${g.titulo} (${g.items.length} registros)`;
    tCell.font = { name: 'Calibri', bold: true, size: 11, color: { argb: `FF${g.color}` } };
    tCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${g.bg}` } };
    tCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws3.getRow(r3).height = 24;

    const hRow = ws3.getRow(r3 + 1);
    setValoresFila(hRow, [
      'Empresa', 'Código', 'Producto', 'Orden', 'Fecha', 'Unidad',
      'Cant. OV', 'Despachado', 'Saldo Pend.', 'Monto PEN', 'Monto USD', 'Estado OV'
    ]);
    estiloCabecera(hRow, g.color, 'FFFFFF', 22);

    let r = r3 + 2;
    const jerG = construirJerarquiaEmpresaProducto(g.items);
    const empBlockTotals = [];

    for (const emp of jerG) {
      const prodBlockTotals = [];
      for (const prod of emp.productos) {
        const pStart = r;
        for (const it of prod.items) {
          const row = ws3.getRow(r);
          setValoresFila(row, [
            emp.empresa, prod.codigo, prod.producto, it.nroOrden || it.nro_orden || '-',
            formatearFechaCorta(it.fecha), prod.unidad,
            it.despacho.cantOV, it.despacho.despachada, it.despacho.pendiente,
            it.mon === 'PEN' ? it.total : 0, it.mon === 'USD' ? it.total : 0, it.despacho.estado
          ]);
          [7, 8, 9].forEach((c) => (row.getCell(c).numFmt = '#,##0'));
          row.getCell(10).numFmt = 'S/ #,##0.00';
          row.getCell(11).numFmt = '$#,##0.00';
          pintarEstado(row.getCell(12), it.despacho.estado);
          r++;
        }
        const pEnd = Math.max(pStart, r - 1);
        const subP = ws3.getRow(r);
        setValoresFila(subP, [
          emp.empresa, prod.codigo, `Subtotal · ${prod.producto}`, '', '', prod.unidad,
          { formula: `SUM(G${pStart}:G${pEnd})` },
          { formula: `SUM(H${pStart}:H${pEnd})` },
          { formula: `SUM(I${pStart}:I${pEnd})` },
          { formula: `SUM(J${pStart}:J${pEnd})` },
          { formula: `SUM(K${pStart}:K${pEnd})` },
          g.titulo
        ]);
        [7, 8, 9].forEach((c) => (subP.getCell(c).numFmt = '#,##0'));
        subP.getCell(10).numFmt = 'S/ #,##0.00';
        subP.getCell(11).numFmt = '$#,##0.00';
        estiloSubtotal(subP, 'F8FAFC');
        prodBlockTotals.push(r);
        r++;
      }
      const subE = ws3.getRow(r);
      setValoresFila(subE, [
        `TOTAL EMPRESA · ${emp.empresa}`, '', `${emp.productos.length} producto(s)`, '', '', '',
        prodBlockTotals.length ? { formula: `SUM(${prodBlockTotals.map((n) => `G${n}`).join(',')})` } : 0,
        prodBlockTotals.length ? { formula: `SUM(${prodBlockTotals.map((n) => `H${n}`).join(',')})` } : 0,
        prodBlockTotals.length ? { formula: `SUM(${prodBlockTotals.map((n) => `I${n}`).join(',')})` } : 0,
        prodBlockTotals.length ? { formula: `SUM(${prodBlockTotals.map((n) => `J${n}`).join(',')})` } : 0,
        prodBlockTotals.length ? { formula: `SUM(${prodBlockTotals.map((n) => `K${n}`).join(',')})` } : 0,
        g.titulo
      ]);
      [7, 8, 9].forEach((c) => (subE.getCell(c).numFmt = '#,##0'));
      subE.getCell(10).numFmt = 'S/ #,##0.00';
      subE.getCell(11).numFmt = '$#,##0.00';
      estiloSubtotal(subE, 'E2E8F0');
      empBlockTotals.push(r);
      r++;
    }

    aplicarBordesSuaves(ws3, r3 + 2, Math.max(r3 + 2, r - 1), 12);
    const totRow = ws3.getRow(r);
    setValoresFila(totRow, [
      `TOTAL ${g.titulo}`, '', '', '', '', '',
      empBlockTotals.length ? { formula: `SUM(${empBlockTotals.map((n) => `G${n}`).join(',')})` } : 0,
      empBlockTotals.length ? { formula: `SUM(${empBlockTotals.map((n) => `H${n}`).join(',')})` } : 0,
      empBlockTotals.length ? { formula: `SUM(${empBlockTotals.map((n) => `I${n}`).join(',')})` } : 0,
      empBlockTotals.length ? { formula: `SUM(${empBlockTotals.map((n) => `J${n}`).join(',')})` } : 0,
      empBlockTotals.length ? { formula: `SUM(${empBlockTotals.map((n) => `K${n}`).join(',')})` } : 0,
      g.titulo
    ]);
    [7, 8, 9].forEach((c) => (totRow.getCell(c).numFmt = '#,##0'));
    totRow.getCell(10).numFmt = 'S/ #,##0.00';
    totRow.getCell(11).numFmt = '$#,##0.00';
    estiloSubtotal(totRow, g.bg);
    totRows3.push(r);
    r3 = r + 2;
  }

  const rTot3 = ws3.getRow(r3);
  setValoresFila(rTot3, [
    'TOTAL GENERAL 3 ESTADOS', '', '', '', '', '',
    { formula: `SUM(${totRows3.map((n) => `G${n}`).join(',')})` },
    { formula: `SUM(${totRows3.map((n) => `H${n}`).join(',')})` },
    { formula: `SUM(${totRows3.map((n) => `I${n}`).join(',')})` },
    { formula: `SUM(${totRows3.map((n) => `J${n}`).join(',')})` },
    { formula: `SUM(${totRows3.map((n) => `K${n}`).join(',')})` },
    'CONSOLIDADO'
  ]);
  [7, 8, 9].forEach((c) => (rTot3.getCell(c).numFmt = '#,##0'));
  rTot3.getCell(10).numFmt = 'S/ #,##0.00';
  rTot3.getCell(11).numFmt = '$#,##0.00';
  estiloTotalGeneral(rTot3, 'CBD5E1');
  aplicarAnchos(ws3, [28, 14, 34, 15, 12, 10, 12, 12, 12, 15, 15, 20]);

  await descargarLibro(wb, 'Reporte_Ventas_Despacho');
}