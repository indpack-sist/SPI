import { useEffect, useState, useCallback, useMemo } from 'react';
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
  FileSpreadsheet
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
import { exportarReporteClienteExcel } from '../../utils/reporteVentasClienteXLSX';
import './Dashboard.css';

function Dashboard() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [resumen, setResumen] = useState(null);
  const [produccionFinalizada, setProduccionFinalizada] = useState([]);
  const [tipoCambio, setTipoCambio] = useState(null);

  const [filtroPeriodo, setFiltroPeriodo] = useState('mes');
  const [fechas, setFechas] = useState({
    inicio: new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().split('T')[0],
    fin: new Date().toISOString().split('T')[0]
  });

  // Estados agregados: consulta avanzada por cliente, producto, cantidad y fecha
  const [clientesFiltro, setClientesFiltro] = useState([]);
  const [productosFiltro, setProductosFiltro] = useState([]);
  const [clienteIdFiltro, setClienteIdFiltro] = useState('TODOS');
  const [productoIdFiltro, setProductoIdFiltro] = useState('TODOS');
  const [tipoFechaFiltro, setTipoFechaFiltro] = useState('anio');
  const [agrupacionFiltro, setAgrupacionFiltro] = useState('producto');
  const [monedaFiltro, setMonedaFiltro] = useState('TODAS');
  const [cantMinFiltro, setCantMinFiltro] = useState('');
  const [cantMaxFiltro, setCantMaxFiltro] = useState('');
  const [fechasFiltro, setFechasFiltro] = useState({
    inicio: `${new Date().getFullYear()}-01-01`,
    fin: new Date().toISOString().split('T')[0]
  });
  const [filasFiltro, setFilasFiltro] = useState([]);
  const [loadingFiltro, setLoadingFiltro] = useState(false);
  const [exportandoFiltro, setExportandoFiltro] = useState(false);

  const [busquedaProducto, setBusquedaProducto] = useState('');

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
      try {
        if (typeof dashboard.getClientes === 'function') {
          const rCli = await dashboard.getClientes();
          const listCli = Array.isArray(rCli.data) ? rCli.data : rCli.data?.data || [];
          if (active && listCli.length) setClientesFiltro(listCli);
        }
      } catch {}
      try {
        if (typeof dashboard.getProductosConCosto === 'function') {
          const rProd = await dashboard.getProductosConCosto();
          const listProd = Array.isArray(rProd.data) ? rProd.data : rProd.data?.productos || [];
          if (active && listProd.length) setProductosFiltro(listProd);
        }
      } catch {}
    })();
    return () => {
      active = false;
    };
  }, []);

  const productosFiltrados = useMemo(() => {
    const q = busquedaProducto.trim().toLowerCase();
    if (!q) return productosFiltro;
    return productosFiltro.filter((p) =>
      `${p.codigo || ''} ${p.nombre || ''}`.toLowerCase().includes(q)
    );
  }, [productosFiltro, busquedaProducto]);

  const consultarReporteCombinado = useCallback(async () => {
    try {
      setLoadingFiltro(true);
      setError(null);

      const params = {
        fecha_inicio: fechasFiltro.inicio,
        fecha_fin: fechasFiltro.fin,
        tipo_fecha: tipoFechaFiltro,
        agrupacion: agrupacionFiltro,
        ...(clienteIdFiltro !== 'TODOS' ? { id_cliente: clienteIdFiltro } : {}),
        ...(productoIdFiltro !== 'TODOS' ? { id_producto: productoIdFiltro } : {}),
        ...(monedaFiltro !== 'TODAS' ? { moneda: monedaFiltro } : {}),
        ...(cantMinFiltro !== '' ? { cantidad_min: cantMinFiltro } : {}),
        ...(cantMaxFiltro !== '' ? { cantidad_max: cantMaxFiltro } : {})
      };

      let filas = [];
      if (typeof dashboard.getVentasPorCliente === 'function') {
        const res = await dashboard.getVentasPorCliente(params);
        filas = Array.isArray(res.data) ? res.data : res.data?.data || [];
 
      } else {
        const qs = new URLSearchParams(params).toString();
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
          throw new Error(`HTTP ${res.status} en /api/dashboard/ventas-cliente: ${serverMsg || 'sin detalle'}`);
        }
        const json = parsed ?? {};
        filas = Array.isArray(json) ? json : json?.data || [];
      }

      setFilasFiltro(
        filas.map((r) => ({
          fecha: r.fecha || '',
          nroOrden: r.nro_orden || '',
          cliente: r.cliente || '',
          codigo: r.codigo || '',
          producto: r.producto || '',
          unidad: r.unidad || 'UND',
          cantidad: Number(r.cantidad || 0),
          precioUnitario: Number(r.precio_unitario || 0),
          moneda: (r.moneda || 'PEN').toUpperCase(),
          total: Number(r.total || 0)
        }))
      );
    } catch (err) {
      setError(err?.response?.data?.error || err?.message || 'Error al filtrar ventas');
      setFilasFiltro([]);

    } finally {
      setLoadingFiltro(false);
    }
  }, [
    fechasFiltro.inicio,
    fechasFiltro.fin,
    tipoFechaFiltro,
    agrupacionFiltro,
    clienteIdFiltro,
    productoIdFiltro,
    monedaFiltro,
    cantMinFiltro,
    cantMaxFiltro
  ]);

  const nombreClienteFiltro = useMemo(() => {
    if (clienteIdFiltro === 'TODOS') return 'TODOS LOS CLIENTES';
    const cli = clientesFiltro.find((c) => String(c.id_cliente ?? c.id) === String(clienteIdFiltro));
    return cli?.razon_social || cli?.nombre || `Cliente #${clienteIdFiltro}`;
  }, [clienteIdFiltro, clientesFiltro]);

  const handleExportarFiltroExcel = async () => {
    try {
      setExportandoFiltro(true);
      setError(null);
      await exportarReporteClienteExcel({
        clienteNombre: nombreClienteFiltro,
        fechaInicio: fechasFiltro.inicio,
        fechaFin: fechasFiltro.fin,
        tipoCambio: tipoCambio?.promedio ?? 3.765,
        detalleOrdenes: filasFiltro
      });
    } catch (err) {
      setError(err?.message || 'No se pudo generar el Excel');
    } finally {
      setExportandoFiltro(false);
    }
  };

  const aplicarFiltroPredefinido = (periodo) => {
    setFiltroPeriodo(periodo);
    const hoy = new Date();
    let inicio = new Date();
    const fin = new Date();

    if (periodo === 'hoy') {
      inicio = hoy;
    } else if (periodo === 'mes') {
      inicio = new Date(hoy.getFullYear(), hoy.getMonth(), 1);
    } else if (periodo === '30dias') {
      inicio = new Date();
      inicio.setDate(hoy.getDate() - 30);
    } else if (periodo === 'anio') {
      inicio = new Date(hoy.getFullYear(), 0, 1);
    }

    const fInicio = inicio.toISOString().split('T')[0];
    const fFin = fin.toISOString().split('T')[0];

    setFechas({ inicio: fInicio, fin: fFin });
    cargarDatos(fInicio, fFin);
  };

  const manejarAplicarCustom = () => {
    cargarDatos(fechas.inicio, fechas.fin);
  };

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

  if (loading && !resumen) return <Loading variant="detail" />;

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
          <button onClick={() => cargarDatos(fechas.inicio, fechas.fin)} className="btn btn-outline" disabled={loading}>
            <RefreshCw size={16} className={loading ? 'spinner' : ''} />
            Actualizar
          </button>
        </div>
      </div>

      <div className="date-filters">
        <div className="flex gap-2">
          <button onClick={() => aplicarFiltroPredefinido('hoy')} className={`filter-btn ${filtroPeriodo === 'hoy' ? 'active' : ''}`}>Hoy</button>
          <button onClick={() => aplicarFiltroPredefinido('mes')} className={`filter-btn ${filtroPeriodo === 'mes' ? 'active' : ''}`}>Este Mes</button>
          <button onClick={() => aplicarFiltroPredefinido('30dias')} className={`filter-btn ${filtroPeriodo === '30dias' ? 'active' : ''}`}>30 Días</button>
          <button onClick={() => aplicarFiltroPredefinido('anio')} className={`filter-btn ${filtroPeriodo === 'anio' ? 'active' : ''}`}>Este Año</button>
        </div>
        <div className="custom-date-picker">
          <Calendar size={14} className="text-muted" />
          <input type="date" className="date-input" value={fechas.inicio} onChange={(e) => setFechas({ ...fechas, inicio: e.target.value })} />
          <span className="text-muted">al</span>
          <input type="date" className="date-input" value={fechas.fin} onChange={(e) => setFechas({ ...fechas, fin: e.target.value })} />
          <button onClick={manejarAplicarCustom} className="btn btn-primary btn-sm ml-2">Aplicar</button>
        </div>
      </div>

      {error && <Alert type="error" message={error} onClose={() => setError(null)} />}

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

      <div className="analytics-grid">
        <div className="analytics-card">
          <div className="card-header">
            <h3 className="card-title"><BarChart3 size={18} className="mr-2" /> Top 10 Productos</h3>
          </div>
          <div className="card-body">

  {filasFiltro.length > 0 && (
              <div className="date-filters" style={{ marginBottom: '12px', gap: '16px' }}>
                <span><strong>Registros:</strong> {filasFiltro.length}</span>
                <span>
                  <strong>Cantidad:</strong>{' '}
                  {filasFiltro.reduce((acc, r) => acc + (Number(r.cantidad) || 0), 0).toLocaleString()}
                </span>
                <span>
                  <strong>Total PEN:</strong>{' '}
                  {formatearPEN(
                    filasFiltro
                      .filter((r) => r.moneda !== 'USD')
                      .reduce((acc, r) => acc + (Number(r.total) || 0), 0)
                  )}
                </span>
                <span>
                  <strong>Total USD:</strong>{' '}
                  {formatearUSD(
                    filasFiltro
                      .filter((r) => r.moneda === 'USD')
                      .reduce((acc, r) => acc + (Number(r.total) || 0), 0)
                  )}
                </span>
              </div>
            )}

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
                {resumen?.top_productos?.map((p) => (
                  <tr key={p.id_producto}>
                    <td data-label="Producto">
                      <div className="rank-name">{p.nombre}</div>
                      <div className="rank-sub">{p.codigo}</div>
                    </td>
                    <td data-label="Cant." className="text-right font-bold">{p.total_cantidad}</td>
                    <td data-label="Total PEN" className="text-right">{formatearPEN(p.valor_pen)}</td>
                    <td data-label="Total USD" className="text-right">{formatearUSD(p.valor_usd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="analytics-card">
          <div className="card-header">
            <h3 className="card-title"><UserCheck size={18} className="mr-2" /> Top 10 Clientes</h3>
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
                {resumen?.top_clientes?.map((c) => (
                  <tr key={c.id_cliente}>
                    <td data-label="Cliente" className="rank-name">{c.razon_social}</td>
                    <td data-label="Órd." className="text-right font-bold">{c.total_ordenes}</td>
                    <td data-label="Monto PEN" className="text-right">{formatearPEN(c.monto_pen)}</td>
                    <td data-label="Monto USD" className="text-right">{formatearUSD(c.monto_usd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="analytics-grid" style={{ marginTop: '20px', gridTemplateColumns: '1fr' }}>
        <div className="analytics-card">
          <div className="card-header">
            <h3 className="card-title"><Factory size={18} className="mr-2" /> Top Producción Finalizada</h3>
          </div>
          <div className="card-body">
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
                {produccionFinalizada && produccionFinalizada.length > 0 ? (
                  produccionFinalizada.map((p, idx) => (
                    <tr key={idx}>
                      <td data-label="Producto">
                        <div className="rank-name">{p.producto}</div>
                        <div className="rank-sub">{p.codigo}</div>
                      </td>
                      <td data-label="Órd. Finalizadas" className="text-right font-bold">{p.total_ordenes}</td>
                      <td data-label="Cant. Producida" className="text-right">{p.cantidad_total.toLocaleString()}</td>
                      <td data-label="Supervisor">
                        <div className="supervisor-breakdown">{p.desglose_supervisores}</div>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan="4" className="text-center py-4 text-muted">No hay datos de producción finalizada en este periodo</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="charts-grid">
        <div className="card chart-card">
          <div className="card-header"><h3 className="card-title">Valorización de Almacén</h3></div>
          <div className="card-body">
            <ResponsiveContainer width="100%" height={300}>
              <PieChart>
                <Pie data={prepararDatosPieChart()} cx="50%" cy="50%" innerRadius={60} outerRadius={100} dataKey="value">
                  {prepararDatosPieChart().map((entry, index) => <Cell key={index} fill={entry.color} />)}
                </Pie>
                <Tooltip />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="card chart-card">
          <div className="card-header"><h3 className="card-title">Stock Crítico</h3></div>
          <div className="card-body flex items-center justify-center">
            <div className="text-center">
              <AlertTriangle size={48} className="text-danger mb-2 mx-auto" />
              <h2 className="text-3xl font-bold text-danger">{resumen?.productos_stock_bajo}</h2>
              <p className="text-muted">Productos requieren reposición</p>
            </div>
          </div>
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
            <div className="date-filters" style={{ marginBottom: '14px', flexWrap: 'wrap', gap: '8px' }}>
              <select className="date-input" value={clienteIdFiltro} onChange={(e) => setClienteIdFiltro(e.target.value)}>
                <option value="TODOS">Todos los clientes</option>
                {clientesFiltro.map((c) => (
                  <option key={c.id_cliente ?? c.id} value={c.id_cliente ?? c.id}>
                    {c.razon_social || c.nombre}
                  </option>
                ))}
              </select>

              <input
                type="text"
                className="date-input"
                style={{ width: '190px' }}
                placeholder="Buscar producto (código/nombre)"
                value={busquedaProducto}
                onChange={(e) => {
                  const val = e.target.value;
                  setBusquedaProducto(val);
                  if (!val.trim()) {
                    setProductoIdFiltro('TODOS');
                  } else if (productosFiltrados.length === 1) {
                    const unico = productosFiltrados[0];
                    setProductoIdFiltro(String(unico.id_producto ?? unico.codigo));
                  }
                }}
              />

              <select
                className="date-input"
                value={productoIdFiltro}
                onChange={(e) => setProductoIdFiltro(e.target.value)}
              >
                <option value="TODOS">Todos los productos ({productosFiltrados.length})</option>
                {productosFiltrados.map((p) => (
                  <option key={p.id_producto ?? p.codigo} value={p.id_producto ?? p.codigo}>
                    {p.codigo ? `${p.codigo} - ` : ''}{p.nombre}
                  </option>
                ))}
              </select>

              <select className="date-input" value={tipoFechaFiltro} onChange={(e) => setTipoFechaFiltro(e.target.value)}>
                <option value="anio">Fecha: Año</option>
                <option value="mes">Fecha: Mes</option>
                <option value="semana">Fecha: Semana</option>
                <option value="dia">Fecha: Día</option>
                <option value="rango">Fecha: Rango</option>
              </select>
 
                          <select className="date-input" value={agrupacionFiltro} onChange={(e) => setAgrupacionFiltro(e.target.value)}>
                <option value="producto">Agrupar: Producto</option>
                <option value="periodo">Agrupar: Periodo</option>
                <option value="orden">Agrupar: Orden de venta</option>
                <option value="detalle">Agrupar: Detalle</option>
              </select>

              

              <select className="date-input" value={monedaFiltro} onChange={(e) => setMonedaFiltro(e.target.value)}>
                <option value="TODAS">PEN y USD</option>
                <option value="PEN">Solo PEN</option>
                <option value="USD">Solo USD</option>
              </select>

              <input
                type="number"
                className="date-input"
                style={{ width: '110px' }}
                placeholder="Cant. mín"
                value={cantMinFiltro}
                onChange={(e) => setCantMinFiltro(e.target.value)}
              />
              <input
                type="number"
                className="date-input"
                style={{ width: '110px' }}
                placeholder="Cant. máx"
                value={cantMaxFiltro}
                onChange={(e) => setCantMaxFiltro(e.target.value)}
              />

              <div className="custom-date-picker">
                <Calendar size={14} className="text-muted" />
                <input
                  type="date"
                  className="date-input"
                  value={fechasFiltro.inicio}
                  onChange={(e) => setFechasFiltro({ ...fechasFiltro, inicio: e.target.value })}
                />
                <span className="text-muted">al</span>
                <input
                  type="date"
                  className="date-input"
                  value={fechasFiltro.fin}
                  onChange={(e) => setFechasFiltro({ ...fechasFiltro, fin: e.target.value })}
                />
                <button
                  type="button"
                  onClick={consultarReporteCombinado}
                  className="btn btn-primary btn-sm ml-2"
                  disabled={loadingFiltro}
                >
                  {loadingFiltro ? 'Filtrando...' : 'Filtrar'}
                </button>
                <button
                  type="button"
                  onClick={handleExportarFiltroExcel}
                  className="btn btn-outline btn-sm ml-2"
                  disabled={exportandoFiltro || filasFiltro.length === 0}
                >
                  {exportandoFiltro ? 'Generando...' : 'Excel'}
                </button>
              </div>
            </div>

            {filasFiltro.length > 0 && (
              <div className="date-filters" style={{ marginBottom: '12px', gap: '16px' }}>
                <span><strong>Registros:</strong> {filasFiltro.length}</span>
                <span>
                  <strong>Cantidad:</strong>{' '}
                  {filasFiltro.reduce((acc, r) => acc + (Number(r.cantidad) || 0), 0).toLocaleString()}
                </span>
                <span>
                  <strong>Total PEN:</strong>{' '}
                  {formatearPEN(
                    filasFiltro
                      .filter((r) => r.moneda !== 'USD')
                      .reduce((acc, r) => acc + (Number(r.total) || 0), 0)
                  )}
                </span>
                <span>
                  <strong>Total USD:</strong>{' '}
                  {formatearUSD(
                    filasFiltro
                      .filter((r) => r.moneda === 'USD')
                      .reduce((acc, r) => acc + (Number(r.total) || 0), 0)
                  )}
                </span>
              </div>
            )}

            <table className="table table-mobile">
<thead>
                <tr>
                  <th>Fecha / Periodo</th>
                  {agrupacionFiltro === 'orden' && <th>Nro. Orden</th>}
                  <th>Cliente</th>
                  <th>Producto</th>
                  <th className="text-right">Cantidad</th>
                  <th className="text-right">Precio Unit.</th>
                  <th className="text-right">Total</th>
                </tr>
              </thead>

              <tbody>
                {filasFiltro.length > 0 ? (
                  filasFiltro.map((r, i) => (
                    <tr key={`${r.codigo}-${r.fecha}-${r.nroOrden}-${i}`}>
                      <td data-label="Fecha">{r.fecha}</td>
                      {agrupacionFiltro === 'orden' && (
                        <td data-label="Nro. Orden" className="font-bold">{r.nroOrden || '-'}</td>
                      )}
                      <td data-label="Cliente" className="rank-name">{r.cliente || nombreClienteFiltro}</td>
                      <td data-label="Producto">
                        <div className="rank-name">{r.producto}</div>
                        <div className="rank-sub">{r.codigo}</div>
                      </td>
                      <td data-label="Cantidad" className="text-right font-bold">{r.cantidad.toLocaleString()}</td>
                      <td data-label="Precio Unit." className="text-right">
                        {r.moneda === 'USD' ? formatearUSD(r.precioUnitario) : formatearPEN(r.precioUnitario)}
                      </td>
                      <td data-label="Total" className="text-right">
                        {r.moneda === 'USD' ? formatearUSD(r.total) : formatearPEN(r.total)}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={agrupacionFiltro === 'orden' ? 7 : 6} className="text-center py-4 text-muted">
                      {loadingFiltro ? 'Consultando...' : 'Configura tus filtros y pulsa Filtrar para ver o exportar a Excel.'}
                    </td>
                  </tr>
                )}
              </tbody>



            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

export default Dashboard;