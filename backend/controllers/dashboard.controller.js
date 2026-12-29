import { executeQuery } from '../config/database.js';
import {
  obtenerTipoCambioCache,
  actualizarTipoCambio
} from '../services/tipo-cambio.service.js';


const IMPORTE_LINEA = 'COALESCE(dov.subtotal, dov.cantidad * dov.precio_unitario, 0)';

const EXPRESION_DESPACHADA_REAL = `
  CASE
    WHEN ov.estado IN ('Despachada', 'Entregada') THEN COALESCE(dov.cantidad, 0)
    WHEN COALESCE(dov.cantidad_despachada, 0) > 0 THEN LEAST(COALESCE(dov.cantidad, 0), COALESCE(dov.cantidad_despachada, 0))
    ELSE LEAST(
      COALESCE(dov.cantidad, 0),
      COALESCE((
        SELECT SUM(ds.cantidad)
        FROM salidas s
        INNER JOIN detalle_salidas ds ON ds.id_salida = s.id_salida
        WHERE s.id_orden_venta = ov.id_orden_venta
          AND ds.id_producto = dov.id_producto
          AND s.estado != 'Anulado'
      ), 0)
    )
  END
`;


export const obtenerTipoCambioActual = async (req, res) => {
  try {
    const tipoCambio = obtenerTipoCambioCache();
    res.json({ success: true, data: tipoCambio });
  } catch (error) {
    console.error('Error al obtener tipo de cambio:', error);
    res.status(500).json({ error: 'Error al obtener tipo de cambio', details: error.message });
  }
};

export const actualizarTipoCambioManual = async (req, res) => {
  try {
    const { currency = 'USD', date = null } = req.query;
    const tipoCambio = await actualizarTipoCambio(currency, date);
    if (tipoCambio.valido) {
      res.json({ success: true, data: tipoCambio, message: 'Tipo de cambio actualizado correctamente' });
    } else {
      res.status(400).json({ success: false, error: tipoCambio.error || 'No se pudo obtener el tipo de cambio' });
    }
  } catch (error) {
    console.error('Error al actualizar tipo de cambio:', error);
    res.status(500).json({ error: 'Error al actualizar tipo de cambio' });
  }
};

export const obtenerResumenGeneral = async (req, res) => {
  try {
    const { fecha_inicio, fecha_fin } = req.query;
    const tipoCambio = obtenerTipoCambioCache();

    let whereDateOV = '';
    let whereDateSalidas = '';
    let paramsDate = [];

    if (fecha_inicio && fecha_fin) {
      whereDateOV = ' AND ov.fecha_emision BETWEEN ? AND ?';
      whereDateSalidas = ' AND fecha_movimiento BETWEEN ? AND ?';
      paramsDate = [fecha_inicio, fecha_fin];
    }

    const ventasPeriodoResult = await executeQuery(
      `SELECT
        SUM(CASE WHEN moneda = 'PEN' THEN total ELSE 0 END) AS ventas_pen,
        SUM(CASE WHEN moneda = 'USD' THEN total ELSE 0 END) AS ventas_usd,
        COUNT(*) AS total_ordenes
       FROM ordenes_venta ov
       WHERE estado != 'Cancelada' ${whereDateOV}`,
      paramsDate
    );

    const costosPeriodoResult = await executeQuery(
      `SELECT
        SUM(CASE WHEN moneda = 'PEN' THEN total_precio ELSE 0 END) AS costos_pen,
        SUM(CASE WHEN moneda = 'USD' THEN total_precio ELSE 0 END) AS costos_usd
       FROM salidas s
       WHERE estado = 'Activo' ${whereDateSalidas}`,
      paramsDate
    );

    const productosActivosResult = await executeQuery(
      'SELECT COUNT(*) AS total_productos FROM productos WHERE estado = ?',
      ['Activo']
    );

    const empleadosResult = await executeQuery(
      'SELECT COUNT(*) AS total_empleados FROM empleados WHERE estado = ?',
      ['Activo']
    );

    const ordenesResult = await executeQuery(
      `SELECT COUNT(*) AS ordenes_activas
       FROM ordenes_produccion
       WHERE estado IN ('Pendiente', 'En Proceso', 'En Pausa')`
    );

    const stockBajoResult = await executeQuery(
      `SELECT COUNT(*) AS productos_stock_bajo
       FROM productos
       WHERE estado = 'Activo'
       AND stock_actual > 0
       AND stock_actual <= stock_minimo`
    );

    const topProductosResult = await executeQuery(
      `SELECT
        p.id_producto,
        p.nombre,
        p.codigo,
        ti.nombre AS tipo_inventario,
        SUM(ds.cantidad) AS total_cantidad,
        SUM(CASE WHEN s.moneda = 'PEN' THEN ds.cantidad * ds.precio_unitario ELSE 0 END) AS valor_pen,
        SUM(CASE WHEN s.moneda = 'USD' THEN ds.cantidad * ds.precio_unitario ELSE 0 END) AS valor_usd
       FROM detalle_salidas ds
       INNER JOIN salidas s ON ds.id_salida = s.id_salida
       INNER JOIN productos p ON ds.id_producto = p.id_producto
       INNER JOIN tipos_inventario ti ON p.id_tipo_inventario = ti.id_tipo_inventario
       WHERE s.estado = 'Activo' ${whereDateSalidas}
       GROUP BY p.id_producto, p.nombre, p.codigo, ti.nombre
       ORDER BY total_cantidad DESC
       LIMIT 10`,
      paramsDate
    );

    const topClientesResult = await executeQuery(
      `SELECT
        c.id_cliente,
        c.razon_social,
        COUNT(ov.id_orden_venta) AS total_ordenes,
        SUM(CASE WHEN ov.moneda = 'PEN' THEN ov.total ELSE 0 END) AS monto_pen,
        SUM(CASE WHEN ov.moneda = 'USD' THEN ov.total ELSE 0 END) AS monto_usd
       FROM ordenes_venta ov
       INNER JOIN clientes c ON ov.id_cliente = c.id_cliente
       WHERE ov.estado != 'Cancelada' ${whereDateOV}
       GROUP BY c.id_cliente, c.razon_social
       ORDER BY monto_pen DESC, monto_usd DESC
       LIMIT 10`,
      paramsDate
    );

    const valoracionPorTipoResult = await executeQuery(
      `SELECT
        ti.id_tipo_inventario,
        ti.nombre AS tipo_inventario,
        COUNT(p.id_producto) AS total_productos,
        COALESCE(SUM(p.stock_actual), 0) AS stock_total,
        COALESCE(SUM(p.stock_actual * p.costo_unitario_promedio), 0) AS valor_almacen_pen
       FROM tipos_inventario ti
       LEFT JOIN productos p ON ti.id_tipo_inventario = p.id_tipo_inventario AND p.estado = 'Activo'
       WHERE ti.estado = 'Activo'
       GROUP BY ti.id_tipo_inventario, ti.nombre
       ORDER BY ti.nombre ASC`
    );

    res.json({
      success: true,
      periodo: { inicio: fecha_inicio, fin: fecha_fin },
      resumen_ventas: {
        pen: parseFloat(ventasPeriodoResult.data?.[0]?.ventas_pen || 0),
        usd: parseFloat(ventasPeriodoResult.data?.[0]?.ventas_usd || 0),
        cantidad: ventasPeriodoResult.data?.[0]?.total_ordenes || 0
      },
      resumen_costos: {
        pen: parseFloat(costosPeriodoResult.data?.[0]?.costos_pen || 0),
        usd: parseFloat(costosPeriodoResult.data?.[0]?.costos_usd || 0)
      },
      total_productos: productosActivosResult.data?.[0]?.total_productos || 0,
      total_empleados: empleadosResult.data?.[0]?.total_empleados || 0,
      ordenes_activas: ordenesResult.data?.[0]?.ordenes_activas || 0,
      productos_stock_bajo: stockBajoResult.data?.[0]?.productos_stock_bajo || 0,
      top_productos: (topProductosResult.data || []).map((p) => ({
        ...p,
        total_cantidad: parseFloat(p.total_cantidad || 0),
        valor_pen: parseFloat(p.valor_pen || 0),
        valor_usd: parseFloat(p.valor_usd || 0)
      })),
      top_clientes: (topClientesResult.data || []).map((c) => ({
        ...c,
        monto_pen: parseFloat(c.monto_pen || 0),
        monto_usd: parseFloat(c.monto_usd || 0)
      })),
      valoracion_stock: (valoracionPorTipoResult.data || []).map((tipo) => ({
        ...tipo,
        stock_total: parseFloat(tipo.stock_total || 0),
        valor_pen: parseFloat(tipo.valor_almacen_pen || 0)
      })),
      tipo_cambio: tipoCambio.valido ? tipoCambio : null
    });
  } catch (error) {
    console.error('Error al obtener resumen general:', error);
    res.status(500).json({ success: false, error: error.message });
  }
};

export const obtenerInventarioValorizado = async (req, res) => {
  try {
    const { id_tipo_inventario, stock_bajo } = req.query;
    let query = `
      SELECT p.id_producto, p.codigo, p.nombre, ti.nombre AS tipo_inventario,
        p.unidad_medida, p.stock_actual, p.stock_minimo, p.stock_maximo,
        p.costo_unitario_promedio, p.precio_venta, p.requiere_receta,
        (p.stock_actual * p.costo_unitario_promedio) AS valor_inventario
      FROM productos p
      INNER JOIN tipos_inventario ti ON p.id_tipo_inventario = ti.id_tipo_inventario
      WHERE p.estado = 'Activo'
    `;
    const params = [];
    if (id_tipo_inventario) {
      query += ' AND p.id_tipo_inventario = ?';
      params.push(id_tipo_inventario);
    }
    if (stock_bajo === 'true') {
      query += ' AND p.stock_actual <= p.stock_minimo AND p.stock_actual > 0';
    }
    query += ' ORDER BY ti.nombre, p.nombre';
    const result = await executeQuery(query, params);
    res.json({ productos: result.data || [], total: (result.data || []).length });
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener inventario valorizado', details: error.message });
  }
};

export const obtenerProductosConCosto = async (req, res) => {
  try {
    const result = await executeQuery(`
      SELECT p.id_producto, p.codigo, p.nombre, ti.nombre AS tipo_inventario,
        p.unidad_medida, p.stock_actual, p.stock_minimo, p.stock_maximo,
        p.costo_unitario_promedio, (p.stock_actual * p.costo_unitario_promedio) AS valor_inventario
      FROM productos p
      INNER JOIN tipos_inventario ti ON p.id_tipo_inventario = ti.id_tipo_inventario
      WHERE p.estado = 'Activo'
      ORDER BY p.nombre ASC
    `);
    res.json({ productos: result.data || [], total: (result.data || []).length });
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener productos con costo', details: error.message });
  }
};

export const obtenerEstadisticasMovimientos = async (req, res) => {
  try {
    const { fecha_inicio, fecha_fin } = req.query;
    const tipoCambio = obtenerTipoCambioCache();
    let whereClause = 'WHERE 1=1';
    const params = [];
    if (fecha_inicio) {
      whereClause += ' AND DATE(fecha_movimiento) >= ?';
      params.push(fecha_inicio);
    }
    if (fecha_fin) {
      whereClause += ' AND DATE(fecha_movimiento) <= ?';
      params.push(fecha_fin);
    }

    const entradasResult = await executeQuery(
      `SELECT COUNT(*) AS total_entradas,
        COALESCE(SUM(CASE WHEN moneda = 'PEN' THEN total_costo ELSE 0 END), 0) AS valor_entradas_pen,
        COALESCE(SUM(CASE WHEN moneda = 'USD' THEN total_costo ELSE 0 END), 0) AS valor_entradas_usd
       FROM entradas ${whereClause} AND estado = 'Activo'`,
      params
    );
    const salidasResult = await executeQuery(
      `SELECT COUNT(*) AS total_salidas,
        COALESCE(SUM(CASE WHEN moneda = 'PEN' THEN total_precio ELSE 0 END), 0) AS valor_salidas_pen,
        COALESCE(SUM(CASE WHEN moneda = 'USD' THEN total_precio ELSE 0 END), 0) AS valor_salidas_usd
       FROM salidas ${whereClause} AND estado = 'Activo'`,
      params
    );

    res.json({
      entradas: entradasResult.data?.[0] || {},
      salidas: salidasResult.data?.[0] || {},
      tipo_cambio: tipoCambio.valido ? tipoCambio : null
    });
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener estadísticas', details: error.message });
  }
};

export const obtenerTopProductos = async (req, res) => {
  try {
    const limit = parseInt(req.query.limit, 10) || 10;
    const result = await executeQuery(`
      SELECT p.codigo, p.nombre, ti.nombre AS tipo_inventario,
        p.stock_actual, p.costo_unitario_promedio,
        (p.stock_actual * p.costo_unitario_promedio) AS valor_inventario
      FROM productos p
      INNER JOIN tipos_inventario ti ON p.id_tipo_inventario = ti.id_tipo_inventario
      WHERE p.estado = 'Activo' AND p.stock_actual > 0
      ORDER BY valor_inventario DESC LIMIT ${limit}
    `);
    res.json({ productos: result.data || [], total: (result.data || []).length });
  } catch (error) {
    res.status(500).json({ error: 'Error al obtener top productos', details: error.message });
  }
};

export const obtenerProduccionFinalizada = async (req, res) => {
  try {
    const { fecha_inicio, fecha_fin } = req.query;
    const limit = parseInt(req.query.limit, 10) || 10;
    let whereDate = '';
    const params = [];
    if (fecha_inicio && fecha_fin) {
      whereDate = ' AND (DATE(op.fecha_fin) BETWEEN ? AND ? OR DATE(op.fecha_inicio) BETWEEN ? AND ?)';
      params.push(fecha_inicio, fecha_fin, fecha_inicio, fecha_fin);
    }
    const result = await executeQuery(
      `SELECT
        p.nombre AS producto,
        p.codigo,
        COUNT(op.id_orden) AS total_ordenes,
        SUM(COALESCE(op.cantidad_producida, op.cantidad_unidades_producida, 0)) AS cantidad_total,
        COALESCE(
          GROUP_CONCAT(DISTINCT NULLIF(TRIM(op.maquinista), '') ORDER BY op.maquinista SEPARATOR ', '),
          'Sin asignar'
        ) AS desglose_supervisores
       FROM ordenes_produccion op
       JOIN productos p ON op.id_producto_terminado = p.id_producto
       WHERE op.estado = 'Finalizada' ${whereDate}
       GROUP BY p.id_producto, p.nombre, p.codigo
       ORDER BY total_ordenes DESC
       LIMIT ${limit}`,
      params
    );

    if (!result.success) {
      return res.status(500).json({ success: false, error: result.error });
    }

    res.json({
      success: true,
      data: (result.data || []).map((item) => ({
        ...item,
        total_ordenes: parseInt(item.total_ordenes, 10) || 0,
        cantidad_total: parseFloat(item.cantidad_total) || 0
      }))
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const obtenerClientesDashboard = async (req, res) => {
  try {
    const result = await executeQuery('SELECT id_cliente, razon_social FROM clientes ORDER BY razon_social ASC');
    res.json({ success: true, data: result.data || [] });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

export const obtenerVentasPorCliente = async (req, res) => {
  try {
    const {
      id_cliente,
      id_producto,
      id_productos,
      fecha_inicio,
      fecha_fin,
      tipo_fecha = 'rango',
      cantidad_min,
      cantidad_max,
      moneda,
      agrupacion = 'detalle'
    } = req.query;

    let whereClause = `WHERE ov.estado != 'Cancelada'`;
    const params = [];

    if (id_cliente && id_cliente !== 'TODOS') {
      whereClause += ' AND ov.id_cliente = ?';
      params.push(id_cliente);
    }

    const rawProductos = id_productos ?? id_producto;
    const productosIds = Array.isArray(rawProductos)
      ? rawProductos.filter((v) => v && v !== 'TODOS')
      : typeof rawProductos === 'string' && rawProductos.trim() !== '' && rawProductos !== 'TODOS'
        ? rawProductos.split(',').map((v) => v.trim()).filter(Boolean)
        : [];

    if (productosIds.length > 0) {
      const placeholders = productosIds.map(() => '?').join(', ');
      whereClause += ` AND dov.id_producto IN (${placeholders})`;
      params.push(...productosIds);
    }

    if (moneda && moneda !== 'TODAS') {
      whereClause += ' AND ov.moneda = ?';
      params.push(moneda);
    }

    if (tipo_fecha === 'dia' && fecha_inicio) {
      whereClause += ' AND DATE(ov.fecha_emision) = ?';
      params.push(fecha_inicio);
    } else if (tipo_fecha === 'semana' && fecha_inicio) {
      whereClause += ' AND YEARWEEK(ov.fecha_emision, 1) = YEARWEEK(?, 1)';
      params.push(fecha_inicio);
    } else if (tipo_fecha === 'mes' && fecha_inicio) {
      whereClause += ' AND DATE_FORMAT(ov.fecha_emision, "%Y-%m") = ?';
      params.push(fecha_inicio.slice(0, 7));
    } else if (tipo_fecha === 'anio' && fecha_inicio) {
      whereClause += ' AND YEAR(ov.fecha_emision) = ?';
      params.push(fecha_inicio.slice(0, 4));
    } else if (fecha_inicio && fecha_fin) {
      whereClause += ' AND DATE(ov.fecha_emision) BETWEEN ? AND ?';
      params.push(fecha_inicio, fecha_fin);
    }

    const esAgrupado = agrupacion === 'producto' || agrupacion === 'periodo' || agrupacion === 'orden';
    const havingParts = [];
    const havingParams = [];

    if (cantidad_min !== undefined && cantidad_min !== '') {
      havingParts.push(!esAgrupado ? 'dov.cantidad >= ?' : 'SUM(dov.cantidad) >= ?');
      havingParams.push(Number(cantidad_min));
    }
    if (cantidad_max !== undefined && cantidad_max !== '') {
      havingParts.push(!esAgrupado ? 'dov.cantidad <= ?' : 'SUM(dov.cantidad) <= ?');
      havingParams.push(Number(cantidad_max));
    }

    let query = '';
    let queryParams = [];

    if (agrupacion === 'orden') {
      query = `
        SELECT
          DATE_FORMAT(ov.fecha_emision, '%Y-%m-%d') AS fecha,
          COALESCE(NULLIF(TRIM(ov.numero_orden), ''), CAST(ov.id_orden_venta AS CHAR)) AS nro_orden,
          ov.orden_compra_cliente AS orden_compra,
          ov.estado AS estado_ov,
          c.id_cliente,
          c.razon_social AS cliente,
          p.id_producto,
          p.codigo,
          p.nombre AS producto,
          COALESCE(p.unidad_medida, dov.unidad_medida_libre, 'UND') AS unidad,
          SUM(COALESCE(dov.cantidad, 0)) AS cantidad,
          SUM(${EXPRESION_DESPACHADA_REAL}) AS cantidad_despachada,
          GREATEST(SUM(COALESCE(dov.cantidad, 0)) - SUM(${EXPRESION_DESPACHADA_REAL}), 0) AS saldo_pendiente,
          CASE
            WHEN MAX(ov.estado) IN ('Despachada', 'Entregada') THEN MAX(ov.estado)
            WHEN SUM(${EXPRESION_DESPACHADA_REAL}) >= SUM(COALESCE(dov.cantidad, 0)) AND SUM(COALESCE(dov.cantidad, 0)) > 0 THEN 'Despachada'
            WHEN SUM(${EXPRESION_DESPACHADA_REAL}) > 0 THEN 'Despacho Parcial'
            ELSE COALESCE(MAX(ov.estado), 'En Espera')
          END AS estado_despacho,
          CASE WHEN SUM(COALESCE(dov.cantidad, 0)) > 0
            THEN SUM(${IMPORTE_LINEA}) / SUM(COALESCE(dov.cantidad, 0))
            ELSE 0
          END AS precio_unitario,
          COALESCE(ov.moneda, 'PEN') AS moneda,
          SUM(${IMPORTE_LINEA}) AS total
        FROM ordenes_venta ov
        INNER JOIN clientes c ON ov.id_cliente = c.id_cliente
        INNER JOIN detalle_orden_venta dov ON ov.id_orden_venta = dov.id_orden_venta
        LEFT JOIN productos p ON dov.id_producto = p.id_producto
        ${whereClause}
        GROUP BY
          ov.id_orden_venta, ov.numero_orden, ov.orden_compra_cliente, ov.estado, ov.fecha_emision,
          c.id_cliente, c.razon_social,
          p.id_producto, p.codigo, p.nombre, p.unidad_medida, dov.unidad_medida_libre,
          ov.moneda
        ${havingParts.length ? `HAVING ${havingParts.join(' AND ')}` : ''}
        ORDER BY ov.fecha_emision DESC, ov.id_orden_venta DESC
      `;
      queryParams = [...params, ...havingParams];
    } else if (agrupacion === 'producto') {
      query = `
        SELECT
          MIN(DATE_FORMAT(ov.fecha_emision, '%Y-%m-%d')) AS fecha,
          COUNT(DISTINCT ov.id_orden_venta) AS nro_orden,
          GROUP_CONCAT(DISTINCT ov.estado ORDER BY ov.estado SEPARATOR ', ') AS estado_ov,
          c.id_cliente,
          c.razon_social AS cliente,
          p.id_producto,
          p.codigo,
          p.nombre AS producto,
          COALESCE(p.unidad_medida, dov.unidad_medida_libre, 'UND') AS unidad,
          SUM(COALESCE(dov.cantidad, 0)) AS cantidad,
          SUM(${EXPRESION_DESPACHADA_REAL}) AS cantidad_despachada,
          GREATEST(SUM(COALESCE(dov.cantidad, 0)) - SUM(${EXPRESION_DESPACHADA_REAL}), 0) AS saldo_pendiente,
          CASE
            WHEN SUM(COALESCE(dov.cantidad, 0)) <= 0 THEN 'En Espera'
            WHEN SUM(${EXPRESION_DESPACHADA_REAL}) >= SUM(COALESCE(dov.cantidad, 0)) THEN 'Despachada'
            WHEN SUM(${EXPRESION_DESPACHADA_REAL}) > 0 THEN 'Despacho Parcial'
            ELSE 'En Espera'
          END AS estado_despacho,
          CASE WHEN SUM(COALESCE(dov.cantidad, 0)) > 0
            THEN SUM(${IMPORTE_LINEA}) / SUM(COALESCE(dov.cantidad, 0))
            ELSE AVG(dov.precio_unitario)
          END AS precio_unitario,
          COALESCE(ov.moneda, 'PEN') AS moneda,
          SUM(${IMPORTE_LINEA}) AS total
        FROM ordenes_venta ov
        INNER JOIN clientes c ON ov.id_cliente = c.id_cliente
        INNER JOIN detalle_orden_venta dov ON ov.id_orden_venta = dov.id_orden_venta
        LEFT JOIN productos p ON dov.id_producto = p.id_producto
        ${whereClause}
        GROUP BY
          c.id_cliente, c.razon_social,
          p.id_producto, p.codigo, p.nombre, p.unidad_medida, dov.unidad_medida_libre,
          ov.moneda
        ${havingParts.length ? `HAVING ${havingParts.join(' AND ')}` : ''}
        ORDER BY cantidad DESC
      `;
      queryParams = [...params, ...havingParams];
    } else {
      const whereCant = havingParts.length ? ` AND ${havingParts.join(' AND ')}` : '';
      query = `
        SELECT
          DATE_FORMAT(ov.fecha_emision, '%Y-%m-%d') AS fecha,
          COALESCE(NULLIF(TRIM(ov.numero_orden), ''), CAST(ov.id_orden_venta AS CHAR)) AS nro_orden,
          ov.orden_compra_cliente AS orden_compra,
          ov.estado AS estado_ov,
          c.id_cliente,
          c.razon_social AS cliente,
          p.id_producto,
          p.codigo,
          p.nombre AS producto,
          COALESCE(p.unidad_medida, dov.unidad_medida_libre, 'UND') AS unidad,
          COALESCE(dov.cantidad, 0) AS cantidad,
          ${EXPRESION_DESPACHADA_REAL} AS cantidad_despachada,
          GREATEST(COALESCE(dov.cantidad, 0) - (${EXPRESION_DESPACHADA_REAL}), 0) AS saldo_pendiente,
          CASE
            WHEN ov.estado IN ('Despachada', 'Entregada') THEN ov.estado
            WHEN (${EXPRESION_DESPACHADA_REAL}) >= COALESCE(dov.cantidad, 0) AND COALESCE(dov.cantidad, 0) > 0 THEN 'Despachada'
            WHEN (${EXPRESION_DESPACHADA_REAL}) > 0 THEN 'Despacho Parcial'
            ELSE ov.estado
          END AS estado_despacho,
          COALESCE(dov.precio_unitario, 0) AS precio_unitario,
          COALESCE(ov.moneda, 'PEN') AS moneda,
          ${IMPORTE_LINEA} AS total
        FROM ordenes_venta ov
        INNER JOIN clientes c ON ov.id_cliente = c.id_cliente
        INNER JOIN detalle_orden_venta dov ON ov.id_orden_venta = dov.id_orden_venta
        LEFT JOIN productos p ON dov.id_producto = p.id_producto
        ${whereClause} ${whereCant}
        ORDER BY ov.fecha_emision DESC, ov.id_orden_venta DESC
      `;
      queryParams = [...params, ...havingParams];
    }

    const result = await executeQuery(query, queryParams);
    if (!result.success) {
      throw new Error(result.error || 'Error al consultar ventas por cliente');
    }

    const rows = (result.data || []).map((row) => ({
      ...row,
      cantidad: parseFloat(row.cantidad || 0),
      cantidad_despachada: parseFloat(row.cantidad_despachada || 0),
      saldo_pendiente: parseFloat(row.saldo_pendiente || 0),
      precio_unitario: parseFloat(row.precio_unitario || 0),
      total: parseFloat(row.total || 0)
    }));

    const totales = rows.reduce(
      (acc, r) => {
        const mon = String(r.moneda || 'PEN').toUpperCase();
        acc.cantidad_ov += r.cantidad;
        acc.cantidad_despachada += r.cantidad_despachada;
        acc.saldo_pendiente += r.saldo_pendiente;
        if (mon === 'USD') acc.total_usd += r.total;
        else acc.total_pen += r.total;
        return acc;
      },
      { cantidad_ov: 0, cantidad_despachada: 0, saldo_pendiente: 0, total_pen: 0, total_usd: 0 }
    );

    res.json({
      success: true,
      data: rows,
      totales,
      total: rows.length,
      message: rows.length === 0 ? 'No hay datos' : undefined
    });
  } catch (error) {
    console.error('Error al obtener ventas por cliente:', error);
    res.status(500).json({ success: false, error: error.message });
  }
};