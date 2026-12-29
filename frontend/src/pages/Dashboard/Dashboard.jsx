import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import {
  AlertTriangle,
  DollarSign,
  TrendingUp,
  ArrowUpRight,
  Box,
  Factory,
  RefreshCw,
  Calendar,
  BarChart3,
  UserCheck,
  FileSpreadsheet,
  ChevronLeft,
  ChevronRight,
  X,
  ListChecks
} from 'lucide-react';
import {
  PieChart,
  Pie,
  Cell,
  Tooltip,
  Legend,
  ResponsiveContainer
} from 'recharts';
import { dashboard } from '../../config/api';
import Loading from '../../components/UI/Loading';
import Alert from '../../components/UI/Alert';
import {
  exportarReporteClienteExcel,
  exportarInformeDetalladoExcel
} from '../../utils/reporteVentasClienteXLSX';
import './Dashboard.css';

const formatearUnidad = (u) => {
  const norm = String(u || 'UND').trim().toUpperCase();
  if (norm === 'MILLAR' || norm === 'MLL' || norm === '0 MIL') return 'MIL';
  return norm || 'UND';
};

const normalizarClaveUnidad = (v) =>
  String(v || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');

const compactarClave = (v) => normalizarClaveUnidad(v).replace(/[^A-Z0-9]/g, '');

const extraerNroOrden = (r) => {
  const candidatos = [
    r?.nro_orden,
    r?.numero_orden,
    r?.codigo_orden,
    r?.nro_ov,
    r?.ordenes_venta,
    r?.numeros_orden,
    r?.codigos_orden,
    r?.ordenes
  ];

  for (const val of candidatos) {
    if (Array.isArray(val)) {
      const unido = val.map((x) => String(x || '').trim()).filter(Boolean).join(', ');
      if (unido) return unido;
    } else if (val != null && String(val).trim() !== '') {
      return String(val).trim();
    }
  }

  return r?.id_orden_venta != null ? String(r.id_orden_venta) : '';
};

const toIsoDate = (year, monthIndex, day) => {
  const m = String(monthIndex + 1).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${year}-${m}-${d}`;
};

const obtenerClienteId = (c, idx = 0) => {
  if (c?.id_cliente != null && String(c.id_cliente).trim() !== '') {
    return String(c.id_cliente).trim();
  }
  if (c?.id != null && String(c.id).trim() !== '') {
    return String(c.id).trim();
  }
  return `cli-${idx}`;
};

const obtenerProductoId = (p, idx = 0) => {
  if (p?.id_producto != null && String(p.id_producto).trim() !== '') {
    return `id:${String(p.id_producto).trim()}`;
  }
  if (p?.id != null && String(p.id).trim() !== '') {
    return `id:${String(p.id).trim()}`;
  }
  const cod = String(p?.codigo || '').trim();
  return cod ? `cod:${cod}` : `idx:${idx}`;
};

function Dashboard() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [avisoFiltro, setAvisoFiltro] = useState(null);
  const [resumen, setResumen] = useState(null);
  const [produccionFinalizada, setProduccionFinalizada] = useState([]);
  const [tipoCambio, setTipoCambio] = useState(null);

  const hoy = new Date();
  const hoyStr = hoy.toISOString().split('T')[0];
  const inicioMesStr = new Date(hoy.getFullYear(), hoy.getMonth(), 1).toISOString().split('T')[0];

  const [filtroPeriodo, setFiltroPeriodo] = useState('mes');
  const [fechas, setFechas] = useState({
    inicio: inicioMesStr,
    fin: hoyStr
  });

  // Consulta avanzada
  const [busquedaCliente, setBusquedaCliente] = useState('');
  const [errorClientes, setErrorClientes] = useState(null);
  const [busquedaProducto, setBusquedaProducto] = useState('');
  const [errorProductos, setErrorProductos] = useState(null);
  const [clientesFiltro, setClientesFiltro] = useState([]);
  const [productosFiltro, setProductosFiltro] = useState([]);
  const [clientesSeleccionados, setClientesSeleccionados] = useState([]);
  const [productosSeleccionados, setProductosSeleccionados] = useState([]);
  const [tipoFechaFiltro] = useState('anio');
  const [agrupacionFiltro, setAgrupacionFiltro] = useState('orden');
  const [monedaFiltro, setMonedaFiltro] = useState('TODAS');
  const [cantMinFiltro, setCantMinFiltro] = useState('');
  const [cantMaxFiltro, setCantMaxFiltro] = useState('');
  const [fechasFiltro, setFechasFiltro] = useState({
    inicio: inicioMesStr,
    fin: hoyStr
  });
  const [filasFiltro, setFilasFiltro] = useState([]);
  const [filasExpandidas, setFilasExpandidas] = useState({});
  const [loadingFiltro, setLoadingFiltro] = useState(false);
  const [exportandoFiltro, setExportandoFiltro] = useState(false);

  // Calendario
  const [calendarioAbierto, setCalendarioAbierto] = useState(false);
  const [modoSeleccionFecha, setModoSeleccionFecha] = useState('inicio');
  const [mesCalendario, setMesCalendario] = useState(() => {
    const base = new Date(`${inicioMesStr}T00:00:00`);
    return { year: base.getFullYear(), month: base.getMonth() };
  });
  const calendarioRef = useRef(null);

  useEffect(() => {
    if (!calendarioAbierto) return;
    const handleClickOutside = (e) => {
      if (calendarioRef.current && !calendarioRef.current.contains(e.target)) {
        setCalendarioAbierto(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [calendarioAbierto]);

  const cargarDatos = useCallback(async (fInicio, fFin) => {
    try {
      setLoading(true);
      setError(null);
      const [resumenResponse, , produccionResponse] = await Promise.all([
        dashboard.getResumen({ fecha_inicio: fInicio, fecha_fin: fFin }),
        dashboard.getEstadisticasMovimientos({ fecha_inicio: fInicio, fecha_fin: fFin }),
        dashboard.getProduccionFinalizada({ fecha_inicio: fInicio, fecha_fin: fFin })
      ]);
      setResumen(resumenResponse.data);
      setProduccionFinalizada(produccionResponse.data.data || []);
      if (resumenResponse.data.tipo_cambio) {
        setTipoCambio(resumenResponse.data.tipo_cambio);
      }
      if (Array.isArray(resumenResponse.data.top_clientes)) {
        setClientesFiltro((prev) => (prev.length ? prev : resumenResponse.data.top_clientes));
      }
      if (Array.isArray(resumenResponse.data.top_productos)) {
        setProductosFiltro((prev) => (prev.length ? prev : resumenResponse.data.top_productos));
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Error al cargar el dashboard');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    cargarDatos(fechas.inicio, fechas.fin);
  }, [cargarDatos, fechas.inicio, fechas.fin]);

  useEffect(() => {
    let active = true;
    (async () => {
      const token = localStorage.getItem('token') || '';
      const headers = token ? { Authorization: `Bearer ${token}` } : {};

      try {
        let listCli = [];
        if (typeof dashboard.getClientes === 'function') {
          try {
            const rCli = await dashboard.getClientes();
            listCli = Array.isArray(rCli.data) ? rCli.data : rCli.data?.data || [];
          } catch {
            listCli = [];
          }
        }
        if (!listCli.length) {
          for (const url of ['/api/dashboard/clientes', '/api/clientes']) {
            const res = await fetch(url, { headers });
            if (res.ok) {
              const json = await res.json();
              listCli = Array.isArray(json) ? json : json?.data || json?.clientes || [];
              if (listCli.length) break;
            }
          }
        }
        if (active && listCli.length) {
          const ordenados = [...listCli].sort((a, b) =>
            String(a.razon_social || a.nombre || '').localeCompare(
              String(b.razon_social || b.nombre || ''),
              'es'
            )
          );
          setClientesFiltro(ordenados);
          setErrorClientes(null);
        } else if (active) {
          setErrorClientes('No se pudo cargar el catálogo completo de clientes');
        }
      } catch (err) {
        if (active) setErrorClientes(err?.message || 'No se pudo cargar todos los clientes');
      }

      try {
        let listProd = [];
        if (typeof dashboard.getProductosConCosto === 'function') {
          try {
            const rProd = await dashboard.getProductosConCosto();
            listProd = Array.isArray(rProd.data) ? rProd.data : rProd.data?.data || rProd.data?.productos || [];
          } catch {
            listProd = [];
          }
        }
        if (!listProd.length) {
          for (const url of ['/api/dashboard/productos-costo', '/api/productos', '/api/inventario/productos']) {
            const res = await fetch(url, { headers });
            if (res.ok) {
              const json = await res.json();
              listProd = Array.isArray(json) ? json : json?.data || json?.productos || [];
              if (listProd.length) break;
            }
          }
        }
        if (active && listProd.length) {
          const ordenados = [...listProd].sort((a, b) =>
            String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es')
          );
          setProductosFiltro(ordenados);
          setErrorProductos(null);
        } else if (active) {
          setErrorProductos('No se pudo cargar el catálogo completo de productos');
        }
      } catch (err) {
        if (active) setErrorProductos(err?.message || 'No se pudo cargar todos los productos');
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const catalogosUnidad = useMemo(() => {
    const porCodigo = new Map();
    const porId = new Map();
    const porNombre = new Map();

    for (const p of productosFiltro) {
      const rawUnidad =
        p?.unidad_medida ?? p?.unidad ?? p?.unidad_venta ?? p?.abreviatura_unidad ?? p?.unidad_nombre ?? p?.um ?? '';
      const unidadTexto = String(rawUnidad).trim();
      const idUnidad = Number(p?.id_unidad_medida ?? p?.id_unidad ?? p?.unidad_id);
      const unidad = unidadTexto ? formatearUnidad(unidadTexto) : idUnidad === 2 ? 'MIL' : '';
      if (!unidad) continue;

      const codigoRaw = normalizarClaveUnidad(p?.codigo || p?.codigo_producto || p?.cod_producto || p?.sku || '');
      if (codigoRaw) {
        porCodigo.set(codigoRaw, unidad);
        porCodigo.set(compactarClave(codigoRaw), unidad);
      }
      const idRaw = p?.id_producto ?? p?.id;
      if (idRaw != null) porId.set(String(idRaw), unidad);
      const nombreRaw = normalizarClaveUnidad(p?.nombre || '');
      if (nombreRaw) porNombre.set(nombreRaw, unidad);
    }
    return { porCodigo, porId, porNombre };
  }, [productosFiltro]);

  const clientesDesglose = useMemo(() => {
    const q = busquedaCliente.trim().toLowerCase();
    const base = Array.isArray(clientesFiltro) ? clientesFiltro : [];
    const filtrados = q
      ? base.filter((c) => String(c.razon_social || c.nombre || c.ruc || '').toLowerCase().includes(q))
      : base;
    return filtrados.map((c, idx) => ({
      id: obtenerClienteId(c, idx),
      nombre: c.razon_social || c.nombre || 'Sin nombre',
      sub: c.ruc || c.documento || ''
    }));
  }, [clientesFiltro, busquedaCliente]);

  const productosDesglose = useMemo(() => {
    const q = busquedaProducto.trim().toLowerCase();
    const base = Array.isArray(productosFiltro) ? productosFiltro : [];
    const filtrados = q
      ? base.filter((p) => `${p.codigo || ''} ${p.nombre || ''}`.toLowerCase().includes(q))
      : base;
    return filtrados.map((p, idx) => ({
      id: obtenerProductoId(p, idx),
      nombre: p.nombre || 'Sin nombre',
      codigo: p.codigo || '',
      unidadMedida: p.unidad_medida || p.unidad || ''
    }));
  }, [productosFiltro, busquedaProducto]);

  const filtrosClientesActivos = useMemo(() => {
    if (!clientesSeleccionados.length) return null;
    const setIds = new Set(clientesSeleccionados.map(String));
    const setIdsNum = new Set(
      clientesSeleccionados.map((id) => Number(id)).filter((n) => Number.isFinite(n) && n > 0)
    );
    const setNombres = new Set();
    const setCompactos = new Set();

    clientesFiltro.forEach((c, idx) => {
      const cid = obtenerClienteId(c, idx);
      const numCid = Number(c?.id_cliente ?? c?.id);
      if (setIds.has(cid) || (Number.isFinite(numCid) && setIdsNum.has(numCid))) {
        setIds.add(cid);
        if (Number.isFinite(numCid) && numCid > 0) setIdsNum.add(numCid);
        const nom = normalizarClaveUnidad(c.razon_social || c.nombre || '');
        if (nom) {
          setNombres.add(nom);
          setCompactos.add(compactarClave(nom));
        }
      }
    });
    return { setIds, setIdsNum, setNombres, setCompactos };
  }, [clientesSeleccionados, clientesFiltro]);

  const filtrosProductosActivos = useMemo(() => {
    if (!productosSeleccionados.length) return null;
    const setIds = new Set();
    const setCodigos = new Set();
    const setNombres = new Set();

    productosSeleccionados.forEach((pid) => {
      if (pid.startsWith('id:')) setIds.add(pid.slice(3));
      if (pid.startsWith('cod:')) {
        const cod = normalizarClaveUnidad(pid.slice(4));
        if (cod) {
          setCodigos.add(cod);
          setCodigos.add(compactarClave(cod));
        }
      }
    });

    productosFiltro.forEach((p, idx) => {
      const pid = obtenerProductoId(p, idx);
      if (productosSeleccionados.includes(pid)) {
        if (p.id_producto != null) setIds.add(String(p.id_producto));
        if (p.id != null) setIds.add(String(p.id));
        const cod = normalizarClaveUnidad(p.codigo || '');
        if (cod) {
          setCodigos.add(cod);
          setCodigos.add(compactarClave(cod));
        }
        const nom = normalizarClaveUnidad(p.nombre || '');
        if (nom) setNombres.add(nom);
      }
    });

    return { setIds, setCodigos, setNombres };
  }, [productosSeleccionados, productosFiltro]);

  const toggleClienteSeleccionado = useCallback((cliId) => {
    const idStr = String(cliId);
    setClientesSeleccionados((prev) =>
      prev.includes(idStr) ? prev.filter((x) => x !== idStr) : [...prev, idStr]
    );
  }, []);

  const toggleProductoSeleccionado = useCallback((prodId) => {
    const idStr = String(prodId);
    setProductosSeleccionados((prev) =>
      prev.includes(idStr) ? prev.filter((x) => x !== idStr) : [...prev, idStr]
    );
  }, []);

  const agrupacionEfectiva = agrupacionFiltro === 'producto' ? 'producto' : 'orden';
  const esModoOrden = agrupacionEfectiva === 'orden';
  const colSpanTotal = esModoOrden ? 8 : 6;
  const colSpanSubtotal = colSpanTotal - 4;

  const coincideProducto = useCallback(
    (row) => {
      if (!filtrosProductosActivos) return true;
      const idProdRow = row.id_producto ?? row.producto_id;
      const textoProducto = String(row.producto || '').trim();
      const codigoDesdeTexto = textoProducto.includes(' - ') ? textoProducto.split(' - ')[0].trim() : '';
      const codNorm = normalizarClaveUnidad(row.codigo || row.codigo_producto || codigoDesdeTexto || '');
      const codCompacto = compactarClave(codNorm);
      const nomNorm = normalizarClaveUnidad(textoProducto);

      const matchId = idProdRow != null && filtrosProductosActivos.setIds.has(String(idProdRow));
      const matchCod =
        (codNorm && filtrosProductosActivos.setCodigos.has(codNorm)) ||
        (codCompacto && filtrosProductosActivos.setCodigos.has(codCompacto));
      const matchNom = nomNorm && filtrosProductosActivos.setNombres.has(nomNorm);
      return Boolean(matchId || matchCod || matchNom);
    },
    [filtrosProductosActivos]
  );

  const consultarReporteCombinado = useCallback(
    async (rangoOverride = null, forzarTodasLasOrdenesCliente = false) => {
      const rango = rangoOverride || fechasFiltro;
      const productosActivosConsulta = forzarTodasLasOrdenesCliente ? [] : productosSeleccionados;

      try {
        setLoadingFiltro(true);
        setError(null);
        setAvisoFiltro(null);
        setFilasExpandidas({});

        const textoCli = busquedaCliente.trim();
        const textoProd = forzarTodasLasOrdenesCliente ? '' : busquedaProducto.trim();
        const tieneMultiCli = clientesSeleccionados.length > 0;
        const tieneMultiProd = productosActivosConsulta.length > 0;

        const idsProdParam = productosActivosConsulta
          .map((pid) => (pid.startsWith('id:') ? pid.slice(3) : ''))
          .filter(Boolean);

        const params = {
          fecha_inicio: rango.inicio,
          fecha_fin: rango.fin,
          tipo_fecha: tipoFechaFiltro,
          agrupacion: agrupacionEfectiva,
          incluir_detalle: 1,
          ...(idsProdParam.length > 0 ? { id_productos: idsProdParam.join(',') } : {}),
          ...(clientesSeleccionados.length === 1 ? { id_cliente: clientesSeleccionados[0] } : {}),
          ...(!tieneMultiCli && textoCli ? { cliente: textoCli, buscar_cliente: textoCli } : {}),
          ...(monedaFiltro !== 'TODAS' ? { moneda: monedaFiltro } : {}),
          ...(cantMinFiltro !== '' ? { cantidad_min: cantMinFiltro } : {}),
          ...(cantMaxFiltro !== '' ? { cantidad_max: cantMaxFiltro } : {})
        };

        const consultarPorParametros = async (paramsConsulta) => {
          if (typeof dashboard.getVentasPorCliente === 'function') {
            const res = await dashboard.getVentasPorCliente(paramsConsulta);
            return Array.isArray(res.data) ? res.data : res.data?.data || [];
          }
          const qs = new URLSearchParams(paramsConsulta).toString();
          const token = localStorage.getItem('token') || '';
          const res = await fetch(`/api/dashboard/ventas-cliente?${qs}`, {
            headers: token ? { Authorization: `Bearer ${token}` } : {}
          });
          const rawText = await res.text();
          let parsed = null;
          try {
            parsed = JSON.parse(rawText);
          } catch {}
          if (!res.ok) {
            const serverMsg = parsed?.error || parsed?.message || rawText.slice(0, 180);
            throw new Error(`HTTP ${res.status}: ${serverMsg || 'sin detalle'}`);
          }
          return Array.isArray(parsed) ? parsed : parsed?.data || [];
        };

        let filas = [];
        const clientesSinDatos = [];

        if (clientesSeleccionados.length > 1) {
          const paramsBase = { ...params };
          delete paramsBase.id_cliente;
          delete paramsBase.cliente;
          delete paramsBase.buscar_cliente;

          const resultados = await Promise.allSettled(
            clientesSeleccionados.map((cid) =>
              consultarPorParametros({ ...paramsBase, id_cliente: cid })
            )
          );

          filas = resultados.flatMap((res, idx) => {
            const cid = clientesSeleccionados[idx];
            const match = clientesFiltro.find((c, i) => obtenerClienteId(c, i) === cid);
            const nombreCli = match?.razon_social || match?.nombre || cid;
            if (res.status === 'fulfilled') {
              const arr = Array.isArray(res.value) ? res.value : [];
              if (arr.length === 0) clientesSinDatos.push(nombreCli);
              return arr.map((row) => ({
                ...row,
                cliente: row.cliente || row.razon_social || nombreCli,
                id_cliente: row.id_cliente ?? cid
              }));
            }
            clientesSinDatos.push(nombreCli);
            return [];
          });
        } else {
          filas = await consultarPorParametros(params);
        }

        const filasExpandidasPorItem = filas.flatMap((r) => {
          const det = Array.isArray(r.detalle_ordenes)
            ? r.detalle_ordenes
            : Array.isArray(r.ordenes_detalle)
              ? r.ordenes_detalle
              : [];

          const tieneProductosSeleccionados = !forzarTodasLasOrdenesCliente && filtrosProductosActivos;
          const productoConcatenado = String(r.producto || '').includes(' | ');

          if (tieneProductosSeleccionados && det.length > 0) {
            return det
              .map((d) => ({
                ...r,
                ...d,
                fecha: d.fecha || r.fecha,
                nro_orden: d.nro_orden || r.nro_orden,
                cliente: d.cliente || r.cliente,
                id_cliente: d.id_cliente ?? r.id_cliente,
                moneda: d.moneda || r.moneda,
                detalle_ordenes: []
              }))
              .filter((item) => coincideProducto(item));
          }

          if (tieneProductosSeleccionados && productoConcatenado) {
            return coincideProducto(r) ? [r] : [];
          }

          return [r];
        });

        const qCli = textoCli.toLowerCase();
        const qProd = textoProd.toLowerCase();
        const minCant = cantMinFiltro !== '' ? Number(cantMinFiltro) : null;
        const maxCant = cantMaxFiltro !== '' ? Number(cantMaxFiltro) : null;

        const filasFiltradas = filasExpandidasPorItem.filter((r) => {
          const cliNomNorm = normalizarClaveUnidad(r.cliente || r.razon_social || '');
          const cliCompacto = compactarClave(cliNomNorm);
          const cliStr = cliNomNorm.toLowerCase();
          const idCliRow = r.id_cliente ?? r.cliente_id;
          const idCliNum = Number(idCliRow);

          const cantNum = Number(r.cantidad || 0);
          const monStr = String(r.moneda || 'PEN').toUpperCase();

          if (filtrosClientesActivos) {
            const matchId =
              (idCliRow != null && filtrosClientesActivos.setIds.has(String(idCliRow))) ||
              (Number.isFinite(idCliNum) && filtrosClientesActivos.setIdsNum.has(idCliNum));
            const matchNom = cliNomNorm && filtrosClientesActivos.setNombres.has(cliNomNorm);
            const matchCompacto = cliCompacto && filtrosClientesActivos.setCompactos.has(cliCompacto);
            if (!matchId && !matchNom && !matchCompacto) return false;
          } else if (!tieneMultiCli && qCli) {
            if (!cliStr.includes(qCli)) return false;
          }

          if (!forzarTodasLasOrdenesCliente && filtrosProductosActivos) {
            if (!coincideProducto(r)) return false;
          } else if (!tieneMultiProd && qProd) {
            const prodStr = `${r.codigo || ''} ${r.producto || ''}`.toLowerCase();
            if (!prodStr.includes(qProd)) return false;
          }

          if (monedaFiltro !== 'TODAS' && monStr !== monedaFiltro) return false;
          if (minCant !== null && !Number.isNaN(minCant) && cantNum < minCant) return false;
          if (maxCant !== null && !Number.isNaN(maxCant) && cantNum > maxCant) return false;
          return true;
        });

        const normalizadas = filasFiltradas.map((r, idx) => {
          const idProdRow = r.id_producto ?? r.producto_id;
          const textoProducto = String(r.producto || '').trim();
          const codigoDesdeTexto = textoProducto.includes(' - ') ? textoProducto.split(' - ')[0].trim() : '';
          const codigoNorm = normalizarClaveUnidad(r.codigo || r.codigo_producto || r.cod_producto || codigoDesdeTexto || '');
          const codigoCompacto = compactarClave(codigoNorm);
          const nombreNorm = normalizarClaveUnidad(textoProducto);

          const unidadCatalogo =
            (idProdRow != null ? catalogosUnidad.porId.get(String(idProdRow)) : null) ||
            (codigoNorm ? catalogosUnidad.porCodigo.get(codigoNorm) : null) ||
            (codigoCompacto ? catalogosUnidad.porCodigo.get(codigoCompacto) : null) ||
            (nombreNorm ? catalogosUnidad.porNombre.get(nombreNorm) : null);

          const unidadBackendRaw = String(
            r.unidad_medida ?? r.unidad ?? r.unidad_venta ?? r.abreviatura_unidad ?? r.unidad_nombre ?? r.um ?? ''
          ).trim();
          const unidadBackendNorm = formatearUnidad(unidadBackendRaw);
          const unidadFinal =
            unidadCatalogo && (unidadBackendNorm === 'UND' || !unidadBackendRaw)
              ? unidadCatalogo
              : unidadBackendRaw
                ? unidadBackendNorm
                : unidadCatalogo || 'UND';

          const detalleRaw = Array.isArray(r.detalle_ordenes)
            ? r.detalle_ordenes
            : Array.isArray(r.ordenes_detalle)
              ? r.ordenes_detalle
              : [];

          return {
            _idx: idx,
            fecha: r.fecha || '',
            nroOrden: extraerNroOrden(r),
            cliente: r.cliente || r.razon_social || '',
            codigo: r.codigo || codigoDesdeTexto || '',
            producto: r.producto || '',
            unidad: unidadFinal,
            cantidad: Number(r.cantidad || 0),
            cantidad_despachada: Number(r.cantidad_despachada || 0),
            saldo_pendiente: Number(r.saldo_pendiente ?? r.cantidad ?? 0),
            estado_despacho: r.estado_despacho || 'Pendiente',
            precioUnitario: Number(r.precio_unitario || 0),
            moneda: (r.moneda || 'PEN').toUpperCase(),
            total: Number(r.total || 0),
            orden_compra: r.orden_compra || r.oc_cliente || r.numero_oc || '',
            detalleOrdenes: detalleRaw
          };
        });

        const seen = new Set();
        const deduplicadas = normalizadas.filter((item) => {
          const baseKey = esModoOrden
            ? `${item.cliente}__${item.nroOrden}__${item.fecha}__${item.codigo}__${item.cantidad}__${item.total}`
            : `${item.cliente}__${item.codigo}__${item.unidad}__${item.moneda}__${item.cantidad}__${item.total}`;
          const k = item.nroOrden || !esModoOrden ? baseKey : `${baseKey}__${item._idx}`;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });

        setFilasFiltro(deduplicadas);

        if (clientesSinDatos.length > 0) {
          setAvisoFiltro(
            `Sin órdenes en el rango/filtros para: ${Array.from(new Set(clientesSinDatos)).join(', ')}.`
          );
        }
      } catch (err) {
        setError(err?.response?.data?.error || err?.message || 'Error al filtrar ventas');
        setFilasFiltro([]);
      } finally {
        setLoadingFiltro(false);
      }
    },
    [
      fechasFiltro,
      tipoFechaFiltro,
      agrupacionEfectiva,
      esModoOrden,
      clientesSeleccionados,
      productosSeleccionados,
      clientesFiltro,
      filtrosClientesActivos,
      filtrosProductosActivos,
      coincideProducto,
      busquedaCliente,
      busquedaProducto,
      monedaFiltro,
      cantMinFiltro,
      cantMaxFiltro,
      catalogosUnidad
    ]
  );

  const filasConectadasCalendario = useMemo(() => {
    if (!esModoOrden) return filasFiltro;
    const { inicio, fin } = fechasFiltro;
    return filasFiltro.filter((r) => {
      const f = String(r.fecha || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) return true;
      if (inicio && f < inicio) return false;
      if (fin && f > fin) return false;
      return true;
    });
  }, [filasFiltro, fechasFiltro, esModoOrden]);

  const fechasConDatosSet = useMemo(() => {
    const set = new Set();
    for (const r of filasFiltro) {
      const f = String(r.fecha || '').slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(f)) set.add(f);
    }
    return set;
  }, [filasFiltro]);

  const totalesPorUnidad = useMemo(() => {
    const mapa = new Map();
    for (const r of filasConectadasCalendario) {
      const unidad = formatearUnidad(r.unidad);
      const actual = mapa.get(unidad) || { unidad, registros: 0, cantidad: 0, totalPEN: 0, totalUSD: 0 };
      actual.registros += 1;
      actual.cantidad += Number(r.cantidad) || 0;
      if (r.moneda === 'USD') actual.totalUSD += Number(r.total) || 0;
      else actual.totalPEN += Number(r.total) || 0;
      mapa.set(unidad, actual);
    }
    return Array.from(mapa.values());
  }, [filasConectadasCalendario]);

  const resumenPorEmpresa = useMemo(() => {
    const mapaEmpresas = new Map();
    for (const r of filasConectadasCalendario) {
      const empresa = String(r.cliente || 'SIN CLIENTE').trim() || 'SIN CLIENTE';
      const unidad = formatearUnidad(r.unidad);

      if (!mapaEmpresas.has(empresa)) {
        mapaEmpresas.set(empresa, { empresa, registros: 0, unidades: new Map() });
      }
      const empObj = mapaEmpresas.get(empresa);
      empObj.registros += 1;

      const uObj = empObj.unidades.get(unidad) || { unidad, cantidad: 0, totalPEN: 0, totalUSD: 0 };
      uObj.cantidad += Number(r.cantidad) || 0;
      if (r.moneda === 'USD') uObj.totalUSD += Number(r.total) || 0;
      else uObj.totalPEN += Number(r.total) || 0;
      empObj.unidades.set(unidad, uObj);
    }
    return Array.from(mapaEmpresas.values())
      .map((emp) => ({
        empresa: emp.empresa,
        registros: emp.registros,
        unidades: Array.from(emp.unidades.values())
      }))
      .sort((a, b) => a.empresa.localeCompare(b.empresa, 'es'));
  }, [filasConectadasCalendario]);

  const resumenDetalladoProductos = useMemo(() => {
    const mapa = new Map();
    for (const r of filasConectadasCalendario) {
      const empresa = String(r.cliente || 'SIN CLIENTE').trim() || 'SIN CLIENTE';
      const codigo = String(r.codigo || '').trim() || 'SIN-COD';
      const producto = String(r.producto || 'Sin nombre').trim();
      const unidad = formatearUnidad(r.unidad);
      const clave = `${empresa}__${codigo}__${producto}__${unidad}`;

      const cur = mapa.get(clave) || {
        empresa,
        codigo,
        producto,
        unidad,
        ordenes: 0,
        cantidad: 0,
        totalPEN: 0,
        totalUSD: 0
      };
      cur.ordenes += 1;
      cur.cantidad += Number(r.cantidad) || 0;
      if (r.moneda === 'USD') cur.totalUSD += Number(r.total) || 0;
      else cur.totalPEN += Number(r.total) || 0;
      mapa.set(clave, cur);
    }
    return Array.from(mapa.values()).sort((a, b) =>
      `${a.empresa} ${a.producto}`.localeCompare(`${b.empresa} ${b.producto}`, 'es')
    );
  }, [filasConectadasCalendario]);

  const filasAgrupadasPorEmpresa = useMemo(() => {
    const grupos = new Map();
    for (const r of filasConectadasCalendario) {
      const empresa = String(r.cliente || 'SIN CLIENTE').trim() || 'SIN CLIENTE';
      if (!grupos.has(empresa)) grupos.set(empresa, []);
      grupos.get(empresa).push(r);
    }
    return Array.from(grupos.entries())
      .sort((a, b) => a[0].localeCompare(b[0], 'es'))
      .map(([empresa, filas]) => {
        const porUnidad = new Map();
        for (const r of filas) {
          const u = formatearUnidad(r.unidad);
          const cur = porUnidad.get(u) || { unidad: u, cantidad: 0, totalPEN: 0, totalUSD: 0 };
          cur.cantidad += Number(r.cantidad) || 0;
          if (r.moneda === 'USD') cur.totalUSD += Number(r.total) || 0;
          else cur.totalPEN += Number(r.total) || 0;
          porUnidad.set(u, cur);
        }
        return { empresa, filas, totalesUnidad: Array.from(porUnidad.values()) };
      });
  }, [filasConectadasCalendario]);

  const clientesSeleccionadosDetalle = useMemo(() => {
    const setIds = new Set(clientesSeleccionados.map(String));
    return clientesSeleccionados.map((cid) => {
      const match = clientesFiltro.find((c, idx) => obtenerClienteId(c, idx) === cid);
      return {
        id: cid,
        nombre: match?.razon_social || match?.nombre || cid,
        sub: match?.ruc || match?.documento || '',
        activo: setIds.has(cid)
      };
    });
  }, [clientesSeleccionados, clientesFiltro]);

  const productosSeleccionadosDetalle = useMemo(() => {
    return productosSeleccionados.map((pid) => {
      const match = productosFiltro.find((p, idx) => obtenerProductoId(p, idx) === pid);
      return {
        id: pid,
        nombre: match?.nombre || pid,
        codigo: match?.codigo || '',
        unidad: match?.unidad_medida || match?.unidad || ''
      };
    });
  }, [productosSeleccionados, productosFiltro]);

  const nombreClienteFiltro = useMemo(() => {
    if (clientesSeleccionadosDetalle.length === 1) return clientesSeleccionadosDetalle[0].nombre;
    if (clientesSeleccionadosDetalle.length > 1) {
      return clientesSeleccionadosDetalle.map((c) => c.nombre).join(', ');
    }
    if (busquedaCliente.trim()) return busquedaCliente.trim();
    return 'TODOS LOS CLIENTES';
  }, [clientesSeleccionadosDetalle, busquedaCliente]);

  const productoSeleccionadoMeta = useMemo(() => {
    if (productosSeleccionadosDetalle.length === 1) {
      return {
        codigo: productosSeleccionadosDetalle[0].codigo,
        nombre: productosSeleccionadosDetalle[0].nombre
      };
    }
    if (productosSeleccionadosDetalle.length > 1) {
      return {
        codigo: productosSeleccionadosDetalle.map((p) => p.codigo).filter(Boolean).join(', '),
        nombre: `${productosSeleccionadosDetalle.length} productos seleccionados`
      };
    }
    const primeraFila = filasConectadasCalendario[0];
    return {
      codigo: primeraFila?.codigo || '',
      nombre: busquedaProducto.trim() || primeraFila?.producto || ''
    };
  }, [productosSeleccionadosDetalle, filasConectadasCalendario, busquedaProducto]);

  const handleExportarFiltroExcel = async () => {
    try {
      setExportandoFiltro(true);
      setError(null);
      await exportarReporteClienteExcel({
        clienteNombre: nombreClienteFiltro,
        productoNombre: productoSeleccionadoMeta.nombre,
        productoCodigo: productoSeleccionadoMeta.codigo,
        fechaInicio: fechasFiltro.inicio,
        fechaFin: fechasFiltro.fin,
        agrupacion: agrupacionEfectiva,
        detalleOrdenes: filasConectadasCalendario
      });
    } catch (err) {
      setError(err?.message || 'No se pudo generar el Excel de filtro');
    } finally {
      setExportandoFiltro(false);
    }
  };

  const handleExportarInformeDetallado = async () => {
    try {
      setExportandoFiltro(true);
      setError(null);
      await exportarInformeDetalladoExcel({
        clienteNombre: nombreClienteFiltro,
        clientesCount: clientesSeleccionados.length,
        productosCount: productosSeleccionados.length,
        fechaInicio: fechasFiltro.inicio,
        fechaFin: fechasFiltro.fin,
        tipoCambio: tipoCambio?.promedio ?? 3.765,
        detalleOrdenes: filasConectadasCalendario
      });
    } catch (err) {
      setError(err?.message || 'No se pudo generar el Informe Excel');
    } finally {
      setExportandoFiltro(false);
    }
  };

  const aplicarFiltroPredefinido = (periodo) => {
    setFiltroPeriodo(periodo);
    const actual = new Date();
    let inicio = new Date();
    const fin = new Date();

    if (periodo === 'hoy') inicio = actual;
    else if (periodo === 'mes') inicio = new Date(actual.getFullYear(), actual.getMonth(), 1);
    else if (periodo === '30dias') {
      inicio = new Date();
      inicio.setDate(actual.getDate() - 30);
    } else if (periodo === 'anio') inicio = new Date(actual.getFullYear(), 0, 1);

    const fInicio = inicio.toISOString().split('T')[0];
    const fFin = fin.toISOString().split('T')[0];
    setFechas({ inicio: fInicio, fin: fFin });
    setFechasFiltro({ inicio: fInicio, fin: fFin });
    cargarDatos(fInicio, fFin);
  };

  const manejarAplicarCustom = () => {
    setFechasFiltro({ inicio: fechas.inicio, fin: fechas.fin });
    cargarDatos(fechas.inicio, fechas.fin);
  };

  const actualizarFechasFiltro = (nuevasFechas, consultarAhora = false) => {
    setFechasFiltro(nuevasFechas);
    setFechas(nuevasFechas);
    cargarDatos(nuevasFechas.inicio, nuevasFechas.fin);
    if (consultarAhora || filasFiltro.length > 0) {
      consultarReporteCombinado(nuevasFechas);
    }
  };

  const diasCalendario = useMemo(() => {
    const { year, month } = mesCalendario;
    const primerDia = new Date(year, month, 1).getDay();
    const totalDias = new Date(year, month + 1, 0).getDate();
    const celdas = [];
    for (let i = 0; i < primerDia; i++) celdas.push(null);
    for (let d = 1; d <= totalDias; d++) celdas.push(toIsoDate(year, month, d));
    return celdas;
  }, [mesCalendario]);

  const nombreMesCalendario = useMemo(() => {
    const d = new Date(mesCalendario.year, mesCalendario.month, 1);
    return d.toLocaleDateString('es-PE', { month: 'long', year: 'numeric' });
  }, [mesCalendario]);

  const formatearPEN = (valor) =>
    new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN' }).format(valor || 0);
  const formatearUSD = (valor) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(valor || 0);

  const prepararDatosPieChart = () => {
    if (!resumen?.valoracion_stock) return [];
    const colores = ['#5dade2', '#2ecc71', 'var(--accent)', '#9b59b6', '#e74c3c'];
    return resumen.valoracion_stock.map((tipo, i) => ({
      name: tipo.tipo_inventario,
      value: tipo.valor_pen,
      color: colores[i % colores.length]
    }));
  };

  const limpiarFiltrosAvanzados = useCallback(() => {
    setBusquedaCliente('');
    setClientesSeleccionados([]);
    setBusquedaProducto('');
    setProductosSeleccionados([]);
    setAgrupacionFiltro('orden');
    setMonedaFiltro('TODAS');
    setCantMinFiltro('');
    setCantMaxFiltro('');
    setAvisoFiltro(null);
    const resetFechas = { inicio: inicioMesStr, fin: hoyStr };
    setFechasFiltro(resetFechas);
    setFechas(resetFechas);
    setFilasFiltro([]);
    setFilasExpandidas({});
  }, [hoyStr, inicioMesStr]);

  if (loading && !resumen) return <Loading variant="detail" />;

  // Resaltado sutil en columna principal
  const estiloColPrincipal = {
    background: 'rgba(245, 184, 46, 0.05)',
    borderLeft: '2px solid rgba(245, 184, 46, 0.45)',
    fontWeight: 600
  };

  return (
    <div className="dashboard-container">
      <div className="dashboard-header">
        <div>
          <h1>Centro de Inteligencia SPI</h1>
          <p className="subtitle">Análisis real de operaciones y finanzas</p>
        </div>
        <div className="dashboard-actions">
          {tipoCambio && (
            <div className="tipo-cambio-badge">
              <DollarSign size={15} />
              <div className="tipo-cambio-info">
                <span className="tipo-cambio-value">{tipoCambio.promedio.toFixed(3)}</span>
                <span className="tipo-cambio-label">TC SBS</span>
              </div>
            </div>
          )}
          <button type="button" onClick={() => cargarDatos(fechas.inicio, fechas.fin)} className="btn btn-outline" disabled={loading}>
            <RefreshCw size={16} className={loading ? 'spinner' : ''} />
            Actualizar
          </button>
        </div>
      </div>

      <div className="date-filters">
        <div className="flex gap-2">
          <button type="button" onClick={() => aplicarFiltroPredefinido('hoy')} className={`filter-btn ${filtroPeriodo === 'hoy' ? 'active' : ''}`}>Hoy</button>
          <button type="button" onClick={() => aplicarFiltroPredefinido('mes')} className={`filter-btn ${filtroPeriodo === 'mes' ? 'active' : ''}`}>Este Mes</button>
          <button type="button" onClick={() => aplicarFiltroPredefinido('30dias')} className={`filter-btn ${filtroPeriodo === '30dias' ? 'active' : ''}`}>30 Días</button>
          <button type="button" onClick={() => aplicarFiltroPredefinido('anio')} className={`filter-btn ${filtroPeriodo === 'anio' ? 'active' : ''}`}>Este Año</button>
        </div>
        <div className="custom-date-picker">
          <Calendar size={14} className="text-muted" />
          <input
            type="date"
            className="date-input"
            value={fechas.inicio}
            onChange={(e) => {
              const next = { ...fechas, inicio: e.target.value };
              setFechas(next);
              setFechasFiltro(next);
            }}
          />
          <span className="text-muted">al</span>
          <input
            type="date"
            className="date-input"
            value={fechas.fin}
            onChange={(e) => {
              const next = { ...fechas, fin: e.target.value };
              setFechas(next);
              setFechasFiltro(next);
            }}
          />
          <button type="button" onClick={manejarAplicarCustom} className="btn btn-primary btn-sm ml-2">Aplicar</button>
        </div>
      </div>

      {error && <Alert type="error" message={error} onClose={() => setError(null)} />}
      {avisoFiltro && <Alert type="warning" message={avisoFiltro} onClose={() => setAvisoFiltro(null)} />}

      <div className="kpi-row">
        <div className="kpi-stat info">
          <p className="kpi-label">Ventas del Periodo</p>
          <div className="kpi-dual-values">
            <span className="val-pen">{formatearPEN(resumen?.resumen_ventas?.pen)}</span>
            <span className="val-divider">|</span>
            <span className="val-usd">{formatearUSD(resumen?.resumen_ventas?.usd)}</span>
          </div>
          <div className="kpi-trend"><TrendingUp size={12} /> {resumen?.resumen_ventas?.cantidad} órdenes emitidas</div>
        </div>
        <div className="kpi-stat danger">
          <p className="kpi-label">Salidas (Valor Costo)</p>
          <div className="kpi-dual-values">
            <span className="val-pen">{formatearPEN(resumen?.resumen_costos?.pen)}</span>
            <span className="val-divider">|</span>
            <span className="val-usd">{formatearUSD(resumen?.resumen_costos?.usd)}</span>
          </div>
          <div className="kpi-trend"><ArrowUpRight size={12} /> Costo de lo despachado</div>
        </div>
        <div className="kpi-stat success">
          <p className="kpi-label">Valor Almacén (Actual)</p>
          <h2 className="kpi-value">{formatearPEN(resumen?.valoracion_stock?.reduce((s, t) => s + t.valor_pen, 0))}</h2>
          <div className="kpi-trend"><Box size={12} /> Valorización total en Soles</div>
        </div>
        <div className="kpi-stat">
          <p className="kpi-label">Operaciones Activas</p>
          <h2 className="kpi-value">{resumen?.ordenes_activas || 0}</h2>
          <div className="kpi-trend"><Factory size={12} /> Producción en curso</div>
        </div>
      </div>

      <div className="analytics-grid" style={{ marginTop: '20px', gridTemplateColumns: '1fr' }}>
        <div className="analytics-card">
          <div className="card-header">
            <h3 className="card-title">
              <FileSpreadsheet size={18} className="mr-2" />
              Consulta Avanzada por Cliente, Producto, Cantidad y Fecha (Exportar Excel)
            </h3>
          </div>
          <div className="card-body">
            {errorClientes && (
              <div style={{ marginBottom: '12px' }}>
                <Alert type="error" message={`Catálogo de clientes: ${errorClientes}`} onClose={() => setErrorClientes(null)} />
              </div>
            )}
            {errorProductos && (
              <div style={{ marginBottom: '12px' }}>
                <Alert type="error" message={`Catálogo de productos: ${errorProductos}`} onClose={() => setErrorProductos(null)} />
              </div>
            )}

            <div
              className="filtro-avanzado-panel"
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '12px',
                padding: '14px',
                borderRadius: '8px',
                border: '1px solid rgba(255,255,255,0.14)',
                background: 'rgba(255,255,255,0.02)',
                marginBottom: '14px'
              }}
            >
              {/* Barra de controles */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
                <input
                  type="text"
                  className="date-input"
                  style={{ width: '210px' }}
                  placeholder="Buscar cliente..."
                  value={busquedaCliente}
                  onChange={(e) => setBusquedaCliente(e.target.value)}
                />
                <input
                  type="text"
                  className="date-input"
                  style={{ width: '240px' }}
                  placeholder="Buscar producto o código..."
                  value={busquedaProducto}
                  onChange={(e) => setBusquedaProducto(e.target.value)}
                />
                <select
                  className="date-input"
                  value={agrupacionEfectiva}
                  onChange={(e) => setAgrupacionFiltro(e.target.value)}
                >
                  <option value="orden">Por orden de venta</option>
                  <option value="producto">Por producto</option>
                </select>
                <select
                  className="date-input"
                  value={monedaFiltro}
                  onChange={(e) => setMonedaFiltro(e.target.value)}
                >
                  <option value="TODAS">PEN y USD</option>
                  <option value="PEN">Solo PEN</option>
                  <option value="USD">Solo USD</option>
                </select>
                <input
                  type="number"
                  className="date-input"
                  style={{ width: '100px' }}
                  placeholder="Cant. mín"
                  value={cantMinFiltro}
                  onChange={(e) => setCantMinFiltro(e.target.value)}
                />
                <input
                  type="number"
                  className="date-input"
                  style={{ width: '100px' }}
                  placeholder="Cant. máx"
                  value={cantMaxFiltro}
                  onChange={(e) => setCantMaxFiltro(e.target.value)}
                />

                <div ref={calendarioRef} className="custom-date-picker" style={{ position: 'relative' }}>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => {
                      const base = new Date(`${fechasFiltro.inicio || hoyStr}T00:00:00`);
                      setMesCalendario({ year: base.getFullYear(), month: base.getMonth() });
                      setCalendarioAbierto((prev) => !prev);
                    }}
                  >
                    <Calendar size={14} /> Calendario
                  </button>
                  <input
                    type="date"
                    className="date-input"
                    value={fechasFiltro.inicio}
                    onChange={(e) => actualizarFechasFiltro({ ...fechasFiltro, inicio: e.target.value })}
                  />
                  <span className="text-muted">al</span>
                  <input
                    type="date"
                    className="date-input"
                    value={fechasFiltro.fin}
                    onChange={(e) => actualizarFechasFiltro({ ...fechasFiltro, fin: e.target.value })}
                  />

                  {calendarioAbierto && (
                    <div
                      style={{
                        position: 'absolute',
                        top: 'calc(100% + 6px)',
                        right: 0,
                        zIndex: 40,
                        width: '300px',
                        padding: '12px',
                        borderRadius: '8px',
                        border: '1px solid rgba(255,255,255,0.2)',
                        background: '#16181d',
                        boxShadow: '0 10px 28px rgba(0,0,0,0.55)'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          style={{ padding: '2px 6px' }}
                          onClick={() =>
                            setMesCalendario((prev) =>
                              prev.month === 0 ? { year: prev.year - 1, month: 11 } : { year: prev.year, month: prev.month - 1 }
                            )
                          }
                        >
                          <ChevronLeft size={14} />
                        </button>
                        <strong style={{ fontSize: '13px', textTransform: 'capitalize' }}>{nombreMesCalendario}</strong>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          style={{ padding: '2px 6px' }}
                          onClick={() =>
                            setMesCalendario((prev) =>
                              prev.month === 11 ? { year: prev.year + 1, month: 0 } : { year: prev.year, month: prev.month + 1 }
                            )
                          }
                        >
                          <ChevronRight size={14} />
                        </button>
                      </div>
                      <div style={{ display: 'flex', gap: '6px', marginBottom: '8px' }}>
                        <button
                          type="button"
                          className={`btn btn-sm ${modoSeleccionFecha === 'inicio' ? 'btn-primary' : 'btn-outline'}`}
                          style={{ flex: 1, fontSize: '11px', padding: '3px 6px' }}
                          onClick={() => setModoSeleccionFecha('inicio')}
                        >
                          Desde: {fechasFiltro.inicio}
                        </button>
                        <button
                          type="button"
                          className={`btn btn-sm ${modoSeleccionFecha === 'fin' ? 'btn-primary' : 'btn-outline'}`}
                          style={{ flex: 1, fontSize: '11px', padding: '3px 6px' }}
                          onClick={() => setModoSeleccionFecha('fin')}
                        >
                          Hasta: {fechasFiltro.fin}
                        </button>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '3px', textAlign: 'center', fontSize: '11px' }}>
                        {['D', 'L', 'M', 'M', 'J', 'V', 'S'].map((d, idx) => (
                          <div key={idx} className="text-muted" style={{ padding: '2px 0', fontWeight: 700 }}>{d}</div>
                        ))}
                        {diasCalendario.map((iso, idx) => {
                          if (!iso) return <div key={`empty-${idx}`} />;
                          const enRango = fechasFiltro.inicio && fechasFiltro.fin && iso >= fechasFiltro.inicio && iso <= fechasFiltro.fin;
                          const esExtremo = iso === fechasFiltro.inicio || iso === fechasFiltro.fin;
                          const tieneDato = fechasConDatosSet.has(iso);
                          return (
                            <button
                              key={iso}
                              type="button"
                              onClick={() => {
                                const next = { ...fechasFiltro };
                                if (modoSeleccionFecha === 'inicio') {
                                  next.inicio = iso;
                                  if (next.fin && iso > next.fin) next.fin = iso;
                                  setModoSeleccionFecha('fin');
                                } else {
                                  next.fin = iso;
                                  if (next.inicio && iso < next.inicio) next.inicio = iso;
                                  setModoSeleccionFecha('inicio');
                                }
                                actualizarFechasFiltro(next);
                              }}
                              style={{
                                padding: '5px 0',
                                borderRadius: '4px',
                                border: tieneDato ? '1px solid rgba(245, 184, 46, 0.65)' : '1px solid transparent',
                                background: esExtremo ? 'var(--accent)' : enRango ? 'rgba(245, 184, 46, 0.2)' : 'transparent',
                                color: esExtremo ? '#000' : 'inherit',
                                fontWeight: esExtremo || tieneDato ? 700 : 400,
                                cursor: 'pointer'
                              }}
                            >
                              {Number(iso.slice(-2))}
                            </button>
                          );
                        })}
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '6px', marginTop: '8px' }}>
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          style={{ fontSize: '11px', padding: '3px 8px' }}
                          onClick={() => actualizarFechasFiltro({ inicio: inicioMesStr, fin: hoyStr })}
                        >
                          Este mes
                        </button>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          style={{ fontSize: '11px', padding: '3px 10px' }}
                          onClick={() => {
                            setCalendarioAbierto(false);
                            consultarReporteCombinado(fechasFiltro);
                          }}
                        >
                          Aplicar al reporte
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Acciones */}
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => consultarReporteCombinado(null, false)}
                  className="btn btn-primary btn-sm"
                  disabled={loadingFiltro}
                >
                  {loadingFiltro ? 'Filtrando...' : 'Aplicar filtro'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setProductosSeleccionados([]);
                    setBusquedaProducto('');
                    setAgrupacionFiltro('orden');
                    consultarReporteCombinado(null, true);
                  }}
                  className="btn btn-outline btn-sm"
                  disabled={loadingFiltro || clientesSeleccionados.length === 0}
                  title="Traer todas las órdenes de venta del cliente seleccionado sin filtrar producto"
                >
                  <ListChecks size={14} /> Todas las OVs del cliente
                </button>
                <button
                  type="button"
                  onClick={limpiarFiltrosAvanzados}
                  className="btn btn-outline btn-sm"
                  disabled={loadingFiltro}
                >
                  Limpiar
                </button>
                <button
                  type="button"
                  onClick={handleExportarFiltroExcel}
                  className="btn btn-outline btn-sm"
                  disabled={exportandoFiltro || filasConectadasCalendario.length === 0}
                >
                  {exportandoFiltro ? 'Generando...' : 'Excel Filtro'}
                </button>
                <button
                  type="button"
                  onClick={handleExportarInformeDetallado}
                  className="btn btn-primary btn-sm"
                  disabled={exportandoFiltro || filasConectadasCalendario.length === 0}
                >
                  {exportandoFiltro ? 'Generando...' : 'Excel Informe Detallado'}
                </button>
              </div>

              {/* Panel amplio de seleccionados */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '12px' }}>
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid rgba(255,255,255,0.14)',
                    background: 'rgba(255,255,255,0.02)'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <strong style={{ fontSize: '12px' }}>
                      Clientes seleccionados ({clientesSeleccionadosDetalle.length})
                    </strong>
                    {clientesSeleccionadosDetalle.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        style={{ padding: '2px 8px', fontSize: '11px' }}
                        onClick={() => setClientesSeleccionados([])}
                      >
                        Quitar todos
                      </button>
                    )}
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', maxHeight: '110px', overflowY: 'auto' }}>
                    {clientesSeleccionadosDetalle.length > 0 ? (
                      clientesSeleccionadosDetalle.map((c) => (
                        <span
                          key={c.id}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            padding: '5px 10px',
                            borderRadius: '6px',
                            background: 'var(--accent)',
                            color: '#000',
                            fontSize: '12px',
                            fontWeight: 600
                          }}
                        >
                          {c.nombre}
                          <button
                            type="button"
                            onClick={() => toggleClienteSeleccionado(c.id)}
                            style={{ background: 'transparent', border: 'none', color: '#000', cursor: 'pointer', display: 'inline-flex' }}
                            title="Quitar cliente"
                          >
                            <X size={13} />
                          </button>
                        </span>
                      ))
                    ) : (
                      <span className="text-muted" style={{ fontSize: '12px' }}>
                        Ninguno seleccionado (se consultan todos los clientes).
                      </span>
                    )}
                  </div>
                </div>

                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid rgba(255,255,255,0.14)',
                    background: 'rgba(255,255,255,0.02)'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <strong style={{ fontSize: '12px' }}>
                      Productos seleccionados ({productosSeleccionadosDetalle.length})
                    </strong>
                    {productosSeleccionadosDetalle.length > 0 && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        style={{ padding: '2px 8px', fontSize: '11px' }}
                        onClick={() => setProductosSeleccionados([])}
                      >
                        Quitar todos
                      </button>
                    )}
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', maxHeight: '110px', overflowY: 'auto' }}>
                    {productosSeleccionadosDetalle.length > 0 ? (
                      productosSeleccionadosDetalle.map((p) => (
                        <span
                          key={p.id}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            padding: '5px 10px',
                            borderRadius: '6px',
                            background: 'var(--accent)',
                            color: '#000',
                            fontSize: '12px',
                            fontWeight: 600
                          }}
                        >
                          <span>{p.codigo ? `${p.codigo} · ${p.nombre}` : p.nombre}</span>
                          <button
                            type="button"
                            onClick={() => toggleProductoSeleccionado(p.id)}
                            style={{ background: 'transparent', border: 'none', color: '#000', cursor: 'pointer', display: 'inline-flex' }}
                            title="Quitar producto"
                          >
                            <X size={13} />
                          </button>
                        </span>
                      ))
                    ) : (
                      <span className="text-muted" style={{ fontSize: '12px' }}>
                        Sin filtro de producto: se muestran todas las órdenes de venta del cliente.
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Catálogos para agregar */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
                  gap: '12px',
                  paddingTop: '8px',
                  borderTop: '1px solid rgba(255,255,255,0.1)'
                }}
              >
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12px', marginBottom: '6px' }}>
                    <strong>Catálogo clientes ({clientesDesglose.length})</strong>
                    {busquedaCliente.trim() && (
                      <button type="button" className="btn btn-outline btn-sm" style={{ padding: '1px 6px', fontSize: '11px' }} onClick={() => setBusquedaCliente('')}>
                        Ver todos
                      </button>
                    )}
                  </div>
                  <div style={{ maxHeight: '165px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    {clientesDesglose.map((c) => {
                      const activo = clientesSeleccionados.includes(String(c.id));
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => toggleClienteSeleccionado(c.id)}
                          style={{
                            textAlign: 'left',
                            fontSize: '12px',
                            padding: '5px 8px',
                            borderRadius: '5px',
                            border: '1px solid rgba(255,255,255,0.12)',
                            background: activo ? 'var(--accent)' : 'rgba(255,255,255,0.03)',
                            color: activo ? '#000' : 'inherit',
                            cursor: 'pointer'
                          }}
                        >
                          <div>{activo ? `✓ ${c.nombre}` : c.nombre}</div>
                          {c.sub && <div style={{ fontSize: '10px', opacity: 0.75 }}>{c.sub}</div>}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12px', marginBottom: '6px' }}>
                    <strong>Catálogo productos ({productosDesglose.length})</strong>
                    {busquedaProducto.trim() && (
                      <button type="button" className="btn btn-outline btn-sm" style={{ padding: '1px 6px', fontSize: '11px' }} onClick={() => setBusquedaProducto('')}>
                        Ver todos
                      </button>
                    )}
                  </div>
                  <div style={{ maxHeight: '165px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    {productosDesglose.map((p) => {
                      const activo = productosSeleccionados.includes(String(p.id));
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => toggleProductoSeleccionado(p.id)}
                          style={{
                            textAlign: 'left',
                            fontSize: '12px',
                            padding: '5px 8px',
                            borderRadius: '5px',
                            border: '1px solid rgba(255,255,255,0.12)',
                            background: activo ? 'var(--accent)' : 'rgba(255,255,255,0.03)',
                            color: activo ? '#000' : 'inherit',
                            cursor: 'pointer'
                          }}
                        >
                          <div>{activo ? `✓ ${p.nombre}` : p.nombre}</div>
                          {p.codigo && (
                            <div style={{ fontSize: '10px', opacity: 0.75 }}>
                              {p.codigo}{p.unidadMedida ? ` · ${formatearUnidad(p.unidadMedida)}` : ''}
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            {/* Tabla principal: columna principal al inicio con resaltado sutil */}
            <table className="table table-mobile">
              <thead>
                {esModoOrden ? (
                  <tr>
                    <th style={{ ...estiloColPrincipal, color: 'var(--accent)' }}>Nro. Orden</th>
                    <th>Fecha</th>
                    <th>Cliente</th>
                    <th>Producto</th>
                    <th className="text-right">Cantidad</th>
                    <th>Unidad</th>
                    <th className="text-right">Precio Unit.</th>
                    <th className="text-right">Total</th>
                  </tr>
                ) : (
                  <tr>
                    <th style={{ ...estiloColPrincipal, color: 'var(--accent)' }}>Producto</th>
                    <th>Cliente</th>
                    <th className="text-right">Cantidad</th>
                    <th>Unidad</th>
                    <th className="text-right">Precio Unit.</th>
                    <th className="text-right">Total</th>
                  </tr>
                )}
              </thead>
              <tbody>
                {filasAgrupadasPorEmpresa.length > 0 ? (
                  <>
                    {filasAgrupadasPorEmpresa.map((grupo) => (
                      <React.Fragment key={grupo.empresa}>
                        {grupo.filas.map((r, i) => {
                          const keyFila = `${grupo.empresa}-${r.codigo}-${r.fecha}-${r.nroOrden}-${i}`;
                          const tieneDetalle = Array.isArray(r.detalleOrdenes) && r.detalleOrdenes.length > 0;
                          const expandida = !!filasExpandidas[keyFila];

                          return (
                            <React.Fragment key={keyFila}>
                              {esModoOrden ? (
                                <tr>
                                  <td data-label="Nro. Orden" style={estiloColPrincipal}>
                                    {tieneDetalle ? (
                                      <button
                                        type="button"
                                        className="btn btn-outline btn-sm"
                                        onClick={() =>
                                          setFilasExpandidas((prev) => ({ ...prev, [keyFila]: !prev[keyFila] }))
                                        }
                                      >
                                        {r.nroOrden || '-'} ({expandida ? 'Ocultar' : 'Ver detalle'})
                                      </button>
                                    ) : (
                                      r.nroOrden || '-'
                                    )}
                                  </td>
                                  <td data-label="Fecha">{r.fecha}</td>
                                  <td data-label="Cliente" className="rank-name">{r.cliente || grupo.empresa}</td>
                                  <td data-label="Producto">
                                    <div className="rank-name">{r.producto}</div>
                                    <div className="rank-sub">{r.codigo}</div>
                                  </td>
                                  <td data-label="Cantidad" className="text-right font-bold">
                                    {r.cantidad.toLocaleString('es-PE')}
                                  </td>
                                  <td data-label="Unidad" className="font-bold">{formatearUnidad(r.unidad)}</td>
                                  <td data-label="Precio Unit." className="text-right">
                                    {r.moneda === 'USD' ? formatearUSD(r.precioUnitario) : formatearPEN(r.precioUnitario)}
                                  </td>
                                  <td data-label="Total" className="text-right">
                                    {r.moneda === 'USD' ? formatearUSD(r.total) : formatearPEN(r.total)}
                                  </td>
                                </tr>
                              ) : (
                                <tr>
                                  <td data-label="Producto" style={estiloColPrincipal}>
                                    <div className="rank-name">{r.producto}</div>
                                    <div className="rank-sub">{r.codigo}</div>
                                  </td>
                                  <td data-label="Cliente" className="rank-name">{r.cliente || grupo.empresa}</td>
                                  <td data-label="Cantidad" className="text-right font-bold">
                                    {r.cantidad.toLocaleString('es-PE')}
                                  </td>
                                  <td data-label="Unidad" className="font-bold">{formatearUnidad(r.unidad)}</td>
                                  <td data-label="Precio Unit." className="text-right">
                                    {r.moneda === 'USD' ? formatearUSD(r.precioUnitario) : formatearPEN(r.precioUnitario)}
                                  </td>
                                  <td data-label="Total" className="text-right">
                                    {r.moneda === 'USD' ? formatearUSD(r.total) : formatearPEN(r.total)}
                                  </td>
                                </tr>
                              )}
                              {esModoOrden && tieneDetalle && expandida && (
                                <tr>
                                  <td colSpan={colSpanTotal} style={{ background: 'rgba(255,255,255,0.03)' }}>
                                    <table className="table" style={{ margin: 0 }}>
                                      <thead>
                                        <tr>
                                          <th>Fecha</th>
                                          <th>Nro. Orden</th>
                                          <th className="text-right">Cantidad</th>
                                          <th>Unidad</th>
                                          <th className="text-right">Precio Unit.</th>
                                          <th className="text-right">Total</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {r.detalleOrdenes.map((d, j) => (
                                          <tr key={j}>
                                            <td>{d.fecha || r.fecha}</td>
                                            <td>{extraerNroOrden(d) || '-'}</td>
                                            <td className="text-right">{Number(d.cantidad || 0).toLocaleString('es-PE')}</td>
                                            <td>{formatearUnidad(d.unidad_medida ?? d.unidad ?? r.unidad)}</td>
                                            <td className="text-right">
                                              {r.moneda === 'USD'
                                                ? formatearUSD(Number(d.precio_unitario || 0))
                                                : formatearPEN(Number(d.precio_unitario || 0))}
                                            </td>
                                            <td className="text-right">
                                              {r.moneda === 'USD'
                                                ? formatearUSD(Number(d.total || 0))
                                                : formatearPEN(Number(d.total || 0))}
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        })}

                        {grupo.totalesUnidad.map((t) => (
                          <tr
                            key={`sub-${grupo.empresa}-${t.unidad}`}
                            style={{
                              fontWeight: 700,
                              background: 'rgba(245, 184, 46, 0.08)',
                              borderTop: '1px solid rgba(255,255,255,0.16)'
                            }}
                          >
                            <td colSpan={colSpanSubtotal} className="text-right">
                              TOTAL {grupo.empresa} ({t.unidad})
                            </td>
                            <td className="text-right">{t.cantidad.toLocaleString('es-PE')}</td>
                            <td>{t.unidad}</td>
                            <td className="text-right">—</td>
                            <td className="text-right">
                              {t.totalPEN > 0 && t.totalUSD > 0
                                ? `${formatearPEN(t.totalPEN)} / ${formatearUSD(t.totalUSD)}`
                                : t.totalUSD > 0
                                  ? formatearUSD(t.totalUSD)
                                  : formatearPEN(t.totalPEN)}
                            </td>
                          </tr>
                        ))}
                      </React.Fragment>
                    ))}

                    {totalesPorUnidad.map((t) => {
                      const unidadLabel = formatearUnidad(t.unidad);
                      return (
                        <tr
                          key={`total-general-${t.unidad}`}
                          style={{
                            fontWeight: 700,
                            background: 'rgba(255,255,255,0.06)',
                            borderTop: '2px solid rgba(255,255,255,0.28)'
                          }}
                        >
                          <td colSpan={colSpanSubtotal} className="text-right">
                            TOTAL GENERAL ({unidadLabel})
                          </td>
                          <td className="text-right">{t.cantidad.toLocaleString('es-PE')}</td>
                          <td>{unidadLabel}</td>
                          <td className="text-right">—</td>
                          <td className="text-right">
                            {t.totalPEN > 0 && t.totalUSD > 0
                              ? `${formatearPEN(t.totalPEN)} / ${formatearUSD(t.totalUSD)}`
                              : t.totalUSD > 0
                                ? formatearUSD(t.totalUSD)
                                : formatearPEN(t.totalPEN)}
                          </td>
                        </tr>
                      );
                    })}
                  </>
                ) : (
                  <tr>
                    <td colSpan={colSpanTotal} className="text-center py-4 text-muted">
                      {loadingFiltro ? 'Consultando...' : 'Selecciona cliente(s) y/o producto(s) y pulsa Aplicar filtro.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>

            {/* Resumen detallado al pie */}
            {filasConectadasCalendario.length > 0 && (
              <div style={{ marginTop: '18px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '8px' }}>
                  {resumenPorEmpresa.map((emp) => (
                    <div
                      key={emp.empresa}
                      style={{
                        padding: '10px 12px',
                        borderRadius: '6px',
                        border: '1px solid rgba(255,255,255,0.14)',
                        background: 'rgba(255,255,255,0.02)',
                        fontSize: '12px'
                      }}
                    >
                      <div style={{ fontWeight: 700, marginBottom: '4px' }}>
                        {emp.empresa} ({emp.registros} filas)
                      </div>
                      {emp.unidades.map((u) => (
                        <div key={u.unidad}>
                          <strong>{u.unidad}:</strong> {u.cantidad.toLocaleString('es-PE')}
                          {u.totalPEN > 0 ? ` · ${formatearPEN(u.totalPEN)}` : ''}
                          {u.totalUSD > 0 ? ` · ${formatearUSD(u.totalUSD)}` : ''}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>

                <div>
                  <h4 style={{ margin: '0 0 8px', fontSize: '13px' }}>
                    Resumen detallado por empresa, producto y unidad
                  </h4>
                  <table className="table table-mobile">
                    <thead>
                      <tr>
                        <th>Cliente</th>
                        <th>Producto</th>
                        <th className="text-right">Filas</th>
                        <th className="text-right">Cantidad</th>
                        <th>Unidad</th>
                        <th className="text-right">Total PEN</th>
                        <th className="text-right">Total USD</th>
                      </tr>
                    </thead>
                    <tbody>
                      {resumenDetalladoProductos.map((item) => (
                        <tr key={`${item.empresa}-${item.codigo}-${item.unidad}`}>
                          <td>{item.empresa}</td>
                          <td>
                            <div className="rank-name">{item.producto}</div>
                            <div className="rank-sub">{item.codigo}</div>
                          </td>
                          <td className="text-right">{item.ordenes}</td>
                          <td className="text-right font-bold">{item.cantidad.toLocaleString('es-PE')}</td>
                          <td>{item.unidad}</td>
                          <td className="text-right">{item.totalPEN > 0 ? formatearPEN(item.totalPEN) : '—'}</td>
                          <td className="text-right">{item.totalUSD > 0 ? formatearUSD(item.totalUSD) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Top 10 Productos y Top 10 Clientes */}
      <div className="analytics-grid" style={{ marginTop: '20px' }}>
        <div className="analytics-card">
          <div className="card-header">
            <h3 className="card-title"><BarChart3 size={18} className="mr-2" />Top 10 Productos</h3>
          </div>
          <div className="card-body">
            <table className="table table-mobile">
              <thead>
                <tr>
                  <th>Producto</th>
                  <th className="text-right">Cant.</th>
                  <th className="text-right">Total PEN</th>
                  <th className="text-right">Total USD</th>
                </tr>
              </thead>
              <tbody>
                {(resumen?.top_productos || []).map((p) => (
                  <tr key={p.id_producto || p.codigo}>
                    <td>
                      <div className="rank-name">{p.nombre}</div>
                      <div className="rank-sub">{p.codigo}</div>
                    </td>
                    <td className="text-right">{Number(p.total_cantidad || 0).toLocaleString('es-PE')}</td>
                    <td className="text-right">{formatearPEN(p.valor_pen)}</td>
                    <td className="text-right">{formatearUSD(p.valor_usd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="analytics-card">
          <div className="card-header">
            <h3 className="card-title"><UserCheck size={18} className="mr-2" />Top 10 Clientes</h3>
          </div>
          <div className="card-body">
            <table className="table table-mobile">
              <thead>
                <tr>
                  <th>Cliente</th>
                  <th className="text-right">Órd.</th>
                  <th className="text-right">Monto PEN</th>
                  <th className="text-right">Monto USD</th>
                </tr>
              </thead>
              <tbody>
                {(resumen?.top_clientes || []).map((c) => (
                  <tr key={c.id_cliente || c.razon_social}>
                    <td className="rank-name">{c.razon_social}</td>
                    <td className="text-right">{c.total_ordenes ?? 0}</td>
                    <td className="text-right">{formatearPEN(c.monto_pen)}</td>
                    <td className="text-right">{formatearUSD(c.monto_usd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Top Producción Finalizada */}
      <div className="analytics-card" style={{ marginTop: '20px' }}>
        <div className="card-header">
          <h3 className="card-title"><Factory size={18} className="mr-2" />Top Producción Finalizada</h3>
        </div>
        <div className="card-body">
          {produccionFinalizada.length === 0 ? (
            <p className="text-muted text-center">No hay datos de producción finalizada en este periodo</p>
          ) : (
            <table className="table table-mobile">
              <thead>
                <tr>
                  <th>Producto</th>
                  <th className="text-right">Órd. Finalizadas</th>
                  <th className="text-right">Cant. Producida</th>
                  <th>Desglose por Supervisor (Órdenes)</th>
                </tr>
              </thead>
              <tbody>
                {produccionFinalizada.map((op, i) => (
                  <tr key={`${op.codigo || op.producto}-${i}`}>
                    <td>{op.producto}</td>
                    <td className="text-right">{op.total_ordenes}</td>
                    <td className="text-right">{Number(op.cantidad_total || 0).toLocaleString('es-PE')}</td>
                    <td>{op.desglose_supervisores || 'Sin asignar'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Valorización de Almacén y Stock Crítico */}
      <div className="analytics-grid" style={{ marginTop: '20px' }}>
        <div className="analytics-card">
          <div className="card-header">
            <h3 className="card-title"><Box size={18} className="mr-2" />Valorización de Almacén</h3>
          </div>
          <div className="card-body" style={{ height: 320 }}>
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={prepararDatosPieChart()}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={55}
                  outerRadius={95}
                >
                  {prepararDatosPieChart().map((entry, i) => (
                    <Cell key={entry.name || i} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip formatter={(v) => formatearPEN(v)} />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="analytics-card">
          <div className="card-header">
            <h3 className="card-title"><AlertTriangle size={18} className="mr-2" />Stock Crítico</h3>
          </div>
          <div className="card-body" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: 240 }}>
            <AlertTriangle size={40} color="#e74c3c" />
            <h2 style={{ margin: '10px 0 4px', color: '#e74c3c' }}>{resumen?.productos_stock_bajo ?? 0}</h2>
            <span className="text-muted">Productos requieren reposición</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export default Dashboard;