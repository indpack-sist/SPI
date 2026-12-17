import { sunatConfig } from '../config/sunat.js';
import { pool, withTransaction } from '../config/database.js';
import { obtenerCorrelativo, obtenerCorrelativoDiario } from '../services/sunat/numeracion.service.js';
import { construirInvoiceXML, calcularComprobante, afectacionLinea } from '../services/sunat/ubl.service.js';
import { validarComprobantePrevio, validarGuiaPrevia } from '../services/sunat/validacion-previa.service.js';
import { construirNotaXML, motivosValidos } from '../services/sunat/ubl-nota.service.js';
import { prepararCatalogoDisminucion, prepararDetalleDisminucion } from '../services/sunat/nota-disminucion.service.js';
import { construirVoidedDocumentsXML } from '../services/sunat/ubl-baja.service.js';
import { construirDespatchAdviceXML } from '../services/sunat/ubl-gre.service.js';
import { obtenerTokenGre, enviarGuia, consultarGuia } from '../services/sunat/gre.service.js';
import { anularGuiaRemision } from '../services/sunat/gre-anulacion.service.js';
import { emitirGuiaGre, cerrarTicketGre, validarGuiaRemisionPrevia } from '../services/sunat/gre-emision.service.js';
import { upsertTransportista } from '../services/sunat/transportista.service.js';
import { fechaLima } from '../services/sunat/fecha.service.js';
import { sleep, copiaLocal, extraerUrl, normalizarPlaca, componerObservacion, componerObservacionGuia, placaValida, dniValido, ubigeoValido, codigoBienValido, problemaDescripcionMotivo, limpiarDescripcionMotivo } from '../services/sunat/util.service.js';import { firmarXml } from '../services/sunat/firma.service.js';
import { zipXml } from '../services/sunat/zip.service.js';
import { sendBill, sendSummary, getStatus, getStatusCdr } from '../services/sunat/soap.service.js';
import { parsearCdr } from '../services/sunat/cdr.service.js';
import { generarQr, generarQrGre, qrPng } from '../services/sunat/qr.service.js';
import { generarComprobanteSunatPDF } from '../utils/pdfGenerators/comprobanteSunatPDF.js';
import { generarGuiaRemisionSunatPDF } from '../utils/pdfGenerators/guiaRemisionSunatPDF.js';
import { registrarSunatLog } from '../services/sunat/log.service.js';
import { subirRaw } from '../services/cloudinary.service.js';
import { marcarOrdenFacturada, liberarOrdenFacturada, cerrarBajaDesdeStatus, cerrarFacturaDesdeStatusCdr, BAJA_EN_PROCESO_SQL } from '../services/sunat/cierre.service.js';
import { ejecutarReintentosSunat } from '../jobs/sunat-reintentos.job.js';
import AppError from '../utils/AppError.js';
import fetch from 'node-fetch';

const TIPOS_PERMITIDOS = ['01', '07', '08'];

function normalizarGuiasFactura(input) {
  if (input === undefined || input === null) return null;
  if (!Array.isArray(input)) throw new AppError('guias debe ser una lista', 400);
  const vistos = new Set();
  const out = [];
  for (const raw of input) {
    const tipoDoc = String(raw?.tipo_documento ?? raw?.tipo ?? '09').trim();
    if (!['09', '31'].includes(tipoDoc)) {
      throw new AppError(`Tipo de guía inválido "${tipoDoc}" (solo 09 Remitente o 31 Transportista)`, 422);
    }
    const serie = String(raw?.serie ?? '').toUpperCase().trim();
    const numero = String(raw?.numero ?? '').trim();
    if (!/^[A-Z0-9]{4}$/.test(serie)) {
      throw new AppError(`Serie de guía inválida "${serie}" (4 caracteres alfanuméricos, p. ej. T001)`, 422);
    }
    if (!/^\d{1,8}$/.test(numero)) {
      throw new AppError(`Número de guía inválido "${numero}" (solo dígitos, hasta 8)`, 422);
    }
    const key = `${tipoDoc}|${serie}|${numero}`;
    if (vistos.has(key)) continue;
    vistos.add(key);
    out.push({ tipo_documento: tipoDoc, serie, numero });
  }
  return out;
}

function addDiasISO(iso, dias) {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + Number(dias || 0));
  return d.toISOString().slice(0, 10);
}
function diffDiasISO(desdeISO, hastaISO) {
  const a = new Date(desdeISO + 'T00:00:00');
  const b = new Date(hastaISO + 'T00:00:00');
  return Math.round((b - a) / 86400000);
}

function ubicacionEntregaExportacion(empresa = {}) {
  return {
    seleccion: 'Establecimiento del emisor',
    direccion: String(empresa.direccion || '').trim(),
    departamento: String(empresa.departamento || '').trim(),
    provincia: String(empresa.provincia || '').trim(),
    distrito: String(empresa.distrito || '').trim(),
    ubigeo: String(empresa.ubigeo || '').trim(),
    pais: 'PE'
  };
}

function direccionEstablecimientoEmisor(empresa = {}) {
  const valorReal = (valor) => String(valor || '').trim() && String(valor).trim() !== '-';
  const direccion = [empresa.direccion, empresa.urbanizacion].filter(valorReal).join(' - ');
  const ubicacion = [empresa.departamento, empresa.provincia, empresa.distrito].filter(valorReal).join('-');
  return [direccion, ubicacion].filter(valorReal).join(' ');
}

function validarUbicacionEntregaExportacion(empresa) {
  const u = ubicacionEntregaExportacion(empresa);
  const faltantes = ['direccion', 'departamento', 'provincia', 'distrito']
    .filter((campo) => !u[campo]);
  if (!/^\d{6}$/.test(u.ubigeo)) faltantes.push('ubigeo de 6 dígitos');
  if (faltantes.length) {
    throw new AppError(
      `Exportación: completa en empresa_config la ubicación del establecimiento emisor: ${faltantes.join(', ')}`,
      422
    );
  }
  return u;
}

async function ultimaFechaEmitidaSerie(db, serie, tipo = '01') {
  const [[row]] = await db.query(
    "SELECT DATE_FORMAT(MAX(fecha_emision), '%Y-%m-%d') AS ultima FROM facturas_venta " +
    "WHERE serie = ? AND codigo_tipo_sunat = ? AND sunat_estado IS NOT NULL AND sunat_estado <> 'RECHAZADO'",
    [serie, tipo]);
  return row?.ultima || null;
}

export async function ping(req, res) {
  res.json({ mode: sunatConfig.mode });
}

export async function health(req, res) {
  res.json({
    ok: true,
    mode: sunatConfig.mode,
    rol: req.user?.rol || null
  });
}

async function enviarYProcesarFactura({ idFactura, serie, numero, nombre, xmlFirmado, totales, guiaIds, guiasManualNuevas, idOrdenVenta, idEmpleado, emisionDateTime }) {
  const cbcId = /<cbc:ID>([^<]+)<\/cbc:ID>/.exec(xmlFirmado)?.[1] || null;
  const debug = { fileNameSoap: `${nombre}.zip`, zipEntry: `${nombre}.xml`, cbcId, rucLen: String(sunatConfig.ruc).length };
  console.log('[SUNAT] emitir ->', JSON.stringify(debug));
  await copiaLocal(`${nombre}.xml`, xmlFirmado);
  const zipBuf = zipXml(`${nombre}.xml`, xmlFirmado);

  let cdrZip, cdr;
  const t0 = Date.now();
  try {
    cdrZip = await sendBill(`${nombre}.zip`, zipBuf);
    cdr = parsearCdr(cdrZip);
  } catch (e) {
    if (['1032', '1033'].includes(String(e.faultCode))) {
      await pool.query(
        `UPDATE facturas_venta SET sunat_estado = 'RECHAZADO', sunat_response_code = ?,
           sunat_response_desc = ?, sunat_intentos = sunat_intentos + 1 WHERE id_factura = ?`,
        [String(e.faultCode), `El comprobante ya estaba informado en SUNAT (anulado/rechazado); debe emitirse con el siguiente correlativo. ${e.message}`.slice(0, 4000), idFactura]);
      await registrarSunatLog({ origen: 'FACTURA', referenciaId: idFactura, evento: 'sendBill',
        exito: false, httpStatus: e.httpStatus || null, detalle: e.message, duracionMs: Date.now() - t0 });
      return { status: 409, body: {
        ok: false, estado: 'RECHAZADO', idFactura, serie, numero, faultCode: String(e.faultCode),
        error: 'Este número de comprobante ya fue informado a SUNAT (rechazado/anulado). Emítalo con el siguiente correlativo.',
        debug
      } };
    }
    await pool.query(
      'UPDATE facturas_venta SET sunat_response_desc = ?, sunat_intentos = sunat_intentos + 1 WHERE id_factura = ?',
      [`FAULT ${e.faultCode || ''}: ${e.message}`.slice(0, 4000), idFactura]);
    await registrarSunatLog({ origen: 'FACTURA', referenciaId: idFactura, evento: 'sendBill',
      exito: false, httpStatus: e.httpStatus || null, detalle: e.message, duracionMs: Date.now() - t0 });
    return { status: 502, body: {
      ok: false, estado: 'ENVIADO', idFactura, serie, numero,
      faultCode: e.faultCode || null, error: e.message, debug
    } };
  }
  await copiaLocal(`R-${nombre}.zip`, cdrZip);

  const aceptado = cdr.responseCode === '0';
  const codigo = Number(cdr.responseCode);
  const rechazado = codigo >= 2000 && codigo <= 3999;
  const estadoFinal = aceptado ? 'ACEPTADO' : (rechazado ? 'RECHAZADO' : 'ENVIADO');
  const descripcion = (cdr.description || '') + (cdr.notas.length ? ' | OBS: ' + cdr.notas.join('; ') : '');

  let xmlUrl = null, cdrUrl = null;
  try { xmlUrl = await subirRaw(Buffer.from(xmlFirmado, 'utf8'), `sunat/xml/${nombre}.xml`); }
  catch (e) { console.warn('[SUNAT] subir XML falló:', e.message); }
  try { cdrUrl = await subirRaw(cdrZip, `sunat/cdr/R-${nombre}.zip`); }
  catch (e) { console.warn('[SUNAT] subir CDR falló:', e.message); }

  await withTransaction(async (conn) => {
    await conn.query(
      `UPDATE facturas_venta SET sunat_estado = ?, sunat_response_code = ?, sunat_response_desc = ?,
         xml_url = ?, cdr_url = ? WHERE id_factura = ?`,
      [estadoFinal, cdr.responseCode, descripcion.slice(0, 4000),
       xmlUrl ? JSON.stringify({ url: xmlUrl }) : null,
       cdrUrl ? JSON.stringify({ url: cdrUrl }) : null, idFactura]);

    if (aceptado) {
      await marcarOrdenFacturada(conn, { idOrdenVenta, serie, numero, idEmpleado, fecha: emisionDateTime });
      if (guiaIds && guiaIds.length) {
        await conn.query(
          'UPDATE guias_remision SET id_factura = ? WHERE id_guia IN (?)', [idFactura, guiaIds]);
      }
      if (guiasManualNuevas && guiasManualNuevas.length) {
        await conn.query(
          'INSERT IGNORE INTO facturas_guias_referencia (id_factura, tipo_documento, serie, numero) VALUES ?',
          [guiasManualNuevas.map((g) => [idFactura, g.tipo_documento, g.serie, g.numero])]);
      }
    }
  });

  await registrarSunatLog({ origen: 'FACTURA', referenciaId: idFactura, evento: 'sendBill',
    exito: aceptado, httpStatus: 200, detalle: `${cdr.responseCode} ${descripcion}`.slice(0, 4000),
    duracionMs: Date.now() - t0 });

  return { status: 200, body: {
    ok: aceptado, estado: estadoFinal, idFactura, serie, numero,
    comprobante: `${serie}-${numero}`, responseCode: cdr.responseCode,
    descripcion, totales, xmlUrl, cdrUrl
  } };
}

async function facturadoPorLineaOV(db, idOrdenVenta) {
  const [rows] = await db.query(
    `SELECT fnd.id_detalle_ref AS id_detalle, COALESCE(SUM(fnd.cantidad), 0) AS facturado
       FROM facturas_notas_detalle fnd
       JOIN facturas_venta fv ON fv.id_factura = fnd.id_factura
      WHERE fv.id_orden_venta = ? AND fv.codigo_tipo_sunat = '01'
        AND fv.estado = 'Emitida' AND fv.sunat_estado IN ('ENVIADO', 'ACEPTADO')
      GROUP BY fnd.id_detalle_ref`, [idOrdenVenta]);
  const map = new Map();
  for (const r of rows) map.set(Number(r.id_detalle), Number(r.facturado));
  return map;
}

function recortarDetalleParaFacturar(detalle, facturadoMap, lineasPedidas) {
  const pedidas = Array.isArray(lineasPedidas) && lineasPedidas.length
    ? new Map(lineasPedidas.map((l) => [Number(l.id_detalle), Number(l.cantidad)]))
    : null;
  const recorte = [];
  for (const d of detalle) {
    const idDet = Number(d.id_detalle);
    const facturado = facturadoMap.get(idDet) || 0;
    const pendiente = +(Number(d.cantidad) - facturado).toFixed(6);
    const aFacturar = pedidas
      ? (pedidas.has(idDet) ? pedidas.get(idDet) : 0)
      : pendiente;
    if (!(aFacturar > 0)) continue;
    if (aFacturar - pendiente > 1e-6) {
      throw new AppError(`La cantidad a facturar (${aFacturar}) supera lo pendiente (${pendiente}) en "${d.nombre || d.codigo}"`, 422);
    }
    recorte.push({ ...d, cantidad: aFacturar, _cantidadPedido: Number(d.cantidad), _facturado: facturado, _pendiente: pendiente });
  }
  return recorte;
}

async function guiasAceptadasOV(db, idOrdenVenta) {
  const [rows] = await db.query(
    `SELECT g.id_guia, g.serie_sunat AS serie, g.numero_sunat AS numero, g.id_factura,
            fv.numero_factura AS numero_factura_previa,
            (g.id_factura IS NOT NULL AND fv.estado IS NOT NULL AND fv.estado <> 'Anulada') AS ya_facturada
       FROM guias_remision g
       LEFT JOIN facturas_venta fv ON fv.id_factura = g.id_factura
      WHERE g.id_orden_venta = ? AND g.sunat_estado = 'ACEPTADO'
        AND g.serie_sunat IS NOT NULL AND g.numero_sunat IS NOT NULL
      ORDER BY g.id_guia`, [idOrdenVenta]);
  return rows.map((g) => ({
    id_guia: g.id_guia, serie: String(g.serie), numero: String(g.numero),
    yaFacturada: !!g.ya_facturada, numeroFacturaPrevia: g.numero_factura_previa || null
  }));
}

function seleccionarGuiasSistema(guiasAceptadas, seleccion) {
  if (Array.isArray(seleccion)) {
    const keep = new Set(seleccion.map((g) => `${g.serie}-${g.numero}`));
    return guiasAceptadas.filter((g) => keep.has(`${g.serie}-${g.numero}`));
  }
  return guiasAceptadas.filter((g) => !g.yaFacturada);
}


export async function emitirComprobante(req, res, next) {
  const { id_orden_venta } = req.body;
  const tipo = req.body.tipo || '01';
  const idEmpleado = req.user?.id_empleado || null;
  try {
    const guiasManual = normalizarGuiasFactura(req.body.guias);
    if (!id_orden_venta) throw new AppError('Falta id_orden_venta', 400);
    if (!TIPOS_PERMITIDOS.includes(tipo)) {
      throw new AppError(`Tipo de comprobante ${tipo} fuera de alcance (solo 01/07/08; boletas no se emiten)`, 400);
    }




    const lima = fechaLima();
const { hora } = lima;

// 1. Tomamos la fecha enviada desde el frontend o la de hoy en Lima por defecto
let emision = req.body.fecha_emision || lima.emision;

// 2. Validamos que no tenga más de 3 días de antigüedad
const fechaElegida = new Date(emision + 'T00:00:00');
const limiteTresDias = new Date();
limiteTresDias.setDate(limiteTresDias.getDate() - 3);
limiteTresDias.setHours(0, 0, 0, 0);

if (fechaElegida < limiteTresDias) {
  throw new AppError('La fecha de emisión no puede tener más de 3 días de antigüedad.', 400);
}

const emisionDateTime = `${emision} ${hora}`;

    const serie = 'FE01';

    const prep = await withTransaction(async (conn) => {
      const [[ov]] = await conn.query(
        'SELECT * FROM ordenes_venta WHERE id_orden_venta = ? FOR UPDATE', [id_orden_venta]);
      if (!ov) throw new AppError('Orden de venta no existe', 404);
      if (String(ov.tipo_comprobante || '').trim() !== 'Factura') {
        throw new AppError('La orden no es de tipo Factura; las Notas de Venta (inafecto) no se emiten a SUNAT', 422);
      }
      if (ov.facturado_sunat) throw new AppError('La OV ya está totalmente facturada', 409);
      if (ov.estado_verificacion !== 'Aprobada') throw new AppError('La OV debe estar Aprobada para facturar', 422);

      const [[facturaEnVuelo]] = await conn.query(
        `SELECT id_factura, numero_factura
           FROM facturas_venta
          WHERE id_orden_venta = ? AND codigo_tipo_sunat = '01'
            AND estado != 'Anulada' AND sunat_estado = 'ENVIADO'
          ORDER BY id_factura DESC LIMIT 1`,
        [id_orden_venta]);
      if (facturaEnVuelo) {
        throw new AppError(
          `La OV tiene la factura ${facturaEnVuelo.numero_factura} en proceso (ENVIADO) sin respuesta de SUNAT. ` +
          'Consulta su estado o reenvíala antes de emitir otra; no numeres un nuevo correlativo mientras tanto.',
          409
        );
      }

      if (emision !== lima.emision) {
        const ultima = await ultimaFechaEmitidaSerie(conn, serie);
        if (ultima && diffDiasISO(emision, ultima) > 0) {
          throw new AppError(
            `No se puede emitir con fecha ${emision}: la serie ya tiene un comprobante con fecha ${ultima}. ` +
            'Solo se puede retro-fechar mientras no se haya emitido una factura con fecha posterior.', 422);
        }
      }

      const [[cliente]] = await conn.query('SELECT * FROM clientes WHERE id_cliente = ?', [ov.id_cliente]);
      if (!cliente) throw new AppError('Cliente de la OV no existe', 404);
      const esExport = Number(ov.es_exportacion) === 1;
      if (!esExport && (String(cliente.tipo_documento).toUpperCase() !== 'RUC' || !/^\d{11}$/.test(String(cliente.ruc || '')))) {
        throw new AppError('La factura (01) requiere un cliente con RUC de 11 dígitos', 422);
      }


       const [detalle] = await conn.query(
        'SELECT d.*, p.codigo, COALESCE(NULLIF(d.descripcion, \'\'), NULLIF(d.descripcion_libre, \'\'), p.nombre) AS nombre, p.codigo_unidad_sunat ' +
        'FROM detalle_orden_venta d LEFT JOIN productos p ON p.id_producto = d.id_producto ' +
        'WHERE d.id_orden_venta = ?', [id_orden_venta]);


      const [[empresa]] = await conn.query('SELECT * FROM empresa_config WHERE id = 1');
      if (!empresa) throw new AppError('Falta la configuración de la empresa emisora', 422);
      if (esExport) validarUbicacionEntregaExportacion(empresa);

      const facturadoMap = await facturadoPorLineaOV(conn, id_orden_venta);
      const detalleEmitir = recortarDetalleParaFacturar(detalle, facturadoMap, req.body.lineas);
      if (!detalleEmitir.length) {
        throw new AppError('No hay cantidades pendientes por facturar en esta orden.', 409);
      }

      const guiasAceptadas = await guiasAceptadasOV(conn, id_orden_venta);
      const guiasElegidas = seleccionarGuiasSistema(guiasAceptadas, req.body.guias_sistema);

      const calcPrevio = calcularComprobante({ ov, detalle: detalleEmitir });
      const validacion = validarComprobantePrevio({
        tipo, ov, cliente, empresa, calc: calcPrevio,
        ordenCompra: req.body.orden_compra_cliente !== undefined ? req.body.orden_compra_cliente : ov.orden_compra_cliente,
        observaciones: req.body.observaciones !== undefined ? req.body.observaciones : ov.observaciones
      });
      if (!validacion.ok) return { __bloqueo: validacion };

      const numero = await obtenerCorrelativo(conn, tipo, serie);
      const fecha = {
        emision, hora,
        vencimiento: String(ov.tipo_venta || '').toLowerCase().startsWith('cr')
          ? addDiasISO(emision, ov.dias_credito) : null
      };

      if (req.body.orden_compra_cliente !== undefined) {
        const ordenCompraEnviada = String(req.body.orden_compra_cliente || '').trim();
        if (ordenCompraEnviada.length > 20) {
          throw new AppError('La orden de compra admite como máximo 20 caracteres para SUNAT', 422);
        }
        ov.orden_compra_cliente = ordenCompraEnviada;
        await conn.query('UPDATE ordenes_venta SET orden_compra_cliente = ? WHERE id_orden_venta = ?',
          [ov.orden_compra_cliente || null, id_orden_venta]);
      }

      const observacionRaw = (req.body.observaciones !== undefined
        ? String(req.body.observaciones)
        : String(ov.observaciones || '')
      ).replace(/\r\n?/g, '\n').replace(/\n{2,}/g, '\n').trim();
      const observacionEnviada = observacionRaw.replace(/[\r\n]+/g, ' ').trim();
      if (observacionEnviada.length > 200) {
        throw new AppError('Las observaciones admiten como máximo 200 caracteres para SUNAT', 422);
      }
      ov.observaciones = observacionEnviada;

      const guiasSistema = guiasElegidas.map((g) => ({ tipo_documento: '09', serie: g.serie, numero: g.numero }));
      const clavesSistema = new Set(guiasSistema.map((g) => `${g.tipo_documento}|${g.serie}|${g.numero}`));
      const guiasManualNuevas = (guiasManual || []).filter((g) => !clavesSistema.has(`${g.tipo_documento}|${g.serie}|${g.numero}`));
      const guiasDeclaradas = [...guiasSistema, ...guiasManualNuevas];

      const { xml, totales } = construirInvoiceXML({ serie, numero, ov, detalle: detalleEmitir, cliente, empresa, fecha, guias: guiasDeclaradas });
      const { xmlFirmado, digestValue } = firmarXml(xml);
      const nombre = `${sunatConfig.ruc}-${tipo}-${serie}-${numero}`;

      const qr = generarQr({
        ruc: sunatConfig.ruc, tipo, serie, numero,
        igv: totales.igv, total: totales.total, fechaEmision: emision,
        tipoDocCliente: esExport ? '-' : '6', numDocCliente: esExport ? '-' : (cliente.ruc || '0'),
        hash: digestValue
      });

      const [ins] = await conn.query(
        `INSERT INTO facturas_venta
          (numero_factura, id_orden_venta, id_cliente, tipo_comprobante, serie, numero,
           subtotal, igv, total, moneda, estado, codigo_tipo_sunat, tipo_operacion_sunat,
           fecha_emision, observaciones,
           sunat_estado, sunat_digest_value, sunat_qr_data, sunat_nombre_xml, hash_see,
           sunat_fecha_envio, id_registrado_por)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?, ?, ?, 'ENVIADO', ?,?,?,?, ?, ?)`,
        [`${serie}-${numero}`, id_orden_venta, ov.id_cliente, 'Factura', serie, numero,
         totales.subtotal, totales.igv, totales.total, ov.moneda || 'PEN', 'Emitida',
         tipo, esExport ? '0200' : (ov.tipo_operacion_sunat || '0101'),
         emisionDateTime, observacionRaw,
         digestValue, qr.data, nombre, digestValue, emisionDateTime, idEmpleado]);

      const calcDetalle = calcularComprobante({ ov, detalle: detalleEmitir });
      if (calcDetalle.lineas.length) {
        const valuesSnapshot = calcDetalle.lineas.map((linea, i) => {
          const fuente = detalleEmitir[i];
          return [ins.insertId, fuente.id_detalle || null, null,
            linea.codigo, linea.descripcion, linea.unidad, linea.cantidad, linea.valorUnitario,
            linea.afectacion, linea.valorVenta, linea.igv,
            Math.round((linea.valorVenta + linea.igv) * 100) / 100];
        });
        await conn.query(
          `INSERT INTO facturas_notas_detalle
            (id_factura, id_detalle_ref, modo_disminucion, codigo, descripcion,
             codigo_unidad_sunat, cantidad, valor_unitario, codigo_afectacion_igv,
             valor_venta, igv, importe_total) VALUES ?`, [valuesSnapshot]);
      }

      return { idFactura: ins.insertId, numero, nombre, xmlFirmado, digestValue, totales,
        guiaIds: guiasElegidas.filter((g) => !g.yaFacturada).map((g) => g.id_guia), guiasManualNuevas };
    });

    if (prep.__bloqueo) {
      return res.status(422).json({
        ok: false, estado: 'BLOQUEADO', bloqueo: true, serie,
        error: 'La emisión se detuvo por validación previa; no se consumió correlativo. Corrija los errores y reintente.',
        errores: prep.__bloqueo.errores, observaciones: prep.__bloqueo.observaciones
      });
    }

    const { idFactura, numero, nombre, xmlFirmado, totales, guiaIds, guiasManualNuevas } = prep;
    const r = await enviarYProcesarFactura({
      idFactura, serie, numero, nombre, xmlFirmado, totales, guiaIds, guiasManualNuevas,
      idOrdenVenta: id_orden_venta, idEmpleado, emisionDateTime
    });
    res.status(r.status).json(r.body);
  } catch (e) { next(e); }
}

export async function reenviarComprobante(req, res, next) {
  const idFactura = Number(req.params.id);
  const idEmpleado = req.user?.id_empleado || null;
  try {
    if (!idFactura) throw new AppError('id de comprobante inválido', 400);
    const guiasManual = normalizarGuiasFactura(req.body.guias);

    const prep = await withTransaction(async (conn) => {
      const [[f]] = await conn.query(
        'SELECT * FROM facturas_venta WHERE id_factura = ? FOR UPDATE', [idFactura]);
      if (!f) throw new AppError('Comprobante no existe', 404);
      if (f.codigo_tipo_sunat !== '01') {
        throw new AppError('Solo se reenvían facturas (01) desde aquí; las notas se reemiten por su propio flujo', 422);
      }
      if (f.sunat_estado !== 'ENVIADO') {
        throw new AppError(
          `Solo se puede reenviar un comprobante que quedó En proceso/ENVIADO (estado actual: ${f.sunat_estado || 'sin enviar'}). ` +
          'Si fue RECHAZADO o ya está ACEPTADO, no corresponde reenviar el mismo número.', 409);
      }

      const [[ov]] = await conn.query(
        'SELECT * FROM ordenes_venta WHERE id_orden_venta = ? FOR UPDATE', [f.id_orden_venta]);
      if (!ov) throw new AppError('Orden de venta no existe', 404);
      const [[cliente]] = await conn.query('SELECT * FROM clientes WHERE id_cliente = ?', [f.id_cliente]);
      if (!cliente) throw new AppError('Cliente de la factura no existe', 404);
      const [[empresa]] = await conn.query('SELECT * FROM empresa_config WHERE id = 1');
      if (!empresa) throw new AppError('Falta la configuración de la empresa emisora', 422);
      const esExport = Number(ov.es_exportacion) === 1;
      if (esExport) validarUbicacionEntregaExportacion(empresa);

       const [detalle] = await conn.query(
        'SELECT d.*, p.codigo, COALESCE(NULLIF(d.descripcion, \'\'), NULLIF(d.descripcion_libre, \'\'), p.nombre) AS nombre, p.codigo_unidad_sunat ' +
        'FROM detalle_orden_venta d LEFT JOIN productos p ON p.id_producto = d.id_producto ' +
        'WHERE d.id_orden_venta = ?', [f.id_orden_venta]);

      const [snapshot] = await conn.query(
        'SELECT id_detalle_ref, cantidad FROM facturas_notas_detalle WHERE id_factura = ?', [idFactura]);
      const cantPorLinea = new Map(snapshot.map((s) => [Number(s.id_detalle_ref), Number(s.cantidad)]));
      const detalleEmitir = cantPorLinea.size
        ? detalle.filter((d) => cantPorLinea.has(Number(d.id_detalle)))
            .map((d) => ({ ...d, cantidad: cantPorLinea.get(Number(d.id_detalle)) }))
        : detalle;

      const [guias] = await conn.query(
        `SELECT id_guia, serie_sunat, numero_sunat FROM guias_remision
          WHERE id_orden_venta = ? AND sunat_estado = 'ACEPTADO'
            AND serie_sunat IS NOT NULL AND numero_sunat IS NOT NULL`, [f.id_orden_venta]);

 const [[ft]] = await conn.query(
        "SELECT DATE_FORMAT(fecha_emision, '%Y-%m-%d') AS emision, DATE_FORMAT(fecha_emision, '%H:%i:%s') AS hora FROM facturas_venta WHERE id_factura = ?",
        [idFactura]);

      // Mbyky: Jajesareko fecha de emisión oĩva estado-pe (ov.fecha_emision) téra base de datos-pe
      const emision = ov.fecha_emision || ft.emision;
      const hora = ft.hora && ft.hora !== '00:00:00' ? ft.hora : fechaLima().hora;
      const emisionDateTime = `${emision} ${hora}`;
      
      const fecha = {
        emision, 
        hora,
        vencimiento: String(ov.tipo_venta || '').toLowerCase().startsWith('cr')
          ? addDiasISO(emision, ov.dias_credito) : null
      };

      ov.observaciones = String(f.observaciones || '').replace(/[\r\n]+/g, ' ').trim();

      const serie = f.serie;
      const numero = f.numero;
      const guiasSistema = guias.map((g) => ({ tipo_documento: '09', serie: String(g.serie_sunat), numero: String(g.numero_sunat) }));
      const clavesSistema = new Set(guiasSistema.map((g) => `${g.tipo_documento}|${g.serie}|${g.numero}`));
      const guiasManualNuevas = (guiasManual || []).filter((g) => !clavesSistema.has(`${g.tipo_documento}|${g.serie}|${g.numero}`));
      const guiasDeclaradas = [...guiasSistema, ...guiasManualNuevas];

      const { xml, totales } = construirInvoiceXML({ serie, numero, ov, detalle: detalleEmitir, cliente, empresa, fecha, guias: guiasDeclaradas });
      const { xmlFirmado, digestValue } = firmarXml(xml);
      const nombre = `${sunatConfig.ruc}-${f.codigo_tipo_sunat}-${serie}-${numero}`;

      const qr = generarQr({
        ruc: sunatConfig.ruc, tipo: f.codigo_tipo_sunat, serie, numero,
        igv: totales.igv, total: totales.total, fechaEmision: emision,
        tipoDocCliente: esExport ? '-' : '6', numDocCliente: esExport ? '-' : (cliente.ruc || '0'),
        hash: digestValue
      });

      await conn.query(
        `UPDATE facturas_venta SET sunat_digest_value = ?, sunat_qr_data = ?, sunat_nombre_xml = ?, hash_see = ?
           WHERE id_factura = ?`,
        [digestValue, qr.data, nombre, digestValue, idFactura]);

      return { idFactura, serie, numero, nombre, xmlFirmado, totales,
        guiaIds: guias.map((g) => g.id_guia), guiasManualNuevas,
        idOrdenVenta: f.id_orden_venta, emisionDateTime };
    });

    const r = await enviarYProcesarFactura({ ...prep, idEmpleado });
    res.status(r.status).json(r.body);
  } catch (e) { next(e); }
}

export async function previewComprobante(req, res, next) {
  try {
    const { id_orden_venta } = req.body;
    if (!id_orden_venta) throw new AppError('Falta id_orden_venta', 400);

    const [[ov]] = await pool.query('SELECT * FROM ordenes_venta WHERE id_orden_venta = ?', [id_orden_venta]);
    if (!ov) throw new AppError('Orden de venta no existe', 404);

          const [detalle] = await pool.query(
      'SELECT d.*, p.codigo, COALESCE(NULLIF(d.descripcion, \'\'), NULLIF(d.descripcion_libre, \'\'), p.nombre) AS nombre, p.codigo_unidad_sunat ' +
      'FROM detalle_orden_venta d LEFT JOIN productos p ON p.id_producto = d.id_producto ' +
      'WHERE d.id_orden_venta = ?', [id_orden_venta]);


    const facturadoMap = await facturadoPorLineaOV(pool, id_orden_venta);
    const detalleEmitir = recortarDetalleParaFacturar(detalle, facturadoMap, req.body.lineas);
    const calc = calcularComprobante({ ov, detalle: detalleEmitir });

    const [[cliente]] = await pool.query('SELECT * FROM clientes WHERE id_cliente = ?', [ov.id_cliente]);
    const [[empresa]] = await pool.query('SELECT * FROM empresa_config WHERE id = 1');
    const ubicacionExport = calc.esExport ? ubicacionEntregaExportacion(empresa) : null;

    const ocRaw = String(ov.orden_compra_cliente || '').trim();
    let obsRaw = String(ov.observaciones || '').replace(/[\r\n]+/g, ' ').trim();
    if (ocRaw) {
      const strip = (s) => s.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^(OC|ORDENDECOMPRA)+/, '');
      if (strip(obsRaw) === strip(ocRaw)) obsRaw = '';
    }

    const guiasSistema = await guiasAceptadasOV(pool, id_orden_venta);

    const avisos = [];
    if (String(ov.tipo_comprobante || '').trim() !== 'Factura') {
      avisos.push('La orden no es de tipo Factura (una Nota de Venta / inafecto no se emite a SUNAT).');
    }
    if (ov.facturado_sunat) avisos.push('La orden ya está totalmente facturada.');
    else if (!detalleEmitir.length) avisos.push('No hay cantidades pendientes por facturar en esta orden.');
    if (ov.estado_verificacion !== 'Aprobada') avisos.push('La orden debe estar Aprobada para emitir.');
    const sinUnidad = calc.lineas.filter((l) => !l.unidad).map((l) => l.codigo);
    if (sinUnidad.length) avisos.push(`Productos sin codigo_unidad_sunat: ${sinUnidad.join(', ')}.`);
    if (calc.esExport) {
      const faltantesUbicacion = ['direccion', 'departamento', 'provincia', 'distrito']
        .filter((campo) => !ubicacionExport[campo]);
      if (!/^\d{6}$/.test(ubicacionExport.ubigeo)) faltantesUbicacion.push('ubigeo de 6 dígitos');
      if (faltantesUbicacion.length) {
        avisos.push(`Exportación: ubicación "Otro local" incompleta en empresa_config: ${faltantesUbicacion.join(', ')}.`);
      }
    }

    const validacion = validarComprobantePrevio({
      tipo: '01', ov, cliente, empresa, calc,
      ordenCompra: ov.orden_compra_cliente, observaciones: obsRaw
    });

    res.json({
      ok: true,
      mode: sunatConfig.mode,
      serie: 'FE01',
      moneda: calc.moneda,
      esExport: calc.esExport,
      lineas: calc.lineas.map(({ cfg, ...l }, i) => ({
        ...l,
        id_detalle: Number(detalleEmitir[i].id_detalle),
        cantidadPedido: detalleEmitir[i]._cantidadPedido,
        facturado: detalleEmitir[i]._facturado,
        pendiente: detalleEmitir[i]._pendiente
      })),
      subtotal: calc.subtotal,
      igv: calc.igv,
      total: calc.total,
      montoEnLetras: calc.montoEnLetras,
      empresa: {
        razon_social: empresa?.razon_social || '',
        ruc: empresa?.ruc || sunatConfig.ruc,
        direccion: [empresa?.direccion, [empresa?.distrito, empresa?.provincia, empresa?.departamento].filter(Boolean).join(' - ')]
          .filter(Boolean).join(' ')
      },
      cliente: {
        razon_social: cliente?.razon_social || '',
        ruc: calc.esExport ? '-' : (cliente?.ruc || ''),
        tipo_documento: calc.esExport ? 'SIN DOCUMENTO' : (cliente?.tipo_documento || 'RUC'),
        direccion: calc.esExport
          ? (ubicacionExport?.direccion || '')
          : (cliente?.direccion_despacho || ov.direccion_entrega || '')
      },
      ubicacionEntregaExportacion: ubicacionExport,
      observacion: obsRaw.slice(0, 200),
      ordenCompra: String(ov.orden_compra_cliente || '').trim().slice(0, 20),
      guiasSistema: guiasSistema.map((g) => ({
        tipo_documento: '09', serie: g.serie, numero: g.numero,
        id_guia: g.id_guia, yaFacturada: g.yaFacturada, numeroFacturaPrevia: g.numeroFacturaPrevia
      })),
      ultimaFechaEmitida: await ultimaFechaEmitidaSerie(pool, 'FE01'),
      avisos,
      bloqueaEmision: !validacion.ok,
      errores: validacion.errores,
      observaciones: validacion.observaciones
    });
  } catch (e) { next(e); }
}

const SERIES_NOTA = { '07': 'FC01', '08': 'FD01' };

async function consumosDisminucion(db, idFacturaRef) {
  try {
    const [porItem] = await db.query(
      `SELECT nd.id_detalle_ref, ROUND(SUM(nd.valor_venta), 2) AS consumido
         FROM facturas_notas_detalle nd
         JOIN facturas_venta nc ON nc.id_factura = nd.id_factura
        WHERE nc.id_factura_ref = ? AND nc.codigo_tipo_sunat = '07'
          AND nc.motivo_nota_codigo = '09' AND nc.sunat_estado = 'ACEPTADO'
          AND nd.id_detalle_ref IS NOT NULL
        GROUP BY nd.id_detalle_ref`, [idFacturaRef]);
    const [[total]] = await db.query(
      `SELECT COALESCE(ROUND(SUM(nc.subtotal), 2), 0) AS consumido
         FROM facturas_venta nc
        WHERE nc.id_factura_ref = ? AND nc.codigo_tipo_sunat = '07'
          AND nc.motivo_nota_codigo = '09' AND nc.sunat_estado = 'ACEPTADO'`, [idFacturaRef]);
    return {
      porItem: Object.fromEntries(porItem.map((r) => [Number(r.id_detalle_ref), Number(r.consumido)])),
      total: Number(total?.consumido || 0)
    };
  } catch (error) {
    if (error.code === 'ER_NO_SUCH_TABLE') {
      throw new AppError('Falta aplicar la migración 20260910_notas_credito_detalle.sql', 503);
    }
    throw error;
  }
}

function totalesVacios() {
  return { subtotal: 0, anticipos: 0, descuentos: 0, valorVenta: 0, isc: 0, igv: 0,
    otrosCargos: 0, otrosTributos: 0, redondeo: 0, total: 0 };
}


async function detalleFacturaAfectada(db, ref) {
  const [snapshot] = await db.query(
    `SELECT COALESCE(id_detalle_ref, id) AS id_detalle, NULL AS id_producto, codigo,
            descripcion AS nombre, codigo_unidad_sunat, cantidad,
            valor_unitario AS precio_unitario, 0 AS descuento_porcentaje
       FROM facturas_notas_detalle
      WHERE id_factura = ?
      ORDER BY id`,
    [ref.id_factura]
  );
  if (snapshot.length) return snapshot;


 const [detalleOv] = await db.query(
    'SELECT d.*, p.codigo, COALESCE(NULLIF(d.descripcion, \'\'), NULLIF(d.descripcion_libre, \'\'), p.nombre) AS nombre, p.codigo_unidad_sunat ' +
    'FROM detalle_orden_venta d LEFT JOIN productos p ON p.id_producto = d.id_producto ' +
    'WHERE d.id_orden_venta = ?',
    [ref.id_orden_venta]
  );


  return detalleOv;
}


export async function previewNota(req, res, next) {
  try {
    const { id_factura_ref, motivo_codigo } = req.body;
    const tipo = String(req.body.tipo || '');
    if (!id_factura_ref) throw new AppError('Falta id_factura_ref', 400);
    if (!SERIES_NOTA[tipo]) throw new AppError('tipo de nota inválido (07 NC | 08 ND)', 400);

    const [[ref]] = await pool.query(
      "SELECT *, DATE_FORMAT(COALESCE(fecha_emision, sunat_fecha_envio), '%Y-%m-%d') AS fecha_emision_iso " +
      'FROM facturas_venta WHERE id_factura = ?', [id_factura_ref]);
    if (!ref) throw new AppError('Comprobante afectado no existe', 404);

    const [[ov]] = await pool.query('SELECT * FROM ordenes_venta WHERE id_orden_venta = ?', [ref.id_orden_venta]);
    if (!ov) throw new AppError('Orden de venta del comprobante afectado no existe', 404);
    const [[cliente]] = await pool.query('SELECT * FROM clientes WHERE id_cliente = ?', [ref.id_cliente]);
    if (!cliente) throw new AppError('Cliente del comprobante afectado no existe', 404);
    const [[empresa]] = await pool.query('SELECT * FROM empresa_config WHERE id = 1');

    const motivos = motivosValidos(tipo);
    const motivoLabel = motivos[String(motivo_codigo)] || null;
    const detalle = await detalleFacturaAfectada(pool, ref);

    const esDisminucion09 = tipo === '07' && String(motivo_codigo) === '09';
    const consumos = esDisminucion09
      ? await consumosDisminucion(pool, id_factura_ref)
      : { porItem: {}, total: 0 };

    const catalogoItems = prepararCatalogoDisminucion({ ov, detalle, consumos: consumos.porItem });
    const saldoDisponible = esDisminucion09
      ? Math.max(0, Math.round((Number(ref.subtotal || 0) - consumos.total) * 100) / 100)
      : Math.max(0, Math.round(Number(ref.subtotal || 0) * 100) / 100);


let detalleNota = detalle;
if (req.body.solo_catalogo) {
  detalleNota = [];
} else if (Array.isArray(req.body.items) && req.body.items.length > 0) {
  detalleNota = req.body.items
    .map((itemSel) => {
      const orig = detalle.find(
        (d) =>
          Number(d.id_detalle) === Number(itemSel.id_detalle_ref) ||
          (itemSel.codigo && String(d.codigo) === String(itemSel.codigo))
      );
      if (!orig) return null;
      return {
        ...orig,
        id_detalle_ref: orig.id_detalle,
        modo_disminucion: 'item',
        cantidad: Number(itemSel.cantidad ?? orig.cantidad),
        precio_unitario: Number(itemSel.disminucion_valor ?? orig.precio_unitario),
        descuento_porcentaje: 0
      };
    })
    .filter(Boolean);

  if (!detalleNota.length) {
    throw new AppError('Ninguno de los productos seleccionados coincide con la factura afectada.', 422);
  }
} else if (req.body.modo === 'item') {
  detalleNota = [];
} else if (req.body.modo === 'global' && req.body.monto_global !== undefined) {
  detalleNota = prepararDetalleDisminucion({
    tipo,
    motivoCodigo: String(motivo_codigo),
    ov,
    detalle,
    consumos: consumos?.porItem || {},
    modo: 'global',
    items: [],
    montoGlobal: req.body.monto_global
  });
}

      



    const calc = detalleNota.length
      ? calcularComprobante({ ov, detalle: detalleNota })
      : { moneda: ov.moneda || 'PEN', esExport: Number(ov.es_exportacion) === 1,
          lineas: [], subtotal: 0, igv: 0, total: 0, montoEnLetras: '' };

    const esCredito = String(ov.tipo_venta || '').toLowerCase().startsWith('cr');
    const baseVenc = ref.fecha_emision_iso || fechaLima().emision;
    const credito = esCredito
      ? { esCredito: true, montoPendiente: calc.total, totalCuotas: 1,
          cuotas: [{ n: 1, venc: addDiasISO(baseVenc, ov.dias_credito), monto: calc.total }] }
      : { esCredito: false, montoPendiente: 0, totalCuotas: 0, cuotas: [] };

    const avisos = [];
    if (ref.codigo_tipo_sunat !== '01') avisos.push('Solo se emiten notas sobre facturas (01).');
    if (ref.sunat_estado !== 'ACEPTADO') avisos.push('El comprobante afectado no está ACEPTADO por SUNAT.');
    if (ref.estado === 'Anulada') avisos.push('El comprobante afectado ya está anulado.');
    if (!motivoLabel) avisos.push(`motivo_codigo ${motivo_codigo} inválido para el tipo ${tipo}.`);
    const sinUnidad = calc.lineas.filter((l) => !l.unidad).map((l) => l.codigo);
    if (sinUnidad.length) avisos.push(`Productos sin codigo_unidad_sunat: ${sinUnidad.join(', ')}.`);

    const validacion = req.body.solo_catalogo
      ? { ok: true, errores: [], observaciones: [] }
      : validarComprobantePrevio({ tipo, ov, cliente, empresa, calc });

    res.json({
      ok: true,
      mode: sunatConfig.mode,
      tipo,
      serie: SERIES_NOTA[tipo],
      bloqueaEmision: !validacion.ok,
      errores: validacion.errores,
      observaciones: validacion.observaciones,
      tipoLabel: tipo === '08' ? 'NOTA DE DÉBITO ELECTRÓNICA' : 'NOTA DE CRÉDITO ELECTRÓNICA',
      docAfectado: { numero: ref.numero_factura, tipoLabel: 'Factura Electrónica' },
      empresa: {
        razon_social: empresa?.razon_social || '',
        ruc: empresa?.ruc || sunatConfig.ruc,
        direccion: [empresa?.direccion, [empresa?.distrito, empresa?.provincia, empresa?.departamento].filter(Boolean).join(' - ')]
          .filter(Boolean).join(' ')
      },
      cliente: {
        razon_social: cliente.razon_social || cliente.nombre || '',
        ruc: cliente.ruc || '',
        tipo_documento: cliente.tipo_documento || '',
        direccion: cliente.direccion_despacho || cliente.direccion || ''
      },
      motivo: { codigo: String(motivo_codigo || ''), label: motivoLabel },
      moneda: calc.moneda,
      monedaLabel: calc.moneda === 'USD' ? 'DOLAR AMERICANO' : 'SOLES',
      esExport: calc.esExport,
      lineas: calc.lineas.map(({ cfg, ...l }) => l),
      itemsFactura: catalogoItems,
      saldoDisponible,
      totales: req.body.solo_catalogo ? totalesVacios() : {
        subtotal: calc.subtotal, anticipos: 0, descuentos: 0, valorVenta: calc.subtotal,
        isc: 0, igv: calc.igv, otrosCargos: 0, otrosTributos: 0, redondeo: 0, total: calc.total
      },
      montoEnLetras: calc.montoEnLetras,
      credito,
      ultimaFechaEmitida: await ultimaFechaEmitidaSerie(pool, SERIES_NOTA[tipo], tipo),
      avisos
    });
  } catch (e) { next(e); }
}

function validarFechaEmision(fechaReq, fechaLimaDefault) {
  const fechaElegidaStr = fechaReq || fechaLimaDefault;
  const fechaElegida = new Date(fechaElegidaStr + 'T00:00:00');

  const limiteTresDias = new Date();
  limiteTresDias.setDate(limiteTresDias.getDate() - 3);
  limiteTresDias.setHours(0, 0, 0, 0);

  if (fechaElegida < limiteTresDias) {
    throw new AppError('La fecha de emisión no puede tener más de 3 días de antigüedad.', 400);
  }

  return fechaElegidaStr;
}

export async function emitirNota(req, res, next) {
  
  const { id_factura_ref, motivo_codigo } = req.body;
  const tipo = String(req.body.tipo || '');
  const items = Array.isArray(req.body.items) ? req.body.items : null;
  const sustento = String(req.body.sustento || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 250);
  const idEmpleado = req.user?.id_empleado || null;
  try {
    if (!id_factura_ref) throw new AppError('Falta id_factura_ref', 400);
    if (!SERIES_NOTA[tipo]) throw new AppError('tipo de nota inválido (07 NC | 08 ND)', 400);
    if (!motivo_codigo) throw new AppError('Falta motivo_codigo', 400);
    
    const serie = SERIES_NOTA[tipo];
const lima = fechaLima();
const emision = validarFechaEmision(req.body.fecha_emision, lima.emision);
const hora = lima.hora;
const emisionDateTime = `${emision} ${hora}`;


    const prep = await withTransaction(async (conn) => {
      const [[ref]] = await conn.query(
        "SELECT *, DATE_FORMAT(COALESCE(fecha_emision, sunat_fecha_envio), '%Y-%m-%d') AS fecha_emision_iso " +
        'FROM facturas_venta WHERE id_factura = ? FOR UPDATE', [id_factura_ref]);
      if (!ref) throw new AppError('Comprobante afectado no existe', 404);
      if (ref.codigo_tipo_sunat !== '01') throw new AppError('Solo se emiten notas sobre facturas (01)', 422);
      if (ref.sunat_estado !== 'ACEPTADO') throw new AppError('El comprobante afectado no está ACEPTADO por SUNAT', 409);
      if (ref.estado === 'Anulada') throw new AppError('El comprobante afectado ya está anulado', 409);
      if (ref.fecha_emision_iso && diffDiasISO(emision, ref.fecha_emision_iso) > 0) {
        throw new AppError(
          `La nota no puede emitirse con fecha ${emision}: es anterior a la factura afectada (${ref.fecha_emision_iso}).`, 422);
      }

      const [[ov]] = await conn.query(
        'SELECT * FROM ordenes_venta WHERE id_orden_venta = ?', [ref.id_orden_venta]);
      if (!ov) throw new AppError('Orden de venta del comprobante afectado no existe', 404);
      const [[cliente]] = await conn.query('SELECT * FROM clientes WHERE id_cliente = ?', [ref.id_cliente]);
      if (!cliente) throw new AppError('Cliente del comprobante afectado no existe', 404);
      const [[empresa]] = await conn.query('SELECT * FROM empresa_config WHERE id = 1');

 
const detalleOriginal = await detalleFacturaAfectada(conn, ref);
      let detalle = detalleOriginal;

      const esDisminucion09 = tipo === '07' && String(motivo_codigo) === '09';
      const consumos = esDisminucion09
        ? await consumosDisminucion(conn, id_factura_ref)
        : { porItem: {}, total: 0 };
      const saldoDisponible = esDisminucion09
        ? Math.max(0, Math.round((Number(ref.subtotal || 0) - consumos.total) * 100) / 100)
        : Math.max(0, Math.round(Number(ref.subtotal || 0) * 100) / 100);


if (Array.isArray(items) && items.length > 0) {
        detalle = items.map((itemSel) => {
          const orig = detalleOriginal.find(
            (d) =>
              Number(d.id_detalle) === Number(itemSel.id_detalle_ref) ||
              (itemSel.codigo && String(d.codigo) === String(itemSel.codigo))
          );
          if (!orig) return null;
          return {
            ...orig,
            id_detalle_ref: orig.id_detalle,
            modo_disminucion: req.body.modo === 'pos' ? 'pos' : 'item',
            cantidad: Number(itemSel.cantidad ?? orig.cantidad),
            precio_unitario: Number(itemSel.disminucion_valor ?? orig.precio_unitario),
            descuento_porcentaje: 0
          };
        }).filter(Boolean);

        if (!detalle.length) {
          throw new AppError('Ninguno de los productos seleccionados coincide con la factura afectada.', 422);
        }
        if (esDisminucion09) {
          const baseSolicitada = calcularComprobante({ ov, detalle }).subtotal;
          if (baseSolicitada > saldoDisponible) {
            throw new AppError(`La disminución supera el saldo global disponible (${saldoDisponible.toFixed(2)})`, 422);
          }
        }
      } else if (req.body.modo === 'global' && req.body.monto_global !== undefined) {
        detalle = prepararDetalleDisminucion({
          tipo, motivoCodigo: String(motivo_codigo), ov, detalle: detalleOriginal, consumos: consumos.porItem,
          modo: 'global', items: [], montoGlobal: req.body.monto_global
        });
      } else if (req.body.modo === 'item' || req.body.modo === 'pos') {
        throw new AppError('Debe seleccionar al menos un producto para emitir la nota.', 422);
      }



      if (emision !== lima.emision) {
        const ultima = await ultimaFechaEmitidaSerie(conn, serie, tipo);
        if (ultima && diffDiasISO(emision, ultima) > 0) {
          throw new AppError(
            `No se puede emitir con fecha ${emision}: la serie ${serie} ya tiene una nota con fecha ${ultima}.`, 422);
        }
      }

      const calcPrevioNota = calcularComprobante({ ov, detalle });
      const esMotivoAnulacionTotal = tipo === '07' && ['01', '02'].includes(String(motivo_codigo));

      const cubreTodasLasLineasYCantidades =
        detalle.length === detalleOriginal.length &&
        detalleOriginal.every((orig) => {
          const itemNota = detalle.find(
            (d) =>
              Number(d.id_detalle_ref ?? d.id_detalle) === Number(orig.id_detalle) ||
              (orig.codigo && String(d.codigo) === String(orig.codigo))
          );
          return itemNota && Math.abs(Number(itemNota.cantidad) - Number(orig.cantidad)) <= 1e-6;
        });

      const cubreMontoTotal =
        Math.abs(Number(calcPrevioNota.total || 0) - Number(ref.total || 0)) <= 0.05;

      if (esMotivoAnulacionTotal) {
        if (!cubreTodasLasLineasYCantidades || !cubreMontoTotal) {
          throw new AppError(
            `El motivo ${motivo_codigo} (Anulación) solo aplica por el 100% de los productos y el total exacto de la factura (${Number(ref.total).toFixed(2)}). Para devolver o descontar un producto parcial, use el motivo 07 (Devolución por ítem) o 05 (Descuento por ítem).`,
            422
          );
        }

        const [[ncPrevia]] = await conn.query(
          `SELECT numero_factura FROM facturas_venta
            WHERE id_factura_ref = ? AND codigo_tipo_sunat = '07'
              AND sunat_estado = 'ACEPTADO'
            LIMIT 1`,
          [id_factura_ref]
        );
        if (ncPrevia) {
          throw new AppError(
            `No se puede emitir una anulación total (${motivo_codigo}) porque la factura ya tiene la Nota de Crédito ${ncPrevia.numero_factura} aceptada.`,
            409
          );
        }
      } else if (tipo === '07' && !Array.isArray(items) && req.body.modo !== 'global') {
        throw new AppError(
          'Para notas de crédito parciales debe seleccionar explícitamente los productos o indicar el monto global.',
          422
        );
      }
      
      const validacionNota = validarComprobantePrevio({ tipo, ov, cliente, empresa, calc: calcPrevioNota });
      if (!validacionNota.ok) return { __bloqueo: validacionNota };

      const numero = await obtenerCorrelativo(conn, tipo, serie);
      const fecha = { emision, hora };
      const docAfectado = { comprobante: ref.numero_factura, tipo: '01' };

      const { xml, totales } = construirNotaXML({
        tipo, serie, numero, motivoCodigo: String(motivo_codigo),
        docAfectado, ov, detalle, cliente, empresa, fecha, sustento
      });
      const { xmlFirmado, digestValue } = firmarXml(xml);
      const nombre = `${sunatConfig.ruc}-${tipo}-${serie}-${numero}`;

      const qr = generarQr({
        ruc: sunatConfig.ruc, tipo, serie, numero,
        igv: totales.igv, total: totales.total, fechaEmision: emision,
        tipoDocCliente: String(cliente.tipo_documento || '').toUpperCase() === 'RUC' ? '6' : '0',
        numDocCliente: cliente.ruc || '0',
        hash: digestValue
      });

      const [ins] = await conn.query(
        `INSERT INTO facturas_venta
          (numero_factura, id_orden_venta, id_cliente, tipo_comprobante, serie, numero,
           subtotal, igv, total, moneda, estado, codigo_tipo_sunat, tipo_operacion_sunat,
           id_factura_ref, motivo_nota_codigo, observaciones, fecha_emision,
           sunat_estado, sunat_digest_value, sunat_qr_data, sunat_nombre_xml, hash_see,
           sunat_fecha_envio, id_registrado_por)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'ENVIADO', ?,?,?,?, ?, ?)`,
        [`${serie}-${numero}`, ref.id_orden_venta, ref.id_cliente, 'Factura', serie, numero,
         totales.subtotal, totales.igv, totales.total, ref.moneda || 'PEN', 'Emitida',
         tipo, ov.tipo_operacion_sunat || '0101',
         id_factura_ref, String(motivo_codigo), sustento || null, emisionDateTime,
         digestValue, qr.data, nombre, digestValue, emisionDateTime, idEmpleado]);

      const calcDetalle = calcularComprobante({ ov, detalle });
      if (calcDetalle.lineas.length) {
        const values = calcDetalle.lineas.map((linea, i) => {
          const fuente = detalle[i];
          return [ins.insertId, fuente.id_detalle_ref || null, fuente.modo_disminucion || null,
            linea.codigo, linea.descripcion, linea.unidad, linea.cantidad, linea.valorUnitario,
            linea.afectacion, linea.valorVenta, linea.igv, Math.round((linea.valorVenta + linea.igv) * 100) / 100];
        });
        await conn.query(
          `INSERT INTO facturas_notas_detalle
            (id_factura, id_detalle_ref, modo_disminucion, codigo, descripcion,
             codigo_unidad_sunat, cantidad, valor_unitario, codigo_afectacion_igv,
             valor_venta, igv, importe_total) VALUES ?`, [values]);
      }
const debeAnularFactura = Boolean(
        esMotivoAnulacionTotal &&
        cubreTodasLasLineasYCantidades &&
        Math.abs(Number(totales.total || 0) - Number(ref.total || 0)) <= 0.05
      );

      return {
        idNota: ins.insertId,
        numero,
        nombre,
        xmlFirmado,
        totales,
        idOrdenVenta: ref.id_orden_venta,
        totalRef: Number(ref.total || 0),
        debeAnularFactura
      };

    });

    if (prep.__bloqueo) {
      return res.status(422).json({
        ok: false, estado: 'BLOQUEADO', bloqueo: true, serie,
        error: 'La emisión de la nota se detuvo por validación previa; no se consumió correlativo. Corrija y reintente.',
        errores: prep.__bloqueo.errores, observaciones: prep.__bloqueo.observaciones
      });
    }
const { idNota, numero, nombre, xmlFirmado, totales, idOrdenVenta, totalRef, debeAnularFactura } = prep;

    const cbcId = /<cbc:ID>([^<]+)<\/cbc:ID>/.exec(xmlFirmado)?.[1] || null;
    const debug = { fileNameSoap: `${nombre}.zip`, zipEntry: `${nombre}.xml`, cbcId, rucLen: String(sunatConfig.ruc).length };
    console.log('[SUNAT] emitirNota ->', JSON.stringify(debug));
    await copiaLocal(`${nombre}.xml`, xmlFirmado);
    const zipBuf = zipXml(`${nombre}.xml`, xmlFirmado);

    let cdrZip, cdr;
    const t0 = Date.now();
    try {
      cdrZip = await sendBill(`${nombre}.zip`, zipBuf);
      cdr = parsearCdr(cdrZip);
    } catch (e) {
      await pool.query(
        'UPDATE facturas_venta SET sunat_response_desc = ?, sunat_intentos = sunat_intentos + 1 WHERE id_factura = ?',
        [`FAULT ${e.faultCode || ''}: ${e.message}`.slice(0, 4000), idNota]);
      await registrarSunatLog({ origen: 'NOTA', referenciaId: idNota, evento: 'sendBill',
        exito: false, httpStatus: e.httpStatus || null, detalle: e.message, duracionMs: Date.now() - t0 });
      return res.status(502).json({
        ok: false, estado: 'ENVIADO', idNota, serie, numero,
        faultCode: e.faultCode || null, error: e.message, debug
      });
    }
    await copiaLocal(`R-${nombre}.zip`, cdrZip);

    const aceptado = cdr.responseCode === '0';
    const codigo = Number(cdr.responseCode);
    const rechazado = codigo >= 2000 && codigo <= 3999;
    const estadoFinal = aceptado ? 'ACEPTADO' : (rechazado ? 'RECHAZADO' : 'ENVIADO');
    const descripcion = (cdr.description || '') + (cdr.notas.length ? ' | OBS: ' + cdr.notas.join('; ') : '');

    let xmlUrl = null, cdrUrl = null;
    try { xmlUrl = await subirRaw(Buffer.from(xmlFirmado, 'utf8'), `sunat/xml/${nombre}.xml`); }
    catch (e) { console.warn('[SUNAT] subir XML nota falló:', e.message); }
    try { cdrUrl = await subirRaw(cdrZip, `sunat/cdr/R-${nombre}.zip`); }
    catch (e) { console.warn('[SUNAT] subir CDR nota falló:', e.message); }

    await withTransaction(async (conn) => {
      await conn.query(
        `UPDATE facturas_venta SET sunat_estado = ?, sunat_response_code = ?, sunat_response_desc = ?,
           xml_url = ?, cdr_url = ? WHERE id_factura = ?`,
        [estadoFinal, cdr.responseCode, descripcion.slice(0, 4000),
         xmlUrl ? JSON.stringify({ url: xmlUrl }) : null,
         cdrUrl ? JSON.stringify({ url: cdrUrl }) : null, idNota]);

      // 2. AQUÍ SOLO SE ANULA LA FACTURA SI SUNAT ACEPTÓ Y debeAnularFactura ES true:
      if (aceptado && debeAnularFactura) {
        await conn.query(
          `UPDATE facturas_venta SET estado = 'Anulada' WHERE id_factura = ?`,
          [id_factura_ref]
        );
        await liberarOrdenFacturada(conn, idOrdenVenta);
      }
    });

    await registrarSunatLog({ origen: 'NOTA', referenciaId: idNota, evento: 'sendBill',
      exito: aceptado, httpStatus: 200, detalle: `${cdr.responseCode} ${descripcion}`.slice(0, 4000),
      duracionMs: Date.now() - t0 });

    res.json({
      ok: aceptado, estado: estadoFinal, idNota, serie, numero,
      comprobante: `${serie}-${numero}`, tipo, responseCode: cdr.responseCode,
      afectaFacturaId: id_factura_ref, descripcion, totales, xmlUrl, cdrUrl
    });
  } catch (e) { next(e); }
}

export async function darDeBajaFactura(req, res, next) {
  const { id_factura } = req.body;
  const motivo = String(req.body.motivo || '').trim();
  const idEmpleado = req.user?.id_empleado || null;
  try {
    if (!id_factura) throw new AppError('Falta id_factura', 400);
    if (!motivo) throw new AppError('Falta motivo de la baja', 400);
    const { emision: fechaComunicacion, emisionDateTime: comunicacionDateTime } = fechaLima();

    const prep = await withTransaction(async (conn) => {
      const [[f]] = await conn.query(
        `SELECT id_factura, id_orden_venta, serie, numero, codigo_tipo_sunat, sunat_estado, estado, id_baja,
                DATE_FORMAT(COALESCE(fecha_emision, sunat_fecha_envio), '%Y-%m-%d') AS fecha_emision
           FROM facturas_venta WHERE id_factura = ? FOR UPDATE`, [id_factura]);
      if (!f) throw new AppError('Comprobante no existe', 404);
      if (f.sunat_estado !== 'ACEPTADO') throw new AppError('Solo se dan de baja comprobantes ACEPTADOS por SUNAT', 422);
      if (!['01', '07', '08'].includes(f.codigo_tipo_sunat))
        throw new AppError('Tipo de documento no admite Comunicación de Baja', 422);
      if (f.id_baja || f.estado === 'Anulada') throw new AppError('El comprobante ya está anulado/dado de baja', 409);
      if (!f.fecha_emision) throw new AppError('El comprobante no tiene fecha de emisión registrada', 422);

      const [[enProceso]] = await conn.query(
        `SELECT b.identificador
           FROM sunat_bajas_detalle d
           JOIN sunat_bajas b ON b.id_baja = d.id_baja
          WHERE d.id_factura = ? AND ${BAJA_EN_PROCESO_SQL}
          LIMIT 1 FOR UPDATE`, [id_factura, comunicacionDateTime]);
      if (enProceso) throw new AppError(`Ya hay una baja en proceso para este comprobante (${enProceso.identificador}). Espere la respuesta de SUNAT.`, 409);

      const fechaReferencia = f.fecha_emision;
      const dias = diffDiasISO(fechaReferencia, fechaComunicacion);
      if (dias > 7) throw new AppError('Plazo de 7 días vencido: la anulación debe hacerse por Nota de Crédito (motivo 01)', 422);

      const correlativo = await obtenerCorrelativoDiario(conn, 'RA', fechaComunicacion);
      const ymd = fechaComunicacion.replace(/-/g, '');
      const corr5 = String(correlativo).padStart(5, '0');
      const identificador = `RA-${ymd}-${corr5}`;

      const [ins] = await conn.query(
        `INSERT INTO sunat_bajas
          (identificador, fecha_referencia, fecha_comunicacion, correlativo, estado, id_registrado_por, fecha_registro)
         VALUES (?, ?, ?, ?, 'GENERADO', ?, ?)`,
        [identificador, fechaReferencia, fechaComunicacion, correlativo, idEmpleado, comunicacionDateTime]);
      const idBaja = ins.insertId;
      await conn.query(
        `INSERT INTO sunat_bajas_detalle (id_baja, id_factura, tipo_documento, serie, numero, motivo)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [idBaja, f.id_factura, f.codigo_tipo_sunat, f.serie, f.numero, motivo.slice(0, 200)]);

      return { idBaja, identificador, fechaReferencia, corr5, ymd, factura: f };
    });

    const { idBaja, identificador, fechaReferencia, corr5, ymd, factura } = prep;
    const nombre = `${sunatConfig.ruc}-RA-${ymd}-${corr5}`;
    const t0 = Date.now();
    let xmlFirmado;
    let ticket;
    try {
      const [[empresa]] = await pool.query('SELECT * FROM empresa_config WHERE id = 1');
      const ra = {
        identificador, fechaReferencia, fechaComunicacion, empresa,
        lineas: [{ lineId: 1, tipoDoc: factura.codigo_tipo_sunat, serie: factura.serie, numero: factura.numero, motivo }]
      };
      ({ xmlFirmado } = firmarXml(construirVoidedDocumentsXML(ra)));
      await copiaLocal(`${nombre}.xml`, xmlFirmado);
      ticket = await sendSummary(`${nombre}.zip`, zipXml(`${nombre}.xml`, xmlFirmado));
    } catch (e) {
      await pool.query(
        `UPDATE sunat_bajas SET estado = 'ERROR', response_desc = ?, intentos = intentos + 1 WHERE id_baja = ?`,
        [`FAULT ${e.faultCode || ''}: ${e.message}`.slice(0, 4000), idBaja]);
      await registrarSunatLog({ origen: 'BAJA', referenciaId: idBaja, evento: 'sendSummary',
        exito: false, httpStatus: e.httpStatus || null, detalle: e.message, duracionMs: Date.now() - t0 });
      return res.status(502).json({ ok: false, estado: 'ERROR', idBaja, identificador,
        faultCode: e.faultCode || null, error: e.message });
    }
    let xmlUrl = null;
    try { xmlUrl = await subirRaw(Buffer.from(xmlFirmado, 'utf8'), `sunat/xml/${nombre}.xml`); }
    catch (e) { console.warn('[SUNAT] subir XML baja falló:', e.message); }
    await pool.query(
      `UPDATE sunat_bajas SET estado = 'ENVIADO', sunat_ticket = ?, xml_url = ? WHERE id_baja = ?`,
      [ticket, xmlUrl ? JSON.stringify({ url: xmlUrl }) : null, idBaja]);
    console.log('[SUNAT] darDeBaja ->', JSON.stringify({ idBaja, identificador, ticket }));

    for (let i = 0; i < 3; i++) {
      await sleep(15000);
      let st;
      try {
        st = await getStatus(ticket);
      } catch (e) {
        await registrarSunatLog({ origen: 'BAJA', referenciaId: idBaja, evento: 'getStatus',
          exito: false, httpStatus: e.httpStatus || null, detalle: e.message, duracionMs: Date.now() - t0 });
        continue;
      }
      if (st.statusCode === '98') continue;

      const r = await cerrarBajaDesdeStatus(st, {
        idBaja, identificador, idFactura: id_factura, codigoTipo: factura.codigo_tipo_sunat,
        idOrdenVenta: factura.id_orden_venta, evento: 'getStatus', duracionMs: Date.now() - t0 });

      return res.json({
        ok: r.aceptado, estado: r.estado, idBaja, identificador,
        ticket, statusCode: st.statusCode, responseCode: r.responseCode,
        descripcion: r.descripcion, cdrUrl: r.cdrUrl,
        nota: r.aceptado
          ? (factura.codigo_tipo_sunat === '01'
              ? 'Factura marcada BAJA/Anulada y OV liberada para re-facturar. Ajuste de stock NO automático (proceso de negocio aparte).'
              : 'Nota marcada BAJA/Anulada. La factura original sigue vigente; la OV no se libera.')
          : undefined
      });
    }

    return res.status(202).json({
      ok: null, estado: 'ENVIADO', idBaja, identificador, ticket,
      mensaje: 'RA en proceso (statusCode 98). Reintentar getStatus con el ticket más tarde.'
    });
  } catch (e) { next(e); }
}

export async function verificarEstado(req, res, next) {
  const id = Number(req.params.id);
  try {
    if (!id) throw new AppError('id de comprobante inválido', 400);
    const [[f]] = await pool.query(
      `SELECT id_factura, numero_factura, serie, numero, codigo_tipo_sunat, id_orden_venta,
              sunat_estado, sunat_response_code, sunat_response_desc, cdr_url, xml_url
         FROM facturas_venta WHERE id_factura = ?`, [id]);
    if (!f) throw new AppError('Comprobante no existe', 404);

    const base = {
      idFactura: f.id_factura, comprobante: f.numero_factura, tipo: f.codigo_tipo_sunat,
      sunatEstado: f.sunat_estado, responseCode: f.sunat_response_code,
      descripcion: f.sunat_response_desc,
      xmlUrl: extraerUrl(f.xml_url), cdrUrl: extraerUrl(f.cdr_url)
    };

    const pendiente = f.sunat_estado === 'ENVIADO';
    if (!(sunatConfig.mode === 'PROD' && pendiente)) {
      return res.json({
        ...base,
        consultaEnVivo: false,
        aviso: sunatConfig.mode !== 'PROD'
          ? 'Consulta en vivo a SUNAT no disponible en BETA (billConsultService es solo producción); se devuelve el estado registrado en BD.'
          : 'El comprobante ya tiene estado final; no se consultó en vivo.'
      });
    }

    const t0 = Date.now();
    let cdrResp;
    try {
      cdrResp = await getStatusCdr(f.codigo_tipo_sunat, f.serie, f.numero);
    } catch (e) {
      await registrarSunatLog({ origen: 'CONSULTA', referenciaId: id, evento: 'getStatusCdr',
        exito: false, httpStatus: e.httpStatus || null, detalle: e.message, duracionMs: Date.now() - t0 });
      throw e;
    }
    if (!['0001', '0002', '0003'].includes(cdrResp.statusCode)) {
      await registrarSunatLog({ origen: 'CONSULTA', referenciaId: id, evento: 'getStatusCdr',
        exito: false, httpStatus: 200,
        detalle: `${cdrResp.statusCode} ${cdrResp.statusMessage}`.slice(0, 4000), duracionMs: Date.now() - t0 });
      return res.json({
        idFactura: id, comprobante: f.numero_factura, tipo: f.codigo_tipo_sunat,
        consultaEnVivo: true, statusCode: cdrResp.statusCode, statusMessage: cdrResp.statusMessage,
        sunatEstado: 'ENVIADO', responseCode: null,
        xmlUrl: extraerUrl(f.xml_url), cdrUrl: extraerUrl(f.cdr_url)
      });
    }

    const r = await cerrarFacturaDesdeStatusCdr(cdrResp, {
      idFactura: id, codigoTipo: f.codigo_tipo_sunat, serie: f.serie, numero: f.numero,
      idOrdenVenta: f.id_orden_venta, idEmpleado: req.user?.id_empleado || null,
      evento: 'getStatusCdr', origen: 'CONSULTA', duracionMs: Date.now() - t0 });

    return res.json({
      idFactura: id, comprobante: f.numero_factura, tipo: f.codigo_tipo_sunat,
      consultaEnVivo: true, statusCode: cdrResp.statusCode, statusMessage: cdrResp.statusMessage,
      sunatEstado: r.estado, responseCode: r.responseCode,
      xmlUrl: extraerUrl(f.xml_url), cdrUrl: r.cdrUrl
    });
  } catch (e) { next(e); }
}


const MOTIVOS_GRE_VALIDOS = ['01', '02', '04', '08', '09', '13', '14', '18'];

export async function emitirGuiaRemision(req, res, next) {
  try {
    const idGuia = Number(req.params.id);
    if (!idGuia) throw new AppError('id de guía inválido', 400);

    const b = req.body || {};

    const sets = [];
    const vals = [];
    if (typeof b.direccion_llegada === 'string' && b.direccion_llegada.trim()) {
      sets.push('direccion_llegada = ?', 'punto_llegada = ?');
      vals.push(b.direccion_llegada.trim().slice(0, 250), b.direccion_llegada.trim().slice(0, 250));
    }
    if (b.ubigeo_llegada !== undefined && b.ubigeo_llegada !== null && String(b.ubigeo_llegada).trim() !== '') {
      const u = String(b.ubigeo_llegada).trim();
      if (!ubigeoValido(u)) throw new AppError(`Ubigeo de llegada inválido: "${u}" (6 dígitos)`, 400);
      sets.push('ubigeo_llegada = ?'); vals.push(u);
    }
    if (b.ciudad_llegada !== undefined) { sets.push('ciudad_llegada = ?'); vals.push(String(b.ciudad_llegada || '').slice(0, 120)); }

    if (b.peso_bruto_kg !== undefined && b.peso_bruto_kg !== null && String(b.peso_bruto_kg) !== '') {
      const peso = Number(b.peso_bruto_kg);
      if (!(peso > 0)) throw new AppError('El peso bruto debe ser mayor a 0', 400);
      sets.push('peso_bruto_kg = ?'); vals.push(peso);
    }

    if (b.motivo_traslado_cod !== undefined && String(b.motivo_traslado_cod).trim() !== '') {
      const cod = String(b.motivo_traslado_cod).trim();
      if (!MOTIVOS_GRE_VALIDOS.includes(cod)) throw new AppError(`Motivo de traslado inválido: "${cod}"`, 400);
      sets.push('motivo_traslado_cod = ?'); vals.push(cod);
      if (cod === '13') {
        if (b.motivo_descripcion !== undefined) {
          const problemaMotivo = problemaDescripcionMotivo(b.motivo_descripcion);
          if (problemaMotivo) throw new AppError(problemaMotivo, 400);
          sets.push('motivo_descripcion = ?'); vals.push(limpiarDescripcionMotivo(b.motivo_descripcion));
        }
      } else {
        sets.push('motivo_descripcion = NULL');
      }
    }
    if (b.es_comercio_exterior !== undefined) {
      sets.push('es_comercio_exterior = ?'); vals.push(b.es_comercio_exterior ? 1 : 0);
    }

    if (b.transporte && typeof b.transporte === 'object') {
      const t = b.transporte;
      const modo = t.modo || null;
      if (modo === 'particular') {
        const placaN = normalizarPlaca(t.placa);
        if (!placaValida(placaN)) throw new AppError(`Placa inválida: "${t.placa}" (6 a 8 caracteres alfanuméricos)`, 400);
        if (!dniValido(t.dni)) throw new AppError(`DNI del conductor inválido: "${t.dni}" (8 dígitos)`, 400);
        if (!String(t.conductor || '').trim()) throw new AppError('Falta el nombre del conductor', 400);
        if (!String(t.licencia || '').trim()) throw new AppError('Falta la licencia de conducir', 400);
        sets.push('transporte_modo = ?', 'transporte_placa = ?', 'transporte_dni = ?', 'transporte_conductor = ?', 'transporte_licencia = ?',
          'id_conductor = NULL', 'id_vehiculo = NULL', 'id_transportista = NULL');
        vals.push('particular', placaN, String(t.dni).trim(), String(t.conductor).trim().slice(0, 250), String(t.licencia).trim().slice(0, 30));
      } else if (modo === 'flota') {
        if (t.id_conductor) { sets.push('id_conductor = ?'); vals.push(Number(t.id_conductor)); }
        if (t.id_vehiculo) { sets.push('id_vehiculo = ?'); vals.push(Number(t.id_vehiculo)); }
        sets.push('id_conductor2 = ?'); vals.push(t.id_conductor2 ? Number(t.id_conductor2) : null);
        sets.push('id_vehiculo2 = ?'); vals.push(t.id_vehiculo2 ? Number(t.id_vehiculo2) : null);
        sets.push('transporte_modo = ?', 'transporte_placa = NULL', 'transporte_dni = NULL', 'transporte_conductor = NULL', 'transporte_licencia = NULL', 'id_transportista = NULL');
        vals.push('flota');
      } else if (modo === 'tercero') {
        let idT = t.transportista?.id_transportista ? Number(t.transportista.id_transportista) : null;
        if (!idT && t.transportista?.ruc) {
          idT = await upsertTransportista(t.transportista.ruc, t.transportista.razon_social, t.transportista.numero_mtc);
          if (!idT) throw new AppError('No se pudo registrar el transportista: revisa el RUC (11 dígitos) y la razón social', 400);
        }
        if (idT) { sets.push('id_transportista = ?'); vals.push(idT); }
        sets.push('transporte_modo = ?', 'id_conductor = NULL', 'id_vehiculo = NULL', 'id_conductor2 = NULL', 'id_vehiculo2 = NULL');
        vals.push('tercero');
        const registrar = t.registrar ? 1 : 0;
        sets.push('transporte_registrar = ?'); vals.push(registrar);
        const fechaEntrega = String(t.fecha_entrega || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaEntrega)) {
          throw new AppError('Falta la fecha de entrega de bienes al transportista (obligatoria en transporte público)', 400);
        }
        if (fechaEntrega < fechaLima().emision) {
          throw new AppError(`La fecha de entrega al transportista (${fechaEntrega}) no puede ser anterior a hoy`, 400);
        }
        sets.push('transporte_fecha_entrega = ?'); vals.push(fechaEntrega);
        if (registrar) {
          const placaN = normalizarPlaca(t.placa);
          if (!placaValida(placaN)) throw new AppError(`Placa inválida: "${t.placa}" (6 a 8 caracteres alfanuméricos)`, 400);
          if (!dniValido(t.dni)) throw new AppError(`DNI del conductor inválido: "${t.dni}" (8 dígitos)`, 400);
          if (!String(t.conductor || '').trim()) throw new AppError('Falta el nombre del conductor', 400);
          if (!String(t.licencia || '').trim()) throw new AppError('Falta la licencia de conducir', 400);
          const placa2N = normalizarPlaca(t.placa2);
          if (placa2N && !placaValida(placa2N)) throw new AppError(`Placa del segundo vehículo inválida: "${t.placa2}"`, 400);
          if (t.dni2 && !dniValido(t.dni2)) throw new AppError(`DNI del segundo conductor inválido: "${t.dni2}" (8 dígitos)`, 400);
          sets.push('transporte_placa = ?', 'transporte_tuc = ?', 'transporte_autorizacion = ?',
            'transporte_placa2 = ?', 'transporte_tuc2 = ?', 'transporte_autorizacion2 = ?',
            'transporte_dni = ?', 'transporte_conductor = ?', 'transporte_licencia = ?',
            'transporte_dni2 = ?', 'transporte_conductor2 = ?', 'transporte_licencia2 = ?');
          vals.push(placaN, t.tuc || null, t.autorizacion || null,
            placa2N || null, t.tuc2 || null, t.autorizacion2 || null,
            String(t.dni).trim(), String(t.conductor).trim().slice(0, 250), String(t.licencia).trim().slice(0, 30),
            t.dni2 ? String(t.dni2).trim() : null, t.conductor2 ? String(t.conductor2).trim().slice(0, 250) : null, t.licencia2 ? String(t.licencia2).trim().slice(0, 30) : null);
        } else {
          sets.push('transporte_placa = NULL', 'transporte_dni = NULL', 'transporte_conductor = NULL', 'transporte_licencia = NULL',
            'transporte_placa2 = NULL', 'transporte_dni2 = NULL', 'transporte_conductor2 = NULL', 'transporte_licencia2 = NULL');
        }
        if (t.indicadores && typeof t.indicadores === 'object') {
          sets.push('transporte_ind_transbordo = ?', 'transporte_ind_m1l = ?', 'transporte_ind_retorno_vacio = ?');
          vals.push(t.indicadores.transbordo ? 1 : 0, t.indicadores.m1l ? 1 : 0, t.indicadores.retornoVacio ? 1 : 0);
        }
      }
    }

    if (sets.length) {
      vals.push(idGuia);
      await pool.query(`UPDATE guias_remision SET ${sets.join(', ')} WHERE id_guia = ?`, vals);
    }
        if (Array.isArray(b.codigos_bien) && b.codigos_bien.length) {
      for (const item of b.codigos_bien) {
        const idDetalle = Number(item?.id_detalle);
        const codigo = String(item?.codigo_bien || '').trim();
        if (!idDetalle) throw new AppError('codigos_bien: id_detalle inválido', 400);
        if (!codigoBienValido(codigo)) {
          throw new AppError(`Código de bien inválido en el detalle ${idDetalle}: debe tener 13 dígitos (GTIN-13)`, 400);
        }
        const [result] = await pool.query(
          'UPDATE detalle_guia_remision SET codigo_bien = ? WHERE id_detalle = ? AND id_guia = ?',
          [codigo || null, idDetalle, idGuia]);
        if (result.affectedRows === 0) {
          throw new AppError(`El detalle ${idDetalle} no pertenece a esta guía`, 400);
        }
      }
    }

    if (Array.isArray(b.docs_relacionados_venta)) {
      const limpias = [];
      const vistos = new Set();
      for (const d of b.docs_relacionados_venta) {
        const serie = String(d?.serie || '').trim().toUpperCase();
        const numero = String(d?.numero || '').trim();
        if (!serie || !numero) throw new AppError('Documento relacionado inválido: falta serie o número de la factura', 400);
        if (!/^[A-Z0-9]{1,20}$/.test(serie)) throw new AppError(`Serie de factura inválida: "${serie}"`, 400);
        if (!/^[0-9]{1,50}$/.test(numero)) throw new AppError(`Número de factura inválido: "${numero}"`, 400);
        const clave = `01|${serie}|${numero}`;
        if (vistos.has(clave)) continue;
        vistos.add(clave);
        limpias.push({ serie, numero, id_factura: d?.id_factura ? Number(d.id_factura) : null });
      }
      await pool.query('DELETE FROM guias_remision_factura_referencia WHERE id_guia = ?', [idGuia]);
      if (limpias.length) {
        await pool.query(
          `INSERT IGNORE INTO guias_remision_factura_referencia
             (id_guia, tipo_cod, tipo_desc, serie, numero, id_factura) VALUES ?`,
          [limpias.map((x) => [idGuia, '01', 'Factura', x.serie, x.numero, x.id_factura])]);
      }
    }

    const observacion = b.observaciones !== undefined ? String(b.observaciones) : undefined;
    const r = await emitirGuiaGre(idGuia, req.user?.id_empleado || null, observacion);
    res.status(r.httpStatus).json(r.body);
  } catch (e) { next(e); }
}

export async function validarGuia(req, res, next) {
  try {
    const idGuia = Number(req.params.id);
    if (!idGuia) throw new AppError('id de guía inválido', 400);
    const validacion = await validarGuiaRemisionPrevia(idGuia);
    res.json({
      ok: true,
      mode: sunatConfig.mode,
      bloqueaEmision: !validacion.ok,
      errores: validacion.errores,
      observaciones: validacion.observaciones
    });
  } catch (e) { next(e); }
}

export async function verificarEstadoGuia(req, res, next) {
  const idGuia = Number(req.params.id);
  try {
    if (!idGuia) throw new AppError('id de guía inválido', 400);
    const [[g]] = await pool.query(
      `SELECT id_guia, numero_guia, serie_sunat, numero_sunat, sunat_estado, sunat_ticket,
              sunat_response_code, sunat_response_desc, xml_url, cdr_url, sunat_qr_url
         FROM guias_remision WHERE id_guia = ?`, [idGuia]);
    if (!g) throw new AppError('Guía no existe', 404);

    const base = {
      idGuia, numeroGuia: g.numero_guia,
      comprobante: g.serie_sunat && g.numero_sunat ? `${g.serie_sunat}-${g.numero_sunat}` : null,
      sunatEstado: g.sunat_estado, ticket: g.sunat_ticket,
      responseCode: g.sunat_response_code, descripcion: g.sunat_response_desc,
      xmlUrl: extraerUrl(g.xml_url), cdrUrl: extraerUrl(g.cdr_url), qrUrl: g.sunat_qr_url
    };
    if (g.sunat_estado !== 'ENVIADO' || !g.sunat_ticket) {
      return res.json({ ...base, consultaEnVivo: false });
    }

    const t0 = Date.now();
    const st = await consultarGuia(g.sunat_ticket);
    if (st.codRespuesta === '98') {
      return res.json({ ...base, consultaEnVivo: true, codRespuesta: '98', mensaje: 'Aún en proceso' });
    }
    const nombre = `${sunatConfig.ruc}-09-${g.serie_sunat}-${g.numero_sunat}`;
    const r = await cerrarTicketGre(idGuia, nombre, g.sunat_ticket, st, t0);
    return res.json({
      ...base, consultaEnVivo: true, sunatEstado: r.estadoFinal, codRespuesta: r.codRespuesta,
      descripcion: r.descripcion, cdrUrl: r.cdrUrl || base.cdrUrl, mock: r.mock
    });
  } catch (e) { next(e); }
}

export async function dejarSinEfectoGuia(req, res, next) {
  try {
    const idGuia = Number(req.params.id);
    const r = await anularGuiaRemision(idGuia, {
      motivo: req.body?.motivo,
      idEmpleado: req.user?.id_empleado || null,
      confirmacionSol: req.body?.confirmacion_sol === true,
      causal: req.body?.causal,
      fechaBajaSunat: req.body?.fecha_baja_sunat,
      evidenciaUrl: req.body?.evidencia_url,
      origen: req.body?.origen || 'SOL_MANUAL'
    });
    res.json({ ok: true, mensaje: 'Baja realizada en SUNAT SOL confirmada y sincronizada en SPI.', ...r });
  } catch (e) { next(e); }
}

export async function reemplazarGuia(req, res, next) {
  next(new AppError(
    'El reemplazo automático de GRE está deshabilitado: primero realiza la baja de la guía original en SUNAT SOL, sincronízala en SPI y luego emite una nueva guía.',
    422
  ));
}

export async function probarTokenGre(req, res, next) {
  try {
    const cid = String(sunatConfig.greClientId || '');
    const sec = String(sunatConfig.greClientSecret || '');
    const diag = {
      mode: sunatConfig.mode,
      tokenUrl: sunatConfig.urls.GRE_TOKEN.replace('{client_id}', cid ? `${cid.slice(0, 4)}…${cid.slice(-4)}` : '(vacío)'),
      username: `${sunatConfig.ruc}${sunatConfig.solUser}`,
      clientIdLen: cid.length,
      clientIdSinEspacios: cid === cid.trim(),
      clientSecretLen: sec.length,
      clientSecretSinEspacios: sec === sec.trim(),
      solPassLen: String(sunatConfig.solPass || '').length,
      solPassSinEspacios: String(process.env.SUNAT_SOL_PASS || '') === String(process.env.SUNAT_SOL_PASS || '').trim(),
      solPassLenCrudo: String(process.env.SUNAT_SOL_PASS || '').length
    };
    try {
      const token = await obtenerTokenGre();
      return res.json({ ok: true, tokenPreview: `${String(token).slice(0, 10)}…`, diag });
    } catch (e) {
      return res.status(502).json({
        ok: false, sunatStatus: e.sunatStatus ?? null, sunatBody: e.sunatBody ?? null,
        error: e.message, diag
      });
    }
  } catch (e) { next(e); }
}

export async function generarPdfComprobante(req, res, next) {
  const idFactura = Number(req.params.id);
  try {
    if (!idFactura) throw new AppError('id de comprobante inválido', 400);
    const [[f]] = await pool.query(
      "SELECT f.*, DATE_FORMAT(f.fecha_emision, '%d/%m/%Y') AS fecha_emision_fmt, " +
      "ov.tipo_venta, ov.dias_credito, DATE_FORMAT(DATE_ADD(f.fecha_emision, INTERVAL ov.dias_credito DAY), '%d/%m/%Y') AS fecha_vencimiento_fmt, " +
      "ov.observaciones AS ov_observaciones, ov.orden_compra_cliente, ov.direccion_entrega, ov.tipo_impuesto, ov.es_exportacion " +
      "FROM facturas_venta f LEFT JOIN ordenes_venta ov ON ov.id_orden_venta = f.id_orden_venta " +
      "WHERE f.id_factura = ?",
      [idFactura]);
    if (!f) throw new AppError('Comprobante no existe', 404);
    if (!['ACEPTADO', 'BAJA', 'RECHAZADO'].includes(f.sunat_estado)) {
      throw new AppError(`El PDF solo se genera para comprobantes ACEPTADOS, dados de BAJA o RECHAZADOS (estado actual: ${f.sunat_estado || 'sin enviar'})`, 409);
    }

    const [[emisor]] = await pool.query('SELECT * FROM empresa_config WHERE id = 1');
    const [[cliente]] = await pool.query('SELECT * FROM clientes WHERE id_cliente = ?', [f.id_cliente]);
      let [detalle] = await pool.query(
      'SELECT d.cantidad, d.precio_unitario, d.descuento_porcentaje, p.codigo, ' +
      'COALESCE(NULLIF(d.descripcion, \'\'), NULLIF(d.descripcion_libre, \'\'), p.nombre) AS nombre, ' +
      'p.codigo_unidad_sunat AS unidad FROM detalle_orden_venta d LEFT JOIN productos p ON p.id_producto = d.id_producto ' +
      'WHERE d.id_orden_venta = ?', [f.id_orden_venta]);

    try {
      const [snapshot] = await pool.query(
        `SELECT cantidad, valor_unitario AS precio_unitario, 0 AS descuento_porcentaje,
                codigo, descripcion AS nombre, codigo_unidad_sunat AS unidad
           FROM facturas_notas_detalle WHERE id_factura = ? ORDER BY id`, [idFactura]);
      if (snapshot.length) detalle = snapshot;
    } catch (error) {
      if (error.code !== 'ER_NO_SUCH_TABLE') throw error;
    }

    const [guiasRef] = await pool.query(
      `SELECT '09' AS tipo_documento, serie_sunat AS serie, numero_sunat AS numero FROM guias_remision
        WHERE id_factura = ? AND serie_sunat IS NOT NULL AND numero_sunat IS NOT NULL
        ORDER BY id_guia`, [idFactura]);
    let guiasManualRef = [];
    try {
      const [gm] = await pool.query(
        'SELECT tipo_documento, serie, numero FROM facturas_guias_referencia WHERE id_factura = ? ORDER BY id', [idFactura]);
      guiasManualRef = gm;
    } catch { }
    const guiasDetalle = [...guiasRef, ...guiasManualRef];
    const guiasTexto = guiasDetalle.map((g) => `${g.serie}-${g.numero}`).join(', ');

    let docAfectado = null;
    if (f.id_factura_ref) {
      const [[ref]] = await pool.query('SELECT numero_factura FROM facturas_venta WHERE id_factura = ?', [f.id_factura_ref]);
      const motivos = motivosValidos(f.codigo_tipo_sunat);
      docAfectado = {
        comprobante: ref?.numero_factura || '-',
        motivo: `${f.motivo_nota_codigo} - ${motivos[f.motivo_nota_codigo] || 'MODIFICACIÓN'}`,
        sustento: String(f.observaciones || '').replace(/[\r\n]+/g, ' ').trim() || null
      };
    }

    const afectacion = afectacionLinea({ tipo_impuesto: f.tipo_impuesto, es_exportacion: f.es_exportacion }, {});

    let motivoEstado = null;
    if (f.sunat_estado === 'RECHAZADO') {
      motivoEstado = f.sunat_response_desc
        ? (f.sunat_response_code ? `(${f.sunat_response_code}) ${f.sunat_response_desc}` : f.sunat_response_desc)
        : null;
    } else if (f.sunat_estado === 'BAJA') {
      const [[b]] = await pool.query(
        'SELECT motivo FROM sunat_bajas_detalle WHERE id_factura = ? ORDER BY id_baja DESC LIMIT 1', [idFactura]);
      motivoEstado = b?.motivo || null;
    } else if (f.estado === 'Anulada') {
      const [[nc]] = await pool.query(
        "SELECT numero_factura FROM facturas_venta WHERE id_factura_ref = ? AND codigo_tipo_sunat = '07' " +
        "AND motivo_nota_codigo = '01' AND sunat_estado = 'ACEPTADO' ORDER BY id_factura DESC LIMIT 1", [idFactura]);
      motivoEstado = nc
        ? `Anulada por Nota de Crédito ${nc.numero_factura} (Anulación de la operación).`
        : 'Operación anulada mediante Nota de Crédito.';
    }

    const qrBuffer = f.sunat_qr_data ? await qrPng(f.sunat_qr_data) : null;
    const clientePdf = afectacion === '40'
      ? {
          ...cliente,
          tipo_documento: 'SIN DOCUMENTO',
          ruc: '-',
          direccion_despacho: direccionEstablecimientoEmisor(emisor)
        }
      : cliente;
    const pdf = await generarComprobanteSunatPDF({
      comprobante: {
        codigo_tipo_sunat: f.codigo_tipo_sunat, serie: f.serie, numero: f.numero,
        fecha_emision: f.fecha_emision_fmt, moneda: f.moneda,
        tipo_venta: ['07', '08'].includes(String(f.codigo_tipo_sunat)) ? null : f.tipo_venta,
        dias_credito: f.dias_credito, fecha_vencimiento: f.fecha_vencimiento_fmt,
        observaciones: (f.observaciones != null)
          ? f.observaciones
          : componerObservacion(f.ov_observaciones, f.orden_compra_cliente),
        orden_compra: f.orden_compra_cliente || null,
        direccion_entrega: f.direccion_entrega,
        subtotal: f.subtotal, igv: f.igv, total: f.total, afectacion,
        guias: guiasTexto, guias_detalle: guiasDetalle,
        sunat_digest_value: f.sunat_digest_value, sunat_estado: f.sunat_estado, estado: f.estado, motivoEstado, docAfectado
      },
      emisor, cliente: clientePdf, detalle, qrBuffer
    });

    if (process.env.SUNAT_PDF_SKIP_UPLOAD !== '1' && req.query.noupload !== '1') {
      try {
        const url = await subirRaw(pdf, `sunat/pdf/${f.sunat_nombre_xml || `${f.serie}-${f.numero}`}.pdf`);
        await pool.query('UPDATE facturas_venta SET url_pdf = ? WHERE id_factura = ?', [url, idFactura]);
      } catch (e) { console.warn('[SUNAT] subir PDF comprobante falló:', e.message); }
    }

    const nombrePdf = `${f.sunat_nombre_xml || `${f.serie}-${f.numero}`}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${nombrePdf}"`);
    res.send(pdf);
  } catch (e) { next(e); }
}

export async function descargarArchivoGuia(req, res, next) {
  try {
    const idGuia = Number(req.params.id);
    const tipo = String(req.params.tipo || '').toLowerCase();
    if (!idGuia) throw new AppError('id de guía inválido', 400);
    if (!['xml', 'cdr'].includes(tipo)) throw new AppError('Tipo de archivo inválido (xml o cdr)', 400);

    const [[g]] = await pool.query(
      'SELECT serie_sunat, numero_sunat, xml_url, cdr_url FROM guias_remision WHERE id_guia = ?',
      [idGuia]
    );
    if (!g) throw new AppError('Guía no existe', 404);
    const url = extraerUrl(tipo === 'xml' ? g.xml_url : g.cdr_url);
    if (!url) throw new AppError(`La GRE todavía no tiene ${tipo === 'xml' ? 'XML firmado' : 'CDR'} disponible`, 404);

    let remota;
    try { remota = new URL(url); }
    catch { throw new AppError('La URL almacenada del archivo no es válida', 500); }
    if (remota.protocol !== 'https:' || !/(^|\.)cloudinary\.com$/i.test(remota.hostname)) {
      throw new AppError('El archivo de la GRE no pertenece al almacenamiento autorizado', 403);
    }

    const controlador = new AbortController();
    const timeoutId = setTimeout(() => controlador.abort(), 20000);
    let respuesta;
    try {
      respuesta = await fetch(remota.href, {
        headers: { 'User-Agent': 'SPI-SUNAT/1.0' },
        signal: controlador.signal
      });
    } catch {
      throw new AppError(`No se pudo conectar al almacenamiento para descargar el ${tipo.toUpperCase()}`, 502);
    } finally {
      clearTimeout(timeoutId);
    }
    if (!respuesta.ok) {
      throw new AppError(`No se pudo recuperar el ${tipo.toUpperCase()} almacenado (${respuesta.status})`, 502);
    }

    const base = `${sunatConfig.ruc}-09-${g.serie_sunat}-${g.numero_sunat}`;
    const nombre = tipo === 'xml' ? `${base}.xml` : `R-${base}.zip`;
    res.setHeader('Content-Type', tipo === 'xml' ? 'application/xml; charset=utf-8' : 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${nombre}"`);
    respuesta.body.pipe(res);
  } catch (e) { next(e); }
}

export async function generarPdfGuia(req, res, next) {
  const idGuia = Number(req.params.id);
  try {
    if (!idGuia) throw new AppError('id de guía inválido', 400);

    const idEmision = Number(req.query.emision);
    if (idEmision) {
      const [[em]] = await pool.query(
        'SELECT * FROM guias_remision_emisiones WHERE id_emision = ? AND id_guia = ?', [idEmision, idGuia]);
      if (!em) throw new AppError('Intento de emisión no encontrado', 404);
      const snap = typeof em.snapshot_json === 'string' ? JSON.parse(em.snapshot_json) : (em.snapshot_json || {});
      const [[emisor]] = await pool.query('SELECT * FROM empresa_config WHERE id = 1');
      let qrBuffer = null;
      if (em.sunat_estado === 'ACEPTADO' && em.sunat_qr_url) {
        try { qrBuffer = await qrPng(extraerUrl(em.sunat_qr_url) || em.sunat_qr_url); } catch { }
      }
      const pdf = await generarGuiaRemisionSunatPDF({
        guia: { ...(snap.guia || {}), sunat_estado: em.sunat_estado, motivo_estado: em.sunat_response_desc },
        emisor,
        cliente: snap.cliente || null,
        detalle: snap.detalle || [],
        transportista: snap.transportista || null,
        conductores: snap.conductores || [],
        vehiculos: snap.vehiculos || [],
        indicadores: snap.indicadores || {},
        registrar: snap.registrar !== false,
        modalidad: snap.modalidad || null,
        fechaEntrega: snap.fechaEntrega || null,
        comex: snap.comex || null,
        proveedor: snap.proveedor || null,
        docRelacionado: snap.docRelacionado || null,
        docsRelacionadosVenta: snap.docsRelacionadosVenta || [],
        qrBuffer,
      });
      const nombreEm = `${sunatConfig.ruc}-09-${em.serie_sunat}-${em.numero_sunat}-${em.sunat_estado || 'INTENTO'}.pdf`;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${nombreEm}"`);
      return res.send(pdf);
    }

    const [[g]] = await pool.query(
      "SELECT g.*, DATE_FORMAT(COALESCE(g.sunat_fecha_envio, g.fecha_emision), '%d/%m/%Y %H:%i:%s') AS fecha_emision_fmt, " +
      "DATE_FORMAT(g.fecha_traslado, '%d/%m/%Y') AS fecha_traslado_fmt, ov.orden_compra_cliente, " +
      "ov.transporte_placa AS ov_transporte_placa, ov.transporte_conductor AS ov_transporte_conductor, " +
      "ov.transporte_dni AS ov_transporte_dni, ov.transporte_licencia AS ov_transporte_licencia, " +
      "ov.transporte_dni2 AS ov_transporte_dni2, ov.transporte_conductor2 AS ov_transporte_conductor2, ov.transporte_licencia2 AS ov_transporte_licencia2, " +
      "ov.transporte_tuc AS ov_transporte_tuc, ov.transporte_autorizacion AS ov_transporte_autorizacion, " +
      "ov.transporte_placa2 AS ov_transporte_placa2, ov.transporte_tuc2 AS ov_transporte_tuc2, ov.transporte_autorizacion2 AS ov_transporte_autorizacion2, " +
      "ov.transporte_registrar AS ov_transporte_registrar, " +
      "ov.transporte_ind_transbordo AS ov_ind_transbordo, ov.transporte_ind_m1l AS ov_ind_m1l, ov.transporte_ind_retorno_vacio AS ov_ind_retorno_vacio, " +
      "DATE_FORMAT(ov.transporte_fecha_entrega, '%d/%m/%Y') AS ov_transporte_fecha_entrega, " +
      "t.razon_social AS transportista_razon, t.ruc AS transportista_ruc, t.numero_mtc AS transportista_mtc, " +
      "pr.razon_social AS proveedor_razon, pr.ruc AS proveedor_ruc, " +
      "oc.serie_documento AS oc_serie_doc, oc.numero_documento AS oc_numero_doc " +
      "FROM guias_remision g LEFT JOIN ordenes_venta ov ON ov.id_orden_venta = g.id_orden_venta " +
      "LEFT JOIN transportistas t ON t.id_transportista = g.id_transportista " +
      "LEFT JOIN proveedores pr ON pr.id_proveedor = g.id_proveedor " +
      "LEFT JOIN ordenes_compra oc ON oc.id_orden_compra = g.id_orden_compra WHERE g.id_guia = ?",
      [idGuia]);
    if (!g) throw new AppError('Guía no existe', 404);
    if (!['ACEPTADO', 'ANULADA', 'REEMPLAZADA'].includes(g.sunat_estado)) {
      throw new AppError(`El PDF de la GRE solo se genera desde estado ACEPTADO (estado actual: ${g.sunat_estado || 'sin enviar'})`, 409);
    }
    let reemplazoRef = null;
    if (g.id_guia_reemplazo) {
      const [[gr]] = await pool.query('SELECT serie_sunat, numero_sunat FROM guias_remision WHERE id_guia = ?', [g.id_guia_reemplazo]);
      if (gr?.serie_sunat && gr?.numero_sunat) reemplazoRef = `${gr.serie_sunat}-${gr.numero_sunat}`;
    }

    const [[emisor]] = await pool.query('SELECT * FROM empresa_config WHERE id = 1');
    const [[cliente]] = g.id_cliente
      ? await pool.query('SELECT * FROM clientes WHERE id_cliente = ?', [g.id_cliente])
      : [[null]];

    const esCompra = g.tipo_origen === 'Compra';
    const destinatarioPdf = esCompra
      ? { razon_social: emisor.razon_social, ruc: emisor.ruc, direccion: emisor.direccion }
      : cliente;
    const proveedorPdf = (esCompra && g.proveedor_ruc)
      ? { razon_social: g.proveedor_razon, ruc: g.proveedor_ruc } : null;
    const docRelacionadoPdf = (esCompra && g.oc_serie_doc && g.oc_numero_doc)
      ? { tipo_desc: 'Factura', serie: g.oc_serie_doc, numero: g.oc_numero_doc } : null;

    let transportistaPdf = null, conductores = [], vehiculosPdf = [], indicadoresPdf = {};
    let registrarPdf = true, modalidadPdf = null, fechaEntregaPdf = null;
    if (g.transporte_modo === 'particular' || (!g.transporte_modo && g.transporte_placa)) {
      modalidadPdf = '02';
      conductores = g.transporte_dni ? [{ dni: g.transporte_dni, nombre_completo: g.transporte_conductor, licencia_conducir: g.transporte_licencia }] : [];
      vehiculosPdf = g.transporte_placa ? [{ placa: normalizarPlaca(g.transporte_placa) }] : [];
    } else if (g.id_transportista) {
      modalidadPdf = '01';
      transportistaPdf = { razon: g.transportista_razon, ruc: g.transportista_ruc, mtc: g.transportista_mtc };
      const isoToFmt = (v) => { const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : null; };
      registrarPdf = (g.transporte_registrar ?? g.ov_transporte_registrar) !== 0;
      indicadoresPdf = {
        transbordo: !!(g.transporte_ind_transbordo ?? g.ov_ind_transbordo),
        m1l: !!(g.transporte_ind_m1l ?? g.ov_ind_m1l),
        retornoVacio: !!(g.transporte_ind_retorno_vacio ?? g.ov_ind_retorno_vacio),
      };
      fechaEntregaPdf = g.transporte_fecha_entrega ? isoToFmt(g.transporte_fecha_entrega) : (g.ov_transporte_fecha_entrega || null);
      if (registrarPdf) {
        const dni1 = g.transporte_dni || g.ov_transporte_dni;
        if (dni1) conductores.push({ dni: dni1, nombre_completo: g.transporte_conductor || g.ov_transporte_conductor, licencia_conducir: g.transporte_licencia || g.ov_transporte_licencia });
        const dni2 = g.transporte_dni2 || g.ov_transporte_dni2;
        if (dni2) conductores.push({ dni: dni2, nombre_completo: g.transporte_conductor2 || g.ov_transporte_conductor2, licencia_conducir: g.transporte_licencia2 || g.ov_transporte_licencia2 });
        const p1 = normalizarPlaca(g.transporte_placa || g.ov_transporte_placa);
        if (p1) vehiculosPdf.push({ placa: p1, tuce: g.transporte_tuc || g.ov_transporte_tuc || null, autorizacion: g.transporte_autorizacion || g.ov_transporte_autorizacion || null });
        const p2 = normalizarPlaca(g.transporte_placa2 || g.ov_transporte_placa2);
        if (p2) vehiculosPdf.push({ placa: p2, tuce: g.transporte_tuc2 || g.ov_transporte_tuc2 || null, autorizacion: g.transporte_autorizacion2 || g.ov_transporte_autorizacion2 || null });
      }
    } else {
      modalidadPdf = '02';
      const [[cRow]] = g.id_conductor
        ? await pool.query('SELECT dni, nombre_completo, licencia_conducir FROM empleados WHERE id_empleado = ?', [g.id_conductor])
        : [[null]];
      const [[vRow]] = g.id_vehiculo
        ? await pool.query('SELECT placa FROM flota WHERE id_vehiculo = ?', [g.id_vehiculo])
        : [[null]];
      conductores = cRow ? [cRow] : [];
      vehiculosPdf = vRow?.placa ? [{ placa: normalizarPlaca(vRow.placa) }] : [];
      if (g.id_conductor2) {
        const [[c2]] = await pool.query('SELECT dni, nombre_completo, licencia_conducir FROM empleados WHERE id_empleado = ?', [g.id_conductor2]);
        if (c2) conductores.push(c2);
      }
      if (g.id_vehiculo2) {
        const [[v2]] = await pool.query('SELECT placa FROM flota WHERE id_vehiculo = ?', [g.id_vehiculo2]);
        if (v2?.placa) vehiculosPdf.push({ placa: normalizarPlaca(v2.placa) });
      }
    }
      const [detalle] = await pool.query(
  'SELECT d.id_producto, d.cantidad, d.subpartida_nacional, d.codigo_documento, d.descripcion AS descripcion_documento, ' +
  'd.unidad_medida AS unidad_documento_sunat, d.codigo_bien, p.codigo, p.nombre, p.codigo_unidad_sunat FROM detalle_guia_remision d ' +
  'LEFT JOIN productos p ON p.id_producto = d.id_producto WHERE d.id_guia = ? ORDER BY d.id_detalle', [idGuia]);
    const detallePdf = esCompra
      ? detalle.map((d) => ({
          ...d,
          codigo: d.codigo_documento || d.codigo,
          nombre: d.descripcion_documento || d.nombre,
          codigo_unidad_sunat: d.unidad_documento_sunat || d.codigo_unidad_sunat,
        }))
      : detalle.map((d) => {
          const esLibre = d.id_producto == null;
          return {
            ...d,
            codigo: d.codigo || null,
            nombre: (d.descripcion_documento && d.descripcion_documento.trim() !== '')
              ? d.descripcion_documento.trim()
              : d.nombre,
            codigo_unidad_sunat: esLibre ? (d.unidad_documento_sunat || 'NIU') : d.codigo_unidad_sunat,
          };
        });

    let docsRelacionadosVentaPdf = [];
    if (!esCompra && Number(g.es_comercio_exterior) !== 1) {
      const [refs] = await pool.query(
        'SELECT tipo_desc, serie, numero FROM guias_remision_factura_referencia WHERE id_guia = ? ORDER BY id', [idGuia]);
      docsRelacionadosVentaPdf = refs.map((r) => ({
        tipo_desc: r.tipo_desc,
        numero: r.serie ? `${r.serie}-${r.numero}` : r.numero,
      }));
    }

    let comexPdf = null;
    if (Number(g.es_comercio_exterior) === 1) {
      const [docsRel] = await pool.query(
        'SELECT tipo_desc, serie, numero FROM guias_remision_doc_relacionado WHERE id_guia = ?', [idGuia]);
      const [contenedores] = await pool.query(
        'SELECT numero_contenedor, numero_precinto FROM guias_remision_contenedor WHERE id_guia = ?', [idGuia]);
      comexPdf = {
        destinatario: g.destinatario_razon ? { razon_social: g.destinatario_razon, ruc: g.destinatario_ruc } : null,
        docsRelacionados: docsRel,
        contenedores,
        trasladoTotalDam: Number(g.traslado_total_dam) !== 0,
        unidadPeso: 'KGM'
      };
    }

    if (!g.sunat_qr_url && !g.sunat_digest_value) {
      throw new AppError('La GRE aceptada no tiene el DigestValue de su XML firmado; no se puede generar un QR verificable', 409);
    }
    const fechaQr = String(g.fecha_emision_fmt || '').split(' ')[0];
    const qrData = g.sunat_qr_url || generarQrGre({
      ruc: emisor.ruc,
      tipo: '09',
      serie: g.serie_sunat,
      numero: g.numero_sunat,
      fechaEmision: fechaQr,
      numDocDestinatario: destinatarioPdf?.ruc || destinatarioPdf?.numero_documento || '',
      hash: g.sunat_digest_value
    }).data;
    const qrBuffer = await qrPng(qrData);
    const pdf = await generarGuiaRemisionSunatPDF({
      guia: {
        serie_sunat: g.serie_sunat, numero_sunat: g.numero_sunat,
        fecha_emision: g.fecha_emision_fmt, fecha_traslado: g.fecha_traslado_fmt,
        motivo_traslado_cod: g.motivo_traslado_cod, motivo_descripcion: g.motivo_descripcion,
        peso_bruto_kg: g.peso_bruto_kg,
        ubigeo_partida: g.ubigeo_partida, direccion_partida: g.direccion_partida,
        ubigeo_llegada: g.ubigeo_llegada, direccion_llegada: g.direccion_llegada,
        sunat_estado: g.sunat_estado, sunat_digest_value: g.sunat_digest_value,
        observaciones: (g.observaciones != null && g.observaciones !== '')
          ? g.observaciones
          : componerObservacionGuia(g.observaciones, g.orden_compra_cliente),
        motivo_anulacion: g.motivo_anulacion, reemplazo_ref: reemplazoRef
      },
      emisor, cliente: destinatarioPdf, detalle: detallePdf,
      proveedor: proveedorPdf, docRelacionado: docRelacionadoPdf, docsRelacionadosVenta: docsRelacionadosVentaPdf,
      transportista: transportistaPdf, conductores, vehiculos: vehiculosPdf,
      indicadores: indicadoresPdf, registrar: registrarPdf, modalidad: modalidadPdf, fechaEntrega: fechaEntregaPdf,
      comex: comexPdf,
      qrBuffer
    });

    if (process.env.SUNAT_PDF_SKIP_UPLOAD !== '1') {
      try {
        const url = await subirRaw(pdf, `sunat/pdf/${sunatConfig.ruc}-09-${g.serie_sunat}-${g.numero_sunat}.pdf`);
        await pool.query('UPDATE guias_remision SET url_pdf = COALESCE(?, url_pdf) WHERE id_guia = ?', [url, idGuia]);
      } catch (e) { console.warn('[SUNAT] subir PDF GRE falló:', e.message); }
    }

    const nombrePdf = `${sunatConfig.ruc}-09-${g.serie_sunat}-${g.numero_sunat}-GRE-REMITENTE.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${nombrePdf}"`);
    res.send(pdf);
  } catch (e) { next(e); }
}

export async function jobTick(req, res, next) {
  try {
    const token = process.env.SUNAT_JOBS_TOKEN;
    if (!token || req.get('x-jobs-token') !== token) {
      return res.status(401).json({ ok: false, error: 'token de job inválido o no configurado' });
    }
    const resumen = await ejecutarReintentosSunat(req.app.get('socketio'));
    res.json({ ok: true, resumen });
  } catch (e) { next(e); }
}

export async function monitorSunat(req, res, next) {
  try {
    const filtroLogsVigentes = `(
      (l.origen = 'FACTURA' AND EXISTS (
        SELECT 1 FROM facturas_venta fv
         WHERE fv.id_factura = l.referencia_id
           AND (fv.codigo_tipo_sunat IS NULL OR fv.codigo_tipo_sunat = '01')
      ))
      OR (l.origen = 'NOTA' AND EXISTS (
        SELECT 1 FROM facturas_venta fv
         WHERE fv.id_factura = l.referencia_id
           AND fv.codigo_tipo_sunat IN ('07','08')
      ))
      OR (l.origen = 'GRE_REMITENTE' AND EXISTS (
        SELECT 1 FROM guias_remision gr WHERE gr.id_guia = l.referencia_id
      ))
      OR (l.origen = 'BAJA' AND EXISTS (
        SELECT 1 FROM sunat_bajas sb WHERE sb.id_baja = l.referencia_id
      ))
      OR (l.origen = 'CONSULTA' AND EXISTS (
        SELECT 1 FROM facturas_venta fv WHERE fv.id_factura = l.referencia_id
      ))
      OR l.origen IN ('TOKEN','RESUMEN')
    )`;

    const [
      [facturasBase], [manualesSinRegistro], [notasCredito], [notasDebito],
      [guias], [bajas], [rechazosComprobantes], [rechazosGuias],
      [rechazosBajas], [erroresLog],
      [ventanas], [actividadDiaria], [actividadHoraria], [porOrigen], [antiguedad]
    ] = await Promise.all([
      pool.query(
        `SELECT estado, COUNT(*) AS n, SUM(es_manual) AS manuales
           FROM (
             SELECT
               CASE
                 WHEN EXISTS (
                   SELECT 1
                     FROM facturas_venta nc
                    WHERE nc.id_factura_ref = fv.id_factura
                      AND nc.codigo_tipo_sunat = '07'
                      AND nc.motivo_nota_codigo = '01'
                      AND nc.sunat_estado = 'ACEPTADO'
                 ) THEN 'ANULADA'
                 WHEN ov.facturado_sunat = 1
                  AND (fv.sunat_estado IS NULL OR fv.sunat_estado = 'PENDIENTE')
                   THEN 'ACEPTADO'
                 ELSE COALESCE(fv.sunat_estado, 'PENDIENTE')
               END AS estado,
               CASE
                 WHEN NOT EXISTS (
                   SELECT 1
                     FROM facturas_venta nc
                    WHERE nc.id_factura_ref = fv.id_factura
                      AND nc.codigo_tipo_sunat = '07'
                      AND nc.motivo_nota_codigo = '01'
                      AND nc.sunat_estado = 'ACEPTADO'
                 )
                  AND ov.facturado_sunat = 1
                  AND (fv.sunat_estado IS NULL OR fv.sunat_estado = 'PENDIENTE')
                   THEN 1 ELSE 0
               END AS es_manual
             FROM facturas_venta fv
             LEFT JOIN ordenes_venta ov ON ov.id_orden_venta = fv.id_orden_venta
             WHERE fv.codigo_tipo_sunat IS NULL OR fv.codigo_tipo_sunat = '01'
           ) AS facturas_clasificadas
          GROUP BY estado`),
      pool.query(
        `SELECT COUNT(*) AS n
           FROM ordenes_venta ov
          WHERE ov.facturado_sunat = 1
            AND ov.tipo_comprobante = 'Factura'
            AND NOT EXISTS (
              SELECT 1 FROM facturas_venta fv
               WHERE fv.id_orden_venta = ov.id_orden_venta
                 AND (fv.codigo_tipo_sunat IS NULL OR fv.codigo_tipo_sunat = '01')
            )`),
      pool.query("SELECT sunat_estado AS estado, COUNT(*) AS n FROM facturas_venta WHERE codigo_tipo_sunat = '07' AND sunat_estado IS NOT NULL GROUP BY sunat_estado"),
      pool.query("SELECT sunat_estado AS estado, COUNT(*) AS n FROM facturas_venta WHERE codigo_tipo_sunat = '08' AND sunat_estado IS NOT NULL GROUP BY sunat_estado"),
      pool.query("SELECT sunat_estado AS estado, COUNT(*) AS n FROM guias_remision GROUP BY sunat_estado"),
      pool.query("SELECT estado, COUNT(*) AS n FROM sunat_bajas GROUP BY estado"),
      pool.query(
        `SELECT CASE codigo_tipo_sunat
                  WHEN '07' THEN 'NOTA_CREDITO'
                  WHEN '08' THEN 'NOTA_DEBITO'
                  ELSE 'FACTURA'
                END AS origen, id_factura AS id,
                CONCAT(serie,'-',numero) AS comprobante, sunat_estado AS estado,
                sunat_response_code AS codigo, sunat_response_desc AS detalle,
                UNIX_TIMESTAMP(sunat_fecha_envio) * 1000 AS fecha_ms
           FROM facturas_venta WHERE sunat_estado IN ('RECHAZADO','ERROR')
          ORDER BY sunat_fecha_envio DESC LIMIT 20`),
      pool.query(
        `SELECT 'GUIA' AS origen, id_guia AS id,
                COALESCE(CONCAT(serie_sunat,'-',numero_sunat), numero_guia) AS comprobante,
                sunat_estado AS estado, sunat_response_code AS codigo,
                sunat_response_desc AS detalle, UNIX_TIMESTAMP(sunat_fecha_envio) * 1000 AS fecha_ms
           FROM guias_remision WHERE sunat_estado IN ('RECHAZADO','ERROR')
          ORDER BY sunat_fecha_envio DESC LIMIT 20`),
      pool.query(
        `SELECT 'BAJA' AS origen, id_baja AS id, identificador AS comprobante,
                estado, response_code AS codigo, response_desc AS detalle,
                UNIX_TIMESTAMP(fecha_registro) * 1000 AS fecha_ms
           FROM sunat_bajas WHERE estado IN ('RECHAZADO','ERROR')
          ORDER BY fecha_registro DESC LIMIT 20`),
      pool.query(
        `SELECT l.origen, l.referencia_id, l.evento, l.http_status, l.detalle, l.duracion_ms,
                UNIX_TIMESTAMP(l.fecha) * 1000 AS fecha_ms
           FROM sunat_log l
          WHERE l.exito = 0 AND ${filtroLogsVigentes}
          ORDER BY l.id_log DESC LIMIT 30`),
      pool.query(
        `SELECT
           SUM(l.fecha >= NOW() - INTERVAL 24 HOUR) AS total_24h,
           SUM(l.fecha >= NOW() - INTERVAL 24 HOUR AND l.exito = 1) AS exitos_24h,
           SUM(l.fecha >= NOW() - INTERVAL 24 HOUR AND l.exito = 0) AS errores_24h,
           ROUND(AVG(CASE WHEN l.fecha >= NOW() - INTERVAL 24 HOUR THEN l.duracion_ms END)) AS latencia_24h,
           SUM(l.fecha >= NOW() - INTERVAL 7 DAY) AS total_7d,
           SUM(l.fecha >= NOW() - INTERVAL 7 DAY AND l.exito = 1) AS exitos_7d,
           SUM(l.fecha >= NOW() - INTERVAL 7 DAY AND l.exito = 0) AS errores_7d,
           ROUND(AVG(CASE WHEN l.fecha >= NOW() - INTERVAL 7 DAY THEN l.duracion_ms END)) AS latencia_7d,
           SUM(l.fecha >= NOW() - INTERVAL 30 DAY) AS total_30d,
           SUM(l.fecha >= NOW() - INTERVAL 30 DAY AND l.exito = 1) AS exitos_30d,
           SUM(l.fecha >= NOW() - INTERVAL 30 DAY AND l.exito = 0) AS errores_30d,
           ROUND(AVG(CASE WHEN l.fecha >= NOW() - INTERVAL 30 DAY THEN l.duracion_ms END)) AS latencia_30d
         FROM sunat_log l WHERE ${filtroLogsVigentes}`),
      pool.query(
        `SELECT periodo, COUNT(*) AS total,
                SUM(exito = 1) AS exitos, SUM(exito = 0) AS errores,
                ROUND(AVG(duracion_ms)) AS latencia_ms
           FROM (
             SELECT DATE_FORMAT(l.fecha, '%Y-%m-%d') AS periodo, l.exito, l.duracion_ms
               FROM sunat_log l
              WHERE l.fecha >= NOW() - INTERVAL 30 DAY AND ${filtroLogsVigentes}
           ) AS actividad_por_dia
          GROUP BY periodo ORDER BY periodo`),
      pool.query(
        `SELECT periodo_ms, COUNT(*) AS total,
                SUM(exito = 1) AS exitos, SUM(exito = 0) AS errores,
                ROUND(AVG(duracion_ms)) AS latencia_ms
           FROM (
             SELECT FLOOR(UNIX_TIMESTAMP(l.fecha) / 3600) * 3600000 AS periodo_ms,
                    l.exito, l.duracion_ms
               FROM sunat_log l
              WHERE l.fecha >= NOW() - INTERVAL 48 HOUR AND ${filtroLogsVigentes}
           ) AS actividad_por_hora
          GROUP BY periodo_ms ORDER BY periodo_ms`),
      pool.query(
        `SELECT l.origen,
                SUM(l.fecha >= NOW() - INTERVAL 24 HOUR) AS total_24h,
                SUM(l.fecha >= NOW() - INTERVAL 24 HOUR AND l.exito = 1) AS exitos_24h,
                SUM(l.fecha >= NOW() - INTERVAL 24 HOUR AND l.exito = 0) AS errores_24h,
                ROUND(AVG(CASE WHEN l.fecha >= NOW() - INTERVAL 24 HOUR THEN l.duracion_ms END)) AS latencia_24h,
                SUM(l.fecha >= NOW() - INTERVAL 7 DAY) AS total_7d,
                SUM(l.fecha >= NOW() - INTERVAL 7 DAY AND l.exito = 1) AS exitos_7d,
                SUM(l.fecha >= NOW() - INTERVAL 7 DAY AND l.exito = 0) AS errores_7d,
                ROUND(AVG(CASE WHEN l.fecha >= NOW() - INTERVAL 7 DAY THEN l.duracion_ms END)) AS latencia_7d,
                COUNT(*) AS total_30d,
                SUM(l.exito = 1) AS exitos_30d,
                SUM(l.exito = 0) AS errores_30d,
                ROUND(AVG(l.duracion_ms)) AS latencia_30d
           FROM sunat_log l
          WHERE l.fecha >= NOW() - INTERVAL 30 DAY AND ${filtroLogsVigentes}
          GROUP BY l.origen ORDER BY total_30d DESC`),
      pool.query(
        `SELECT
           (SELECT MAX(TIMESTAMPDIFF(MINUTE, sunat_fecha_envio, NOW())) FROM facturas_venta WHERE sunat_estado = 'ENVIADO' AND (codigo_tipo_sunat IS NULL OR codigo_tipo_sunat = '01')) AS facturas_min,
           (SELECT MAX(TIMESTAMPDIFF(MINUTE, sunat_fecha_envio, NOW())) FROM facturas_venta WHERE sunat_estado = 'ENVIADO' AND codigo_tipo_sunat = '07') AS notas_credito_min,
           (SELECT MAX(TIMESTAMPDIFF(MINUTE, sunat_fecha_envio, NOW())) FROM facturas_venta WHERE sunat_estado = 'ENVIADO' AND codigo_tipo_sunat = '08') AS notas_debito_min,
           (SELECT MAX(TIMESTAMPDIFF(MINUTE, sunat_fecha_envio, NOW())) FROM guias_remision WHERE sunat_estado = 'ENVIADO') AS guias_min,
           (SELECT MAX(TIMESTAMPDIFF(MINUTE, fecha_registro, NOW())) FROM sunat_bajas WHERE estado = 'ENVIADO') AS bajas_min`)
    ]);
    const ultimosRechazos = [
      ...rechazosComprobantes,
      ...rechazosGuias,
      ...rechazosBajas
    ].sort((a, b) => Number(b.fecha_ms || 0) - Number(a.fecha_ms || 0)).slice(0, 20);

    const facturas = facturasBase.map(row => ({ ...row }));
    const manualesHuerfanas = Number(manualesSinRegistro[0]?.n || 0);
    if (manualesHuerfanas > 0) {
      const aceptadas = facturas.find(row => row.estado === 'ACEPTADO');
      if (aceptadas) {
        aceptadas.n = Number(aceptadas.n || 0) + manualesHuerfanas;
        aceptadas.manuales = Number(aceptadas.manuales || 0) + manualesHuerfanas;
      } else {
        facturas.push({ estado: 'ACEPTADO', n: manualesHuerfanas, manuales: manualesHuerfanas });
      }
    }

    const abiertos = (rows) => rows.filter(r => r.estado === 'ENVIADO').reduce((s, r) => s + Number(r.n), 0);
    res.json({
      mode: sunatConfig.mode,
      comprobantes: facturas,
      facturas, notasCredito, notasDebito, guias, bajas,
      ticketsAbiertos: {
        facturas: abiertos(facturas),
        notasCredito: abiertos(notasCredito),
        notasDebito: abiertos(notasDebito),
        guias: abiertos(guias),
        bajas: abiertos(bajas)
      },
      antiguedadTickets: antiguedad[0] || {},
      analitica: {
        ventanas: ventanas[0] || {},
        actividadDiaria,
        actividadHoraria,
        porOrigen
      },
      ultimosRechazos, erroresLog
    });
  } catch (e) { next(e); }
}
