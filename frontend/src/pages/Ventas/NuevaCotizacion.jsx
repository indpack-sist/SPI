import { useState, useEffect, useRef } from 'react';
import { useNavigate, useParams, useLocation } from 'react-router-dom';
import { 
  ArrowLeft, Plus, Trash2, Save, Search,
  Calculator, FileText, Building,
  Calendar, RefreshCw, AlertCircle, Info, Lock, ExternalLink,
  Building2, User, Loader, CheckCircle, CreditCard, DollarSign, MapPin, 
  Package, Check, ChevronDown, ChevronUp, FlaskConical, Edit2, X
} from 'lucide-react';
import Alert from '../../components/UI/Alert';
import Loading from '../../components/UI/Loading';
import Modal from '../../components/UI/Modal';
import ModalTipoCambio from '../../components/Ventas/ModalTipoCambio';
import UbigeoSelector from '../../components/common/UbigeoSelector';
import { cotizacionesAPI, clientesAPI, productosAPI, empleadosAPI, tipoCambioAPI, listasPreciosAPI } from '../../config/api';

import { useAuth } from '../../context/AuthContext';
import './Ventas.css';


const TIPOS_IMPUESTO = [
  { codigo: 'IGV', nombre: 'IGV 18%', porcentaje: 18.00 },
  { codigo: 'EXONERADO', nombre: 'Exonerado 0%', porcentaje: 0.00 },
  { codigo: 'INAFECTO', nombre: 'Inafecto 0%', porcentaje: 0.00 }
];

const handleDescripcionChange = (index, valor) => {
    const newDetalle = [...detalle];
    newDetalle[index].producto = valor;
    setDetalle(newDetalle);
  };

const PLAZOS_PAGO = [
  'Contado',
  'Credito 7 Dias',
  'Credito 15 Dias',
  'Credito 30 Dias',
  'Credito 45 Dias',
  'Credito 60 Dias',
  'Credito 90 Dias'
];

const FORMAS_PAGO = [
  'Transferencia Bancaria',
  'Efectivo',
  'Yape'
];

const PLAZOS_ENTREGA = [
  'Inmediata (Stock)',
  '2 a 3 Dias Habiles',
  '5 a 7 Dias Habiles',
  '7 a 10 Dias Habiles',
  '10 a 15 Dias Habiles',
  '15 a 20 Dias Habiles',
  '25 a 30 Dias Habiles'
];

function NuevaCotizacion() {
  const navigate = useNavigate();
  const { id } = useParams();
  const location = useLocation();
  const { user } = useAuth();
  const esAdmin = user?.rol === 'Administrador';
    
  const modoDuplicar = location.pathname.endsWith('/duplicar') || location.state?.duplicar === true;
  const modoEdicion = !!id && !modoDuplicar;
    
  const [loading, setLoading] = useState(false);
  const [cooldownActivo, setCooldownActivo] = useState(false);
  const submitCooldown = useRef(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(null);
  const [cotizacionConvertida, setCotizacionConvertida] = useState(false);
  const [idOrdenVenta, setIdOrdenVenta] = useState(null);
  const [esMuestra, setEsMuestra] = useState(false);
    
  const [clientes, setClientes] = useState([]);
  const [productos, setProductos] = useState([]);
  const [comerciales, setComerciales] = useState([]);
    
  const [tipoCambio, setTipoCambio] = useState(null);
  const [tipoCambioFecha, setTipoCambioFecha] = useState(null);
  const [modalTCAbierto, setModalTCAbierto] = useState(false);
  const [monedaPendiente, setMonedaPendiente] = useState(null);
    
  const [modalClienteOpen, setModalClienteOpen] = useState(false);
  const [modalProductoOpen, setModalProductoOpen] = useState(false);
    
  const [busquedaCliente, setBusquedaCliente] = useState('');
  const [busquedaProducto, setBusquedaProducto] = useState('');
    
  const [tabCliente, setTabCliente] = useState('lista');
  const [restringidoCartera, setRestringidoCartera] = useState(false);
  const [idsAsignados, setIdsAsignados] = useState([]);
  const [vistaCartera, setVistaCartera] = useState('asignados');
  const [nuevoClienteDoc, setNuevoClienteDoc] = useState({ tipo: 'RUC', numero: '' });
  const [clienteApiData, setClienteApiData] = useState(null);
  const [loadingApi, setLoadingApi] = useState(false);
  const [errorApi, setErrorApi] = useState(null);

  const [modalDireccionOpen, setModalDireccionOpen] = useState(false);
  const [nuevaDireccion, setNuevaDireccion] = useState({ direccion: '', ubigeo: '', referencia: '' });
  const [savingDireccion, setSavingDireccion] = useState(false);

  const [listasPreciosCliente, setListasPreciosCliente] = useState([]);
  const [loadingListas, setLoadingListas] = useState(false);
  const [loadingTC, setLoadingTC] = useState(false);
  const [detallesListas, setDetallesListas] = useState({});
  const [listasDesplegadas, setListasDesplegadas] = useState({});
  const [busquedaLista, setBusquedaLista] = useState('');

  const handleWheelDisable = (e) => {
    e.target.blur();
  };

  const getFechaPeru = () => {
    const now = new Date();
    const peruDate = new Date(now.toLocaleString('en-US', { timeZone: 'America/Lima' }));
    const year = peruDate.getFullYear();
    const month = String(peruDate.getMonth() + 1).padStart(2, '0');
    const day = String(peruDate.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };
    
  const [formCabecera, setFormCabecera] = useState({
    id_cliente: '',
    id_comercial: user?.id_empleado || '',
    fecha_emision: getFechaPeru(),
    moneda: 'PEN',
    tipo_impuesto: 'IGV',
    porcentaje_impuesto: 18.00,
    tipo_cambio: 1.0000,
    plazo_pago: 'Contado',
    forma_pago: '',
    direccion_entrega: '',
    observaciones: 'OBSERVACIONES\nPlazo de entrega: 1-2 DIAS CONFIRMADO EL ABONO\nLugar de entrega: RECOJO\nValidez de la oferta: 7 DIAS / DE ACUERDO AL PRECIO DE LA MATERIA PRIMA',
    validez_dias: 7,
    plazo_entrega: '',
    lugar_entrega: ''
  });
    
  const [clienteSeleccionado, setClienteSeleccionado] = useState(null);
  const [direccionesCliente, setDireccionesCliente] = useState([]);
  const [estadoCredito, setEstadoCredito] = useState(null);
  const [detalle, setDetalle] = useState([]);
 
  const [totales, setTotales] = useState({ subtotal: 0, impuesto: 0, total: 0 });
    
  const [fechaVencimientoCalculada, setFechaVencimientoCalculada] = useState('');
 const [indiceEditandoNombre, setIndiceEditandoNombre] = useState(null);
  const [nombreTemporal, setNombreTemporal] = useState('');

  const iniciarEdicionNombre = (index, nombreActual) => {
    setIndiceEditandoNombre(index);
    setNombreTemporal(nombreActual || '');
  };

  const confirmarEdicionNombre = (index) => {
    const limpio = nombreTemporal.trim();
    if (limpio) {
      const newDetalle = [...detalle];
      newDetalle[index].producto = limpio;
      setDetalle(newDetalle);
    }
    setIndiceEditandoNombre(null);
    setNombreTemporal('');
  };

  const cancelarEdicionNombre = () => {
    setIndiceEditandoNombre(null);
    setNombreTemporal('');
  };

  const formatearNumero = (valor) => {
    return new Intl.NumberFormat('en-US', { 
      minimumFractionDigits: 2, 
      maximumFractionDigits: 3 
    }).format(valor);
  };

const formatearMonedaGral = (monto, monedaInput) => {
  const m = monedaInput || formCabecera?.moneda || 'PEN';
  const simbolo = (m === 'USD' || m === '$') ? '$' : 'S/';
  return `${simbolo} ${formatearNumero(parseFloat(monto || 0))}`;
};

  const formatearPeso = (pesoKg) => {
    if (!pesoKg || pesoKg === 0) return '—';
    if (pesoKg < 1) return `${(pesoKg * 1000).toFixed(0)} g`;
    return `${pesoKg.toFixed(3)} kg`;
  };
  useEffect(() => {
    cargarCatalogos();
  }, []);

  useEffect(() => {
    if (productos.length > 0 && detalle.length > 0 && !modoEdicion) {
      setDetalle(prev => prev.map(item => {
        if (item.es_producto_libre || !item.id_producto) return item;
        const prodCat = productos.find(p => Number(p.id_producto) === Number(item.id_producto));
        if (!prodCat) return item;
        const precioCat = parseFloat(prodCat.precio_venta || 0);
        if (precioCat > 0 && parseFloat(item.precio_base) === parseFloat(item.precio_venta)) {
          const margen = ((parseFloat(item.precio_venta) - precioCat) / precioCat) * 100;
          return {
            ...item,
            precio_base: precioCat,
            peso_unitario: parseFloat(prodCat.peso_unitario || item.peso_unitario || 0),
            descuento_porcentaje: margen
          };
        }
        return item;
      }));
    }
  }, [productos]);

  useEffect(() => {
    if (modoEdicion || modoDuplicar) {
      cargarCotizacion();
    }
  }, [id, modoEdicion, modoDuplicar]);

  useEffect(() => {
    cargarCatalogos();
    obtenerTipoCambio();
  }, []);

  useEffect(() => {
    if (location.state?.productosPreseleccionados && location.state?.clientePreseleccionado) {
      const cliente = location.state.clientePreseleccionado;
      setClienteSeleccionado(cliente);
      setFormCabecera(prev => ({
          ...prev,
          id_cliente: cliente.id_cliente,
          moneda: location.state.productosPreseleccionados[0].moneda || 'PEN'
      }));
      setDetalle(location.state.productosPreseleccionados);
      
      clientesAPI.getById(cliente.id_cliente).then(res => {
          if (res.data.success) {
              const data = res.data.data;
              setClienteSeleccionado(data);
              setDireccionesCliente(data.direcciones || []);
              const condicion = data.condicion_pago || 'Contado';
              const diasCredito = parseInt(data.dias_credito || 0);
              const plazoPago = (condicion === 'Credito' && data.usar_limite_credito && diasCredito > 0)
                ? `Credito ${diasCredito} Dias`
                : 'Contado';
              setFormCabecera(prev => ({ ...prev, lugar_entrega: data.direccion_despacho || '', plazo_pago: plazoPago }));
          }
      });
      clientesAPI.getEstadoCredito(cliente.id_cliente).then(res => {
          if (res.data.success) setEstadoCredito(res.data.data);
      });
      cargarListasPrecios(cliente.id_cliente);
    }
  }, [location.state]);

  useEffect(() => {
    calcularTotales();
  }, [detalle, formCabecera.porcentaje_impuesto]);

  useEffect(() => {
    if (formCabecera.validez_dias && formCabecera.fecha_emision) {
      const fechaEmision = new Date(formCabecera.fecha_emision + 'T12:00:00');
      fechaEmision.setDate(fechaEmision.getDate() + parseInt(formCabecera.validez_dias));
      setFechaVencimientoCalculada(fechaEmision.toISOString().split('T')[0]);
    }
  }, [formCabecera.fecha_emision, formCabecera.validez_dias]);

  useEffect(() => {
    if (formCabecera.moneda === 'PEN') {
      setFormCabecera(prev => ({ ...prev, tipo_cambio: 1.0000 }));
      setTipoCambio(null);
      setTipoCambioFecha(null);
    }
  }, [formCabecera.moneda]);

  const cargarCatalogos = async () => {
    try {
      setLoading(true);
      const [resClientes, resProductos, resComerciales] = await Promise.all([
        clientesAPI.getAll({ estado: 'Activo' }),
        productosAPI.getAll({ id_tipo_inventario: 3, estado: 'Activo' }),
        empleadosAPI.getAll({ estado: 'Activo' })
      ]);
      if (resClientes.data.success) {
        setClientes(resClientes.data.data || []);
      }
      if (resProductos.data.success) {
        setProductos(resProductos.data.data || []);
      }
      if (resComerciales.data.success) {
        const vendedores = (resComerciales.data.data || []).filter(
          emp => (['ventas', 'comercial'].includes(emp.rol?.toLowerCase()) || emp.id_empleado === 12)
          && ![2, 21].includes(emp.id_empleado)
        );
        setComerciales(vendedores);
      }
    } catch (err) {
      console.error(err);
      setError('Error al cargar catalogos');
    } finally {
      setLoading(false);
    }
  };

  const cargarCotizacion = async () => {
    try {
      setLoading(true);
      const response = await cotizacionesAPI.getById(id);
      if (response.data.success) {
        const cotizacion = response.data.data;
        if (modoEdicion && cotizacion.convertida_venta) {
          setCotizacionConvertida(true);
          setIdOrdenVenta(cotizacion.id_orden_venta);
        }
        const fechaEmision = modoDuplicar ? getFechaPeru() : cotizacion.fecha_emision.split('T')[0];
        setEsMuestra(cotizacion.es_muestra === 1);
        setFormCabecera({
          id_cliente: cotizacion.id_cliente,
          id_comercial: cotizacion.id_comercial || user?.id_empleado || '',
          fecha_emision: fechaEmision,
          moneda: cotizacion.moneda,
          tipo_impuesto: cotizacion.tipo_impuesto,
          porcentaje_impuesto: cotizacion.porcentaje_impuesto,
          tipo_cambio: cotizacion.tipo_cambio,
          plazo_pago: cotizacion.plazo_pago || 'Contado',
          forma_pago: cotizacion.forma_pago || '',
          direccion_entrega: cotizacion.direccion_entrega || '',
          observaciones: cotizacion.observaciones || '',
          validez_dias: cotizacion.validez_dias || 7,
          plazo_entrega: cotizacion.plazo_entrega || '',
          lugar_entrega: cotizacion.lugar_entrega || ''
        });
        
        const resCli = await clientesAPI.getById(cotizacion.id_cliente);
        if (resCli.data.success) {
          const clienteData = resCli.data.data;
          setClienteSeleccionado(clienteData);
          cargarListasPrecios(clienteData.id_cliente);
          
          if (clienteData.direcciones && clienteData.direcciones.length > 0) {
            setDireccionesCliente(clienteData.direcciones);
          } else if (clienteData.direccion_despacho) {
            setDireccionesCliente([{ id_direccion: 'principal', direccion: clienteData.direccion_despacho, es_principal: 1 }]);
          }

          try {
            const resCredito = await clientesAPI.getEstadoCredito(cotizacion.id_cliente);
            if (resCredito.data.success) {
              setEstadoCredito(resCredito.data.data);
            }
          } catch (err) {
            console.error('Error al cargar estado de credito:', err);
          }
        }

if (cotizacion.detalle && cotizacion.detalle.length > 0) {
  setDetalle(cotizacion.detalle.map(item => {
    const prodCatalogo = productos.find(p => Number(p.id_producto) === Number(item.id_producto));
    const precioCatalogoOriginal = parseFloat(prodCatalogo?.precio_venta ?? item.precio_base ?? item.precio_unitario ?? 0);
    return {
      id_detalle: item.id_detalle,
      id_producto: item.id_producto || null,
      codigo_producto: item.codigo_producto || item.codigo_producto_libre || '',
      producto: item.producto || item.nombre_producto_libre || '',
      unidad_medida: item.unidad_medida || '',
      cantidad: parseFloat(item.cantidad),
      precio_base: parseFloat(item.precio_base || precioCatalogoOriginal),
      moneda_base: item.moneda_base || prodCatalogo?.moneda || cotizacion.moneda || 'PEN', // <-- AQUÍ
      precio_venta: parseFloat(item.precio_unitario || 0),
      moneda: item.moneda || cotizacion.moneda || 'PEN', // <-- AQUÍ
      id_lista_origen: item.id_lista_origen || null,
      precio_lista_snapshot: item.precio_lista_snapshot != null ? parseFloat(item.precio_lista_snapshot) : null,
      descuento_porcentaje: parseFloat(item.descuento_porcentaje || 0),
      stock_actual: item.stock_disponible || null,
      peso_unitario: parseFloat(prodCatalogo?.peso_unitario || 0),
      es_producto_libre: item.es_producto_libre === 1,
      codigo_producto_libre: item.codigo_producto_libre || '',
      nombre_producto_libre: item.nombre_producto_libre || ''
    };
  }));
}
      }
    } catch (err) {
      console.error(err);
      setError('Error al cargar la cotizacion');
    } finally {
      setLoading(false);
    }
  };

  const cargarListasPrecios = async (idCliente) => {
    try {
      setLoadingListas(true);
      const res = await listasPreciosAPI.getCompletasByCliente(idCliente);
      if (res.data.success) {
        setListasPreciosCliente(res.data.data);
        const detalles = Object.fromEntries(res.data.data.map(lista => [lista.id_lista, lista.detalle || []]));
        setDetallesListas(detalles);
      }
    } catch (err) {
      console.error('Error cargando listas de precios', err);
    } finally {
      setLoadingListas(false);
    }
  };

  const toggleListaDesplegada = (idLista) => {
    setListasDesplegadas(prev => ({
      ...prev,
      [idLista]: !prev[idLista]
    }));
  };

  const obtenerTipoCambio = async () => {
    try {
      setLoadingTC(true);
      const cached = sessionStorage.getItem('indpack_tipo_cambio');
      if (cached) {
        const tc = JSON.parse(cached);
        setTipoCambio(tc.venta);
        setTipoCambioFecha(tc.fecha);
        setFormCabecera(prev => ({ ...prev, tipo_cambio: parseFloat(tc.venta).toFixed(4) }));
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
        setFormCabecera(prev => ({ ...prev, tipo_cambio: parseFloat(tcData.venta).toFixed(4) }));
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingTC(false);
    }
  };
  
  const handleCambioMoneda = (nuevaMoneda) => {
    if (nuevaMoneda === formCabecera.moneda) return;
    const hayPrecios = detalle.some(it => parseFloat(it.precio_venta) > 0 || parseFloat(it.precio_base) > 0);
    if (!hayPrecios) {
      setFormCabecera(prev => ({ ...prev, moneda: nuevaMoneda, tipo_cambio: nuevaMoneda === 'PEN' ? 1.0000 : prev.tipo_cambio }));
      return;
    }
    setMonedaPendiente(nuevaMoneda);
    setModalTCAbierto(true);
  };

  const convertirDetalleMoneda = (tc, destino) => {
    const convertir = (valor) => {
      const n = parseFloat(valor);
      if (isNaN(n) || n === 0) return valor;
      const r = destino === 'USD' ? n / tc : n * tc;
      return parseFloat(r.toFixed(4));
    };
setDetalle(prev => prev.map(it => ({
      ...it,
      precio_base: convertir(it.precio_base),
      moneda_base: destino,
      moneda: destino,
      precio_venta: convertir(it.precio_venta),
      precio_lista_snapshot: it.precio_lista_snapshot != null ? convertir(it.precio_lista_snapshot) : it.precio_lista_snapshot
    })));
  };

  const confirmarTipoCambio = (tc, convertir) => {
    const destino = monedaPendiente;
    if (!destino) return;
    if (convertir && tc) convertirDetalleMoneda(tc, destino);
    setFormCabecera(prev => ({
      ...prev,
      moneda: destino,
      tipo_cambio: destino === 'PEN' ? 1.0000 : (tc && tc > 0 ? parseFloat(tc).toFixed(4) : prev.tipo_cambio)
    }));
    if (destino === 'USD' && tc) {
      setTipoCambio(tc);
      setTipoCambioFecha(null);
    }
    setModalTCAbierto(false);
    setMonedaPendiente(null);
  };

  const cancelarTipoCambio = () => {
    setModalTCAbierto(false);
    setMonedaPendiente(null);
  };

  const cargarCartera = async () => {
    if (!user?.id || !['Comercial', 'Ventas'].includes(user.rol)) return;
    try {
      const res = await empleadosAPI.getClientesAsignados(user.id);
      const data = res.data.data;
      setRestringidoCartera(!!data.restringir_clientes);
      setIdsAsignados(data.ids || []);
      setVistaCartera(data.restringir_clientes ? 'asignados' : 'todos');
    } catch (err) {
      console.error('Error al cargar cartera de clientes:', err);
    }
  };

  useEffect(() => {
    cargarCartera();
  }, [user?.id]);

  const esClienteAsignado = (idCliente) => !restringidoCartera || idsAsignados.includes(idCliente);

  const handleSelectCliente = async (cliente, omitirValidacion = false) => {
    if (!omitirValidacion && !esClienteAsignado(cliente.id_cliente)) {
      setError('Este cliente no forma parte de tu cartera asignada. Solo puedes crear cotizaciones para tus clientes asignados.');
      return;
    }
    try {
      const resFullCliente = await clientesAPI.getById(cliente.id_cliente);
      const clienteCompleto = resFullCliente.data.data;
      
      setClienteSeleccionado(clienteCompleto);
      cargarListasPrecios(clienteCompleto.id_cliente);
      
      let direcciones = [];
      if (clienteCompleto.direcciones && clienteCompleto.direcciones.length > 0) {
        direcciones = clienteCompleto.direcciones;
      } else if (clienteCompleto.direccion_despacho) {
        direcciones = [{ id_direccion: 'principal', direccion: clienteCompleto.direccion_despacho, es_principal: 1 }];
      }
      setDireccionesCliente(direcciones);

      const direccionPrincipal = direcciones.find(d => d.es_principal) || direcciones[0];

      const condicion = clienteCompleto.condicion_pago || 'Contado';
const diasCredito = parseInt(clienteCompleto.dias_credito || 0);

let plazoPago = 'Contado';
if (condicion === 'Credito' && clienteCompleto.usar_limite_credito && diasCredito > 0) {
  plazoPago = `Credito ${diasCredito} Dias`;
  if (!PLAZOS_PAGO.includes(plazoPago)) {
    plazoPago = `Credito ${diasCredito} Dias`;
  }
}

setFormCabecera(prev => ({
  ...prev,
  id_cliente: clienteCompleto.id_cliente,
  lugar_entrega: direccionPrincipal ? direccionPrincipal.direccion : '',
  plazo_pago: plazoPago
}));
      const resCredito = await clientesAPI.getEstadoCredito(clienteCompleto.id_cliente);
      if (resCredito.data.success) {
        setEstadoCredito(resCredito.data.data);
      }
    } catch (err) {
      console.error('Error al cargar datos completos del cliente:', err);
      setClienteSeleccionado(cliente);
      const condicionFallback = cliente.condicion_pago || 'Contado';
const diasFallback = parseInt(cliente.dias_credito || 0);
const plazoPagoFallback = (condicionFallback === 'Credito' && cliente.usar_limite_credito && diasFallback > 0)
  ? `Credito ${diasFallback} Dias`
  : 'Contado';

setFormCabecera(prev => ({
  ...prev,
  id_cliente: cliente.id_cliente,
  lugar_entrega: cliente.direccion_despacho || '',
  plazo_pago: plazoPagoFallback
}));
    }
    
    setModalClienteOpen(false);
    setBusquedaCliente('');
  };

  const validarClienteExterno = async () => {
    const documento = nuevoClienteDoc.numero.trim();
    const tipo = nuevoClienteDoc.tipo;
    if (!documento) {
      setErrorApi(`Ingrese un ${tipo} para validar`);
      return;
    }
    if (tipo === 'RUC' && !/^\d{11}$/.test(documento)) {
      setErrorApi('El RUC debe tener 11 digitos');
      return;
    }
    if (tipo === 'DNI' && !/^\d{8}$/.test(documento)) {
      setErrorApi('El DNI debe tener 8 digitos');
      return;                               
    }
    try {
      setLoadingApi(true);
      setErrorApi(null);
      setClienteApiData(null);
      const response = tipo === 'RUC' 
        ? await clientesAPI.validarRUC(documento)
        : await clientesAPI.validarDNI(documento);
      if (response.data.valido) {
        setClienteApiData({
          ...response.data.datos,
          tipo_documento: tipo,
          documento: documento
        });
        if (response.data.ya_registrado) {
          setErrorApi(`Este ${tipo} ya esta registrado en el sistema`);
        }
      } else {
        setErrorApi(response.data.error || `${tipo} no valido`);
      }
    } catch (err) {
      setErrorApi(err.error || `Error al validar ${tipo}`);
    } finally {
      setLoadingApi(false);
    }
  };

  const crearYSeleccionarCliente = async () => {
    if (!clienteApiData) return;
    try {
      setLoadingApi(true);
      const direccionCompleta = clienteApiData.direccion 
        ? [clienteApiData.direccion, clienteApiData.distrito, clienteApiData.provincia, clienteApiData.departamento].filter(Boolean).join(', ')
        : '';
      const nuevoCliente = {
        tipo_documento: nuevoClienteDoc.tipo,
        ruc: nuevoClienteDoc.numero,
        razon_social: clienteApiData.razon_social || clienteApiData.nombre_completo,
        direccion_despacho: direccionCompleta,
        ubigeo: clienteApiData.ubigeo || '',
        estado: 'Activo',
        validar_documento: false
      };
      const response = await clientesAPI.create(nuevoCliente);
      if (response.data.success) {
        const clienteCreado = response.data.data;
        setClientes(prev => [...prev, clienteCreado]);
        if (restringidoCartera && !idsAsignados.includes(clienteCreado.id_cliente)) {
          setIdsAsignados(prev => [...prev, clienteCreado.id_cliente]);
        }
        handleSelectCliente(clienteCreado, true);
        setSuccess('Cliente creado y seleccionado automaticamente');
        setModalClienteOpen(false);
        setTabCliente('lista');
        setNuevoClienteDoc({ tipo: 'RUC', numero: '' });
        setClienteApiData(null);
      }
    } catch (err) {
      console.error(err);
      setErrorApi('Error al crear el cliente automaticamente');
    } finally {
      setLoadingApi(false);
    }
  };

  const handleAgregarProducto = (producto) => {
    const existe = detalle.find(d => d.id_producto === producto.id_producto);
    if (existe) {
      setError('El producto ya esta en el detalle');
      return;
    }
    const precioVenta = parseFloat(producto.precio_venta || 0);
    const monedaProducto = producto.moneda === '$' || producto.moneda === 'USD' ? 'USD' : 'PEN';
    const nuevoItem = {
      id_producto: producto.id_producto,
      codigo_producto: producto.codigo,
      producto: producto.nombre,
      unidad_medida: producto.unidad_medida,
      cantidad: 1,
      precio_base: precioVenta,
      moneda_base: monedaProducto,
      precio_venta: precioVenta,
      moneda: monedaProducto,
      descuento_porcentaje: 0,
      stock_actual: producto.stock_actual,
      peso_unitario: parseFloat(producto.peso_unitario || 0),
      es_producto_libre: false,
      codigo_producto_libre: null,
      nombre_producto_libre: null
    };
    if (detalle.length === 0) {
      setFormCabecera(prev => ({
        ...prev,
        moneda: monedaProducto
      }));
    }
    setDetalle([...detalle, nuevoItem]);
    setModalProductoOpen(false);
    setBusquedaProducto('');
  };

  const handleAgregarProductoLibre = () => {
    const nuevoItem = {
      id_producto: null,
      codigo_producto: '',
      producto: '',
      unidad_medida: 'UND',
      cantidad: 1,
      precio_base: 0,
      moneda_base: formCabecera.moneda,
      precio_venta: 0,
      moneda: formCabecera.moneda,
      descuento_porcentaje: 0,
      stock_actual: null,
      peso_unitario: 0,
      es_producto_libre: true,
      codigo_producto_libre: '',
      nombre_producto_libre: ''
    };
    setDetalle([...detalle, nuevoItem]);
  };
  const handleProductoLibreChange = (index, campo, valor) => {
    const newDetalle = [...detalle];
    newDetalle[index][campo] = valor;
    if (campo === 'codigo_producto_libre') newDetalle[index].codigo_producto = valor;
    if (campo === 'nombre_producto_libre') newDetalle[index].producto = valor;
    setDetalle(newDetalle);
  };

const toggleProductoDesdeLista = (prod, monedaLista, idLista) => {
    const existeIndex = detalle.findIndex(d => Number(d.id_producto) === Number(prod.id_producto));

    if (existeIndex >= 0) {
      const newDetalle = detalle.filter((_, i) => i !== existeIndex);
      setDetalle(newDetalle);
      return;
    }

    const productoCompleto = productos.find(p => Number(p.id_producto) === Number(prod.id_producto));

    // 1. PRECIO BASE = Precio y moneda originales del catálogo
    const precioCatalogo = parseFloat(
      prod.precio_estandar ?? productoCompleto?.precio_venta ?? prod.precio_especial ?? 0
    );
    const monedaCatalogo = (productoCompleto?.moneda === '$' || productoCompleto?.moneda === 'USD') ? 'USD' : 'PEN';

    // 2. PRECIO VENTA = Precio y moneda originales de la lista
    const precioLista = parseFloat(prod.precio_especial || 0);
    const monedaItem = (prod.moneda === '$' || prod.moneda === 'USD' || monedaLista === '$' || monedaLista === 'USD') ? 'USD' : 'PEN';

    // Para calcular el Margen % real si catálogo y lista tienen distinta moneda, se comparan en la misma base
    const tc = (parseFloat(formCabecera.tipo_cambio) > 1 ? parseFloat(formCabecera.tipo_cambio) : parseFloat(tipoCambio)) || 1;
    let baseParaMargen = precioCatalogo;
    if (monedaCatalogo !== monedaItem && tc > 0) {
      baseParaMargen = monedaItem === 'USD' ? precioCatalogo / tc : precioCatalogo * tc;
    }

    const margenInicial = baseParaMargen > 0
      ? ((precioLista - baseParaMargen) / baseParaMargen) * 100
      : 0;

    const nuevoItem = {
      id_producto: prod.id_producto,
      codigo_producto: prod.codigo,
      producto: prod.producto,
      unidad_medida: prod.unidad_medida,
      cantidad: 1,
      precio_base: precioCatalogo,
      moneda_base: monedaCatalogo,
      precio_venta: precioLista,
      moneda: monedaItem,
      id_lista_origen: idLista || prod.id_lista || null,
      precio_lista_snapshot: precioLista,
      descuento_porcentaje: margenInicial,
      stock_actual: productoCompleto?.stock_actual ?? 0,
      peso_unitario: parseFloat(productoCompleto?.peso_unitario || 0),
      es_producto_libre: false,
      codigo_producto_libre: null,
      nombre_producto_libre: null
    };

    if (detalle.length === 0) {
      setFormCabecera(prev => ({
        ...prev,
        moneda: monedaItem
      }));
    }

    setDetalle(prev => [...prev, nuevoItem]);
  };


  const handlePrecioVentaChange = (index, valor) => {
    const newDetalle = [...detalle];
    newDetalle[index].precio_venta = valor;
    const precioVentaNum = parseFloat(valor) || 0;
    const precioBaseNum = parseFloat(newDetalle[index].precio_base) || 0;
    
    if (precioBaseNum > 0) {
      const margen = ((precioVentaNum - precioBaseNum) / precioBaseNum) * 100;
      newDetalle[index].descuento_porcentaje = margen;
    } else {
      newDetalle[index].descuento_porcentaje = 0;
    }
    
    setDetalle(newDetalle);
  };

  const handleCantidadChange = (index, valor) => {
    const newDetalle = [...detalle];
    newDetalle[index].cantidad = valor;
    setDetalle(newDetalle);
  };

  const handleDescuentoChange = (index, valor) => {
    const newDetalle = [...detalle];
    newDetalle[index].descuento_porcentaje = valor;

    const porcentaje = parseFloat(valor);
    let precioBase = parseFloat(newDetalle[index].precio_base) || 0;

    if (!isNaN(porcentaje) && precioBase > 0) {
      const monedaBase = (newDetalle[index].moneda_base === '$' || newDetalle[index].moneda_base === 'USD') ? 'USD' : 'PEN';
      const monedaVenta = (newDetalle[index].moneda === '$' || newDetalle[index].moneda === 'USD') ? 'USD' : 'PEN';
      const tc = (parseFloat(formCabecera.tipo_cambio) > 1 ? parseFloat(formCabecera.tipo_cambio) : parseFloat(tipoCambio)) || 1;

      if (monedaBase !== monedaVenta && tc > 0) {
        precioBase = monedaVenta === 'USD' ? precioBase / tc : precioBase * tc;
      }

      const nuevoPrecioVenta = precioBase * (1 + (porcentaje / 100));
      newDetalle[index].precio_venta = parseFloat(nuevoPrecioVenta.toFixed(4));
    }

    setDetalle(newDetalle);
  };

  const handleEliminarItem = (index) => {
    const newDetalle = detalle.filter((_, i) => i !== index);
    setDetalle(newDetalle);
  };

  const calcularTotales = () => {
    const porcentaje = parseFloat(formCabecera.porcentaje_impuesto) || 0;
    const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
    let subtotal = 0;
    let impuesto = 0;
    let pesoTotal = 0;
    detalle.forEach(item => {
      const precioVenta = parseFloat(item.precio_venta) || 0;
      const lineBase = round2(item.cantidad * precioVenta);
      subtotal += lineBase;
      impuesto += round2(lineBase * (porcentaje / 100));
      const peso = parseFloat(item.peso_unitario || 0);
      if (peso > 0) {
        pesoTotal += item.cantidad * peso;
      }
    });
    subtotal = round2(subtotal);
    impuesto = round2(impuesto);
    const total = round2(subtotal + impuesto);
    setTotales({ subtotal, impuesto, total, pesoTotal });
  };

  const handleTipoImpuestoChange = (codigo) => {
    const tipoImpuesto = TIPOS_IMPUESTO.find(t => t.codigo === codigo);
    if (tipoImpuesto) {
      setFormCabecera(prev => ({
        ...prev,
        tipo_impuesto: codigo,
        porcentaje_impuesto: tipoImpuesto.porcentaje
      }));
    }
  };

  const handleGuardarDireccion = async () => {
    if (!nuevaDireccion.direccion.trim() || !/^\d{6}$/.test(nuevaDireccion.ubigeo)) return;
    try {
      setSavingDireccion(true);
      const payload = {
        id_cliente: formCabecera.id_cliente,
        direccion: nuevaDireccion.direccion,
        ubigeo: nuevaDireccion.ubigeo,
        referencia: nuevaDireccion.referencia
      };
      const response = await cotizacionesAPI.addDireccion(payload);
      if (response.data.success) {
        const nuevaDir = {
          id_direccion: response.data.data.id_direccion,
          direccion: response.data.data.direccion,
          ubigeo: response.data.data.ubigeo,
          es_principal: 0
        };
        setDireccionesCliente([...direccionesCliente, nuevaDir]);
        setFormCabecera(prev => ({ ...prev, lugar_entrega: nuevaDir.direccion }));
        setModalDireccionOpen(false);
        setNuevaDireccion({ direccion: '', ubigeo: '', referencia: '' });
        setSuccess('Direccion agregada correctamente');
      }
    } catch (err) {
      console.error(err);
      setError('Error al guardar la direccion');
    } finally {
      setSavingDireccion(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading || submitCooldown.current) return;
    if (hayMonedasCombinadas) {
    setError('No se puede guardar la cotización con productos en distinta moneda (S/ y $). Elimina los ítems de una moneda o convierte la cotización.');
    return;
  }

    submitCooldown.current = true;
    setCooldownActivo(true);

    setError(null);
    try {
      setLoading(true);
      const payload = {
        id_cliente: parseInt(formCabecera.id_cliente),
        id_comercial: formCabecera.id_comercial ? parseInt(formCabecera.id_comercial) : null,
        fecha_emision: formCabecera.fecha_emision,
        moneda: formCabecera.moneda,
        tipo_impuesto: formCabecera.tipo_impuesto,
        porcentaje_impuesto: parseFloat(formCabecera.porcentaje_impuesto),
        tipo_cambio: parseFloat(formCabecera.tipo_cambio),
        plazo_pago: formCabecera.plazo_pago,
        forma_pago: formCabecera.forma_pago || null,
        direccion_entrega: formCabecera.direccion_entrega || null,
        lugar_entrega: formCabecera.lugar_entrega || null,
        plazo_entrega: formCabecera.plazo_entrega || null,
        validez_dias: parseInt(formCabecera.validez_dias) || 7,
        observaciones: formCabecera.observaciones || null,
        es_muestra: esMuestra,
        detalle: detalle.map((item, index) => {
          const precioVenta = parseFloat(item.precio_venta) || 0;
          const precioBase = parseFloat(item.precio_base) || precioVenta;

return {
            id_producto: item.es_producto_libre ? null : item.id_producto,
            producto: item.es_producto_libre ? null : item.producto?.trim(),
            descripcion: item.es_producto_libre ? null : item.producto?.trim(),
            es_producto_libre: item.es_producto_libre || false,
            codigo_producto_libre: item.es_producto_libre ? item.codigo_producto_libre?.trim() : null,
            nombre_producto_libre: item.es_producto_libre ? item.nombre_producto_libre?.trim() : null,
            unidad_medida: item.unidad_medida || null,
            cantidad: parseFloat(item.cantidad),
            precio_base: precioBase,
            precio_venta: precioVenta,
            id_lista_origen: item.es_producto_libre ? null : (item.id_lista_origen || null),
            precio_lista_snapshot: item.precio_lista_snapshot != null ? parseFloat(item.precio_lista_snapshot) : null,
            descuento_porcentaje: parseFloat(item.descuento_porcentaje) || 0,
            orden: index + 1
          };
        })
      };
      let response;
      if (modoEdicion) {
        response = await cotizacionesAPI.update(id, payload);
      } else {
        response = await cotizacionesAPI.create(payload);
      }

      if (response.data.success) {
        if (modoEdicion) {
          setSuccess('Cotizacion actualizada exitosamente');
          setTimeout(() => navigate(`/ventas/cotizaciones/${id}`), 1500);
        } else {
          setSuccess(`Cotizacion creada: ${response.data.data.numero_cotizacion}`);
          setTimeout(() => navigate(`/ventas/cotizaciones/${response.data.data.id_cotizacion}`), 1500);
        }
      } else {
        submitCooldown.current = false;
        setCooldownActivo(false);
      }
    } catch (err) {
      console.error(err);
      setError(err.response?.data?.error || `Error al ${modoEdicion ? 'actualizar' : 'crear'} cotizacion`);
      submitCooldown.current = false;
      setCooldownActivo(false);
    } finally {
      setLoading(false);
    }
  };

  const clientesFiltrados = clientes.filter(c => {
    const coincideBusqueda =
      c.razon_social.toLowerCase().includes(busquedaCliente.toLowerCase()) ||
      c.ruc.includes(busquedaCliente);
    if (!coincideBusqueda) return false;
    if (restringidoCartera && vistaCartera === 'asignados') {
      return idsAsignados.includes(c.id_cliente);
    }
    return true;
  });

  const productosFiltrados = productos.filter(p =>
    p.nombre.toLowerCase().includes(busquedaProducto.toLowerCase()) ||
    p.codigo.toLowerCase().includes(busquedaProducto.toLowerCase())
  );

  if (loading && clientes.length === 0) {
    return <Loading variant="form" />;
  }

const monedasEnDetalle = [...new Set(
    detalle
      .filter(it => !it.es_producto_libre)
      .map(it => (it.moneda === '$' || it.moneda === 'USD') ? 'USD' : 'PEN')
  )];
  const hayMonedasCombinadas = monedasEnDetalle.length > 1;

  const tituloFormulario = modoEdicion ? 'Editar Cotizacion' : modoDuplicar ? 'Duplicar Cotizacion' : 'Nueva Cotizacion';
  const subtituloFormulario = modoEdicion ? 'Modificar cotizacion existente' : modoDuplicar ? 'Crear nueva cotizacion basada en una existente' : 'Emitir cotizacion de venta al cliente';

  return (
    <div className="pg-page vt-page">
      <header className="pg-header">
        <div>
          <button type="button" className="btn btn-ghost btn-sm vt-back" onClick={() => navigate('/ventas/cotizaciones')}>
            <ArrowLeft size={15} /> Volver a cotizaciones
          </button>
          <span className="pg-eyebrow"><FileText size={13} /> Cotizaciones</span>
          <h1 className="pg-title">{tituloFormulario}</h1>
          {(esMuestra || cotizacionConvertida) && (
            <div className="pg-drawer-badges">
              {esMuestra && (
                <span className="badge badge-warning">
                  <FlaskConical size={11} />Muestra
                </span>
              )}
              {cotizacionConvertida && (
                <span className="badge badge-primary">
                  <Lock size={11} />Convertida
                </span>
              )}
            </div>
          )}
          <p className="pg-subtitle">{subtituloFormulario}</p>
        </div>
      </header>

      <div className="pg-stack">
      {error && <Alert type="error" message={error} onClose={() => setError(null)} />}
      {success && <Alert type="success" message={success} onClose={() => setSuccess(null)} />}

      {cotizacionConvertida && (
        <Alert 
          type="info" 
          message={
            <div className="flex items-center justify-between">
              <span>Esta cotizacion ya fue convertida a Orden de Venta y no puede ser editada.</span>
              {idOrdenVenta && (
                <button
                  className="btn btn-sm btn-primary ml-4"
                  onClick={() => navigate(`/ventas/ordenes/${idOrdenVenta}`)}
                >
                  Ver Orden de Venta <ExternalLink size={14} className="inline ml-1" />
                </button>
              )}
            </div>
          }
        />
      )}

      <form onSubmit={handleSubmit} className="pg-stack">
        <section className="pg-panel">
          <div className="pg-panel-head">
            <h2 className="pg-panel-title">
              <Building size={16} />
              Cliente *
            </h2>
          </div>
          <div className="pg-panel-body">
            {clienteSeleccionado ? (
              <div className="flex flex-col gap-4">
                <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                  <div className="flex justify-between items-start">
                    <div className="flex-1 grid grid-cols-2 gap-4">
                      <div>
                        <label className="text-sm font-medium text-muted">Cliente:</label>
                        <p className="font-bold text-lg">{clienteSeleccionado.razon_social}</p>
                      </div>
                      <div>
                        <label className="text-sm font-medium text-muted">
                            {clienteSeleccionado.tipo_documento || (clienteSeleccionado.ruc && clienteSeleccionado.ruc.length === 8 ? 'DNI' : 'RUC')}:
                        </label>
                        <p className="font-bold">{clienteSeleccionado.ruc}</p>
                      </div>
                    </div>
                    <button 
                      type="button" 
                      className="btn btn-sm btn-outline" 
                      onClick={() => {
                        setClienteSeleccionado(null);
                        setEstadoCredito(null);
                        setDireccionesCliente([]);
                        setListasPreciosCliente([]);
                        setDetallesListas({});
                      }}
                    >
                      Cambiar
                    </button>
                  </div>
                </div>
                
                {estadoCredito && (
                  <div className="grid grid-cols-2 gap-4">
                    <div className="p-3 border rounded-lg bg-white shadow-sm">
                      <div className="flex items-center gap-2 mb-2 text-primary font-bold text-sm">
                        <CreditCard size={16}/> LINEA DE CREDITO PEN
                      </div>
                      <div className="grid grid-cols-2 gap-1 text-xs">
                        <span className="text-muted">Limite:</span> <span className="font-bold text-right">S/ {formatearNumero(estadoCredito.credito_pen.limite)}</span>
                        <span className="text-muted">Utilizado:</span> <span className="font-bold text-right text-red-600">S/ {formatearNumero(estadoCredito.credito_pen.utilizado)}</span>
                        <div className="vt-span-full vt-divider"></div>
                        <span className="text-muted font-bold">Disponible:</span> <span className="font-bold text-right text-green-600 text-sm">S/ {formatearNumero(estadoCredito.credito_pen.disponible)}</span>
                      </div>
                    </div>
                    <div className="p-3 border rounded-lg bg-white shadow-sm">
                      <div className="flex items-center gap-2 mb-2 text-blue-600 font-bold text-sm">
                        <DollarSign size={16}/> LINEA DE CREDITO USD
                      </div>
                      <div className="grid grid-cols-2 gap-1 text-xs">
                        <span className="text-muted">Limite:</span> <span className="font-bold text-right">$ {formatearNumero(estadoCredito.credito_usd.limite)}</span>
                        <span className="text-muted">Utilizado:</span> <span className="font-bold text-right text-red-600">$ {formatearNumero(estadoCredito.credito_usd.utilizado)}</span>
                        <div className="vt-span-full vt-divider"></div>
                        <span className="text-muted font-bold">Disponible:</span> <span className="font-bold text-right text-green-600 text-sm">$ {formatearNumero(estadoCredito.credito_usd.disponible)}</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <button 
                type="button" 
                className="btn btn-primary btn-lg w-full" 
                onClick={() => {
                  setModalClienteOpen(true);
                  setTabCliente('lista');
                  setNuevoClienteDoc({ tipo: 'RUC', numero: '' });
                  setClienteApiData(null);
                  setErrorApi(null);
                }}
                
              >
                <Search size={20} />
                Seleccionar Cliente
              </button>
            )}
          </div>
        </section>

        <section className="pg-panel">
          <div className="pg-panel-head">
            <h2 className="pg-panel-title">
              <Calendar size={16} />
              Datos de la Cotizacion
            </h2>
          </div>
          <div className="pg-panel-body">
            <div className="vt-form-grid">
              <div className="form-group">
                <label className="form-label">Fecha de Emision *</label>
                <input
                  type="date"
                  className="form-input"
                  value={formCabecera.fecha_emision}
                  onChange={(e) => setFormCabecera({ ...formCabecera, fecha_emision: e.target.value })}
                  
                  required
                />
              </div>
              {!esMuestra && (
                <>
                  <div className="form-group">
                    <label className="form-label">Validez (dias) *</label>
                    <input
                      type="number"
                      className="form-input"
                      value={formCabecera.validez_dias}
                      onChange={(e) => setFormCabecera({ ...formCabecera, validez_dias: e.target.value })}
                      min="1"
                      
                      required
                      onWheel={handleWheelDisable}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Fecha de Vencimiento (calculada)</label>
                    <input
                      type="date"
                      className="form-input"
                      value={fechaVencimientoCalculada}
                      readOnly
                    />
                    <small className="text-muted block mt-1">
                      <Info size={12} className="inline" /> Se calcula automaticamente
                    </small>
                  </div>
                </>
              )}
              <div className="form-group">
                <label className="form-label">Moneda *</label>
                <select
                  className="form-select"
                  value={formCabecera.moneda}
                  onChange={(e) => handleCambioMoneda(e.target.value)}

                  required
                >
                  <option value="PEN">Soles (PEN)</option>
                  <option value="USD">Dolares (USD)</option>
                </select>
              </div>
              {!esMuestra && (
                <div className="form-group">
                  <label className="form-label">Tipo de Impuesto *</label>
                  <select
                    className="form-select"
                    value={formCabecera.tipo_impuesto}
                    onChange={(e) => handleTipoImpuestoChange(e.target.value)}
                    
                    required
                  >
                    {TIPOS_IMPUESTO.map(tipo => (
                      <option key={tipo.codigo} value={tipo.codigo}>{tipo.nombre}</option>
                    ))}
                  </select>
                </div>
              )}
              {formCabecera.moneda === 'USD' && (
                <div className="form-group">
                  <label className="form-label">Tipo de Cambio</label>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      className="form-input"
                      value={formCabecera.tipo_cambio}
                      onChange={(e) => setFormCabecera({ ...formCabecera, tipo_cambio: e.target.value })}
                      step="0.0001"
                      min="0"
                      
                      onWheel={handleWheelDisable}
                    />
                    <button 
                      type="button" 
                      className="btn btn-primary" 
                      onClick={obtenerTipoCambio} 
                      disabled={loadingTC || cotizacionConvertida}
                    >
                      {loadingTC ? <RefreshCw size={18} className="animate-spin" /> : <RefreshCw size={18} />}
                    </button>
                  </div>
                  {tipoCambioFecha && (
                    <small className="text-success block mt-1">
  SUNAT: {new Date(tipoCambioFecha + 'T12:00:00').toLocaleDateString('es-PE')}
</small>
                  )}
                </div>
              )}
              {!esMuestra && (
                <>
                  <div className="form-group">
                    <label className="form-label">Condicion de Pago</label>
                    {clienteSeleccionado?.condicion_pago ? (
                      <div className="flex items-center gap-2 p-2 bg-gray-100 border rounded-lg">
                        <Lock size={14} className="text-muted" />
                        <span className="font-medium">
                          {clienteSeleccionado.condicion_pago === 'Credito'
                            ? `Credito ${clienteSeleccionado.dias_credito} Dias`
                            : 'Contado'}
                        </span>
                        <span className="text-xs text-muted ml-auto">Definido en ficha del cliente</span>
                      </div>
                    ) : (
                      <>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            className={`btn flex-1 ${formCabecera.plazo_pago === 'Contado' ? 'btn-primary' : 'btn-outline'}`}
                            onClick={() => setFormCabecera(prev => ({ ...prev, plazo_pago: 'Contado' }))}
                            
                          >
                            Contado
                          </button>
                          <button
                            type="button"
                            className={`btn flex-1 ${formCabecera.plazo_pago !== 'Contado' && formCabecera.plazo_pago !== '' ? 'btn-primary' : 'btn-outline'}`}
                            onClick={() => {
                              if (estadoCredito?.usar_limite_credito) {
                                setFormCabecera(prev => ({ ...prev, plazo_pago: '' }));
                              }
                            }}
                            disabled={cotizacionConvertida || !estadoCredito?.usar_limite_credito}
                            title={!estadoCredito?.usar_limite_credito ? 'Este cliente no tiene credito habilitado' : ''}
                          >
                            {!estadoCredito?.usar_limite_credito && <Lock size={14} className="mr-1" />}
                            Credito
                          </button>
                        </div>
                        {formCabecera.plazo_pago !== 'Contado' && (
                          <div className="form-group animate-fadeIn mt-3">
                            <label className="form-label">Dias de Credito *</label>
                            <select
                              className="form-select border-primary"
                              value={formCabecera.plazo_pago === 'Contado' ? '' : formCabecera.plazo_pago}
                              onChange={(e) => setFormCabecera({ ...formCabecera, plazo_pago: e.target.value })}
                              
                              required={formCabecera.plazo_pago !== 'Contado'}
                            >
                              <option value="">Seleccione los dias...</option>
                              {PLAZOS_PAGO.filter(p => p !== 'Contado').map(plazo => (
                                <option key={plazo} value={plazo}>{plazo}</option>
                              ))}
                            </select>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                  <div className="form-group">
                    <label className="form-label">Forma de Pago</label>
                    <select
                      className="form-select"
                      value={formCabecera.forma_pago}
                      onChange={(e) => setFormCabecera({ ...formCabecera, forma_pago: e.target.value })}
                      
                    >
                      <option value="">Seleccione...</option>
                      {FORMAS_PAGO.map(forma => (
                        <option key={forma} value={forma}>{forma}</option>
                      ))}
                    </select>
                  </div>
                </>
              )}
              <div className="form-group">
                <label className="form-label">Plazo de Entrega</label>
                <select
                  className="form-select"
                  value={formCabecera.plazo_entrega}
                  onChange={(e) => setFormCabecera({ ...formCabecera, plazo_entrega: e.target.value })}
                  
                >
                  <option value="">Seleccione...</option>
                  {PLAZOS_ENTREGA.map(plazo => (
                    <option key={plazo} value={plazo}>{plazo}</option>
                  ))}
                </select>
              </div>
              <div className="form-group vt-span-full">
                <label className="form-label">Vendedor/Comercial</label>
                <select
                  className="form-select"
                  value={formCabecera.id_comercial}
                  onChange={(e) => setFormCabecera({ ...formCabecera, id_comercial: e.target.value })}
                  
                >
                  <option value="">Seleccione...</option>
                  {comerciales.map(c => (
                    <option key={c.id_empleado} value={c.id_empleado}>
                      {c.nombre_completo} ({c.rol})
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="form-group mt-4">
              <label className="form-label">Lugar de Entrega</label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  {direccionesCliente.length > 0 ? (
                    <>
                      <select
                        className="form-select pl-10"
                        value={formCabecera.lugar_entrega}
                        onChange={(e) => setFormCabecera({ ...formCabecera, lugar_entrega: e.target.value })}
                        
                      >
                        <option value="">Seleccione una direccion...</option>
                        {direccionesCliente.map((dir, idx) => (
                          <option key={idx} value={dir.direccion}>
                            {dir.direccion} {dir.es_principal ? '(Principal)' : ''}
                          </option>
                        ))}
                      </select>
                      <MapPin className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
                    </>
                  ) : (
                    <input
                      type="text"
                      className="form-input"
                      value={formCabecera.lugar_entrega}
                      onChange={(e) => setFormCabecera({ ...formCabecera, lugar_entrega: e.target.value })}
                      placeholder="Direccion de entrega"
                      
                    />
                  )}
                </div>
                {clienteSeleccionado && !cotizacionConvertida && (
                  <button 
                    type="button" 
                    className="btn btn-outline px-3" 
                    onClick={() => setModalDireccionOpen(true)}
                    title="Guardar nueva direccion"
                  >
                    <Plus size={18} />
                  </button>
                )}
              </div>
            </div>
            <div className="form-group">
              <label className="form-label">Observaciones</label>
              <textarea
                className="form-textarea"
                value={formCabecera.observaciones}
                onChange={(e) => setFormCabecera({ ...formCabecera, observaciones: e.target.value })}
                rows={3}
                placeholder="Observaciones adicionales..."
                
              />
            </div>

            {esMuestra && (
              <div className="form-group mt-2">
                <div className="vt-note is-warning">
                  <FlaskConical size={16} />
                  <div>
                    <strong>Cotización de Muestra (histórica).</strong>
                    <p>Las nuevas muestras se crean desde <b>Órdenes de Venta → Orden de Muestra</b>.</p>
                  </div>
                </div>
              </div>
            )}
          </div>
        </section>

        {listasPreciosCliente.length > 0 && !cotizacionConvertida && (
          <section className="pg-panel">
            <div className="pg-panel-head">
              <h2 className="pg-panel-title">
                <Package size={16} /> Listas de Precios
              </h2>
              <div className="pg-search vt-lista-search">
                <Search size={14} />
                <input
                  type="text"
                  className="form-input"
                  placeholder="Buscar lista..."
                  aria-label="Buscar lista de precios"
                  value={busquedaLista}
                  onChange={(e) => setBusquedaLista(e.target.value)}
                />
              </div>
            </div>
            <div className="pg-panel-body vt-listas-body">
              <div className="flex gap-4 overflow-x-auto pb-2">
                {listasPreciosCliente
                  .filter(l => l.nombre_lista.toLowerCase().includes(busquedaLista.toLowerCase()))
                  .map(lista => (
                  <div key={lista.id_lista} className="vt-lista-card">
                    <div
                      className="vt-lista-card-head"
                      onClick={() => toggleListaDesplegada(lista.id_lista)}
                    >
                      <div>
                        <span className="pg-cell-main">{lista.nombre_lista}</span>
                        <span className="pg-cell-sub">{lista.total_productos} productos</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="badge badge-sm badge-outline">{lista.moneda}</span>
                        {listasDesplegadas[lista.id_lista] ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                      </div>
                    </div>
                    
                    {listasDesplegadas[lista.id_lista] && (
                      <div className="vt-lista-card-body">
                        {detallesListas[lista.id_lista] ? (
                          <table className="table w-full text-xs">
                            <tbody>
                              {detallesListas[lista.id_lista].map(prod => {
                                const isSelected = detalle.some(d => d.id_producto === prod.id_producto);
                                return (
                                  <tr
                                    key={prod.id_producto}
                                    className={isSelected ? 'is-selected' : ''}
                                    onClick={() => toggleProductoDesdeLista(prod, lista.moneda, lista.id_lista)}
                                  >
                                    <td className="vt-lista-td">
                                      <div className="vt-lista-item">
                                        <span className={`vt-ms-box ${isSelected ? 'is-on' : ''}`}>
                                          {isSelected && <Check size={10} />}
                                        </span>
                                        <div className="vt-grow">
                                          <span className="pg-cell-main pg-truncate" title={prod.producto}>{prod.producto}</span>
                                          <div className="vt-lista-item-meta">
                                            <span className="pg-cell-sub">{prod.codigo}</span>
                                             <span className="pg-tag is-accent">{(prod.moneda || lista.moneda) === 'USD' ? '$' : 'S/'} {parseFloat(prod.precio_especial).toFixed(2)}</span>
                                          </div>
                                        </div>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        ) : (
                          <div className="p-4 text-center text-muted text-xs flex items-center justify-center gap-2">
                            <Loader size={14} className="animate-spin" /> Cargando...
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
                {listasPreciosCliente.length === 0 && (
                  <p className="pg-empty-line">
                    No se encontraron listas de precios para este cliente.
                  </p>
                )}
              </div>
            </div>
          </section>
        )}

        <section className="pg-panel">
          <div className="pg-panel-head">
            <div className="vt-head-row">
              <h2 className="pg-panel-title">
                <Calculator size={16} />
                Productos *
                {esMuestra && (
                  <span className="badge badge-warning">
                    <FlaskConical size={11} />Modo Muestra — MUE-YYYY-XXXX
                  </span>
                )}
              </h2>
              <div className="flex gap-2">
                {esMuestra ? (
                  <>
                    <button
                      type="button"
                      className="btn btn-outline btn-warning"
                      onClick={handleAgregarProductoLibre}

                    >
                      <Plus size={18} /> Producto Muestra
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline"
                      onClick={() => setModalProductoOpen(true)}
                      
                    >
                      <Plus size={18} /> Desde Inventario
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => setModalProductoOpen(true)}
                    
                  >
                    <Plus size={20} /> Agregar Producto
                  </button>
                )}
              </div>
            </div>
          </div>
         <div className="pg-panel-body">
            {detalle.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Codigo</th>
                      <th>Descripcion</th>
                      <th className="text-right">Cantidad</th>
                      <th>UM</th>
                      <th className="text-right">Peso Total</th>
                      <th className="text-right">P. Base</th>
                      <th className="text-right">P. Venta</th>
                      {esAdmin && <th className="text-right">Margen %</th>}
                      <th className="text-right">Subtotal</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {detalle.map((item, index) => {
                      const precioVenta = parseFloat(item.precio_venta) || 0;
                      const valorVenta = item.cantidad * precioVenta;
                      const editandoEsteNombre = indiceEditandoNombre === index;

                      return (
                        <tr
                          key={item.id_detalle || item.id_producto || `libre-${index}`}
                          className={item.es_producto_libre ? 'bg-amber-50' : ''}
                        >
                          <td className="font-mono text-sm">
                            {item.es_producto_libre ? (
                              <input
                                type="text"
                                className="form-input font-mono text-sm vt-input-muestra"
                                value={item.codigo_producto_libre || ''}
                                onChange={(e) => handleProductoLibreChange(index, 'codigo_producto_libre', e.target.value)}
                                placeholder="Cod. muestra"
                                required
                              />
                            ) : (
                              item.codigo_producto
                            )}
                          </td>
                          <td>
                            {item.es_producto_libre ? (
                              <input
                                type="text"
                                className="form-input vt-input-muestra"
                                style={{ minWidth: '220px' }}
                                value={item.nombre_producto_libre || ''}
                                onChange={(e) => handleProductoLibreChange(index, 'nombre_producto_libre', e.target.value)}
                                placeholder="Nombre del producto muestra"
                                required
                              />
                            ) : editandoEsteNombre ? (
                              <div className="flex items-center gap-1">
                                <input
                                  type="text"
                                  className="form-input"
                                  style={{ minWidth: '260px' }}
                                  value={nombreTemporal}
                                  onChange={(e) => setNombreTemporal(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      confirmarEdicionNombre(index);
                                    } else if (e.key === 'Escape') {
                                      cancelarEdicionNombre();
                                    }
                                  }}
                                  autoFocus
                                />
                                <button
                                  type="button"
                                  className="btn btn-sm btn-success"
                                  onClick={() => confirmarEdicionNombre(index)}
                                  title="Confirmar nombre"
                                >
                                  <Check size={14} />
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline"
                                  onClick={cancelarEdicionNombre}
                                  title="Cancelar"
                                >
                                  <X size={14} />
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center justify-between gap-2">
                                <span>{item.producto}</span>
                                <button
                                  type="button"
                                  className="pg-iconbtn"
                                  onClick={() => iniciarEdicionNombre(index, item.producto)}
                                  title="Editar nombre del producto"
                                  aria-label={`Editar nombre de ${item.producto}`}
                                >
                                  <Edit2 size={14} />
                                </button>
                              </div>
                            )}
                          </td>
                          <td>
                            <input
                              type="text"
                              inputMode="decimal"
                              className="form-input text-right"
                              value={item.cantidad}
                              onChange={(e) => {
                                const val = e.target.value.replace(',', '.');
                                if (val === '' || /^\d*\.?\d*$/.test(val)) handleCantidadChange(index, val);
                              }}
                              required
                            />
                          </td>
                          <td className="text-sm text-muted">
                            {item.es_producto_libre ? (
                              <input
                                type="text"
                                className="form-input text-sm vt-input-muestra"
                                style={{ width: '80px' }}
                                value={item.unidad_medida || ''}
                                onChange={(e) => handleProductoLibreChange(index, 'unidad_medida', e.target.value)}
                                placeholder="UM"
                              />
                            ) : (
                              item.unidad_medida
                            )}
                          </td>
                          <td className="text-right text-sm">
                            {(() => {
                              const peso = parseFloat(item.peso_unitario || 0);
                              if (peso === 0) return <span className="text-muted">—</span>;
                              const pesoTotal = item.cantidad * peso;
                              return (
                                <div>
                                  <span className="font-bold">{formatearPeso(pesoTotal)}</span>
                                  <div className="pg-cell-sub">{formatearPeso(peso)}/u</div>
                                </div>
                              );
                            })()}
                          </td>
                          <td>
                            <div className="flex items-center gap-1">
                              <span className="text-xs font-bold text-muted">
                                {(item.moneda_base || item.moneda || formCabecera.moneda) === 'USD' ? '$' : 'S/'}
                              </span>
                              <input
                                type="number"
                                className={`form-input text-right ${item.es_producto_libre ? 'vt-input-muestra' : 'bg-gray-100'}`}
                                value={item.precio_base}
                                readOnly={!item.es_producto_libre}
                                onChange={item.es_producto_libre ? (e) => handleProductoLibreChange(index, 'precio_base', parseFloat(e.target.value) || 0) : undefined}
                                min="0"
                                step="0.001"
                              />
                            </div>
                          </td>
                          <td>
                            <div className="flex items-center gap-1">
                              <span className="text-xs font-bold text-primary">
                                {(item.moneda || formCabecera.moneda) === 'USD' ? '$' : 'S/'}
                              </span>
                              <input
                                type="text"
                                inputMode="decimal"
                                className="form-input text-right bg-blue-50"
                                value={item.precio_venta}
                                onChange={(e) => {
                                  const val = e.target.value.replace(',', '.');
                                  if (val === '' || /^\d*\.?\d*$/.test(val)) handlePrecioVentaChange(index, val);
                                }}
                                placeholder="0.000"
                                required={!esMuestra}
                              />
                            </div>
                          </td>
                          {esAdmin && (
                            <td>
                              <input
                                type="text"
                                inputMode="decimal"
                                className="form-input text-right bg-blue-50"
                                value={
                                  typeof item.descuento_porcentaje === 'string'
                                    ? item.descuento_porcentaje
                                    : (item.descuento_porcentaje !== '' && item.descuento_porcentaje != null
                                        ? Number(parseFloat(item.descuento_porcentaje).toFixed(2))
                                        : '')
                                }
                                onChange={(e) => {
                                  const val = e.target.value.replace(',', '.');
                                  if (val === '' || val === '-' || /^-?\d*\.?\d*$/.test(val)) {
                                    handleDescuentoChange(index, val);
                                  }
                                }}
                                onBlur={(e) => {
                                  const num = parseFloat(e.target.value);
                                  handleDescuentoChange(index, isNaN(num) ? 0 : parseFloat(num.toFixed(2)));
                                }}
                                placeholder="0.00"
                              />
                            </td>
                          )}
                          <td className="text-right font-bold">
                            {formatearMonedaGral(valorVenta, item.moneda || formCabecera.moneda)}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-sm btn-danger"
                              onClick={() => handleEliminarItem(index)}
                            >
                              <Trash2 size={14} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="pg-empty vt-empty-dashed">
                <Calculator size={28} />
                <strong>No hay productos agregados</strong>
                <div className="pg-rowactions">
                  {esMuestra ? (
                    <>
                      <button
                        type="button"
                        className="btn btn-outline btn-warning"
                        onClick={handleAgregarProductoLibre}
                      >
                        <Plus size={20} /> Producto Muestra
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline"
                        onClick={() => setModalProductoOpen(true)}
                      >
                        <Plus size={20} /> Desde Inventario
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => setModalProductoOpen(true)}
                    >
                      <Plus size={20} /> Agregar Primer Producto
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>
{detalle.length > 0 && (
          hayMonedasCombinadas ? (
            <section className="pg-panel">
              <div className="pg-panel-body">
                <div className="vt-note is-warning">
                  <AlertCircle size={18} />
                  <div>
                    <strong>No se pueden calcular productos con precios de distinta moneda.</strong>
                    <p>Hay productos en Soles (S/) y Dólares ($). Elimina los ítems de una moneda o convierte la cotización para calcular el Sub total, IGV y Total.</p>
                  </div>
                </div>
              </div>
            </section>
          ) : (
            <section className="pg-panel">
              <div className="pg-panel-body">
                <dl className="vt-sum vt-sum-side">
                  {totales.pesoTotal > 0 && (
                    <div>
                      <dt><Package size={13} /> Peso total</dt>
                      <dd className="vt-text-accent">{formatearPeso(totales.pesoTotal)}</dd>
                    </div>
                  )}
                  <div>
                    <dt>Sub total</dt>
                    <dd>{formatearMonedaGral(totales.subtotal, formCabecera.moneda)}</dd>
                  </div>
                  <div>
                    <dt>{TIPOS_IMPUESTO.find(t => t.codigo === formCabecera.tipo_impuesto)?.nombre}</dt>
                    <dd>{formatearMonedaGral(totales.impuesto, formCabecera.moneda)}</dd>
                  </div>
                  <div className="vt-sum-total">
                    <dt>Total</dt>
                    <dd>{formatearMonedaGral(totales.total, formCabecera.moneda)}</dd>
                  </div>
                </dl>
              </div>
            </section>
          )
        )}

        <div className="flex gap-3 justify-end">
          <button type="button" className="btn btn-outline" onClick={() => navigate('/ventas/cotizaciones')}>
            Cancelar
          </button>
       <button
  type="submit"
  className="btn btn-primary btn-lg"
  disabled={loading || !clienteSeleccionado || detalle.length === 0 || cooldownActivo || hayMonedasCombinadas}
  title={hayMonedasCombinadas ? 'No se puede guardar con productos en distinta moneda (S/ y $)' : ''}
>
  <Save size={20} />
  {loading ? 'Procesando...' : cooldownActivo ? 'Espere por favor...' : modoEdicion ? 'Actualizar Cotizacion' : 'Guardar Cotizacion'}
</button>
        </div>
      </form>
      </div>

      <Modal isOpen={modalClienteOpen} onClose={() => setModalClienteOpen(false)} title="Seleccionar Cliente" size="lg">
        <div className="pg-segmented vt-modal-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tabCliente === 'lista'}
            className={tabCliente === 'lista' ? 'active' : ''}
            onClick={() => setTabCliente('lista')}
          >
            <Search size={13} /> Buscar en Lista
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tabCliente === 'nuevo'}
            className={tabCliente === 'nuevo' ? 'active' : ''}
            onClick={() => setTabCliente('nuevo')}
          >
            <Plus size={13} /> Nuevo / Validar
          </button>
        </div>
        {tabCliente === 'lista' ? (
          <>
            {restringidoCartera && (
              <div className="flex gap-2 mb-3">
                <button
                  type="button"
                  className={`btn btn-sm flex-1 ${vistaCartera === 'asignados' ? 'btn-primary' : 'btn-outline'}`}
                  onClick={() => setVistaCartera('asignados')}
                >
                  Mis clientes asignados ({idsAsignados.length})
                </button>
                <button
                  type="button"
                  className={`btn btn-sm flex-1 ${vistaCartera === 'todos' ? 'btn-primary' : 'btn-outline'}`}
                  onClick={() => setVistaCartera('todos')}
                >
                  Ver todos
                </button>
              </div>
            )}
            <div className="mb-4 relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
              <input
                type="text"
                className="form-input pl-10"
                placeholder="Buscar por razon social o RUC..."
                value={busquedaCliente}
                onChange={(e) => setBusquedaCliente(e.target.value)}
                autoFocus
              />
            </div>
            <div className="max-h-96 overflow-y-auto">
              {clientesFiltrados.length > 0 ? (
                <div className="vt-stack-sm">
                  {clientesFiltrados.map(cliente => {
                    const asignado = esClienteAsignado(cliente.id_cliente);
                    return (
                    <div
                      key={cliente.id_cliente}
                      className={`p-4 border rounded-lg transition flex justify-between items-center group ${asignado ? 'hover:border-primary hover:bg-blue-50 cursor-pointer' : 'opacity-60 vt-cursor-na bg-gray-50'}`}
                      onClick={() => asignado ? handleSelectCliente(cliente) : setError('Este cliente no forma parte de tu cartera asignada.')}
                      title={asignado ? '' : 'Cliente no asignado a tu cartera'}
                    >
                      <div>
                        <div className={`font-bold text-gray-800 ${asignado ? 'group-hover:text-primary' : ''} transition-colors`}>{cliente.razon_social}</div>
                        <div className="text-sm text-muted font-mono">{cliente.ruc}</div>
                      </div>
                      <div className="text-right flex flex-col items-end gap-1">
                        {!asignado && (
                          <span className="badge badge-secondary">
                            <Lock size={10}/> No asignado
                          </span>
                        )}
                        {cliente.usar_limite_credito === 1 ? (
                          <>
                            <span className="badge badge-success">
                              <CheckCircle size={10}/> Credito Activo
                            </span>
                            <div className="pg-cell-sub">
                              S/ {formatearNumero(parseFloat(cliente.limite_credito_pen))} | $ {formatearNumero(parseFloat(cliente.limite_credito_usd))}
                            </div>
                          </>
                        ) : (
                          <span className="badge badge-secondary">
                            <Lock size={10}/> Solo Contado
                          </span>
                        )}
                      </div>
                    </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-center text-muted py-8">No se encontraron clientes</p>
              )}
            </div>
          </>
        ) : (
          <div className="pg-stack">
            <div className="flex gap-2">
              <button
                type="button"
                className={`btn flex-1 ${nuevoClienteDoc.tipo === 'RUC' ? 'btn-primary' : 'btn-outline'}`}
                onClick={() => setNuevoClienteDoc({ ...nuevoClienteDoc, tipo: 'RUC', numero: '' })}
              >
                <Building2 size={18} className="mr-2" /> Empresa (RUC)
              </button>
              <button
                type="button"
                className={`btn flex-1 ${nuevoClienteDoc.tipo === 'DNI' ? 'btn-info' : 'btn-outline'}`}
                onClick={() => setNuevoClienteDoc({ ...nuevoClienteDoc, tipo: 'DNI', numero: '' })}
              >
                <User size={18} className="mr-2" /> Persona (DNI)
              </button>
            </div>
            <div className="form-group">
              <label className="form-label">{nuevoClienteDoc.tipo}</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  className="form-input"
                  value={nuevoClienteDoc.numero}
                  onChange={(e) => {
                    setNuevoClienteDoc({ ...nuevoClienteDoc, numero: e.target.value });
                    setClienteApiData(null);
                    setErrorApi(null);
                  }}
                  placeholder={nuevoClienteDoc.tipo === 'RUC' ? '20...' : '70...'}
                  maxLength={nuevoClienteDoc.tipo === 'RUC' ? 11 : 8}
                />
                <button
                  type="button"
                  className="btn btn-outline vt-minw-btn"
                  onClick={validarClienteExterno}
                  disabled={loadingApi || !nuevoClienteDoc.numero}
                >
                  {loadingApi ? <Loader size={18} className="animate-spin" /> : 'Validar'}
                </button>
              </div>
              {errorApi && <p className="text-danger text-sm mt-1">{errorApi}</p>}
            </div>
            {clienteApiData && (
              <div className="bg-green-50 border border-green-200 rounded-lg p-4 animate-fadeIn">
                <div className="flex items-start gap-3">
                  <CheckCircle className="text-success mt-1" size={20} />
                  <div className="flex-1">
                    <h4 className="font-bold text-success mb-1">Datos Encontrados</h4>
                    <p className="text-sm"><strong>Razon Social:</strong> {clienteApiData.razon_social || clienteApiData.nombre_completo}</p>
                    <p className="text-sm"><strong>Direccion:</strong> {clienteApiData.direccion || '-'}</p>
                    <button
                      type="button"
                      className="btn btn-success w-full mt-3"
                      onClick={crearYSeleccionarCliente}
                      disabled={loadingApi}
                    >
                      Registrar y Seleccionar Cliente
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      <Modal isOpen={modalProductoOpen} onClose={() => setModalProductoOpen(false)} title="Agregar Producto" size="lg">
        <div className="mb-4">
          <input
            type="text"
            className="form-input"
            placeholder="Buscar por codigo o nombre..."
            value={busquedaProducto}
            onChange={(e) => setBusquedaProducto(e.target.value)}
            autoFocus
          />
        </div>
        <div className="max-h-96 overflow-y-auto">
          {productosFiltrados.length > 0 ? (
            <div className="vt-stack-sm">
              {productosFiltrados.map(producto => (
                <div
                  key={producto.id_producto}
                  className="p-4 border rounded-lg hover:border-primary hover:bg-blue-50 cursor-pointer transition flex justify-between items-start group"
                  onClick={() => handleAgregarProducto(producto)}
                >
                  <div className="flex-1">
                    <div className="font-bold text-gray-800 group-hover:text-primary transition-colors">{producto.nombre}</div>
                    <div className="text-sm text-muted font-mono">{producto.codigo}</div>
                  </div>
                  <div className="text-right">
                    <div className="font-bold text-primary text-lg">{formatearMonedaGral(producto.precio_venta, producto.moneda)}</div>
                    <div className="text-xs text-muted font-bold uppercase">{producto.unidad_medida}</div>
                    {parseFloat(producto.peso_unitario || 0) > 0 && (
                      <div className="text-xs text-muted mt-1">
                        {formatearPeso(parseFloat(producto.peso_unitario))} /u
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-center text-muted py-8">No se encontraron productos</p>
          )}
        </div>
      </Modal>

      <Modal isOpen={modalDireccionOpen} onClose={() => setModalDireccionOpen(false)} title="Nueva Direccion de Entrega" size="md">
        <div className="pg-stack">
          <div className="form-group">
            <label className="form-label">Direccion *</label>
            <textarea
              className="form-textarea"
              value={nuevaDireccion.direccion}
              onChange={(e) => setNuevaDireccion({ ...nuevaDireccion, direccion: e.target.value })}
              placeholder="Ingresa la direccion completa..."
              rows={3}
              required
            />
          </div>
          <div className="form-group">
            <label className="form-label">Referencia</label>
            <input
              type="text"
              className="form-input"
              value={nuevaDireccion.referencia}
              onChange={(e) => setNuevaDireccion({ ...nuevaDireccion, referencia: e.target.value })}
              placeholder="Ej. Frente al parque, esquina con..."
            />
          </div>
          <div className="form-group">
            <label className="form-label">Ubigeo *</label>
            <UbigeoSelector
              value={nuevaDireccion.ubigeo}
              onChange={(codigo) => setNuevaDireccion({ ...nuevaDireccion, ubigeo: codigo })}
              required
            />
            <p className="text-xs text-muted mt-1">Quedará guardado para las próximas cotizaciones, órdenes y guías.</p>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setModalDireccionOpen(false)}
              disabled={savingDireccion}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleGuardarDireccion}
              disabled={savingDireccion || !nuevaDireccion.direccion.trim() || !/^\d{6}$/.test(nuevaDireccion.ubigeo)}
            >
              {savingDireccion ? 'Guardando...' : 'Guardar Direccion'}
            </button>
          </div>
        </div>
      </Modal>

      <ModalTipoCambio
        isOpen={modalTCAbierto}
        monedaOrigen={formCabecera.moneda}
        monedaDestino={monedaPendiente || formCabecera.moneda}
        montoReferencia={totales.total}
        onConfirmar={confirmarTipoCambio}
        onCancelar={cancelarTipoCambio}
      />
    </div>
  );
}

export default NuevaCotizacion;
