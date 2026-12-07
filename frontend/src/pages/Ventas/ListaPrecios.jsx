import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { clientesAPI, listasPreciosAPI, productosAPI, tipoCambioAPI } from '../../config/api';
import { useAuth } from '../../context/AuthContext';
import Modal from '../../components/UI/Modal';
import Loading from '../../components/UI/Loading';
import Alert from '../../components/UI/Alert';
import './Ventas.css';
import ModalTipoCambio from '../../components/Ventas/ModalTipoCambio';
import { Search, FileText, Plus, Package, Save, Edit, Trash2, Tag, Eye, EyeOff, History, Lock, User, AlertTriangle, CheckCircle2 } from 'lucide-react';

function ListaPrecios() {
  const navigate = useNavigate();
  const { user } = useAuth();

  const puedeEditar = (lista) => !lista?.creado_por || Number(lista.creado_por) === Number(user?.id);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(null);

  const [clientes, setClientes] = useState([]);
  const [busqueda, setBusqueda] = useState('');
  const [clienteSel, setClienteSel] = useState(null);
  
  const [listas, setListas] = useState([]);
  const [detalleLista, setDetalleLista] = useState([]);
  const [seleccionados, setSeleccionados] = useState([]);
  const [listaSeleccionadaID, setListaSeleccionadaID] = useState(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [productosCatalogo, setProductosCatalogo] = useState([]);
  const [busquedaProdModal, setBusquedaProdModal] = useState('');
  const [mostrarSoloIncluidos, setMostrarSoloIncluidos] = useState(false);
  
  const [modoEdicion, setModoEdicion] = useState(false);
  const [idListaEditar, setIdListaEditar] = useState(null);

  const [historialModalOpen, setHistorialModalOpen] = useState(false);
  const [historialData, setHistorialData] = useState([]);
  const [historialLista, setHistorialLista] = useState(null);
  
  const [nuevaLista, setNuevaLista] = useState({
    nombre_lista: '',
    moneda: '',
    items: {}
  });
  const [monedaItems, setMonedaItems] = useState({});
  const [loteActivo, setLoteActivo] = useState({});
  const [preciosAnteriores, setPreciosAnteriores] = useState({});
  const [avisoModal, setAvisoModal] = useState({ open: false, tipo: 'warning', titulo: '', mensaje: '' });

  const [seleccionadosDerecha, setSeleccionadosDerecha] = useState({});
  const [confirmarQuitarModal, setConfirmarQuitarModal] = useState({
    open: false,
    idsConfirmados: [],
    idsLote: [],
    mensaje: ''
  });
  const [confirmarEliminarListaModal, setConfirmarEliminarListaModal] = useState({
    open: false,
    lista: null
  });

  const mostrarAviso = (titulo, mensaje, tipo = 'warning') => {
    setAvisoModal({ open: true, tipo, titulo, mensaje });
  };

  const [tipoCambio, setTipoCambio] = useState(null);
  const [tipoCambioFecha, setTipoCambioFecha] = useState(null);
  const [modalTCAbierto, setModalTCAbierto] = useState(false);
  const [monedaPendiente, setMonedaPendiente] = useState(null);
  const [loadingTC, setLoadingTC] = useState(false);

  useEffect(() => {
    cargarDatosIniciales();
    obtenerTipoCambio();
  }, []);

  const cargarDatosIniciales = async () => {
    try {
      const [resClientes, resProductos] = await Promise.all([
        clientesAPI.getAll({ estado: 'Activo' }),
        productosAPI.getAllConCosto()
      ]);
      
      if (resClientes.data.success) setClientes(resClientes.data.data);
      if (resProductos.data.success) {
        const terminados = resProductos.data.data.filter(
          p => p.estado === 'Activo' && Number(p.id_tipo_inventario) === 3
        );
        setProductosCatalogo(terminados);
      }
    } catch (err) {
      console.error(err);
      setError('Error al cargar datos iniciales');
    }
  };

  const seleccionarCliente = async (cliente) => {
    setLoading(true);
    setClienteSel(cliente);
    setBusqueda('');
    setListaSeleccionadaID(null);
    try {
      const res = await listasPreciosAPI.getByCliente(cliente.id_cliente);
      if (res.data.success) setListas(res.data.data);
      setDetalleLista([]);
      setSeleccionados([]);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const verDetalle = async (lista) => {
    setLoading(true);
    setListaSeleccionadaID(lista.id_lista);
    try {
      const res = await listasPreciosAPI.getDetalle(lista.id_lista);
      if (res.data.success) {
        setDetalleLista(res.data.data.map(i => ({ 
          ...i, 
          moneda: normalizarMoneda(i.moneda || lista.moneda),
          precio_unitario: i.precio_especial 
        })));
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const toggleSeleccion = (item) => {
    if (seleccionados.find(s => s.id_producto === item.id_producto)) {
      setSeleccionados(seleccionados.filter(s => s.id_producto !== item.id_producto));
    } else {
      setSeleccionados([...seleccionados, item]);
    }
  };

  const generarCotizacion = () => {
    navigate('/ventas/cotizaciones/nueva', {
      state: {
        clientePreseleccionado: clienteSel,
        productosPreseleccionados: seleccionados.map(s => ({
          id_producto: s.id_producto,
          codigo_producto: s.codigo,
          producto: s.producto,
          unidad_medida: s.unidad_medida,
          precio_base: s.precio_especial,
          precio_unitario: s.precio_especial,
          cantidad: 1,
          moneda: s.moneda
        }))
      }
    });
  };

  const cerrarModalPrincipal = () => {
    setModalOpen(false);
    setModalTCAbierto(false);
    setMonedaPendiente(null);
    setAvisoModal({ open: false, tipo: 'warning', titulo: '', mensaje: '' });
    setConfirmarQuitarModal({ open: false, idsConfirmados: [], idsLote: [], mensaje: '' });
    setLoteActivo({});
    setPreciosAnteriores({});
    setSeleccionadosDerecha({});
    setLoading(false);
  };

  const abrirModalNuevaLista = () => {
    if (!clienteSel) return;
    setModoEdicion(false);
    setIdListaEditar(null);
    setMostrarSoloIncluidos(false);
    setBusquedaProdModal('');
    setNuevaLista({
      nombre_lista: '',
      moneda: '',
      items: {}
    });
    setMonedaItems({});
    setLoteActivo({});
    setPreciosAnteriores({});
    setSeleccionadosDerecha({});
    setModalOpen(true);
  };

  const abrirModalEditarLista = async (e, lista) => {
    e.stopPropagation();
    if (!clienteSel) return;
    if (!puedeEditar(lista)) {
      mostrarAviso(
        'Acceso restringido',
        `Solo ${lista.creador_nombre || 'el usuario que la creó'} puede editar esta lista de precios.`,
        'warning'
      );
      return;
    }

    setModoEdicion(true);
    setIdListaEditar(lista.id_lista);
    setMostrarSoloIncluidos(false);
    setBusquedaProdModal('');
    
    try {
      setLoading(true);
      const res = await listasPreciosAPI.getDetalle(lista.id_lista);
      
      const itemsMap = {};
      const monedasMap = {};
            if (res.data.success) {
        res.data.data.forEach(item => {
          itemsMap[item.id_producto] = parseFloat(item.precio_especial).toFixed(2);
          monedasMap[item.id_producto] = normalizarMoneda(item.moneda || lista.moneda);
        });
      }

      setNuevaLista({
        nombre_lista: lista.nombre_lista,
        moneda: '',
        items: itemsMap
      });
      setMonedaItems(monedasMap);
      setLoteActivo({});
      setPreciosAnteriores({});
      setSeleccionadosDerecha({});
      setModalOpen(true);
    } catch (err) {
      console.error(err);
      setError('Error al cargar datos de la lista');
    } finally {
      setLoading(false);
    }
  };

  const solicitarEliminarLista = (e, lista) => {
    e.stopPropagation();
    if (!puedeEditar(lista)) {
      mostrarAviso(
        'Acceso restringido',
        `Solo ${lista.creador_nombre || 'el usuario que la creó'} puede eliminar esta lista de precios.`,
        'warning'
      );
      return;
    }
    setConfirmarEliminarListaModal({ open: true, lista });
  };

  const ejecutarEliminarLista = async () => {
    const lista = confirmarEliminarListaModal.lista;
    if (!lista) return;
    const idLista = lista.id_lista;

    setConfirmarEliminarListaModal({ open: false, lista: null });

    try {
      setLoading(true);
      const res = await listasPreciosAPI.delete(idLista);
      if (res.data.success) {
        setSuccess('Lista eliminada correctamente');
        if (listaSeleccionadaID === idLista) {
          setDetalleLista([]);
          setListaSeleccionadaID(null);
        }
        await seleccionarCliente(clienteSel);
      } else {
        setError(res.data.error || 'No se pudo eliminar la lista');
      }
    } catch (err) {
      console.error(err);
      setError(err?.response?.data?.error || 'Error al eliminar la lista');
    } finally {
      setLoading(false);
    }
  };

  const verHistorial = async (e, lista) => {
    e.stopPropagation();
    setHistorialLista(lista);
    setHistorialData([]);
    try {
      setLoading(true);
      const res = await listasPreciosAPI.getHistorial(lista.id_lista);
      if (res.data.success) setHistorialData(res.data.data);
      setHistorialModalOpen(true);
    } catch (err) {
      console.error(err);
      setError('Error al cargar el historial de precios');
    } finally {
      setLoading(false);
    }
  };

  const fmtFecha = (f) => {
    if (!f) return '—';
    const [y, m, d] = String(f).slice(0, 10).split('-');
    return `${d}/${m}/${y}`;
  };

  const fmtPrecio = (valor, moneda) => {
    if (valor === null || valor === undefined) return null;
    return `${moneda === 'USD' ? '$' : 'S/'} ${parseFloat(valor).toFixed(2)}`;
  };

  const calcVariacion = (anterior, nuevo, moneda) => {
    if (anterior === null || anterior === undefined) return null;
    if (nuevo === null || nuevo === undefined) return null;
    const a = parseFloat(anterior);
    const n = parseFloat(nuevo);
    const delta = n - a;
    const pct = a !== 0 ? (delta / a) * 100 : null;
    const simbolo = moneda === 'USD' ? '$' : 'S/';
    const signo = delta > 0 ? '+' : delta < 0 ? '−' : '';
    const abs = Math.abs(delta).toFixed(2);
    return {
      delta,
      monto: `${signo}${simbolo} ${abs}`,
      pct: pct === null ? null : `${signo}${Math.abs(pct).toFixed(1)}%`,
    };
  };

  const handlePrecioChange = (idProducto, valor) => {
    setNuevaLista(prev => ({
      ...prev,
      items: {
        ...prev.items,
        [idProducto]: valor
      }
    }));
  };
  
  const normalizarMoneda = (m) => {
    const raw = String(m || 'PEN').trim().toUpperCase();
    return raw === '$' || raw === 'USD' ? 'USD' : 'PEN';
  };

  const obtenerMonedaNativa = (producto) => {
    const raw = String(producto?.moneda || 'S/').trim().toUpperCase();
    return raw === '$' || raw === 'USD' ? 'USD' : 'PEN';
  };

  const quitarBorradorDirecto = (idProducto) => {
    const idStr = String(idProducto);
    setLoteActivo(prev => {
      const copy = { ...prev };
      delete copy[idStr];
      delete copy[idProducto];
      return copy;
    });
  };

  const handleToggleProductoEnLista = (idProducto, precioNativo, monedaNativa = 'PEN') => {
    if (nuevaLista.items[idProducto] !== undefined) return;

    if (loteActivo[idProducto] !== undefined) {
      quitarBorradorDirecto(idProducto);
      return;
    }

    const val = parseFloat(precioNativo);
    setLoteActivo(prev => ({
      ...prev,
      [idProducto]: {
        precio: !isNaN(val) && val > 0 ? val.toFixed(2) : '0.00',
        moneda: normalizarMoneda(monedaNativa)
      }
    }));
  };

  const solicitarQuitarIndividual = (idProd) => {
    const prod = productosCatalogo.find(p => String(p.id_producto) === String(idProd));
    const nombre = prod?.nombre || `Producto #${idProd}`;
    setConfirmarQuitarModal({
      open: true,
      idsConfirmados: [String(idProd)],
      idsLote: [],
      mensaje: `¿Seguro que deseas eliminar "${nombre}" de la lista seleccionada?`
    });
  };

  const handlePrecioLoteChange = (idProducto, valor) => {
    setLoteActivo(prev => {
      if (!prev[idProducto]) return prev;
      return {
        ...prev,
        [idProducto]: { ...prev[idProducto], precio: valor }
      };
    });
  };

  const obtenerTipoCambio = async () => {
    try {
      setLoadingTC(true);
      const cached = sessionStorage.getItem('indpack_tipo_cambio');
      if (cached) {
        const tc = JSON.parse(cached);
        setTipoCambio(tc.venta);
        setTipoCambioFecha(tc.fecha);
        return;
      }
      const response = await tipoCambioAPI.actualizar();
      if (response.data.valido) {
        const tcData = {
          compra: response.data.compra,
          venta: response.data.venta,
          promedio: response.data.promedio,
          fecha: response.data.fecha,
          timestamp: Date.now()
        };
        sessionStorage.setItem('indpack_tipo_cambio', JSON.stringify(tcData));
        setTipoCambio(tcData.venta);
        setTipoCambioFecha(tcData.fecha);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingTC(false);
    }
  };

  const ejecutarQuitarConfirmado = () => {
    const { idsConfirmados, idsLote } = confirmarQuitarModal;

    if (idsConfirmados.length > 0) {
      setNuevaLista(prev => {
        const items = { ...prev.items };
        idsConfirmados.forEach(id => {
          delete items[id];
          delete items[Number(id)];
        });
        return { ...prev, items };
      });
      setMonedaItems(prev => {
        const copy = { ...prev };
        idsConfirmados.forEach(id => {
          delete copy[id];
          delete copy[Number(id)];
        });
        return copy;
      });
      setPreciosAnteriores(prev => {
        const copy = { ...prev };
        idsConfirmados.forEach(id => {
          delete copy[id];
          delete copy[Number(id)];
        });
        return copy;
      });
    }

    if (idsLote.length > 0) {
      setLoteActivo(prev => {
        const copy = { ...prev };
        idsLote.forEach(id => {
          delete copy[id];
          delete copy[Number(id)];
        });
        return copy;
      });
    }

    setConfirmarQuitarModal({ open: false, idsConfirmados: [], idsLote: [], mensaje: '' });
  };

  const handleToggleTodosEnLista = (checked) => {
    if (checked) {
      setLoteActivo(prev => {
        const copy = { ...prev };
        productosFiltradosModal.forEach(p => {
          if (!copy[p.id_producto] && nuevaLista.items[p.id_producto] === undefined) {
            const monedaNativa = obtenerMonedaNativa(p);
            const val = Number(p.precio_venta || 0);
            copy[p.id_producto] = {
              precio: !isNaN(val) && val > 0 ? val.toFixed(2) : '0.00',
              moneda: monedaNativa
            };
          }
        });
        return copy;
      });
    } else {
      productosFiltradosModal.forEach(p => {
        if (loteActivo[p.id_producto] !== undefined) {
          quitarBorradorDirecto(p.id_producto);
        }
      });
    }
  };

  const validarLoteAntesDeProcesar = (accion = 'procesar') => {
    const idsLote = Object.keys(loteActivo);
    const sinPrecio = idsLote
      .filter((idProd) => {
        const valor = parseFloat(String(loteActivo[idProd]?.precio ?? '').replace(/[^0-9.]/g, ''));
        return isNaN(valor) || valor <= 0;
      })
      .map((idProd) => {
        const prod = productosCatalogo.find((p) => String(p.id_producto) === String(idProd));
        return prod ? prod.nombre : `ID ${idProd}`;
      });

    if (sinPrecio.length > 0) {
      mostrarAviso(
        `No se puede ${accion}`,
        `Los siguientes productos pendientes no tienen un precio válido (mayor a 0):\n\n• ${sinPrecio.join('\n• ')}`,
        'warning'
      );
      return false;
    }

    return true;
  };

  const handleAgregarSinConversion = () => {
    const idsLote = Object.keys(loteActivo);
    if (idsLote.length === 0) {
      mostrarAviso(
        'Sin productos pendientes',
        'Marca al menos un producto nuevo en la tabla izquierda para agregarlo.',
        'warning'
      );
      return;
    }

    if (!validarLoteAntesDeProcesar('agregar productos')) return;

    const nuevosItems = { ...nuevaLista.items };
    const nuevasMonedas = { ...monedaItems };
    const nuevosAnteriores = { ...preciosAnteriores };

    idsLote.forEach((rawId) => {
      const idProd = String(rawId);
      const itemLote = loteActivo[rawId];
      const prod = productosCatalogo.find(p => String(p.id_producto) === idProd);
      const monLote = normalizarMoneda(itemLote?.moneda ?? obtenerMonedaNativa(prod));
      const n = parseFloat(String(itemLote?.precio ?? '').replace(/[^0-9.]/g, ''));

      if (!isNaN(n) && n > 0) {
        nuevosItems[idProd] = n.toFixed(2);
        nuevasMonedas[idProd] = monLote;
        delete nuevosAnteriores[idProd];
      }
    });

    setMonedaItems(nuevasMonedas);
    setPreciosAnteriores(nuevosAnteriores);
    setLoteActivo({});
    setNuevaLista(prev => ({ ...prev, moneda: '', items: nuevosItems }));

    mostrarAviso(
      'Productos agregados',
      `${idsLote.length} producto(s) agregados manteniendo su moneda original.`,
      'success'
    );
  };

  const handleCambioMonedaModal = (opcionSeleccionada) => {
    if (!opcionSeleccionada) return;

    const idsLote = Object.keys(loteActivo);
    if (idsLote.length === 0) {
      mostrarAviso(
        'Sin productos pendientes',
        'Marca al menos un producto nuevo en la tabla izquierda para seleccionar su moneda.',
        'warning'
      );
      return;
    }

    if (opcionSeleccionada === 'SIN_CONVERSION') {
      handleAgregarSinConversion();
      return;
    }

    if (!validarLoteAntesDeProcesar('convertir moneda')) return;

    const destino = normalizarMoneda(opcionSeleccionada);
    const monedasEnLote = new Set(idsLote.map((id) => normalizarMoneda(loteActivo[id].moneda)));

    if (monedasEnLote.size === 1 && monedasEnLote.has(destino)) {
      const nombreMon = destino === 'USD' ? 'Dólares (USD)' : 'Soles (PEN)';
      mostrarAviso(
        'Conversión no necesaria',
        `Todos los productos pendientes seleccionados ya están en ${nombreMon}. Si no deseas cambiar su moneda, elige "Agregar sin conversión (mantener moneda)" o selecciona la otra moneda para convertirlos.`,
        'warning'
      );
      return;
    }

    setMonedaPendiente(destino);
    setModalTCAbierto(true);
  };

  const confirmarTipoCambioLista = (...args) => {
    try {
      const destino = normalizarMoneda(monedaPendiente);
      if (!monedaPendiente) {
        setError('Conversión fallida: no se especificó la moneda de destino.');
        return;
      }

      let tc = parseFloat(String(tipoCambio ?? '').replace(/[^0-9.]/g, ''));
      let convertir = true;

      for (const arg of args) {
        if (typeof arg === 'boolean') {
          convertir = arg;
        } else if (typeof arg === 'number' && arg > 0) {
          tc = arg;
        } else if (typeof arg === 'string' && arg.trim() !== '') {
          const parsed = parseFloat(arg.replace(/[^0-9.]/g, ''));
          if (!isNaN(parsed) && parsed > 0) tc = parsed;
        } else if (arg && typeof arg === 'object') {
          const raw = arg.tipoCambio ?? arg.tc ?? arg.valor ?? arg.rate;
          if (raw !== undefined) {
            const parsed = parseFloat(String(raw).replace(/[^0-9.]/g, ''));
            if (!isNaN(parsed) && parsed > 0) tc = parsed;
          }
          if (typeof arg.convertir === 'boolean') convertir = arg.convertir;
          if (typeof arg.aplicarConversion === 'boolean') convertir = arg.aplicarConversion;
        }
      }

      if (convertir && (isNaN(tc) || tc <= 0)) {
        setError('Conversión fallida: el tipo de cambio ingresado no es válido.');
        return;
      }

      const nuevosItems = { ...nuevaLista.items };
      const nuevasMonedas = { ...monedaItems };
      const nuevosAnteriores = { ...preciosAnteriores };
      let productosConvertidos = 0;

      Object.keys(loteActivo).forEach((rawId) => {
        const idProd = String(rawId);
        const itemLote = loteActivo[rawId];
        const prod = productosCatalogo.find(p => String(p.id_producto) === idProd);
        const monLote = normalizarMoneda(itemLote?.moneda ?? obtenerMonedaNativa(prod));
        const n = parseFloat(String(itemLote?.precio ?? '').replace(/[^0-9.]/g, ''));

        if (!isNaN(n) && n > 0) {
          if (monLote !== destino && convertir) {
            const convertido = destino === 'USD' ? n / tc : n * tc;
            nuevosItems[idProd] = convertido.toFixed(2);
            nuevasMonedas[idProd] = destino;
            nuevosAnteriores[idProd] = { precio: n.toFixed(2), moneda: monLote };
            productosConvertidos++;
          } else {
            nuevosItems[idProd] = n.toFixed(2);
            nuevasMonedas[idProd] = convertir ? destino : monLote;
            delete nuevosAnteriores[idProd];
          }
        }
      });

      if (!isNaN(tc) && tc > 0) setTipoCambio(tc);
      setMonedaItems(nuevasMonedas);
      setPreciosAnteriores(nuevosAnteriores);
      setLoteActivo({});
      setNuevaLista((prev) => ({ ...prev, moneda: '', items: nuevosItems }));
      setModalTCAbierto(false);
      setMonedaPendiente(null);

      const nombreDestino = destino === 'USD' ? 'Dólares (USD)' : 'Soles (PEN)';
      mostrarAviso(
        'Conversión exitosa',
        convertir
          ? `${productosConvertidos} producto(s) nuevo(s) convertido(s) a ${nombreDestino} (TC: ${tc.toFixed(4)}). Los anteriores conservaron su moneda.`
          : `Productos nuevos agregados manteniendo su moneda original.`,
        'success'
      );
    } catch (err) {
      console.error('Error en conversión de moneda:', err);
      mostrarAviso('Error de conversión', 'Ocurrió un error inesperado al convertir los precios.', 'warning');
    }
  };

  const cancelarTipoCambioLista = () => {
    setModalTCAbierto(false);
    setMonedaPendiente(null);
  };

  const validarListaAntesDeAccion = (accion = 'guardar') => {
    const errores = [];

    if (!nuevaLista.nombre_lista || !nuevaLista.nombre_lista.trim()) {
      errores.push('• Falta el nombre/título de la lista.');
    }

    if (Object.keys(loteActivo).length > 0) {
      errores.push(`• Tienes ${Object.keys(loteActivo).length} producto(s) pendientes (semitransparentes) en "Seleccionados". Conviértelos o elige "Agregar sin conversión" en Moneda antes de ${accion}.`);
    }

    const idsFinales = Object.keys(nuevaLista.items);
    if (idsFinales.length === 0) {
      errores.push('• No hay productos confirmados en "Seleccionados".');
    } else {
      const sinPrecio = idsFinales
        .filter((idProd) => {
          const valor = parseFloat(String(nuevaLista.items[idProd] ?? '').replace(/[^0-9.]/g, ''));
          return isNaN(valor) || valor <= 0;
        })
        .map((idProd) => {
          const prod = productosCatalogo.find((p) => String(p.id_producto) === String(idProd));
          return prod ? prod.nombre : `ID ${idProd}`;
        });

      if (sinPrecio.length > 0) {
        errores.push(`• Productos confirmados sin precio válido (mayor a 0):\n   - ${sinPrecio.join('\n   - ')}`);
      }
    }

    if (errores.length > 0) {
      mostrarAviso(
        `No se puede ${accion} la lista`,
        errores.join('\n\n'),
        'warning'
      );
      return false;
    }

    return true;
  };

  

  const guardarLista = async () => {
    if (!validarListaAntesDeAccion('guardar')) {
      return;
    }

    const productosParaGuardar = Object.keys(nuevaLista.items).map(idProd => ({
      id_producto: Number(idProd),
      precio_especial: parseFloat(nuevaLista.items[idProd]),
      moneda: normalizarMoneda(monedaItems[idProd])
    }));

    const monedasUsadas = [...new Set(productosParaGuardar.map(p => p.moneda))];
    const monedaFinal = monedasUsadas.length === 1 ? monedasUsadas[0] : (monedasUsadas[0] || 'PEN');

    try {
      setLoading(true);
      const payload = {
        id_cliente: clienteSel.id_cliente,
        nombre_lista: nuevaLista.nombre_lista.trim(),
        moneda: monedaFinal,
        productos: productosParaGuardar
      };

      const res = modoEdicion
        ? await listasPreciosAPI.update(idListaEditar, payload)
        : await listasPreciosAPI.create(payload);

      if (res.data.success) {
        setSuccess(modoEdicion ? 'Lista actualizada correctamente' : 'Lista creada correctamente');
        setModalOpen(false);
        await seleccionarCliente(clienteSel);

        if (modoEdicion && listaSeleccionadaID === idListaEditar) {
          verDetalle({ id_lista: idListaEditar, moneda: monedaFinal });
        }
      } else {
        setError(res.data.error || 'El servidor no confirmó el guardado de la lista');
      }
    } catch (err) {
      console.error('Error al guardar lista:', err?.response?.data || err);
      setError(err?.response?.data?.error || err?.response?.data?.message || 'Error al guardar la lista');
    } finally {
      setLoading(false);
    }
  };
  
  const productosFiltradosModal = productosCatalogo.filter(p => {
    const cumpleBusqueda = p.nombre.toLowerCase().includes(busquedaProdModal.toLowerCase()) || p.codigo.toLowerCase().includes(busquedaProdModal.toLowerCase());
    if (mostrarSoloIncluidos) {
      return cumpleBusqueda && nuevaLista.items[p.id_producto] !== undefined;
    }
    return cumpleBusqueda;
  });

  const clientesVisibles = busqueda.trim()
    ? clientes.filter(c => c.razon_social.toLowerCase().includes(busqueda.toLowerCase()))
    : clientes.filter(c => c.id_cliente === clienteSel?.id_cliente);
  const totalIncluidos = Object.keys(nuevaLista.items).filter(k => nuevaLista.items[k] !== undefined && nuevaLista.items[k] !== '').length;

  return (
    <div className="pg-page vt-page">
      <header className="pg-header">
        <div>
          <span className="pg-eyebrow"><Tag size={13} /> Ventas</span>
          <h1 className="pg-title">Listas de precios</h1>
          <p className="pg-subtitle">
            Gestión de precios especiales por cliente
            {clienteSel && <> · <b>{clienteSel.razon_social}</b> · <b>{listas.length}</b> {listas.length === 1 ? 'lista' : 'listas'}</>}
          </p>
        </div>
      </header>

      <div className="pg-stack">
        {error && <Alert type="error" message={error} onClose={() => setError(null)} />}
        {success && <Alert type="success" message={success} onClose={() => setSuccess(null)} />}

        <div className="vt-lp">
          <aside className="pg-panel vt-lp-aside">
            <div className="pg-panel-head">
              <h2 className="pg-panel-title"><User size={16} /> Cliente</h2>
            </div>
            <div className="pg-filters">
              <div className="pg-field pg-search">
                <label className="pg-field-label" htmlFor="vt-lp-cliente">Buscar cliente</label>
                <Search size={14} />
                <input
                  id="vt-lp-cliente"
                  type="search"
                  className="form-input"
                  placeholder="Razón social"
                  value={busqueda}
                  onChange={(e) => setBusqueda(e.target.value)}
                />
              </div>
            </div>
            {!busqueda.trim() && !clienteSel ? (
              <div className="pg-empty">
                <Search size={24} />
                <span>Escribe para buscar un cliente</span>
              </div>
            ) : clientesVisibles.length === 0 ? (
              <div className="pg-empty">
                <Search size={24} />
                <span>Ningún cliente coincide con la búsqueda</span>
              </div>
            ) : (
              <ul className="vt-lp-clientes">
                {clientesVisibles.map(c => (
                  <li key={c.id_cliente}>
                    <button
                      type="button"
                      onClick={() => seleccionarCliente(c)}
                      className={`vt-lp-cliente ${clienteSel?.id_cliente === c.id_cliente ? 'on' : ''}`}
                      aria-pressed={clienteSel?.id_cliente === c.id_cliente}
                    >
                      <strong title={c.razon_social}>{c.razon_social}</strong>
                      <small>RUC {c.ruc}</small>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </aside>

          <div className="pg-stack">
            {clienteSel ? (
              <>
                <section className="pg-panel">
                  <div className="pg-panel-head">
                    <div>
                      <h2 className="pg-panel-title"><Tag size={16} /> Listas de {clienteSel.razon_social} <span className="pg-count">{listas.length}</span></h2>
                      <span className="pg-panel-meta">Pulsa una lista para ver sus precios; usa Editar para modificar productos</span>
                    </div>
                    <button type="button" onClick={abrirModalNuevaLista} className="btn btn-primary">
                      <Plus size={16} /> Nueva lista
                    </button>
                  </div>

                  {listas.length === 0 ? (
                    <div className="pg-empty">
                      <Tag size={28} />
                      <strong>Este cliente no tiene listas de precios creadas</strong>
                      <span>Crea una lista para fijarle precios especiales y cotizar más rápido.</span>
                      <button type="button" className="btn btn-primary btn-sm" onClick={abrirModalNuevaLista}><Plus size={14} /> Nueva lista</button>
                    </div>
                  ) : (
                    <div className="vt-lp-cards">
                      {listas.map(l => (
                        <div
                          key={l.id_lista}
                          onClick={() => verDetalle(l)}
                          className={`vt-lp-card ${listaSeleccionadaID === l.id_lista ? 'on' : ''}`}
                        >
                          <div className="vt-lp-card-main">
                            <div className="vt-lp-card-title">
                              <strong title={l.nombre_lista}>{l.nombre_lista}</strong>
                              <span className="badge badge-sm badge-info">{l.moneda}</span>
                            </div>
                            <span className="vt-lp-card-meta"><Package size={12} /><span>{l.total_productos} productos incluidos</span></span>
                            <span className="vt-lp-card-meta" title={l.creador_nombre || ''}>
                              <User size={12} />
                              <span>{l.creador_nombre ? `Creada por ${l.creador_nombre}` : 'Sin dueño asignado'}</span>
                            </span>
                          </div>
                          <div className="pg-rowactions" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              className="pg-iconbtn"
                              onClick={(e) => verHistorial(e, l)}
                              title="Ver historial de cambios de precios"
                              aria-label={`Ver historial de ${l.nombre_lista}`}
                            >
                              <History size={15} />
                            </button>
                            {puedeEditar(l) ? (
                              <>
                                <button
                                  type="button"
                                  className="pg-iconbtn"
                                  onClick={(e) => abrirModalEditarLista(e, l)}
                                  title="Editar lista"
                                  aria-label={`Editar ${l.nombre_lista}`}
                                >
                                  <Edit size={15} />
                                </button>
                                <button
                                  type="button"
                                  className="pg-iconbtn is-danger"
                                  onClick={(e) => solicitarEliminarLista(e, l)}
                                  title="Eliminar lista"
                                  aria-label={`Eliminar ${l.nombre_lista}`}
                                >
                                  <Trash2 size={15} />
                                </button>
                              </>
                            ) : (
                              <span
                                className="pg-iconbtn vt-lp-lock"
                                title={`Solo ${l.creador_nombre || 'el creador'} puede editar o eliminar esta lista`}
                              >
                                <Lock size={15} />
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <section className="pg-panel vt-lp-detail">
                  <div className="pg-panel-head">
                    <h2 className="pg-panel-title"><FileText size={16} /> Detalle de lista {detalleLista.length > 0 && <span className="pg-count">{detalleLista.length}</span>}</h2>
                    {seleccionados.length > 0 && (
                      <button type="button" onClick={generarCotizacion} className="btn btn-success">
                        <FileText size={16} /> Cotizar ({seleccionados.length})
                      </button>
                    )}
                  </div>

                  {detalleLista.length > 0 ? (
                    <div className="pg-table-wrap">
                      <table className="pg-table">
                        <thead>
                          <tr>
                            <th className="center" aria-label="Seleccionar">
                              <input
                                type="checkbox"
                                className="vt-lp-check"
                                aria-label="Seleccionar todos los productos"
                                onChange={(e) => {
                                  if (e.target.checked) setSeleccionados(detalleLista);
                                  else setSeleccionados([]);
                                }}
                                checked={seleccionados.length === detalleLista.length && detalleLista.length > 0}
                              />
                            </th>
                            <th>Producto</th>
                            <th className="num">Precio estándar</th>
                            <th className="num">Precio de lista</th>
                          </tr>
                        </thead>
                        <tbody>
                          {detalleLista.map(item => (
                            <tr key={item.id_producto}>
                              <td className="center">
                                <input
                                  type="checkbox"
                                  className="vt-lp-check"
                                  aria-label={`Seleccionar ${item.producto}`}
                                  checked={!!seleccionados.find(s => s.id_producto === item.id_producto)}
                                  onChange={() => toggleSeleccion(item)}
                                />
                              </td>
                              <td>
                                <span className="pg-cell-main">{item.producto}</span>
                                <span className="pg-cell-sub">{item.codigo}</span>
                              </td>
                                                        <td className="num">
  <span className="vt-lp-old">
    {(item.moneda_estandar || obtenerMonedaNativa(item)) === 'USD' ? '$' : 'S/'}{' '}
    {parseFloat(item.precio_estandar).toFixed(2)}
  </span>
</td>
<td className="num">
  <span className="vt-lp-price">
    {item.moneda === 'USD' ? '$' : 'S/'}{' '}
    {parseFloat(item.precio_especial).toFixed(2)}
  </span>
</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="pg-empty">
                      <Package size={28} />
                      <strong>Ninguna lista seleccionada</strong>
                      <span>Selecciona una lista arriba para ver sus precios, o edita una lista para agregar o quitar productos.</span>
                    </div>
                  )}
                </section>
              </>
            ) : (
              <section className="pg-panel">
                <div className="pg-empty">
                  <User size={28} />
                  <strong>Selecciona un cliente</strong>
                  <span>Podrás ver, crear y editar sus listas de precios.</span>
                </div>
              </section>
            )}
          </div>
        </div>
      </div>

      <Modal
        isOpen={modalOpen && !modalTCAbierto && !avisoModal.open && !confirmarQuitarModal.open}
        onClose={cerrarModalPrincipal}
        title={modoEdicion ? "Editar Lista de Precios" : "Crear Nueva Lista de Precios"}
        size="2xl"
      >
        <div className="vt-lp-modal">
          <div className="pg-form-grid">
            <div className="form-group">
              <label className="form-label" htmlFor="vt-lp-nombre">Nombre de la lista</label>
              <input
                id="vt-lp-nombre"
                type="text"
                className="form-input"
                placeholder="Ej: Precios 2026, Mayorista..."
                value={nuevaLista.nombre_lista}
                onChange={(e) => setNuevaLista({ ...nuevaLista, nombre_lista: e.target.value })}
              />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor="vt-lp-moneda">Moneda</label>
              <select
                id="vt-lp-moneda"
                className="form-select"
                value={nuevaLista.moneda}
                onChange={(e) => handleCambioMonedaModal(e.target.value)}
              >
                <option value="">-- Seleccionar moneda --</option>
                <option value="PEN">Soles (PEN)</option>
                <option value="USD">Dólares (USD)</option>
                <option value="SIN_CONVERSION">Agregar sin conversión (mantener moneda)</option>
              </select>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.35fr) minmax(300px, 1fr)', gap: '1rem', alignItems: 'start' }}>
            {/* COLUMNA IZQUIERDA: Buscador y catálogo */}
            <div className="pg-panel vt-lp-modal-table" style={{ margin: 0 }}>
              <div className="vt-lp-modal-tools">
                <div className="pg-field pg-search">
                  <label className="pg-field-label" htmlFor="vt-lp-producto">Buscar producto</label>
                  <Search size={14} />
                  <input
                    id="vt-lp-producto"
                    type="search"
                    className="form-input"
                    placeholder="Nombre o código"
                    value={busquedaProdModal}
                    onChange={(e) => setBusquedaProdModal(e.target.value)}
                  />
                </div>
                <div className="pg-rowactions">
                  <div className="pg-segmented" role="group" aria-label="Productos a mostrar">
                    <button type="button" className={!mostrarSoloIncluidos ? 'active' : ''} aria-pressed={!mostrarSoloIncluidos} onClick={() => setMostrarSoloIncluidos(false)}>
                      <Eye size={14} /> Todo
                    </button>
                    <button type="button" className={mostrarSoloIncluidos ? 'active' : ''} aria-pressed={mostrarSoloIncluidos} onClick={() => setMostrarSoloIncluidos(true)}>
                      <EyeOff size={14} /> Incluidos
                    </button>
                  </div>
                </div>
              </div>

              <div className="pg-table-wrap" style={{ maxHeight: '340px', overflowY: 'auto' }}>
                <table className="pg-table">
                  <thead>
                    <tr>
                      <th className="center">
                        {(() => {
                          const disponiblesParaMarcar = productosFiltradosModal.filter(
                            p => nuevaLista.items[p.id_producto] === undefined
                          );
                          const todosMarcadosIzq =
                            disponiblesParaMarcar.length > 0 &&
                            disponiblesParaMarcar.every(p => !!loteActivo[p.id_producto]);
                          return (
                            <input
                              type="checkbox"
                              className="vt-lp-check"
                              aria-label="Seleccionar todos los productos disponibles"
                              title="Seleccionar / deseleccionar todos los pendientes"
                              disabled={disponiblesParaMarcar.length === 0}
                              checked={todosMarcadosIzq}
                              onChange={(e) => handleToggleTodosEnLista(e.target.checked)}
                            />
                          );
                        })()}
                      </th>
                      <th>Producto</th>
                      <th className="num">Precio ref.</th>
                      <th className="num">Precio especial</th>
                    </tr>
                  </thead>
                  <tbody>
                    {productosFiltradosModal.length === 0 ? (
                      <tr>
                        <td colSpan="4">
                          <div className="pg-empty">
                            <Package size={24} />
                            <span>No se encontraron productos</span>
                          </div>
                        </td>
                      </tr>
                    ) : productosFiltradosModal.map(p => {
                      const itemLote = loteActivo[p.id_producto];
                      const isSelected = !!itemLote;
                      const yaEnLista = nuevaLista.items[p.id_producto] !== undefined;

                      const monedaCatalogo = obtenerMonedaNativa(p);
                      const simboloRef = monedaCatalogo === 'USD' ? '$' : 'S/';
                      const precioRef = Number(p.precio_venta || 0).toFixed(2);

                      const monedaFila = isSelected
                        ? normalizarMoneda(itemLote.moneda)
                        : (yaEnLista ? normalizarMoneda(monedaItems[p.id_producto]) : monedaCatalogo);
                      const simboloFila = monedaFila === 'USD' ? '$' : 'S/';

                      const valorInputFila = isSelected
                        ? itemLote.precio
                        : (yaEnLista ? nuevaLista.items[p.id_producto] : '');

                      return (
                        <tr key={p.id_producto} className={isSelected ? 'is-selected' : ''}>
                          <td className="center" style={{ paddingTop: '0.45rem', paddingBottom: '0.45rem' }}>
                            {!yaEnLista ? (
                              <input
                                type="checkbox"
                                className="vt-lp-check"
                                aria-label={`Incluir ${p.nombre}`}
                                checked={isSelected}
                                onChange={() => handleToggleProductoEnLista(p.id_producto, precioRef, monedaCatalogo)}
                              />
                            ) : (
                              <CheckCircle2 size={15} style={{ color: '#22c55e', opacity: 0.85 }} title="Ya agregado en Seleccionados" />
                            )}
                          </td>
                          <td style={{ paddingTop: '0.45rem', paddingBottom: '0.45rem' }}>
                            <span className={`pg-cell-main ${isSelected || yaEnLista ? '' : 'pg-muted'}`}>{p.nombre}</span>
                            <span className="pg-cell-sub">
                              {p.codigo}
                              {yaEnLista && <span style={{ color: '#22c55e', marginLeft: '6px', fontWeight: 600 }}>• Ya agregado</span>}
                            </span>
                          </td>
                          <td className="num pg-muted" style={{ paddingTop: '0.45rem', paddingBottom: '0.45rem' }}>
                            {simboloRef} {precioRef}
                          </td>
                          <td className="num" style={{ paddingTop: '0.45rem', paddingBottom: '0.45rem' }}>
                            <div className={`vt-money-input ${isSelected || yaEnLista ? 'is-on' : ''}`}>
                              <span>{simboloFila}</span>
                              <input
                                type="number"
                                className="form-input"
                                placeholder="0.00"
                                aria-label={`Precio especial de ${p.nombre}`}
                                disabled={!isSelected && !yaEnLista}
                                value={valorInputFila}
                                onChange={(e) =>
                                  isSelected
                                    ? handlePrecioLoteChange(p.id_producto, e.target.value)
                                    : handlePrecioChange(p.id_producto, e.target.value)
                                }
                              />
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* COLUMNA DERECHA: Seleccionados */}
            {(() => {
              const idsConfirmados = Object.keys(nuevaLista.items);
              const idsPendientes = Object.keys(loteActivo).filter(id => nuevaLista.items[id] === undefined);
              const todosIdsDerecha = [...idsConfirmados, ...idsPendientes];
              const totalDerecha = todosIdsDerecha.length;

              return (
                <div className="pg-panel" style={{ margin: 0, display: 'flex', flexDirection: 'column', border: '1px solid rgba(234, 179, 8, 0.35)' }}>
                  <div className="pg-panel-head" style={{ padding: '0.65rem 0.85rem', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                      {idsPendientes.length > 0 && (
                        <input
                          type="checkbox"
                          className="vt-lp-check"
                          aria-label="Deseleccionar todos los pendientes"
                          title="Desmarcar todos los pendientes"
                          checked={true}
                          onChange={(e) => {
                            if (!e.target.checked) {
                              idsPendientes.forEach(id => quitarBorradorDirecto(id));
                            }
                          }}
                        />
                      )}
                      <h3 className="pg-panel-title" style={{ fontSize: '0.85rem', color: '#facc15', margin: 0 }}>
                        <Package size={15} /> Seleccionados
                      </h3>
                    </div>

                    <span className="pg-count">{totalDerecha} {totalDerecha === 1 ? 'producto' : 'productos'}</span>
                  </div>

                  <div style={{ maxHeight: '395px', overflowY: 'auto', padding: '0.5rem', display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                    {totalDerecha === 0 ? (
                      <div className="pg-empty" style={{ padding: '2rem 1rem' }}>
                        <Package size={24} />
                        <span>Aún no has seleccionado productos</span>
                        <small style={{ color: 'var(--text-secondary)', textAlign: 'center' }}>
                          Márcalos en la tabla de la izquierda; aparecerán aquí listos para convertir o confirmar.
                        </small>
                      </div>
                    ) : (
                      todosIdsDerecha.map((idProd) => {
                        const esBorrador = !!loteActivo[idProd] && nuevaLista.items[idProd] === undefined;
                        const prod = productosCatalogo.find(p => String(p.id_producto) === String(idProd));

                        const precioActual = esBorrador ? loteActivo[idProd].precio : nuevaLista.items[idProd];
                        const monedaActualItem = esBorrador
                          ? normalizarMoneda(loteActivo[idProd].moneda)
                          : normalizarMoneda(monedaItems[idProd] || obtenerMonedaNativa(prod));
                        const simbolo = monedaActualItem === 'USD' ? '$' : 'S/';

                        const valNum = parseFloat(precioActual);
                        const sinPrecio = isNaN(valNum) || valNum <= 0;

                        const prevInfo = !esBorrador ? preciosAnteriores[idProd] : null;
                        const simboloPrev = prevInfo?.moneda === 'USD' ? '$' : 'S/';

                        return (
                          <div
                            key={idProd}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: '0.5rem',
                              padding: '0.45rem 0.65rem',
                              borderRadius: '0.375rem',
                              opacity: esBorrador ? 0.58 : 1,
                              backgroundColor: sinPrecio
                                ? 'rgba(239, 68, 68, 0.08)'
                                : esBorrador
                                  ? 'rgba(255, 255, 255, 0.02)'
                                  : 'var(--bg-secondary)',
                              border: sinPrecio
                                ? '1px solid rgba(239, 68, 68, 0.55)'
                                : esBorrador
                                  ? '1px dashed rgba(250, 204, 21, 0.45)'
                                  : '1px solid var(--border)',
                              transition: 'opacity 0.2s ease, background-color 0.2s ease'
                            }}
                          >
                            {esBorrador && (
                              <input
                                type="checkbox"
                                className="vt-lp-check"
                                aria-label={`Deseleccionar ${prod?.nombre || idProd}`}
                                title="Desmarcar para quitar de la selección"
                                checked={true}
                                onChange={() => quitarBorradorDirecto(idProd)}
                              />
                            )}

                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div className="pg-cell-main" style={{ fontSize: '0.8rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={prod?.nombre}>
                                {prod?.nombre || `Producto #${idProd}`}
                              </div>
                              <div className="pg-cell-sub" style={{ fontSize: '0.72rem', display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                                <span>{prod?.codigo || ''}</span>
                                {esBorrador && <span style={{ color: '#facc15', fontWeight: 600 }}>• Pendiente de confirmar/convertir</span>}
                                {sinPrecio && <span style={{ color: '#f87171', fontWeight: 600 }}>• Falta precio</span>}
                              </div>
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexShrink: 0 }}>
                              {prevInfo && (
                                <span
                                  title="Precio original antes de convertir"
                                  style={{
                                    fontSize: '0.74rem',
                                    color: 'rgba(255, 255, 255, 0.38)',
                                    textDecoration: 'line-through',
                                    whiteSpace: 'nowrap'
                                  }}
                                >
                                  {simboloPrev} {prevInfo.precio}
                                </span>
                              )}

                              <div className="vt-money-input is-on" style={{ width: '105px' }}>
                                <span>{simbolo}</span>
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  className="form-input"
                                  placeholder="0.00"
                                  value={precioActual}
                                  onChange={(e) =>
                                    esBorrador
                                      ? handlePrecioLoteChange(idProd, e.target.value)
                                      : handlePrecioChange(idProd, e.target.value)
                                  }
                                />
                              </div>

                              {!esBorrador && (
                                <button
                                  type="button"
                                  className="pg-iconbtn is-danger"
                                  onClick={() => solicitarQuitarIndividual(idProd)}
                                  title="Eliminar producto de la lista"
                                  aria-label="Eliminar producto"
                                >
                                  <Trash2 size={14} />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })()}
          </div>

          <div className="vt-lp-modal-foot" style={{ position: 'relative', zIndex: 20 }}>
            <button
              type="button"
              className="btn btn-outline"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                cerrarModalPrincipal();
              }}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => guardarLista()}
              disabled={loading}
            >
              {loading ? <Loading size="sm" /> : <Save size={18} />}
              {modoEdicion ? 'Actualizar Lista' : 'Guardar Lista'}
            </button>
          </div>
        </div>
      </Modal>

      {modalTCAbierto && (() => {
        const idsLote = Object.keys(loteActivo);
        const destino = normalizarMoneda(monedaPendiente);
        const idsAConvertir = idsLote.filter(
          (idProd) => normalizarMoneda(loteActivo[idProd]?.moneda) !== destino
        );
        const idsReferencia = idsAConvertir.length > 0 ? idsAConvertir : idsLote;
        const monedaOrigenLote = destino === 'USD' ? 'PEN' : 'USD';
        const sumaTotalReferencia = idsReferencia
          .map((idProd) => parseFloat(String(loteActivo[idProd]?.precio ?? '').replace(/[^0-9.]/g, '')))
          .filter((n) => !isNaN(n) && n > 0)
          .reduce((acc, n) => acc + n, 0);

        return (
          <ModalTipoCambio
            isOpen={modalTCAbierto}
            monedaOrigen={monedaOrigenLote}
            monedaDestino={monedaPendiente}
            montoReferencia={sumaTotalReferencia}
            onConfirmar={confirmarTipoCambioLista}
            onCancelar={cancelarTipoCambioLista}
          />
        );
      })()}

      <Modal
        isOpen={historialModalOpen}
        onClose={() => setHistorialModalOpen(false)}
        title="Historial de Cambios de Precios"
        size="xl"
      >
        <div className="pg-stack">
          <div className="pg-kv">
            <div><span>Cliente</span><strong>{clienteSel?.razon_social || historialData[0]?.cliente || '—'}</strong></div>
            <div><span>Lista</span><strong>{historialLista?.nombre_lista || '—'}</strong></div>
          </div>

          <div className="pg-panel">
            <div className="pg-table-wrap vt-lp-historial">
              <table className="pg-table">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Producto</th>
                    <th className="num">Precio anterior</th>
                    <th className="num">Precio nuevo</th>
                    <th className="num">Variación</th>
                    <th>Editó</th>
                  </tr>
                </thead>
                <tbody>
                  {historialData.length === 0 ? (
                    <tr>
                      <td colSpan="6">
                        <div className="pg-empty">
                          <History size={24} />
                          <span>Esta lista no tiene cambios de precio registrados</span>
                        </div>
                      </td>
                    </tr>
                  ) : historialData.map(h => {
                    const anterior = fmtPrecio(h.precio_anterior, h.moneda);
                    const nuevo = fmtPrecio(h.precio_nuevo, h.moneda);
                    const variacion = calcVariacion(h.precio_anterior, h.precio_nuevo, h.moneda);
                    return (
                      <tr key={h.id_historial}>
                        <td className="nowrap">{fmtFecha(h.fecha)}</td>
                        <td>
                          <span className="pg-cell-main">{h.producto}</span>
                          <span className="pg-cell-sub">{h.codigo}</span>
                        </td>
                        <td className="num">
                          {anterior
                            ? <span className="vt-lp-old">{anterior}</span>
                            : <span className="badge badge-sm badge-success"><Plus size={10} />Alta</span>}
                        </td>
                        <td className="num">
                          {nuevo
                            ? <span className="vt-lp-price">{nuevo}</span>
                            : <span className="badge badge-sm badge-danger"><Trash2 size={10} />Retirado</span>}
                        </td>
                        <td className="num">
                          {variacion
                            ? <span className={variacion.delta > 0 ? 'vt-delta-up' : variacion.delta < 0 ? 'vt-delta-down' : 'pg-muted'}>
                                {variacion.monto}
                                {variacion.pct && <span className="pg-cell-sub">{variacion.pct}</span>}
                              </span>
                            : <span className="pg-muted">—</span>}
                        </td>
                        <td>
                          {h.empleado
                            ? <span className="pg-muted">{h.empleado}</span>
                            : <span className="badge badge-sm badge-warning" title="Cambio hecho directamente en la base de datos, fuera del sistema"><AlertTriangle size={10} />Cambio directo en BD</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={avisoModal.open}
        onClose={() => setAvisoModal(prev => ({ ...prev, open: false }))}
        title={avisoModal.titulo}
        size="sm"
      >
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: '1rem', padding: '0.5rem 0' }}>
          <div
            style={{
              width: '48px',
              height: '48px',
              borderRadius: '9999px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor:
                avisoModal.tipo === 'success'
                  ? 'rgba(34, 197, 94, 0.15)'
                  : 'rgba(234, 179, 8, 0.15)',
              color: avisoModal.tipo === 'success' ? '#22c55e' : '#facc15'
            }}
          >
            {avisoModal.tipo === 'success' ? <CheckCircle2 size={28} /> : <AlertTriangle size={28} />}
          </div>

          <p style={{ whiteSpace: 'pre-line', color: 'var(--text-primary)', fontSize: '0.92rem', lineHeight: 1.5, margin: 0 }}>
            {avisoModal.mensaje}
          </p>

          <button
            type="button"
            className="btn btn-primary"
            style={{ minWidth: '130px', marginTop: '0.25rem' }}
            onClick={() => setAvisoModal(prev => ({ ...prev, open: false }))}
          >
            Aceptar
          </button>
        </div>
      </Modal>

      <Modal
        isOpen={confirmarQuitarModal.open}
        onClose={() => setConfirmarQuitarModal({ open: false, idsConfirmados: [], idsLote: [], mensaje: '' })}
        title="Confirmar eliminación"
        size="sm"
      >
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: '1rem', padding: '0.5rem 0' }}>
          <div
            style={{
              width: '48px',
              height: '48px',
              borderRadius: '9999px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'rgba(239, 68, 68, 0.15)',
              color: '#f87171'
            }}
          >
            <AlertTriangle size={28} />
          </div>

          <p style={{ color: 'var(--text-primary)', fontSize: '0.92rem', lineHeight: 1.5, margin: 0 }}>
            {confirmarQuitarModal.mensaje}
          </p>

          <div style={{ display: 'flex', gap: '0.65rem', marginTop: '0.25rem' }}>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setConfirmarQuitarModal({ open: false, idsConfirmados: [], idsLote: [], mensaje: '' })}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="btn btn-primary"
              style={{ backgroundColor: '#ef4444', borderColor: '#ef4444' }}
              onClick={ejecutarQuitarConfirmado}
            >
              Sí, quitar
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={confirmarEliminarListaModal.open}
        onClose={() => setConfirmarEliminarListaModal({ open: false, lista: null })}
        title="Eliminar lista de precios"
        size="sm"
      >
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: '1rem', padding: '0.5rem 0' }}>
          <div
            style={{
              width: '48px',
              height: '48px',
              borderRadius: '9999px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'rgba(239, 68, 68, 0.15)',
              color: '#f87171'
            }}
          >
            <AlertTriangle size={28} />
          </div>

          <p style={{ color: 'var(--text-primary)', fontSize: '0.92rem', lineHeight: 1.5, margin: 0 }}>
            ¿Estás seguro de eliminar la lista <strong>"{confirmarEliminarListaModal.lista?.nombre_lista}"</strong>? Esta acción no se puede deshacer.
          </p>

          <div style={{ display: 'flex', gap: '0.65rem', marginTop: '0.25rem' }}>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setConfirmarEliminarListaModal({ open: false, lista: null })}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="btn btn-primary"
              style={{ backgroundColor: '#ef4444', borderColor: '#ef4444' }}
              onClick={ejecutarEliminarLista}
            >
              Sí, eliminar
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

export default ListaPrecios;