import axios from 'axios';

export const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000/api';

const esHtmlString = (data) => {
  if (typeof data !== 'string') return false;
  const trimmed = data.trimStart().toLowerCase();
  return trimmed.startsWith('<!doctype') || trimmed.startsWith('<html');
};

export const api = axios.create({
  baseURL: API_URL,
  timeout: 30000,
  headers: {
    Accept: 'application/json',
    'Content-Type': 'application/json'
  }
});

api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

api.interceptors.response.use(
  (response) => {
    const contentType = String(response.headers?.['content-type'] || '').toLowerCase();
    if (
      response.config?.responseType !== 'blob' &&
      (contentType.includes('text/html') || esHtmlString(response.data))
    ) {
      return Promise.reject({
        message: 'La API devolvió HTML en lugar de JSON (revisa VITE_API_URL o el rewrite /api)',
        error: 'HTML_RESPONSE',
        isHtmlResponse: true,
        url: response.config?.url
      });
    }
    return response;
  },
  (error) => {
    if (!error.response) {
      console.error('Error de red:', error.message);
      return Promise.reject({
        message: 'Error de conexión con el servidor',
        error: error.message
      });
    }

    const { status, data } = error.response;

    if (data instanceof Blob && data.type.startsWith('application/json')) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          try {
            const jsonData = JSON.parse(reader.result);
            console.error(`Error ${status}:`, jsonData.error || 'Error en descarga');
            reject({
              ...jsonData,
              status,
              message: jsonData.error || 'Error en descarga'
            });
          } catch {
            reject({ error: 'Error al procesar respuesta del servidor' });
          }
        };
        reader.onerror = () => reject({ error: 'Error al leer el error del servidor' });
        reader.readAsText(data);
      });
    }

    const esTokenExpirado = status === 401 && data?.code === 'TOKEN_EXPIRED';
    const esUsuarioInactivo = status === 401 && ['USER_INACTIVE', 'ACCOUNT_DISABLED'].includes(data?.code);
    const esSesionInvalida = esTokenExpirado || esUsuarioInactivo;

    if (esSesionInvalida) {
      console.log('Sesión inválida/expirada - cerrando sesión. Código:', data?.code);
      localStorage.removeItem('token');
      localStorage.removeItem('user');

      if (!window.location.pathname.includes('/login')) {
        console.log('Redirigiendo a login...');
        window.location.replace('/login');
      }

      return Promise.reject({
        ...data,
        status: 401,
        sessionExpired: true
      });
    }

    if (esHtmlString(data)) {
      return Promise.reject({
        status,
        message: `HTTP ${status}: el servidor devolvió HTML en lugar de JSON`,
        error: 'HTML_RESPONSE',
        isHtmlResponse: true
      });
    }

    switch (status) {
      case 400:
        console.error('Error de validación:', data?.error);
        break;
      case 403:
        console.error('Prohibido:', data?.error);
        break;
      case 404:
        console.error('Recurso no encontrado:', data?.error);
        break;
      case 500:
        console.error('Error del servidor:', data?.error);
        break;
      default:
        console.error(`Error ${status}:`, data?.error || error.message);
    }

    return Promise.reject(error.response.data);
  }
);

export const authAPI = {
  login: (credentials) => api.post('/auth/login', credentials),
  verificarToken: () => api.get('/auth/verificar'),
  cambiarPassword: (id_empleado, data) => api.put(`/auth/cambiar-password/${id_empleado}`, data)
};

export const empleadosAPI = {
  getAll: (params) => api.get('/empleados', { params }),
  getConductores: () => api.get('/empleados/conductores'),
  getById: (id) => api.get(`/empleados/${id}`),
  getByRol: (rol) => api.get(`/empleados/rol/${rol}`),
  validarDNI: (dni) => api.get(`/empleados/validar-dni/${dni}`),
  validarEmail: (email) => api.get(`/empleados/validar-email/${encodeURIComponent(email)}`),
  create: (data) => api.post('/empleados', data),
  update: (id, data) => api.put(`/empleados/${id}`, data),
  reemplazar: (id, data) => api.post(`/empleados/${id}/reemplazar`, data),
  delete: (id) => api.delete(`/empleados/${id}`),
  getClientesAsignados: (id) => api.get(`/empleados/${id}/clientes-asignados`),
  updateClientesAsignados: (id, data) => api.put(`/empleados/${id}/clientes-asignados`, data),
};

export const flotaAPI = {
  getAll: (params) => api.get('/flota', { params }),
  getById: (id) => api.get(`/flota/${id}`),
  getDisponibles: () => api.get('/flota/disponibles'),
  getParaOrdenes: () => api.get('/flota/para-ordenes'),
  create: (data) => api.post('/flota', data),
  update: (id, data) => api.put(`/flota/${id}`, data),
  delete: (id) => api.delete(`/flota/${id}`),
};

export const proveedoresAPI = {
  getAll: (params) => api.get('/proveedores', { params }),
  getById: (id) => api.get(`/proveedores/${id}`),
  getByRuc: (ruc) => api.get(`/proveedores/ruc/${ruc}`),
  validarRUC: (ruc) => api.get(`/proveedores/validar-ruc/${ruc}`),
  create: (data) => api.post('/proveedores', data),
  update: (id, data) => api.put(`/proveedores/${id}`, data),
  delete: (id) => api.delete(`/proveedores/${id}`),
};

export const clientesAPI = {
  getAll: (params) => api.get('/clientes', { params }),
  search: (query) => api.get('/clientes', { params: { search: query } }),
  getById: (id) => api.get(`/clientes/${id}`),
  getByRuc: (ruc) => api.get(`/clientes/ruc/${ruc}`),
  validarRUC: (ruc) => api.get(`/clientes/validar-ruc/${ruc}`),
  validarDNI: (dni) => api.get(`/clientes/validar-dni/${dni}`),
  create: (data) => api.post('/clientes', data),
  update: (id, data) => api.put(`/clientes/${id}`, data),
  delete: (id) => api.delete(`/clientes/${id}`),
  getHistorialCotizaciones: (id) => api.get(`/clientes/${id}/cotizaciones`),
  getHistorialOrdenesVenta: (id) => api.get(`/clientes/${id}/ordenes-venta`),
  getEstadoCredito: (id, excluirOrden) => api.get(`/clientes/${id}/credito`, excluirOrden ? { params: { excluir_orden: excluirOrden } } : undefined),
  getHistorialCondicion: (id) => api.get(`/clientes/${id}/historial-condicion`),
  addDireccion: (id, data) => api.post(`/clientes/${id}/direcciones`, data),
  updateDireccion: (idDireccion, data) => api.put(`/clientes/direcciones/${idDireccion}`, data),
  deleteDireccion: (idDireccion) => api.delete(`/clientes/direcciones/${idDireccion}`)
};

export const prospectosAPI = {
  getAll: (params) => api.get('/prospectos', { params }),
  getEstadisticas: (params) => api.get('/prospectos/estadisticas', { params }),
  getFacetas: () => api.get('/prospectos/facetas'),
  getBarridos: () => api.get('/prospectos/barridos'),
  getById: (id) => api.get(`/prospectos/${id}`),
  create: (data) => api.post('/prospectos', data),
  ingestaLista: (data) => api.post('/prospectos/ingesta-lista', data),
  update: (id, data) => api.put(`/prospectos/${id}`, data),
  cambiarEstado: (id, estado) => api.patch(`/prospectos/${id}/estado`, { estado }),
  asignar: (id, id_empleado) => api.patch(`/prospectos/${id}/asignar`, { id_empleado }),
  addContacto: (id, data) => api.post(`/prospectos/${id}/contactos`, data),
  deleteContacto: (idContacto) => api.delete(`/prospectos/contactos/${idContacto}`),
  convertir: (id, data) => api.post(`/prospectos/${id}/convertir`, data),
  descartar: (id) => api.patch(`/prospectos/${id}/descartar`),
  liberar: (id) => api.patch(`/prospectos/${id}/liberar`),
  excluir: (id, excluido) => api.patch(`/prospectos/${id}/excluir`, { excluido }),
  delete: (id) => api.delete(`/prospectos/${id}`),
  padronStats: () => api.get('/prospectos/padron/stats'),
  descubrirPadron: (data) => api.post('/prospectos/descubrir-padron', data),
  enriquecer: (id, data) => api.post(`/prospectos/${id}/enriquecer`, data),
  redescubrir: (id) => api.post(`/prospectos/${id}/redescubrir`),
  redescubrirMasivo: (data) => api.post('/prospectos/redescubrir-masivo', data),
  enriquecerMasivo: (data) => api.post('/prospectos/enriquecer-masivo', data),
  buscarRuc: (id) => api.post(`/prospectos/${id}/buscar-ruc`),
  getJobs: () => api.get('/prospectos/jobs'),
  getLotesActivos: () => api.get('/prospectos/lotes-activos'),
  exportarExcel: async (params = {}) => {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') query.append(k, v);
    });
    const response = await fetch(`${API_URL}/prospectos/export/excel?${query.toString()}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }
    });
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: 'Error al exportar a Excel' }));
      throw new Error(errorData.error || 'Error al exportar a Excel');
    }
    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const cd = response.headers.get('Content-Disposition') || '';
    const match = cd.match(/filename="?([^"]+)"?/);
    link.download = match ? match[1] : `prospectos-${new Date().toISOString().slice(0, 10)}.xlsx`;
    document.body.appendChild(link);
    link.click();
    setTimeout(() => {
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
    }, 100);
    return { success: true };
  }
};

export const solicitudesCreditoAPI = {
  create: (data) => api.post('/solicitudes-credito', data, {
    headers: { 'Content-Type': 'multipart/form-data' }
  }),
  getAll: (params) => api.get('/solicitudes-credito', { params }),
  getPendientes: () => api.get('/solicitudes-credito/pendientes'),
  getById: (id) => api.get(`/solicitudes-credito/${id}`),
  aprobar: (id, data) => api.put(`/solicitudes-credito/${id}/aprobar`, data),
  rechazar: (id, data) => api.put(`/solicitudes-credito/${id}/rechazar`, data),
  getHistorialCliente: (id) => api.get(`/solicitudes-credito/cliente/${id}`)
};

export const productosAPI = {
  getAll: (params) => api.get('/productos', { params }),
  getById: (id) => api.get(`/productos/${id}`),
  getAllConCosto: (params) => api.get('/productos/con-costo', { params }),
  getTiposInventario: () => api.get('/productos/tipos-inventario'),
  getCategorias: () => api.get('/productos/categorias'),
  create: (data) => api.post('/productos', data),
  update: (id, data) => api.put(`/productos/${id}`, data),
  delete: (id) => api.delete(`/productos/${id}`),
  getHistorialMovimientos: (id, params) => api.get(`/productos/${id}/historial-movimientos`, { params }),
  getHistorialCompras: (id, params) => api.get(`/productos/${id}/historial-compras`, { params }),
  getCompromisos: (id) => api.get(`/productos/${id}/compromisos`),
  getRecetasByProducto: (id) => api.get(`/productos/${id}/recetas`),
  getDetalleReceta: (idReceta) => api.get(`/productos/recetas/${idReceta}/detalle`),
  createReceta: (data) => api.post('/productos/recetas', data),
  updateReceta: (idReceta, data) => api.put(`/productos/recetas/${idReceta}`, data),
  deleteReceta: (idReceta) => api.delete(`/productos/recetas/${idReceta}`),
  duplicarReceta: (idReceta, data) => api.post(`/productos/recetas/${idReceta}/duplicar`, data),
  createRecetaItem: (data) => api.post('/productos/recetas/items', data),
  updateRecetaItem: (id, data) => api.put(`/productos/recetas/items/${id}`, data),
  deleteRecetaItem: (id) => api.delete(`/productos/recetas/items/${id}`),
  calcularCUPDesdeReceta: (id) => api.get(`/productos/${id}/calcular-cup-receta`),
  getEvolucionCUP: (id) => api.get(`/productos/${id}/evolucion-cup`),
  ajustes: {
    realizarConteo: (data) => api.post('/productos/ajustes/conteo-fisico', data),
    getMotivos: () => api.get('/productos/ajustes/motivos'),
    getPorProducto: (id, params) => api.get(`/productos/${id}/ajustes`, { params })
  },
  descargarReportePDF: async (id, params = {}) => {
    const query = new URLSearchParams();
    if (params.fecha_inicio) query.append('fecha_inicio', params.fecha_inicio);
    if (params.fecha_fin) query.append('fecha_fin', params.fecha_fin);
    const response = await fetch(`${API_URL}/productos/${id}/reporte-pdf?${query.toString()}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }
    });
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: 'Error al generar el reporte' }));
      throw new Error(errorData.error || 'Error al generar el reporte');
    }
    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `reporte-producto-${id}.pdf`;
    document.body.appendChild(link);
    link.click();
    setTimeout(() => {
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
    }, 100);
    return { success: true };
  },
  descargarReporteXLSX: async (id, params = {}) => {
    const query = new URLSearchParams();
    if (params.fecha_inicio) query.append('fecha_inicio', params.fecha_inicio);
    if (params.fecha_fin) query.append('fecha_fin', params.fecha_fin);
    const response = await fetch(`${API_URL}/productos/${id}/reporte-xlsx?${query.toString()}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${localStorage.getItem('token')}` }
    });
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: 'Error al generar el reporte' }));
      throw new Error(errorData.error || 'Error al generar el reporte');
    }
    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `reporte-producto-${id}.xlsx`;
    document.body.appendChild(link);
    link.click();
    setTimeout(() => {
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
    }, 100);
    return { success: true };
  }
};

export const entradasAPI = {
  getAll: (params) => api.get('/inventario/movimientos-entradas', { params }),
  getById: (id) => api.get(`/inventario/movimientos-entradas/${id}`),
  create: (data) => api.post('/inventario/movimientos-entradas', data),
  update: (id, data) => api.put(`/inventario/movimientos-entradas/${id}`, data),
  delete: (id) => api.delete(`/inventario/movimientos-entradas/${id}`),

  createProductoRapido: (data) => api.post('/inventario/movimientos-entradas/producto-rapido', data),
  validarInventario: (data) => api.post('/inventario/movimientos-entradas/validar-inventario', data),
  crearProductoMultiInventario: (data) => api.post('/inventario/movimientos-entradas/crear-multi-inventario', data),

  registrarPago: (id, data) => api.post(`/inventario/movimientos-entradas/${id}/pagos`, data),
  getPagos: (id) => api.get(`/inventario/movimientos-entradas/${id}/pagos`),
  anularPago: (id, idPago) => api.delete(`/inventario/movimientos-entradas/${id}/pagos/${idPago}`),
  getResumenPagos: (id) => api.get(`/inventario/movimientos-entradas/${id}/pagos/resumen`),

  generarPDF: async (id) => {
    try {
      const response = await fetch(`${API_URL}/inventario/movimientos-entradas/${id}/pdf`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${localStorage.getItem('token')}`,
        }
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({
          error: 'Error al generar PDF'
        }));
        throw new Error(errorData.error || 'Error al generar PDF');
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `entrada-${id}.pdf`;

      document.body.appendChild(link);
      link.click();
      setTimeout(() => {
        document.body.removeChild(link);
        window.URL.revokeObjectURL(url);
      }, 100);

      return { success: true };
    } catch (error) {
      console.error('Error al descargar PDF entrada:', error);
      throw error;
    }
  },

  getTiposInventario: () => api.get('/productos/tipos-inventario'),

  generarControlMateriaPrimaPDF: async ({ fecha_inicio, fecha_fin, id_tipo_inventario } = {}) => {
    try {
      const query = new URLSearchParams({ fecha_inicio, fecha_fin });
      if (id_tipo_inventario) query.append('id_tipo_inventario', id_tipo_inventario);

      const response = await fetch(
        `${API_URL}/inventario/movimientos-entradas/reportes/control-materia-prima?${query.toString()}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${localStorage.getItem('token')}`,
          }
        }
      );

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Error al generar PDF' }));
        throw new Error(errorData.error || 'Error al generar PDF');
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `control-materia-prima-${fecha_inicio}_${fecha_fin}.pdf`;

      document.body.appendChild(link);
      link.click();
      setTimeout(() => {
        document.body.removeChild(link);
        window.URL.revokeObjectURL(url);
      }, 100);

      return { success: true };
    } catch (error) {
      console.error('Error al descargar Control de Materia Prima:', error);
      throw error;
    }
  },

  generarControlMateriaPrimaXLSX: async ({ fecha_inicio, fecha_fin, id_tipo_inventario } = {}) => {
    try {
      const query = new URLSearchParams({ fecha_inicio, fecha_fin });
      if (id_tipo_inventario) query.append('id_tipo_inventario', id_tipo_inventario);

      const response = await fetch(
        `${API_URL}/inventario/movimientos-entradas/reportes/control-materia-prima/xlsx?${query.toString()}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${localStorage.getItem('token')}`,
          }
        }
      );

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Error al generar Excel' }));
        throw new Error(errorData.error || 'Error al generar Excel');
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `control-materia-prima-${fecha_inicio}_${fecha_fin}.xlsx`;

      document.body.appendChild(link);
      link.click();
      setTimeout(() => {
        document.body.removeChild(link);
        window.URL.revokeObjectURL(url);
      }, 100);

      return { success: true };
    } catch (error) {
      console.error('Error al descargar Control de Materia Prima (Excel):', error);
      throw error;
    }
  }
};

export const salidasAPI = {
  getAll: (params) => api.get('/inventario/movimientos-salidas', { params }),
  getById: (id) => api.get(`/inventario/movimientos-salidas/${id}`),
  getTiposMovimiento: () => api.get('/inventario/movimientos-salidas/tipos-movimiento'),
  create: (data) => api.post('/inventario/movimientos-salidas', data),
  update: (id, data) => api.put(`/inventario/movimientos-salidas/${id}`, data),
  delete: (id) => api.delete(`/inventario/movimientos-salidas/${id}`),

  generarPDF: async (id) => {
    try {
      const response = await fetch(`${API_URL}/inventario/movimientos-salidas/${id}/pdf`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${localStorage.getItem('token')}`,
        }
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({
          error: 'Error al generar PDF'
        }));
        throw new Error(errorData.error || 'Error al generar PDF');
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `salida-${id}.pdf`;

      document.body.appendChild(link);
      link.click();
      setTimeout(() => {
        document.body.removeChild(link);
        window.URL.revokeObjectURL(url);
      }, 100);

      return { success: true };
    } catch (error) {
      console.error('Error al descargar PDF salida:', error);
      throw error;
    }
  },

  getTiposInventario: () => api.get('/productos/tipos-inventario')
};

export const transferenciasAPI = {
  getAll: (params) => api.get('/inventario/transferencias', { params }),
  getById: (id) => api.get(`/inventario/transferencias/${id}`),
  create: (data) => api.post('/inventario/transferencias', data),
  delete: (id) => api.delete(`/inventario/transferencias/${id}`),

  getProductosDisponibles: (params) => api.get(`/inventario/transferencias/productos-disponibles?${new URLSearchParams(params).toString()}`),
  getResumenStock: () => api.get('/inventario/transferencias/resumen-stock'),

  generarPDF: async (id) => {
    try {
      const response = await fetch(`${API_URL}/inventario/transferencias/${id}/pdf`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${localStorage.getItem('token')}`,
        }
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({
          error: 'Error al generar PDF'
        }));
        throw new Error(errorData.error || 'Error al generar PDF');
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `transferencia-${id}.pdf`;

      document.body.appendChild(link);
      link.click();
      setTimeout(() => {
        document.body.removeChild(link);
        window.URL.revokeObjectURL(url);
      }, 100);

      return { success: true };
    } catch (error) {
      console.error('Error al descargar PDF transferencia:', error);
      throw error;
    }
  },

  getTiposInventario: () => api.get('/productos/tipos-inventario')
};

export const inventarioAPI = {
  getResumenStock: () => api.get('/inventario/transferencias/resumen-stock'),

  descargarKardexPDF: async (params = {}) => {
    const query = new URLSearchParams();
    if (params.fecha_inicio) query.append('fecha_inicio', params.fecha_inicio);
    if (params.fecha_fin) query.append('fecha_fin', params.fecha_fin);
    if (params.id_tipo_inventario) query.append('id_tipo_inventario', params.id_tipo_inventario);

    const response = await fetch(`${API_URL}/inventario/kardex/pdf?${query.toString()}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${localStorage.getItem('token')}`,
      }
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: 'Error al generar el Kardex' }));
      throw new Error(errorData.error || 'Error al generar el Kardex');
    }

    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `kardex-${params.fecha_inicio || 'inicio'}-${params.fecha_fin || 'hoy'}.pdf`;

    document.body.appendChild(link);
    link.click();
    setTimeout(() => {
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
    }, 100);

    return { success: true };
  },

  descargarKardexXLSX: async (params = {}) => {
    const query = new URLSearchParams();
    if (params.fecha_inicio) query.append('fecha_inicio', params.fecha_inicio);
    if (params.fecha_fin) query.append('fecha_fin', params.fecha_fin);
    if (params.id_tipo_inventario) query.append('id_tipo_inventario', params.id_tipo_inventario);

    const response = await fetch(`${API_URL}/inventario/kardex/xlsx?${query.toString()}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${localStorage.getItem('token')}`,
      }
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: 'Error al generar el Kardex' }));
      throw new Error(errorData.error || 'Error al generar el Kardex');
    }

    const blob = await response.blob();
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `kardex-${params.fecha_inicio || 'inicio'}-${params.fecha_fin || 'hoy'}.xlsx`;

    document.body.appendChild(link);
    link.click();
    setTimeout(() => {
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
    }, 100);

    return { success: true };
  }
};

export const dashboard = {
  getResumen: (params) => api.get('/dashboard/resumen', { params }),
  getClientes: (params) => api.get('/clientes', { params }),
  getVentasPorCliente: (params) => api.get('/dashboard/ventas-cliente', { params }),
  getInventarioValorizado: (params) => api.get('/dashboard/inventario-valorizado', { params }),
  getProductosConCosto: () => api.get('/dashboard/productos-costo'),
  getEstadisticasMovimientos: (params) => api.get('/dashboard/estadisticas-movimientos', { params }),
  getProduccionFinalizada: (params) => api.get('/dashboard/produccion-finalizada', { params }),
  getTopProductos: (params) => api.get('/dashboard/top-productos', { params }),
  getTipoCambio: (params) => api.get('/dashboard/tipo-cambio', { params }),
  actualizarTipoCambio: (params) => api.get('/dashboard/tipo-cambio/actualizar', { params })
};

export const ordenesProduccionAPI = {
  getAll: (params) => api.get('/produccion/ordenes', { params }),
  getById: (id) => api.get(`/produccion/ordenes/${id}`),

  create: (data) => api.post('/produccion/ordenes', data),
  update: (id, data) => api.put(`/produccion/ordenes/${id}`, data),

  asignarRecetaYSupervisor: (id, data) => api.put(`/produccion/ordenes/${id}/asignar-receta-supervisor`, data),
  completarAsignacion: (id, data) => api.put(`/produccion/ordenes/${id}/completar-asignacion`, data),
  editarCompleta: (id, data) => api.put(`/produccion/ordenes/${id}/editar-completa`, data),

  iniciar: (id, data) => api.post(`/produccion/ordenes/${id}/iniciar`, data),
  pausar: (id) => api.post(`/produccion/ordenes/${id}/pausar`),
  reanudar: (id) => api.post(`/produccion/ordenes/${id}/reanudar`),

  registrarParcial: (id, data) => api.post(`/produccion/ordenes/${id}/registrar-parcial`, data),
  getRegistrosParciales: (id) => api.get(`/produccion/ordenes/${id}/registros-parciales`),

  finalizar: (id, data) => api.post(`/produccion/ordenes/${id}/finalizar`, data),
  verificarCalidad: (id, data) => api.post(`/produccion/ordenes/${id}/verificar-calidad`, data),

  cancelar: (id) => api.post(`/produccion/ordenes/${id}/cancelar`),
  anular: (id) => api.post(`/produccion/ordenes/${id}/anular`),

  getConsumoMateriales: (id) => api.get(`/produccion/ordenes/${id}/consumo-materiales`),
  getAnalisisConsumo: (id) => api.get(`/produccion/ordenes/${id}/analisis-consumo`),

  getProductosMerma: () => api.get('/produccion/ordenes/auxiliar/productos-merma'),
  getMermasOrden: (id) => api.get(`/produccion/ordenes/${id}/mermas`),

  generarPDF: async (id) => {
    try {
      const response = await fetch(`${API_URL}/produccion/ordenes/${id}/pdf`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${localStorage.getItem('token')}`,
        }
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({
          error: 'Error al generar PDF'
        }));
        throw new Error(errorData.error || 'Error al generar PDF');
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `orden-produccion-${id}.pdf`;

      document.body.appendChild(link);
      link.click();
      setTimeout(() => {
        document.body.removeChild(link);
        window.URL.revokeObjectURL(url);
      }, 100);

      return { success: true };
    } catch (error) {
      console.error('Error al descargar PDF orden producción:', error);
      throw error;
    }
  },

  downloadHojaRuta: async (id) => {
    try {
      const response = await fetch(`${API_URL}/produccion/ordenes/${id}/hoja-ruta`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${localStorage.getItem('token')}`,
        }
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({
          error: 'Error al generar Hoja de Ruta'
        }));
        throw new Error(errorData.error || 'Error al generar Hoja de Ruta');
      }

      const blob = await response.blob();
      return { success: true, data: blob };
    } catch (error) {
      console.error('Error al descargar Hoja de Ruta:', error);
      throw error;
    }
  },

  subirAdjunto: (id, formData) => api.post(`/produccion/ordenes/${id}/adjuntos`, formData, { headers: { 'Content-Type': 'multipart/form-data' } }),
  getAdjuntos: (id) => api.get(`/produccion/ordenes/${id}/adjuntos`),
  eliminarAdjunto: (idAdjunto) => api.delete(`/produccion/ordenes/adjuntos/${idAdjunto}`)
};

export const incidenciasAPI = {
  getAll: (params) => api.get('/calidad/incidencias', { params }),
  getById: (id) => api.get(`/calidad/incidencias/${id}`),
  create: (data) => api.post('/calidad/incidencias', data),
  update: (id, data) => api.put(`/calidad/incidencias/${id}`, data),
  cambiarEstado: (id, data) => api.patch(`/calidad/incidencias/${id}/estado`, data),
  getHistorial: (id) => api.get(`/calidad/incidencias/${id}/historial`),
  getPorProducto: (idProducto) => api.get(`/calidad/incidencias/producto/${idProducto}`),
  getTipos: () => api.get('/calidad/incidencias/auxiliar/tipos'),

  subirAdjunto: (id, formData) => api.post(`/calidad/incidencias/${id}/adjuntos`, formData, { headers: { 'Content-Type': 'multipart/form-data' } }),
  getAdjuntos: (id) => api.get(`/calidad/incidencias/${id}/adjuntos`),
  eliminarAdjunto: (idAdjunto) => api.delete(`/calidad/incidencias/adjuntos/${idAdjunto}`)
};

export const cotizacionesAPI = {
  getAll: (filtros = {}) => {
    const params = new URLSearchParams();
    if (filtros.estado) params.append('estado', filtros.estado);
    if (filtros.prioridad) params.append('prioridad', filtros.prioridad);
    if (filtros.fecha_inicio) params.append('fecha_inicio', filtros.fecha_inicio);
    if (filtros.fecha_fin) params.append('fecha_fin', filtros.fecha_fin);
    if (filtros.search) params.append('search', filtros.search);
    if (filtros.page) params.append('page', filtros.page);
    if (filtros.limit) params.append('limit', filtros.limit);
    if (filtros.orden) params.append('orden', filtros.orden);
    if (filtros.solo_datos) params.append('solo_datos', '1');

    return api.get(`/cotizaciones?${params.toString()}`);
  },

  getById: (id) => api.get(`/cotizaciones/${id}`),
  getNavegacion: (id) => api.get(`/cotizaciones/${id}/navegacion`),
  create: (data) => api.post('/cotizaciones', data),
  update: (id, data) => api.put(`/cotizaciones/${id}`, data),
  rectificarCantidad: (id, data) => api.put(`/cotizaciones/${id}/rectificar`, data),
  addDireccion: (data) => api.post('/cotizaciones/direccion-cliente', data),
  duplicar: (id) => api.post(`/cotizaciones/${id}/duplicar`),
  actualizarEstado: (id, estado) => api.put(`/cotizaciones/${id}/estado`, { estado }),
  actualizarPrioridad: (id, prioridad) => api.put(`/cotizaciones/${id}/prioridad`, { prioridad }),
  getEstadisticas: () => api.get('/cotizaciones/estadisticas'),

  descargarPDF: (id) => {
    const token = localStorage.getItem('token');
    return api.get(`/cotizaciones/${id}/pdf`, {
      responseType: 'blob',
      headers: {
        Authorization: `Bearer ${token}`
      }
    });
  }
};

export const ordenesVentaAPI = {
  getAll: (filtros = {}) => {
    const params = new URLSearchParams();

    const appendFilter = (key, value) => {
      if (Array.isArray(value)) {
        if (value.length > 0) params.append(key, value.join(','));
      } else if (value) {
        params.append(key, value);
      }
    };

    appendFilter('estado', filtros.estado);
    appendFilter('prioridad', filtros.prioridad);
    appendFilter('estado_pago', filtros.estado_pago);
    appendFilter('estado_verificacion', filtros.estado_verificacion);
    appendFilter('tipo_comprobante', filtros.tipo_comprobante);
    appendFilter('estado_sunat', filtros.estado_sunat);
    appendFilter('vendedor', filtros.vendedor);
    appendFilter('filtro_moneda', filtros.moneda);
    appendFilter('fecha_inicio', filtros.fecha_inicio);
    appendFilter('fecha_fin', filtros.fecha_fin);
    appendFilter('search', filtros.search);
    appendFilter('page', filtros.page);
    appendFilter('limit', filtros.limit);
    if (filtros.solo_datos) params.append('solo_datos', '1');

    return api.get(`/ordenes-venta?${params.toString()}`);
  },

  getById: (id) => api.get(`/ordenes-venta/${id}`),

  create: (data) => api.post('/ordenes-venta', data, {
    headers: {
      'Content-Type': 'multipart/form-data'
    }
  }),

  update: (id, data) => api.put(`/ordenes-venta/${id}`, data, {
    headers: {
      'Content-Type': 'multipart/form-data'
    }
  }),

  rectificarCantidad: (id, data) => api.put(`/ordenes-venta/${id}/rectificar`, data),
  addDireccion: (data) => api.post('/ordenes-venta/direccion-cliente', data),
  reservarStock: (id) => api.post(`/ordenes-venta/${id}/reservar`),
  ejecutarReservaStock: (id, data) => api.post(`/ordenes-venta/${id}/ejecutar-reserva`, data),
  crearOrdenProduccion: (id, data) => api.post(`/ordenes-venta/${id}/crear-orden-produccion`, data),
  generarGuiaInterna: (id) => api.post(`/ordenes-venta/${id}/guia-interna`),

  actualizarEstado: (id, estado, fecha_entrega_real = null) =>
    api.put(`/ordenes-venta/${id}/estado`, { estado, fecha_entrega_real }),

  actualizarPrioridad: (id, prioridad) =>
    api.put(`/ordenes-venta/${id}/prioridad`, { prioridad }),

  actualizarTipoComprobante: (id, data) =>
    api.put(`/ordenes-venta/${id}/tipo-comprobante`, data),

  actualizarTransporte: (id, data) =>
    api.put(`/ordenes-venta/${id}/transporte`, data),

  registrarPago: (id, data) => api.post(`/ordenes-venta/${id}/pagos`, data, {
    headers: { 'Content-Type': 'multipart/form-data' }
  }),

  getPagos: (id) => api.get(`/ordenes-venta/${id}/pagos`),
  anularPago: (id, idPago) => api.delete(`/ordenes-venta/${id}/pagos/${idPago}`),

  actualizarComprobantesPago: (id, idPago, formData) =>
    api.put(`/ordenes-venta/${id}/pagos/${idPago}/comprobantes`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    }),

  getResumenPagos: (id) => api.get(`/ordenes-venta/${id}/pagos/resumen`),
  getEstadisticas: () => api.get('/ordenes-venta/estadisticas'),
  getSalidas: (id) => api.get(`/ordenes-venta/${id}/salidas`),
  registrarDespacho: (id, data) => api.post(`/ordenes-venta/${id}/despacho`, data),
  anularDespacho: (id, idSalida, body = {}) => api.delete(`/ordenes-venta/${id}/salidas/${idSalida}`, { data: body }),
  asignarGuiaInternaASalida: (id, idSalida) => api.post(`/ordenes-venta/${id}/salidas/${idSalida}/asignar-guia-interna`),

  anularOrden: (id, motivo_anulacion) =>
    api.delete(`/ordenes-venta/${id}/anular`, { data: { motivo_anulacion } }),

  getOrdenesPendientesVerificacion: () => api.get('/ordenes-venta/verificacion/pendientes'),
  getDatosVerificacion: (id) => api.get(`/ordenes-venta/${id}/verificacion/datos`),
  aprobarVerificacion: (id, data) => api.post(`/ordenes-venta/${id}/verificacion/aprobar`, data),
  rechazarVerificacion: (id, data) => api.post(`/ordenes-venta/${id}/verificacion/rechazar`, data),
  reenviarVerificacion: (id) => api.post(`/ordenes-venta/${id}/verificacion/reenviar`),

  marcarFacturadoSunat: (id, data) => api.patch(`/ordenes-venta/${id}/facturar-sunat`, data),
  desmarcarFacturadoSunat: (id) => api.patch(`/ordenes-venta/${id}/desmarcar-sunat`),
  getFacturas: (id) => api.get(`/ordenes-venta/${id}/facturas`),
  anularFacturaSunat: (id, idFactura, data) => api.post(`/ordenes-venta/${id}/facturas/${idFactura}/anular`, data),
  eliminarFactura: (id, idFactura, data) => api.delete(`/ordenes-venta/${id}/facturas/${idFactura}`, { data }),
  getHistorialFacturasAnuladas: (id) => api.get(`/ordenes-venta/${id}/facturas-anuladas`),

  descargarPDF: (id, tipo = 'orden') => {
    return api.get(`/ordenes-venta/${id}/pdf`, {
      params: { tipo },
      responseType: 'blob'
    });
  },

  descargarPDFGuiaInterna: (id) => {
    return api.get(`/ordenes-venta/${id}/pdf-guia-interna`, {
      responseType: 'blob'
    });
  },

  descargarPDFGuiaInternaSalida: (id, idSalida) => {
    return api.get(`/ordenes-venta/${id}/salidas/${idSalida}/pdf-guia-interna`, {
      responseType: 'blob'
    });
  },

  descargarPDFDespacho: (id, idSalida, incluirValores = false) => {
    return api.get(`/ordenes-venta/${id}/salidas/${idSalida}/pdf`, {
      params: incluirValores ? { valores: 1 } : {},
      responseType: 'blob'
    });
  },

  getConductores: () => api.get('/ordenes-venta/catalogo/conductores'),
  getVehiculos: () => api.get('/ordenes-venta/catalogo/vehiculos'),
  verificarOC: (id, verificado) => api.patch(`/ordenes-venta/${id}/verificar-oc`, { verificado }),
  getDocumentosAdicionales: (id) => api.get(`/ordenes-venta/${id}/documentos`),

  agregarDocumentoAdicional: (id, formData) => api.post(`/ordenes-venta/${id}/documentos`, formData, {
    headers: { 'Content-Type': 'multipart/form-data' }
  }),

  eliminarDocumentoAdicional: (id, idDoc) => api.delete(`/ordenes-venta/${id}/documentos/${idDoc}`)
};

export const guiasRemisionAPI = {
  getAll: (filtros = {}) => api.get('/guias-remision', { params: filtros }),
  getById: (id) => api.get(`/guias-remision/${id}`)
};

export const guiasTransportistaAPI = {
  getAll: (filtros = {}) => api.get('/guias-transportista', { params: filtros }),
  getById: (id) => api.get(`/guias-transportista/${id}`)
};

export const comprasAPI = {
  getAll: (params) => api.get('/compras', { params }),
  getById: (id) => api.get(`/compras/${id}`)
};

export const pagosCobranzasAPI = {
  getAll: (params) => api.get('/pagos-cobranzas', { params }),
  getResumen: (params) => api.get('/pagos-cobranzas/resumen', { params })
};

export const cuentasPagoAPI = {
  getAll: (params) => api.get('/cuentas-pago', { params }),
  getById: (id) => api.get(`/cuentas-pago/${id}`)
};

export const listasPreciosAPI = {
  getByCliente: (idCliente) => api.get(`/listas-precios/cliente/${idCliente}`),
  getCompletasByCliente: (idCliente) => api.get(`/listas-precios/cliente/${idCliente}/completas`)
};

export const notificacionesAPI = {
  getAll: () => api.get('/notificaciones')
};

export const tipoCambioAPI = {
  obtener: () => api.get('/tipo-cambio'),
  actualizar: () => api.post('/tipo-cambio/actualizar')
};

export const reportesAPI = {
  getVentas: (params, config = {}) => api.get('/reportes/ventas', { params, ...config })
};

export const archivosAPI = {
  getProxyUrl: (urlCloudinary) => {
    const token = localStorage.getItem('tokenMedia') || localStorage.getItem('token');
    const params = new URLSearchParams({ url: urlCloudinary, token: token || '' });
    return `${API_URL}/archivos/pdf-proxy?${params.toString()}`;
  }
};

export const dispararDescarga = (blob, nombre) => {
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = nombre;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => window.URL.revokeObjectURL(url), 60000);
};

export const sunatAPI = {
  ping: () => api.get('/sunat/ping')
};