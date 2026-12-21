import ExcelJS from 'exceljs';
import { saveAs } from 'file-saver';

function crearGraficoBarrasPNG(items) {
  if (typeof document === 'undefined' || !items.length) return null;

  const top = items.slice(0, 8);
  const canvas = document.createElement('canvas');
  canvas.width = 920;
  canvas.height = 340;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 16px Arial, sans-serif';
  ctx.fillText('Top Productos por Cantidad (Reporte Filtrado)', 24, 34);

  const padLeft = 24;
  const padRight = 24;
  const baseY = 275;
  const maxBarH = 190;
  const chartW = canvas.width - padLeft - padRight;
  const slotW = chartW / top.length;
  const barW = Math.min(68, slotW * 0.62);
  const maxVal = Math.max(...top.map((d) => d.cantidad), 1);

  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padLeft, baseY);
  ctx.lineTo(canvas.width - padRight, baseY);
  ctx.stroke();

  top.forEach((item, i) => {
    const h = (item.cantidad / maxVal) * maxBarH;
    const x = padLeft + i * slotW + (slotW - barW) / 2;
    const y = baseY - h;

    ctx.fillStyle = '#1D4ED8';
    ctx.fillRect(x, y, barW, h);

    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 12px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(Number(item.cantidad).toLocaleString(), x + barW / 2, y - 6);

    ctx.fillStyle = '#475569';
    ctx.font = '11px Arial, sans-serif';
    const label = String(item.codigo || item.producto || '').slice(0, 12);
    ctx.fillText(label, x + barW / 2, baseY + 18);
  });

  ctx.textAlign = 'left';
  return canvas.toDataURL('image/png').split(',')[1];
}

export async function exportarReporteClienteExcel({
  clienteNombre = 'TODOS LOS CLIENTES',
  fechaInicio = '',
  fechaFin = '',
  tipoCambio = 3.765,
  detalleOrdenes = [],
}) {
  if (!Array.isArray(detalleOrdenes) || detalleOrdenes.length === 0) {
    throw new Error('Primero filtra resultados antes de exportar a Excel.');
  }

  const wb = new ExcelJS.Workbook();
  wb.creator = 'SPI - INDPACK';
  wb.created = new Date();

  const ws = wb.addWorksheet('Reporte Ejecutivo', {
    views: [{ showGridLines: true }],
  });

  const navy = 'FF0F172A';
  const slate = 'FF334155';
  const softBg = 'FFF1F5F9';
  const totalBg = 'FFE2E8F0';
  const borderThin = {
    top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  };

  ws.columns = [
    { width: 14 }, // A: Fecha
    { width: 15 }, // B: Orden
    { width: 28 }, // C: Cliente
    { width: 15 }, // D: Código
    { width: 38 }, // E: Producto
    { width: 13 }, // F: Cantidad
    { width: 15 }, // G: P. Unit
    { width: 10 }, // H: Moneda
    { width: 16 }, // I: Total
  ];

  // Encabezado ejecutivo
  ws.mergeCells('A1:I1');
  ws.getCell('A1').value = 'INDPACK — REPORTE EJECUTIVO DE VENTAS FILTRADAS';
  ws.getCell('A1').font = { bold: true, size: 15, color: { argb: 'FFFFFFFF' } };
  ws.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: navy } };
  ws.getCell('A1').alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 32;

  ws.mergeCells('A2:I2');
  ws.getCell('A2').value = `Cliente: ${clienteNombre}   |   Periodo: ${fechaInicio} al ${fechaFin}   |   TC SBS: ${Number(tipoCambio || 3.765).toFixed(3)}`;
  ws.getCell('A2').font = { size: 10, color: { argb: slate } };
  ws.getCell('A2').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: softBg } };
  ws.getCell('A2').alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(2).height = 22;

  // Totales para tarjetas KPI
  let totalCant = 0;
  let totalPEN = 0;
  let totalUSD = 0;
  const ordenes = new Set();
  const porProducto = new Map();

  for (const r of detalleOrdenes) {
    const qty = Number(r.cantidad) || 0;
    const pu = Number(r.precioUnitario) || 0;
    const tot = Number(r.total) || qty * pu;
    const esUSD = String(r.moneda || '').toUpperCase() === 'USD';

    totalCant += qty;
    if (esUSD) totalUSD += tot;
    else totalPEN += tot;
    if (r.nroOrden) ordenes.add(r.nroOrden);

    const key = r.codigo || r.producto || '-';
    const prev = porProducto.get(key) || { codigo: key, producto: r.producto || '-', cantidad: 0 };
    prev.cantidad += qty;
    porProducto.set(key, prev);
  }

  const kpis = [
    ['A4:B4', 'A5:B5', 'Órdenes', ordenes.size, '#,##0'],
    ['C4:D4', 'C5:D5', 'Cantidad Total', totalCant, '#,##0'],
    ['E4:F4', 'E5:F5', 'Total PEN (S/)', totalPEN, '"S/ "#,##0.00'],
    ['G4:I4', 'G5:I5', 'Total USD ($)', totalUSD, '"$ "#,##0.00'],
  ];

  kpis.forEach(([lblRange, valRange, lbl, val, fmt]) => {
    ws.mergeCells(lblRange);
    ws.mergeCells(valRange);
    const lblCell = ws.getCell(lblRange.split(':')[0]);
    const valCell = ws.getCell(valRange.split(':')[0]);
    lblCell.value = lbl;
    lblCell.font = { bold: true, size: 9, color: { argb: slate } };
    lblCell.alignment = { horizontal: 'center', vertical: 'middle' };
    valCell.value = val;
    valCell.numFmt = fmt;
    valCell.font = { bold: true, size: 13, color: { argb: navy } };
    valCell.alignment = { horizontal: 'center', vertical: 'middle' };
  });
  ws.getRow(4).height = 18;
  ws.getRow(5).height = 26;

  // Gráfico incrustado en la misma hoja
  const ranking = Array.from(porProducto.values()).sort((a, b) => b.cantidad - a.cantidad);
  const chartBase64 = crearGraficoBarrasPNG(ranking);
  let tableStartRow = 8;

  if (chartBase64) {
    const imgId = wb.addImage({ base64: chartBase64, extension: 'png' });
    ws.addImage(imgId, {
      tl: { col: 0, row: 6.2 },
      ext: { width: 880, height: 290 },
    });
    tableStartRow = 23;
  }

  // Encabezado de tabla detalle
  const headers = ['Fecha', 'Orden', 'Cliente', 'Código', 'Producto', 'Cantidad', 'Precio Unit.', 'Moneda', 'Total'];
  const headerRow = ws.getRow(tableStartRow);
  headerRow.height = 24;
  headers.forEach((h, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = h;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: navy } };
    cell.alignment = { vertical: 'middle', horizontal: idx >= 5 ? 'right' : 'left' };
    cell.border = borderThin;
  });

  // Filas
  detalleOrdenes.forEach((d, i) => {
    const rowNum = tableStartRow + 1 + i;
    const row = ws.getRow(rowNum);
    const qty = Number(d.cantidad) || 0;
    const price = Number(d.precioUnitario) || 0;
    const total = Number(d.total) || qty * price;
    const moneda = String(d.moneda || 'PEN').toUpperCase();

    row.values = [
      d.fecha || '',
      d.nroOrden || '',
      d.cliente || clienteNombre,
      d.codigo || '',
      d.producto || '',
      qty,
      price,
      moneda,
      total,
    ];

    row.getCell(6).numFmt = '#,##0';
    row.getCell(7).numFmt = moneda === 'USD' ? '"$ "#,##0.000' : '"S/ "#,##0.000';
    row.getCell(9).numFmt = moneda === 'USD' ? '"$ "#,##0.00' : '"S/ "#,##0.00';
    row.getCell(6).alignment = { horizontal: 'right' };
    row.getCell(7).alignment = { horizontal: 'right' };
    row.getCell(8).alignment = { horizontal: 'center' };
    row.getCell(9).alignment = { horizontal: 'right' };

    row.eachCell((c) => {
      c.border = borderThin;
    });
  });

  // Fila TOTAL con fórmula
  const firstDataRow = tableStartRow + 1;
  const lastDataRow = tableStartRow + detalleOrdenes.length;
  const totalRow = ws.getRow(lastDataRow + 1);
  totalRow.values = [
    'TOTAL',
    '',
    '',
    '',
    `${detalleOrdenes.length} registros`,
    { formula: `SUM(F${firstDataRow}:F${lastDataRow})` },
    '',
    '',
    { formula: `SUM(I${firstDataRow}:I${lastDataRow})` },
  ];
  totalRow.getCell(6).numFmt = '#,##0';
  totalRow.getCell(9).numFmt = '#,##0.00';
  totalRow.eachCell((c) => {
    c.font = { bold: true, color: { argb: navy } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: totalBg } };
    c.border = borderThin;
  });

  const safeName = String(clienteNombre).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 30) || 'Reporte';
  const buffer = await wb.xlsx.writeBuffer();
  saveAs(
    new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    `Reporte_Ejecutivo_${safeName}_${fechaInicio}_${fechaFin}.xlsx`
  );
}