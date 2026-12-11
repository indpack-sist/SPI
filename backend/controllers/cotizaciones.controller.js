import { executeQuery, executeTransaction } from '../config/database.js';
import { obtenerTipoCambioCache } from '../services/tipo-cambio.service.js';
import pool from '../config/database.js';
import { clientePermitido } from '../utils/asignacionClientes.js';
import { revisarPreciosFueraDeListaCotizacion } from '../services/precios-lista-alerta.service.js';

const getIO = (req) => req.app.get('socketio');

function getFechaPeru() {
  const now = new Date();
  return new Date(now.toLocaleString('en-US', { timeZone: 'America/Lima' }));
}

export async function getAllCotizaciones(req, res) {
  try {
    const { estado, prioridad, fecha_inicio, fecha_fin, search, orden } = req.query;
    const requestedPage = Number.parseInt(req.query.page, 10);
    const requestedLimit = Number.parseInt(req.query.limit, 10);
    const paginated = Number.isInteger(requestedPage) && Number.isInteger(requestedLimit);
    const page = paginated ? Math.max(requestedPage, 1) : 1;
    const limit = paginated ? Math.min(Math.max(requestedLimit, 1), 100) : null;
    
    let sql = `
      SELECT 
        c.id_cotizacion,
        c.numero_cotizacion,
        DATE_FORMAT(c.fecha_emision, '%Y-%m-%d') as fecha_emision,
        DATE_FORMAT(c.fecha_vencimiento, '%Y-%m-%d') as fecha_vencimiento,
        c.estado,
        c.prioridad,
        c.subtotal,
        c.igv,
        COALESCE(dc_stats.subtotal, 0) * CASE
            WHEN c.tipo_impuesto IN ('EXO', 'INA', 'EXONERADO', 'INAFECTO') THEN 1
            ELSE (1 + (COALESCE(c.porcentaje_impuesto, 18) / 100))
        END AS total,
        c.moneda,
        c.tipo_impuesto,
        c.porcentaje_impuesto,
        c.tipo_cambio,
        c.observaciones,
        c.fecha_creacion,
        c.convertida_venta,
        c.id_orden_venta,
        cl.id_cliente,
        cl.razon_social AS cliente,
        cl.ruc AS ruc_cliente,
        e.id_empleado AS id_comercial,
        e.nombre_completo AS comercial,
        COALESCE(dc_stats.total_items, 0) AS total_items
      FROM cotizaciones c
      LEFT JOIN clientes cl ON c.id_cliente = cl.id_cliente
      LEFT JOIN empleados e ON c.id_comercial = e.id_empleado
      LEFT JOIN (
        SELECT id_cotizacion, COUNT(*) AS total_items, COALESCE(SUM(cantidad * precio_unitario), 0) AS subtotal
        FROM detalle_cotizacion
        GROUP BY id_cotizacion
      ) dc_stats ON dc_stats.id_cotizacion = c.id_cotizacion
      WHERE 1=1
    `;

    let countSql = `
      SELECT COUNT(*) AS total
      FROM cotizaciones c
      LEFT JOIN clientes cl ON c.id_cliente = cl.id_cliente
      LEFT JOIN empleados e ON c.id_comercial = e.id_empleado
      WHERE 1=1
    `;
    
    const params = [];
    
    if (estado) {
      sql += ` AND c.estado = ?`;
      params.push(estado);
    }
    
    if (prioridad) {
      sql += ` AND c.prioridad = ?`;
      params.push(prioridad);
    }
    
    if (fecha_inicio) {
      sql += ` AND c.fecha_emision >= ?`;
      params.push(fecha_inicio);
    }
    
    if (fecha_fin) {
      sql += ` AND c.fecha_emision < DATE_ADD(?, INTERVAL 1 DAY)`;
      params.push(fecha_fin);
    }

    if (search) {
      sql += ` AND (c.numero_cotizacion LIKE ? OR cl.razon_social LIKE ? OR cl.ruc LIKE ? OR e.nombre_completo LIKE ?)`;
      const term = `%${search}%`;
      params.push(term, term, term, term);
    }

    const whereStart = sql.indexOf('      WHERE 1=1');
    countSql += sql.slice(whereStart + '      WHERE 1=1'.length);
    const summarySql = countSql.replace(
      'SELECT COUNT(*) AS total',
      `SELECT
        COUNT(*) AS total,
        COALESCE(SUM(CASE WHEN c.estado = 'Pendiente' THEN 1 ELSE 0 END), 0) AS pendientes,
        COALESCE(SUM(CASE WHEN c.estado = 'Aprobada' THEN 1 ELSE 0 END), 0) AS aprobadas,
        COALESCE(SUM(CASE WHEN c.estado = 'Convertida' THEN 1 ELSE 0 END), 0) AS convertidas,
        COALESCE(SUM(CASE WHEN c.moneda = 'PEN' THEN c.total ELSE 0 END), 0) AS monto_total_pen,
        COALESCE(SUM(CASE WHEN c.moneda = 'USD' THEN c.total ELSE 0 END), 0) AS monto_total_usd`
    );
    
    sql += ` ORDER BY c.fecha_creacion ${orden === 'asc' ? 'ASC' : 'DESC'}, c.id_cotizacion ${orden === 'asc' ? 'ASC' : 'DESC'}`;
    if (paginated) {
      sql += ` LIMIT ${limit} OFFSET ${(page - 1) * limit}`;
    }

    const incluirMeta = paginated && req.query.solo_datos !== '1';

    const dataParams = params;
    const [result, countResult, summaryResult] = await Promise.all([
      executeQuery(sql, dataParams),
      incluirMeta ? executeQuery(countSql, params) : Promise.resolve(null),
      incluirMeta ? executeQuery(summarySql, params) : Promise.resolve(null)
    ]);

    if (!result.success) {
      return res.status(500).json({
        success: false,
        error: result.error
      });
    }
    if (incluirMeta && (!countResult?.success || !summaryResult?.success)) {
      return res.status(500).json({ success: false, error: countResult?.error || summaryResult?.error });
    }

    res.json({
      success: true,
      data: result.data,
      summary: incluirMeta ? summaryResult.data[0] : undefined,
      pagination: paginated ? {
        page,
        limit,
        total: incluirMeta ? Number(countResult?.data?.[0]?.total || 0) : undefined,
        totalPages: incluirMeta ? Math.ceil(Number(countResult?.data?.[0]?.total || 0) / limit) : undefined
      } : undefined
    });
    
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
}

export async function getCotizacionById(req, res) {
  try {
    const { id } = req.params;

    const [cotizacionResult, detalleResult] = await Promise.all([
      executeQuery(`
        SELECT
          c.*,
          cl.razon_social AS cliente,
          cl.ruc AS ruc_cliente,
          cl.direccion_despacho AS direccion_cliente,
          e.nombre_completo AS comercial,
          e.email AS email_comercial
        FROM cotizaciones c
        LEFT JOIN clientes cl ON c.id_cliente = cl.id_cliente
        LEFT JOIN empleados e ON c.id_comercial = e.id_empleado
        WHERE c.id_cotizacion = ?
      `, [id]),
      executeQuery(`
        SELECT
          dc.id_detalle,
          dc.id_cotizacion,
          dc.id_producto,
          dc.cantidad,
          dc.precio_unitario,
          dc.precio_base,
          dc.id_lista_origen,
          dc.precio_lista_snapshot,
          dc.porcentaje_comision,
          dc.monto_comision,
          dc.descuento_porcentaje,
          dc.es_producto_libre,
          dc.codigo_producto_libre,
          dc.nombre_producto_libre,
          dc.unidad_medida_libre,
          (dc.cantidad * dc.precio_unitario) AS valor_venta,
          (dc.cantidad * dc.precio_unitario) AS subtotal,
          dc.orden,
          COALESCE(p.codigo, dc.codigo_producto_libre) AS codigo_producto,
         COALESCE(NULLIF(dc.descripcion, ''), p.nombre, dc.nombre_producto_libre) AS producto,   
          COALESCE(p.unidad_medida, dc.unidad_medida_libre) AS unidad_medida,
          p.stock_actual AS stock_disponible,
          p.requiere_receta,
          p.peso_unitario
        FROM detalle_cotizacion dc
        LEFT JOIN productos p ON dc.id_producto = p.id_producto
        WHERE dc.id_cotizacion = ?
        ORDER BY dc.orden
      `, [id])
    ]);

    if (!cotizacionResult.success) {
      return res.status(500).json({ success: false, error: cotizacionResult.error });
    }

    if (cotizacionResult.data.length === 0) {
      return res.status(404).json({ success: false, error: 'Cotizacion no encontrada' });
    }

    if (!detalleResult.success) {
      return res.status(500).json({ success: false, error: detalleResult.error });
    }

    const cotizacion = cotizacionResult.data[0];
    cotizacion.detalle = detalleResult.data || [];

    revisarPreciosFueraDeListaCotizacion(id, { io: getIO(req), actorId: req.user?.id_empleado || null })
      .catch(error => console.error('Error al revisar precios fuera de lista (cotización):', error.message));

    res.json({ success: true, data: cotizacion });

  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, error: error.message });
  }
}

export async function createCotizacion(req, res) {
  try {
    const {
      id_cliente,
      fecha_emision,
      prioridad,
      moneda,
      tipo_impuesto,
      porcentaje_impuesto,
      tipo_cambio,
      plazo_pago,
      forma_pago,
      direccion_entrega,
      observaciones,
      id_comercial,
      validez_dias,
      plazo_entrega,
      lugar_entrega,
      detalle,
      es_muestra
    } = req.body;

    const esMuestra = es_muestra ? 1 : 0;

    let plazoPagoFinal = plazo_pago;
    let tipoImpuestoFinal = tipo_impuesto || 'IGV';
    let validezDiasFinal = parseInt(validez_dias) || 7;

    const comercialFinal = id_comercial || req.user?.id_empleado;
    const registradorTemporal = req.user?.id_empleado || comercialFinal;

    if (esMuestra) {
      if (!plazoPagoFinal || plazoPagoFinal.trim() === '') {
        plazoPagoFinal = 'Sin Valor Comercial';
      }
    }

    if (!id_cliente) return res.status(400).json({ success: false, error: 'Cliente es obligatorio' });
    if (!detalle || detalle.length === 0) return res.status(400).json({ success: false, error: 'Debe agregar al menos un producto' });

    const [permitido, resultDoble] = await Promise.all([
      req.user?.id_empleado ? clientePermitido(req.user.id_empleado, id_cliente) : Promise.resolve(true),
      registradorTemporal ? executeQuery(`
        SELECT id_cotizacion FROM cotizaciones 
        WHERE id_cliente = ? 
        AND id_comercial = ? 
        AND created_at >= DATE_SUB(NOW(), INTERVAL 10 SECOND)
      `, [id_cliente, registradorTemporal]) : Promise.resolve(null)
    ]);

    if (!permitido) {
      return res.status(403).json({ success: false, error: 'Este cliente no forma parte de tu cartera asignada. Contacta al administrador para que te lo asigne.' });
    }

    if (registradorTemporal) {
      if (resultDoble.success && resultDoble.data.length > 0) {
        return res.status(429).json({ success: false, error: 'Se detectó una creación duplicada. Por favor espere unos segundos.' });
      }
    }

    if (!plazoPagoFinal || plazoPagoFinal.trim() === '') {
      return res.status(400).json({ success: false, error: 'Plazo de pago es obligatorio' });
    }

    for (const item of detalle) {
      if (item.es_producto_libre) {
        if (!item.codigo_producto_libre?.trim()) {
          return res.status(400).json({ success: false, error: 'El codigo del producto muestra es obligatorio' });
        }
        if (!item.nombre_producto_libre?.trim()) {
          return res.status(400).json({ success: false, error: 'El nombre del producto muestra es obligatorio' });
        }
      } else {
        if (!item.id_producto) {
          return res.status(400).json({ success: false, error: 'Producto no valido en el detalle' });
        }
      }
    }

    if (!comercialFinal) return res.status(400).json({ success: false, error: 'No se pudo determinar el comercial responsable' });

    let fechaEmisionFinal = fecha_emision;
    if (!fechaEmisionFinal) {
      const peruDate = getFechaPeru();
      const year = peruDate.getFullYear();
      const month = String(peruDate.getMonth() + 1).padStart(2, '0');
      const day = String(peruDate.getDate()).padStart(2, '0');
      fechaEmisionFinal = `${year}-${month}-${day}`;
    }

    const fechaEmisionDate = new Date(fechaEmisionFinal + 'T12:00:00');
    fechaEmisionDate.setDate(fechaEmisionDate.getDate() + validezDiasFinal);
    const fechaVencimientoCalculada = fechaEmisionDate.toISOString().split('T')[0];

    // 1️⃣ Crear monedaFinal estandarizando '$'/'USD' o 'S/'/'PEN'
    let monedaFinal = 'PEN';
    if (moneda === '$' || moneda === 'USD') {
      monedaFinal = 'USD';
    } else if (moneda === 'S/' || moneda === 'PEN') {
      monedaFinal = 'PEN';
    }

    // 2️⃣ Evaluar tipo de cambio con monedaFinal
    let tipoCambioFinal = 1.0000;
    if (monedaFinal !== 'PEN') {
      const tc = obtenerTipoCambioCache();
      tipoCambioFinal = tc.promedio || 3.765;
    }

    const anioActual = getFechaPeru().getFullYear();

    let numeroCotizacion;

    if (esMuestra) {
      const ultimaMuestraResult = await executeQuery(`
        SELECT numero_cotizacion 
        FROM cotizaciones 
        WHERE es_muestra = 1 AND numero_cotizacion LIKE 'MUE-${anioActual}-%'
        ORDER BY id_cotizacion DESC 
        LIMIT 1
      `);

      let secuenciaMuestra = 1;
      if (ultimaMuestraResult.success && ultimaMuestraResult.data.length > 0) {
        const match = ultimaMuestraResult.data[0].numero_cotizacion.match(/(\d+)$/);
        if (match) secuenciaMuestra = parseInt(match[1]) + 1;
      }
      numeroCotizacion = `MUE-${anioActual}-${String(secuenciaMuestra).padStart(4, '0')}`;
    } else {
      const ultimaResult = await executeQuery(`
        SELECT numero_cotizacion 
        FROM cotizaciones 
        WHERE es_muestra = 0 AND numero_cotizacion LIKE 'COT-${anioActual}-%'
        ORDER BY id_cotizacion DESC 
        LIMIT 1
      `);

      let numeroSecuencia = 1;
      if (ultimaResult.success && ultimaResult.data.length > 0) {
        const match = ultimaResult.data[0].numero_cotizacion.match(/(\d+)$/);
        if (match) numeroSecuencia = parseInt(match[1]) + 1;
      }
      numeroCotizacion = `COT-${anioActual}-${String(numeroSecuencia).padStart(4, '0')}`;
    }

    let porcentaje = 18.00;
    if (['EXO', 'INA', 'EXONERADO', 'INAFECTO'].includes(tipoImpuestoFinal.toUpperCase())) {
      porcentaje = 0.00;
    } else if (porcentaje_impuesto !== null && porcentaje_impuesto !== undefined) {
      porcentaje = parseFloat(porcentaje_impuesto);
    }

    const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
    let subtotal = 0;
    let igv = 0;
    for (const item of detalle) {
      const cantidad = parseFloat(item.cantidad || 0);
      const precioVenta = parseFloat(item.precio_venta || 0);
      const valorVenta = cantidad * precioVenta;
      if (isNaN(valorVenta)) continue;
      const lineBase = round2(valorVenta);
      subtotal += lineBase;
      igv += round2(lineBase * (porcentaje / 100));
    }
    subtotal = round2(subtotal);
    igv = round2(igv);
    const total = round2(subtotal + igv);

    if (plazoPagoFinal !== 'Contado') {
      const clienteInfo = await executeQuery(
        `SELECT
          cl.usar_limite_credito,
          COALESCE(cl.limite_credito_pen, 0) AS limite_pen,
          COALESCE(cl.limite_credito_usd, 0) AS limite_usd,
          COALESCE(SUM(ov.total - ov.monto_pagado), 0) AS deuda_actual
        FROM clientes cl
        LEFT JOIN ordenes_venta ov
          ON ov.id_cliente = cl.id_cliente
          AND ov.moneda = ?
          AND ov.estado NOT IN ('Cancelada', 'Entregada')
          AND ov.estado_pago != 'Pagado'
        WHERE cl.id_cliente = ?
        GROUP BY cl.id_cliente`,
        [monedaFinal, id_cliente] // 3️⃣ Se pasa monedaFinal a la consulta de crédito
      );

      if (clienteInfo.success && clienteInfo.data.length > 0) {
        const cliente = clienteInfo.data[0];
        if (cliente.usar_limite_credito == 1) {
          const limite = monedaFinal === 'USD' ? parseFloat(cliente.limite_usd) : parseFloat(cliente.limite_pen);
          const deudaActual = parseFloat(cliente.deuda_actual || 0);
          if ((deudaActual + total) > limite) {
            console.warn(`Cliente ${id_cliente} excede limite de credito.`);
          }
        }
      }
    }

    const connection = await pool.getConnection();
    let idCotizacion;
    try {
      await connection.beginTransaction();
      const [result] = await connection.execute(`
      INSERT INTO cotizaciones (
        numero_cotizacion, id_cliente, id_comercial, fecha_emision, fecha_vencimiento,
        prioridad, moneda, tipo_impuesto, porcentaje_impuesto, tipo_cambio,
        plazo_pago, forma_pago, direccion_entrega, observaciones, validez_dias,
        plazo_entrega, lugar_entrega, subtotal, igv, total, estado, id_creado_por, es_muestra
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pendiente', ?, ?)
      `, [
        numeroCotizacion, id_cliente, comercialFinal, fechaEmisionFinal, fechaVencimientoCalculada,
        prioridad || 'Media', monedaFinal, tipoImpuestoFinal, porcentaje, tipoCambioFinal, // 4️⃣ Guardar monedaFinal en la BD
        plazoPagoFinal, forma_pago || null, direccion_entrega || null, observaciones || null, validezDiasFinal,
        plazo_entrega || null, lugar_entrega || null,
        subtotal, igv, total,
        comercialFinal,
        esMuestra
      ]);

idCotizacion = result.insertId;
      const values = [];
      const placeholders = detalle.map((item, index) => {
        const esProductoLibre = item.es_producto_libre ? 1 : 0;
        const cantidad = parseFloat(item.cantidad || 0);
        const precioVenta = parseFloat(item.precio_venta || 0);
        const precioBase = parseFloat(item.precio_base || 0);
        const valorVentaCalculado = cantidad * precioVenta;
        const idListaOrigen = esProductoLibre ? null : (item.id_lista_origen || null);
        const precioListaSnapshot = (item.precio_lista_snapshot === null || item.precio_lista_snapshot === undefined || item.precio_lista_snapshot === '')
          ? null
          : parseFloat(item.precio_lista_snapshot);

        values.push(
          idCotizacion,
          esProductoLibre ? null : item.id_producto,
          esProductoLibre ? null : (item.producto?.trim() || null),
          cantidad,
          precioVenta,
          precioBase,
          idListaOrigen,
          precioListaSnapshot,
          parseFloat(item.descuento_porcentaje || 0),
          index + 1,
          valorVentaCalculado,
          valorVentaCalculado,
          esProductoLibre,
          esProductoLibre ? item.codigo_producto_libre?.trim() : null,
          esProductoLibre ? item.nombre_producto_libre?.trim() : null,
          esProductoLibre ? item.unidad_medida?.trim() || null : null
        );
        return '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';
      }).join(',');

      await connection.execute(`
        INSERT INTO detalle_cotizacion (
          id_cotizacion, id_producto, descripcion, cantidad, precio_unitario, precio_base,
          id_lista_origen, precio_lista_snapshot,
          descuento_porcentaje, orden, valor_venta, subtotal,
          es_producto_libre, codigo_producto_libre, nombre_producto_libre, unidad_medida_libre
        ) VALUES ${placeholders}
      `, values);
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }

    res.status(201).json({
      success: true,
      data: {
        id_cotizacion: idCotizacion,
        numero_cotizacion: numeroCotizacion,
        fecha_vencimiento: fechaVencimientoCalculada,
        es_muestra: esMuestra
      },
      message: esMuestra ? 'Cotizacion muestra creada exitosamente' : 'Cotizacion creada exitosamente'
    });

  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, error: error.message });
  }
}

export async function updateCotizacion(req, res) {
  try {
    const { id } = req.params;
    const {
      id_cliente,
      fecha_emision,
      prioridad,
      moneda,
      tipo_impuesto,
      porcentaje_impuesto,
      tipo_cambio,
      plazo_pago,
      forma_pago,
      direccion_entrega,
      observaciones,
      id_comercial,
      validez_dias,
      plazo_entrega,
      lugar_entrega,
      detalle
    } = req.body;

    const cotizacionExistente = await executeQuery(`
      SELECT c.id_cotizacion, c.estado, c.convertida_venta, c.id_orden_venta, 
             cl.usar_limite_credito, cl.limite_credito_pen, cl.limite_credito_usd
      FROM cotizaciones c
      INNER JOIN clientes cl ON c.id_cliente = cl.id_cliente
      WHERE c.id_cotizacion = ?
    `, [id]);

    if (!cotizacionExistente.success || cotizacionExistente.data.length === 0) {
      return res.status(404).json({ success: false, error: 'Cotizacion no encontrada' });
    }

    const cotActual = cotizacionExistente.data[0];

    if (!id_cliente) return res.status(400).json({ success: false, error: 'Cliente es obligatorio' });
    if (!detalle || detalle.length === 0) return res.status(400).json({ success: false, error: 'Debe agregar al menos un producto' });
    if (!plazo_pago || plazo_pago.trim() === '') return res.status(400).json({ success: false, error: 'Plazo de pago es obligatorio' });

    const comercialFinal = id_comercial || req.user?.id_empleado;
    if (!comercialFinal) return res.status(400).json({ success: false, error: 'No se pudo determinar el comercial responsable' });

    const clienteInfoResult = await executeQuery(`
      SELECT
        cl.usar_limite_credito,
        cl.limite_credito_pen,
        cl.limite_credito_usd,
        COALESCE(SUM(ov.total - ov.monto_pagado), 0) AS deuda_actual
      FROM clientes cl
      LEFT JOIN ordenes_venta ov
        ON ov.id_cliente = cl.id_cliente
        AND ov.moneda = ?
        AND ov.estado != 'Cancelada'
        AND ov.estado_pago != 'Pagado'
      WHERE cl.id_cliente = ?
      GROUP BY cl.id_cliente
    `, [moneda, id_cliente]);

    if (!clienteInfoResult.success || clienteInfoResult.data.length === 0) {
      return res.status(404).json({ success: false, error: 'Información del nuevo cliente no encontrada' });
    }
    const clienteInfo = clienteInfoResult.data[0];

    let fechaEmisionFinal = fecha_emision;
    if (!fechaEmisionFinal) {
      const peruDate = getFechaPeru();
      const year = peruDate.getFullYear();
      const month = String(peruDate.getMonth() + 1).padStart(2, '0');
      const day = String(peruDate.getDate()).padStart(2, '0');
      fechaEmisionFinal = `${year}-${month}-${day}`;
    }

    const validezDiasFinal = parseInt(validez_dias) || 7;
    const fechaEmisionDate = new Date(fechaEmisionFinal + 'T12:00:00');
    fechaEmisionDate.setDate(fechaEmisionDate.getDate() + validezDiasFinal);
    const fechaVencimientoCalculada = fechaEmisionDate.toISOString().split('T')[0];

let tipoCambioFinal = 1.0000;
if (moneda !== 'PEN') {
  const tc = obtenerTipoCambioCache();
  tipoCambioFinal = tc.promedio || 3.765;
}

    const tipoImpuestoFinal = tipo_impuesto || 'IGV';
    let porcentaje = 18.00;

    if (['EXO', 'INA', 'EXONERADO', 'INAFECTO'].includes(tipoImpuestoFinal.toUpperCase())) {
      porcentaje = 0.00;
    } else if (porcentaje_impuesto !== null && porcentaje_impuesto !== undefined) {
      porcentaje = parseFloat(porcentaje_impuesto);
    }

    const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
    let subtotal = 0;
    let igv = 0;
    let totalComision = 0;
    let sumaComisionPorcentual = 0;

    for (const item of detalle) {
      const cantidad = parseFloat(item.cantidad || 0);
      const precioVenta = parseFloat(item.precio_venta || item.precio_unitario || 0);
      const valorVenta = cantidad * precioVenta;
      if (!isNaN(valorVenta)) {
        const lineBase = round2(valorVenta);
        subtotal += lineBase;
        igv += round2(lineBase * (porcentaje / 100));
      }

      const precioBase = parseFloat(item.precio_base || 0);
      const pctComision = parseFloat(item.porcentaje_comision || 0);
      const montoComision = precioBase * (pctComision / 100);
      totalComision += montoComision * cantidad;
      sumaComisionPorcentual += pctComision;
    }

    const porcentajeComisionPromedio = detalle.length > 0 ? sumaComisionPorcentual / detalle.length : 0;

    subtotal = round2(subtotal);
    igv = round2(igv);
    const total = round2(subtotal + igv);

    if (clienteInfo.usar_limite_credito == 1 && plazo_pago !== 'Contado') {
      const limite = moneda === 'USD' ? parseFloat(clienteInfo.limite_credito_usd || 0) : parseFloat(clienteInfo.limite_credito_pen || 0);
      const deudaActual = parseFloat(clienteInfo.deuda_actual || 0);

      if ((deudaActual + total) > limite) {
        console.warn(`Cliente ${id_cliente} excede limite de credito en edicion.`);
      }
    }

    const queries = [];

    queries.push({
      sql: `UPDATE cotizaciones 
            SET id_cliente=?, id_comercial=?, fecha_emision=?, fecha_vencimiento=?, prioridad=?, moneda=?, tipo_impuesto=?, porcentaje_impuesto=?, tipo_cambio=?, plazo_pago=?, forma_pago=?, direccion_entrega=?, observaciones=?, validez_dias=?, plazo_entrega=?, lugar_entrega=?, 
            subtotal=?, igv=?, total=?, total_comision=?, porcentaje_comision_promedio=?
            WHERE id_cotizacion=?`,
      params: [
        id_cliente, comercialFinal, fechaEmisionFinal, fechaVencimientoCalculada, prioridad || 'Media', moneda || 'PEN', tipoImpuestoFinal, porcentaje, tipoCambioFinal, plazo_pago, forma_pago || null, direccion_entrega || null, observaciones || null, validezDiasFinal, plazo_entrega || null, lugar_entrega || null,
        subtotal, igv, total, totalComision, porcentajeComisionPromedio, id
      ]
    });

    queries.push({
      sql: 'DELETE FROM detalle_cotizacion WHERE id_cotizacion = ?',
      params: [id]
    });


const detalleCotizacionValues = detalle.map((item, i) => {
      const esProductoLibre = item.es_producto_libre ? 1 : 0;
      const cantidad = parseFloat(item.cantidad || 0);
      const precioBase = parseFloat(item.precio_base || 0);
      const precioVenta = parseFloat(item.precio_venta || item.precio_unitario || 0);
      const pctComision = parseFloat(item.porcentaje_comision || 0);
      const pctDescuento = parseFloat(item.descuento_porcentaje || 0);
      const montoComision = precioBase * (pctComision / 100);
      const valorVentaCalculado = cantidad * precioVenta;
      const idListaOrigen = esProductoLibre ? null : (item.id_lista_origen || null);
      const precioListaSnapshot = (item.precio_lista_snapshot === null || item.precio_lista_snapshot === undefined || item.precio_lista_snapshot === '')
        ? null
        : parseFloat(item.precio_lista_snapshot);
      return [
        id,
        esProductoLibre ? null : item.id_producto,
        esProductoLibre ? null : ((item.descripcion || item.producto || item.nombre)?.trim() || null),
        cantidad, precioVenta, precioBase,
        idListaOrigen, precioListaSnapshot,
        pctComision, montoComision, pctDescuento, i + 1,
        valorVentaCalculado, valorVentaCalculado,
        esProductoLibre,
        esProductoLibre ? item.codigo_producto_libre?.trim() : null,
        esProductoLibre ? item.nombre_producto_libre?.trim() : null,
        esProductoLibre ? item.unidad_medida?.trim() || null : null
      ];
    });

    if (detalleCotizacionValues.length > 0) {
      queries.push({
        sql: `INSERT INTO detalle_cotizacion (
                id_cotizacion, id_producto, descripcion, cantidad, precio_unitario, precio_base,
                id_lista_origen, precio_lista_snapshot,
                porcentaje_comision, monto_comision, descuento_porcentaje, orden,
                valor_venta, subtotal,
                es_producto_libre, codigo_producto_libre, nombre_producto_libre, unidad_medida_libre
              ) VALUES ${detalleCotizacionValues.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
        params: detalleCotizacionValues.flat()
      });
    }

    const ordenVinculadaRes = await executeQuery(
      "SELECT id_orden_venta, stock_reservado FROM ordenes_venta WHERE id_cotizacion = ? AND estado != 'Cancelada' ORDER BY id_orden_venta DESC LIMIT 1",
      [id]
    );

    if (ordenVinculadaRes.success && ordenVinculadaRes.data.length > 0) {
      const idOrden = ordenVinculadaRes.data[0].id_orden_venta;
      const stockReservado = ordenVinculadaRes.data[0].stock_reservado === 1;

      const detalleAnteriorOV = stockReservado
        ? (await executeQuery('SELECT id_producto, cantidad FROM detalle_orden_venta WHERE id_orden_venta = ?', [idOrden])).data
        : [];
      const detalleOrden = detalle.filter(item => !item.es_producto_libre);
      const productIds = [...new Set([
        ...detalleAnteriorOV.map(item => item.id_producto),
        ...detalleOrden.map(item => item.id_producto)
      ].filter(Boolean))];
      let productosSinReceta = new Set();

      if (stockReservado && productIds.length > 0) {
        const productosResult = await executeQuery(
          `SELECT id_producto FROM productos WHERE requiere_receta = 0 AND id_producto IN (${productIds.map(() => '?').join(', ')})`,
          productIds
        );
        productosSinReceta = new Set(productosResult.data.map(item => Number(item.id_producto)));
      }

      queries.push({
        sql: `UPDATE ordenes_venta 
              SET id_cliente=?, fecha_emision=?, fecha_vencimiento=?, prioridad=?, moneda=?, tipo_impuesto=?, porcentaje_impuesto=?, tipo_cambio=?, plazo_pago=?, forma_pago=?, direccion_entrega=?, observaciones=?, lugar_entrega=?, 
              subtotal=?, igv=?, total=?, total_comision=?, porcentaje_comision_promedio=?
              WHERE id_orden_venta=?`,
        params: [
          id_cliente, fechaEmisionFinal, fechaVencimientoCalculada, prioridad || 'Media', moneda || 'PEN', tipoImpuestoFinal, porcentaje, tipoCambioFinal, plazo_pago, forma_pago || null, direccion_entrega || null, observaciones || null, lugar_entrega || null,
          subtotal, igv, total, totalComision, porcentajeComisionPromedio, idOrden
        ]
      });

      queries.push({
        sql: 'DELETE FROM detalle_orden_venta WHERE id_orden_venta = ?',
        params: [idOrden]
      });

      const detalleOrdenValues = detalleOrden.map((item, index) => {
        const cantidad = parseFloat(item.cantidad || 0);
        const precioBase = parseFloat(item.precio_base || 0);
        const precioVenta = parseFloat(item.precio_venta || item.precio_unitario || 0);
        const pctComision = parseFloat(item.porcentaje_comision || 0);
        const pctDescuento = parseFloat(item.descuento_porcentaje || 0);
        const montoComision = precioBase * (pctComision / 100);
        const idListaOrigen = item.id_lista_origen || null;
        const precioListaSnapshot = (item.precio_lista_snapshot === null || item.precio_lista_snapshot === undefined || item.precio_lista_snapshot === '')
          ? null
          : parseFloat(item.precio_lista_snapshot);
        return [
          idOrden,
          item.id_producto,
          (item.descripcion || item.producto || item.nombre)?.trim() || null,
          cantidad, precioVenta, precioBase, idListaOrigen, precioListaSnapshot, pctComision, montoComision, pctDescuento, stockReservado ? 1 : 0, index + 1
        ];
      });

      if (detalleOrdenValues.length > 0) {
        queries.push({
          sql: `INSERT INTO detalle_orden_venta (id_orden_venta, id_producto, descripcion, cantidad, precio_unitario, precio_base, id_lista_origen, precio_lista_snapshot, porcentaje_comision, monto_comision, descuento_porcentaje, stock_reservado, orden) VALUES ${detalleOrdenValues.map(() => '(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
          params: detalleOrdenValues.flat()
        });
      }

      if (stockReservado && productosSinReceta.size > 0) {
        const variaciones = new Map();
        for (const item of detalleAnteriorOV) {
          const productId = Number(item.id_producto);
          if (productosSinReceta.has(productId)) {
            variaciones.set(productId, (variaciones.get(productId) || 0) + parseFloat(item.cantidad || 0));
          }
        }
        for (const item of detalleOrden) {
          const productId = Number(item.id_producto);
          if (productosSinReceta.has(productId)) {
            variaciones.set(productId, (variaciones.get(productId) || 0) - parseFloat(item.cantidad || 0));
          }
        }
        const ajustes = [...variaciones.entries()].filter(([, cantidad]) => cantidad !== 0);
        if (ajustes.length > 0) {
          queries.push({
            sql: `UPDATE productos SET stock_actual = stock_actual + CASE id_producto ${ajustes.map(() => 'WHEN ? THEN ?').join(' ')} ELSE 0 END WHERE id_producto IN (${ajustes.map(() => '?').join(', ')})`,
            params: [...ajustes.flatMap(([productId, cantidad]) => [productId, cantidad]), ...ajustes.map(([productId]) => productId)]
          });
        }
      }
    }


    const txResult = await executeTransaction(queries);
    if (!txResult.success) {
      return res.status(500).json({
        success: false,
        error: txResult.error || 'Error al actualizar la cotizacion'
      });
    }

    revisarPreciosFueraDeListaCotizacion(id, { io: getIO(req), actorId: req.user?.id_empleado || null })
      .catch(error => console.error('Error al revisar precios fuera de lista (cotización):', error.message));

    res.json({
      success: true,
      message: 'Cotizacion actualizada exitosamente' + (cotActual.convertida_venta ? ' y sincronizada con Orden de Venta' : '')
    });

  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, error: error.message });
  }
}

export async function duplicarCotizacion(req, res) {
  try {
    const { id } = req.params;

    const cotizacionResult = await executeQuery(`
      SELECT * FROM cotizaciones WHERE id_cotizacion = ?
    `, [id]);

    if (!cotizacionResult.success || cotizacionResult.data.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'Cotización no encontrada'
      });
    }

    const cotizacionOriginal = cotizacionResult.data[0];

    const detalleResult = await executeQuery(`
      SELECT * FROM detalle_cotizacion WHERE id_cotizacion = ?
      ORDER BY orden
    `, [id]);

    if (!detalleResult.success) {
      return res.status(500).json({
        success: false,
        error: 'Error al obtener detalle de cotización'
      });
    }

    const peruDate = getFechaPeru();
    const year = peruDate.getFullYear();
    const month = String(peruDate.getMonth() + 1).padStart(2, '0');
    const day = String(peruDate.getDate()).padStart(2, '0');
    const fechaEmisionFinal = `${year}-${month}-${day}`;

    const validezDiasFinal = parseInt(cotizacionOriginal.validez_dias) || 7;

    const fechaEmisionDate = new Date(fechaEmisionFinal + 'T12:00:00');
    fechaEmisionDate.setDate(fechaEmisionDate.getDate() + validezDiasFinal);
    const fechaVencimientoCalculada = fechaEmisionDate.toISOString().split('T')[0];

    const ultimaResult = await executeQuery(`
      SELECT numero_cotizacion 
      FROM cotizaciones 
      ORDER BY id_cotizacion DESC 
      LIMIT 1
    `);

    let numeroSecuencia = 1;
    if (ultimaResult.success && ultimaResult.data.length > 0) {
      const match = ultimaResult.data[0].numero_cotizacion.match(/(\d+)$/);
      if (match) {
        numeroSecuencia = parseInt(match[1]) + 1;
      }
    }

    const numeroCotizacion = `COT-${getFechaPeru().getFullYear()}-${String(numeroSecuencia).padStart(4, '0')}`;

    const insertResult = await executeQuery(`
      INSERT INTO cotizaciones (
        numero_cotizacion,
        id_cliente,
        id_comercial,
        fecha_emision,
        fecha_vencimiento,
        prioridad,
        moneda,
        tipo_impuesto,
        porcentaje_impuesto,
        tipo_cambio,
        plazo_pago,
        forma_pago,
        direccion_entrega,
        observaciones,
        validez_dias,
        plazo_entrega,
        lugar_entrega,
        subtotal,
        igv,
        total,
        total_comision,
        porcentaje_comision_promedio,
        estado,
        id_creado_por
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pendiente', ?)
    `, [
      numeroCotizacion,
      cotizacionOriginal.id_cliente,
      cotizacionOriginal.id_comercial,
      fechaEmisionFinal,
      fechaVencimientoCalculada,
      cotizacionOriginal.prioridad,
      cotizacionOriginal.moneda,
      cotizacionOriginal.tipo_impuesto,
      cotizacionOriginal.porcentaje_impuesto,
      cotizacionOriginal.tipo_cambio,
      cotizacionOriginal.plazo_pago,
      cotizacionOriginal.forma_pago,
      cotizacionOriginal.direccion_entrega,
      cotizacionOriginal.observaciones,
      validezDiasFinal,
      cotizacionOriginal.plazo_entrega,
      cotizacionOriginal.lugar_entrega,
      cotizacionOriginal.subtotal,
      cotizacionOriginal.igv,
      cotizacionOriginal.total,
      cotizacionOriginal.total_comision || 0,
      cotizacionOriginal.porcentaje_comision_promedio || 0,
      req.user?.id_empleado || cotizacionOriginal.id_comercial
    ]);

    if (!insertResult.success) {
      return res.status(500).json({
        success: false,
        error: insertResult.error
      });
    }

    const idNuevaCotizacion = insertResult.data.insertId;

    for (let i = 0; i < detalleResult.data.length; i++) {
      const item = detalleResult.data[i];

      await executeQuery(`
        INSERT INTO detalle_cotizacion (
          id_cotizacion,
          id_producto,
          cantidad,
          precio_unitario,
          precio_base,
          id_lista_origen,
          precio_lista_snapshot,
          porcentaje_comision,
          monto_comision,
          descuento_porcentaje,
          orden
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        idNuevaCotizacion,
        item.id_producto,
        item.cantidad,
        item.precio_unitario,
        item.precio_base || item.precio_unitario,
        item.id_lista_origen || null,
        item.precio_lista_snapshot ?? null,
        item.porcentaje_comision || 0,
        item.monto_comision || 0,
        item.descuento_porcentaje,
        i + 1
      ]);
    }

    res.status(201).json({
      success: true,
      data: {
        id_cotizacion: idNuevaCotizacion,
        numero_cotizacion: numeroCotizacion,
        fecha_vencimiento: fechaVencimientoCalculada
      },
      message: 'Cotización duplicada exitosamente'
    });

  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
}

export async function actualizarEstadoCotizacion(req, res) {
  const connection = await pool.getConnection();
  
  try {
    const { id } = req.params;
    const { estado } = req.body;
    
    const estadosValidos = ['Pendiente', 'Enviada', 'Aprobada', 'Rechazada', 'Convertida', 'Vencida'];
    
    if (!estadosValidos.includes(estado)) {
      return res.status(400).json({
        success: false,
        error: 'Estado no válido'
      });
    }

    await connection.beginTransaction();

    const [cotizaciones] = await connection.query(`
      SELECT * FROM cotizaciones WHERE id_cotizacion = ?
    `, [id]);

    if (cotizaciones.length === 0) {
      await connection.rollback();
      return res.status(404).json({
        success: false,
        error: 'Cotización no encontrada'
      });
    }

    const cotizacion = cotizaciones[0];

    await connection.query(`
      UPDATE cotizaciones 
      SET estado = ? 
      WHERE id_cotizacion = ?
    `, [estado, id]);

    await connection.commit();

    res.json({
      success: true,
      message: `Estado actualizado a ${estado}`,
      data: {
        id_cotizacion: id,
        estado: estado,
        requiere_orden_venta: estado === 'Aprobada'
      }
    });
    
  } catch (error) {
    await connection.rollback();
    console.error('Error al actualizar estado:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  } finally {
    connection.release();
  }
}

export async function actualizarPrioridadCotizacion(req, res) {
  try {
    const { id } = req.params;
    const { prioridad } = req.body;
    
    const prioridadesValidas = ['Baja', 'Media', 'Alta', 'Urgente'];
    
    if (!prioridadesValidas.includes(prioridad)) {
      return res.status(400).json({
        success: false,
        error: 'Prioridad no válida'
      });
    }
    
    const result = await executeQuery(`
      UPDATE cotizaciones 
      SET prioridad = ? 
      WHERE id_cotizacion = ?
    `, [prioridad, id]);
    
    if (!result.success) {
      return res.status(500).json({ 
        success: false,
        error: result.error 
      });
    }
    
    res.json({
      success: true,
      message: 'Prioridad actualizada exitosamente'
    });
    
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
}

export async function getEstadisticasCotizaciones(req, res) {
  try {
    const result = await executeQuery(`
      SELECT 
        COUNT(*) AS total_cotizaciones,
        SUM(CASE WHEN estado = 'Pendiente' THEN 1 ELSE 0 END) AS pendientes,
        SUM(CASE WHEN estado = 'Enviada' THEN 1 ELSE 0 END) AS enviadas,
        SUM(CASE WHEN estado = 'Aprobada' THEN 1 ELSE 0 END) AS aprobadas,
        SUM(CASE WHEN estado = 'Rechazada' THEN 1 ELSE 0 END) AS rechazadas,
        SUM(CASE WHEN estado = 'Convertida' THEN 1 ELSE 0 END) AS convertidas,
        SUM(total) AS monto_total,
        COUNT(DISTINCT id_cliente) AS clientes_unicos,
        COUNT(DISTINCT id_comercial) AS comerciales_activos
      FROM cotizaciones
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
    console.error(error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
}

export async function descargarPDFCotizacion(req, res) {
  try {
    const { id } = req.params;

    const cotizacionResult = await executeQuery(`
      SELECT 
        c.*,
        cl.razon_social AS cliente,
        cl.ruc AS ruc_cliente,
        cl.direccion_despacho AS direccion_cliente,
        cl.telefono AS telefono_cliente,
        cl.email AS email_cliente,
        e.nombre_completo AS comercial,
        e.email AS email_comercial
      FROM cotizaciones c
      LEFT JOIN clientes cl ON c.id_cliente = cl.id_cliente
      LEFT JOIN empleados e ON c.id_comercial = e.id_empleado
      WHERE c.id_cotizacion = ?
    `, [id]);

    if (!cotizacionResult.success || cotizacionResult.data.length === 0) {
      return res.status(404).json({ success: false, error: 'Cotización no encontrada' });
    }

    await executeQuery(`
        UPDATE cotizaciones
        SET estado = 'Enviada' 
        WHERE id_cotizacion = ? 
        AND estado IN ('Borrador', 'Pendiente')
    `, [id]);

    const cotizacion = cotizacionResult.data[0];

   const detalleResult = await executeQuery(`
  SELECT
    dc.id_detalle,
    dc.cantidad,
    dc.precio_unitario,
    dc.descuento_porcentaje,
    dc.es_producto_libre,
    dc.codigo_producto_libre,
    dc.nombre_producto_libre,
    dc.unidad_medida_libre,
    (dc.cantidad * dc.precio_unitario) AS valor_venta,
    (dc.cantidad * dc.precio_unitario) AS total,
    dc.orden,
    COALESCE(p.codigo, dc.codigo_producto_libre)      AS codigo_producto,
      COALESCE(NULLIF(dc.descripcion, ''), p.nombre, dc.nombre_producto_libre) AS producto,
    COALESCE(p.unidad_medida, dc.unidad_medida_libre) AS unidad_medida
  FROM detalle_cotizacion dc
  LEFT JOIN productos p ON dc.id_producto = p.id_producto
  WHERE dc.id_cotizacion = ?
  ORDER BY dc.orden
`, [id]);

    if (!detalleResult.success) {
      return res.status(500).json({ success: false, error: 'Error al obtener detalle' });
    }

    cotizacion.detalle = detalleResult.data;

    let porcentaje = 18.00;
    if (['EXO', 'INA', 'EXONERADO', 'INAFECTO'].includes((cotizacion.tipo_impuesto || 'IGV').toUpperCase())) {
        porcentaje = 0.00;
    } else {
        porcentaje = parseFloat(cotizacion.porcentaje_impuesto || 18);
    }

    const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
    let subtotalRecalculado = 0;
    let igvRecalculado = 0;
    cotizacion.detalle.forEach(item => {
        const val = parseFloat(item.valor_venta);
        if (isNaN(val)) return;
        const lineBase = round2(val);
        subtotalRecalculado += lineBase;
        igvRecalculado += round2(lineBase * (porcentaje / 100));
    });
    subtotalRecalculado = round2(subtotalRecalculado);
    igvRecalculado = round2(igvRecalculado);
    const totalRecalculado = round2(subtotalRecalculado + igvRecalculado);

    cotizacion.subtotal = subtotalRecalculado;
    cotizacion.igv = igvRecalculado;
    cotizacion.total = totalRecalculado;

    const { generarCotizacionPDF } = await import('../utils/pdfGenerators/cotizacionPDF.js');
    const pdfBuffer = await generarCotizacionPDF(cotizacion);

    const clienteSanitizado = (cotizacion.cliente || 'CLIENTE')
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9\s]/g, "").trim().replace(/\s+/g, "_").toUpperCase();

    const nroCot = cotizacion.numero_cotizacion || id;
    const nombreArchivo = `${clienteSanitizado}_${nroCot}.pdf`;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${nombreArchivo}"`);
    res.setHeader('Content-Length', pdfBuffer.length);
    res.send(pdfBuffer);

  } catch (error) {
    console.error('Error en descargarPDFCotizacion:', error);
    res.status(500).json({ success: false, error: error.message });
  }
}
export async function agregarDireccionClienteDesdeCotizacion(req, res) {
  try {
    const { id_cliente, direccion, ubigeo, referencia } = req.body;

    if (!id_cliente) {
      return res.status(400).json({ 
        success: false, 
        error: 'El ID del cliente es obligatorio' 
      });
    }

    if (!direccion || direccion.trim() === '') {
      return res.status(400).json({ 
        success: false, 
        error: 'La dirección es requerida' 
      });
    }


    if (!/^\d{6}$/.test(String(ubigeo || '').trim())) {
      return res.status(400).json({
        success: false,
        error: 'El ubigeo es obligatorio y debe tener 6 dígitos'
      });
    }

    const clienteCheck = await executeQuery(
      'SELECT id_cliente FROM clientes WHERE id_cliente = ?',
      [id_cliente]
    );

    if (clienteCheck.data.length === 0) {
      return res.status(404).json({ 
        success: false, 
        error: 'Cliente no encontrado' 
      });
    }

    const result = await executeQuery(
      `INSERT INTO clientes_direcciones (
        id_cliente, 
        direccion, 
        ubigeo,
        referencia, 
        es_principal, 
        estado
      ) VALUES (?, ?, ?, ?, 0, 'Activo')`,
      [id_cliente, direccion, String(ubigeo).trim(), referencia || null]
    );

    if (!result.success) {
      return res.status(500).json({ 
        success: false, 
        error: result.error 
      });
    }

    res.status(201).json({
      success: true,
      message: 'Dirección agregada exitosamente',
      data: {
        id_direccion: result.data.insertId,
        id_cliente: id_cliente,
        direccion: direccion,
        ubigeo: String(ubigeo).trim(),
        referencia: referencia || null
      }
    });

  } catch (error) {
    console.error('Error al agregar dirección desde cotización:', error);
    res.status(500).json({ 
      success: false, 
      error: error.message 
    });
  }
}

export async function getNavegacionCotizacion(req, res) {
  try {
    const { id } = req.params;
    
    const result = await executeQuery(`
      SELECT 
        c.id_cotizacion,
        c.numero_cotizacion
      FROM cotizaciones c
      ORDER BY c.fecha_creacion DESC, c.id_cotizacion DESC
    `);
    
    if (!result.success) {
      return res.status(500).json({ 
        success: false, 
        error: result.error 
      });
    }
    
    const lista = result.data;
    const currentIndex = lista.findIndex(c => String(c.id_cotizacion) === String(id));
    
    if (currentIndex === -1) {
      return res.status(404).json({
        success: false,
        error: 'Cotización no encontrada'
      });
    }
    
    res.json({
      success: true,
      data: {
        prev: currentIndex > 0 ? lista[currentIndex - 1].id_cotizacion : null,
        next: currentIndex < lista.length - 1 ? lista[currentIndex + 1].id_cotizacion : null,
        current: currentIndex + 1,
        total: lista.length
      }
    });
    
  } catch (error) {
    console.error(error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
}

export async function rectificarCantidadCotizacion(req, res) {
  try {
    const { id } = req.params;
    const { id_producto, nueva_cantidad, motivo } = req.body;
    
    if (!id_producto || nueva_cantidad === undefined || nueva_cantidad < 0) {
        return res.status(400).json({ success: false, error: 'Datos incompletos' });
    }

    const cotResult = await executeQuery('SELECT * FROM cotizaciones WHERE id_cotizacion = ?', [id]);
    if (cotResult.data.length === 0) return res.status(404).json({ success: false, error: 'Cotización no encontrada' });
    const cotizacion = cotResult.data[0];

    const detResult = await executeQuery('SELECT * FROM detalle_cotizacion WHERE id_cotizacion = ? AND id_producto = ?', [id, id_producto]);
    if (detResult.data.length === 0) return res.status(404).json({ success: false, error: 'Producto no en cotización' });
    
    const itemDetalle = detResult.data[0];
    const cantidadAnterior = parseFloat(itemDetalle.cantidad);
    const cantidadNueva = parseFloat(nueva_cantidad);
    const diferencia = cantidadNueva - cantidadAnterior;

    if (diferencia === 0) return res.json({ success: true, message: 'Sin cambios' });

    const queries = [];

    queries.push({
        sql: 'UPDATE detalle_cotizacion SET cantidad = ? WHERE id_detalle = ?',
        params: [cantidadNueva, itemDetalle.id_detalle]
    });

    queries.push({
        sql: `UPDATE cotizaciones c
              SET 
                subtotal = (SELECT SUM(cantidad * precio_unitario) FROM detalle_cotizacion WHERE id_cotizacion = c.id_cotizacion),
                igv = (SELECT SUM(cantidad * precio_unitario) FROM detalle_cotizacion WHERE id_cotizacion = c.id_cotizacion) *
                      (CASE WHEN tipo_impuesto IN ('EXO', 'INA', 'EXONERADO', 'INAFECTO') THEN 0 ELSE (COALESCE(porcentaje_impuesto,18)/100) END),
                total = (SELECT SUM(cantidad * precio_unitario) FROM detalle_cotizacion WHERE id_cotizacion = c.id_cotizacion) *
                        (CASE WHEN tipo_impuesto IN ('EXO', 'INA', 'EXONERADO', 'INAFECTO') THEN 1 ELSE (1 + COALESCE(porcentaje_impuesto,18)/100) END),
                observaciones = CONCAT(COALESCE(observaciones, ""), " [Rect: Prod ", ?, " ", ?, "->", ?, "]")
              WHERE c.id_cotizacion = ?`,
        params: [id_producto, cantidadAnterior, cantidadNueva, id]
    });

    if (cotizacion.convertida_venta === 1 && cotizacion.id_orden_venta) {
        const idOrden = cotizacion.id_orden_venta;
        
        if (diferencia > 0) {
            const prodCheck = await executeQuery('SELECT stock_actual, requiere_receta FROM productos WHERE id_producto = ?', [id_producto]);
            if (prodCheck.data.length > 0 && prodCheck.data[0].requiere_receta === 0) {
                if (parseFloat(prodCheck.data[0].stock_actual) < diferencia) {
                    return res.status(400).json({ success: false, error: 'Stock insuficiente para reflejar el cambio en la Orden de Venta vinculada' });
                }
                queries.push({ sql: 'UPDATE productos SET stock_actual = stock_actual - ? WHERE id_producto = ?', params: [diferencia, id_producto] });
            }
        } else {
            const prodCheck = await executeQuery('SELECT requiere_receta FROM productos WHERE id_producto = ?', [id_producto]);
            if (prodCheck.data.length > 0 && prodCheck.data[0].requiere_receta === 0) {
                queries.push({ sql: 'UPDATE productos SET stock_actual = stock_actual + ? WHERE id_producto = ?', params: [Math.abs(diferencia), id_producto] });
            }
        }

        const ordenCheck = await executeQuery('SELECT estado, numero_orden, porcentaje_impuesto FROM ordenes_venta WHERE id_orden_venta = ?', [idOrden]);
        const ordenData = ordenCheck.data[0];

        let sqlUpdateOV = 'UPDATE detalle_orden_venta SET cantidad = ? WHERE id_orden_venta = ? AND id_producto = ?';
        let paramsUpdateOV = [cantidadNueva, idOrden, id_producto];

        if (['Despachada', 'Entregada'].includes(ordenData.estado)) {
            sqlUpdateOV = 'UPDATE detalle_orden_venta SET cantidad = ?, cantidad_despachada = ? WHERE id_orden_venta = ? AND id_producto = ?';
            paramsUpdateOV = [cantidadNueva, cantidadNueva, idOrden, id_producto];
        } else if (ordenData.estado === 'Despacho Parcial') {
            sqlUpdateOV = 'UPDATE detalle_orden_venta SET cantidad = ?, cantidad_despachada = IF(cantidad_despachada > 0, ?, cantidad_despachada) WHERE id_orden_venta = ? AND id_producto = ?';
            paramsUpdateOV = [cantidadNueva, cantidadNueva, idOrden, id_producto];
        }
        queries.push({ sql: sqlUpdateOV, params: paramsUpdateOV });

        queries.push({
            sql: `UPDATE ordenes_venta ov
                  SET 
                    subtotal = (SELECT SUM(cantidad * precio_unitario) FROM detalle_orden_venta WHERE id_orden_venta = ov.id_orden_venta),
                    igv = (SELECT SUM(cantidad * precio_unitario) FROM detalle_orden_venta WHERE id_orden_venta = ov.id_orden_venta) *
                          (CASE WHEN tipo_impuesto IN ('EXO', 'INA', 'EXONERADO', 'INAFECTO') THEN 0 ELSE (COALESCE(porcentaje_impuesto,18)/100) END),
                    total = (SELECT SUM(cantidad * precio_unitario) FROM detalle_orden_venta WHERE id_orden_venta = ov.id_orden_venta) *
                            (CASE WHEN tipo_impuesto IN ('EXO', 'INA', 'EXONERADO', 'INAFECTO') THEN 1 ELSE (1 + COALESCE(porcentaje_impuesto,18)/100) END)
                  WHERE ov.id_orden_venta = ?`,
            params: [idOrden]
        });

        if (['Despachada', 'Entregada', 'Despacho Parcial'].includes(ordenData.estado)) {
             const salidaRes = await executeQuery('SELECT id_salida FROM salidas WHERE observaciones LIKE ? AND estado = "Activo" ORDER BY id_salida DESC LIMIT 1', [`%${ordenData.numero_orden}%`]);
             if (salidaRes.data.length > 0) {
                 const idSalida = salidaRes.data[0].id_salida;
                 
                 queries.push({
                     sql: 'UPDATE detalle_salidas SET cantidad = ? WHERE id_salida = ? AND id_producto = ?',
                     params: [cantidadNueva, idSalida, id_producto]
                 });
                 
                 queries.push({
                    sql: `UPDATE salidas s SET 
                            total_costo = (SELECT COALESCE(SUM(cantidad * costo_unitario), 0) FROM detalle_salidas WHERE id_salida = s.id_salida),
                            total_precio = (SELECT COALESCE(SUM(cantidad * precio_unitario), 0) FROM detalle_salidas WHERE id_salida = s.id_salida)
                          WHERE s.id_salida = ?`,
                    params: [idSalida]
                });
             }
        }
    }

    await executeTransaction(queries);
    res.json({ success: true, message: 'Cotización (y Orden vinculada) rectificada correctamente' });

  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, error: error.message });
  }
}
