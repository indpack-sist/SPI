import { executeQuery, executeTransaction, withTransaction } from '../config/database.js';
import { obtenerCorrelativoAtomico, obtenerCorrelativo } from '../services/sunat/numeracion.service.js';
import { componerObservacion, extraerUrl, codigoBienValido, armarDireccionEmpresa, normalizarPlaca, rucValido, dniValido, placaValida } from '../services/sunat/util.service.js';
import { ingresarStockCompra } from '../services/compras/recepcion.service.js';
import { mapearTransporteDesdeOrden, nombreConductorDesdeDni } from '../services/sunat/transporte-guia.service.js';
import { upsertTransportista, historialConductor } from '../services/sunat/transportista.service.js';
import { validarRUC, validarDNI } from '../services/documento-cache.service.js';
import { armarEdicionLineasGuia } from '../services/sunat/edicion-guia.service.js';

function getFechaPeru() {
  const now = new Date();
  return new Date(now.toLocaleString('en-US', { timeZone: 'America/Lima' }));
}

const armarDireccionCompleta = armarDireccionEmpresa;

export async function getAllGuiasRemision(req, res) {
  try {
    const { estado, fecha_inicio, fecha_fin, id_orden_venta } = req.query;

    let sql = `
      SELECT 
        gr.id_guia,
        gr.numero_guia,
        gr.fecha_emision,
        gr.fecha_traslado,
        gr.estado,
        gr.punto_partida,
        gr.punto_llegada,
        gr.peso_bruto_kg,
        gr.numero_bultos,
        gr.serie_sunat,
        gr.numero_sunat,
        gr.sunat_estado,
        gr.sunat_response_code,
        gr.sunat_response_desc,
        gr.xml_url,
        gr.cdr_url,
        gr.url_pdf,
        gr.motivo_anulacion,
        gr.fecha_anulacion,
        gr.baja_sunat_confirmada,
        gr.baja_sunat_fecha,
        gr.baja_sunat_origen,
        gr.baja_sunat_evidencia_url,
        gr.id_guia_reemplazo,
        ov.numero_orden,
        ov.id_orden_venta,
        cl.razon_social AS cliente,
        cl.ruc AS ruc_cliente,
        emp_baja.nombre_completo AS baja_confirmada_por,
        (SELECT COUNT(*) FROM detalle_guia_remision WHERE id_guia = gr.id_guia) AS total_items
      FROM guias_remision gr
      LEFT JOIN ordenes_venta ov ON gr.id_orden_venta = ov.id_orden_venta
      LEFT JOIN clientes cl ON gr.id_cliente = cl.id_cliente
      LEFT JOIN empleados emp_baja ON gr.anulado_por = emp_baja.id_empleado
      WHERE 1=1
    `;
    
    const params = [];
    
    if (estado) {
      sql += ` AND gr.estado = ?`;
      params.push(estado);
    }

    if (id_orden_venta) {
      sql += ` AND gr.id_orden_venta = ?`;
      params.push(id_orden_venta);
    }

    if (fecha_inicio) {
      sql += ` AND DATE(gr.fecha_emision) >= ?`;
      params.push(fecha_inicio);
    }
    
    if (fecha_fin) {
      sql += ` AND DATE(gr.fecha_emision) <= ?`;
      params.push(fecha_fin);
    }
    
    sql += ` ORDER BY gr.fecha_emision DESC, gr.id_guia DESC`;
    
    const result = await executeQuery(sql, params);
    
    if (!result.success) {
      return res.status(500).json({ 
        success: false,
        error: result.error 
      });
    }
    
    res.json({
      success: true,
      data: result.data.map((g) => ({
        ...g,
        xml_url: extraerUrl(g.xml_url),
        cdr_url: extraerUrl(g.cdr_url),
        url_pdf: extraerUrl(g.url_pdf)
      }))
    });
    
  } catch (error) {
    console.error('Error al obtener guías de remisión:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
}

export async function getGuiaRemisionById(req, res) {
  try {
    const { id } = req.params;
    
    const guiaResult = await executeQuery(`
      SELECT
        gr.*,
        ov.numero_orden,
        ov.id_orden_venta,
        ov.estado AS estado_orden,
        ov.orden_compra_cliente,
        ov.tipo_entrega AS ov_tipo_entrega,
        ov.transporte_nombre AS ov_transporte_nombre,
        ov.transporte_ruc AS ov_transporte_ruc,
        ov.transporte_mtc AS ov_transporte_mtc,
        ov.transporte_placa AS ov_transporte_placa,
        ov.transporte_conductor AS ov_transporte_conductor,
        ov.transporte_dni AS ov_transporte_dni,
        ov.transporte_licencia AS ov_transporte_licencia,
        ov.transporte_tuc AS ov_transporte_tuc,
        ov.transporte_autorizacion AS ov_transporte_autorizacion,
        ov.transporte_placa2 AS ov_transporte_placa2,
        ov.transporte_tuc2 AS ov_transporte_tuc2,
        ov.transporte_autorizacion2 AS ov_transporte_autorizacion2,
        ov.transporte_dni2 AS ov_transporte_dni2,
        ov.transporte_conductor2 AS ov_transporte_conductor2,
        ov.transporte_licencia2 AS ov_transporte_licencia2,
        ov.transporte_registrar AS ov_transporte_registrar,
        ov.transporte_ind_transbordo AS ov_ind_transbordo,
        ov.transporte_ind_m1l AS ov_ind_m1l,
        ov.transporte_ind_retorno_vacio AS ov_ind_retorno_vacio,
        DATE_FORMAT(ov.transporte_fecha_entrega, '%Y-%m-%d') AS ov_transporte_fecha_entrega,
        cl.razon_social AS cliente,
        cl.ruc AS ruc_cliente,
        cl.direccion_despacho AS direccion_cliente,
        emp.nombre_completo AS conductor_flota_nombre,
        emp.dni AS conductor_flota_dni,
        emp.licencia_conducir AS conductor_flota_licencia,
        fl.placa AS vehiculo_flota_placa,
        fl.marca_modelo AS vehiculo_flota_marca,
        tr.razon_social AS transportista_razon,
        tr.ruc AS transportista_ruc,
        tr.numero_mtc AS transportista_mtc,
        pr.razon_social AS proveedor,
        pr.ruc AS ruc_proveedor,
        oc.numero_orden AS numero_orden_compra,
        oc.serie_documento AS oc_serie_documento,
        oc.numero_documento AS oc_numero_documento,
        oc.fecha_emision_documento AS oc_fecha_documento
      FROM guias_remision gr
      LEFT JOIN ordenes_venta ov ON gr.id_orden_venta = ov.id_orden_venta
      LEFT JOIN clientes cl ON gr.id_cliente = cl.id_cliente
      LEFT JOIN empleados emp ON gr.id_conductor = emp.id_empleado
      LEFT JOIN flota fl ON gr.id_vehiculo = fl.id_vehiculo
      LEFT JOIN transportistas tr ON gr.id_transportista = tr.id_transportista
      LEFT JOIN proveedores pr ON gr.id_proveedor = pr.id_proveedor
      LEFT JOIN ordenes_compra oc ON gr.id_orden_compra = oc.id_orden_compra
      WHERE gr.id_guia = ?
    `, [id]);
    
    if (!guiaResult.success) {
      return res.status(500).json({ 
        success: false,
        error: guiaResult.error 
      });
    }
    
    if (guiaResult.data.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Guía de remisión no encontrada'
      });
    }
    
    const guia = guiaResult.data[0];
    guia.xml_url = extraerUrl(guia.xml_url);
    guia.cdr_url = extraerUrl(guia.cdr_url);
    guia.url_pdf = extraerUrl(guia.url_pdf);
    guia.observacion_sugerida = componerObservacion(guia.observaciones, guia.orden_compra_cliente);

    const detalleResult = await executeQuery(`
      SELECT
        dgr.*,
        p.codigo AS codigo_producto,
        COALESCE(NULLIF(dgr.descripcion, ''), NULLIF(dov.descripcion, ''), p.nombre) AS producto,
        COALESCE(p.unidad_medida, dgr.unidad_medida) AS unidad_medida_producto,
        p.stock_actual,
        p.id_tipo_inventario,
        ti.nombre AS tipo_inventario
      FROM detalle_guia_remision dgr
      LEFT JOIN productos p ON dgr.id_producto = p.id_producto
      LEFT JOIN detalle_orden_venta dov ON dgr.id_detalle_orden = dov.id_detalle
      LEFT JOIN tipos_inventario ti ON p.id_tipo_inventario = ti.id_tipo_inventario
      WHERE dgr.id_guia = ?
      ORDER BY dgr.id_detalle
    `, [id]);
    
    if (!detalleResult.success) {
      return res.status(500).json({ 
        success: false,
        error: detalleResult.error 
      });
    }
    
    guia.detalle = detalleResult.data;
    if (guia.tipo_origen === 'Compra') {
      guia.detalle = guia.detalle.map((item) => ({
        ...item,
        codigo_producto_interno: item.codigo_producto,
        producto_interno: item.producto,
        codigo_producto: item.codigo_documento || item.codigo_producto,
        producto: item.descripcion || item.producto,
      }));
    }

    try {
      const emisionesResult = await executeQuery(
        `SELECT id_emision, serie_sunat, numero_sunat, sunat_estado, sunat_response_code,
                sunat_response_desc, sunat_ticket, xml_url, cdr_url,
                (snapshot_json IS NOT NULL) AS tiene_snapshot,
                UNIX_TIMESTAMP(created_at) * 1000 AS created_ms
           FROM guias_remision_emisiones WHERE id_guia = ? ORDER BY id_emision`,
        [id]);
      guia.emisiones = (emisionesResult.success ? emisionesResult.data : []).map((e) => ({
        ...e,
        xml_url: extraerUrl(e.xml_url),
        cdr_url: extraerUrl(e.cdr_url),
      }));
    } catch { guia.emisiones = []; }

    if (Number(guia.es_comercio_exterior) === 1) {
      const docsRelResult = await executeQuery(
        `SELECT tipo_cod, tipo_desc, serie, numero
         FROM guias_remision_doc_relacionado WHERE id_guia = ?`, [id]);
      const contenedoresResult = await executeQuery(
        `SELECT numero_contenedor, numero_precinto
         FROM guias_remision_contenedor WHERE id_guia = ?`, [id]);
      guia.docs_relacionados = docsRelResult.success ? docsRelResult.data : [];
      guia.contenedores = contenedoresResult.success ? contenedoresResult.data : [];
    } else {
      guia.docs_relacionados = [];
      guia.contenedores = [];
    }

    if (guia.tipo_origen !== 'Compra' && Number(guia.es_comercio_exterior) !== 1) {
      const relacionadasResult = await executeQuery(
        `SELECT tipo_cod, tipo_desc, serie, numero, id_factura
           FROM guias_remision_factura_referencia WHERE id_guia = ? ORDER BY id`, [id]);
      guia.facturas_relacionadas = relacionadasResult.success ? relacionadasResult.data : [];
      let sugeridas = [];
      if (guia.id_orden_venta) {
        const sugeridasResult = await executeQuery(
          `SELECT id_factura, numero_factura, serie, numero
             FROM facturas_venta
            WHERE id_orden_venta = ? AND codigo_tipo_sunat = '01'
              AND estado <> 'Anulada' AND sunat_estado = 'ACEPTADO'
            ORDER BY id_factura`, [guia.id_orden_venta]);
        sugeridas = sugeridasResult.success ? sugeridasResult.data : [];
      }
      guia.facturas_sugeridas = sugeridas;
    } else {
      guia.facturas_relacionadas = [];
      guia.facturas_sugeridas = [];
    }

    const guiaTransportistaResult = await executeQuery(`
      SELECT 
        id_guia_transportista,
        numero_guia,
        razon_social_transportista,
        ruc_transportista,
        nombre_conductor,
        licencia_conducir,
        placa_vehiculo,
        marca_vehiculo
      FROM guias_transportista
      WHERE id_guia = ?
    `, [id]);
    
    if (guiaTransportistaResult.success && guiaTransportistaResult.data.length > 0) {
      guia.guia_transportista = guiaTransportistaResult.data[0];
    }
    
    res.json({
      success: true,
      data: guia
    });
    
  } catch (error) {
    console.error('Error al obtener guía de remisión:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
}

export async function createGuiaRemision(req, res) {
  try {
    const {
      id_orden_venta,
      fecha_emision,
      fecha_traslado,
      tipo_traslado,
      motivo_traslado,
      modalidad_transporte,
      direccion_llegada,
      ubigeo_llegada,
      ciudad_llegada,
      peso_bruto_kg,
      numero_bultos,
      observaciones,
      id_conductor,
      id_vehiculo,
      id_transportista,
      motivo_traslado_cod,
      motivo_descripcion,
      detalle,
      destinatario_ruc,
      destinatario_razon,
      puerto_codigo,
      traslado_total_dam,
      docs_relacionados,
      contenedores
    } = req.body;

    const MOTIVO_TRASLADO_COD = {
      'Venta': '01',
      'Traslado entre Almacenes': '04',
      'Devolución': '13',
      'Otros': '13',
      'Exportación': '09',
      'Importación': '08'
    };
    let motivoCod = motivo_traslado_cod || MOTIVO_TRASLADO_COD[motivo_traslado] || '01';
    const motivoDescripcion = motivoCod === '13' ? (String(motivo_descripcion || '').trim() || null) : null;
    
    if (!id_orden_venta) {
      return res.status(400).json({
        success: false,
        error: 'La orden de venta es obligatoria'
      });
    }
    
    if (!detalle || detalle.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Debe incluir al menos un producto'
      });
    }
    
    if (!direccion_llegada || direccion_llegada.trim() === '') {
      return res.status(400).json({
        success: false,
        error: 'La dirección de llegada es obligatoria'
      });
    }

    const ordenResult = await executeQuery(`
      SELECT
        ov.id_cliente,
        ov.estado,
        ov.direccion_entrega,
        (SELECT cd.ubigeo
           FROM clientes_direcciones cd
          WHERE cd.id_cliente = ov.id_cliente
            AND cd.estado = 'Activo'
            AND TRIM(cd.direccion) = TRIM(ov.direccion_entrega)
          ORDER BY cd.es_principal DESC, cd.id_direccion DESC
          LIMIT 1) AS ubigeo_cliente,
        ov.es_exportacion,
        ov.id_conductor,
        ov.id_vehiculo,
        ov.tipo_entrega,
        ov.transporte_nombre,
        ov.transporte_ruc,
        ov.transporte_mtc,
        ov.transporte_registrar,
        ov.transporte_placa,
        ov.transporte_conductor,
        ov.transporte_dni,
        ov.transporte_licencia,
        ov.transporte_tuc,
        ov.transporte_autorizacion,
        ov.transporte_placa2,
        ov.transporte_tuc2,
        ov.transporte_autorizacion2,
        ov.transporte_dni2,
        ov.transporte_conductor2,
        ov.transporte_licencia2,
        ov.transporte_ind_transbordo,
        ov.transporte_ind_m1l,
        ov.transporte_ind_retorno_vacio,
        DATE_FORMAT(ov.transporte_fecha_entrega, '%Y-%m-%d') AS transporte_fecha_entrega
      FROM ordenes_venta ov
      WHERE ov.id_orden_venta = ?
    `, [id_orden_venta]);

    if (!ordenResult.success || ordenResult.data.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Orden de venta no encontrada'
      });
    }

    const orden = ordenResult.data[0];
    const ubigeoLlegadaFinal = String(ubigeo_llegada || orden.ubigeo_cliente || '').trim();
    if (!/^\d{6}$/.test(ubigeoLlegadaFinal)) {
      return res.status(400).json({
        success: false,
        error: 'El domicilio de llegada no tiene un ubigeo válido. Regístrelo en la ficha del cliente.'
      });
    }

    const esComex = Number(orden.es_exportacion) === 1;
    let motivoTexto = motivo_traslado || 'Venta';
    if (esComex) {
      motivoTexto = 'Exportación';
      motivoCod = '09';
    }

    if (orden.estado === 'Cancelada' || orden.estado === 'Entregada') {
      return res.status(400).json({
        success: false,
        error: `No se pueden crear guías para órdenes en estado "${orden.estado}".`
      });
    }

    const enGuiasResult = await executeQuery(
      `SELECT dgr.id_detalle_orden AS id_detalle, COALESCE(SUM(dgr.cantidad), 0) AS en_guias
         FROM detalle_guia_remision dgr
         JOIN guias_remision gr ON gr.id_guia = dgr.id_guia
        WHERE gr.id_orden_venta = ? AND gr.estado <> 'Anulada'
        GROUP BY dgr.id_detalle_orden`,
      [id_orden_venta]
    );
    const mapaEnGuias = new Map(
      (enGuiasResult.success ? enGuiasResult.data : []).map((r) => [Number(r.id_detalle), parseFloat(r.en_guias) || 0])
    );
    const EPS_GUIA = 0.0001;

    let idTransportistaFinal = id_transportista || null;
    if (!idTransportistaFinal && orden.tipo_entrega === 'Transporte Privado' && orden.transporte_ruc) {
      idTransportistaFinal = await upsertTransportista(
        orden.transporte_ruc, orden.transporte_nombre, orden.transporte_mtc
      );
    }
    if (orden.tipo_entrega === 'Transporte Privado' && !idTransportistaFinal && !orden.transporte_ruc) {
      return res.status(400).json({
        success: false,
        error: 'La orden se entrega por transporte de tercero, pero falta el RUC del transportista. Complétalo en "Transporte y Logística" de la orden antes de crear la guía.'
      });
    }

    const esPublico = !!idTransportistaFinal;
    const esParticular = orden.tipo_entrega === 'Vehiculo Particular';
    const idConductorFinal = (esPublico || esParticular) ? null : (id_conductor || orden.id_conductor || null);
    const idVehiculoFinal = (esPublico || esParticular) ? null : (id_vehiculo || orden.id_vehiculo || null);
    const modoGuia = esPublico ? 'tercero' : (esParticular ? 'particular' : 'flota');
    const guiaTransportePlaca = esParticular ? (orden.transporte_placa || null) : null;
    const guiaTransporteConductor = esParticular ? (orden.transporte_conductor || null) : null;
    const guiaTransporteDni = esParticular ? (orden.transporte_dni || null) : null;
    const guiaTransporteLicencia = esParticular ? (orden.transporte_licencia || null) : null;

    const empresaResult = await executeQuery('SELECT direccion, ubigeo, urbanizacion, departamento, provincia, distrito FROM empresa_config WHERE id = 1');
    const empresaCfg = (empresaResult.success && empresaResult.data[0]) || {};
    const direccionPartidaFinal = armarDireccionCompleta(empresaCfg) || String(empresaCfg.direccion || '').trim();
    const ubigeoPartidaFinal = String(empresaCfg.ubigeo || '').trim();
    if (!direccionPartidaFinal) {
      return res.status(400).json({
        success: false,
        error: 'Falta la dirección fiscal en la configuración de la empresa'
      });
    }
    if (!/^\d{6}$/.test(ubigeoPartidaFinal)) {
      return res.status(400).json({
        success: false,
        error: 'Falta un ubigeo fiscal válido (6 dígitos) en la configuración de la empresa'
      });
    }
    
          const mapaDescripcionOrden = new Map();

    for (const item of detalle) {
      const detalleOrdenResult = await executeQuery(`
        SELECT
          dov.cantidad,
          dov.cantidad_despachada,
          dov.es_producto_libre,
          dov.descripcion,
          dov.descripcion_libre,
          dov.id_producto,
          p.codigo,
          p.nombre,
          p.stock_actual,
          p.id_tipo_inventario
        FROM detalle_orden_venta dov
        LEFT JOIN productos p ON dov.id_producto = p.id_producto
        WHERE dov.id_detalle = ?
      `, [item.id_detalle_orden]);

      if (!detalleOrdenResult.success || detalleOrdenResult.data.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'Detalle de orden inválido'
        });
      }

      const detalleOrden = detalleOrdenResult.data[0];
      const esLibre = Number(detalleOrden.es_producto_libre) === 1;
      const nombreItem = (detalleOrden.descripcion && detalleOrden.descripcion.trim() !== '')
        ? detalleOrden.descripcion.trim()
        : (detalleOrden.nombre || detalleOrden.descripcion_libre || 'Ítem');
      mapaDescripcionOrden.set(Number(item.id_detalle_orden), nombreItem);

  


      const codigoItem = detalleOrden.codigo || 'libre';
      const cantidadOrden = parseFloat(detalleOrden.cantidad);
      const yaEnGuias = mapaEnGuias.get(Number(item.id_detalle_orden)) || 0;
      const cantidadDisponibleOrden = cantidadOrden - yaEnGuias;
      const cantidadSolicitada = parseFloat(item.cantidad);

      if (cantidadSolicitada > cantidadDisponibleOrden + EPS_GUIA) {
        return res.status(400).json({
          success: false,
          error: `${nombreItem} (${codigoItem}): Cantidad a despachar (${cantidadSolicitada}) excede lo pendiente en la orden (${Math.max(0, cantidadDisponibleOrden).toFixed(4)})`
        });
      }
      mapaEnGuias.set(Number(item.id_detalle_orden), yaEnGuias + cantidadSolicitada);

      if (!esLibre) {
        const stockActual = parseFloat(detalleOrden.stock_actual);
        if (cantidadSolicitada > stockActual) {
          return res.status(400).json({
            success: false,
            error: `${nombreItem} (${codigoItem}): Stock insuficiente. Disponible: ${stockActual.toFixed(4)}, Requerido: ${cantidadSolicitada.toFixed(4)}`
          });
        }
        if (item.id_producto !== detalleOrden.id_producto) {
          return res.status(400).json({
            success: false,
            error: `El producto del detalle no coincide con el de la orden`
          });
        }
      }

      if (item.codigo_bien && !codigoBienValido(item.codigo_bien)) {
        return res.status(400).json({
          success: false,
          error: `${nombreItem} (${codigoItem}): Código de bien inválido (debe tener 13 dígitos)`
        });
      }
    }
    
    
    const numeroSecuencia = await obtenerCorrelativoAtomico('GR', 'T001');
    const numeroGuia = `T001-${String(numeroSecuencia).padStart(8, '0')}`;
    
    const result = await executeQuery(`
      INSERT INTO guias_remision (
        numero_guia,
        id_orden_venta,
        id_cliente,
        fecha_emision,
        fecha_traslado,
        punto_partida,
        punto_llegada,
        tipo_traslado,
        motivo_traslado,
        modalidad_transporte,
        direccion_partida,
        ubigeo_partida,
        direccion_llegada,
        ubigeo_llegada,
        ciudad_llegada,
        peso_bruto_kg,
        numero_bultos,
        observaciones,
        id_conductor,
        id_vehiculo,
        id_transportista,
        motivo_traslado_cod,
        motivo_descripcion,
        transporte_modo,
        transporte_placa,
        transporte_conductor,
        transporte_dni,
        transporte_licencia,
        es_comercio_exterior,
        destinatario_ruc,
        destinatario_razon,
        traslado_total_dam,
        puerto_codigo,
        estado
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Emitida')
    `, [
      numeroGuia,
      id_orden_venta,
      orden.id_cliente,
      fecha_emision || new Date().toISOString().split('T')[0],
      fecha_traslado || new Date().toISOString().split('T')[0],
      direccionPartidaFinal,
      direccion_llegada,
      tipo_traslado || 'Privado',
      motivoTexto,
      modalidad_transporte || 'Transporte Privado',
      direccionPartidaFinal,
      ubigeoPartidaFinal,
      direccion_llegada,
      ubigeoLlegadaFinal,
      ciudad_llegada,
      parseFloat(peso_bruto_kg) || 0,
      parseInt(numero_bultos) || 0,
      observaciones,
      idConductorFinal,
      idVehiculoFinal,
      idTransportistaFinal,
      motivoCod,
      motivoDescripcion,
      modoGuia,
      guiaTransportePlaca,
      guiaTransporteConductor,
      guiaTransporteDni,
      guiaTransporteLicencia,
      esComex ? 1 : 0,
      esComex ? (destinatario_ruc || null) : null,
      esComex ? (destinatario_razon || null) : null,
      esComex ? (Number(traslado_total_dam) === 0 ? 0 : 1) : 1,
      esComex ? (puerto_codigo || null) : null
    ]);
    
    if (!result.success) {
      return res.status(500).json({ 
        success: false,
        error: result.error 
      });
    }
    
    const idGuia = result.data.insertId;

    if (idTransportistaFinal) {
      const snap = mapearTransporteDesdeOrden(orden);
      await executeQuery(
        `UPDATE guias_remision SET
           transporte_registrar = ?, transporte_dni = ?, transporte_conductor = ?, transporte_licencia = ?,
           transporte_dni2 = ?, transporte_conductor2 = ?, transporte_licencia2 = ?,
           transporte_placa = ?, transporte_tuc = ?, transporte_autorizacion = ?,
           transporte_placa2 = ?, transporte_tuc2 = ?, transporte_autorizacion2 = ?,
           transporte_ind_transbordo = ?, transporte_ind_m1l = ?, transporte_ind_retorno_vacio = ?,
           transporte_fecha_entrega = ?
         WHERE id_guia = ?`,
        [
          snap.transporte_registrar, snap.transporte_dni, snap.transporte_conductor, snap.transporte_licencia,
          snap.transporte_dni2, snap.transporte_conductor2, snap.transporte_licencia2,
          snap.transporte_placa, snap.transporte_tuc, snap.transporte_autorizacion,
          snap.transporte_placa2, snap.transporte_tuc2, snap.transporte_autorizacion2,
          snap.transporte_ind_transbordo, snap.transporte_ind_m1l, snap.transporte_ind_retorno_vacio,
          snap.transporte_fecha_entrega, idGuia,
        ]
      );
    }

    for (const item of detalle) {
      const pesoTotal = parseFloat(item.cantidad) * parseFloat(item.peso_unitario_kg || 0);
      
            await executeQuery(`
        INSERT INTO detalle_guia_remision (
          id_guia,
          id_detalle_orden,
          id_producto,
          cantidad,
          unidad_medida,
          descripcion,
          peso_unitario_kg,
          peso_total_kg,
          subpartida_nacional,
          dam_serie,
          codigo_bien
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        idGuia,
        item.id_detalle_orden,
        item.id_producto || null,
        parseFloat(item.cantidad),
         item.unidad_medida || 'NIU',
        (item.descripcion && item.descripcion.trim() !== '')
          ? item.descripcion.trim()
          : (mapaDescripcionOrden.get(Number(item.id_detalle_orden)) || item.producto || ''),
        parseFloat(item.peso_unitario_kg) || 0,


        pesoTotal,
        esComex ? (item.subpartida_nacional || null) : null,
        esComex ? (item.dam_serie || null) : null,
        item.codigo_bien ? String(item.codigo_bien).trim() : null
      ]);
    }

    if (esComex) {
      for (const doc of (Array.isArray(docs_relacionados) ? docs_relacionados : [])) {
        if (!doc?.tipo_cod || !doc?.numero) continue;
        await executeQuery(
          `INSERT INTO guias_remision_doc_relacionado (id_guia, tipo_cod, tipo_desc, serie, numero)
           VALUES (?, ?, ?, ?, ?)`,
          [idGuia, String(doc.tipo_cod), doc.tipo_desc || '', doc.serie || null, String(doc.numero)]);
      }
      for (const c of (Array.isArray(contenedores) ? contenedores : [])) {
        if (!c?.numero_contenedor) continue;
        await executeQuery(
          `INSERT INTO guias_remision_contenedor (id_guia, numero_contenedor, numero_precinto)
           VALUES (?, ?, ?)`,
          [idGuia, String(c.numero_contenedor), c.numero_precinto || null]);
      }
    }

    res.status(201).json({
      success: true,
      data: {
        id_guia: idGuia,
        numero_guia: numeroGuia
      },
      message: 'Guía de remisión creada exitosamente'
    });
    
  } catch (error) {
    console.error('Error al crear guía de remisión:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
}

export async function updateGuiaRemision(req, res) {
  try {
    const { id } = req.params;
    const gRes = await executeQuery('SELECT * FROM guias_remision WHERE id_guia = ?', [id]);
    if (!gRes.success) return res.status(500).json({ success: false, error: gRes.error });
    const g = gRes.data[0];
    if (!g) return res.status(404).json({ success: false, error: 'Guía de remisión no encontrada' });

    if (g.sunat_estado === 'ACEPTADO') {
      return res.status(409).json({ success: false, error: 'La guía ya fue aceptada por SUNAT; no se puede editar.' });
    }
    if (g.sunat_estado === 'ENVIADO') {
      return res.status(409).json({ success: false, error: 'La guía tiene un envío en curso; espera el resultado antes de editar.' });
    }
    if (g.estado === 'Entregada') {
      return res.status(409).json({ success: false, error: 'La guía ya fue entregada; no se puede editar.' });
    }
    const enTransito = g.estado === 'En Tránsito';
    if (g.estado === 'Anulada') {
      return res.status(409).json({ success: false, error: 'La guía está anulada; no se puede editar.' });
    }
    if (g.tipo_origen === 'Compra') {
      return res.status(409).json({ success: false, error: 'Las guías de compra no se editan desde aquí.' });
    }

    const fRes = await executeQuery(
      "SELECT DATE_FORMAT(fecha_traslado, '%Y-%m-%d') AS ft, DATE_FORMAT(transporte_fecha_entrega, '%Y-%m-%d') AS fe FROM guias_remision WHERE id_guia = ?",
      [id]);
    const fechasActuales = fRes.success ? (fRes.data[0] || {}) : {};

    const b = req.body || {};
    const pick = (v, cur) => (v === undefined ? cur : v);
    const modo = b.modo || g.transporte_modo || (g.id_transportista ? 'tercero' : (g.transporte_placa ? 'particular' : 'flota'));
    if (!['tercero', 'particular', 'flota'].includes(modo)) {
      return res.status(422).json({ success: false, error: 'Modalidad de transporte inválida' });
    }

    const esComex = Number(g.es_comercio_exterior) === 1;
    const peso = pick(b.peso_bruto_kg, g.peso_bruto_kg);
    const bultos = pick(b.numero_bultos, g.numero_bultos);
    const ubigeoLlegada = String(pick(b.ubigeo_llegada, g.ubigeo_llegada) || '').trim();
    const direccionLlegada = pick(b.direccion_llegada, g.direccion_llegada);
    const ciudadLlegada = pick(b.ciudad_llegada, g.ciudad_llegada);
    const observaciones = pick(b.observaciones, g.observaciones);
    const fechaTraslado = pick(b.fecha_traslado, fechasActuales.ft);
    const motivoCod = pick(b.motivo_traslado_cod, g.motivo_traslado_cod);
    const motivoDesc = motivoCod === '13' ? (String(pick(b.motivo_descripcion, g.motivo_descripcion) || '').trim() || null) : null;

    if (ubigeoLlegada && !/^\d{6}$/.test(ubigeoLlegada)) {
      return res.status(422).json({ success: false, error: 'Ubigeo de llegada inválido (6 dígitos)' });
    }
    if (!direccionLlegada || String(direccionLlegada).trim() === '') {
      return res.status(422).json({ success: false, error: 'La dirección de llegada es obligatoria' });
    }

    let planLineas = null;
    if (enTransito && Array.isArray(b.detalle) && b.detalle.length > 0) {
      return res.status(409).json({ success: false, error: 'La guía ya está en tránsito: no se pueden modificar los productos, solo los datos de traslado.' });
    }
    if (Array.isArray(b.detalle) && b.detalle.length > 0 && !esComex && g.tipo_origen !== 'Compra') {
      const lineasRes = await executeQuery(
        `SELECT dgr.id_detalle, dgr.id_detalle_orden, dgr.id_producto, dgr.descripcion,
                dov.cantidad AS pedido, dov.es_producto_libre AS es_libre,
                p.codigo, COALESCE(p.nombre, dgr.descripcion) AS nombre, p.stock_actual
           FROM detalle_guia_remision dgr
           LEFT JOIN detalle_orden_venta dov ON dgr.id_detalle_orden = dov.id_detalle
           LEFT JOIN productos p ON dgr.id_producto = p.id_producto
          WHERE dgr.id_guia = ?`,
        [id]);
      if (!lineasRes.success) return res.status(500).json({ success: false, error: lineasRes.error });

      const otrasRes = await executeQuery(
        `SELECT dgr.id_detalle_orden, COALESCE(SUM(dgr.cantidad), 0) AS en_otras
           FROM detalle_guia_remision dgr
           JOIN guias_remision gr ON gr.id_guia = dgr.id_guia
          WHERE gr.id_orden_venta = ? AND gr.estado <> 'Anulada' AND gr.id_guia <> ?
          GROUP BY dgr.id_detalle_orden`,
        [g.id_orden_venta, id]);
      const mapaOtras = new Map(
        (otrasRes.success ? otrasRes.data : []).map((r) => [Number(r.id_detalle_orden), parseFloat(r.en_otras) || 0]));

      const lineasActuales = lineasRes.data.map((l) => ({
        id_detalle: Number(l.id_detalle),
        id_detalle_orden: Number(l.id_detalle_orden),
        id_producto: l.id_producto,
        es_libre: Number(l.es_libre) === 1 || l.id_producto == null,
        codigo: l.codigo,
        nombre: l.nombre,
        stock_actual: l.stock_actual,
        pedido: parseFloat(l.pedido) || 0,
        en_otras: mapaOtras.get(Number(l.id_detalle_orden)) || 0,
      }));

      try {
        planLineas = armarEdicionLineasGuia(lineasActuales, b.detalle);
      } catch (e) {
        return res.status(e.status || 422).json({ success: false, error: e.message });
      }
    }

    const pesoManual = b.peso_bruto_kg !== undefined ? (parseFloat(b.peso_bruto_kg) || 0) : 0;
    const pesoFinal = planLineas
      ? (pesoManual > 0 ? pesoManual : planLineas.pesoBruto)
      : (parseFloat(peso) || 0);
    if (!(Number(pesoFinal) > 0)) {
      return res.status(422).json({ success: false, error: 'El peso bruto debe ser mayor a 0' });
    }

    let destRuc = g.destinatario_ruc, destRazon = g.destinatario_razon;
    if (esComex) {
      destRuc = pick(b.destinatario_ruc, g.destinatario_ruc);
      destRazon = pick(b.destinatario_razon, g.destinatario_razon);
      if (!destRuc || !rucValido(destRuc)) {
        return res.status(422).json({ success: false, error: 'RUC del destinatario de comercio exterior inválido (11 dígitos)' });
      }
    }

    let idTransportista = null, idConductor = null, idVehiculo = null, idConductor2 = null, idVehiculo2 = null;
    let tReg = null, tDni = null, tCond = null, tLic = null, tDni2 = null, tCond2 = null, tLic2 = null;
    let tPlaca = null, tTuc = null, tAut = null, tPlaca2 = null, tTuc2 = null, tAut2 = null;
    let indT = 0, indM = 0, indR = 0, fEntrega = null;

    if (modo === 'tercero') {
      let idT = b.transportista?.id_transportista || null;
      if (!idT && b.transportista?.ruc) {
        idT = await upsertTransportista(b.transportista.ruc, b.transportista.razon_social, b.transportista.numero_mtc);
      }
      if (!idT) idT = g.id_transportista;
      if (!idT) return res.status(422).json({ success: false, error: 'Falta el transportista (RUC y razón social)' });
      const tRes = await executeQuery('SELECT ruc FROM transportistas WHERE id_transportista = ?', [idT]);
      const tRuc = tRes.success ? tRes.data[0]?.ruc : null;
      if (!rucValido(tRuc)) return res.status(422).json({ success: false, error: 'El RUC del transportista no es válido (11 dígitos)' });
      idTransportista = idT;

      tReg = (pick(b.transporte_registrar, g.transporte_registrar) === 0) ? 0 : 1;
      indT = pick(b.transporte_ind_transbordo, g.transporte_ind_transbordo) ? 1 : 0;
      indM = pick(b.transporte_ind_m1l, g.transporte_ind_m1l) ? 1 : 0;
      indR = pick(b.transporte_ind_retorno_vacio, g.transporte_ind_retorno_vacio) ? 1 : 0;
      fEntrega = pick(b.transporte_fecha_entrega, fechasActuales.fe) || null;
      if (fEntrega && !/^\d{4}-\d{2}-\d{2}$/.test(String(fEntrega))) {
        return res.status(422).json({ success: false, error: 'Fecha de entrega al transportista inválida' });
      }

      if (tReg === 1) {
        tDni = pick(b.transporte_dni, g.transporte_dni) || null;
        tCond = pick(b.transporte_conductor, g.transporte_conductor) || null;
        tLic = pick(b.transporte_licencia, g.transporte_licencia) || null;
        tDni2 = pick(b.transporte_dni2, g.transporte_dni2) || null;
        tCond2 = pick(b.transporte_conductor2, g.transporte_conductor2) || null;
        tLic2 = pick(b.transporte_licencia2, g.transporte_licencia2) || null;
        tPlaca = normalizarPlaca(pick(b.transporte_placa, g.transporte_placa));
        tTuc = pick(b.transporte_tuc, g.transporte_tuc) || null;
        tAut = pick(b.transporte_autorizacion, g.transporte_autorizacion) || null;
        tPlaca2 = normalizarPlaca(pick(b.transporte_placa2, g.transporte_placa2));
        tTuc2 = pick(b.transporte_tuc2, g.transporte_tuc2) || null;
        tAut2 = pick(b.transporte_autorizacion2, g.transporte_autorizacion2) || null;
        if (!tDni || !tCond || !tLic) return res.status(422).json({ success: false, error: 'Faltan datos del conductor (DNI, nombre y licencia)' });
        if (!dniValido(tDni)) return res.status(422).json({ success: false, error: `DNI del conductor inválido: "${tDni}" (8 dígitos)` });
        if (!placaValida(tPlaca)) return res.status(422).json({ success: false, error: `Placa inválida: "${tPlaca || ''}" (6 a 8 caracteres)` });
        if (tDni2 && !dniValido(tDni2)) return res.status(422).json({ success: false, error: `DNI del segundo conductor inválido: "${tDni2}" (8 dígitos)` });
        if (tPlaca2 && !placaValida(tPlaca2)) return res.status(422).json({ success: false, error: `Placa del segundo vehículo inválida: "${tPlaca2}"` });
      }
    } else if (modo === 'particular') {
      tPlaca = normalizarPlaca(pick(b.transporte_placa, g.transporte_placa));
      tCond = pick(b.transporte_conductor, g.transporte_conductor) || null;
      tDni = pick(b.transporte_dni, g.transporte_dni) || null;
      tLic = pick(b.transporte_licencia, g.transporte_licencia) || null;
      if (!tDni || !tCond || !tLic) return res.status(422).json({ success: false, error: 'Faltan datos del conductor (DNI, nombre y licencia)' });
      if (!dniValido(tDni)) return res.status(422).json({ success: false, error: `DNI del conductor inválido: "${tDni}" (8 dígitos)` });
      if (!placaValida(tPlaca)) return res.status(422).json({ success: false, error: `Placa inválida: "${tPlaca || ''}" (6 a 8 caracteres)` });
    } else {
      idConductor = pick(b.id_conductor, g.id_conductor) || null;
      idVehiculo = pick(b.id_vehiculo, g.id_vehiculo) || null;
      idConductor2 = pick(b.id_conductor2, g.id_conductor2) || null;
      idVehiculo2 = pick(b.id_vehiculo2, g.id_vehiculo2) || null;
      if (!idConductor || !idVehiculo) return res.status(422).json({ success: false, error: 'Selecciona conductor y vehículo de la flota' });
    }

    try {
      await withTransaction(async (conn) => {
        await conn.query(
          `UPDATE guias_remision SET
             transporte_modo = ?, id_transportista = ?, id_conductor = ?, id_vehiculo = ?, id_conductor2 = ?, id_vehiculo2 = ?,
             transporte_registrar = ?, transporte_dni = ?, transporte_conductor = ?, transporte_licencia = ?,
             transporte_dni2 = ?, transporte_conductor2 = ?, transporte_licencia2 = ?,
             transporte_placa = ?, transporte_tuc = ?, transporte_autorizacion = ?,
             transporte_placa2 = ?, transporte_tuc2 = ?, transporte_autorizacion2 = ?,
             transporte_ind_transbordo = ?, transporte_ind_m1l = ?, transporte_ind_retorno_vacio = ?, transporte_fecha_entrega = ?,
             peso_bruto_kg = ?, numero_bultos = ?, ubigeo_llegada = ?, direccion_llegada = ?, punto_llegada = ?, ciudad_llegada = ?,
             destinatario_ruc = ?, destinatario_razon = ?, observaciones = ?, motivo_traslado_cod = ?, motivo_descripcion = ?,
             fecha_traslado = ?
           WHERE id_guia = ?`,
          [
            modo, idTransportista, idConductor, idVehiculo, idConductor2, idVehiculo2,
            tReg, tDni, tCond, tLic, tDni2, tCond2, tLic2,
            tPlaca, tTuc, tAut, tPlaca2, tTuc2, tAut2,
            indT, indM, indR, fEntrega,
            pesoFinal, parseInt(bultos) || 0, ubigeoLlegada || null, direccionLlegada, direccionLlegada, ciudadLlegada || null,
            esComex ? (destRuc || null) : null, esComex ? (destRazon || null) : null, observaciones || null, motivoCod, motivoDesc,
            fechaTraslado, id,
          ]);

        if (planLineas) {
          for (const u of planLineas.updates) {
            await conn.query(
              `UPDATE detalle_guia_remision
                  SET cantidad = ?, peso_unitario_kg = ?, peso_total_kg = ?
                WHERE id_detalle = ? AND id_guia = ?`,
              [u.cantidad, u.peso_unitario_kg, u.peso_total_kg, u.id_detalle, id]);
          }
          for (const delId of planLineas.deletes) {
            await conn.query(
              'DELETE FROM detalle_guia_remision WHERE id_detalle = ? AND id_guia = ?',
              [delId, id]);
          }
        }
      });
    } catch (e) {
      return res.status(500).json({ success: false, error: e.message });
    }

    return res.json({ success: true, message: 'Datos de la guía actualizados' });
  } catch (error) {
    console.error('Error al actualizar guía de remisión:', error);
    return res.status(500).json({ success: false, error: error.message });
  }
}

export async function createGuiaCompra(req, res) {
  const fail = (status, msg) => { const e = new Error(msg); e.status = status; return e; };
  try {
    const {
      id_orden_compra,
      fecha_emision, fecha_traslado,
      direccion_partida, ubigeo_partida,
      ciudad_llegada,
      peso_bruto_kg, numero_bultos, observaciones,
      id_conductor, id_vehiculo,
      detalle
    } = req.body;
    const idRegistradoPor = req.user?.id_empleado || null;

    if (!id_orden_compra) throw fail(400, 'La orden de compra es obligatoria');
    if (!Array.isArray(detalle) || detalle.length === 0) throw fail(400, 'Debe incluir al menos un producto');
    if (!id_conductor || !id_vehiculo) throw fail(400, 'Debe seleccionar el conductor y el vehículo de la flota que realiza el traslado');
    if (!(parseFloat(peso_bruto_kg) > 0)) throw fail(422, 'El peso bruto (kg) debe ser mayor a 0');

    const empRes = await executeQuery('SELECT razon_social, ruc, direccion, ubigeo FROM empresa_config WHERE id = 1');
    if (!empRes.success) throw fail(500, 'No se pudo leer la configuración de la empresa');
    const empCfg = empRes.data[0] || {};
    const direccionLlegada = String(empCfg.direccion || '').trim();
    const ubigeoLlegada = String(empCfg.ubigeo || '').trim();

    if (!direccion_partida || !String(direccion_partida).trim()) throw fail(400, 'La dirección de partida (proveedor) es obligatoria');
    if (!/^\d{6}$/.test(String(ubigeo_partida || ''))) throw fail(400, 'El ubigeo de partida es obligatorio (6 dígitos)');
    if (!direccionLlegada) throw fail(422, 'Falta la dirección de llegada en empresa_config');
    if (!/^\d{6}$/.test(ubigeoLlegada)) throw fail(422, 'Falta un ubigeo de llegada válido (6 dígitos) en empresa_config');
    if (!/^\d{11}$/.test(String(empCfg.ruc || '').trim())) throw fail(422, 'Falta un RUC válido en empresa_config');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fecha_traslado || ''))) throw fail(422, 'La fecha de traslado es inválida');

    const result = await withTransaction(async (conn) => {
      const [[oc]] = await conn.query(
        'SELECT * FROM ordenes_compra WHERE id_orden_compra = ? FOR UPDATE', [id_orden_compra]);
      if (!oc) throw fail(404, 'Orden de compra no encontrada');
      if (oc.estado === 'Cancelada') throw fail(409, 'No se pueden crear guías para una compra cancelada');

      const [[proveedor]] = await conn.query(
        'SELECT ruc, razon_social FROM proveedores WHERE id_proveedor = ?', [oc.id_proveedor]);
      if (!proveedor || !/^\d{11}$/.test(String(proveedor.ruc || '').trim())) {
        throw fail(422, 'El proveedor de la compra no tiene un RUC válido');
      }
      if (!String(oc.serie_documento || '').trim() || !String(oc.numero_documento || '').trim()) {
        throw fail(422, 'La compra no tiene una factura relacionada completa (serie y número)');
      }

      const [[conductor]] = await conn.query(
        'SELECT dni, nombre_completo, licencia_conducir FROM empleados WHERE id_empleado = ?', [id_conductor]);
      if (!conductor) throw fail(422, 'El conductor seleccionado no existe');
      if (!/^\d{8}$/.test(String(conductor.dni || '').trim())) throw fail(422, 'El conductor seleccionado no tiene un DNI válido');
      if (!String(conductor.licencia_conducir || '').trim()) throw fail(422, 'El conductor seleccionado no tiene licencia de conducir registrada');

      const [[vehiculo]] = await conn.query(
        'SELECT placa FROM flota WHERE id_vehiculo = ?', [id_vehiculo]);
      const placa = String(vehiculo?.placa || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!vehiculo || !/^[A-Z0-9]{6,8}$/.test(placa)) {
        throw fail(422, 'El vehículo seleccionado no tiene una placa válida registrada');
      }

      const [lineasCompra] = await conn.query(
        `SELECT doc.id_detalle, doc.id_producto, doc.cantidad AS cantidad_comprada,
                doc.precio_unitario, doc.descuento_porcentaje,
                doc.codigo_documento, doc.descripcion_documento, doc.unidad_documento_sunat,
                p.id_tipo_inventario, p.codigo, p.unidad_medida, p.codigo_unidad_sunat, p.nombre
           FROM detalle_orden_compra doc JOIN productos p ON p.id_producto = doc.id_producto
          WHERE doc.id_orden_compra = ?`, [id_orden_compra]);
      const mapaCompra = new Map(lineasCompra.map((l) => [Number(l.id_detalle), l]));

      const [despachadoRows] = await conn.query(
        `SELECT dgr.id_detalle_compra AS id_detalle, COALESCE(SUM(dgr.cantidad), 0) AS despachado
           FROM detalle_guia_remision dgr
           JOIN guias_remision gr ON gr.id_guia = dgr.id_guia
          WHERE gr.id_orden_compra = ? AND gr.tipo_origen = 'Compra' AND gr.estado <> 'Anulada'
          GROUP BY dgr.id_detalle_compra`, [id_orden_compra]);
      const mapaDespachado = new Map(despachadoRows.map((r) => [Number(r.id_detalle), parseFloat(r.despachado) || 0]));
      const EPS = 0.0001;

      const items = [];
      for (const it of detalle) {
        const idProd = Number(it.id_producto);
        const idDetalleCompra = Number(it.id_detalle_compra);
        const base = mapaCompra.get(idDetalleCompra);
        if (!base || Number(base.id_producto) !== idProd) {
          throw fail(400, `La línea de compra del producto (id ${idProd}) no es válida`);
        }
                const cantidad = parseFloat(it.cantidad);
        if (!(cantidad > 0)) throw fail(400, `Cantidad recibida inválida para "${base.nombre}"`);

        const cantidadComprada = parseFloat(base.cantidad_comprada) || 0;
        const yaDespachado = mapaDespachado.get(idDetalleCompra) || 0;
        if (yaDespachado + cantidad > cantidadComprada + EPS) {
          const pendiente = Math.max(0, cantidadComprada - yaDespachado);
          const nombreItem = base.descripcion_documento || base.nombre;
          throw fail(422, `"${nombreItem}": intentas despachar ${cantidad} pero solo quedan ${pendiente} por despachar `
            + `(comprado ${cantidadComprada}, ya en guías ${yaDespachado}).`);
        }
        mapaDespachado.set(idDetalleCompra, yaDespachado + cantidad);

        if (it.codigo_bien && !codigoBienValido(it.codigo_bien)) {
          throw fail(400, `Código de bien inválido para "${base.nombre}" (debe tener 13 dígitos)`);
        }
        const codigoDocumento = base.codigo_documento
          || String(it.codigo_documento || '').trim().slice(0, 100);
        const descripcionDocumento = base.descripcion_documento
          || String(it.descripcion_documento || '').trim().slice(0, 500);
        const unidadDocumento = base.unidad_documento_sunat
          || String(it.unidad_documento_sunat || '').trim().slice(0, 20).toUpperCase();
        if (!codigoDocumento || !descripcionDocumento || !unidadDocumento) {
          throw fail(422, `Faltan los datos documentales del producto "${base.nombre}"`);
        }
        if (!base.descripcion_documento || !base.unidad_documento_sunat || !base.codigo_documento) {
          await conn.query(
            `UPDATE detalle_orden_compra
                SET codigo_documento = ?, descripcion_documento = ?, unidad_documento_sunat = ?
              WHERE id_detalle = ? AND id_orden_compra = ?`,
            [codigoDocumento, descripcionDocumento, unidadDocumento, base.id_detalle, id_orden_compra]
          );
        }
                items.push({
          id_detalle_compra: base.id_detalle,
          id_producto: idProd,
          id_tipo_inventario: base.id_tipo_inventario,
          cantidad,
          precio_unitario: base.precio_unitario,
          descuento_porcentaje: base.descuento_porcentaje,
          codigo_documento: codigoDocumento,
          unidad_medida: unidadDocumento,
          descripcion: descripcionDocumento,
          peso_unitario_kg: parseFloat(it.peso_unitario_kg || 0),
          codigo_bien: it.codigo_bien ? String(it.codigo_bien).trim() : null,
        });
      }

      const numeroSecuencia = await obtenerCorrelativo(conn, 'GR', 'T001');
      const numeroGuia = `T001-${String(numeroSecuencia).padStart(8, '0')}`;
      const hoy = new Date().toISOString().split('T')[0];

      const [resGuia] = await conn.query(
        `INSERT INTO guias_remision (
           numero_guia, tipo_origen, id_orden_compra, id_proveedor,
           fecha_emision, fecha_traslado, punto_partida, punto_llegada,
           tipo_traslado, motivo_traslado, modalidad_transporte,
           direccion_partida, ubigeo_partida, direccion_llegada, ubigeo_llegada, ciudad_llegada,
           peso_bruto_kg, numero_bultos, observaciones,
           id_conductor, id_vehiculo, motivo_traslado_cod, transporte_modo, estado
         ) VALUES (?, 'Compra', ?, ?, ?, ?, ?, ?, 'Privado', 'Compra', 'Transporte Privado', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '02', 'flota', 'Emitida')`,
        [
          numeroGuia, id_orden_compra, oc.id_proveedor,
          fecha_emision || hoy, fecha_traslado || hoy, direccion_partida, direccionLlegada,
          direccion_partida, ubigeo_partida, direccionLlegada, ubigeoLlegada, ciudad_llegada || null,
          parseFloat(peso_bruto_kg) || 0, parseInt(numero_bultos) || 0, observaciones || null,
          id_conductor, id_vehiculo,
        ]
      );
      const idGuia = resGuia.insertId;

            for (const it of items) {
        const pesoTotal = it.cantidad * (it.peso_unitario_kg || 0);
        await conn.query(
          `INSERT INTO detalle_guia_remision (
             id_guia, id_detalle_orden, id_detalle_compra, id_producto, cantidad, unidad_medida,
             descripcion, codigo_documento, peso_unitario_kg, peso_total_kg, codigo_bien
           ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [idGuia, it.id_detalle_compra, it.id_producto, it.cantidad, it.unidad_medida || 'NIU',
            it.descripcion || '', it.codigo_documento || null, it.peso_unitario_kg || 0, pesoTotal, it.codigo_bien]);
      }

      const [[rec]] = await conn.query(
        'SELECT COALESCE(SUM(cantidad_recibida), 0) AS recibido FROM detalle_orden_compra WHERE id_orden_compra = ?',
        [id_orden_compra]);
      const yaRecibio = parseFloat(rec.recibido || 0) > 0.0001;

      let idsEntrada = [];
      if (!yaRecibio) {
        const docSoporte = (oc.serie_documento && oc.numero_documento)
          ? `${oc.serie_documento}-${oc.numero_documento}` : oc.numero_orden;
        idsEntrada = await ingresarStockCompra(conn, {
          idOrdenCompra: id_orden_compra, idProveedor: oc.id_proveedor, docSoporte,
          moneda: oc.moneda, tipoCambio: oc.tipo_cambio, porcentajeIgv: oc.porcentaje_impuesto,
          idRegistradoPor, observaciones: `Ingreso por guía de compra ${numeroGuia}`, items,
        });
      }

      return { id_guia: idGuia, numero_guia: numeroGuia, ids_entrada: idsEntrada, stock_ingresado: !yaRecibio };
    });

    const msg = result.stock_ingresado
      ? 'Guía de compra creada e inventario ingresado'
      : 'Guía de compra creada (el stock ya se había ingresado en la recepción de la compra; no se volvió a sumar)';
    return res.status(201).json({ success: true, data: result, message: msg });
  } catch (error) {
    console.error('Error al crear guía de compra:', error);
    return res.status(error?.status || 500).json({ success: false, error: error.message });
  }
}

export async function getEmpresaRemitente(req, res) {
  try {
    const r = await executeQuery('SELECT razon_social, ruc, direccion, ubigeo, urbanizacion, departamento, provincia, distrito FROM empresa_config WHERE id = 1');
    const emp = (r.success && r.data[0]) || {};
    res.json({
      success: true,
      data: {
        razon_social: emp.razon_social || null,
        ruc: emp.ruc || null,
        direccion: emp.direccion || null,
        ubigeo: emp.ubigeo || null,
        direccion_completa: armarDireccionCompleta(emp) || emp.direccion || null,
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
}

export async function despacharGuiaRemision(req, res) {
  try {
    const { id } = req.params;
    const { fecha_despacho } = req.body;
    const id_usuario = req.user?.id_empleado || null;
    
    const guiaResult = await executeQuery(`
      SELECT
        gr.*,
        ov.id_cliente,
        ov.numero_orden AS numero_orden_venta,
        ov.estado AS estado_orden,
        ov.id_cotizacion,
        ov.moneda AS moneda_orden
      FROM guias_remision gr
      INNER JOIN ordenes_venta ov ON gr.id_orden_venta = ov.id_orden_venta
      WHERE gr.id_guia = ?
    `, [id]);
    
    if (!guiaResult.success || guiaResult.data.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Guía no encontrada'
      });
    }
    
    const guia = guiaResult.data[0];
    const refGuia = (guia.serie_sunat && guia.numero_sunat)
      ? `${guia.serie_sunat}-${guia.numero_sunat}`
      : guia.numero_guia;

    if (guia.estado !== 'Emitida') {
      return res.status(400).json({
        success: false,
        error: `Solo se pueden despachar guías en estado Emitida. Estado actual: ${guia.estado}`
      });
    }
    
    const detalleResult = await executeQuery(`
      SELECT
        dgr.*,
        p.id_tipo_inventario,
        p.costo_unitario_promedio,
        p.stock_actual,
        p.codigo,
        COALESCE(p.nombre, dgr.descripcion) AS producto,
        COALESCE(p.unidad_medida, dgr.unidad_medida) AS unidad_producto,
        dov.precio_unitario AS precio_orden
      FROM detalle_guia_remision dgr
      LEFT JOIN productos p ON dgr.id_producto = p.id_producto
      LEFT JOIN detalle_orden_venta dov ON dgr.id_detalle_orden = dov.id_detalle
      WHERE dgr.id_guia = ?
      ORDER BY dgr.id_detalle
    `, [id]);
    
    if (!detalleResult.success || detalleResult.data.length === 0) {
      return res.status(500).json({ 
        success: false,
        error: 'Error al obtener detalle de la guía' 
      });
    }
    
    const detalle = detalleResult.data;
    const detalleReal = detalle.filter((it) => it.id_producto != null);

    for (const item of detalleReal) {
      const stockActual = parseFloat(item.stock_actual);
      const cantidadDespachar = parseFloat(item.cantidad);

      if (stockActual < cantidadDespachar) {
        return res.status(400).json({
          success: false,
          error: `Stock insuficiente para ${item.producto} (${item.codigo}). Disponible: ${stockActual.toFixed(4)}, Requerido: ${cantidadDespachar.toFixed(4)}`
        });
      }
    }

    const primerReal = detalleReal[0];
    const id_tipo_inventario = primerReal ? primerReal.id_tipo_inventario : 3;

    let totalCosto = 0;
    let totalPrecio = 0;

    for (const item of detalleReal) {
      const costoUnitario = parseFloat(item.costo_unitario_promedio || 0);
      const precioUnitario = parseFloat(item.precio_orden || 0);
      const cantidad = parseFloat(item.cantidad);

      totalCosto += cantidad * costoUnitario;
      totalPrecio += cantidad * precioUnitario;
    }

    let id_salida = null;
    if (detalleReal.length > 0) {
      const salidaResult = await executeQuery(`
        INSERT INTO salidas (
          id_tipo_inventario,
          tipo_movimiento,
          id_cliente,
          id_orden_venta,
          id_guia_remision,
          total_costo,
          total_precio,
          moneda,
          id_registrado_por,
          observaciones,
          estado,
          fecha_movimiento
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        id_tipo_inventario,
        'Venta',
        guia.id_cliente,
        guia.id_orden_venta,
        id,
        totalCosto,
        totalPrecio,
        guia.moneda_orden || 'PEN',
        id_usuario,
        `Despacho Guía ${refGuia} - Orden ${guia.numero_orden_venta}`,
        'Activo',
        fecha_despacho || getFechaPeru()
      ]);

      if (!salidaResult.success) {
        return res.status(500).json({
          success: false,
          error: `Error al crear salida: ${salidaResult.error}`
        });
      }

      id_salida = salidaResult.data.insertId;

      for (const item of detalleReal) {
        const costoUnitario = parseFloat(item.costo_unitario_promedio || 0);
        const precioUnitario = parseFloat(item.precio_orden || 0);
        const cantidad = parseFloat(item.cantidad);

        const detalleSalidaResult = await executeQuery(`
          INSERT INTO detalle_salidas (
            id_salida,
            id_producto,
            cantidad,
            costo_unitario,
            precio_unitario
          ) VALUES (?, ?, ?, ?, ?)
        `, [id_salida, item.id_producto, cantidad, costoUnitario, precioUnitario]);

        if (!detalleSalidaResult.success) {
          return res.status(500).json({
            success: false,
            error: `Error al crear detalle de salida para ${item.producto}: ${detalleSalidaResult.error}`
          });
        }

        const updateStockResult = await executeQuery(`
          UPDATE productos
          SET stock_actual = stock_actual - ?
          WHERE id_producto = ?
        `, [cantidad, item.id_producto]);

        if (!updateStockResult.success) {
          return res.status(500).json({
            success: false,
            error: `Error al actualizar stock de ${item.producto}: ${updateStockResult.error}`
          });
        }
      }
    }

    for (const item of detalle) {
      const cantidad = parseFloat(item.cantidad);
      const updateOrdenResult = await executeQuery(`
        UPDATE detalle_orden_venta
        SET cantidad_despachada = cantidad_despachada + ?
        WHERE id_detalle = ?
      `, [cantidad, item.id_detalle_orden]);

      if (!updateOrdenResult.success) {
        return res.status(500).json({
          success: false,
          error: `Error al actualizar orden para ${item.producto}: ${updateOrdenResult.error}`
        });
      }
    }
    
    await executeQuery(`
      UPDATE guias_remision
      SET estado = 'En Tránsito'
      WHERE id_guia = ?
    `, [id]);
    
    const resumenDespachoResult = await executeQuery(`
      SELECT COUNT(*) AS total_items,
             SUM(CASE WHEN cantidad_despachada >= cantidad THEN 1 ELSE 0 END) AS items_completos
      FROM detalle_orden_venta WHERE id_orden_venta = ?
    `, [guia.id_orden_venta]);
    const resDesp = resumenDespachoResult.data?.[0] || {};
    const estadoOrdenDespacho = (Number(resDesp.total_items) > 0 && Number(resDesp.items_completos) >= Number(resDesp.total_items))
      ? 'Despachada'
      : 'Despacho Parcial';
    await executeQuery(`
      UPDATE ordenes_venta
      SET estado = ?, id_salida = ?
      WHERE id_orden_venta = ?
    `, [estadoOrdenDespacho, id_salida, guia.id_orden_venta]);

    if (guia.id_cotizacion) {
      const estadoCotizacion = estadoOrdenDespacho === 'Despachada'
        ? 'Despachado desde OV'
        : 'Despachado parcial desde OV';
      await executeQuery(
        'UPDATE cotizaciones SET estado = ? WHERE id_cotizacion = ?',
        [estadoCotizacion, guia.id_cotizacion]
      );
    }

    res.json({
      success: true,
      message: `Guía despachada exitosamente. Salida ID: ${id_salida}`,
      data: {
        id_salida,
        productos_despachados: detalle.length,
        total_costo: totalCosto.toFixed(2)
      }
    });
    
  } catch (error) {
    console.error('Error al despachar guía:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
}

export async function marcarEntregadaGuiaRemision(req, res) {
  try {
    const { id } = req.params;
    const { fecha_entrega } = req.body;
    
    const guiaResult = await executeQuery(`
      SELECT estado, id_orden_venta
      FROM guias_remision
      WHERE id_guia = ?
    `, [id]);
    
    if (!guiaResult.success || guiaResult.data.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Guía no encontrada'
      });
    }
    
    const guia = guiaResult.data[0];
    
    if (guia.estado !== 'En Tránsito') {
      return res.status(400).json({
        success: false,
        error: `Solo se pueden marcar como entregadas las guías En Tránsito. Estado actual: ${guia.estado}`
      });
    }
    
    await executeQuery(`
      UPDATE guias_remision
      SET estado = 'Entregada'
      WHERE id_guia = ?
    `, [id]);
    
    if (guia.id_orden_venta) {
      const pendientesResult = await executeQuery(`
        SELECT COUNT(*) as pendientes
        FROM guias_remision
        WHERE id_orden_venta = ? AND estado NOT IN ('Entregada', 'Anulada')
      `, [guia.id_orden_venta]);
      
      if (pendientesResult.success && pendientesResult.data[0].pendientes === 0) {
        await executeQuery(`
          UPDATE ordenes_venta
          SET estado = 'Entregada',
              fecha_entrega_real = ?
          WHERE id_orden_venta = ?
        `, [fecha_entrega || new Date().toISOString().split('T')[0], guia.id_orden_venta]);
      }
    }
    
    res.json({
      success: true,
      message: 'Guía marcada como entregada exitosamente'
    });
    
  } catch (error) {
    console.error('Error al marcar entregada:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
}

export async function actualizarEstadoGuiaRemision(req, res) {
  try {
    const { id } = req.params;
    const { estado } = req.body;
    
    const estadosValidos = ['Emitida', 'En Tránsito', 'Entregada', 'Anulada'];
    
    if (!estadosValidos.includes(estado)) {
      return res.status(400).json({
        success: false,
        error: 'Estado no válido'
      });
    }
    
    const guiaResult = await executeQuery(`
      SELECT estado, sunat_estado, baja_sunat_confirmada, id_orden_venta
      FROM guias_remision WHERE id_guia = ?
    `, [id]);
    
    if (!guiaResult.success || guiaResult.data.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Guía no encontrada'
      });
    }
    
    const guiaActual = guiaResult.data[0];
    const estadoActual = guiaActual.estado;

    if (estado === 'Anulada' && guiaActual.sunat_estado === 'ACEPTADO') {
      return res.status(422).json({
        success: false,
        error: 'Esta GRE fue aceptada por SUNAT. Realiza primero la baja en SUNAT SOL y luego usa “Baja SUNAT” para sincronizarla en SPI.'
      });
    }

    if (estado === estadoActual) {
      return res.json({ success: true, message: `La guía ya se encuentra en estado ${estado}` });
    }

    if (Number(guiaActual.baja_sunat_confirmada) === 1 && estado !== 'Anulada') {
      return res.status(409).json({
        success: false,
        error: 'La guía tiene una baja SUNAT confirmada y no puede reactivarse.'
      });
    }
    
    if (estado === 'Anulada' && (estadoActual === 'En Tránsito' || estadoActual === 'Entregada')) {
      return res.status(400).json({
        success: false,
        error: 'No se puede anular una guía que ya fue despachada o entregada'
      });
    }
    
    if (estado === 'Anulada') {
      const idUsuario = req.user?.id_empleado || null;
      const fecha = getFechaPeru();
      const result = await executeTransaction([
        {
          sql: `UPDATE guias_remision
                   SET estado = 'Anulada', motivo_anulacion = COALESCE(motivo_anulacion, ?),
                       anulado_por = COALESCE(anulado_por, ?), fecha_anulacion = COALESCE(fecha_anulacion, ?)
                 WHERE id_guia = ?`,
          params: ['Anulación local de guía no aceptada por SUNAT', idUsuario, fecha, id]
        },
        {
          sql: `INSERT INTO guias_remision_historial
                  (id_guia, id_orden_venta, evento, estado_anterior, estado_nuevo,
                   motivo, origen, id_usuario, evidencia_url, fecha)
                VALUES (?, ?, 'ANULACION_LOCAL', ?, 'Anulada', ?, 'SPI', ?, NULL, ?)`,
          params: [id, guiaActual.id_orden_venta || null,
            guiaActual.sunat_estado || estadoActual,
            'Anulación local de guía no aceptada por SUNAT', idUsuario, fecha]
        }
      ]);
      if (!result.success) {
        return res.status(500).json({ success: false, error: result.error });
      }
    } else {
      await executeQuery(`
        UPDATE guias_remision
        SET estado = ?
        WHERE id_guia = ?
      `, [estado, id]);
    }
    
    res.json({
      success: true,
      message: 'Estado actualizado exitosamente'
    });
    
  } catch (error) {
    console.error('Error al actualizar estado:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
}

export async function getEstadisticasGuiasRemision(req, res) {
  try {
    const result = await executeQuery(`
      SELECT 
        COUNT(*) AS total_guias,
        SUM(CASE WHEN estado = 'Emitida' THEN 1 ELSE 0 END) AS emitidas,
        SUM(CASE WHEN estado = 'En Tránsito' THEN 1 ELSE 0 END) AS en_transito,
        SUM(CASE WHEN estado = 'Entregada' THEN 1 ELSE 0 END) AS entregadas,
        SUM(CASE WHEN estado = 'Anulada' THEN 1 ELSE 0 END) AS anuladas,
        SUM(peso_bruto_kg) AS peso_total,
        SUM(numero_bultos) AS bultos_total,
        COUNT(DISTINCT id_orden_venta) AS ordenes_relacionadas
      FROM guias_remision
    `);
    
    if (!result.success) {
      return res.status(500).json({ 
        success: false,
        error: result.error 
      });
    }
    
    res.json({
      success: true,
      data: result.data[0]
    });
    
  } catch (error) {
    console.error('Error al obtener estadísticas:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
}

export async function descargarPDFGuiaRemision(req, res) {
  try {
    const { id } = req.params;
    
    const guiaResult = await executeQuery(`
      SELECT 
        gr.*,
        ov.numero_orden,
        cl.razon_social AS cliente,
        cl.ruc AS ruc_cliente,
        cl.direccion_despacho AS direccion_cliente
      FROM guias_remision gr
      LEFT JOIN ordenes_venta ov ON gr.id_orden_venta = ov.id_orden_venta
      LEFT JOIN clientes cl ON gr.id_cliente = cl.id_cliente
      WHERE gr.id_guia = ?
    `, [id]);
    
    if (!guiaResult.success || guiaResult.data.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Guía no encontrada'
      });
    }
    
    const guia = guiaResult.data[0];
    
    const detalleResult = await executeQuery(`
      SELECT
        dgr.*,
        p.codigo AS codigo_producto,
        COALESCE(p.nombre, dgr.descripcion) AS producto
      FROM detalle_guia_remision dgr
      LEFT JOIN productos p ON dgr.id_producto = p.id_producto
      WHERE dgr.id_guia = ?
      ORDER BY dgr.id_detalle
    `, [id]);
    
    guia.detalle = detalleResult.data;
    if (guia.tipo_origen === 'Compra') {
      guia.detalle = guia.detalle.map((item) => ({
        ...item,
        codigo_producto_interno: item.codigo_producto,
        producto_interno: item.producto,
        codigo_producto: item.codigo_documento || item.codigo_producto,
        producto: item.descripcion || item.producto,
      }));
    }
    
    res.json({
      success: true,
      data: guia,
      message: 'Generar PDF con estos datos'
    });
    
  } catch (error) {
    console.error('Error al descargar PDF:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
}


export async function getTransportistas(req, res) {
  try {
    const result = await executeQuery(`
      SELECT id_transportista, ruc, razon_social, numero_mtc
      FROM transportistas
      WHERE activo = 1
      ORDER BY razon_social
    `);

    if (!result.success) {
      return res.status(500).json({ success: false, error: result.error });
    }

    res.json({ success: true, data: result.data });
  } catch (error) {
    console.error('Error al obtener transportistas:', error);
    res.status(500).json({ success: false, error: error.message });
  }
}

export async function createTransportista(req, res) {
  try {
    const { ruc, razon_social, numero_mtc } = req.body;

    if (!ruc || !/^\d{11}$/.test(String(ruc).trim())) {
      return res.status(400).json({
        success: false,
        error: 'El RUC del transportista es obligatorio y debe tener 11 dígitos'
      });
    }

    if (!razon_social || razon_social.trim() === '') {
      return res.status(400).json({
        success: false,
        error: 'La razón social del transportista es obligatoria'
      });
    }

    const rucLimpio = String(ruc).trim();

    const idT = await upsertTransportista(rucLimpio, razon_social, numero_mtc);
    if (!idT) {
      return res.status(500).json({ success: false, error: 'No se pudo registrar el transportista' });
    }

    res.status(201).json({
      success: true,
      data: { id_transportista: idT, ruc: rucLimpio, razon_social: razon_social.trim(), numero_mtc: numero_mtc?.trim() || null },
      message: 'Transportista registrado exitosamente'
    });
  } catch (error) {
    console.error('Error al crear transportista:', error);
    res.status(500).json({ success: false, error: error.message });
  }
}

export async function consultarRucTransportista(req, res) {
  try {
    const { ruc } = req.params;
    if (!rucValido(ruc)) {
      return res.status(400).json({ success: false, error: 'El RUC debe tener 11 dígitos' });
    }

    const consulta = await validarRUC(ruc, { fresco: true });
    if (!consulta.valido) {
      return res.status(404).json({ success: false, error: consulta.error || 'RUC no encontrado en SUNAT' });
    }
    const razonSocial = String(consulta.datos?.razon_social || '').trim();
    if (!razonSocial) {
      return res.status(503).json({ success: false, error: 'No se pudo consultar SUNAT en este momento. Escribe la razón social a mano.' });
    }

    const { estado, condicion, es_activo, es_habido } = consulta.datos;
    res.json({ success: true, data: { ruc, razon_social: razonSocial, estado, condicion, es_activo, es_habido } });
  } catch (error) {
    console.error('Error al consultar RUC del transportista:', error);
    res.status(500).json({ success: false, error: error.message });
  }
}

export async function consultarDniConductor(req, res) {
  try {
    const { dni } = req.params;
    if (!dniValido(dni)) {
      return res.status(400).json({ success: false, error: 'El DNI debe tener 8 dígitos' });
    }

    const consulta = await validarDNI(dni);
    if (!consulta.valido) {
      return res.status(404).json({ success: false, error: consulta.error || 'DNI no encontrado en RENIEC' });
    }
    const historial = await historialConductor(dni).catch((error) => {
      console.error('Error al leer historial del conductor:', error);
      return null;
    });
    const nombreCompleto = nombreConductorDesdeDni(consulta.datos || {}) || historial?.nombre || '';
    if (!nombreCompleto) {
      return res.status(503).json({ success: false, error: 'No se pudo consultar RENIEC en este momento. Escribe el nombre a mano.' });
    }

    res.json({ success: true, data: { dni, nombre_completo: nombreCompleto, licencia: historial?.licencia || null } });
  } catch (error) {
    console.error('Error al consultar DNI del conductor:', error);
    res.status(500).json({ success: false, error: error.message });
  }
}

export async function getDestinatariosComex(req, res) {
  try {
    const result = await executeQuery(`
      SELECT id_destinatario, ruc, razon_social, codigo_establecimiento
      FROM comex_destinatarios
      WHERE activo = 1
      ORDER BY razon_social
    `);
    if (!result.success) return res.status(500).json({ success: false, error: result.error });
    res.json({ success: true, data: result.data });
  } catch (error) {
    console.error('Error al obtener destinatarios comex:', error);
    res.status(500).json({ success: false, error: error.message });
  }
}

export async function createDestinatarioComex(req, res) {
  try {
    const { ruc, razon_social, codigo_establecimiento } = req.body;
    if (!ruc || !/^\d{11}$/.test(String(ruc).trim())) {
      return res.status(400).json({ success: false, error: 'El RUC del destinatario es obligatorio y debe tener 11 dígitos' });
    }
    if (!razon_social || razon_social.trim() === '') {
      return res.status(400).json({ success: false, error: 'La razón social del destinatario es obligatoria' });
    }
    const rucLimpio = String(ruc).trim();
    const estab = String(codigo_establecimiento ?? '0').trim() || '0';
    const result = await executeQuery(
      `INSERT INTO comex_destinatarios (ruc, razon_social, codigo_establecimiento)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE razon_social = VALUES(razon_social),
         codigo_establecimiento = VALUES(codigo_establecimiento), activo = 1`,
      [rucLimpio, razon_social.trim(), estab]);
    if (!result.success) return res.status(500).json({ success: false, error: result.error });
    res.status(201).json({
      success: true,
      data: { ruc: rucLimpio, razon_social: razon_social.trim(), codigo_establecimiento: estab },
      message: 'Destinatario comex registrado exitosamente'
    });
  } catch (error) {
    console.error('Error al crear destinatario comex:', error);
    res.status(500).json({ success: false, error: error.message });
  }
}
